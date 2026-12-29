use super::world::World;
#[path = "surfaces.rs"]
mod surfaces;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use serde_json::Value;
use std::sync::atomic::{AtomicBool, Ordering};
use std::{
    ops::{Add, Mul, Sub},
    path::Path,
};

#[derive(Clone, Copy, Default, Debug)]
pub struct V(pub f32, pub f32, pub f32);
impl Add for V {
    type Output = V;
    #[inline(always)]
    fn add(self, r: Self) -> V {
        V(self.0 + r.0, self.1 + r.1, self.2 + r.2)
    }
}
impl Sub for V {
    type Output = V;
    #[inline(always)]
    fn sub(self, r: Self) -> V {
        V(self.0 - r.0, self.1 - r.1, self.2 - r.2)
    }
}
impl Mul<f32> for V {
    type Output = V;
    #[inline(always)]
    fn mul(self, k: f32) -> V {
        V(self.0 * k, self.1 * k, self.2 * k)
    }
}
impl Mul<V> for V {
    type Output = V;
    #[inline(always)]
    fn mul(self, k: V) -> V {
        V(self.0 * k.0, self.1 * k.1, self.2 * k.2)
    }
}
impl V {
    pub fn dot(self, b: V) -> f32 {
        self.0 * b.0 + self.1 * b.1 + self.2 * b.2
    }
    fn cross(self, b: V) -> V {
        V(
            self.1 * b.2 - self.2 * b.1,
            self.2 * b.0 - self.0 * b.2,
            self.0 * b.1 - self.1 * b.0,
        )
    }
    fn unit(self) -> V {
        self * (1.0 / self.dot(self).sqrt())
    }
    fn inv(self) -> V {
        V(1. / self.0, 1. / self.1, 1. / self.2)
    }
    fn mix(self, b: V, f: f32) -> V {
        self + (b - self) * f
    }
    pub fn rgb(self) -> [u8; 3] {
        [self.0 as u8, self.1 as u8, self.2 as u8]
    }
}
const ZERO: V = V(0., 0., 0.);
fn num(q: &Value) -> f32 {
    q.as_f64().unwrap() as f32
}
#[derive(Clone, Copy)]
struct Face {
    p: V,
    u: V,
    v: V,
    n: V,
    uv: [f32; 6],
    tex: usize,
    boundary: Option<usize>,
}
struct Shape {
    faces: Vec<Face>,
    weight: u32,
    first: u32,
    solid: bool,
}
struct Material {
    variants: Vec<Shape>,
    total: u32,
    kind: u8,
    solid: bool,
}
struct Tex {
    texels: Vec<[u8; 4]>,
    mean: V,
}
struct Data {
    forms: Vec<Material>,
    tex: Vec<Tex>,
    water: usize,
    face_count: u32,
}
impl Data {
    fn read(defs: &Value, root: &Path, version: &str) -> Result<Self, String> {
        let mut forms = Vec::new();
        // The first six templates are the six faces of water, shared by all levels.
        let mut next_face = 6u32;
        for a in defs["blocks"].as_array().unwrap() {
            let name = a["name"].as_str().unwrap();
            let kind = if name.ends_with("leaves") {
                1
            } else if name.contains("glass") {
                2
            } else if name.contains("lantern") || name.ends_with("froglight") {
                3
            } else if name == "water" || name == "seagrass" {
                4
            } else if name.contains("grass") || name == "fern" || name == "moss_block" {
                5
            } else {
                0
            };
            let mut variants = vec![];
            let mut total = 0;
            for s in a["variants"].as_array().unwrap() {
                let weight = s["weight"].as_u64().unwrap() as u32;
                total += weight;
                let mut faces = vec![];
                for q in s["q"].as_array().unwrap() {
                    let v3 = |i: usize| V(num(&q[i]), num(&q[i + 1]), num(&q[i + 2]));
                    let p = v3(0);
                    let u = v3(3);
                    let v = v3(6);
                    let n = v.cross(u).unit();
                    faces.push(Face {
                        p,
                        u: u * (1. / u.dot(u)),
                        v: v * (1. / v.dot(v)),
                        n,
                        uv: std::array::from_fn(|i| num(&q[9 + i])),
                        tex: q[15].as_u64().unwrap() as usize,
                        boundary: surfaces::boundary(p, n),
                    });
                }
                let first = next_face;
                next_face += faces.len() as u32;
                let solid = surfaces::opaque_cube(&faces, kind);
                variants.push(Shape {
                    faces,
                    weight,
                    first,
                    solid,
                })
            }
            let solid = !variants.is_empty() && variants.iter().all(|v| v.solid);
            forms.push(Material {
                variants,
                total,
                kind,
                solid,
            })
        }
        let mut tex = vec![];
        for item in defs["materials"].as_array().ok_or("缺少材质表")? {
            let chunk = texture(item, root, version)?;
            let mut sum = ZERO;
            let mut weight = 0.;
            let texels = chunk
                .chunks_exact(4)
                .map(|b| {
                    sum = sum + V(b[0] as f32, b[1] as f32, b[2] as f32) * b[3] as f32;
                    weight += b[3] as f32;
                    [b[0], b[1], b[2], b[3]]
                })
                .collect();
            tex.push(Tex {
                texels,
                mean: sum * (1. / f32::max(1., weight)),
            });
        }
        Ok(Self {
            forms,
            tex,
            face_count: next_face,
            water: defs["water"].as_u64().ok_or("缺少水面材质")? as usize,
        })
    }
}
pub struct Scene {
    pub world: World,
    data: Data,
    shade: Vec<u16>,
}
#[inline(always)]
fn enter(o: V, d: V, extent: V) -> Option<(V, f32)> {
    let inv = d.inv();
    let a = (ZERO - o) * inv;
    let b = (extent - o) * inv;
    let tn = a.0.min(b.0).max(a.1.min(b.1)).max(a.2.min(b.2)).max(0.);
    let tf = a.0.max(b.0).min(a.1.max(b.1)).min(a.2.max(b.2));
    if tn >= tf {
        return None;
    }
    Some((o + d * tn, tn))
}
#[inline(always)]
fn seed(x: i32, y: i32, z: i32) -> u32 {
    let a = (x.wrapping_mul(3129871) ^ z.wrapping_mul(116129781) ^ y) as u32;
    let b = (a ^ (a >> 16)).wrapping_mul(0x45d9f3b);
    b ^ (b >> 16)
}
#[inline(always)]
fn pick(m: &Material, x: i32, y: i32, z: i32) -> &Shape {
    if m.variants.len() == 1 {
        return &m.variants[0];
    }
    let mut r = seed(x, y, z) % m.total;
    for v in &m.variants {
        if r < v.weight {
            return v;
        }
        r -= v.weight
    }
    &m.variants[0]
}
#[inline(always)]
fn next_plane(coord: i32, n: i32, plus: bool) -> f32 {
    ((coord & -n) + if plus { n } else { 0 }) as f32
}
impl Scene {
    pub fn texture_snapshot(&self) -> String {
        let mut data = Vec::with_capacity(self.data.tex.len() * 1024);
        for t in &self.data.tex {
            data.extend_from_slice(t.texels.as_flattened());
        }
        STANDARD.encode(data)
    }
    pub fn create(world: World, defs: &Value, root: &Path, version: &str) -> Result<Self, String> {
        let data = Data::read(defs, root, version)?;
        if data.forms.len() != world.meta.states.len() {
            return Err("材质表与存档不符".into());
        }
        let width = world.meta.width;
        let mut shade = vec![0u16; width * world.meta.depth];
        // Project the sun from the north-west. Quarter-block fixed point keeps slope continuous.
        for z in 0..world.meta.depth {
            for x in 0..width {
                let i = z * width + x;
                let here = world.top[i] * 4;
                let cast = if x > 0 && z > 0 {
                    shade[i - width - 1].saturating_sub(4)
                } else {
                    0
                };
                shade[i] = cast.max(here)
            }
        }
        Ok(Self { world, data, shade })
    }
    #[inline]
    fn light(&self, color: V, n: V, x: i32, y: i32, z: i32, kind: u8, lit: bool) -> V {
        let i = z as usize * self.world.meta.width + x as usize;
        let cast = if x > 0 && z > 0 {
            self.shade[i - self.world.meta.width - 1] as f32 * 0.25 - 1.
        } else {
            0.
        };
        let sh = (cast - y as f32 - 0.65).clamp(0., 1.);
        let sun = (n.1 * 0.81 - n.0 * 0.48 - n.2 * 0.44).max(0.);
        let mut c = color
            * (V(0.746, 0.791, 0.858) * (0.88 + 0.14 * n.1)
                + V(0.524, 0.444, 0.32) * (sun * (1. - 0.94 * sh)));
        if lit {
            let h = y as f32 + 1.0;
            let mut dim = 0.;
            for (dx, dz) in [(1, 0), (0, 1), (-1, 0), (0, -1)] {
                dim += (self.world.height(x + dx, z + dz) as f32 - h).clamp(0., 2.);
            }
            c = c * (1. - dim * if kind == 1 { 0.025 } else { 0.035 })
        }
        if kind == 1 || kind == 5 {
            c = c * V(1.045, 1.058, 0.986)
        }
        if kind == 3 {
            c = color * 1.32 + V(8., 3., 0.)
        }
        c
    }
    #[inline]
    fn trace(
        &self,
        origin: V,
        mut d: V,
        foot: f32,
        detail: bool,
        atmo: f32,
        hit: &mut [u16; 4],
        light: f32,
    ) -> V {
        if d.0.abs() < 0.00000001 {
            d.0 = 0.00000001
        }
        if d.1.abs() < 0.00000001 {
            d.1 = 0.00000001
        }
        if d.2.abs() < 0.00000001 {
            d.2 = 0.00000001
        }
        let m = &self.world.meta;
        let extent = V(m.width as f32, m.height as f32, m.depth as f32);
        let sky = V(215., 232., 236.).mix(V(116., 178., 216.), (d.1 * 1.7).clamp(0., 1.));
        let Some((o, t0)) = enter(origin, d, extent) else {
            return sky * light;
        };
        let inv = d.inv();
        let mut t = 0.002f32;
        let mut water = -1.0f32;
        let mut surface = ZERO;
        let mut accumulated = ZERO;
        let mut through = 1.;
        let mut result = sky;
        let mut distance = t0;
        for _ in 0..(m.width + m.depth + m.height + 32) {
            let a = o + d * t;
            let (x, y, z) = (a.0.floor() as i32, a.1.floor() as i32, a.2.floor() as i32);
            if x as usize >= m.width || z as usize >= m.depth || y as usize >= m.height {
                break;
            }
            let col = (z as usize >> 4) * (m.width >> 4) + (x as usize >> 4);
            // Above the exact highest cell in a 16x16 footprint, jump to the next column or its ceiling.
            let high = self.world.hi[col] as i32;
            if y >= high {
                let tx = (next_plane(x, 16, d.0 > 0.) - o.0) * inv.0;
                let tz = (next_plane(z, 16, d.2 > 0.) - o.2) * inv.2;
                let ty = if d.1 < 0. {
                    (high as f32 - o.1) * inv.1
                } else {
                    1e10_f32
                };
                t = tx.min(tz).min(ty).max(t) + 0.0015;
                continue;
            }
            let (id, step) = self.world.lookup(x, y, z);
            if id != 0 {
                let pos = &self.world.meta.origin;
                let m = &self.data.forms[id as usize];
                if m.kind == 4 && water < 0. {
                    if hit[3] == 0 {
                        *hit = [x as u16, (y as u16) | 3 << 10, z as u16, id];
                    }
                    water = t;
                    distance = t0 + t;
                    let pix = &self.data.tex[self.data.water].texels
                        [(((a.2 * 16.) as usize & 15) << 4) + ((a.0 * 16.) as usize & 15)];
                    let q = if foot > 0.6 {
                        0.
                    } else {
                        (pix[0] as f32 - 160.) * 0.065
                    };
                    let sun = (self.shade[z as usize * self.world.meta.width + x as usize] as f32
                        * 0.25
                        - y as f32
                        - 1.)
                        .clamp(0., 1.);
                    let ripple =
                        (a.0 * 0.073 + a.2 * 0.1).sin() * (a.2 * 0.34 - a.0 * 0.13).cos() * 1.8;
                    surface = (V(31., 131., 159.) + V(q, q, q) + V(ripple, ripple, ripple))
                        * (1. - sun * 0.22);
                }
                if !m.variants.is_empty() {
                    let shape = pick(m, x + pos[0], y + pos[1], z + pos[2]);
                    let p = a - V(x as f32, y as f32, z as f32);
                    let mut best = 1e5f32;
                    let mut color = ZERO;
                    let mut norm = ZERO;
                    for f in &shape.faces {
                        let slope = d.dot(f.n);
                        if slope >= -0.000001 {
                            continue;
                        }
                        let v = f.p - p;
                        let depth = v.dot(f.n) / slope;
                        if depth < -0.006 || depth > best + 0.00005 {
                            continue;
                        }
                        let h = d * depth - v;
                        let u = h.dot(f.u);
                        if !(-0.0002..=1.0002).contains(&u) {
                            continue;
                        }
                        let v = h.dot(f.v);
                        if !(-0.0002..=1.0002).contains(&v) {
                            continue;
                        }
                        let k = f.uv;
                        let tx = (k[0] + u * k[2] + v * k[4]).floor().clamp(0., 15.) as usize;
                        let ty = (k[1] + u * k[3] + v * k[5]).floor().clamp(0., 15.) as usize;
                        let tex = &self.data.tex[f.tex];
                        let px = tex.texels[ty * 16 + tx];
                        if px[3] < 8 {
                            continue;
                        }
                        let mean = ((foot - 0.022) * 4.1).clamp(0., 1.);
                        color = V(px[0] as f32, px[1] as f32, px[2] as f32).mix(tex.mean, mean);
                        norm = f.n;
                        best = depth
                    }
                    if best < 1e4 {
                        if water < 0. {
                            distance = t0 + t + best
                        }
                        if hit[3] == 0 {
                            let face = if norm.0.abs() > 0.6 {
                                (norm.0 > 0.) as u16
                            } else if norm.1.abs() > 0.6 {
                                2 + (norm.1 > 0.) as u16
                            } else {
                                4 + (norm.2 > 0.) as u16
                            };
                            *hit = [x as u16, (y as u16) | (face << 10), z as u16, id];
                        }
                        let lit = self.light(color, norm, x, y, z, m.kind, detail)
                            * if m.kind == 3 { 1. } else { light };
                        if m.kind == 2 && through > 0.15 {
                            accumulated = accumulated + lit * (through * 0.48);
                            through *= 0.52
                        } else {
                            result = lit;
                            break;
                        }
                    }
                }
            }
            let step = if id == 0 || self.data.forms[id as usize].variants.is_empty() {
                step
            } else {
                1
            };
            let tx = (next_plane(x, step, d.0 > 0.) - o.0) * inv.0;
            let tz = (next_plane(z, step, d.2 > 0.) - o.2) * inv.2;
            let ty = (next_plane(y, step, d.1 > 0.) - o.1) * inv.1;
            t = tx.min(tz).min(ty).max(t) + 0.0015;
            if water >= 0. && t - water > 100. {
                result = surface;
                break;
            }
        }
        if water >= 0. {
            let depth = (t - water).max(0.);
            let deep = (depth * 0.056).min(1.);
            let ocean = (depth / 99.).min(1.);
            let water_color = surface
                .mix(V(27., 98., 142.), deep)
                .mix(V(21., 57., 99.), ocean);
            result = result.mix(water_color * light, 0.39 + 0.6 * deep);
        }
        let c = (accumulated + result * through) * V(1.03, 1.02, 1.01);
        let haze = if atmo > 0. {
            (distance / (atmo.max(270.) * 5.) - 0.17).clamp(0., 0.29)
        } else {
            0.
        };
        c.mix(sky * light, haze)
    }

    pub fn draw(
        &self,
        cam: &Camera,
        w: usize,
        h: usize,
        ss: usize,
        picking: bool,
        cancel: &AtomicBool,
    ) -> Result<Vec<u8>, String> {
        let [x, y, z] = self.world.meta.origin;
        let eye = V::from(cam.position) - V(x as f32, y as f32, z as f32);
        let d = V::from(cam.forward).unit();
        let r = V::from(cam.right).unit();
        let u = V::from(cam.up).unit();
        let step = 2. * (cam.fov.to_radians() * 0.5).tan() / h as f32;
        if ![d.dot(d), r.dot(r), u.dot(u), step, cam.light]
            .iter()
            .all(|x| x.is_finite())
            || !(1.0..175.).contains(&cam.fov)
            || eye.dot(eye) > 1.0e16
        {
            return Err("全景相机参数无效".into());
        }
        let light = cam.light.clamp(0.15, 1.2);
        let quality = ss == 2;
        let foot = (step * cam.distance.max(1.) / ss as f32).max(0.001);
        let mut bytes = vec![0u8; w * h * if picking { 12 } else { 4 }];
        let (rgba, positions) = bytes.split_at_mut(4 * w * h);
        let count = std::thread::available_parallelism()
            .map_or(4, |v| v.get().saturating_sub(2).clamp(2, 10));
        let lines = h.div_ceil(count);
        std::thread::scope(|scope| {
            let mut hit_slices = positions.chunks_mut(w * 8 * lines);
            for (index, out) in rgba.chunks_mut(w * 4 * lines).enumerate() {
                let hits = hit_slices.next().unwrap_or_default();
                scope.spawn(move || {
                    for (jj, line) in out.chunks_exact_mut(w * 4).enumerate() {
                        if cancel.load(Ordering::Relaxed) {
                            return;
                        }
                        let j = index * lines + jj;
                        for i in 0..w {
                            let mut pixel = ZERO;
                            let mut hit = [0; 4];
                            for iy in 0..ss {
                                for ix in 0..ss {
                                    let dx = (i as f32 - w as f32 * 0.5
                                        + (ix as f32 + 0.5) / ss as f32)
                                        * step;
                                    let dy =
                                        (h as f32 * 0.5 - j as f32 - (iy as f32 + 0.5) / ss as f32)
                                            * step;
                                    let ray = (d + r * dx + u * dy).unit();
                                    pixel = pixel
                                        + self.trace(
                                            eye,
                                            ray,
                                            foot,
                                            quality,
                                            cam.distance,
                                            &mut hit,
                                            light,
                                        );
                                }
                            }
                            let rgb = (pixel * (1. / (ss * ss) as f32)).rgb();
                            line[i * 4..i * 4 + 4].copy_from_slice(&[rgb[0], rgb[1], rgb[2], 255]);
                            if picking {
                                let start = (jj * w + i) * 8;
                                for (k, v) in hit.iter().enumerate() {
                                    hits[start + k * 2..start + k * 2 + 2]
                                        .copy_from_slice(&v.to_le_bytes())
                                }
                            }
                        }
                    }
                });
            }
        });
        if cancel.load(Ordering::Relaxed) {
            return Err("全景帧已取消".into());
        }
        Ok(bytes)
    }
}
impl From<[f32; 3]> for V {
    fn from([x, y, z]: [f32; 3]) -> Self {
        V(x, y, z)
    }
}
#[derive(Deserialize)]
pub struct Camera {
    position: [f32; 3],
    forward: [f32; 3],
    right: [f32; 3],
    up: [f32; 3],
    distance: f32,
    fov: f32,
    light: f32,
}

// Resolve textures through the same active pack and project boundary as read_asset.
// Static whole-world frames sample the first animation frame.
fn texture(spec: &Value, root: &Path, version: &str) -> Result<Vec<u8>, String> {
    let name = spec["file"].as_str().ok_or("贴图名称缺失")?;
    let url = crate::read_project_asset(
        &crate::workbench::project().join("assets"),
        root,
        name,
        Some(version),
        None,
    )?;
    let raw = STANDARD
        .decode(url.split_once(',').ok_or("无效的 PNG 贴图")?.1)
        .map_err(|e| e.to_string())?;
    let mut decoder = png::Decoder::new(std::io::Cursor::new(raw));
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    let mut reader = decoder.read_info().map_err(|e| e.to_string())?;
    let mut source = vec![0; reader.output_buffer_size().ok_or("贴图过大")?];
    let info = reader.next_frame(&mut source).map_err(|e| e.to_string())?;
    let (w, h) = (info.width as usize, info.height.min(info.width) as usize);
    let channels = info.color_type.samples();
    let mut rgba = Vec::with_capacity(1024);
    for j in 0..16 {
        for i in 0..16 {
            let offset = (((j * h + h / 2) / 16) * w + (i * w + w / 2) / 16) * channels;
            let p = &source[offset..offset + channels];
            for k in 0..3 {
                let v = p[if channels <= 2 { 0 } else { k }];
                rgba.push((v as u64 * spec["tint"][k].as_u64().unwrap_or(255) / 255) as u8)
            }
            rgba.push(if channels == 2 || channels == 4 {
                p[channels - 1]
            } else {
                255
            });
        }
    }
    Ok(rgba)
}
