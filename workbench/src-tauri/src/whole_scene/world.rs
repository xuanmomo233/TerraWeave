//! Read only completed, existing Anvil chunks. The spatial index is local to the
//! current dimension; its world origin (including negative coordinates) is explicit.
use flate2::read::{GzDecoder, ZlibDecoder};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs::File,
    io::Read,
    path::PathBuf,
};

#[derive(Deserialize)]
pub struct Region {
    pub file: PathBuf,
    x: i32,
    z: i32,
}
#[derive(Deserialize)]
pub struct Source {
    pub revision: String,
    pub world_uuid: String,
    pub minecraft: String,
    pub bounds: [i32; 4],
    pub min_y: i32,
    pub max_y: i32,
    pub chunk_count: usize,
    pub regions: Vec<Region>,
}
const MIXED: usize = 1 << 16;
const WIDE: u32 = 1 << 31;
const MAX_COLUMNS: usize = 100_000_000;
const MAX_MIXED_BYTES: usize = 1_350_000_000;
const MAX_NBT: usize = 16 * 1024 * 1024;

#[derive(Default, Deserialize, Serialize)]
pub struct Meta {
    pub origin: [i32; 3],
    pub width: usize,
    pub height: usize,
    pub depth: usize,
    pub chunks: usize,
    pub tiles: usize,
    pub states: Vec<String>,
    pub non_air: u64,
    pub missing: usize,
}
pub struct World {
    pub meta: Meta,
    // A uniform 16³ section or 4³ brick is just a palette index. Dense
    // bricks use byte indices when possible, but never truncate large palettes.
    pub cells: Vec<u32>,
    pub sectors: Vec<[u32; 64]>,
    pub bricks: Vec<[u8; 64]>,
    pub wide: Vec<[u16; 64]>,
    pub top: Vec<u16>,
    pub hi: Vec<u16>,
}
fn dimensions(s: &Source) -> Result<Meta, String> {
    let [x, z, u, v] = s.bounds;
    let w = (u as i64 - x as i64 + 1) as usize;
    let d = (v as i64 - z as i64 + 1) as usize;
    let h = (s.max_y as i64 - s.min_y as i64 + 1) as usize;
    if w == 0
        || d == 0
        || h == 0
        || w > 65536
        || d > 65536
        || h > 512
        || w * d > MAX_COLUMNS
        || [w, d, h].iter().any(|v| v % 16 != 0)
        || [x, z, s.min_y].iter().any(|v| v % 16 != 0)
    {
        return Err("存档外框超过整图内存预算或未对齐区块".into());
    }
    Ok(Meta {
        origin: [x, s.min_y, z],
        width: w,
        depth: d,
        height: h,
        states: vec!["minecraft:air".into()],
        ..Meta::default()
    })
}
impl World {
    pub fn valid(&self) -> bool {
        let size = self.meta.states.len();
        self.cells.iter().all(|&c| {
            if (c as usize) < MIXED {
                (c as usize) < size
            } else {
                (c as usize) - MIXED < self.sectors.len()
            }
        }) && self.sectors.as_flattened().iter().all(|&c| {
            if c & WIDE != 0 {
                ((c & !WIDE) as usize) < self.wide.len()
            } else if (c as usize) < MIXED {
                (c as usize) < size
            } else {
                (c as usize) - MIXED < self.bricks.len()
            }
        }) && self
            .bricks
            .as_flattened()
            .iter()
            .all(|&v| (v as usize) < size)
            && self
                .wide
                .as_flattened()
                .iter()
                .all(|&v| (v as usize) < size)
            && self
                .top
                .iter()
                .chain(&self.hi)
                .all(|&h| h as usize <= self.meta.height)
    }
    pub fn new(s: &Source) -> Result<Self, String> {
        let meta = dimensions(s)?;
        let area = meta.width * meta.depth;
        Ok(Self {
            cells: vec![0; area / 256 * (meta.height / 16)],
            sectors: Vec::new(),
            bricks: Vec::new(),
            wide: Vec::new(),
            top: vec![0; area],
            hi: vec![0; area / 256],
            meta,
        })
    }
    pub fn memory(&self) -> usize {
        self.cells.len() * 4
            + self.top.len() * 2
            + self.hi.len() * 2
            + self.sectors.len() * 256
            + self.bricks.len() * 64
            + self.wide.len() * 128
    }
    #[inline(always)]
    pub fn lookup(&self, x: i32, y: i32, z: i32) -> (u16, i32) {
        let section = (((z as usize >> 4) * (self.meta.width >> 4) + (x as usize >> 4))
            * (self.meta.height >> 4))
            + (y as usize >> 4);
        let s = self.cells[section] as usize;
        if s < MIXED {
            return (s as u16, 16);
        }
        let a = self.sectors[s - MIXED][((y & 12) * 4 + (z & 12) + ((x & 12) >> 2)) as usize];
        if (a as usize) < MIXED {
            return (a as u16, 4);
        }
        let i = ((y & 3) * 16 + (z & 3) * 4 + (x & 3)) as usize;
        if a & WIDE != 0 {
            (self.wide[(a & !WIDE) as usize][i], 1)
        } else {
            (self.bricks[a as usize - MIXED][i] as u16, 1)
        }
    }
    #[inline(always)]
    pub fn height(&self, x: i32, z: i32) -> i32 {
        if (x as usize) >= self.meta.width || (z as usize) >= self.meta.depth {
            0
        } else {
            self.top[z as usize * self.meta.width + x as usize] as i32
        }
    }
}
type R<T> = Result<T, String>;
struct Nbt<'a>(&'a [u8]);
impl<'a> Nbt<'a> {
    fn take(&mut self, n: usize) -> R<&'a [u8]> {
        if self.0.len() < n {
            return Err("区块 NBT 截断".into());
        }
        let (a, b) = self.0.split_at(n);
        self.0 = b;
        Ok(a)
    }
    fn byte(&mut self) -> R<u8> {
        Ok(self.take(1)?[0])
    }
    fn int(&mut self) -> R<i32> {
        Ok(i32::from_be_bytes(self.take(4)?.try_into().unwrap()))
    }
    fn count(&mut self) -> R<usize> {
        let n = self.int()? as usize;
        if n > MAX_NBT {
            return Err("区块 NBT 长度异常".into());
        }
        Ok(n)
    }
    fn text(&mut self) -> R<&'a [u8]> {
        let n = u16::from_be_bytes(self.take(2)?.try_into().unwrap()) as usize;
        self.take(n)
    }
    fn word(&mut self) -> R<&'a str> {
        std::str::from_utf8(self.text()?).map_err(|_| "无效方块标识".into())
    }
    fn skip(&mut self, t: u8, depth: u8) -> R<()> {
        if depth > 64 {
            return Err("区块 NBT 嵌套过深".into());
        }
        match t {
            1..=4 => {
                self.take(1 << (t - 1))?;
            }
            5 | 6 => {
                self.take(1 << (t - 3))?;
            }
            7 | 11 | 12 => {
                let n = self.count()?;
                self.take(
                    n * if t == 7 {
                        1
                    } else if t == 11 {
                        4
                    } else {
                        8
                    },
                )?;
            }
            8 => {
                self.text()?;
            }
            9 => {
                let k = self.byte()?;
                let n = self.count()?;
                if n > self.0.len() {
                    return Err("区块 NBT 列表过长".into());
                }
                for _ in 0..n {
                    self.skip(k, depth + 1)?
                }
            }
            10 => loop {
                let f = self.byte()?;
                if f == 0 {
                    break;
                }
                self.text()?;
                self.skip(f, depth + 1)?
            },
            _ => return Err(format!("未知 NBT 标记 {t}")),
        }
        Ok(())
    }
    fn palette_name(&mut self) -> R<String> {
        let mut props = vec![];
        let mut id = None;
        loop {
            let t = self.byte()?;
            if t == 0 {
                break;
            }
            match (t, self.text()?) {
                (8, b"Name") => id = Some(self.word()?),
                (10, b"Properties") => loop {
                    let k = self.byte()?;
                    if k == 0 {
                        break;
                    }
                    if k != 8 {
                        return Err("方块属性不是字符串".into());
                    }
                    let key = self.word()?;
                    let v = self.word()?;
                    props.push(format!("{key}={v}"))
                },
                _ => self.skip(t, 0)?,
            }
        }
        let name = id.ok_or("调色板缺少方块名称")?;
        if matches!(
            name,
            "minecraft:cave_air"
                | "minecraft:void_air"
                | "minecraft:structure_void"
                | "minecraft:barrier"
                | "minecraft:light"
        ) {
            return Ok("minecraft:air".into());
        }
        props.sort();
        if props.is_empty() {
            Ok(name.to_owned())
        } else {
            Ok(format!("{name}[{}]", props.join(",")))
        }
    }
}
struct Pack {
    w: World,
    lut: HashMap<String, u16>,
    raw: HashMap<Vec<u8>, u16>,
    cache: Vec<u32>,
    seen: Vec<bool>,
    tiles: HashSet<(i32, i32)>,
}
impl Pack {
    fn state(&mut self, c: &mut Nbt) -> R<u16> {
        let start = c.0;
        c.skip(10, 0)?;
        let item = &start[..start.len() - c.0.len()];
        if let Some(&n) = self.raw.get(item) {
            return Ok(n);
        }
        let s = Nbt(item).palette_name()?;
        let n = if let Some(&n) = self.lut.get(&s) {
            n
        } else {
            let n = self.w.meta.states.len();
            if n >= 8192 || s.len() > 1024 {
                return Err("全图调色板超限".into());
            }
            self.w.meta.states.push(s.clone());
            self.lut.insert(s, n as u16);
            n as u16
        };
        if self.raw.len() < 16384 {
            self.raw.insert(item.to_vec(), n);
        }
        Ok(n)
    }
    fn intern(&mut self, b: [u16; 64]) -> u32 {
        if b == [b[0]; 64] {
            return b[0] as u32;
        }
        let mut hash = 0x1f346cdf129813bdu64;
        let mut small = [0u8; 64];
        let mut hi = 0;
        for (i, v) in b.iter().enumerate() {
            hi |= v;
            small[i] = *v as u8
        }
        for q in small.chunks_exact(8) {
            hash =
                (hash ^ u64::from_le_bytes(q.try_into().unwrap())).wrapping_mul(0x9e3779b97f4a7c15)
        }
        let slot = ((hash ^ (hash >> 32)) as usize) & (self.cache.len() - 1);
        let prev = self.cache[slot];
        let next = if hi > 255 {
            if prev & WIDE != 0 && self.w.wide[(prev & !WIDE) as usize] == b {
                return prev;
            }
            self.w.wide.push(b);
            WIDE | (self.w.wide.len() - 1) as u32
        } else {
            if prev != 0 && prev & WIDE == 0 && self.w.bricks[prev as usize - MIXED] == small {
                return prev;
            }
            self.w.bricks.push(small);
            (MIXED + self.w.bricks.len() - 1) as u32
        };
        self.cache[slot] = next;
        next
    }
    fn section(&mut self, c: &mut Nbt, x: usize, z: usize, sy: usize) -> R<()> {
        let mut pal = Vec::new();
        let mut data = &[][..];
        loop {
            let t = c.byte()?;
            if t == 0 {
                break;
            }
            match (t, c.text()?) {
                (9, b"palette") => {
                    let kind = c.byte()?;
                    let n = c.count()?;
                    if kind != 10 || !(1..=4096).contains(&n) {
                        return Err("非法调色板长度".into());
                    }
                    for _ in 0..n {
                        pal.push(self.state(c)?)
                    }
                }
                (12, b"data") => {
                    let n = c.count()?;
                    data = c.take(n * 8)?
                }
                _ => c.skip(t, 0)?,
            }
        }
        if pal.is_empty() {
            return Err("缺少区块调色板".into());
        }
        let width = self.w.meta.width;
        let chunk = z * (width / 16) + x;
        let pos = chunk * (self.w.meta.height / 16) + sy;
        if pal.len() == 1 {
            let s = pal[0];
            self.w.cells[pos] = s as u32;
            if s != 0 {
                self.w.meta.non_air += 4096;
                let top = (sy + 1) as u16 * 16;
                for k in 0..16 {
                    let p = (z * 16 + k) * width + x * 16;
                    self.w.top[p..p + 16].fill(top)
                }
                self.w.hi[chunk] = top;
            }
            return Ok(());
        }
        let bits = (usize::BITS - (pal.len() - 1).leading_zeros()).max(4);
        let mask = (1u64 << bits) - 1;
        let mut a = [0u16; 4096];
        let mut n = 0;
        if data.len() != 4096usize.div_ceil(64 / bits as usize) * 8 {
            return Err("区块状态长度异常".into());
        }
        for word in data.chunks_exact(8) {
            let mut v = u64::from_be_bytes(word.try_into().unwrap());
            for _ in 0..(64 / bits) {
                if n == 4096 {
                    break;
                }
                let s = *pal.get((v & mask) as usize).ok_or("区块状态索引超限")?;
                a[n] = s;
                n += 1;
                v >>= bits;
                self.w.meta.non_air += (s != 0) as u64
            }
        }
        let mut sector = [0u32; 64];
        let mut brick = [0u16; 64];
        for l in 0..4 {
            for j in 0..4 {
                for i in 0..4 {
                    for dy in 0..4 {
                        for dz in 0..4 {
                            let src = (4 * l + dy) * 256 + (j * 4 + dz) * 16 + i * 4;
                            let dst = dy * 16 + dz * 4;
                            brick[dst..dst + 4].copy_from_slice(&a[src..src + 4])
                        }
                    }
                    sector[l * 16 + j * 4 + i] = self.intern(brick)
                }
            }
        }
        self.w.cells[pos] = (MIXED + self.w.sectors.len()) as u32;
        self.w.sectors.push(sector);
        for j in 0..16 {
            for i in 0..16 {
                let idx = (z * 16 + j) * width + x * 16 + i;
                for k in (0..16).rev() {
                    if a[k * 256 + j * 16 + i] != 0 {
                        let val = (sy * 16 + k + 1) as u16;
                        self.w.top[idx] = val;
                        self.w.hi[chunk] = self.w.hi[chunk].max(val);
                        break;
                    }
                }
            }
        }
        Ok(())
    }
    fn chunk(&mut self, bytes: &[u8], cx: i32, cz: i32) -> R<()> {
        let [ox, oy, oz] = self.w.meta.origin;
        let x = (cx - ox / 16) as usize;
        let z = (cz - oz / 16) as usize;
        let width = self.w.meta.width / 16;
        if x >= width || z >= self.w.meta.depth / 16 || self.seen[z * width + x] {
            return Err("区块坐标异常".into());
        }
        let mut c = Nbt(bytes);
        if c.byte()? != 10 {
            return Err("无效的区块 NBT".into());
        }
        c.text()?;
        let mut full = false;
        let mut found = false;
        let mut rows = vec![];
        loop {
            let t = c.byte()?;
            if t == 0 {
                break;
            }
            match (t, c.text()?) {
                (3, b"xPos") => {
                    if c.int()? != cx {
                        return Err("区块 X 不一致".into());
                    }
                }
                (3, b"zPos") => {
                    if c.int()? != cz {
                        return Err("区块 Z 不一致".into());
                    }
                }
                (8, b"Status") => full = matches!(c.word()?, "full" | "minecraft:full"),
                (9, b"sections") => {
                    let kind = c.byte()?;
                    let count = c.count()?;
                    if count > 128 || kind != 10 && count != 0 {
                        return Err("区块分层异常".into());
                    }
                    found = true;
                    for _ in 0..count {
                        let mut section = None;
                        let mut states = None;
                        loop {
                            let f = c.byte()?;
                            if f == 0 {
                                break;
                            }
                            match (f, c.text()?) {
                                (1, b"Y") => section = Some(c.byte()? as i8 as i32 - oy / 16),
                                (10, b"block_states") => {
                                    states = Some(c.0);
                                    c.skip(10, 0)?
                                }
                                _ => c.skip(f, 0)?,
                            }
                        }
                        if let (Some(n), Some(s)) = (section, states) {
                            if n >= 0 && n < self.w.meta.height as i32 / 16 {
                                rows.push((n, s))
                            }
                        }
                    }
                }
                _ => c.skip(t, 0)?,
            }
        }
        if !full || !found {
            return Err("存在未完成或旧格式区块".into());
        }
        rows.sort_unstable_by_key(|r| r.0);
        for (n, s) in rows {
            self.section(&mut Nbt(s), x, z, n as usize)?
        }
        self.w.meta.chunks += 1;
        self.seen[z * width + x] = true;
        self.tiles.insert((cx.div_euclid(2), cz.div_euclid(2)));
        if self.w.memory() > MAX_MIXED_BYTES {
            return Err("已达到全图内存预算".into());
        }
        Ok(())
    }
}
fn io(e: std::io::Error) -> String {
    e.to_string()
}
pub fn pack(s: &Source, mut progress: impl FnMut(usize) -> R<()>) -> R<World> {
    let w = World::new(s)?;
    let total = w.hi.len();
    let mut p = Pack {
        w,
        lut: HashMap::from([("minecraft:air".into(), 0)]),
        raw: HashMap::new(),
        cache: vec![0; 1 << 20],
        tiles: HashSet::new(),
        seen: vec![false; total],
    };
    let mut region = Vec::new();
    let mut decoded = vec![];
    for r in &s.regions {
        // One sequential read per region. Seeking twice per chunk through the
        // Windows filesystem makes the entire first view wait for 500k small reads.
        let f = File::open(&r.file).map_err(io)?;
        region.clear();
        let limit = 128 * 1024 * 1024;
        f.take(limit + 1).read_to_end(&mut region).map_err(io)?;
        if region.len() < 8192 || region.len() > limit as usize {
            return Err("区域文件大小超出全景范围".into());
        }
        let head = &region[..4096];
        for slot in 0..1024 {
            if slot % 64 == 0 {
                progress(p.w.meta.chunks)?
            }
            let at = slot * 4;
            let address = u32::from_be_bytes(head[at..at + 4].try_into().unwrap());
            if address == 0 {
                continue;
            }
            let offset = address >> 8;
            let cap = (address & 255) * 4096;
            if offset < 2 || cap == 0 {
                return Err("存档区块索引无效".into());
            }
            let pos = offset as usize * 4096;
            let n = region.get(pos..pos + 4).ok_or("区块位置越界")?;
            let size = u32::from_be_bytes(n.try_into().unwrap());
            if size < 2 || size > cap - 4 {
                return Err("存档区块长度无效".into());
            }
            let body = region
                .get(pos + 4..pos + 4 + size as usize)
                .ok_or("区块数据截断")?;
            decoded.clear();
            let stream: &mut dyn Read = match body[0] {
                1 => &mut GzDecoder::new(&body[1..]),
                2 => &mut ZlibDecoder::new(&body[1..]),
                3 => &mut &body[1..],
                _ => return Err("该区块需要兼容读取器".into()),
            };
            stream
                .take(MAX_NBT as u64 + 1)
                .read_to_end(&mut decoded)
                .map_err(io)?;
            if decoded.len() > MAX_NBT {
                return Err("区块解压超限".into());
            }
            let cx = r.x.checked_mul(32).ok_or("区域 X 超限")? + slot as i32 % 32;
            let cz = r.z.checked_mul(32).ok_or("区域 Z 超限")? + slot as i32 / 32;
            p.chunk(&decoded, cx, cz)
                .map_err(|e| format!("区块 ({cx}, {cz}) · {e}"))?;
        }
    }
    if p.w.meta.chunks != s.chunk_count {
        return Err("读取期间区块数量发生变化".into());
    }
    p.w.meta.missing = total - s.chunk_count;
    p.w.meta.tiles = p.tiles.len();
    progress(s.chunk_count)?;
    Ok(p.w)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn tag(buf: &mut Vec<u8>, tag: u8, name: &str) {
        buf.push(tag);
        string(buf, name);
    }
    fn string(buf: &mut Vec<u8>, s: &str) {
        buf.extend_from_slice(&(s.len() as u16).to_be_bytes());
        buf.extend_from_slice(s.as_bytes());
    }
    fn fixture() -> (PathBuf, Source) {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("tw-panorama-{}-{nonce}", std::process::id()));
        fs::create_dir(&path).unwrap();
        let mut nbt = vec![];
        tag(&mut nbt, 10, "");
        tag(&mut nbt, 8, "Status");
        string(&mut nbt, "minecraft:full");
        tag(&mut nbt, 9, "sections");
        nbt.extend_from_slice(&[10, 0, 0, 0, 1]);
        tag(&mut nbt, 10, "block_states");
        tag(&mut nbt, 9, "palette");
        nbt.extend_from_slice(&[10, 0, 0, 0, 2]);
        for name in ["minecraft:air", "minecraft:stone"] {
            tag(&mut nbt, 8, "Name");
            string(&mut nbt, name);
            nbt.push(0);
        }
        tag(&mut nbt, 12, "data");
        nbt.extend_from_slice(&256i32.to_be_bytes());
        for i in 0..256 {
            let word = if i == 0 {
                1u64
            } else if i == 255 {
                1u64 << 60
            } else {
                0
            };
            nbt.extend_from_slice(&word.to_be_bytes());
        }
        nbt.push(0);
        tag(&mut nbt, 1, "Y");
        nbt.extend_from_slice(&[0xfc, 0, 0]);
        let mut file = vec![0; 12288];
        file[2] = 2;
        file[3] = 1;
        file[8192..8196].copy_from_slice(&(nbt.len() as i32 + 1).to_be_bytes());
        file[8196] = 3;
        file[8197..8197 + nbt.len()].copy_from_slice(&nbt);
        let f = path.join("r.-1.0.mca");
        fs::write(&f, file).unwrap();
        (
            path,
            Source {
                revision: "a".repeat(64),
                world_uuid: "fixture".into(),
                minecraft: "1.21.11".into(),
                bounds: [-512, 0, -465, 15],
                min_y: -64,
                max_y: 319,
                chunk_count: 1,
                regions: vec![Region {
                    file: f,
                    x: -1,
                    z: 0,
                }],
            },
        )
    }
    #[test]
    fn negative_origin_and_sparse_sections_round_trip() {
        let (root, mut s) = fixture();
        let w = pack(&s, |_| Ok(())).unwrap();
        assert_eq!(w.meta.origin, [-512, -64, 0]);
        assert_eq!(w.meta.missing, 2);
        assert_eq!(w.meta.non_air, 2);
        assert_eq!(w.lookup(0, 0, 0).0, 1);
        assert_eq!(w.lookup(15, 15, 15).0, 1);
        assert_eq!(w.lookup(14, 15, 15).0, 0);
        assert_eq!(w.height(15, 15), 16);
        super::super::cache::store(&root, &s, &w).unwrap();
        let read = super::super::cache::load(&root, &s).unwrap();
        assert_eq!(read.lookup(15, 15, 15), w.lookup(15, 15, 15));
        assert_eq!(read.hi, w.hi);
        s.revision = "b".repeat(64);
        assert!(super::super::cache::load(&root, &s).is_err());
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn cancelled_or_corrupt_source_cannot_be_published() {
        let (root, s) = fixture();
        assert!(pack(&s, |_| Err("cancelled".into())).is_err());
        fs::write(&s.regions[0].file, [0; 128]).unwrap();
        assert!(pack(&s, |_| Ok(())).is_err());
        assert!(!root.join("volume-cache/full-scene.bin").exists());
        fs::remove_dir_all(root).unwrap();
    }
}
