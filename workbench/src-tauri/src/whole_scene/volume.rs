//! GPU storage for the exact 3-D block field. A dictionary entry lists all
//! occupied intervals in a vertical column. Gaps are air, not interpolated
//! surfaces. The height bounds are conservative skip distances only.
use super::world::World;
use std::{
    collections::HashMap,
    sync::atomic::{AtomicBool, Ordering},
};

type Result<T> = std::result::Result<T, String>;
const END: u32 = 1 << 31;
const PTR: u32 = (1 << 23) - 1;
pub(super) struct Packed {
    columns: Vec<u32>,
    intervals: Vec<u32>,
    bounds: Vec<u32>,
    non_air: u64,
}
impl Packed {
    pub fn page(&self, part: usize, start: usize, len: usize) -> Result<Vec<u8>> {
        let words = match part {
            0 => &[
                self.columns.len() as u32,
                self.intervals.len() as u32,
                self.bounds.len() as u32,
                self.non_air as u32,
                (self.non_air >> 32) as u32,
            ][..],
            1 => &self.columns,
            2 => &self.intervals,
            3 => &self.bounds,
            _ => return Err("无效的体素索引类型".into()),
        };
        let data = if part == 0 {
            words
        } else {
            if len == 0 || len > 1_048_576 || start > words.len() || len > words.len() - start {
                return Err("体素索引范围无效".into());
            }
            &words[start..start + len]
        };
        let mut result = Vec::with_capacity(data.len() * 4);
        for n in data {
            result.extend_from_slice(&n.to_le_bytes());
        }
        Ok(result)
    }
}

// Each interval is [bottom:9,top:9,palette:13,last:1] inclusive, highest first.
// A 4-word entry fits in one RGBA32UI fetch. Long columns continue into the
// next texel, even across row boundaries.
fn column(world: &World, x: i32, z: i32, out: &mut Vec<u32>) -> u64 {
    out.clear();
    let mut count = 0;
    let mut y = world.height(x, z) - 1;
    while y >= 0 {
        let (id, span) = world.lookup(x, y, z);
        let lo = y & -span;
        if id != 0 {
            count += (y - lo + 1) as u64;
            let s = (id as u32) << 18;
            if let Some(p) = out
                .last_mut()
                .filter(|v| **v >> 18 == s >> 18 && **v & 511 == y as u32 + 1)
            {
                *p = (*p & !511) | lo as u32;
            } else {
                out.push(s | ((y as u32) << 9) | lo as u32)
            }
        }
        y = lo - 1;
    }
    if let Some(p) = out.last_mut() {
        *p |= END
    }
    count
}

struct Part {
    heads: Vec<u32>,
    runs: Vec<u32>,
    count: u64,
}
fn encode_rows(w: &World, start: usize, end: usize, stop: &AtomicBool) -> Result<Part> {
    let width = w.meta.width;
    let mut heads = Vec::with_capacity((end - start) * width);
    let mut count = 0;
    let mut dict: HashMap<Vec<u32>, u32> = HashMap::new();
    let mut runs = Vec::new();
    let mut scratch = Vec::with_capacity(w.meta.height);
    for z in start..end {
        if stop.load(Ordering::Relaxed) {
            return Err("全图任务已取消".into());
        }
        for x in 0..width {
            let top = w.top[z * width + x] as u32;
            if top == 0 {
                heads.push(0);
                continue;
            }
            count += column(w, x as i32, z as i32, &mut scratch);
            let offset = if let Some(n) = dict.get(scratch.as_slice()) {
                *n
            } else {
                let n = (runs.len() / 4) as u32 + 1;
                if n > PTR || dict.len() >= 1_200_000 {
                    return Err("区块状态过于分散，使用原生全图渲染".into());
                }
                runs.extend_from_slice(&scratch);
                runs.resize(runs.len().next_multiple_of(4), 0);
                dict.insert(scratch.clone(), n);
                n
            };
            heads.push(((top - 1) << 23) | offset);
        }
    }
    Ok(Part { heads, runs, count })
}

pub(super) fn encode(world: &World, stop: &AtomicBool) -> Result<Packed> {
    let w = world.meta.width;
    let d = world.meta.depth;
    let mut columns = Vec::with_capacity(w * d);
    let mut intervals = Vec::new();
    let mut non_air = 0;
    // Use a small number of independent dictionaries, then relocate their
    // indices. No shared hash table on the hot path.
    std::thread::scope(|scope| -> Result<()> {
        let group = d.div_ceil(4);
        let mut workers = vec![];
        for z in (0..d).step_by(group) {
            workers.push(scope.spawn(move || encode_rows(world, z, (z + group).min(d), stop)));
        }
        for worker in workers {
            let part = worker.join().map_err(|_| "生成方块索引失败".to_owned())??;
            non_air += part.count;
            let offset = (intervals.len() / 4) as u32;
            if part.runs.len() + intervals.len() > PTR as usize * 4 {
                return Err("全图体素表超过显存预算".into());
            }
            intervals.extend(part.runs);
            columns.extend(
                part.heads
                    .into_iter()
                    .map(|v| if v == 0 { 0 } else { v + offset }),
            );
        }
        Ok(())
    })?;
    if non_air != world.meta.non_air || columns.len() != w * d {
        return Err("全图方块计数不符".into());
    }
    if intervals.is_empty() {
        intervals.resize(4, 0)
    }
    // For each 4x4 footprint, encode the upper bounds for 4,16,64,256
    // columns. A ray may jump to a cell boundary only when the entire
    // intervening segment is proved empty. The value 255 denotes 512.
    // A second word can prove that an entire 4³ to 64³ traversal is
    // inside clear water. These spans exclude plants, glass and solids.
    let water_id = world
        .meta
        .states
        .iter()
        .position(|v| v == "minecraft:water[level=0]" || v == "minecraft:water");
    let mut bounds = vec![0u32; w * d / 8];
    for (i, pitch) in [4usize, 16, 64, 256].into_iter().enumerate() {
        for z in (0..d).step_by(pitch) {
            if stop.load(Ordering::Relaxed) {
                return Err("全图任务已取消".into());
            }
            for x in (0..w).step_by(pitch) {
                let mut h = 0u16;
                let mut wet_top = 512u32;
                let mut wet_bottom = 0u32;
                for j in z..(z + pitch).min(d) {
                    for k in j * w + x..j * w + (x + pitch).min(w) {
                        h = h.max(world.top[k]);
                        if i <= 2 && wet_top > wet_bottom {
                            let at = columns[k] & PTR;
                            if at == 0 {
                                wet_top = 0;
                                continue;
                            }
                            let span = intervals[(at as usize - 1) * 4];
                            if Some(((span >> 18) & 8191) as usize) != water_id {
                                wet_top = 0;
                                continue;
                            }
                            wet_top = wet_top.min(((span >> 9) & 511) + 1);
                            wet_bottom = wet_bottom.max(span & 511);
                        }
                    }
                }
                let v = (h.div_ceil(2).min(255) as u32) << (i * 8);
                for j in z / 4..(z + pitch).min(d) / 4 {
                    for k in j * (w / 4) + x / 4..j * (w / 4) + (x + pitch).min(w) / 4 {
                        bounds[k * 2] |= v;
                        if i <= 2 && wet_top > wet_bottom + 1 {
                            bounds[k * 2 + 1] =
                                wet_bottom | ((wet_top - 1) << 9) | ((pitch as u32) << 18)
                        }
                    }
                }
            }
        }
    }
    Ok(Packed {
        columns,
        intervals,
        bounds,
        non_air,
    })
}

#[cfg(test)]
mod tests {
    use super::super::world::Meta;
    use super::*;
    #[test]
    fn gap_acceleration_does_not_cross_obstructions_or_air() {
        let mut w = World {
            meta: Meta {
                width: 16,
                height: 64,
                depth: 16,
                states: vec![
                    "minecraft:air".into(),
                    "minecraft:water[level=0]".into(),
                    "minecraft:stone".into(),
                ],
                non_air: 3 * 4096,
                ..Meta::default()
            },
            cells: vec![2, 0, 1, 1],
            sectors: vec![],
            bricks: vec![],
            wide: vec![],
            top: vec![64; 256],
            hi: vec![64],
        };
        let cancel = AtomicBool::new(false);
        let a = encode(&w, &cancel).unwrap();
        assert_eq!(a.bounds[1] & 511, 32);
        assert_eq!((a.bounds[1] >> 9) & 511, 63);
        assert_eq!(a.intervals[0] >> 18 & 8191, 1);
        assert_eq!(a.intervals[1] & END, END);
        assert_eq!(a.intervals[1] >> 18 & 8191, 2);
        assert!(a.page(1, usize::MAX, 1).is_err());
        w.cells[3] = 2;
        let b = encode(&w, &cancel).unwrap();
        assert_eq!(b.bounds[1], 0);
    }
    #[test]
    fn floating_roof_glass_steps_and_cave_preserve_every_voxel() {
        let mut world = World {
            meta: Meta {
                width: 16,
                height: 384,
                depth: 16,
                ..Default::default()
            },
            cells: vec![0; 24],
            sectors: vec![],
            bricks: vec![],
            wide: vec![],
            top: vec![0; 256],
            hi: vec![0; 1],
        };
        for i in [0, 1, 2, 4, 8, 9, 13, 15, 18, 19, 20, 23] {
            world.cells[i] = if i == 8 { 350 } else { (i % 3 + 1) as u32 };
        }
        world.top.fill(384);
        world.meta.non_air = 12 * 4096;
        let cancel = AtomicBool::new(false);
        let packed = encode(&world, &cancel).unwrap();
        for x in 0..16 {
            for z in 0..16 {
                let p = packed.columns[z * 16 + x];
                let offset = ((p & PTR) - 1) as usize * 4;
                for y in 0..384 {
                    let mut decoded = 0;
                    for &a in &packed.intervals[offset..] {
                        if (a & 511) <= y && y <= ((a >> 9) & 511) {
                            decoded = (a >> 18) & 8191;
                            break;
                        }
                        if a & END != 0 {
                            break;
                        }
                    }
                    assert_eq!(decoded, world.lookup(x as i32, y as i32, z as i32).0 as u32)
                }
            }
        }
        assert!(packed.page(2, usize::MAX, 4).is_err());
        cancel.store(true, Ordering::Relaxed);
        assert!(encode(&world, &cancel).is_err());
    }
}
