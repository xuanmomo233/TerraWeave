//! Tauri IPC for the persistent, workbench-owned renderer.
use crate::{
    iris_mesh::{BakedScene, Batch, CaptureBatchSource, LightChunkSource, Model, PanoramaPageSource, Scene, SceneSource},
    iris_pack::PackSources,
    iris_pipeline::{DrawFrame, Engine, PanoramaSelection},
};
use serde_json::Value;
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    mpsc::{self, Sender},
    Arc, Mutex,
};
use std::time::{Duration, Instant};
use tauri::ipc::Response;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Environment12, ICoreWebView2_17, COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY,
};
use windows::{
    core::{Interface, PCWSTR},
    Win32::{
        Foundation::HANDLE,
        System::Memory::{MapViewOfFile, UnmapViewOfFile, FILE_MAP_WRITE, MEMORY_MAPPED_VIEW_ADDRESS},
    },
};

// Larger frames are returned by binary IPC.
const PREVIEW_BYTES: usize = 1920 * 1920 * 4;
static PREVIEW: Mutex<Option<PreviewMapping>> = Mutex::new(None);
static PREVIEW_SOURCE: Mutex<Option<(String, String, SceneSource)>> = Mutex::new(None);
static CACHE_GENERATION: AtomicU64 = AtomicU64::new(0);
static PANORAMA: Mutex<Option<(String, Arc<AtomicBool>)>> = Mutex::new(None);

struct PreviewMapping {
    token: String,
    address: usize,
}
impl Drop for PreviewMapping {
    fn drop(&mut self) {
        // The mapped view is owned by this value and is independent of the WebView2 COM object.
        unsafe {
            let _ = UnmapViewOfFile(MEMORY_MAPPED_VIEW_ADDRESS { Value: self.address as *mut _ });
        }
    }
}

#[tauri::command]
pub fn iris_preview_buffer(window: tauri::WebviewWindow, token: String) -> bool {
    if token.len() != 36 || !token.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-') {
        return false;
    }
    let generation = CACHE_GENERATION.load(Ordering::Acquire);
    window.with_webview(move |webview| {
        let setup = || -> windows::core::Result<()> {
            // COM access stays on the WebView thread. The separate mapping is used by IPC replies.
            unsafe {
                let environment = webview.environment().cast::<ICoreWebView2Environment12>()?;
                let core = webview.controller().CoreWebView2()?.cast::<ICoreWebView2_17>()?;
                let buffer = environment.CreateSharedBuffer(PREVIEW_BYTES as u64)?;
                let mut handle = HANDLE::default();
                buffer.FileMappingHandle(&mut handle)?;
                let mapped = MapViewOfFile(handle, FILE_MAP_WRITE, 0, 0, PREVIEW_BYTES);
                if mapped.Value.is_null() { return Err(windows::core::Error::from_thread()); }
                let mapping = PreviewMapping { token, address: mapped.Value as usize };
                let metadata: Vec<_> = serde_json::json!({"kind":"terraweave-iris-preview","token":mapping.token})
                    .to_string().encode_utf16().chain(std::iter::once(0)).collect();
                let mut current = PREVIEW.lock().unwrap();
                if generation != CACHE_GENERATION.load(Ordering::Acquire) { return Ok(()); }
                core.PostSharedBufferToScript(&buffer, COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_ONLY, PCWSTR(metadata.as_ptr()))?;
                *current = Some(mapping);
                Ok(())
            }
        };
        let _ = setup();
    }).is_ok()
}

enum Request {
    Check(PackSources, Sender<Result<Value, String>>),
    Prepare(u64, PackSources, BakedScene, bool, Option<Arc<AtomicBool>>, Option<PanoramaSelection>, Sender<Result<Value, String>>),
    Stage(u64, String, String, BakedScene, Sender<Result<bool, String>>),
    Upload(String, Sender<Result<Option<bool>, String>>),
    Activate(String, Sender<Result<bool, String>>),
    Discard(String, Sender<Result<(), String>>),
    CaptureBatch(CaptureBatchSource, Sender<Result<(), String>>),
    PanoramaHits(PanoramaSelection, Sender<Result<Vec<String>, String>>),
    PanoramaPage(PanoramaPageSource, Sender<Result<(), String>>),
    EndCapture(Sender<Result<(), String>>),
    Draw(DrawFrame, Sender<Result<Vec<u8>, String>>),
    Report(Sender<Result<Value, String>>),
}
struct RenderWorker {
    queue: Sender<Request>,
    thread: std::thread::JoinHandle<()>,
}
static WORKER: Mutex<Option<RenderWorker>> = Mutex::new(None);

fn open_engine(engine: &mut Option<Engine>) -> Result<&mut Engine, String> {
    if engine.is_none() { *engine = Some(Engine::new()?); }
    Ok(engine.as_mut().unwrap())
}

fn prepared_engine(engine: &mut Option<Engine>) -> Result<&mut Engine, String> {
    engine.as_mut().ok_or_else(|| "尚未打开离线光影场景".into())
}

impl RenderWorker {
    fn start() -> Result<Self, String> {
        let (send, receive) = mpsc::channel();
        // OpenGL objects are created, used and dropped on this thread only.
        let thread = std::thread::Builder::new()
            .name("terraweave-offline-iris".into())
            .spawn(move || {
                let mut engine = None;
                for request in receive {
                    match request {
                        Request::Check(pack, reply) => {
                            let result = open_engine(&mut engine).and_then(|e| e.check(pack));
                            let _ = reply.send(result);
                        }
                        Request::Prepare(generation, pack, scene, batched, cancelled, selection, reply) => {
                            let result = if generation == CACHE_GENERATION.load(Ordering::Acquire)
                                && cancelled.as_ref().is_none_or(|flag| !flag.load(Ordering::Acquire)) {
                                open_engine(&mut engine).and_then(|e| e.prepare(pack, scene, batched, cancelled, selection))
                            } else { Err("光影准备已取消".into()) };
                            let _ = reply.send(result);
                        }
                        Request::Stage(generation, token, pack, scene, reply) => {
                            let staged = generation == CACHE_GENERATION.load(Ordering::Acquire)
                                && engine.as_mut().is_some_and(|e| e.stage_preview(token, pack, scene));
                            let _ = reply.send(Ok(staged));
                        }
                        Request::Upload(token, reply) => {
                            let _ = reply.send(engine.as_mut().map_or(Ok(None), |e| e.upload_preview(&token)));
                        }
                        Request::Activate(token, reply) => {
                            let _ = reply.send(engine.as_mut().map_or(Ok(false), |e| e.activate_preview(&token)));
                        }
                        Request::Discard(token, reply) => {
                            if let Some(e) = engine.as_mut() { e.discard_preview(&token); }
                            let _ = reply.send(Ok(()));
                        }
                        Request::CaptureBatch(source, reply) => {
                            let _ = reply.send(prepared_engine(&mut engine).and_then(|e| e.add_capture_batch(source)));
                        }
                        Request::PanoramaHits(selection, reply) => {
                            let _ = reply.send(Ok(engine.as_ref().map_or_else(Vec::new, |e| e.panorama_hits(selection))));
                        }
                        Request::PanoramaPage(page, reply) => {
                            let _ = reply.send(prepared_engine(&mut engine).and_then(|e| e.add_panorama_page(page)));
                        }
                        Request::EndCapture(reply) => {
                            if let Some(e) = engine.as_mut() { e.end_capture(); }
                            let _ = reply.send(Ok(()));
                        }
                        Request::Draw(frame, reply) => {
                            let result = prepared_engine(&mut engine).and_then(|e| e.draw(frame));
                            let _ = reply.send(result);
                        }
                        Request::Report(reply) => {
                            let _ = reply.send(Ok(engine.as_ref().map_or(Value::Null, Engine::report)));
                        }
                    }
                }
                if let Some(mut engine) = engine { engine.release(); }
            })
            .map_err(|error| error.to_string())?;
        Ok(Self { queue:send, thread })
    }
}
async fn call<T: Send + 'static>(
    request: impl FnOnce(Sender<Result<T, String>>) -> Request,
) -> Result<T, String> {
    let (reply, wait) = mpsc::channel();
    {
        let mut worker = WORKER.lock().unwrap();
        if worker.is_none() { *worker = Some(RenderWorker::start()?); }
        worker.as_ref().unwrap().queue.send(request(reply))
            .map_err(|_| "离线渲染线程已关闭".to_string())?;
    }
    tauri::async_runtime::spawn_blocking(move || {
        wait.recv_timeout(Duration::from_secs(90))
            .map_err(|_| "离线渲染未完成".to_string())?
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn iris_check_pack(pack: PackSources) -> Result<Value, String> {
    call(|reply| Request::Check(pack, reply)).await
}
#[tauri::command]
pub async fn iris_prepare(pack: PackSources, scene: SceneSource, batched: Option<bool>, panorama_token: Option<String>, panorama: Option<PanoramaSelection>) -> Result<Value, String> {
    let generation = CACHE_GENERATION.load(Ordering::Acquire);
    let cancelled = if let Some(token) = panorama_token {
        let current = PANORAMA.lock().unwrap();
        Some(current.as_ref().filter(|(id, _)| id == &token).map(|(_, flag)| flag.clone()).ok_or("全景光影预览已取消")?)
    } else { None };
    let scene = bake(scene, None).await?;
    call(|reply| Request::Prepare(generation, pack, scene, batched.unwrap_or(false), cancelled, panorama, reply)).await
}

#[tauri::command]
pub async fn iris_panorama_hits(selection: PanoramaSelection) -> Result<Vec<String>, String> {
    if WORKER.lock().unwrap().is_none() { return Ok(Vec::new()); }
    call(|reply| Request::PanoramaHits(selection,reply)).await
}

#[tauri::command]
pub fn iris_begin_panorama(token: String) {
    let previous = PANORAMA.lock().unwrap().replace((token, Arc::new(AtomicBool::new(false))));
    if let Some((_, flag)) = previous { flag.store(true, Ordering::Release); }
}

#[tauri::command]
pub fn iris_cancel_panorama(token: String) {
    let mut current = PANORAMA.lock().unwrap();
    if current.as_ref().is_some_and(|(id, _)| id == &token) {
        if let Some((_, flag)) = current.take() { flag.store(true, Ordering::Release); }
    }
}

async fn bake(scene: SceneSource, preview_eye: Option<[f32; 3]>) -> Result<BakedScene, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let started = Instant::now();
        let scene = Scene::bake(scene, preview_eye)?;
        if std::env::var_os("TERRAWEAVE_IRIS_PROFILE").is_some() {
            eprintln!("iris-bake {}", serde_json::json!({"cpu_ms":started.elapsed().as_secs_f64()*1000.,"vertices":scene.vertices}));
        }
        Ok(scene)
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn iris_begin_preview(token: String, pack_hash: String, scene: SceneSource) {
    *PREVIEW_SOURCE.lock().unwrap() = Some((token, pack_hash, scene));
}

#[tauri::command]
pub fn iris_preview_part(token: String, models: Option<Vec<Model>>, batches: Option<Vec<Batch>>, light: Option<Vec<LightChunkSource>>) -> bool {
    let mut source = PREVIEW_SOURCE.lock().unwrap();
    let Some((_, _, scene)) = source.as_mut().filter(|(id, _, _)| id == &token) else { return false };
    let (models, batches, light) = (models.unwrap_or_default(), batches.unwrap_or_default(), light.unwrap_or_default());
    if scene.models.len() + models.len() > 20_000 || scene.light.len() + light.len() > 2000 {
        return false;
    }
    scene.models.extend(models);
    for batch in batches {
        if let Some(last) = scene.batches.last_mut().filter(|last| last.model == batch.model && last.entity == batch.entity) {
            last.positions.extend(batch.positions);
        } else {
            scene.batches.push(batch);
        }
    }
    scene.light.extend(light);
    scene.batches.len() <= 100_000
}

#[tauri::command]
pub async fn iris_stage_preview(token: String, eye: [f32; 3]) -> Result<bool, String> {
    let generation = CACHE_GENERATION.load(Ordering::Acquire);
    let Some((_, pack_hash, scene)) = ({
        let mut source = PREVIEW_SOURCE.lock().unwrap();
        if source.as_ref().is_some_and(|(id, _, _)| id == &token) { source.take() } else { None }
    }) else { return Ok(false) };
    let scene = bake(scene, Some(eye)).await?;
    call(|reply| Request::Stage(generation, token, pack_hash, scene, reply)).await
}

#[tauri::command]
pub async fn iris_upload_preview(token: String) -> Result<Option<bool>, String> {
    call(|reply| Request::Upload(token, reply)).await
}

#[tauri::command]
pub async fn iris_activate_preview(token: String) -> Result<bool, String> {
    call(|reply| Request::Activate(token, reply)).await
}

#[tauri::command]
pub async fn iris_discard_preview(token: String) -> Result<(), String> {
    {
        let mut source = PREVIEW_SOURCE.lock().unwrap();
        if source.as_ref().is_some_and(|(id, _, _)| id == &token) { *source = None; }
    }
    call(|reply| Request::Discard(token, reply)).await
}

#[tauri::command]
pub async fn iris_capture_batch(source: CaptureBatchSource) -> Result<(), String> {
    call(|reply| Request::CaptureBatch(source, reply)).await
}

#[tauri::command]
pub async fn iris_panorama_page(page: PanoramaPageSource) -> Result<(), String> {
    call(|reply| Request::PanoramaPage(page, reply)).await
}

#[tauri::command]
pub async fn iris_end_capture() -> Result<(), String> {
    call(Request::EndCapture).await
}
#[tauri::command]
pub async fn iris_draw(frame: DrawFrame, preview_token: Option<String>) -> Result<Response, String> {
    let preview = frame.samples == 1;
    let rgba = call(|reply| Request::Draw(frame, reply)).await?;
    if let Some(token) = preview_token.filter(|_| preview && rgba.len() <= PREVIEW_BYTES) {
        if let Some(buffer) = PREVIEW.lock().unwrap().as_ref().filter(|buffer| buffer.token == token) {
            // The frontend consumes the read-only bytes before requesting the next preview frame.
            unsafe { std::ptr::copy_nonoverlapping(rgba.as_ptr(), buffer.address as *mut u8, rgba.len()); }
            return Ok(Response::new(Vec::<u8>::new()));
        }
    }
    Ok(Response::new(rgba))
}
#[tauri::command]
pub async fn iris_report() -> Result<Value, String> {
    if WORKER.lock().unwrap().is_none() { return Ok(Value::Null); }
    call(Request::Report).await
}

#[tauri::command]
pub async fn iris_release_gpu() -> Result<(), String> {
    CACHE_GENERATION.fetch_add(1, Ordering::AcqRel);
    if let Some((_, flag)) = PANORAMA.lock().unwrap().take() { flag.store(true, Ordering::Release); }
    PREVIEW_SOURCE.lock().unwrap().take();
    PREVIEW.lock().unwrap().take();
    tauri::async_runtime::spawn_blocking(|| {
        let mut worker=WORKER.lock().unwrap();
        if let Some(RenderWorker { queue, thread }) = worker.take() {
            drop(queue);
            thread.join().map_err(|_| "离线渲染线程未正常退出".to_string())?;
        }
        Ok(())
    }).await.map_err(|error| error.to_string())?
}
