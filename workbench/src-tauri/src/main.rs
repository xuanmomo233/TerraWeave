#![cfg_attr(windows, windows_subsystem = "windows")]
mod workbench;
mod whole_scene;
mod ui_worker;
mod render_capacity;
mod clipboard;
#[cfg(windows)] mod windows_dependencies;
#[cfg(windows)] mod iris_context;
#[cfg(windows)] mod iris_pack;
#[cfg(windows)] mod iris_mesh;
#[cfg(windows)] mod iris_lighting;
#[cfg(windows)] mod iris_pipeline;
#[cfg(windows)] mod iris_native;
#[cfg(not(windows))] mod iris_native {
 use serde_json::Value;
 const MESSAGE:&str="此平台尚未提供原版光影的 OpenGL 后端";
 #[tauri::command] pub async fn iris_check_pack(pack:Value)->Result<Value,String>{drop(pack);Err(MESSAGE.into())}
 #[tauri::command] pub async fn iris_prepare(pack:Value,scene:Value,batched:Option<bool>,panorama_token:Option<String>,panorama:Option<Value>)->Result<Value,String>{let _=(pack,scene,batched,panorama_token,panorama);Err(MESSAGE.into())}
 #[tauri::command] pub async fn iris_panorama_hits(selection:Value)->Result<Vec<String>,String>{drop(selection);Err(MESSAGE.into())}
 #[tauri::command] pub fn iris_begin_panorama(token:String){drop(token);}
 #[tauri::command] pub fn iris_cancel_panorama(token:String){drop(token);}
 #[tauri::command] pub async fn iris_capture_batch(source:Value)->Result<(),String>{drop(source);Err(MESSAGE.into())}
 #[tauri::command] pub async fn iris_panorama_page(page:Value)->Result<(),String>{drop(page);Err(MESSAGE.into())}
 #[tauri::command] pub async fn iris_end_capture()->Result<(),String>{Err(MESSAGE.into())}
 #[tauri::command] pub async fn iris_draw(frame:Value)->Result<Value,String>{drop(frame);Err(MESSAGE.into())}
 #[tauri::command] pub fn iris_begin_preview(token:String,pack_hash:String,scene:Value){let _=(token,pack_hash,scene);}
 #[tauri::command] pub fn iris_preview_part(token:String,models:Option<Value>,batches:Option<Value>,light:Option<Value>)->bool{let _=(token,models,batches,light);false}
 #[tauri::command] pub async fn iris_stage_preview(token:String,eye:[f32;3])->Result<bool,String>{let _=(token,eye);Err(MESSAGE.into())}
 #[tauri::command] pub async fn iris_upload_preview(token:String)->Result<Option<bool>,String>{drop(token);Err(MESSAGE.into())}
 #[tauri::command] pub async fn iris_activate_preview(token:String)->Result<bool,String>{drop(token);Err(MESSAGE.into())}
 #[tauri::command] pub async fn iris_discard_preview(token:String)->Result<(),String>{drop(token);Err(MESSAGE.into())}
 #[tauri::command] pub fn iris_preview_buffer(token:String)->bool{drop(token);false}
 #[tauri::command] pub async fn iris_report()->Result<Value,String>{Err(MESSAGE.into())}
 #[tauri::command] pub async fn iris_release_gpu()->Result<(),String>{Ok(())}
}
use base64::{engine::general_purpose::STANDARD,Engine};
use std::{fs,io::ErrorKind,path::Path};
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

fn bounded(root:&Path,name:&str,max:u64)->Result<Vec<u8>,String>{
 if name.is_empty()||name.contains("..")||name.contains('\\')||name.starts_with('/')||name.contains(':'){return Err("Invalid asset path".into())}
 let root=root.canonicalize().map_err(|e|e.to_string())?;let file=root.join(name).canonicalize().map_err(|e|e.to_string())?;
 if !file.starts_with(&root)||!file.is_file()||fs::metadata(&file).map_err(|e|e.to_string())?.len()>max{return Err("Invalid local asset".into())}
 fs::read(file).map_err(|e|e.to_string())
}
#[tauri::command]
fn read_asset(name:String,minecraft:Option<String>,include_animation:Option<bool>,project_epoch:u64)->Result<String,String>{
 let root=workbench::page_root(project_epoch)?;
 read_project_asset(&workbench::project().join("assets"),&root,&name,minecraft.as_deref(),include_animation)
}
fn render_roots(assets:&Path,project:&Path)->Result<Vec<String>,String>{
 for dir in [project,assets] {
  match fs::read(dir.join("render-settings.json")){
   Ok(bytes)=>{
    let value:serde_json::Value=serde_json::from_slice(&bytes).map_err(|e|e.to_string())?;
    if value.is_null(){continue}
    if let Some(roots)=value["roots"].as_array(){
     return Ok(roots.iter().filter_map(|r|r.as_str().map(str::to_owned)).collect())
    }
    break;
   }
   Err(e) if e.kind()==ErrorKind::NotFound=>continue,
   Err(e)=>return Err(e.to_string()),
  }
 }
 Ok(vec!["liuyun-textures".into()])
}
fn read_project_asset(assets:&Path,project:&Path,name:&str,minecraft:Option<&str>,include_animation:Option<bool>)->Result<String,String>{
 let allowed=name.split_once('/').is_some_and(|(namespace,rest)|{
  !namespace.is_empty()&&namespace.bytes().all(|b|b.is_ascii_lowercase()||b.is_ascii_digit()||b"_.-".contains(&b))&&
  (((rest.starts_with("models/")||rest.starts_with("blockstates/")||rest.starts_with("soft_fluids/")||rest.starts_with("geo/")||rest.starts_with("animations/"))&&rest.ends_with(".json"))||(rest.starts_with("textures/")&&(rest.ends_with(".png")||rest.ends_with(".png.mcmeta"))))
 });
 if !allowed{return Err("Unsupported asset type".into())}
 let max_bytes=if name.ends_with(".png"){16*1024*1024}else{2_000_000};
 let overlay=render_roots(assets,project)?.iter().rev().find_map(|r|{
   let parts=r.split('/').collect::<Vec<_>>();
   let allowed=match parts.as_slice(){
    ["liuyun-textures"]=>name.starts_with("minecraft/textures/block/"),
    ["render-pack-cache",digest]=>digest.len()==64&&digest.bytes().all(|b|b.is_ascii_digit()||(b'a'..=b'f').contains(&b)),
    ["resourcepacks",folder,"assets"]=>!matches!(*folder,""|"."|"..")&&!folder.chars().any(|c|c.is_control()||"\\:<>|?*".contains(c)),
    _=>false,
   };
   if !allowed{return None}
   let root=assets.join(r).canonicalize().ok()?;
   let base=assets.canonicalize().ok()?;
   if root==base||!root.starts_with(base){return None}
   if let Some(png)=name.strip_suffix(".mcmeta"){
    let file=root.join(png).canonicalize().ok()?;
    if !file.starts_with(&root)||!file.is_file(){return None}
    let mut metadata=bounded(&root,name,64_000).ok()
      .and_then(|bytes|serde_json::from_slice::<serde_json::Value>(&bytes).ok())
      .filter(|value|value.is_object()).unwrap_or_else(||serde_json::json!({}));
    let mut prefix=[0;24];
    if fs::File::open(file).and_then(|mut stream|std::io::Read::read_exact(&mut stream,&mut prefix)).is_ok()
        && &prefix[..8]==b"\x89PNG\r\n\x1a\n" && &prefix[12..16]==b"IHDR" {
     let width=u32::from_be_bytes(prefix[16..20].try_into().unwrap());
     let height=u32::from_be_bytes(prefix[20..24].try_into().unwrap());
     metadata["texture_size"]=serde_json::json!([width,height]);
    }
    return Some((metadata.to_string().into_bytes(),root))
   }
   bounded(&root,name,max_bytes).ok().map(|bytes|(bytes,root))
 });
 let version=minecraft.unwrap_or("1.20.1");
 if version.len()>12||!matches!(version.split('.').count(),2|3)
  ||!version.split('.').all(|n|!n.is_empty()&&n.bytes().all(|b|b.is_ascii_digit())){
  return Err("Invalid Minecraft version".into());
 }
 let vanilla=if version=="1.20.1"{assets.to_path_buf()}else{assets.join("vanilla").join(version)};
 let (bytes,texture_root)=match overlay{Some(entry)=>entry,None=>(bounded(&vanilla,name,max_bytes)
  .or_else(|error|if name=="minecraft/textures/entity/banner_base.png" {
      bounded(&vanilla,"minecraft/textures/entity/banner/banner_base.png",2_000_000)
  }else{Err(error)})?,vanilla)};
 if !name.ends_with(".png"){return String::from_utf8(bytes).map_err(|e|e.to_string());}
 if bytes.len()<24||&bytes[..8]!=b"\x89PNG\r\n\x1a\n"||&bytes[12..16]!=b"IHDR" {return Err("Invalid PNG texture".into());}
 let width=u32::from_be_bytes(bytes[16..20].try_into().unwrap());
 let height=u32::from_be_bytes(bytes[20..24].try_into().unwrap());
 if width==0||height==0||width>8192||height>8192||u64::from(width)*u64::from(height)>16_777_216 {
  return Err("PNG texture exceeds the preview size limit".into());
 }
 let url=format!("data:image/png;base64,{}",STANDARD.encode(bytes));
 if include_animation!=Some(true){return Ok(url);}
 // Read the sidecar from the same pack as the selected PNG.
 let animation=bounded(&texture_root,&format!("{name}.mcmeta"),64_000).ok()
  .and_then(|bytes|serde_json::from_slice::<serde_json::Value>(&bytes).ok())
  .and_then(|mut meta|meta.get_mut("animation").map(std::mem::take));
 Ok(serde_json::json!({"url":url,"animation":animation}).to_string())
}
#[tauri::command]
fn open_pack_folder(kind:&str)->Result<(),String>{
 let folder=match kind{
  "resourcepacks"=>"resourcepacks",
  "mods"=>"mods",
  "shaderpacks"=>"shaderpacks",
  _=>return Err("未知的渲染资源目录".into()),
 };
 let directory=workbench::project().join("assets").join(folder);
 fs::create_dir_all(&directory).map_err(|e|format!("无法准备目录：{e}"))?;
 open_local_directory(&directory)
}
fn open_local_directory(directory:&Path)->Result<(),String>{
 if !directory.is_dir(){return Err("目录不存在或不可访问".into())}
 #[cfg(target_os="windows")]
 let program="explorer.exe";
 #[cfg(target_os="macos")]
 let program="open";
 #[cfg(not(any(target_os="windows",target_os="macos")))]
 let program="xdg-open";
 std::process::Command::new(program).arg(directory).spawn()
  .map(|_|()).map_err(|e|format!("无法打开目录：{e}"))
}
#[tauri::command]
fn open_reference_link(url:String)->Result<(),String>{
 if url.len()>4096{return Err("链接过长".into())}
 let url=tauri::Url::parse(&url).map_err(|_|"无效的网页链接".to_string())?;
 if !matches!(url.scheme(),"http"|"https")||url.host_str().is_none()||!url.username().is_empty()||url.password().is_some(){
  return Err("请选择有效的 HTTP 或 HTTPS 链接".into())
 }
 #[cfg(target_os="windows")]
 let program="explorer.exe";
 #[cfg(target_os="macos")]
 let program="open";
 #[cfg(not(any(target_os="windows",target_os="macos")))]
 let program="xdg-open";
 std::process::Command::new(program).arg(url.as_str()).spawn()
  .map(|_|()).map_err(|e|format!("无法打开网页：{e}"))
}
#[tauri::command]
async fn open_project_folder(id:String,kind:String,capture_id:Option<String>,project_epoch:u64)->Result<(),String>{
 let details=workbench::workbench_call("project_locations".into(),serde_json::json!({"id":id}),project_epoch,None).await?;
 let root=Path::new(details["project_directory"].as_str().ok_or("工程目录不可读取")?);
 let directory=match kind.as_str(){
  "project"=>root.to_path_buf(),
  "save" if details["error"].is_null()=>Path::new(details["directory"].as_str().ok_or("当前工程尚未关联存档")?).to_path_buf(),
  "save"=>return Err("存档目录不可读取，请重新关联存档".into()),
  "exports"|"captures"=>{
   let directory=root.join(&kind);
   if let Some(id)=capture_id{
    if kind!="captures"||id.is_empty()||id.len()>=100||!id.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'-'){
     return Err("预览图片组标识无效".into());
    }
    let group=directory.join(id);
    if !group.join("capture.json").is_file(){return Err("这组预览图片已不存在".into());}
    group
   }else{
    fs::create_dir_all(&directory).map_err(|e|format!("无法准备工程目录：{e}"))?;
    directory
   }
  },
  _=>return Err("未知的工程目录类型".into()),
 };
 open_local_directory(&directory)
}
#[tauri::command]
fn center_view_cursor(window:tauri::Window,x:i32,y:i32)->Result<(),String>{
 if !window.is_focused().map_err(|e|e.to_string())? {return Ok(())}
 let size=window.inner_size().map_err(|e|e.to_string())?;
 if x>=0 && y>=0 && (x as u32)<size.width && (y as u32)<size.height {
  window.set_cursor_position(tauri::PhysicalPosition::new(x,y)).map_err(|e|e.to_string())?;
 }
 Ok(())
}
#[tauri::command]
async fn pick_design_export(window:tauri::Window,template:Option<bool>,formats:Option<Vec<String>>)->Result<Option<String>,String>{
 let dialog=window.dialog().file().set_parent(&window);
 let dialog=if template.unwrap_or(false) {
  let defaults=[".schem",".schematic",".litematic"].map(str::to_owned);
  let extensions=formats.as_deref().unwrap_or(&defaults).iter().filter_map(|format|format.strip_prefix('.'))
   .filter(|format|!format.is_empty()&&format.len()<=24&&format.bytes().all(|b|b.is_ascii_lowercase()||b.is_ascii_digit()))
   .collect::<Vec<_>>();
  if extensions.is_empty(){return Err("当前工程没有启用可用的模板格式".into());}
  dialog.set_title("导入建筑模板").add_filter("已启用的模板格式",&extensions)
 }else{dialog.set_title("选择原建筑导出文件").add_filter("工坊建筑文件", &["json"])};
 let picked=tauri::async_runtime::spawn_blocking(move||dialog.blocking_pick_file()).await.map_err(|e|e.to_string())?;
 picked.map(|entry|entry.into_path().map_err(|e|e.to_string()).and_then(|path|
  path.into_os_string().into_string().map_err(|_|"该文件路径无法转换为文本".into()))).transpose()
}
#[tauri::command]
async fn pick_bbmodel(window:tauri::Window)->Result<Option<String>,String>{
 let dialog=window.dialog().file().set_title("导入 Blockbench 模型").add_filter("Blockbench", &["bbmodel"]).set_parent(&window);
 let picked=tauri::async_runtime::spawn_blocking(move||dialog.blocking_pick_file()).await.map_err(|e|e.to_string())?;
 picked.map(|entry|entry.into_path().map_err(|e|e.to_string()).and_then(|path|
  path.into_os_string().into_string().map_err(|_|"该文件路径无法转换为文本".into()))).transpose()
}
#[tauri::command]
async fn pick_world_directory(window: tauri::Window, initial_path: String, title: Option<String>) -> Result<Option<String>, String> {
 let title=title.unwrap_or_else(||"选择 Minecraft 世界存档目录".into());
 let dialog = window.dialog().file().set_title(title).set_parent(&window);
 let path = Path::new(initial_path.trim());
 let dialog = if path.is_absolute() && path.is_dir() { dialog.set_directory(path) } else { dialog };
 let picked = tauri::async_runtime::spawn_blocking(move || dialog.blocking_pick_folder())
  .await.map_err(|error|error.to_string())?;
 picked.map(|entry|entry.into_path().map_err(|error|error.to_string()).and_then(|path|
  path.into_os_string().into_string().map_err(|_|"该目录路径无法转换为文本".to_string()))).transpose()
}
fn main(){
 if std::env::args_os().any(|arg|arg=="--installation-path"){
  println!("{}",workbench::project().display());
  return;
 }
 if workbench::claim_instance().is_err(){workbench::show_existing();return;}
 #[cfg(windows)]
 if let Err(message)=windows_dependencies::ensure_webview(&workbench::project()){
  windows_dependencies::show_error(&message);
  return;
 }
 workbench::recover_requests().expect("Recover pending desktop requests");
 let mut context=tauri::generate_context!();
 if std::env::var("MAP_WORKBENCH_TEST_HIDDEN").as_deref()==Ok("1"){for window in &mut context.config_mut().app.windows{window.visible=false;}}
 tauri::Builder::default().register_asynchronous_uri_scheme_protocol("twpanel", |_ctx,request,responder|{
  let route=request.uri().path().to_owned();
  std::thread::spawn(move||{
   let load=||->Result<String,String>{
    let parts:Vec<_>=route.trim_start_matches('/').split('/').collect();
    if parts.len()!=4||parts[1..].iter().any(|s|s.len()>80||!s.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'_')){
     return Err("无效的面板地址".into());
    }
    let state=workbench::page_root(parts[0].parse().map_err(|_|"无效的工程标识")?)?;
    let args=serde_json::json!({"plugin":parts[1],"panel":parts[2],"revision":parts[3],"event":{"action":"view"}});
    let result=ui_worker::request("workbench_panel_event",args,&state)?;
    result.as_str().map(str::to_owned).ok_or_else(||"无效的面板内容".into())
   };
   let (status,mime,body)=match load(){Ok(html)=>(200,"text/html; charset=utf-8",html),Err(error)=>(404,"text/plain; charset=utf-8",error)};
   responder.respond(tauri::http::Response::builder().status(status).header("Content-Type",mime)
    .header("Cache-Control","no-store").header("Content-Security-Policy","default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; form-action 'none'; base-uri 'none'")
    .body(body.into_bytes()).unwrap());
  });
 }).register_asynchronous_uri_scheme_protocol("twrender", |_ctx,request,responder|{
  let route=request.uri().path().to_owned();
  std::thread::spawn(move||{
   let load=||->Result<String,String>{
    let parts:Vec<_>=route.trim_start_matches('/').split('/').collect();
    if parts.len()!=3||!parts[1].starts_with("mod_")||parts[1].len()>40||!parts[1].bytes().all(|b|b.is_ascii_lowercase()||b.is_ascii_digit()||b==b'_')||parts[2].len()!=64||!parts[2].bytes().all(|b|b.is_ascii_hexdigit()){
     return Err("无效的渲染插件地址".into());
    }
    let state=workbench::page_root(parts[0].parse().map_err(|_|"无效的工程标识")?)?;
    let source=ui_worker::request("workbench_renderer_source",serde_json::json!({"plugin":parts[1],"revision":parts[2]}),&state)?;
    source.as_str().map(str::to_owned).ok_or_else(||"无效的渲染插件入口".into())
   };
   let (status,mime,body)=match load(){Ok(source)=>(200,"text/javascript; charset=utf-8",source),Err(error)=>(404,"text/plain; charset=utf-8",error)};
   responder.respond(tauri::http::Response::builder().status(status).header("Content-Type",mime)
    .header("Access-Control-Allow-Origin","*").header("Cache-Control","no-store").header("X-Content-Type-Options","nosniff").body(body.into_bytes()).unwrap());
  });
 }).plugin(tauri_plugin_dialog::init()).setup(|app|{
  if let Some(window)=app.get_webview_window("main"){workbench::monitor_window(window);}
  Ok(())
 }).invoke_handler(tauri::generate_handler![whole_scene::whole_prepare,whole_scene::whole_geometry,whole_scene::whole_frame,whole_scene::whole_cancel,whole_scene::whole_progress,render_capacity::render_capacity,pick_world_directory,pick_design_export,pick_bbmodel,center_view_cursor,iris_native::iris_check_pack,iris_native::iris_prepare,iris_native::iris_begin_preview,iris_native::iris_preview_part,iris_native::iris_stage_preview,iris_native::iris_upload_preview,iris_native::iris_activate_preview,iris_native::iris_discard_preview,iris_native::iris_begin_panorama,iris_native::iris_cancel_panorama,iris_native::iris_panorama_hits,iris_native::iris_capture_batch,iris_native::iris_panorama_page,iris_native::iris_end_capture,iris_native::iris_draw,iris_native::iris_preview_buffer,iris_native::iris_report,iris_native::iris_release_gpu,read_asset,open_pack_folder,open_project_folder,open_reference_link,clipboard::workbench_clipboard,workbench::switch_project,workbench::workbench_heartbeat,workbench::workbench_poll,workbench::workbench_complete,workbench::workbench_call,workbench::workbench_show,workbench::workbench_read_image,workbench::workbench_window_action]).run(context).expect("TerraWeave startup failed");
}
#[cfg(test)]mod tests{
 use super::*;
 #[test]fn assets_remain_local(){let root=Path::new(".");assert!(bounded(root,"../secret",10).is_err());assert!(read_project_asset(root,root,"minecraft/../../secret.png",None,None).is_err());assert!(read_project_asset(root,root,"minecraft/textures/block/stone.png",Some(".."),None).is_err());}
}
