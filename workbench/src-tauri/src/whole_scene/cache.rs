//! Project-local, disposable, revision-bound geometry. No derived files go in the save.
use super::world::{Meta, Source, World};
use flate2::{read::ZlibDecoder, write::ZlibEncoder, Compression};
use std::{
    fs,
    io::{self, BufReader, BufWriter, Read, Write},
    path::Path,
};
const MAGIC: &[u8; 8] = b"TWFULL03";
const LIMIT: usize = 1_350_000_000;
fn invalid() -> io::Error {
    io::Error::from(io::ErrorKind::InvalidData)
}
fn words(out: &mut impl Write, items: impl Iterator<Item = u32>) -> io::Result<()> {
    let mut buf = Vec::with_capacity(65536);
    for n in items {
        buf.extend_from_slice(&n.to_le_bytes());
        if buf.len() >= 65536 {
            out.write_all(&buf)?;
            buf.clear()
        }
    }
    out.write_all(&buf)
}
fn read32(input: &mut impl Read) -> io::Result<usize> {
    let mut b = [0u8; 4];
    input.read_exact(&mut b)?;
    Ok(u32::from_le_bytes(b) as usize)
}
fn shorts(out: &mut impl Write, v: &[u16]) -> io::Result<()> {
    words(
        out,
        v.chunks_exact(2)
            .map(|p| p[0] as u32 | ((p[1] as u32) << 16)),
    )?;
    if v.len() % 2 != 0 {
        out.write_all(&v[v.len() - 1].to_le_bytes())?;
    }
    Ok(())
}
fn fill32(r: &mut impl Read, items: &mut [u32]) -> io::Result<()> {
    let mut buf = [0u8; 65536];
    for a in items.chunks_mut(16384) {
        r.read_exact(&mut buf[..a.len() * 4])?;
        for (x, bytes) in a.iter_mut().zip(buf.chunks_exact(4)) {
            *x = u32::from_le_bytes(bytes.try_into().unwrap())
        }
    }
    Ok(())
}
fn fill16(r: &mut impl Read, items: &mut [u16]) -> io::Result<()> {
    let mut buf = [0u8; 65536];
    for a in items.chunks_mut(32768) {
        r.read_exact(&mut buf[..a.len() * 2])?;
        for (x, bytes) in a.iter_mut().zip(buf.chunks_exact(2)) {
            *x = u16::from_le_bytes(bytes.try_into().unwrap())
        }
    }
    Ok(())
}
pub fn load(root: &Path, s: &Source) -> io::Result<World> {
    let mut f = BufReader::new(fs::File::open(root.join("volume-cache/full-scene.bin"))?);
    let mut magic = [0u8; 8];
    let mut stamp = [0; 64];
    f.read_exact(&mut magic)?;
    f.read_exact(&mut stamp)?;
    if &magic != MAGIC || stamp != s.revision.as_bytes() {
        return Err(invalid());
    }
    let mut r = ZlibDecoder::new(f);
    let len = read32(&mut r)?;
    if len > 8 * 1024 * 1024 {
        return Err(invalid());
    }
    let mut b = vec![0; len];
    r.read_exact(&mut b)?;
    let meta: Meta = serde_json::from_slice(&b)?;
    let mut w = World::new(s).map_err(|_| invalid())?;
    if meta.origin != w.meta.origin
        || meta.width != w.meta.width
        || meta.depth != w.meta.depth
        || meta.height != w.meta.height
        || meta.chunks != s.chunk_count
        || meta.states.len() > 8192
        || meta.states.first().map(String::as_str) != Some("minecraft:air")
    {
        return Err(invalid());
    }
    w.meta = meta;
    let n = read32(&mut r)?;
    let b = read32(&mut r)?;
    let a = read32(&mut r)?;
    if n > w.cells.len() || w.memory() + n * 256 + b * 64 + a * 128 > LIMIT {
        return Err(invalid());
    }
    fill32(&mut r, &mut w.cells)?;
    fill16(&mut r, &mut w.top)?;
    fill16(&mut r, &mut w.hi)?;
    w.sectors.resize(n, [0; 64]);
    w.bricks.resize(b, [0; 64]);
    w.wide.resize(a, [0; 64]);
    fill32(&mut r, w.sectors.as_flattened_mut())?;
    r.read_exact(w.bricks.as_flattened_mut())?;
    fill16(&mut r, w.wide.as_flattened_mut())?;
    if r.read(&mut [0u8; 1])? != 0 || !w.valid() {
        return Err(invalid());
    }
    Ok(w)
}
pub fn store(root: &Path, s: &Source, w: &World) -> io::Result<()> {
    let dir = root.join("volume-cache");
    fs::create_dir_all(&dir)?;
    let tmp = dir.join(format!("full-scene-{}.part", std::process::id()));
    let output = || -> io::Result<()> {
        let mut f = BufWriter::new(fs::File::create(&tmp)?);
        f.write_all(MAGIC)?;
        f.write_all(s.revision.as_bytes())?;
        let mut out = ZlibEncoder::new(f, Compression::fast());
        let bytes = serde_json::to_vec(&w.meta)?;
        out.write_all(&(bytes.len() as u32).to_le_bytes())?;
        out.write_all(&bytes)?;
        words(
            &mut out,
            [w.sectors.len(), w.bricks.len(), w.wide.len()]
                .into_iter()
                .map(|n| n as u32),
        )?;
        words(&mut out, w.cells.iter().copied())?;
        shorts(&mut out, &w.top)?;
        shorts(&mut out, &w.hi)?;
        words(&mut out, w.sectors.as_flattened().iter().copied())?;
        out.write_all(w.bricks.as_flattened())?;
        shorts(&mut out, w.wide.as_flattened())?;
        out.finish()?.flush()?;
        fs::rename(&tmp, dir.join("full-scene.bin"))
    };
    let result = output();
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}
