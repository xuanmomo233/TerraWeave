use crate::{iris_context::gl, iris_pack::Program};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::ffi::c_void;
use std::fs::{File, OpenOptions};
use std::io::{Cursor, Read, Seek, SeekFrom, Write};
use std::mem::size_of;
use std::os::windows::fs::OpenOptionsExt;
use std::rc::Rc;
use std::time::{Duration, Instant};
use std::sync::{Arc, atomic::{AtomicBool, AtomicU64, Ordering}};

#[derive(Deserialize)]
pub struct SceneSource {
    pub atlas: String,
    #[serde(default)]
    pub atlas_mip: u8,
    #[serde(default)]
    pub placement_atlas_mip: u8,
    pub sun: String,
    pub moon: String,
    pub origin: [i32; 3],
    pub models: Vec<Model>,
    pub batches: Vec<Batch>,
    #[serde(default)]
    pub placements: Vec<usize>,
    #[serde(default)]
    pub placement_atlas: Option<String>,
    pub light: Vec<LightChunkSource>,
    #[serde(default)]
    panorama_residency: Option<PanoramaResidency>,
}
#[derive(Deserialize)]
struct PanoramaResidency {
    scope: String,
    keys: Vec<PanoramaResidentTile>,
}
#[derive(Deserialize)]
struct PanoramaResidentTile { key:String, x:i32, z:i32 }
#[derive(Deserialize)]
pub struct Model {
    pub positions: Vec<f32>,
    pub uvs: Vec<f32>,
    pub normals: Vec<f32>,
    pub indices: Option<Vec<usize>>,
    pub rect: [f32; 4],
    pub color: [u8; 3],
    pub stage: String,
    #[serde(default)]
    pub full_bright: bool,
}
#[derive(Deserialize)]
pub struct Batch {
    pub model: usize,
    pub entity: f32,
    pub positions: Vec<[i32; 3]>,
}
#[derive(Deserialize)]
pub struct CaptureBatchSource {
    models: Vec<Model>,
    batches: Vec<Batch>,
    light: Vec<LightChunkSource>,
}
#[derive(Deserialize)]
pub struct PanoramaPageSource {
    light: Vec<LightChunkSource>,
    #[serde(default)]
    temporary_light: Vec<[i32;2]>,
    tiles: Vec<PanoramaTileSource>,
}
#[derive(Deserialize)]
struct PanoramaTileSource {
    key: String,
    reusable: bool,
    parts: Vec<PanoramaTilePart>,
}
#[derive(Deserialize)]
struct PanoramaTilePart {
    models: Vec<Model>,
    batches: Vec<Batch>,
}
#[derive(Deserialize)]
pub struct LightChunkSource {
    x: i32,
    z: i32,
    top: Option<Vec<i32>>,
    sections: Vec<SectionSource>,
}
#[derive(Deserialize)]
struct SectionSource {
    y: i32,
    block: Option<String>,
    sky: Option<String>,
}
struct LightSection {
    block: Option<Vec<u8>>,
    sky: Option<Vec<u8>>,
}
struct LightChunk {
    top: Option<Vec<i32>>,
    sections: HashMap<i32, LightSection>,
}
type Light = HashMap<(i32, i32), LightChunk>;

fn light_data(value: Option<String>) -> Result<Option<Vec<u8>>, String> {
    value
        .map(|s| {
            let bytes = STANDARD.decode(s).map_err(|_| "光照数据不是 Base64")?;
            if bytes.len() != 2048 {
                return Err("区块光照数组大小错误".into());
            }
            Ok(bytes)
        })
        .transpose()
}
fn make_light(sources: Vec<LightChunkSource>) -> Result<Light, String> {
    let mut result = HashMap::new();
    for c in sources {
        if c.top.as_ref().is_some_and(|h| h.len() != 256) {
            return Err("存档高度图大小错误".into());
        }
        let mut sections = HashMap::new();
        for s in c.sections {
            sections.insert(
                s.y,
                LightSection {
                    block: light_data(s.block)?,
                    sky: light_data(s.sky)?,
                },
            );
        }
        result.insert(
            (c.x, c.z),
            LightChunk {
                top: c.top,
                sections,
            },
        );
    }
    Ok(result)
}
fn nibble(data: Option<&[u8]>, index: usize) -> Option<u8> {
    data.map(|d| (d[index / 2] >> ((index % 2) * 4)) & 15)
}
fn sample_light(world: &Light, p: [i32; 3]) -> [u8; 2] {
    let [x, y, z] = p;
    let Some(c) = world.get(&(x.div_euclid(16), z.div_euclid(16))) else {
        return [0, 15];
    };
    let local = (z.rem_euclid(16) * 16 + x.rem_euclid(16)) as usize;
    let index = (y.rem_euclid(16) as usize) * 256 + local;
    let s = c.sections.get(&y.div_euclid(16));
    let outside = c.top.as_ref().is_some_and(|top| y >= top[local]);
    [
        nibble(s.and_then(|s| s.block.as_deref()), index).unwrap_or(0),
        nibble(s.and_then(|s| s.sky.as_deref()), index).unwrap_or(if outside { 15 } else { 0 }),
    ]
}

#[repr(C)]
#[derive(Clone, Copy)]
struct Vertex {
    position: [f32; 3],
    normal: [i8; 4],
    uv: [f32; 2],
    color: [u8; 4],
    // These are vanilla lightmap texel coordinates, transformed by GL_TEXTURE1.
    light: [i16; 2],
    entity: f32,
    midpoint: [f32; 2],
    tangent: [i8; 4],
}

#[derive(Clone)]
struct TerrainRange {
    first: i32,
    count: i32,
    tile: (i32, i32),
    fingerprint: [u8; 32],
    min: Vec3,
    max: Vec3,
}
impl TerrainRange {
    fn new(first: usize, tile: (i32, i32), vertices: &[Vertex]) -> Self {
        let (mut min, mut max) = ([f32::INFINITY; 3], [f32::NEG_INFINITY; 3]);
        for vertex in vertices {
            for (axis, value) in vertex.position.into_iter().enumerate() {
                min[axis] = min[axis].min(value);
                max[axis] = max[axis].max(value);
            }
        }
        // Leave room for shader displacement at the edge of the camera.
        // The GPU vertex format has no padding and every byte is initialized.
        let bytes = unsafe { std::slice::from_raw_parts(vertices.as_ptr().cast(), std::mem::size_of_val(vertices)) };
        Self { first: first as i32, count: vertices.len() as i32, tile, fingerprint: Sha256::digest(bytes).into(),
            min: min.map(|value| value - 8.), max: max.map(|value| value + 8.) }
    }
}

struct VertexArena {
    handle: u32,
    capacity: usize,
    resident: RefCell<Vec<TerrainRange>>,
}
impl VertexArena {
    fn new(capacity: usize) -> Result<Rc<Self>, String> {
        let mut handle = 0;
        unsafe {
            gl::GenBuffers(1, &mut handle);
            gl::BindBuffer(gl::ARRAY_BUFFER, handle);
            gl::BufferData(gl::ARRAY_BUFFER, (capacity * VERTEX_SIZE) as isize, std::ptr::null(), gl::STATIC_DRAW);
            let code = gl::GetError();
            gl::BindBuffer(gl::ARRAY_BUFFER, 0);
            if code != gl::NO_ERROR {
                gl::DeleteBuffers(1, &handle);
                return Err(format!("无法分配光影网格显存（OpenGL {code:#x}）"));
            }
        }
        Ok(Rc::new(Self { handle, capacity, resident:RefCell::default() }))
    }
    fn copy(&self, old: &Self, from: usize, to: usize, count: usize) {
        unsafe {
            gl::BindBuffer(gl::COPY_READ_BUFFER, old.handle);
            gl::BindBuffer(gl::COPY_WRITE_BUFFER, self.handle);
            gl::CopyBufferSubData(gl::COPY_READ_BUFFER, gl::COPY_WRITE_BUFFER,
                (from * VERTEX_SIZE) as isize, (to * VERTEX_SIZE) as isize, (count * VERTEX_SIZE) as isize);
            gl::BindBuffer(gl::COPY_WRITE_BUFFER, 0);
            gl::BindBuffer(gl::COPY_READ_BUFFER, 0);
        }
    }
    fn reserve_writes(&self, writes: &VecDeque<SpanWrite>) {
        self.resident.borrow_mut().retain(|range| !writes.iter().any(|write| {
            let start = range.first as usize;
            start < write.target + write.count && write.target < start + range.count as usize
        }));
    }
    fn remember(&self, ranges: &[TerrainRange]) {
        let mut resident = self.resident.borrow_mut();
        let added: Vec<_> = ranges.iter().filter(|r| !resident.iter().any(|old| old.first == r.first)).cloned().collect();
        resident.extend(added);
    }
}
impl Drop for VertexArena {
    fn drop(&mut self) { unsafe { gl::DeleteBuffers(1, &self.handle); } }
}

// A candidate may only write to positions that the currently displayed scene does not use.
fn resident_offsets(active: &[TerrainRange], wanted: &[TerrainRange], matches: &[Option<usize>], capacity: usize) -> Option<Vec<usize>> {
    let mut occupied: Vec<_> = active.iter().map(|r| (r.first as usize, r.count as usize)).collect();
    occupied.sort_unstable();
    let mut gaps = Vec::new();
    let mut end = 0;
    for (start, length) in occupied.into_iter().chain(std::iter::once((capacity, 0))) {
        if start > end { gaps.push((end, start - end)); }
        end = end.max(start + length);
    }
    wanted.iter().zip(matches).map(|(range, matched)| {
        if let Some(first) = matched { return Some(*first); }
        let count = range.count as usize;
        let (first, space) = gaps.iter_mut().filter(|(_, space)| *space >= count).min_by_key(|(_, space)| *space)?;
        let allocated = *first;
        *first += count;
        *space -= count;
        Some(allocated)
    }).collect()
}

pub struct CameraClip([[f32; 4]; 6]);
impl CameraClip {
    pub fn new(projection: &[f32; 16], view: &[f32; 16]) -> Self {
        let clip: [f32; 16] = std::array::from_fn(|i| {
            (0..4).map(|k| projection[k * 4 + i % 4] * view[i / 4 * 4 + k]).sum()
        });
        Self(std::array::from_fn(|i| std::array::from_fn(|j| {
            let row = clip[j * 4 + i / 2];
            clip[j * 4 + 3] + if i % 2 == 0 { row } else { -row }
        })))
    }
    fn intersects(&self, bounds: &TerrainRange) -> bool {
        self.0.iter().all(|plane| {
            let distance = (0..3).map(|axis| {
                let coefficient = plane[axis];
                coefficient * if coefficient < 0. { bounds.min[axis] } else { bounds.max[axis] }
            }).sum::<f32>();
            distance + plane[3] >= 0.
        })
    }
}

#[derive(Default)]
struct Mesh {
    handle: u32,
    arena: Option<Rc<VertexArena>>,
    count: i32,
    first: i32,
    capacity: usize,
    blend_centers: Vec<Vec3>,
    blend_bases: Vec<u32>,
    blend_cell: Option<[i32; 3]>,
    blend_index: u32,
    ranges: Vec<TerrainRange>,
}
impl Mesh {
    fn vertex_buffer(&self) -> u32 { self.arena.as_ref().map_or(self.handle, |arena| arena.handle) }
    fn remember_ranges(&self) {
        if let Some(arena) = self.arena.as_ref() { arena.remember(&self.ranges); }
    }
    fn replace(&mut self, vertices: &[Vertex], usage: u32) {
        unsafe {
            if self.handle == 0 {
                gl::GenBuffers(1, &mut self.handle);
            }
            gl::BindBuffer(gl::ARRAY_BUFFER, self.handle);
            gl::BufferData(
                gl::ARRAY_BUFFER,
                std::mem::size_of_val(vertices) as isize,
                vertices.as_ptr().cast(),
                usage,
            );
            gl::BindBuffer(gl::ARRAY_BUFFER, 0);
        }
        self.count = vertices.len() as i32;
    }
    fn upload_range(&self, first: usize, vertices: &[Vertex]) {
        unsafe {
            gl::BindBuffer(gl::ARRAY_BUFFER, self.vertex_buffer());
            gl::BufferSubData(gl::ARRAY_BUFFER, (first * VERTEX_SIZE) as isize,
                std::mem::size_of_val(vertices) as isize, vertices.as_ptr().cast());
            gl::BindBuffer(gl::ARRAY_BUFFER, 0);
        }
    }
    fn stream(&mut self, bytes: &[u8], count: usize) {
        unsafe {
            if self.handle == 0 {
                gl::GenBuffers(1, &mut self.handle);
            }
            gl::BindBuffer(gl::ARRAY_BUFFER, self.handle);
            if bytes.len() > self.capacity {
                gl::BufferData(gl::ARRAY_BUFFER, bytes.len() as isize, bytes.as_ptr().cast(), gl::STREAM_DRAW);
                self.capacity = bytes.len();
            } else {
                gl::BufferSubData(gl::ARRAY_BUFFER, 0, bytes.len() as isize, bytes.as_ptr().cast());
            }
            gl::BindBuffer(gl::ARRAY_BUFFER, 0);
        }
        self.count = count as i32;
        self.blend_cell = None;
        self.blend_centers.clear();
    }
    fn sort_faces(&mut self, eye: Vec3, keep_order: bool) {
        let cell = BlendOrder::cell(eye);
        if self.blend_centers.is_empty() || self.blend_cell == Some(cell) || keep_order && self.blend_cell.is_some() {
            return;
        }
        let mut order = BlendOrder::new(&self.blend_centers, eye);
        order.remap(&self.blend_bases);
        unsafe {
            if self.blend_index == 0 {
                gl::GenBuffers(1, &mut self.blend_index);
            }
            gl::BindBuffer(gl::ELEMENT_ARRAY_BUFFER, self.blend_index);
            gl::BufferData(gl::ELEMENT_ARRAY_BUFFER, std::mem::size_of_val(order.indices.as_slice()) as isize,
                order.indices.as_ptr().cast(), gl::DYNAMIC_DRAW);
            gl::BindBuffer(gl::ELEMENT_ARRAY_BUFFER, 0);
        }
        self.blend_cell = Some(cell);
    }
    fn reserve_order(&mut self, count: usize) {
        unsafe {
            gl::GenBuffers(1, &mut self.blend_index);
            gl::BindBuffer(gl::ELEMENT_ARRAY_BUFFER, self.blend_index);
            gl::BufferData(gl::ELEMENT_ARRAY_BUFFER, (count * size_of::<u32>()) as isize,
                std::ptr::null(), gl::DYNAMIC_DRAW);
            gl::BindBuffer(gl::ELEMENT_ARRAY_BUFFER, 0);
        }
    }
    fn upload_order(&self, first: usize, indices: &[u32]) {
        unsafe {
            gl::BindBuffer(gl::ELEMENT_ARRAY_BUFFER, self.blend_index);
            gl::BufferSubData(gl::ELEMENT_ARRAY_BUFFER, (first * size_of::<u32>()) as isize,
                std::mem::size_of_val(indices) as isize, indices.as_ptr().cast());
            gl::BindBuffer(gl::ELEMENT_ARRAY_BUFFER, 0);
        }
    }
    fn draw(&self, program: &Program) {
        self.draw_clipped(program, None);
    }
    fn visible_ranges<'a>(&'a self, clip: &'a CameraClip) -> impl Iterator<Item = &'a TerrainRange> {
        self.ranges.iter().filter(|range| clip.intersects(range))
    }
    fn draw_clipped(&self, program: &Program, clip: Option<&CameraClip>) {
        let ranges = (!self.ranges.is_empty() && self.blend_cell.is_none()).then(|| {
            let mut firsts = Vec::new();
            let mut counts = Vec::new();
            for range in self.ranges.iter().filter(|range| clip.is_none_or(|clip| clip.intersects(range))) {
                if firsts.last().zip(counts.last()).is_some_and(|(first, count)| first + count == range.first) {
                    *counts.last_mut().unwrap() += range.count;
                } else {
                    firsts.push(range.first); counts.push(range.count);
                }
            }
            (firsts, counts)
        });
        if ranges.as_ref().is_some_and(|(first, _)| first.is_empty()) { return; }
        let stride = std::mem::size_of::<Vertex>() as i32;
        let offset = |n: usize| n as *const c_void;
        unsafe {
            gl::BindBuffer(gl::ARRAY_BUFFER, self.vertex_buffer());
            gl::EnableClientState(gl::VERTEX_ARRAY);
            gl::VertexPointer(
                3,
                gl::FLOAT,
                stride,
                offset(std::mem::offset_of!(Vertex, position)),
            );
            gl::EnableClientState(gl::NORMAL_ARRAY);
            gl::NormalPointer(
                gl::BYTE,
                stride,
                offset(std::mem::offset_of!(Vertex, normal)),
            );
            gl::EnableClientState(gl::COLOR_ARRAY);
            gl::ColorPointer(
                4,
                gl::UNSIGNED_BYTE,
                stride,
                offset(std::mem::offset_of!(Vertex, color)),
            );
            gl::ClientActiveTexture(gl::TEXTURE0);
            gl::EnableClientState(gl::TEXTURE_COORD_ARRAY);
            gl::TexCoordPointer(
                2,
                gl::FLOAT,
                stride,
                offset(std::mem::offset_of!(Vertex, uv)),
            );
            gl::ClientActiveTexture(gl::TEXTURE1);
            gl::EnableClientState(gl::TEXTURE_COORD_ARRAY);
            gl::TexCoordPointer(
                2,
                gl::SHORT,
                stride,
                offset(std::mem::offset_of!(Vertex, light)),
            );
            let attributes = [
                (
                    program.entity,
                    1,
                    gl::FLOAT,
                    gl::FALSE,
                    std::mem::offset_of!(Vertex, entity),
                ),
                (
                    program.midpoint,
                    2,
                    gl::FLOAT,
                    gl::FALSE,
                    std::mem::offset_of!(Vertex, midpoint),
                ),
                (
                    program.tangent,
                    4,
                    gl::BYTE,
                    gl::TRUE,
                    std::mem::offset_of!(Vertex, tangent),
                ),
            ];
            for (loc, count, kind, normalize, at) in attributes {
                if loc < 0 {
                    continue;
                }
                gl::EnableVertexAttribArray(loc as u32);
                gl::VertexAttribPointer(loc as u32, count, kind, normalize, stride, offset(at));
            }
            if self.blend_cell.is_some() {
                gl::BindBuffer(gl::ELEMENT_ARRAY_BUFFER, self.blend_index);
                gl::DrawElements(gl::TRIANGLES, self.count, gl::UNSIGNED_INT, std::ptr::null());
                gl::BindBuffer(gl::ELEMENT_ARRAY_BUFFER, 0);
            } else if let Some((first, count)) = ranges {
                if gl::MultiDrawArrays::is_loaded() {
                    gl::MultiDrawArrays(gl::TRIANGLES, first.as_ptr(), count.as_ptr(), first.len() as i32);
                } else {
                    for (first, count) in first.into_iter().zip(count) {
                        gl::DrawArrays(gl::TRIANGLES, first, count);
                    }
                }
            } else {
                gl::DrawArrays(gl::TRIANGLES, self.first, self.count);
            }
            for (loc, ..) in attributes {
                if loc >= 0 {
                    gl::DisableVertexAttribArray(loc as u32);
                }
            }
            gl::DisableClientState(gl::TEXTURE_COORD_ARRAY);
            gl::ClientActiveTexture(gl::TEXTURE0);
            gl::DisableClientState(gl::TEXTURE_COORD_ARRAY);
            gl::DisableClientState(gl::COLOR_ARRAY);
            gl::DisableClientState(gl::NORMAL_ARRAY);
            gl::DisableClientState(gl::VERTEX_ARRAY);
            gl::BindBuffer(gl::ARRAY_BUFFER, 0);
        }
    }
}
impl Drop for Mesh {
    fn drop(&mut self) {
        unsafe {
            gl::DeleteBuffers(1, &self.handle);
            gl::DeleteBuffers(1, &self.blend_index);
        }
    }
}

pub struct Texture(pub u32, pub(crate) i32);
struct DecodedTexture {
    width: i32,
    height: i32,
    rgba: Vec<u8>,
}
impl Texture {
    pub(crate) fn mip_linear(&self) {
        self.linear();
        unsafe {
            gl::GenerateMipmap(gl::TEXTURE_2D);
            gl::TexParameteri(gl::TEXTURE_2D, gl::TEXTURE_MIN_FILTER, gl::LINEAR_MIPMAP_LINEAR as i32);
        }
    }
    fn enable_atlas_mips(&self, levels: u8) {
        if levels == 0 { return; }
        unsafe {
            gl::BindTexture(gl::TEXTURE_2D, self.0);
            // Stop at one texel per aligned tile to keep adjacent materials separate.
            gl::TexParameteri(gl::TEXTURE_2D, gl::TEXTURE_MAX_LEVEL, i32::from(levels));
            gl::GenerateMipmap(gl::TEXTURE_2D);
            gl::TexParameteri(gl::TEXTURE_2D, gl::TEXTURE_MIN_FILTER, gl::NEAREST_MIPMAP_LINEAR as i32);
        }
    }
    pub(crate) fn linear(&self) {
        unsafe {
            gl::BindTexture(gl::TEXTURE_2D, self.0);
            gl::TexParameteri(gl::TEXTURE_2D, gl::TEXTURE_MIN_FILTER, gl::LINEAR as i32);
            gl::TexParameteri(gl::TEXTURE_2D, gl::TEXTURE_MAG_FILTER, gl::LINEAR as i32);
        }
    }
    pub(crate) fn update_rgba(&self, width: i32, height: i32, data: &[u8]) {
        unsafe {
            gl::BindTexture(gl::TEXTURE_2D, self.0);
            gl::TexSubImage2D(gl::TEXTURE_2D, 0, 0, 0, width, height, gl::RGBA, gl::UNSIGNED_BYTE, data.as_ptr().cast());
        }
    }
    pub fn rgba(width: i32, height: i32, data: &[u8], repeat: bool) -> Self {
        Self::allocate(width, height, data.as_ptr(), repeat)
    }
    fn allocate(width: i32, height: i32, pixels: *const u8, repeat: bool) -> Self {
        let mut id = 0;
        unsafe {
            gl::GenTextures(1, &mut id);
            gl::BindTexture(gl::TEXTURE_2D, id);
            gl::TexImage2D(
                gl::TEXTURE_2D,
                0,
                gl::RGBA8 as i32,
                width,
                height,
                0,
                gl::RGBA,
                gl::UNSIGNED_BYTE,
                pixels.cast(),
            );
            gl::TexParameteri(gl::TEXTURE_2D, gl::TEXTURE_MIN_FILTER, gl::NEAREST as i32);
            gl::TexParameteri(gl::TEXTURE_2D, gl::TEXTURE_MAG_FILTER, gl::NEAREST as i32);
            let wrap = if repeat {
                gl::REPEAT
            } else {
                gl::CLAMP_TO_EDGE
            };
            gl::TexParameteri(gl::TEXTURE_2D, gl::TEXTURE_WRAP_S, wrap as i32);
            gl::TexParameteri(gl::TEXTURE_2D, gl::TEXTURE_WRAP_T, wrap as i32);
        }
        Self(id, width)
    }
    pub(crate) fn png(encoded: &str) -> Result<Self, String> {
        Ok(DecodedTexture::png(encoded)?.upload())
    }
    fn upload_rows(&self, source: &DecodedTexture, first: usize, count: usize) {
        let stride = source.width as usize * 4;
        unsafe {
            gl::BindTexture(gl::TEXTURE_2D, self.0);
            gl::TexSubImage2D(gl::TEXTURE_2D, 0, 0, first as i32, source.width, count as i32,
                gl::RGBA, gl::UNSIGNED_BYTE, source.rgba[first * stride..].as_ptr().cast());
        }
    }
}
impl DecodedTexture {
    fn png(encoded: &str) -> Result<Self, String> {
        let data = encoded
            .strip_prefix("data:image/png;base64,")
            .ok_or("贴图必须为 PNG")?;
        if data.len() > 24_000_000 {
            return Err("贴图超出大小限制".into());
        }
        let bytes = STANDARD.decode(data).map_err(|_| "贴图 Base64 无效")?;
        let mut decoder = png::Decoder::new(Cursor::new(bytes));
        decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
        let mut reader = decoder.read_info().map_err(|e| e.to_string())?;
        if reader.info().width > 4096 || reader.info().height > 4096 {
            return Err("贴图尺寸超出限制".into());
        }
        let mut buffer =
            vec![0; reader.output_buffer_size().ok_or("PNG 图片超出大小限制")?];
        let info = reader.next_frame(&mut buffer).map_err(|e| e.to_string())?;
        let width = info.width as usize;
        let height = info.height as usize;
        let mut rgba = Vec::with_capacity(width * height * 4);
        for y in (0..height).rev() {
            let row = &buffer[y * info.line_size..(y + 1) * info.line_size];
            match info.color_type {
                png::ColorType::Rgba => rgba.extend_from_slice(row),
                png::ColorType::Rgb => {
                    for p in row.chunks_exact(3) {
                        rgba.extend_from_slice(&[p[0], p[1], p[2], 255]);
                    }
                }
                png::ColorType::Grayscale => {
                    for c in row {
                        rgba.extend_from_slice(&[*c, *c, *c, 255]);
                    }
                }
                png::ColorType::GrayscaleAlpha => {
                    for p in row.chunks_exact(2) {
                        rgba.extend_from_slice(&[p[0], p[0], p[0], p[1]]);
                    }
                }
                _ => return Err("PNG 颜色格式不受支持".into()),
            }
        }
        Ok(Self { width: info.width as i32, height: info.height as i32, rgba })
    }
    fn upload(self) -> Texture {
        Texture::rgba(self.width, self.height, &self.rgba, false)
    }
}
impl Drop for Texture {
    fn drop(&mut self) {
        unsafe {
            gl::DeleteTextures(1, &self.0);
        }
    }
}

type Vec3 = [f32; 3];
fn distance_squared(point: Vec3, eye: Vec3) -> f32 {
    point.iter().zip(eye).map(|(value, origin)| (value-origin).powi(2)).sum()
}
fn face_center(points: [Vec3; 3]) -> Vec3 {
    std::array::from_fn(|axis| (points[0][axis]+points[1][axis]+points[2][axis])/3.)
}
fn point(values: &[f32], i: usize) -> Vec3 {
    [values[i * 3], values[i * 3 + 1], values[i * 3 + 2]]
}
fn normal(v: Vec3) -> Vec3 {
    let len = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
    if len > 1e-8 {
        v.map(|n| n / len)
    } else {
        [0., 1., 0.]
    }
}
fn subtract(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn cross(a: Vec3, b: Vec3) -> Vec3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn linear(columns: [Vec3; 3], v: Vec3) -> Vec3 {
    std::array::from_fn(|i| v[0] * columns[0][i] + v[1] * columns[1][i] + v[2] * columns[2][i])
}
fn quantize(v: f32) -> i8 {
    (v.clamp(-1., 1.) * 127.).round() as i8
}

fn face_light(world: &Light, cell: [i32; 3], n: Vec3) -> [i16; 2] {
    let neighbor = std::array::from_fn(|i| cell[i].saturating_add(n[i].round() as i32));
    let own = sample_light(world, cell);
    let other = sample_light(world, neighbor);
    std::array::from_fn(|i| i16::from(own[i].max(other[i])) * 16)
}

#[derive(Default)]
struct PlacementGeometry {
    models: HashMap<usize, (Model, Vec<Triangle>)>,
    instances: Vec<usize>,
    previous: Vec<[f32; 16]>,
    buffers: HashMap<String, Vec<Vertex>>,
    meshes: HashMap<String, Mesh>,
}
impl PlacementGeometry {
    fn update(&mut self, transforms: &[[f32; 16]], origin: [i32; 3], light: &Light) -> Result<(), String> {
        if transforms.len() != self.instances.len() {
            return Err("摆件姿态数量与离线场景不一致".into());
        }
        if self.previous == transforms {
            return Ok(());
        }
        for buffer in self.buffers.values_mut(){buffer.clear();}
        for (&model_id, matrix) in self.instances.iter().zip(transforms) {
            if matrix.iter().any(|v| !v.is_finite()) || [matrix[3], matrix[7], matrix[11], matrix[15]] != [0., 0., 0., 1.] {
                return Err("离线摆件变换无效".into());
            }
            let axes = [point4(matrix, 0), point4(matrix, 4), point4(matrix, 8)];
            let cofactor = [cross(axes[1], axes[2]), cross(axes[2], axes[0]), cross(axes[0], axes[1])];
            let determinant: f32 = axes[0].iter().zip(cofactor[0]).map(|(a, b)| a * b).sum();
            if !determinant.is_finite() {
                return Err("离线摆件变换超出范围".into());
            }
            // A zero scale keyframe intentionally hides the part.
            if determinant == 0. {
                continue;
            }
            let sign = determinant.signum();
            let placement_normal = |v| normal(linear(cofactor, v).map(|n| n * sign));
            let translation = point4(matrix, 12);
            let (model, triangles) = &self.models[&model_id];
            let buffer=self.buffers.entry(model.stage.clone()).or_default();
            for tri in triangles {
                let points = tri.vertices.map(|i| {
                    let local = linear(axes, point(&model.positions, i));
                    std::array::from_fn::<_, 3, _>(|j| local[j] + translation[j])
                });
                let cell = std::array::from_fn(|axis| {
                    let center = (points[0][axis] + points[1][axis] + points[2][axis]) / 3.;
                    origin[axis].saturating_add(center.floor() as i32)
                });
                let first_normal = placement_normal(point(&model.normals, tri.vertices[0]));
                let brightness = if model.full_bright {[240,240]} else {face_light(light, cell, first_normal)};
                let tangent = normal(linear(axes, std::array::from_fn(|j| f32::from(tri.tangent[j]) / 127.)));
                for (i, position) in tri.vertices.into_iter().zip(points) {
                    let n = placement_normal(point(&model.normals, i));
                    buffer.push(Vertex {
                        position,
                        normal: [quantize(n[0]), quantize(n[1]), quantize(n[2]), 0],
                        uv: model.atlas_uv([model.uvs[i * 2], model.uvs[i * 2 + 1]]),
                        color: [model.color[0], model.color[1], model.color[2], 255],
                        light: brightness,
                        entity: -1.,
                        midpoint: tri.midpoint,
                        tangent: [quantize(tangent[0]), quantize(tangent[1]), quantize(tangent[2]), (f32::from(tri.tangent[3]) * sign) as i8],
                    });
                }
            }
        }
        for (stage,buffer) in &self.buffers {
            if buffer.is_empty(){if let Some(mesh)=self.meshes.get_mut(stage){mesh.count=0;}}
            else{self.meshes.entry(stage.clone()).or_default().replace(buffer,gl::DYNAMIC_DRAW);}
        }
        self.previous = transforms.to_vec();
        Ok(())
    }
}

fn point4(matrix: &[f32; 16], offset: usize) -> Vec3 {
    [matrix[offset], matrix[offset + 1], matrix[offset + 2]]
}

struct Triangle {
    vertices: [usize; 3],
    tangent: [i8; 4],
    midpoint: [f32; 2],
}
impl Model {
    fn count(&self) -> usize {
        self.indices
            .as_ref()
            .map_or(self.positions.len() / 3, Vec::len)
    }
    fn triangles(&self) -> Result<Vec<Triangle>, String> {
        let n = self.positions.len() / 3;
        if self.positions.len() != n * 3
            || self.normals.len() != n * 3
            || self.uvs.len() != n * 2
            || self.count() % 3 != 0
            || self
                .indices
                .as_ref()
                .is_some_and(|ids| ids.iter().any(|i| *i >= n))
        {
            return Err("离线方块网格顶点或索引无效".into());
        }
        let index = |i| self.indices.as_ref().map_or(i, |ids| ids[i]);
        let mut result = Vec::new();
        for i in (0..self.count()).step_by(3) {
            let vertices = [index(i), index(i + 1), index(i + 2)];
            let [a, b, c] = vertices.map(|i| point(&self.positions, i));
            let [u0, u1, u2] = vertices.map(|i| self.uvs[i * 2]);
            let [v0, v1, v2] = vertices.map(|i| self.uvs[i * 2 + 1]);
            let d0 = subtract(b, a);
            let d1 = subtract(c, a);
            let [du0, du1, dv0, dv1] = [u1 - u0, u2 - u0, v1 - v0, v2 - v0];
            let det = du0 * dv1 - du1 * dv0;
            let n = normal(point(&self.normals, vertices[0]));
            let (t, b) = if det.abs() > 1e-8 {
                (
                    normal(std::array::from_fn(|i| (d0[i] * dv1 - d1[i] * dv0) / det)),
                    normal(std::array::from_fn(|i| (d1[i] * du0 - d0[i] * du1) / det)),
                )
            } else {
                let t = normal(cross(
                    if n[1].abs() > 0.9 {
                        [0., 0., 1.]
                    } else {
                        [0., 1., 0.]
                    },
                    n,
                ));
                (t, cross(n, t))
            };
            let bitangent = cross(n, t);
            let w = if bitangent.iter().zip(b).map(|(x, y)| x * y).sum::<f32>() < 0. {
                -127
            } else {
                127
            };
            let mid = |a: f32, b: f32, c: f32| (a.min(b).min(c) + a.max(b).max(c)) * 0.5;
            let midpoint = self.atlas_uv([mid(u0, u1, u2), mid(v0, v1, v2)]);
            result.push(Triangle {
                vertices,
                tangent: [quantize(t[0]), quantize(t[1]), quantize(t[2]), w],
                midpoint,
            });
        }
        Ok(result)
    }
    fn atlas_uv(&self, uv: [f32; 2]) -> [f32; 2] {
        [
            self.rect[0] + uv[0] * self.rect[2],
            self.rect[1] + uv[1] * self.rect[3],
        ]
    }
}

const VERTEX_SIZE: usize = std::mem::size_of::<Vertex>();
const _: () = assert!(VERTEX_SIZE == 48); // All fields are initialized, with no padding.

struct TerrainTemplate {
    faces: Vec<([Vertex; 3], usize)>,
    light_offsets: Vec<[i32; 3]>,
}
impl TerrainTemplate {
    fn new(model: &Model, triangles: &[Triangle]) -> Self {
        let mut light_offsets = Vec::new();
        let faces = triangles.iter().map(|tri| {
            let offset = point(&model.normals, tri.vertices[0]).map(|n| n.round() as i32);
            let light = light_offsets.iter().position(|sample| *sample == offset).unwrap_or_else(|| {
                light_offsets.push(offset);
                light_offsets.len() - 1
            });
            let vertices = tri.vertices.map(|i| {
                let [x, y, z] = point(&model.normals, i).map(quantize);
                Vertex {
                    position: point(&model.positions, i), normal: [x, y, z, 0],
                    uv: model.atlas_uv([model.uvs[i * 2], model.uvs[i * 2 + 1]]),
                    color: [model.color[0], model.color[1], model.color[2], 255],
                    light: [0; 2], entity: 0., midpoint: tri.midpoint, tangent: tri.tangent,
                }
            });
            (vertices, light)
        }).collect();
        Self { faces, light_offsets }
    }
    fn append(&self, buffer: &mut Vec<Vertex>, light: &Light, cell: [i32; 3], local: Vec3, entity: f32, samples: &mut Vec<[i16; 2]>) {
        let own = sample_light(light, cell);
        samples.clear();
        samples.extend(self.light_offsets.iter().map(|offset| {
            let neighbor = std::array::from_fn(|i| cell[i].saturating_add(offset[i]));
            let other = if neighbor == cell { own } else { sample_light(light, neighbor) };
            std::array::from_fn(|i| i16::from(own[i].max(other[i])) * 16)
        }));
        for &(vertices, face_light) in &self.faces {
            let light = samples[face_light];
            buffer.extend(vertices.map(|mut vertex| {
                vertex.position = std::array::from_fn(|i| local[i] + vertex.position[i]);
                vertex.entity = entity;
                vertex.light = light;
                vertex
            }));
        }
    }
}

fn bake_terrain(
    models: &[Model], triangles: &[Vec<Triangle>], batches: &[Batch], origin: [i32; 3],
    light: &Light, reserved: usize, partition: bool,
    mut save: impl FnMut(String, Vec<Vertex>, Vec<TerrainRange>) -> Result<(), String>,
) -> Result<usize, String> {
    let mut counts = HashMap::new();
    let mut vertices = reserved;
    for batch in batches {
        let model = models.get(batch.model).ok_or("离线模型索引越界")?;
        let count = model.count().checked_mul(batch.positions.len()).ok_or("光影顶点计数溢出")?;
        vertices = vertices.checked_add(count).ok_or("光影顶点计数溢出")?;
        *counts.entry(model.stage.clone()).or_insert(0) += count;
    }
    let templates: Vec<_> = models.iter().zip(triangles).map(|(model, triangles)| TerrainTemplate::new(model, triangles)).collect();
    let mut samples = Vec::new();
    for (stage, count) in counts {
        if !matches!(stage.as_str(), "gbuffers_terrain" | "gbuffers_block" | "gbuffers_water") {
            return Err(format!("未知的方块渲染阶段 {stage}"));
        }
        if count > i32::MAX as usize { return Err("光影绘制阶段超出 OpenGL 索引范围".into()); }
        let mut buffer = Vec::new();
        buffer.try_reserve_exact(count).map_err(|_| "系统内存不足，无法准备光影网格")?;
        let mut append = |buffer: &mut Vec<Vertex>, batch: &Batch, p: &[i32; 3]| {
            let local = std::array::from_fn(|i| (p[i] - origin[i]) as f32);
            templates[batch.model].append(buffer, light, *p, local, batch.entity, &mut samples);
        };
        let positions = batches.iter().filter(|batch| models[batch.model].stage == stage)
            .flat_map(|batch| batch.positions.iter().map(move |position| (batch, position)));
        let mut ranges = Vec::new();
        if partition {
            let mut tiles: BTreeMap<_, Vec<_>> = BTreeMap::new();
            for (batch, position) in positions {
                let tile = (position[0].div_euclid(32), position[2].div_euclid(32));
                tiles.entry(tile).or_default().push((batch, position));
            }
            for (tile, positions) in tiles {
                let first = buffer.len();
                for (batch, position) in positions { append(&mut buffer, batch, position); }
                if first < buffer.len() { ranges.push(TerrainRange::new(first, tile, &buffer[first..])); }
            }
        } else {
            for (batch, position) in positions { append(&mut buffer, batch, position); }
        }
        if !buffer.is_empty() {
            save(stage, buffer, ranges)?;
        }
    }
    Ok(vertices)
}

pub struct CaptureTileCache {
    scope: Option<String>,
    entries: HashMap<String, Rc<TerrainSpool>>,
    order: VecDeque<String>,
    bytes: usize,
    gpu: CaptureGpuPool,
}
impl Default for CaptureTileCache {
    fn default() -> Self {
        Self { scope: None, entries: HashMap::new(), order: VecDeque::new(), bytes: 0, gpu:CaptureGpuPool::default() }
    }
}
impl CaptureTileCache {
    pub fn select_scope(&mut self, scope: String, gpu_budget: usize) {
        if self.scope.as_ref() != Some(&scope) {
            *self = Self { scope: Some(scope), ..Self::default() };
        }
        self.gpu.limit=gpu_budget.min(192*1024*1024)/VERTEX_SIZE;
    }
    pub fn has(&self, scope: &str, key: &str) -> bool {
        self.scope.as_deref() == Some(scope) && self.entries.contains_key(key)
    }
    fn get(&mut self, key: &str) -> Option<Rc<TerrainSpool>> {
        let tile = self.entries.get(key)?.clone();
        self.order.retain(|entry| entry != key);
        self.order.push_back(key.to_owned());
        Some(tile)
    }
    fn insert(&mut self, key: String, tile: Rc<TerrainSpool>) {
        const MAX_BYTES: usize = 1024 * 1024 * 1024;
        const MAX_TILES: usize = 2048;
        let bytes = tile.vertices * VERTEX_SIZE;
        if bytes > MAX_BYTES { return; }
        self.order.retain(|entry| entry != &key);
        if let Some(old) = self.entries.insert(key.clone(), tile) {
            self.bytes -= old.vertices * VERTEX_SIZE;
        }
        self.bytes += bytes;
        self.order.push_back(key);
        while self.bytes > MAX_BYTES || self.entries.len() > MAX_TILES {
            let oldest = self.order.pop_front().unwrap();
            self.bytes -= self.entries.remove(&oldest).unwrap().vertices * VERTEX_SIZE;
        }
    }
}

#[derive(Clone)]
struct CaptureGpuSpan { arena: Rc<VertexArena>, first: i32 }

#[derive(Default)]
struct CaptureGpuPool {
    current: Option<CaptureGpuSpan>,
    allocated: usize,
    limit: usize,
}
impl CaptureGpuPool {
    fn upload(&mut self, vertices: &[Vertex], transfers: &mut CaptureTransfers) -> Option<CaptureGpuSpan> {
        if self.allocated>self.limit { return None; }
        let length=vertices.len();
        if self.current.as_ref().is_none_or(|part| part.first as usize+length>part.arena.capacity) {
            let capacity=(16*1024*1024/VERTEX_SIZE).max(length).min(self.limit-self.allocated);
            if capacity<length { return None; }
            let arena=VertexArena::new(capacity).ok()?;
            self.allocated+=capacity;
            self.current=Some(CaptureGpuSpan{arena,first:0});
        }
        let part=self.current.as_mut().unwrap();
        let stored=part.clone();
        let started=Instant::now();
        unsafe {
            gl::BindBuffer(gl::ARRAY_BUFFER,part.arena.handle);
            gl::BufferSubData(gl::ARRAY_BUFFER,part.first as isize * VERTEX_SIZE as isize,
                std::mem::size_of_val(vertices) as isize,vertices.as_ptr().cast());
            gl::BindBuffer(gl::ARRAY_BUFFER,0);
            if gl::GetError()!=gl::NO_ERROR {self.limit=0;return None;}
        }
        transfers.stage_upload+=started.elapsed();
        transfers.stage_bytes+=length*VERTEX_SIZE;
        part.first+=length as i32;
        Some(stored)
    }
}

struct TerrainSpool {
    file: File,
    stages: HashMap<String, Vec<CaptureSlice>>,
    vertices: usize,
    batches: usize,
}
struct CaptureSlice {
    offset: u64,
    length: usize,
    center: Vec3,
    faces: Vec<Vec3>,
    gpu: Option<CaptureGpuSpan>,
}
struct BorrowedCaptureSlice { stage: String, slice: CaptureSlice }
fn capture_io(error: std::io::Error) -> String {
    format!("全景光影临时网格读写失败：{error}")
}
impl TerrainSpool {
    fn new() -> Result<Self, String> {
        static NEXT_FILE: AtomicU64 = AtomicU64::new(0);
        const FILE_FLAG_DELETE_ON_CLOSE: u32 = 0x04000000;
        let name = format!("terraweave-iris-{}-{}.mesh", std::process::id(), NEXT_FILE.fetch_add(1, Ordering::Relaxed));
        let file = OpenOptions::new().read(true).write(true).create_new(true)
            .custom_flags(FILE_FLAG_DELETE_ON_CLOSE).open(std::env::temp_dir().join(name)).map_err(capture_io)?;
        Ok(Self { file, stages: HashMap::new(), vertices: 0, batches: 0 })
    }
    fn append(&mut self, models: &[Model], batches: &[Batch], light: &Light, origin: [i32; 3], cancelled: Option<&AtomicBool>,
        mut device: Option<(&mut CaptureGpuPool,&mut CaptureTransfers)>) -> Result<(), String> {
        check_capture_cancelled(cancelled)?;
        if models.len() > 20_000 || batches.len() > 100_000 {
            return Err("全景光影图块批次超出网格限制".into());
        }
        let triangles = models.iter().map(Model::triangles).collect::<Result<Vec<_>, _>>()?;
        self.file.seek(SeekFrom::End(0)).map_err(capture_io)?;
        let vertices = bake_terrain(models, &triangles, batches, origin, light, 0, false, |stage, vertices, _| {
            check_capture_cancelled(cancelled)?;
            let offset = self.file.stream_position().map_err(capture_io)?;
            // Vertex has a fixed, padding-free GPU layout, checked above.
            let bytes = unsafe { std::slice::from_raw_parts(vertices.as_ptr().cast(), std::mem::size_of_val(vertices.as_slice())) };
            self.file.write_all(bytes).map_err(capture_io)?;
            let mut center=[0.;3];
            if stage=="gbuffers_water" {
                let mut bottom=[f32::INFINITY;3];
                let mut top=[f32::NEG_INFINITY;3];
                for vertex in &vertices {
                    for axis in 0..3 {
                        bottom[axis]=bottom[axis].min(vertex.position[axis]);
                        top[axis]=top[axis].max(vertex.position[axis]);
                    }
                }
                center=std::array::from_fn(|axis|(bottom[axis]+top[axis])*0.5);
            }
            let faces=if stage=="gbuffers_water" {
                vertices.chunks_exact(3).map(|face|face_center(std::array::from_fn(|i|face[i].position))).collect()
            } else { Vec::new() };
            let gpu=device.as_mut().and_then(|(pool,transfers)|pool.upload(&vertices,transfers));
            self.stages.entry(stage).or_default().push(CaptureSlice{offset,length:vertices.len(),center,faces,gpu});
            Ok(())
        })?;
        self.vertices += vertices;
        self.batches += 1;
        Ok(())
    }
}

#[derive(Default)]
pub struct CaptureTransfers {
    pub file_read: Duration,
    pub vertex_upload: Duration,
    pub index_upload: Duration,
    pub vertex_bytes: usize,
    pub vertex_uploads: usize,
    pub stage_upload: Duration,
    pub stage_bytes: usize,
    pub drawn_gpu_bytes: usize,
}
impl CaptureTransfers {
    fn stream(&mut self, mesh: &mut Mesh, bytes: &[u8], count: usize) {
        let started=Instant::now();
        mesh.stream(bytes,count);
        self.vertex_upload+=started.elapsed();
        self.vertex_bytes+=bytes.len();
        self.vertex_uploads+=1;
    }
}

pub struct CaptureTerrain {
    spool: Option<TerrainSpool>,
    tile_keys: Vec<String>,
    tiles: HashMap<String, Rc<TerrainSpool>>,
    borrowed: HashMap<String,Vec<BorrowedCaptureSlice>>,
    saved_light: Light,
    scratch: Vec<u8>,
    mesh: Mesh,
    device_mesh: Mesh,
    origin: [i32; 3],
    cancelled: Option<Arc<AtomicBool>>,
    pub vertices: usize,
    pub batches: usize,
    pub reused_tiles: usize,
    pub prepared_tiles: usize,
    pub prepared_vertices: usize,
    pub borrowed_tiles: usize,
    pub borrowed_vertices: usize,
    pub transfers: CaptureTransfers,
}
impl CaptureTerrain {
    pub fn new(origin: [i32; 3], cancelled: Option<Arc<AtomicBool>>) -> Self {
        Self {
            spool: None, tile_keys: Vec::new(), tiles: HashMap::new(), borrowed:HashMap::new(),saved_light:Light::new(),
            scratch: Vec::new(), mesh: Mesh::default(),device_mesh:Mesh::default(), origin, cancelled,
            vertices: 0, batches: 0, reused_tiles: 0, prepared_tiles: 0, prepared_vertices: 0,
            borrowed_tiles:0,borrowed_vertices:0,
            transfers:CaptureTransfers::default(),
        }
    }
    pub fn use_cached_tiles(&mut self, keys: Vec<String>, cache: &mut CaptureTileCache) {
        for key in &keys {
            if let Some(tile) = cache.get(key) {
                self.vertices += tile.vertices;
                self.batches += tile.batches;
                self.reused_tiles += 1;
                self.tiles.insert(key.to_owned(), tile);
            }
        }
        self.tile_keys = keys;
    }
    pub fn borrow_preview(&mut self, scope: &str, scene: &Scene) -> Vec<String> {
        let Some(resident)=scene.panorama_residency.as_ref().filter(|resident|resident.scope==scope && scene.origin==self.origin) else {return Vec::new()};
        let coordinates:HashMap<_,_>=resident.keys.iter().map(|tile|(tile.key.as_str(),(tile.x,tile.z))).collect();
        let mut borrowed=Vec::new();
        for key in &self.tile_keys {
            if self.tiles.contains_key(key){continue;}
            let Some(&coordinate)=coordinates.get(key.as_str()) else {continue;};
            let slices=scene.terrain_slices(coordinate);
            if slices.is_empty(){continue;}
            let vertices=slices.iter().map(|entry|entry.slice.length).sum::<usize>();
            self.borrowed_vertices+=vertices;
            self.vertices+=vertices;
            self.batches+=1;
            self.borrowed_tiles+=1;
            self.reused_tiles+=1;
            self.borrowed.insert(key.clone(),slices);
            borrowed.push(key.clone());
        }
        borrowed
    }
    pub fn check_cancelled(&self) -> Result<(), String> {
        check_capture_cancelled(self.cancelled.as_deref())
    }
    pub fn append(&mut self, source: CaptureBatchSource) -> Result<(), String> {
        self.check_cancelled()?;
        if source.light.len() > 2000 { return Err("全景光影图块批次超出光照限制".into()); }
        let light = make_light(source.light)?;
        if self.spool.is_none() { self.spool = Some(TerrainSpool::new()?); }
        let spool = self.spool.as_mut().unwrap();
        spool.append(&source.models, &source.batches, &light, self.origin, self.cancelled.as_deref(),None)?;
        self.vertices = spool.vertices;
        self.batches = spool.batches;
        Ok(())
    }
    pub fn append_page(&mut self, page: PanoramaPageSource, cache: &mut CaptureTileCache) -> Result<(), String> {
        self.check_cancelled()?;
        if page.light.len() > 2000 { return Err("全景光影图块批次超出光照限制".into()); }
        let fresh=page.light.into_iter().filter(|light|!self.saved_light.contains_key(&(light.x,light.z))).collect();
        self.saved_light.extend(make_light(fresh)?);
        let result=(||{
            for PanoramaTileSource { key, reusable, parts } in page.tiles {
                self.check_cancelled()?;
                if self.tiles.contains_key(&key)||self.borrowed.contains_key(&key) { return Err("全景光影图块重复提交".into()); }
                let mut spool = TerrainSpool::new()?;
                for part in parts {
                    let device=reusable.then_some((&mut cache.gpu,&mut self.transfers));
                    spool.append(&part.models, &part.batches, &self.saved_light, self.origin, self.cancelled.as_deref(),device)?;
                }
                let tile = Rc::new(spool);
                self.vertices += tile.vertices;
                self.batches += tile.batches;
                self.prepared_tiles += 1;
                self.prepared_vertices += tile.vertices;
                if reusable { cache.insert(key.clone(), tile.clone()); }
                self.tiles.insert(key, tile);
            }
            Ok(())
        })();
        for [x,z] in page.temporary_light {
            self.saved_light.remove(&(x,z));
        }
        result
    }
    pub fn check_complete(&self) -> Result<(), String> {
        self.check_cancelled()?;
        if self.tile_keys.iter().any(|key| !self.tiles.contains_key(key)&&!self.borrowed.contains_key(key)) {
            return Err("全景光影图块尚未准备完整".into());
        }
        Ok(())
    }
    pub fn draw(&mut self, stage: &str, program: &Program, blend_eye: Option<Vec3>) -> Result<(), String> {
        let disk_stage=|spool:&TerrainSpool| spool.stages.get(stage).map_or(0,Vec::len);
        let mut order=Vec::new();
        if let Some(spool)=self.spool.as_ref().filter(|spool|disk_stage(spool)>0){
            order.extend(spool.stages[stage].iter().map(|part|(Some(&spool.file),part)));
        }
        for key in &self.tile_keys {
            if let Some(spool)=self.tiles.get(key).filter(|spool|disk_stage(spool)>0){
                order.extend(spool.stages[stage].iter().map(|part|(Some(&spool.file),part)));
            }else if let Some(borrowed)=self.borrowed.get(key){
                order.extend(borrowed.iter().filter(|part|part.stage==stage).map(|part|(None,&part.slice)));
            }
        }
        if !order.is_empty() {
            if let Some(eye)=blend_eye {
                order.sort_by(|(_,a),(_,b)|distance_squared(b.center,eye).total_cmp(&distance_squared(a.center,eye)));
            }
            // Merging nearby small input slices keeps the streaming GPU buffer bounded
            // while reducing the number of transfers and draw calls for opaque stages.
            let merge_limit=400_000 * VERTEX_SIZE;
            let mut merged=0;
            let mut pieces=order.into_iter().peekable();
            while let Some((file,part))=pieces.next(){
                check_capture_cancelled(self.cancelled.as_deref())?;
                let bytes=part.length * VERTEX_SIZE;
                if merged>0 && (merged+bytes>merge_limit||part.gpu.is_some()) {
                    self.transfers.stream(&mut self.mesh,&self.scratch[..merged],merged/VERTEX_SIZE);
                    self.mesh.draw(program);
                    merged=0;
                }
                if let Some(span)=part.gpu.as_ref(){
                    let mesh=&mut self.device_mesh;
                    mesh.arena=Some(span.arena.clone());
                    mesh.first=span.first;
                    mesh.count=part.length as i32;
                    mesh.blend_cell=None;
                    if let Some(eye)=blend_eye{
                        mesh.blend_centers.clear();
                        mesh.blend_centers.extend_from_slice(&part.faces);
                        mesh.blend_bases.clear();
                        mesh.blend_bases.extend((span.first as u32..(span.first+mesh.count) as u32).step_by(3));
                        let sorting=Instant::now();
                        mesh.sort_faces(eye,false);
                        self.transfers.index_upload+=sorting.elapsed();
                    }else{
                        while let Some((_,next))=pieces.peek().filter(|(_,next)|next.gpu.as_ref().is_some_and(|next_span|
                            Rc::ptr_eq(&span.arena,&next_span.arena)&&next_span.first==span.first+mesh.count)){
                            mesh.count+=next.length as i32;
                            pieces.next();
                        }
                    }
                    self.transfers.drawn_gpu_bytes+=mesh.count as usize*VERTEX_SIZE;
                    mesh.draw(program);
                    continue;
                }
                let mut file=file.ok_or("光影网格缺少可读的顶点数据")?;
                let read=Instant::now();
                file.seek(SeekFrom::Start(part.offset)).map_err(capture_io)?;
                self.scratch.resize(merged+bytes, 0);
                file.read_exact(&mut self.scratch[merged..]).map_err(capture_io)?;
                self.transfers.file_read+=read.elapsed();
                if blend_eye.is_none()&&!self.tile_keys.is_empty(){merged+=bytes;continue;}
                self.transfers.stream(&mut self.mesh,&self.scratch[..bytes],part.length);
                if let Some(eye)=blend_eye{
                    self.mesh.blend_centers.extend_from_slice(&part.faces);
                    let sorting=Instant::now();
                    self.mesh.sort_faces(eye, false);
                    self.transfers.index_upload+=sorting.elapsed();
                }
                self.mesh.draw(program);
            }
            if merged>0 {
                self.transfers.stream(&mut self.mesh,&self.scratch[..merged],merged/VERTEX_SIZE);
                self.mesh.draw(program);
            }
        }
        Ok(())
    }
}

fn check_capture_cancelled(cancelled: Option<&AtomicBool>) -> Result<(), String> {
    if cancelled.is_some_and(|flag| flag.load(Ordering::Acquire)) {
        return Err("全景光影预览已取消".into());
    }
    Ok(())
}

pub struct Scene {
    pub atlas: Texture,
    atlas_mip: u8,
    placement_atlas_mip: u8,
    pub placement_atlas: Option<Texture>,
    pub sun: Texture,
    pub moon: Texture,
    meshes: HashMap<String, Mesh>,
    pub vertices: usize,
    pub origin: [i32; 3],
    placements: PlacementGeometry,
    light: Light,
    panorama_residency: Option<PanoramaResidency>,
}

pub struct BakedScene {
    textures: [Option<DecodedTexture>; 4],
    atlas_mips: [u8; 2],
    meshes: Vec<BakedMesh>,
    pub vertices: usize,
    origin: [i32; 3],
    placement_models: HashMap<usize, (Model, Vec<Triangle>)>,
    placements: Vec<usize>,
    light: Light,
    panorama_residency: Option<PanoramaResidency>,
}
struct BakedMesh {
    stage: String,
    vertices: Vec<Vertex>,
    ranges: Vec<TerrainRange>,
    blend_centers: Vec<Vec3>,
    blend_order: Option<BlendOrder>,
}
struct BlendOrder {
    cell: [i32; 3],
    indices: Vec<u32>,
}
impl BlendOrder {
    fn cell(eye: Vec3) -> [i32; 3] { eye.map(|n| (n * 4.).floor() as i32) }
    fn new(centers: &[Vec3], eye: Vec3) -> Self {
        let mut order: Vec<_> = centers.iter().enumerate()
            .map(|(i, center)| (i as u32, distance_squared(*center, eye))).collect();
        order.sort_unstable_by(|a,b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
        Self { cell:Self::cell(eye), indices:order.into_iter().flat_map(|(i,_)| [i*3,i*3+1,i*3+2]).collect() }
    }
    fn remap(&mut self, bases: &[u32]) {
        if bases.is_empty() { return; }
        for face in self.indices.chunks_exact_mut(3) {
            let start = bases[(face[0] / 3) as usize];
            face.copy_from_slice(&[start, start + 1, start + 2]);
        }
    }
}

const UPLOAD_SLICE_BYTES: usize = 2 * 1024 * 1024;

fn arena_capacity(vertices: usize, previous: usize) -> usize {
    let grow = previous + previous / 2;
    let room = vertices + vertices / 2 + 32_768;
    room.max(grow).min(i32::MAX as usize)
}

#[derive(Default)]
pub struct UploadStep {
    pub bytes: usize,
    pub vertex_bytes: usize,
    pub gpu_copy_bytes: usize,
}

#[derive(Default, Clone, Copy)]
pub struct PreviewResidency {
    pub resident_spans: usize,
    pub resident_vertex_bytes: usize,
    pub uploaded_spans: usize,
}

struct SpanWrite {
    source: usize,
    target: usize,
    count: usize,
    gpu_copy: bool,
}

struct MeshUpload {
    mesh: Mesh,
    writes: VecDeque<SpanWrite>,
    previous_arena: Option<Rc<VertexArena>>,
    order: Option<BlendOrder>,
    index_offset: usize,
}

impl MeshUpload {
    fn new(baked: &mut BakedMesh, previous: Option<&Mesh>, usage: &mut PreviewResidency) -> Result<Self, String> {
        let previous_arena = previous.and_then(|mesh| mesh.arena.as_ref());
        let cached = previous_arena.map_or_else(Vec::new, |arena| arena.resident.borrow().clone());
        let by_tile: HashMap<_, _> = cached.iter().map(|range| ((range.tile, range.fingerprint), range)).collect();
        let matched_ranges: Vec<_> = baked.ranges.iter().map(|range| by_tile.get(&(range.tile, range.fingerprint))
            .copied().filter(|old| old.count == range.count)).collect();
        let matches: Vec<_> = matched_ranges.iter().map(|range| range.map(|old| old.first as usize)).collect();
        let mut pinned = previous.map_or_else(Vec::new, |mesh| mesh.ranges.clone());
        pinned.extend(matched_ranges.into_iter().flatten().cloned());
        let in_place = previous_arena.and_then(|arena| resident_offsets(&pinned, &baked.ranges, &matches, arena.capacity));
        let preserve_offsets = in_place.is_some();
        let can_copy = previous_arena.is_some() && gl::CopyBufferSubData::is_loaded();
        let arena = if preserve_offsets { Rc::clone(previous_arena.unwrap()) } else {
            let required=baked.vertices.len();
            let capacity=arena_capacity(required, previous_arena.map_or(0, |arena| arena.capacity));
            VertexArena::new(capacity).or_else(|error| if capacity>required {VertexArena::new(required)} else {Err(error)})?
        };
        let offsets = in_place.unwrap_or_else(|| baked.ranges.iter().map(|range| range.first as usize).collect());
        let mut writes = VecDeque::new();
        let ranges: Vec<_> = baked.ranges.iter().zip(matches).zip(offsets).map(|((range, matched), first)| {
            let count = range.count as usize;
            if let Some(old_first) = matched.filter(|_| preserve_offsets || can_copy) {
                usage.resident_spans += 1;
                usage.resident_vertex_bytes += count * VERTEX_SIZE;
                if !preserve_offsets { writes.push_back(SpanWrite {source:old_first,target:first,count,gpu_copy:true}); }
            } else {
                usage.uploaded_spans += 1;
                writes.push_back(SpanWrite {source:range.first as usize,target:first,count,gpu_copy:false});
            }
            TerrainRange { first:first as i32, ..range.clone() }
        }).collect();
        let blend_centers = std::mem::take(&mut baked.blend_centers);
        let blend_bases = if blend_centers.is_empty() { Vec::new() } else {
            ranges.iter().flat_map(|r| (r.first as u32..(r.first + r.count) as u32).step_by(3)).collect()
        };
        let mut order = baked.blend_order.take();
        if let Some(order) = &mut order { order.remap(&blend_bases); }
        arena.reserve_writes(&writes);
        let mesh = Mesh { arena:Some(arena),count:baked.vertices.len() as i32,ranges,blend_centers,blend_bases,..Mesh::default() };
        Ok(Self { mesh, writes, previous_arena:previous_arena.cloned(), order, index_offset:0 })
    }
    fn advance(&mut self, source: &[Vertex]) -> UploadStep {
        let mut result = UploadStep::default();
        if !self.writes.is_empty() {
            let mut left = UPLOAD_SLICE_BYTES / VERTEX_SIZE;
            while let Some(span) = self.writes.front_mut().filter(|_| left > 0) {
                let count = span.count.min(left);
                if span.gpu_copy {
                    self.mesh.arena.as_ref().unwrap().copy(self.previous_arena.as_ref().unwrap(), span.source, span.target, count);
                    result.gpu_copy_bytes += count * VERTEX_SIZE;
                } else {
                    self.mesh.upload_range(span.target, &source[span.source..span.source + count]);
                    result.vertex_bytes += count * VERTEX_SIZE;
                }
                span.source += count;
                span.target += count;
                span.count -= count;
                left -= count;
                if span.count == 0 { self.writes.pop_front(); }
            }
            result.bytes = result.vertex_bytes;
        } else if let Some(order) = self.order.as_ref() {
            if self.mesh.blend_index == 0 { self.mesh.reserve_order(order.indices.len()); return result; }
            let count = (UPLOAD_SLICE_BYTES / size_of::<u32>()).min(order.indices.len() - self.index_offset);
            self.mesh.upload_order(self.index_offset, &order.indices[self.index_offset..self.index_offset + count]);
            self.index_offset += count;
            if self.index_offset == order.indices.len() {
                self.mesh.blend_cell = Some(order.cell);
                self.order = None;
            }
            result.bytes = count * size_of::<u32>();
        }
        result
    }
    fn ready(&self) -> bool { self.writes.is_empty() && self.order.is_none() }
}

struct UploadFence(gl::types::GLsync);
impl Drop for UploadFence {
    fn drop(&mut self) {
        unsafe { gl::DeleteSync(self.0); }
    }
}

pub struct SceneUpload {
    textures: VecDeque<(usize, DecodedTexture)>,
    meshes: VecDeque<BakedMesh>,
    uploaded_textures: [Option<Texture>; 4],
    atlas_mips: [u8; 2],
    uploaded_meshes: HashMap<String, Mesh>,
    texture: Option<Texture>,
    mesh: Option<MeshUpload>,
    offset: usize,
    fence: Option<UploadFence>,
    vertices: usize,
    origin: [i32; 3],
    placements: PlacementGeometry,
    light: Light,
    panorama_residency: Option<PanoramaResidency>,
    pub residency: PreviewResidency,
}
impl SceneUpload {
    pub fn new(source: BakedScene) -> Self {
        Self {
            textures: source.textures.into_iter().enumerate().filter_map(|(slot, texture)| texture.map(|texture| (slot, texture))).collect(),
            meshes: source.meshes.into(),
            uploaded_textures: Default::default(),
            atlas_mips: source.atlas_mips,
            uploaded_meshes: HashMap::new(),
            texture: None, mesh: None, offset: 0, fence: None,
            vertices: source.vertices, origin: source.origin, light: source.light,panorama_residency:source.panorama_residency,
            residency: PreviewResidency::default(),
            placements: PlacementGeometry { models:source.placement_models, instances:source.placements, ..PlacementGeometry::default() },
        }
    }
    pub fn ready(&self) -> bool {
        self.textures.is_empty() && self.meshes.is_empty() && self.fence.is_none()
    }
    pub fn advance(&mut self, previous: &Scene) -> Result<UploadStep, String> {
        if let Some(fence) = self.fence.as_ref() {
            match unsafe { gl::ClientWaitSync(fence.0, 0, 0) } {
                gl::ALREADY_SIGNALED | gl::CONDITION_SATISFIED => self.fence = None,
                gl::TIMEOUT_EXPIRED => return Ok(UploadStep::default()),
                _ => return Err("等待光影网格上传失败".into()),
            }
        }
        if self.ready() { return Ok(UploadStep::default()); }
        let step = self.upload_slice(previous)?;
        unsafe {
            let code = gl::GetError();
            if code != gl::NO_ERROR { return Err(format!("光影网格分批上传失败：0x{code:x}")); }
            if gl::FenceSync::is_loaded() && gl::ClientWaitSync::is_loaded() && gl::DeleteSync::is_loaded() {
                let sync = gl::FenceSync(gl::SYNC_GPU_COMMANDS_COMPLETE, 0);
                if sync.is_null() { return Err("无法创建光影上传栅栏".into()); }
                self.fence = Some(UploadFence(sync));
            }
            gl::Flush();
        }
        Ok(step)
    }
    fn upload_slice(&mut self, previous: &Scene) -> Result<UploadStep, String> {
        if let Some((_, source)) = self.textures.front() {
            if self.texture.is_none() {
                self.texture = Some(Texture::allocate(source.width, source.height, std::ptr::null(), false));
                return Ok(UploadStep::default());
            }
            let stride = source.width as usize * 4;
            let rows = (UPLOAD_SLICE_BYTES / stride).min(source.height as usize - self.offset);
            self.texture.as_ref().unwrap().upload_rows(source, self.offset, rows);
            self.offset += rows;
            if self.offset == source.height as usize {
                let (slot, _) = self.textures.pop_front().unwrap();
                let texture = self.texture.take().unwrap();
                if let Some(&levels) = self.atlas_mips.get(slot) { texture.enable_atlas_mips(levels); }
                self.uploaded_textures[slot] = Some(texture);
                self.offset = 0;
            }
            return Ok(UploadStep { bytes:rows*stride,..UploadStep::default() });
        }
        let baked = self.meshes.front_mut().unwrap();
        if self.mesh.is_none() {
            let old = previous.meshes.get(&baked.stage).filter(|_| previous.origin == self.origin);
            self.mesh = Some(MeshUpload::new(baked, old, &mut self.residency)?);
            return Ok(UploadStep::default());
        }
        let mesh = self.mesh.as_mut().unwrap();
        let step = mesh.advance(&baked.vertices);
        if mesh.ready() {
            let baked = self.meshes.pop_front().unwrap();
            self.uploaded_meshes.insert(baked.stage, self.mesh.take().unwrap().mesh);
        }
        Ok(step)
    }
    pub fn finish(self) -> Scene {
        let [atlas, placement_atlas, sun, moon] = self.uploaded_textures;
        for mesh in self.uploaded_meshes.values() { mesh.remember_ranges(); }
        Scene { atlas:atlas.unwrap(), atlas_mip:self.atlas_mips[0], placement_atlas_mip:self.atlas_mips[1], placement_atlas, sun:sun.unwrap(), moon:moon.unwrap(),
            meshes:self.uploaded_meshes, vertices:self.vertices, origin:self.origin,
            placements:self.placements, light:self.light,panorama_residency:self.panorama_residency }
    }
}

impl Scene {
    pub fn atlas_layout(&self, texture: u32) -> (f32, f32) {
        let (width, levels) = if self.atlas.0 == texture {
            (self.atlas.1, self.atlas_mip)
        } else if let Some(atlas) = self.placement_atlas.as_ref().filter(|atlas| atlas.0 == texture) {
            (atlas.1, self.placement_atlas_mip)
        } else { return (0., 0.); };
        let tile = 2_f32.powi(i32::from(levels));
        (width as f32, tile)
    }
    pub fn replace_atlas(&mut self, encoded: &str) -> Result<(), String> {
        let texture = Texture::png(encoded)?;
        texture.enable_atlas_mips(self.atlas_mip);
        self.atlas = texture;
        Ok(())
    }
    pub fn bake(source: SceneSource, preview_eye: Option<Vec3>) -> Result<BakedScene, String> {
        if source.models.len() > 20_000
            || source.batches.len() > 100_000
            || source.placements.len() > 20_000
            || source.light.len() > 2000
        {
            return Err("离线场景超出网格限制".into());
        }
        let light = make_light(source.light)?;
        if !source.placements.is_empty() && source.placement_atlas.is_none() {
            return Err("离线摆件缺少贴图图集".into());
        }
        let textures = [Some(DecodedTexture::png(&source.atlas)?),
            source.placement_atlas.as_deref().map(DecodedTexture::png).transpose()?,
            Some(DecodedTexture::png(&source.sun)?), Some(DecodedTexture::png(&source.moon)?)];
        let models = source.models;
        let triangles = models
            .iter()
            .map(Model::triangles)
            .collect::<Result<Vec<_>, _>>()?;
        let mut vertices = 0usize;
        for &id in &source.placements {
            let model = models.get(id).ok_or("离线摆件模型索引越界")?;
            vertices = vertices.checked_add(model.count()).ok_or("光影顶点计数溢出")?;
        }
        let mut meshes = Vec::new();
        let local_eye = preview_eye.map(|eye| std::array::from_fn(|i| eye[i]-source.origin[i] as f32));
        let vertices = bake_terrain(&models, &triangles, &source.batches, source.origin, &light, vertices, true, |stage, buffer, ranges| {
            let blend_centers = if stage == "gbuffers_water" {
                buffer.chunks_exact(3).map(|face| face_center([face[0].position,face[1].position,face[2].position])).collect()
            } else { Vec::new() };
            let blend_order = local_eye.filter(|_| !blend_centers.is_empty()).map(|eye| BlendOrder::new(&blend_centers, eye));
            meshes.push(BakedMesh { stage, vertices:buffer, ranges, blend_centers, blend_order });
            Ok(())
        })?;
        let placed_models: HashSet<_> = source.placements.iter().copied().collect();
        let placement_models = models.into_iter().zip(triangles).enumerate()
            .filter(|(i, _)| placed_models.contains(i)).collect();
        Ok(BakedScene { textures, atlas_mips:[source.atlas_mip, source.placement_atlas_mip], meshes, vertices, origin: source.origin, placement_models,
            placements:source.placements, light,panorama_residency:source.panorama_residency })
    }
    pub fn upload(source: BakedScene) -> Result<Self, String> {
        let [atlas, placement_atlas, sun, moon] = source.textures.map(|texture| texture.map(DecodedTexture::upload));
        atlas.as_ref().unwrap().enable_atlas_mips(source.atlas_mips[0]);
        if let Some(texture) = &placement_atlas { texture.enable_atlas_mips(source.atlas_mips[1]); }
        let meshes = source.meshes.into_iter().map(|mut baked| {
            let mut upload = MeshUpload::new(&mut baked, None, &mut PreviewResidency::default())?;
            while !upload.ready() { upload.advance(&baked.vertices); }
            upload.mesh.remember_ranges();
            Ok((baked.stage, upload.mesh))
        }).collect::<Result<HashMap<_, _>, String>>()?;
        let placements = PlacementGeometry { models:source.placement_models, instances:source.placements,
            ..PlacementGeometry::default() };
        Ok(Self { atlas:atlas.unwrap(), atlas_mip:source.atlas_mips[0], placement_atlas_mip:source.atlas_mips[1], placement_atlas, sun:sun.unwrap(), moon:moon.unwrap(), meshes, vertices:source.vertices,
            origin:source.origin, placements, light:source.light,panorama_residency:source.panorama_residency })
    }
    pub fn update_placements(&mut self, transforms: &[[f32; 16]]) -> Result<(), String> {
        self.placements.update(transforms, self.origin, &self.light)
    }
    pub fn sort_translucent(&mut self, eye: Vec3, moving: bool) {
        if let Some(mesh)=self.meshes.get_mut("gbuffers_water"){
            let local=std::array::from_fn(|axis|eye[axis]-self.origin[axis] as f32);
            mesh.sort_faces(local, moving);
        }
    }
    pub fn placement_vertices(&self) -> i32 {
        self.placements.meshes.values().map(|mesh|mesh.count).sum()
    }
    pub fn placement_stage_vertices(&self, stage:&str) -> i32 {
        self.placements.meshes.get(stage).map_or(0,|mesh|mesh.count)
    }
    pub fn draw_placements(&self, stage:&str, program: &Program) {
        if let Some(mesh)=self.placements.meshes.get(stage).filter(|mesh|mesh.count>0){mesh.draw(program);}
    }
    pub fn draw(&self, stage: &str, program: &Program, clip: Option<&CameraClip>) -> bool {
        if let Some(mesh) = self.meshes.get(stage) {
            mesh.draw_clipped(program, clip);
            true
        } else {
            false
        }
    }
    pub fn visible_opaque_vertices(&self, clip: &CameraClip) -> usize {
        self.meshes.iter().filter(|(stage, _)| *stage != "gbuffers_water")
            .flat_map(|(_, mesh)| mesh.visible_ranges(clip)).map(|range| range.count as usize).sum()
    }
    fn terrain_slices(&self, tile: (i32,i32)) -> Vec<BorrowedCaptureSlice> {
        let mut slices=Vec::new();
        for (stage,mesh) in &self.meshes {
            let Some(arena)=mesh.arena.as_ref() else {continue;};
            let mut first_face=0;
            for range in &mesh.ranges {
                let length=range.count as usize;
                let faces=length/3;
                if range.tile==tile {
                    let center=std::array::from_fn(|i|(range.min[i]+range.max[i])*0.5);
                    let centers=if mesh.blend_centers.is_empty(){Vec::new()}
                        else{mesh.blend_centers[first_face..first_face+faces].to_vec()};
                    slices.push(BorrowedCaptureSlice{stage:stage.clone(),slice:CaptureSlice{offset:0,length,center,faces:centers,
                        gpu:Some(CaptureGpuSpan{arena:arena.clone(),first:range.first})}});
                }
                first_face+=faces;
            }
        }
        slices
    }
    pub fn eye_light(&self, camera: [f32; 3]) -> [i32; 2] {
        sample_light(&self.light, camera.map(|n| n.floor() as i32))
            .map(|value| i32::from(value) * 16)
    }
}
