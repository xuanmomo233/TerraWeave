//! The webview keeps reusable model faces in the GPU. The native volume stays
//! authoritative. No frame-sized pixel or picking downloads during navigation.
use super::{pick, Face, Scene, V};
use std::sync::atomic::{AtomicBool, Ordering};

const DIR: [(i32, i32, i32); 6] = [
    (-1, 0, 0),
    (1, 0, 0),
    (0, -1, 0),
    (0, 1, 0),
    (0, 0, -1),
    (0, 0, 1),
];
pub(super) fn boundary(p: V, n: V) -> Option<usize> {
    for (i, &(x, y, z)) in DIR.iter().enumerate() {
        let dir = V(x as f32, y as f32, z as f32);
        if n.dot(dir) > 0.99999 && (p.dot(dir) - ((i % 2) as f32)).abs() < 0.0001 {
            return Some(i);
        }
    }
    None
}
pub(super) fn opaque_cube(faces: &[Face], kind: u8) -> bool {
    if matches!(kind, 1 | 2 | 4) {
        return false;
    }
    let mut sides = 0;
    for f in faces {
        if let Some(k) = f.boundary {
            if (f.u.dot(f.u) - 1.).abs() < 0.0001 && (f.v.dot(f.v) - 1.).abs() < 0.0001 {
                sides |= 1 << k
            }
        }
    }
    sides == 63
}
#[inline]
fn emit(out: &mut Vec<u8>, pos: [i32; 3], template: u32, c: V, alpha: u8) {
    for n in pos {
        out.extend_from_slice(&(n as u16).to_le_bytes())
    }
    out.extend_from_slice(&(template as u16).to_le_bytes());
    out.extend_from_slice(&c.rgb());
    out.push(alpha);
}
impl Scene {
    pub fn gpu_face_count(&self) -> u32 {
        self.data.face_count
    }
    fn tile_faces(
        &self,
        tx: usize,
        tz: usize,
        stop: &AtomicBool,
        buf: &mut Vec<u8>,
    ) -> Result<(), String> {
        const S: usize = 34;
        const N: usize = S * S;
        let w = &self.world;
        let meta = &w.meta;
        if tx >= meta.width.div_ceil(32)
            || tz >= meta.depth.div_ceil(32)
            || self.data.face_count > 65535
        {
            return Err("全景模型超限".into());
        }
        let x0 = tx as i32 * 32;
        let z0 = tz as i32 * 32;
        let mut grid = vec![0u16; N * (meta.height + 2)];
        let mut solid = vec![0u8; N * (meta.height + 2)];
        let mut highest = 0;
        for dz in 0..34 {
            for dx in 0..34 {
                let x = x0 + dx - 1;
                let z = z0 + dz - 1;
                let h = w.height(x, z);
                highest = highest.max(h);
                let mut y = 0;
                while y < h {
                    let (id, step) = w.lookup(x, y, z);
                    let end = ((y & -step) + step).min(h);
                    let state = &self.data.forms[id as usize];
                    let fill = if state.solid {
                        1
                    } else if state.kind == 4 {
                        2
                    } else if state.kind == 1 {
                        3
                    } else {
                        0
                    };
                    for v in y..end {
                        let i = (v + 1) as usize * N + dz as usize * S + dx as usize;
                        grid[i] = id;
                        solid[i] = fill
                    }
                    y = end
                }
            }
        }
        let mut transparent = Vec::new();
        let start = buf.len();
        buf.resize(start + 12, 0);
        for y in 0..highest {
            if stop.load(Ordering::Relaxed) {
                return Err("全景已取消".into());
            }
            for dz in 1..=32 {
                for dx in 1..=32 {
                    let i = (y + 1) as usize * N + dz * S + dx;
                    let id = grid[i];
                    if id == 0 {
                        continue;
                    }
                    let adj = [i - 1, i + 1, i - N, i + N, i - S, i + S];
                    if adj.iter().all(|&n| solid[n] == 1) {
                        continue;
                    }
                    let x = x0 + dx as i32 - 1;
                    let z = z0 + dz as i32 - 1;
                    let model = &self.data.forms[id as usize];
                    let pt = [x, y, z];
                    if model.kind == 4 {
                        for side in 0..6 {
                            if matches!(solid[adj[side]], 1 | 2) {
                                continue;
                            }
                            let mut depth = 1;
                            while depth < y && depth < 65 && solid[i - depth as usize * N] == 2 {
                                depth += 1
                            }
                            let deep = (depth as f32 * 0.075).min(1.);
                            let sun = (self.shade[z as usize * meta.width + x as usize] as f32
                                * 0.25
                                - y as f32
                                - 1.)
                                .clamp(0., 1.);
                            let col = V(31., 131., 159.)
                                .mix(V(27., 98., 142.), deep)
                                .mix(V(21., 57., 99.), (depth as f32 * 0.013).min(1.))
                                * (1.0 - sun * 0.22);
                            emit(
                                &mut transparent,
                                pt,
                                side as u32,
                                col,
                                (100. + 150. * deep) as u8,
                            )
                        }
                    }
                    if model.variants.is_empty() {
                        continue;
                    }
                    let shape = pick(
                        model,
                        x + meta.origin[0],
                        y + meta.origin[1],
                        z + meta.origin[2],
                    );
                    let mut dim = 0.;
                    for (a, _, b) in [DIR[0], DIR[1], DIR[4], DIR[5]] {
                        dim += (w.height(x + a, z + b) - y - 1).clamp(0, 2) as f32
                    }
                    let ao = 1.0 - dim * if model.kind == 1 { 0.025 } else { 0.035 };
                    for (f, face) in shape.faces.iter().enumerate() {
                        if let Some(side) = face.boundary {
                            let q = adj[side];
                            if solid[q] == 1
                                || ((model.kind == 1 || model.kind == 2) && grid[q] == id)
                            {
                                continue;
                            }
                        }
                        let color =
                            self.light(V(149., 149., 149.), face.n, x, y, z, model.kind, false)
                                * ao;
                        let idx = shape.first + f as u32;
                        if model.kind == 2 {
                            emit(&mut transparent, pt, idx, color, 122)
                        } else {
                            emit(buf, pt, idx, color, 255)
                        }
                    }
                }
            }
            if buf.len() + transparent.len() > 32 * 1024 * 1024 {
                return Err("图块几何超出单次预算".into());
            }
        }
        let opaque = (buf.len() - start - 12) / 12;
        for (j, v) in [opaque, transparent.len() / 12, highest as usize]
            .iter()
            .enumerate()
        {
            buf[start + j * 4..start + j * 4 + 4].copy_from_slice(&(*v as u32).to_le_bytes())
        }
        buf.extend(transparent);
        Ok(())
    }
    pub fn faces(&self, tiles: &[[usize; 2]], cancel: &AtomicBool) -> Result<Vec<u8>, String> {
        if tiles.is_empty() || tiles.len() > 12 {
            return Err("无效的全景图块批次".into());
        }
        let mut bytes = Vec::new();
        for &[x, z] in tiles {
            self.tile_faces(x, z, cancel, &mut bytes)?;
        }
        Ok(bytes)
    }
}
