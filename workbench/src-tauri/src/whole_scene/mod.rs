//! Whole-world path for the workbench panorama. Owns no windows or camera.
//! The same scene is used for interactive frames, hit tests and gallery captures.
mod cache;
mod raster;
mod volume;
mod world;
use crate::{ui_worker, workbench};
use raster::{Camera, Scene};
use serde_json::{json, Value};
use std::{
    path::Path,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc, Mutex,
    },
};
use world::Source;
type R<T> = Result<T, String>;
struct Pending {
    epoch: u64,
    token: String,
    cancel: AtomicBool,
    loaded: AtomicUsize,
    scene: Mutex<Option<Arc<Scene>>>,
    volume: Mutex<Option<volume::Packed>>,
    frame: Mutex<Option<Arc<AtomicBool>>>,
}
static ACTIVE: Mutex<Option<Arc<Pending>>> = Mutex::new(None);
static BUILD: Mutex<()> = Mutex::new(());
fn current(epoch: u64, token: &str) -> R<Arc<Pending>> {
    workbench::page_root(epoch)?;
    ACTIVE
        .lock()
        .map_err(|e| e.to_string())?
        .as_ref()
        .filter(|a| a.epoch == epoch && a.token == token)
        .cloned()
        .ok_or_else(|| "已离开当前全景".into())
}
fn abort(task: &Pending) {
    task.cancel.store(true, Ordering::Release);
    if let Ok(f) = task.frame.lock() {
        if let Some(c) = f.as_ref() {
            c.store(true, Ordering::Release)
        }
    }
}
pub fn clear() {
    if let Ok(mut active) = ACTIVE.lock() {
        if let Some(task) = active.take() {
            abort(&task)
        }
    }
}
fn describe(root: &Path) -> R<Source> {
    let d = ui_worker::request("full_scene_source", json!({}), root)?;
    serde_json::from_value(d).map_err(|e| e.to_string())
}
fn prepare(root: &Path, task: Arc<Pending>, revision: String) -> R<Value> {
    let _build = BUILD.lock().map_err(|e| e.to_string())?;
    let check = || {
        if task.cancel.load(Ordering::Acquire) {
            Err("全景已取消".to_owned())
        } else {
            Ok(())
        }
    };
    check()?;
    let s = describe(root)?;
    if s.revision != revision || s.revision.len() != 64 {
        return Err("存档已变化，请刷新实景".into());
    }
    let cached = cache::load(root, &s).ok();
    let reused = cached.is_some();
    let w = if let Some(w) = cached {
        w
    } else {
        world::pack(&s, |count| {
            task.loaded.store(count, Ordering::Relaxed);
            check()
        })?
    };
    task.loaded.store(w.meta.chunks, Ordering::Relaxed);
    check()?;
    let defs = ui_worker::request(
        "full_scene_materials",
        json!({"revision":revision,"palette":w.meta.states}),
        root,
    )?;
    check()?;
    let scene = Arc::new(Scene::create(w, &defs, root, &s.minecraft)?);
    if describe(root)?.revision != revision {
        return Err("存档在加载期间已变化，请刷新".into());
    }
    check()?;
    if !reused {
        if let Err(e) = cache::store(root, &s, &scene.world) {
            eprintln!("全景缓存写入失败：{e}")
        }
    }
    check()?;
    let meta = &scene.world.meta;
    let info = json!({"token":task.token,"world_uuid":s.world_uuid,"revision":revision,
   "palette":meta.states,"origin":meta.origin,"chunks":meta.chunks,"missing_chunks":meta.missing,
   "tiles":meta.tiles,"non_air":meta.non_air,"bytes":scene.world.memory(),"reused":reused,
   "dimensions":[meta.width,meta.height,meta.depth],"face_count":scene.gpu_face_count(),
   "materials":defs["materials"].as_array().map(Vec::len),
   "geometry":defs,"rgba16":scene.texture_snapshot()});
    *task.scene.lock().map_err(|e| e.to_string())? = Some(scene);
    Ok(info)
}
#[tauri::command]
pub async fn whole_prepare(project_epoch: u64, token: String, revision: String) -> R<Value> {
    let root = workbench::page_root(project_epoch)?;
    let task = Arc::new(Pending {
        epoch: project_epoch,
        token,
        cancel: AtomicBool::new(false),
        loaded: AtomicUsize::new(0),
        scene: Mutex::new(None),
        volume: Mutex::new(None),
        frame: Mutex::new(None),
    });
    if let Some(old) = ACTIVE
        .lock()
        .map_err(|e| e.to_string())?
        .replace(task.clone())
    {
        abort(&old)
    }
    let status = tauri::async_runtime::spawn_blocking(move || prepare(&root, task, revision))
        .await
        .map_err(|e| e.to_string())??;
    workbench::page_root(project_epoch)?;
    Ok(status)
}
#[tauri::command]
pub fn whole_progress(project_epoch: u64, token: String) -> R<usize> {
    Ok(current(project_epoch, &token)?
        .loaded
        .load(Ordering::Relaxed))
}
#[tauri::command]
pub fn whole_cancel(project_epoch: u64, token: String, release: bool) -> R<()> {
    workbench::page_root(project_epoch)?;
    let mut active = ACTIVE.lock().map_err(|e| e.to_string())?;
    if let Some(task) = active
        .as_ref()
        .filter(|a| a.epoch == project_epoch && a.token == token)
    {
        if release {
            abort(task);
            active.take();
        } else if let Some(c) = task.frame.lock().map_err(|e| e.to_string())?.as_ref() {
            c.store(true, Ordering::Release)
        }
    }
    Ok(())
}
#[tauri::command]
pub async fn whole_geometry(
    project_epoch: u64,
    token: String,
    tiles: Option<Vec<[usize; 2]>>,
    page: Option<[usize; 3]>,
) -> R<tauri::ipc::Response> {
    let task = current(project_epoch, &token)?;
    let scene = task
        .scene
        .lock()
        .map_err(|e| e.to_string())?
        .clone()
        .ok_or("全景尚未就绪")?;
    let bytes = tauri::async_runtime::spawn_blocking(move || match (tiles, page) {
        (Some(tiles), None) => scene.faces(&tiles, &task.cancel),
        (None, Some([part, offset, count])) => {
            let mut packed = task.volume.lock().map_err(|e| e.to_string())?;
            if part == 4 {
                *packed = None;
                return Ok(Vec::new());
            }
            if part == 0 && packed.is_none() {
                *packed = Some(volume::encode(&scene.world, &task.cancel)?);
            }
            packed
                .as_ref()
                .ok_or("全图索引尚未生成".to_owned())?
                .page(part, offset, count)
        }
        _ => Err("无效的几何请求".to_owned()),
    })
    .await
    .map_err(|e| e.to_string())??;
    current(project_epoch, &token)?;
    Ok(tauri::ipc::Response::new(bytes))
}
#[tauri::command]
pub async fn whole_frame(
    project_epoch: u64,
    token: String,
    camera: Camera,
    width: usize,
    height: usize,
    samples: usize,
    capture: bool,
) -> R<tauri::ipc::Response> {
    if !(1..=3840).contains(&width)
        || !(1..=3840).contains(&height)
        || width * height > 5_000_000
        || !(1..=3).contains(&samples)
    {
        return Err("无效全景帧尺寸".into());
    }
    let task = current(project_epoch, &token)?;
    let scene = task
        .scene
        .lock()
        .map_err(|e| e.to_string())?
        .clone()
        .ok_or("全景尚未就绪")?;
    let stop = Arc::new(AtomicBool::new(false));
    if !capture {
        if let Some(old) = task
            .frame
            .lock()
            .map_err(|e| e.to_string())?
            .replace(stop.clone())
        {
            old.store(true, Ordering::Release)
        }
    }
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let signal = if capture { &task.cancel } else { &stop };
        scene.draw(&camera, width, height, samples, !capture, signal)
    })
    .await
    .map_err(|e| e.to_string())??;
    current(project_epoch, &token)?;
    Ok(tauri::ipc::Response::new(bytes))
}
