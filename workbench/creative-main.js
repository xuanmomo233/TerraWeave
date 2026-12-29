import {installViewportLook} from './viewport-look.js';
import {invoke} from '@tauri-apps/api/core';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {buildState,awaitTextures,invisibleMarkerMaterial,opaqueModel,chooseVariantGroups} from './model-terrain.js';
import {ChunkRenderer} from './chunk-renderer.js';
import {makeIndex,patchLocalIndex} from './chunk-index.js';
import {snapshotDelta,applySnapshotDelta,affectedChunkColumns} from './snapshot-delta.js';
import {mountWorkspaceUI} from './workspace-ui.js';
import {documentKey} from './editor-state.js';
import {mountMapWorkspace} from './map-workspace.js';
import {TexturedWorld} from './textured-world.js';
import {chooseRenderCapacity} from './render-capacity.js';
import {PlanningOverlay} from './planning-overlay.js';
import {inVoxelBounds,voxelBounds,voxelEditPosition} from './voxel-edit.js';
import {createVoxelStroke} from './voxel-stroke.js';
import {captureCamera,captureFrustum,farthestSceneDepth,paintCaptureBatch,readCapture,renderCapture} from './capture-renderer.js';
import {composePanorama,composeShadedPanorama,PanoramaViewport} from './panorama-viewport.js';
import {WholePanorama,useWholeScene} from './whole-panorama.js';
import {createViewportAntialias} from './viewport-antialias.js';
import {sortTransparentScene} from './transparent-sort.js';
import {PlanningSketch,planningPoint,pointLabel} from './planning-sketch.js';
import './scene.css';
import './editor-layout.css';
import './appearance.css';
import {loadModRenderers} from './mod-render-loader.js';
import './panel-layout.css';
import './studio-shell.css';
import './editor-finishes.css';
import './editor-controls.css';
import {readWheelSensitivity,saveWheelSensitivity,wheelZoomFactor,wheelTravel} from './viewport-wheel.js';
import {beginWorkbenchView,callWorkbench,finishWorkbenchWrites,invokeProject,readWorkbenchSnapshot,workbenchViewEpoch} from './workbench-api.js';
import {mountRenderSettings} from './render-settings-ui.js';
import {OfflineIrisView,irisCaptureTileLimit,nativeTerrainLimit} from './offline-iris-view.js';
import {applySceneLighting,changePreviewLighting,clockLabel,effectiveDayTime,previewLightingMode,readPreviewLighting,savePreviewLighting,validDayTime} from './scene-lighting.js';
import {modelLayer,visibleModels} from './bbmodel-view.js';
import {applyVisualSnapshot,buildSavedVisuals,visualColumns} from './vanilla-world-details.js';
import {modelPartsCache} from './model-parts-cache.js';
import {createIrisPreviewLifecycle} from './iris-preview-lifecycle.js';

// Dropping a file outside a tool must not navigate away from the project.
for(const type of ['dragover','drop'])window.addEventListener(type,event=>{
 if(event.dataTransfer?.types.includes('Files'))event.preventDefault();
});
const $=id=>document.getElementById(id),view=$('view'),scene=new THREE.Scene();
let renderRestore;
try{renderRestore=JSON.parse(sessionStorage.getItem('terraweave-render-restore'));}catch{sessionStorage.removeItem('terraweave-render-restore');}
let viewportSuspended=renderRestore?.gpu_cache_released===true;
scene.background=new THREE.Color('#14171c');
const skyLight=new THREE.HemisphereLight(0xffffff,0x7a8390,2);
const sun=new THREE.DirectionalLight(0xffffff,1.6);
sun.position.set(-.55,.8,-.4);
scene.add(skyLight,sun,sun.target);
const camera=new THREE.PerspectiveCamera(50,1,.1,5000),renderer=new THREE.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true});
renderer.setPixelRatio(devicePixelRatio);view.prepend(renderer.domElement);
const viewportAntialias=createViewportAntialias(renderer);
if(viewportSuspended)renderer.setSize(1,1,false);
installViewportLook(renderer.domElement, () => !capturing && !macro.active && sceneDrag === null && !voxelStroke.active, (dx,dy,event) => {
 if (fly) {
  const angles = new THREE.Euler().setFromQuaternion(camera.quaternion,'YXZ');
  angles.y -= dx * .004;
  angles.x = THREE.MathUtils.clamp(angles.x - dy * .004, -Math.PI / 2 + .01, Math.PI / 2 - .01);
  camera.quaternion.setFromEuler(angles);
  controls.target.copy(camera.position).addScaledVector(camera.getWorldDirection(new THREE.Vector3()),24);
 } else if(event.shiftKey) controls.pan(dx,dy);
 else {
  const factor = Math.PI * 2 * controls.rotateSpeed / Math.max(1,renderer.domElement.clientHeight);
  controls.rotateLeft(dx * factor); controls.rotateUp(dy * factor);
 }
 requestDraw();
},{allowLeft:event=>fly&&!modelEditor?.active&&(tool==='orbit'||event.altKey)});
const controls=new OrbitControls(camera,renderer.domElement);
controls.mouseButtons={LEFT:null,MIDDLE:THREE.MOUSE.PAN,RIGHT:THREE.MOUSE.ROTATE};
const unsupported=new Map(),box=new THREE.BoxGeometry(1,1,1),pink=new THREE.MeshBasicMaterial({color:0xff00ff,wireframe:true});
const compiledParts=modelPartsCache(async(state,options)=>{
 try{return await buildState(state,options);}
 catch(error){
  unsupported.set(state,String(error));
  return [{geometry:box,material:pink,placeholder:true}];
 }
});
function parts(state,options={},showInvisible=!!settings.show_invisible){
 return compiledParts.get(state,{...options,showInvisible});
}
const localGeometry=new THREE.Group(),worldGeometry=new THREE.Group();
function showGeometry(group,visible){
 if(visible&&!group.parent)scene.add(group);
 else if(!visible)group.removeFromParent();
}
let chunks=new ChunkRenderer(localGeometry,parts,[0,0,0]);
let region=null,snapshot=null,outline=null,diffGroup=new THREE.Group(),working=false,polling=false,sceneChanging=false,capturing=false,marking=false,corner=null,renderQueue=Promise.resolve();
let tool='select',grid=null,blockOutline=null;
const sceneSketch=new PlanningSketch();
const getPlanSnap=()=>$('planning-snap').checked;
let scenePointer=null,sceneDrag=null,coordinatePin=null,planOverlayDirty=true,planTargetDirty=false,lastPlanHover=0;
let voxelHover=null,rangeSelection=null,voxelEdits=null;
function requestPlanOverlay(target=false){planOverlayDirty=true;planTargetDirty||=target;}
let residentGeometry=null,geometryBuilds=0;
const cachedLocalGeometry=new Map();
let needsDraw=true,viewportFrames=0,textureAnimationFrames=0,needsCameraSync=true;
const drawnPosition=new THREE.Vector3(),drawnRotation=new THREE.Quaternion();
const irisStreamIdleDelay=650;
let lastCameraMove=-Infinity,sceneAntialias=false,sceneSpatialSamples=1;
function requestDraw(){needsDraw=true;}
const panorama=new PanoramaViewport(requestDraw);
function resizeViewport(){
 if(viewportSuspended)return;
 const width=Math.max(1,view.clientWidth),height=Math.max(1,view.clientHeight);
 renderer.setPixelRatio(devicePixelRatio);
 renderer.setSize(width,height,false);
 camera.aspect=width/height;
 camera.updateProjectionMatrix();
 requestDraw();
}
function updateViewportDepth(){
 const reference=Math.max(5000,camera.position.distanceTo(controls.target)*4+1024);
 const depth=region?.panorama&&snapshot?farthestSceneDepth(camera,region.bounds,snapshot.bounds):0;
 const far=Math.max(reference,Math.ceil(depth/256)*256+16);
 if(camera.far!==far){camera.far=far;camera.updateProjectionMatrix();}
}
scene.add(diffGroup);
let settings={min_y:-64,max_y:319,show_selection:false,show_grid:false,show_plans:false,show_invisible:false,display_mode:'scene'};
const planningToggle=document.createElement('label');planningToggle.title='规划叠加';planningToggle.innerHTML='<input id="planning-overlay" type="checkbox" aria-label="规划叠加"><svg class="icon"><use href="#i-folder"/></svg>';$('detail-switches').prepend(planningToggle);
const invisibleToggle=document.createElement('label');invisibleToggle.title='显示屏障标识';invisibleToggle.innerHTML='<input id="invisible-blocks" type="checkbox" aria-label="显示屏障"><svg class="icon"><use href="#i-eye"/></svg>';$('detail-switches').prepend(invisibleToggle);
let reloadingRenderSettings=false,switchingProject=false;
async function reloadRenderSettings(pose,fromDesktopRequest=false){
  if(switchingProject||reloadingRenderSettings)return;
  reloadingRenderSettings=true;
  if(!fromDesktopRequest)while(polling)await new Promise(resolve=>setTimeout(resolve,25));
  sessionStorage.setItem('terraweave-render-restore',JSON.stringify(pose));
  location.reload();
}
const openRenderSettings=mountRenderSettings({
 selected:sceneView,
 releaseGpuCache:()=>releaseGpuCache(),
 apply:async(_config,pose)=>{await ui.recovery.flush();await reloadRenderSettings(pose);}
});

async function releaseGpuCache(fromDesktopRequest=false){
 if(reloadingRenderSettings||switchingProject||capturing||ui.loadingDocument||ui.busy||!fromDesktopRequest&&working)
  throw Error('请等待当前的截图或工程操作完成后再释放显卡缓存');
 reloadingRenderSettings=true;
 try{
  if(!fromDesktopRequest)while(polling)await new Promise(resolve=>setTimeout(resolve,25));
  macro.returnToMap();
  await ui.recovery.flush();
  const stopping=irisPreview.releasing??iris.deactivate();
  clearDocument();
  compiledParts.clear();
  unsupported.clear();
  await stopping;
  sessionStorage.setItem('terraweave-render-restore',JSON.stringify({mode:'map',view:macro.getView(),gpu_cache_released:true}));
  renderer.setAnimationLoop(null);
 viewportAntialias.dispose();
 renderer.dispose();
  renderer.forceContextLoss();
  if(!fromDesktopRequest)location.reload();
  return {released:true,view:'map'};
 }catch(error){reloadingRenderSettings=false;throw error;}
}
const placedModels=modelLayer(scene,id=>callWorkbench('read_bbmodel',{model_id:id}),requestDraw,error=>ui.say('模型加载失败：'+String(error)));
let worldVisuals,visualsKey,visualsRequest,visualsRevision=0,lastVisualFrame=-Infinity;
const canReadSavedVisuals=(owner,snap)=>(snap?.minecraft??owner?.minecraft)==='1.20.1'&&!!owner?.world_uuid;
const canReadVisuals=(owner,snap)=>canReadSavedVisuals(owner,snap)||!!snap?.armor_stands?.length||
 Object.values(snap?.block_entities??{}).some(appearance=>appearance.mob);
const loadVisuals=(owner,snap,positions,world_revision=owner.world_revision)=>canReadSavedVisuals(owner,snap)?
 api('world_visuals',{chunk_positions:positions,world_revision}):{world_uuid:owner.world_uuid,entities:[],emitters:[],captives:[],errors:[]};
function showSavedVisuals(){
 if(!canReadVisuals(region,snapshot)||settings.display_mode!=='scene')return;
 const owner=region,snap=snapshot,origin=snap.bounds.slice(0,3),eye=camera.position.toArray().map((n,i)=>n+origin[i]);
 const positions=visualColumns([eye]);
 const {min_y,max_y}=settings;
 const key=JSON.stringify([owner.id,owner.world_revision,owner.snapshot_hash,origin,positions,min_y,max_y]);
 if(visualsKey===key||visualsRequest?.key===key)return;
 const request={key};visualsRequest=request;
 (async()=>{
  const loaded=await loadVisuals(owner,snap,positions);
  if(owner!==region||snap!==snapshot||visualsRequest!==request||loaded.world_uuid!==owner.world_uuid)return;
  const next=await buildSavedVisuals(applyVisualSnapshot(loaded,snap),origin,[eye],{min_y,max_y,minecraft:snap.minecraft??owner.minecraft});
  if(owner!==region||snap!==snapshot||visualsRequest!==request){next.dispose();return;}
  worldVisuals?.dispose();
  worldVisuals=next;visualsKey=key;visualsRevision++;
  worldVisuals.animate(camera,performance.now());placedModels.group.add(worldVisuals.group);requestDraw();
 })().catch(error=>{
  if(visualsRequest===request){visualsKey=key;ui.say('盔甲架和粒子读取失败 · '+String(error));}
 }).finally(()=>{if(visualsRequest===request)visualsRequest=null;});
}
let modelLibrary,modelEditor,modelEditorModule;
const updateModels=(library,planning)=>{
 modelLibrary=library;
 placedModels.update(library,planning);
};
const ui=mountWorkspaceUI({getRegion:()=>region,getSnapshot:()=>snapshot,getView:()=>({...settings}),getCamera:()=>sceneView(),isCapturing:()=>capturing,setView,focus:focusViewport,frame:name=>{if(region&&!capturing)frame(name);},setTool,undoSketch,cancelActiveSketch,clear:clearDocument,openRenderSettings,switchProject,presentTabView,modelsChanged:updateModels,showVoxelEdits,locateModel,endModelEdit:()=>modelEditor?.close(),cancelVoxelStroke:()=>voxelStroke.cancel(),renderPluginsChanged:async()=>{await ui.recovery.flush();await reloadRenderSettings(sceneView());},tabPrefetchReady:()=>!capturing&&!sceneChanging&&!lod.loading&&!preparingVolumeFor&&!document.hidden});
const iris=new OfflineIrisView(view,ui.say,()=>{
 requestPlanOverlay(true);
 if(modelEditor?.active&&!view.classList.contains('model-gizmo-over-shader'))requestDraw();
},requestDraw);
const irisPreview=createIrisPreviewLifecycle(iris,{draw:requestDraw,report:ui.say,changed(enabled){
 for(const control of document.querySelectorAll('[data-shader-extension]'))control.hidden=!enabled;
 syncLightingControls();
}});
let appliedRenderSettings,renderSettingsError,lightingProjectKey,renderSettingsRequest=0;
function applyRenderSettings(config){
 if(config.project_key&&config.project_key!==lightingProjectKey){
  lightingProjectKey=config.project_key;
  previewLighting=readPreviewLighting(localStorage,lightingProjectKey);
 }
 irisPreview.setEnabled(true);
 appliedRenderSettings={pack_order:config.pack_order,shader:config.shader,configured_shader:config.configured_shader??config.shader};
 renderSettingsError=undefined;
 irisPreview.select(config.shader);
}
async function refreshRenderSettings(){
 const request=++renderSettingsRequest,config=await callWorkbench('render_settings');
 if(request===renderSettingsRequest)applyRenderSettings(config);
 await irisPreview.releasing;
}
let previewLighting=readPreviewLighting(localStorage),drawnLighting,lightingControlsKey;
const lightingPanel=$('scene-lighting'),lightSlider=$('scene-lighting-time');
const usesSkyClock=dimension=>!dimension||dimension==='minecraft:overworld';
function lightingFor(source){
 const saved=source?.day_time;
 return {day_time:effectiveDayTime(saved,previewLighting.manual),manual:previewLighting.manual,pack:irisPreview.ready&&(previewLighting.pack||previewLighting.low_power),low_power:previewLighting.low_power,night_vision:previewLighting.night_vision,dimension:source?.dimension,minecraft:source?.minecraft,
  source:previewLighting.manual!==null?'manual':validDayTime(saved)?'save':'default'};
}
function syncLightingControls(lighting=lightingFor(region)){
 const key=[lighting.day_time,lighting.manual,lighting.source,lighting.pack,lighting.night_vision,previewLighting.low_power,iris.active,lighting.dimension].join(':');
 if(key===lightingControlsKey)return;
 lightingControlsKey=key;
 const text=clockLabel(lighting.day_time);
 $('scene-lighting-follow').checked=lighting.manual===null;
 lightSlider.value=String(lighting.day_time);
 lightSlider.setAttribute('aria-valuetext',text);
 $('scene-lighting-clock').value=text;
 for(const button of lightingPanel.querySelectorAll('[data-day-time]'))button.setAttribute('aria-pressed',String(Number(button.dataset.dayTime)===lighting.manual));
 $('scene-lighting-effect').value=previewLightingMode(lighting);
 $('scene-night-vision').checked=lighting.night_vision;
 $('scene-lighting-source').textContent=usesSkyClock(lighting.dimension)?
  [lighting.source==='default'?'存档没有时间记录，预览使用正午。':'',
   lighting.pack&&!iris.active?'未选光影包，当前使用工坊光照。':
    lighting.low_power?'预烘焙并复用已选光影包的阴影。':'设置仅影响预览和截图。'].filter(Boolean).join(' '):
  '此维度使用固定的工坊环境光，夜视仍可调整。';
}
function setLighting(preview){
 const wasLowPower=previewLighting.low_power;
 previewLighting=changePreviewLighting(previewLighting,preview);
 if(wasLowPower!==previewLighting.low_power)volumeQueued=true;
 syncLightingControls();requestDraw();
}
const persistLighting=()=>savePreviewLighting(localStorage,previewLighting,lightingProjectKey);
lightingPanel.addEventListener('beforetoggle',event=>{
 if(event.newState!=='open')return;
 const anchor=$('scene-lighting-button').getBoundingClientRect(),width=Math.min(300,innerWidth-24);
 lightingPanel.style.left=Math.max(12,Math.min(innerWidth-width-12,anchor.right-width))+'px';
 lightingPanel.style.top=anchor.bottom+6+'px';
 syncLightingControls();
});
lightSlider.oninput=()=>setLighting({manual:lightSlider.valueAsNumber});
lightSlider.onchange=persistLighting;
$('scene-lighting-follow').onchange=event=>{
 setLighting({manual:event.currentTarget.checked?null:lightingFor(region).day_time});persistLighting();
};
for(const button of lightingPanel.querySelectorAll('[data-day-time]'))button.onclick=()=>{
 setLighting({manual:Number(button.dataset.dayTime)});persistLighting();
};
$('scene-lighting-effect').onchange=event=>{
 const mode=event.currentTarget.value;
 setLighting({pack:mode!=='workbench',low_power:mode==='baked'});persistLighting();
};
$('scene-night-vision').onchange=event=>{
 setLighting({night_vision:event.currentTarget.checked});persistLighting();
};
$('scene-lighting-packs').onclick=()=>{lightingPanel.hidePopover();void openRenderSettings();};
const api=callWorkbench;
const macro=mountMapWorkspace({editor:ui,canvas:renderer.domElement,getRegion:()=>region,getPlanSnap,sketchChanged:refreshPlanningControls,syncConstruction,
 planningChanged:planning=>placedModels.update(modelLibrary,planning),
 paintDraftVisibility(id,visible){
  if(region?.draft_id!==id||region.reveal_changes)return;
  const next=visible&&settings.display_mode==='editor';
  if(diffGroup.visible!==next){diffGroup.visible=next;requestDraw();}
 },
 resumePanorama(){if(!region?.panorama||!ui.storedView(region)||(!whole.active&&!lod.meshes.size)||lod.loading)return false;macro.showDetail();ui.setRegion(region);ui.setViewFields(settings);$('source-state').textContent='存档全景三维';$('source-status').textContent='完整模型与贴图 · 自由相机';cameraMode();requestDraw();syncConstruction(macro.getVisibilityRevision());return true;}});ui.bindMap(macro);
const sceneLoading=document.createElement('div');sceneLoading.id='scene-loading';sceneLoading.hidden=true;view.append(sceneLoading);
const panoramaButton=document.createElement('button');
panoramaButton.textContent='全景';
panoramaButton.title='查看整个世界的三维体块';
panoramaButton.onclick=()=>{
 if(capturing||sceneChanging)return;
 if(region?.panorama)frame('isometric');
 else ui.run(()=>api('open_world_scene'));
};
$('detail-controls').querySelector('.view-buttons').prepend(panoramaButton);
const completePreviewButton=document.createElement('button');
completePreviewButton.textContent='完整预览';
completePreviewButton.title='按完整地图范围渲染当前存档';
completePreviewButton.hidden=true;
completePreviewButton.onclick=()=>{
 if(capturing||sceneChanging||ui.busy||!region?.panorama)return;
 frame('isometric');
 void ui.capture({preview:true});
};
panoramaButton.after(completePreviewButton);
const lod=new TexturedWorld(worldGeometry,api,compiledParts,(done,total,incremental)=>{
 if(whole.active)return;
 const pending=done<total,tiles=total/2;
 sceneLoading.hidden=macro.active||!pending||incremental;
 if(!pending)return;
 const percent=Math.floor(done/total*100),action=incremental?'更新':'加载';
 sceneLoading.textContent='正在'+action+' '+tiles+' 个模型图块 · '+percent+'%';
 if(region?.panorama)$('render-stats').textContent=action+' '+tiles+' 个图块 · '+percent+'%';
},chooseVariantGroups),planOverlay=new PlanningOverlay(view);let fly=true,lastFrame=performance.now(),flyLook=null,lastAngles=0;const heldKeys=new Set();
let panoramaInfo=null,wholeFailed=false;
const whole=new WholePanorama({
 draw:requestDraw,
 acceleration:(percent,error)=>{
  if(!region?.panorama||macro.active)return;
  $('source-status').textContent=error?'原生全分辨率渲染':percent===100?'全图已就绪 · GPU 加速':'正在准备 GPU 加速 · '+percent+'%';
 },
 progress:(done,total,info)=>{
  if(!region?.panorama)return;
  const message=info?'全图已载入 · '+info.tiles.toLocaleString()+' 图块'+(info.missing_chunks?' · '+info.missing_chunks+' 个未生成区块保留空缺':''):
   done===total?'正在准备全图材质…':'载入整张地图 · '+done.toLocaleString()+' / '+total.toLocaleString()+' 区块';
  sceneLoading.textContent=message;sceneLoading.hidden=!!info||macro.active;
  $('render-stats').textContent=message;
  $('source-status').textContent=info?'完整模型与贴图 · 可移动相机':'正在读取存档 · 可随时切换视图';
  $('object-summary').textContent=info?info.chunks.toLocaleString()+' 个区块已载入 · '+info.materials+' 份贴图\n双击表面进入局部三维':message;
  if(info){ui.say('全图已载入 · 双击表面进入局部三维');ui.recovery.schedule();}
 },
 fail:error=>{
  wholeFailed=true;sceneLoading.hidden=true;
  ui.say('整图读取失败，继续按区块加载 · '+error);
  volumeQueued=true;
  if(panoramaInfo?.preview_index)refineVolumeIndex(panoramaInfo);
  requestDraw();
 }
});
function refreshWholeScene(shaded=usesIris()){
 const needed=region?.panorama&&!wholeFailed&&window.__TAURI_INTERNALS__&&
  useWholeScene(panoramaInfo,settings,{shaded,models:!!modelLibrary?.placements?.length});
 if(needed&&!whole.active){
  panorama.invalidate();lod.cancelUpdate();volumeQueued=false;
  sceneLoading.hidden=false;completePreviewButton.hidden=false;
  void whole.open(panoramaInfo);
 }else if(!needed&&whole.active){
  whole.close();sceneLoading.hidden=true;volumeQueued=true;
  if(panoramaInfo?.preview_index)refineVolumeIndex(panoramaInfo);
  requestDraw();
 }
 return whole.active;
}
const cameraDraft=new Map();let cameraDirty=false;const cameraFields=['camera-x','camera-y','camera-z','camera-yaw','camera-pitch'];
const navigationInputs={move_speed:$('camera-speed'),wheel_sensitivity:$('wheel-sensitivity')};
let navigationRevision=0,legacyWheelSaved=false;
function applyNavigationValue(field,value){
 navigationInputs[field].value=String(value);
 if(field==='wheel_sensitivity')saveWheelSensitivity(value);
}
async function loadNavigationPreferences(){
 const revision=navigationRevision,preferences=await api('read_navigation_preferences');
 if(revision!==navigationRevision)return;
 for(const [field,value] of Object.entries(preferences)){
  if(navigationInputs[field]!==document.activeElement)applyNavigationValue(field,value);
 }
 if(preferences.wheel_sensitivity===undefined&&!legacyWheelSaved){
  legacyWheelSaved=true;
  const legacy=localStorage.getItem('terraweave-wheel-sensitivity');
  if(legacy!==null)await api('save_navigation_preference',{field:'wheel_sensitivity',value:readWheelSensitivity()});
 }
}
navigationInputs.wheel_sensitivity.value=String(readWheelSensitivity());
for(const [field,input] of Object.entries(navigationInputs)){
 input.addEventListener('change',async()=>{
  const revision=++navigationRevision;
  const value=input.valueAsNumber,min=Number(input.min),max=Number(input.max);
  const next=Number.isFinite(value)?Math.max(min,Math.min(max,value)):20;
  applyNavigationValue(field,next);
  try{
   const saved=await api('save_navigation_preference',{field,value:next});
   if(revision===navigationRevision&&input.valueAsNumber===next)applyNavigationValue(field,saved);
  }catch(error){ui.say('导航参数保存失败 · '+String(error));}
 });
}
const refreshNavigationPreferences=()=>loadNavigationPreferences().catch(error=>ui.say('导航参数读取失败 · '+String(error)));
window.addEventListener('focus',refreshNavigationPreferences);
refreshNavigationPreferences();
function updateAngleWidth(field){
 if(field.parentElement.classList.contains('angle-value'))field.parentElement.dataset.value=field.value;
}
for(const id of cameraFields)$(id).addEventListener('input',()=>{
 const field=$(id);cameraDirty=true;cameraDraft.set(id,field.value);updateAngleWidth(field);
});
function syncCameraFields(force=false){if(!snapshot||cameraDirty&&!force)return;const p=camera.position.toArray().map((n,i)=>n+snapshot.bounds[i]),direction=camera.getWorldDirection(new THREE.Vector3()),yaw=(THREE.MathUtils.radToDeg(Math.atan2(direction.x,-direction.z))+360)%360,pitch=THREE.MathUtils.radToDeg(Math.asin(direction.y));[...p,yaw,pitch].forEach((n,i)=>{const field=$(cameraFields[i]);field.value=String(Math.round(n*100)/100);updateAngleWidth(field);});if(force){cameraDirty=false;cameraDraft.clear();}}
function moveSpeed(){return THREE.MathUtils.clamp(Number($('camera-speed').value)||20,.1,2048);}
function resetNavigation(){heldKeys.clear();flyLook=null;}
let cameraHintTimer;
function hideCameraMoveHint(){
 clearTimeout(cameraHintTimer);
 $('camera-move-hint').hidden=true;
}
function showCameraMoveHint(){
 $('camera-move-hint').hidden=false;
 clearTimeout(cameraHintTimer);
 cameraHintTimer=setTimeout(expireCameraMoveHint,5000);
}
function expireCameraMoveHint(){
 if($('camera-move-hint').matches(':hover,:focus-within')){
  cameraHintTimer=setTimeout(expireCameraMoveHint,1000);
 }else hideCameraMoveHint();
}
function cameraMode(){
 const button=$('fly-toggle');
 controls.enabled=!fly&&!capturing;
 button.classList.toggle('active',fly);
 button.textContent=fly?'自由相机':'环绕相机';
 button.title=fly?'切换到环绕相机':'切换到自由相机，使用 WASD 移动';
 $('control-hint').textContent=fly?'右键转头 · WASD 移动 · 空格 上升 · Q/C 下降 · Shift 加速 · 中键平移':'右键环绕 · 中键平移 · 滚轮缩放';
 hideCameraMoveHint();
}
function atmosphere(){if(grid)grid.visible=settings.show_grid;if(outline)outline.visible=settings.show_selection;diffGroup.visible=settings.display_mode==='editor';requestDraw();}
const usesIris=()=>irisPreview.ready&&!switchingProject&&(previewLighting.pack||previewLighting.low_power)&&iris.active&&settings.display_mode==='scene'&&!!snapshot&&!!region&&usesSkyClock(region.dimension);
const sceneKey=()=>[region.snapshot_hash??region.id,region.environment_revision??(lod.enabled?lod.info?.environment_revision:undefined),geometryBuilds,lod.enabled?lod.signature:'',lod.enabled?lod.coverageKey:'',placedModels.revision,visualsRevision,iris.priorityRevision].join(':');
const displayedCamera=()=>!usesIris()||iris.canvas.hidden?camera:
 panorama.ready?.shaded?panorama.ready.camera:iris.presented?.key===irisPreviewKey()?iris.presented.camera:null;
function sceneLightingStatus(){
 const inScene=!macro.active&&!!snapshot,usesPack=inScene&&usesIris(),showingPack=usesPack&&!iris.canvas.hidden;
 const message=usesPack&&!iris.error.hidden?iris.error.textContent:null;
 const lighting=lightingFor(inScene?region:null),frame=showingPack?iris.presented:null;
 const replacing=showingPack&&(!panorama.ready?.shaded&&frame?.key!==irisPreviewKey()||frame.nightVision!==lighting.night_vision||frame.dayTime!==lighting.day_time);
 return {...lighting,low_power:irisPreview.enabled&&previewLighting.low_power,display_mode:inScene?settings.display_mode:null,shader:irisPreview.enabled?iris.shader??null:null,
  mode:previewLightingMode(lighting),
  renderer:inScene?(showingPack?'iris':'workbench'):null,
  shader_status:!usesPack?'inactive':showingPack?(replacing?'refreshing':'visible'):message&&!iris.pending?'error':'loading',
  preview_quality:usesPack?'full':null,
  scene_preparations:usesPack?iris.scenePreparations:null,
  vertex_budget:null,
  rendered_preview:frame?{width:frame.width,height:frame.height,quality:frame.reduced?'reduced':'full',transport:frame.transport}:null,
  rendered_night_vision:frame?.nightVision??null,rendered_day_time:frame?.dayTime??null,message};
}
function irisPreviewKey(){return sceneKey()+':'+Number(previewLighting.low_power);}
function drawViewport(){
 if(viewportSuspended){viewportSuspended=false;resizeViewport();}
 if(whole.active&&region?.panorama){
  iris.setView(null);view.classList.remove('iris-active');
  sceneSpatialSamples=whole.present(renderer);
  if(!sceneSpatialSamples)renderer.clear();
  if(lightingPanel.matches(':popover-open'))syncLightingControls(lightingFor(region));
  return;
 }
 if(modelEditor?.active&&snapshot)modelEditor.syncView(documentKey(region),snapshot.bounds.slice(0,3));
 placedModels.view(region?.world_uuid,snapshot?.bounds.slice(0,3),settings.min_y,settings.max_y);
 if(worldVisuals)worldVisuals.group.visible=settings.display_mode==='scene';
 showSavedVisuals();
 const lighting=lightingFor(region),lightKey=[lighting.day_time,settings.display_mode,lighting.night_vision,lighting.dimension,lighting.minecraft].join(':');
 if(drawnLighting!==lightKey){applySceneLighting(scene,skyLight,sun,lighting.day_time,settings.display_mode,lighting.night_vision,lighting.dimension,lighting.minecraft);drawnLighting=lightKey;}
 if(lightingPanel.matches(':popover-open'))syncLightingControls(lighting);
 const shaded=usesIris();
 view.classList.toggle('iris-active',shaded);
 if(shaded&&!panorama.ready?.shaded&&(!panorama.pending?.shaded||iris.canvas.hidden)){
  iris.show({lod,chunks,snapshot,region,camera,modelGroup:placedModels.group,width:renderer.domElement.width,height:renderer.domElement.height,lowPower:lighting.low_power,
   maxTextureSize:renderer.capabilities.maxTextureSize,
   reduced:false,spatialAA:sceneAntialias&&!lighting.low_power,key:irisPreviewKey(),manualDayTime:lighting.manual,nightVision:lighting.night_vision});
 }else if(!shaded)iris.setView(null);
 if(!shaded&&panorama.ready){
  panorama.ready.draw();
  sceneSpatialSamples=panorama.ready.samples;
 }else if(!shaded||iris.canvas.hidden){
  sortTransparentScene(scene,camera);
  sceneSpatialSamples=viewportAntialias.render(scene,camera,sceneAntialias);
 }else sceneSpatialSamples=panorama.ready?.samples??1;
 const overShader=!!modelEditor?.active&&shaded&&!iris.canvas.hidden;
 view.classList.toggle('model-gizmo-over-shader',overShader);
 modelEditor?.render(renderer,overShader);
}
function planningTool(){return sceneSketch.active;}
function setTool(name){
 if(sceneSketch.saving)return false;
 if(modelEditor?.saving)return false;
 if(name!==tool){modelEditor?.close();voxelStroke.cancel();}
 tool=name;
 marking=name==='box';
 corner=null;
 voxelHover=null;
 requestPlanOverlay();
 if(sceneSketch.mode!==(name.startsWith('plan-')?name.slice(5):null)){
  cancelSceneDrag();
  sceneSketch.setMode(name.startsWith('plan-')?name.slice(5):null);
 }
 controls.enabled=!fly&&!capturing;
 controls.mouseButtons.LEFT=name==='orbit'?THREE.MOUSE.ROTATE:null;
 renderer.domElement.style.cursor=planningTool()||['paint','erase','box'].includes(name)?'crosshair':'default';
 refreshPlanningControls();
 requestPlanOverlay(true);
}
function clearDocument({keepWorld=false,keepLocal=false}={}){
 whole.close();panoramaInfo=null;wholeFailed=false;
 panorama.invalidate();
 hideCameraMoveHint();
 modelEditor?.close();
 voxelStroke.cancel();
 resetNavigation();
 corner=voxelHover=rangeSelection=voxelEdits=null;
 worldVisuals?.dispose();worldVisuals=null;visualsKey=null;visualsRequest=null;visualsRevision++;
 completePreviewButton.hidden=true;
 region=null;snapshot=null;showGeometry(localGeometry,false);showGeometry(worldGeometry,false);
 placedModels.view(null,null,settings.min_y,settings.max_y);
 if(!keepLocal){
  residentGeometry=null;chunks.reset({chunks:[]},319);
  for(const {renderer} of cachedLocalGeometry.values())renderer.reset({chunks:[]},319);
  cachedLocalGeometry.clear();
 }
 lod.enabled=false;
 if(!keepWorld)lod.clear();
 sceneLoading.hidden=true;
 clearSceneSketch();
 planOverlay.draw(null,null);
 for(const mesh of [outline,grid,blockOutline])if(mesh){scene.remove(mesh);mesh.geometry.dispose();mesh.material.dispose();}
 outline=grid=blockOutline=null;
 clearDiff();requestDraw();
}
const currentSketch=()=>macro.active?macro.sketch:sceneSketch;
const planTitles={area:'框选规划',polygon:'多边形规划',route:'路线规划',marker:'地点标记'};
const startHints={area:'拖动框选，或依次点击两个角点',polygon:'沿边界逐点点击',route:'沿路线逐点点击',marker:'点击要标记的位置'};
function sketchGeometry(sketch){
 const geometry=sketch.geometry();
 return geometry&&macro.active?{...geometry,...macro.draftHeight()}:geometry;
}
function resetSketchHeight(){
 $('sketch-min-y').value='';
 $('sketch-max-y').value='';
}
function refreshPlanningControls(){
 const sketch=currentSketch(),mode=sketch.mode;
 let geometry,problem='';
 try{geometry=sketchGeometry(sketch);}catch(error){problem=error.message;}
 $('planning-gesture').hidden=!sketch.active||!macro.active&&!region;
 $('map-plan-height').hidden=!macro.active;
 if(!sketch.active)return;
 $('sketch-height-note').textContent=problem||'两项留空时沿用地图的显示高度。只填一项时，按该高度规划。';
 $('planning-gesture-title').textContent=planTitles[mode];
 const invalidArea=!sketch.editing&&(mode==='area'&&sketch.points.length===2||mode==='polygon'&&sketch.points.length>=3);
 const adjusting=problem||(geometry?'拖动控制点调整 · Enter 保存':invalidArea?'区域面积为零，请调整角点':
  sketch.points.length===1&&mode==='area'?'选择另一角点':startHints[mode]);
 $('planning-gesture-hint').textContent=sketch.saving?'正在保存…':adjusting;
 const points=geometry?.points??sketch.points.map(p=>[p.x,p.z]);
 const xs=points.map(p=>p[0]),zs=points.map(p=>p[1]);
 const range=values=>values.length===1?String(values[0]):Math.min(...values)+'–'+Math.max(...values);
 $('planning-gesture-range').textContent=points.length?'X '+range(xs)+'  /  Z '+range(zs)+(geometry?.min_y==null?'':'  /  Y '+geometry.min_y+(geometry.max_y===geometry.min_y?'':'–'+geometry.max_y)):sketch.cursor?pointLabel(sketch.cursor):'';
 $('finish-planning-gesture').disabled=sketch.saving||!geometry;
 $('undo-planning-point').disabled=sketch.saving||sketch.editing||!sketch.past.length;
 $('cancel-planning-gesture').disabled=sketch.saving;
 $('cancel-planning-gesture').textContent=sketch.hasWork?'取消':'退出工具';
}
function redrawSketch(){
 if(macro.active)macro.redrawSketch();
 else{refreshPlanningControls();requestPlanOverlay();}
}
function undoSketch(redo=false){
 if(!currentSketch().undo(redo))return false;
 redrawSketch();
 return true;
}
function cancelActiveSketch(){
 const sketch=currentSketch();
 if(!sketch.active)return false;
 if(sketch.saving)return true;
 if(macro.active){resetSketchHeight();macro.chooseTool('select');}
 else ui.toolChanged('select');
 return true;
}
async function savePlanning(){
 const sketch=currentSketch();
 let geometry;
 try{geometry=sketchGeometry(sketch);}catch(error){ui.say(error.message);return;}
 if(!geometry||sketch.saving||capturing||sceneChanging)return;
 const world=region?.world_uuid;
 sketch.saving=true;
 refreshPlanningControls();
 try{
  const result=await macro.createPlanning(geometry);
  if(!result)return;
  sketch.reset();
  if(sketch===macro.sketch)resetSketchHeight();
  if(sketch===sceneSketch&&!macro.active&&region?.world_uuid===world){
   settings.show_plans=true;
   ui.setViewFields(settings);
  }
 }catch(error){ui.say(String(error));}
 finally{
  sketch.saving=false;
  redrawSketch();
 }
}
$('planning-snap').checked=localStorage.getItem('terraweave-plan-snap')!=='off';
$('planning-snap').onchange=()=>{
 localStorage.setItem('terraweave-plan-snap',getPlanSnap()?'on':'off');
 currentSketch().hover(null);
 redrawSketch();
};
$('finish-planning-gesture').onclick=savePlanning;
$('undo-planning-point').onclick=()=>undoSketch();
$('cancel-planning-gesture').onclick=cancelActiveSketch;
for(const id of ['sketch-min-y','sketch-max-y'])$(id).oninput=refreshPlanningControls;
$('locate-position').onclick=()=>{
 const near=coordinatePin??currentSketch().cursor;
 const focus=macro.active?macro.getView():null;
 const point=near??(focus?{x:Math.round(focus.x),z:Math.round(focus.z)}:region?{
  x:Math.round(controls.target.x+snapshot.bounds[0]),z:Math.round(controls.target.z+snapshot.bounds[2])
 }:null);
 $('locate-x').value=point?.x??'';
 $('locate-y').value=point?.blockY??'';
 $('locate-z').value=point?.z??'';
 $('locate-position-status').textContent='';
 $('clear-position-pin').disabled=!coordinatePin;
 $('locate-position-dialog').showModal();
};
$('close-position-dialog').onclick=()=>$('locate-position-dialog').close();
$('clear-position-pin').onclick=()=>{
 coordinatePin=null;
 macro.locate(null,false);
 requestPlanOverlay();
 $('locate-position-dialog').close();
};
$('locate-position-form').onsubmit=e=>{
 e.preventDefault();
 if(capturing||sceneChanging)return;
 const [x,z]=['locate-x','locate-z'].map(id=>Number($(id).value));
 const rawY=$('locate-y').value;
 let y=rawY===''?null:Number(rawY);
 if(!macro.active&&y===null)y=surfaceHeight(x,z);
 if(!macro.active&&(!region||y===null)){
  $('locate-position-status').textContent='请填写这里的 Y 高度';
  return;
 }
 locateCoordinate(x,y,z);
 $('locate-position-dialog').close();
};
function locateCoordinate(x,y,z){
 const point=planningPoint(x,z,{height:y===null?null:y+.02,blockY:y,snap:false});
 if(!point)return;
 coordinatePin=point;
 macro.locate(point,macro.active);
 if(!macro.active){
  resetNavigation();
  controls.target.copy(local([point.x,y,point.z]));
  camera.position.copy(controls.target).add(new THREE.Vector3(0,36,0));
  camera.up.set(0,0,-1);
  camera.lookAt(controls.target);
  syncCameraFields(true);
  requestDraw();
 }
 requestPlanOverlay();
}
function local(p){return new THREE.Vector3(...p.map((v,i)=>v-snapshot.bounds[i]));}
function clearDiff(){diffGroup.traverse(o=>{if(o.isInstancedMesh)o.dispose();if(o.material)o.material.dispose();});diffGroup.clear();}
function markers(){
 requestDraw();
 if(outline){scene.remove(outline);outline.geometry.dispose();outline.material.dispose();}
 const b=region.bounds,s=snapshot.bounds;
 const shape=new THREE.BoxGeometry(b[3]-b[0]+1,b[4]-b[1]+1,b[5]-b[2]+1),edges=new THREE.EdgesGeometry(shape);shape.dispose();
 outline=new THREE.LineSegments(edges,new THREE.LineBasicMaterial({color:0x35e9f7,depthTest:false}));outline.renderOrder=10;outline.visible=settings.show_selection;
 outline.position.set((b[0]+b[3]+1)/2-s[0],(b[1]+b[4]+1)/2-s[1],(b[2]+b[5]+1)/2-s[2]);scene.add(outline);
 clearDiff();if(region.preview_mode!=='diff')return;
 for(const [kind,color]of Object.entries({added:0x40e880,replaced:0xffb347,removed:0xff5555})){
  const changes=(region.diff??[]).filter(c=>c.kind===kind&&c.coordinate[1]>=settings.min_y&&c.coordinate[1]<=settings.max_y);if(!changes.length)continue;
  const mesh=new THREE.InstancedMesh(box,new THREE.MeshBasicMaterial({color,transparent:true,opacity:.38,depthTest:false}),changes.length),matrix=new THREE.Matrix4();
  changes.forEach((c,i)=>{matrix.makeTranslation(...c.coordinate.map((v,n)=>v-s[n]+.5));mesh.setMatrixAt(i,matrix);});mesh.renderOrder=8;diffGroup.add(mesh);
 }
}
const localCacheKey=(hash,profile)=>hash+':'+profile;
function switchLocalRenderer(next,geometry){
 if(residentGeometry?.hash){
  for(const entry of chunks.loaded.values())localGeometry.remove(entry.group);
  const key=localCacheKey(residentGeometry.hash,residentGeometry.profile);
  cachedLocalGeometry.get(key)?.renderer.reset({chunks:[]},319);
  cachedLocalGeometry.set(key,{renderer:chunks,geometry:residentGeometry});
 }
 chunks=next;residentGeometry=geometry;
 for(const entry of chunks.loaded.values())localGeometry.add(entry.group);
}
function trimLocalCache(){
 let used=lod.loadedCost+(residentGeometry?.vertices??0);
 for(const {geometry} of cachedLocalGeometry.values())used+=geometry.vertices;
 for(const [key,entry] of cachedLocalGeometry){
  if(cachedLocalGeometry.size<=2&&used<=lod.capacity.maxVertices)return;
  cachedLocalGeometry.delete(key);
  used-=entry.geometry.vertices;
  entry.renderer.reset({chunks:[]},319);
 }
}
function cachedLocalSnapshot(hash){
 if(!hash)return;
 if(residentGeometry?.hash===hash)return residentGeometry.snapshot;
 for(const {geometry} of cachedLocalGeometry.values())if(geometry.hash===hash)return geometry.snapshot;
}
function renderScene(wanted,wantedRegion,config,{incomingDelta,visibilityOnly=false,current,commit}){
 const run=async()=>{
  if(!current())return;
  // Snapshot identity includes the neighboring block states used for face culling.
  const profile=[config.min_y,config.max_y,!!config.show_invisible].join(':');
  const previous=residentGeometry;
  const sameProfile=previous?.profile===profile;
  const reused=!!wantedRegion.snapshot_hash&&sameProfile&&previous.hash===wantedRegion.snapshot_hash;
  const cacheKey=localCacheKey(wantedRegion.snapshot_hash,profile);
  const cached=!reused&&wantedRegion.snapshot_hash&&cachedLocalGeometry.get(cacheKey);
  const changedDocument=previous&&previous.snapshot.uuid===wanted.uuid&&previous.document!==documentKey(wantedRegion);
  let meshUpdate={mode:'reused',rebuilt_chunks:0,retained_chunks:chunks.loaded.size};
  if(cached){
   cachedLocalGeometry.delete(cacheKey);
   switchLocalRenderer(cached.renderer,{...cached.geometry,document:documentKey(wantedRegion)});
   meshUpdate.retained_chunks=chunks.loaded.size;
  }else if(!reused){
   const delta=sameProfile&&!changedDocument
    ?(incomingDelta?.from_hash===previous.hash?incomingDelta:snapshotDelta(previous.snapshot,wanted,visibilityOnly?Infinity:undefined))
    :null;
   const dirty=delta?affectedChunkColumns(delta):null;
   const states=delta
    ?new Set([...delta.blocks,...delta.context_blocks].map(([,state])=>state).filter(state=>state!==null))
    :new Set([...Object.values(wanted.blocks),...Object.values(wanted.context_blocks??{})]);
   const opaqueStates=delta?new Set(previous.opaqueStates):new Set();
   await Promise.all([...states].map(async state=>{if(await opaqueModel(state,wanted.minecraft))opaqueStates.add(state);}));
   if(!current())return;
   const index=delta?patchLocalIndex(chunks.index,wanted,dirty,opaqueStates):makeIndex(wanted,1,{cull:true,opaqueStates});
   const renderer=changedDocument&&!delta&&previous.hash?new ChunkRenderer(localGeometry,parts,wanted.bounds.slice(0,3)):chunks;
   while(renderer.busy)await new Promise(r=>setTimeout(r,10));
   const updated=await renderer.update((wanted.bounds[0]+wanted.bounds[3]+1)/2,(wanted.bounds[2]+wanted.bounds[5]+1)/2,256,256,{
    chooseVariants:chooseVariantGroups,minecraft:wanted.minecraft,
    parts:(state,options)=>parts(state,{...options,minecraft:wanted.minecraft},!!config.show_invisible),dirty,prepare:awaitTextures,
    geometry:{index,cap:config.max_y,min:config.min_y,origin:wanted.bounds.slice(0,3),replace:!delta},isCurrent:current
   });
   if(!updated)return;
   const geometry={hash:wantedRegion.snapshot_hash,snapshot:wanted,profile,opaqueStates,vertices:localVertices(renderer),document:documentKey(wantedRegion)};
   if(renderer!==chunks)switchLocalRenderer(renderer,geometry);
   else residentGeometry=geometry;
   meshUpdate={mode:delta?'partial':'full',...updated};
   geometryBuilds++;
  }else residentGeometry.document=documentKey(wantedRegion);
  trimLocalCache();
  commit();
  markers();atmosphere();
  const active=[...new Set(chunks.meshes().map(m=>m.userData.s))].filter(s=>unsupported.has(s));
  ui.setLimits(active.length?'以下状态使用粉色占位：\n'+active.join('\n'):'实际方块模型与材质已就绪；光照、流体、实体及方块实体细节仍有差异。');ui.stats(chunks.stats.activeBlocks);
  return meshUpdate;
 };
 renderQueue=renderQueue.catch(()=>{}).then(run);return renderQueue;
}
async function invisibleMap(value){
 if(!value)return;
 const material=invisibleMarkerMaterial();
 await awaitTextures([material]);
 return material.map;
}
let pendingView;
async function setView(next){
 if(sceneChanging||capturing)return false;
 const owner=region,snap=snapshot,config={...(pendingView??settings),...next};
 pendingView=config;
 const current=()=>pendingView===config&&region===owner&&snapshot===snap;
 const layers=config.min_y!==settings.min_y||config.max_y!==settings.max_y;
 const invisible=config.show_invisible!==settings.show_invisible;
 try{
  const map=invisible?await invisibleMap(config.show_invisible):undefined;
  if(!current())return false;
  const commit=()=>{
   settings=config;
   if(invisible)lod.setShowInvisible(!!config.show_invisible,map);
   ui.setViewFields(settings);
  };
  if(snap&&(layers||invisible)&&!owner.panorama){
   if(await renderScene(snap,owner,config,{current,commit})&&layers&&lod.enabled)updateWorldVolume().catch(error=>ui.say(String(error)));
  }else{commit();atmosphere();}
  return settings===config;
 }catch(error){
  if(current())ui.setViewFields(settings);
  throw error;
 }finally{if(pendingView===config)pendingView=undefined;}
}
function frame(name='isometric',width=view.clientWidth,height=view.clientHeight,custom){
 const b=region.bounds,focus=[...b];focus[1]=Math.max(b[1],settings.min_y);focus[4]=Math.max(focus[1],Math.min(b[4],settings.max_y));
 const center=region.focus_position?[region.focus_position[0],THREE.MathUtils.clamp(region.focus_position[1],focus[1],focus[4]+1),region.focus_position[2]]:focus.slice(0,3).map((n,i)=>(n+focus[i+3]+1)/2);
 const dimensions=focus.slice(0,3).map((n,i)=>focus[i+3]-n+1),extent=Math.max(...dimensions);
 const distance=extent/(2*Math.tan(THREE.MathUtils.degToRad(camera.fov/2)))*1.5*Math.max(1,height/width);
 const directions={north:[0,.25,-1],south:[0,.25,1],east:[1,.25,0],west:[-1,.25,0],top:[0,1,0],isometric:[1,.8,-1]};
 camera.aspect=width/height;camera.up.set(0,1,0);let position,target;
 if(custom){position=custom.position;target=custom.target;}
 else{const d=new THREE.Vector3(...directions[name]).normalize().multiplyScalar(distance);position=center.map((n,i)=>n+d.getComponent(i));target=center;if(name==='top')camera.up.set(0,0,-1);}
 camera.position.copy(local(position));controls.target.copy(local(target));camera.lookAt(controls.target);camera.updateProjectionMatrix();requestDraw();
 return {position,target,up:camera.up.toArray(),world_coordinates:true,fov:camera.fov};
}
function described(){return {region_id:region.id,snapshot_hash:region.snapshot_hash,positions:Object.keys(snapshot.blocks).length,unsupported_states:[...new Set(chunks.meshes().map(m=>m.userData.s))].filter(s=>unsupported.has(s))};}
function applySceneCamera(pose){
 if(!pose||pose.world_uuid!==region?.world_uuid||!['position','target'].every(key=>Array.isArray(pose[key])&&pose[key].length===3&&pose[key].every(Number.isFinite)))return false;
 resetNavigation();
 controls.update();
 frame('restore',view.clientWidth,view.clientHeight,pose);
 if(Array.isArray(pose.up)&&pose.up.length===3&&pose.up.every(Number.isFinite))camera.up.fromArray(pose.up);
 camera.lookAt(controls.target);
 fly=pose.mode!=='orbit';
 syncCameraFields(true);
 return true;
}
function fittedDistance(radius){
 const vertical=THREE.MathUtils.degToRad(camera.fov/2);
 const fit=Math.min(vertical,Math.atan(Math.tan(vertical)*view.clientWidth/Math.max(1,view.clientHeight)));
 return Math.max(1.5,radius*1.15/Math.sin(fit));
}
function focusViewport(point){
 if(!region||!snapshot||capturing||sceneChanging||voxelStroke.active)return;
 const bounds=point?[...point,...point]:!region.panorama&&settings.show_selection?region.bounds:null;
 const sphere=modelEditor?.focusSphere??(bounds&&new THREE.Box3(
  new THREE.Vector3(...bounds.slice(0,3)),new THREE.Vector3(...bounds.slice(3).map(n=>n+1))
 ).getBoundingSphere(new THREE.Sphere()));
 if(!sphere){frame('isometric');return;}
 const target=sphere.center,position=camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(-fittedDistance(sphere.radius)).add(target);
 applySceneCamera({world_uuid:region.world_uuid,position:position.toArray(),target:target.toArray(),up:camera.up.toArray(),mode:fly?'free':'orbit'});
 ui.rememberView();ui.recovery.schedule();
}
async function locateModel(placement){
 if(capturing)throw Error('请等截图完成后再定位摆件');
 if(modelEditor?.saving)throw Error('请等当前摆件保存完成后再定位');
 modelEditor?.close();
 const epoch=beginWorkbenchView(),current=()=>epoch===workbenchViewEpoch();
 const planning=await api('planning_state');
 if(!current())return false;
 if(planning.world_uuid!==placement.world_uuid)throw Error('该摆件属于另一个存档');
 if(!visibleModels({placements:[placement]},planning,placement.world_uuid).length)throw Error('请先显示摆件所属的规划与图层');
 let bounds=await placedModels.placementBounds(placement);
 if(!current())return false;
 if(bounds.isEmpty())throw Error('此摆件没有可定位的模型几何');
 const anchor=placement.position,center=bounds.getCenter(new THREE.Vector3());
 const withinLocal=snapshot&&center.x>=snapshot.bounds[0]&&center.x<snapshot.bounds[3]+1&&
  center.z>=snapshot.bounds[2]&&center.z<snapshot.bounds[5]+1&&anchor[1]>=settings.min_y&&anchor[1]<=settings.max_y+1;
 if(macro.active||region?.world_uuid!==placement.world_uuid||!region.panorama&&!withinLocal){
  const {min_y,max_y}=await api('world_map_info');
  if(!current())return false;
  if(anchor[1]<min_y||anchor[1]>max_y+1)throw Error('摆件原点超出存档的显示高度范围');
  const view_id='model-'+placement.id;
  const name=modelLibrary?.assets.find(asset=>asset.id===placement.model_id)?.name;
  const label=name?('摆件 · '+name).slice(0,120):'摆件定位';
  try{
   await api('browse_world',{x:Math.floor(center.x),z:Math.floor(center.z),y:Math.min(anchor[1],max_y),view_id,label,allow_saved:true});
  }catch(error){
   if(!current())return false;
   if(!/尚无已保存地形|该位置的方块数据不可读取/.test(String(error)))throw error;
   await api('open_world_scene',{view_id,label});
  }
  if(!current()||macro.active||region?.world_uuid!==placement.world_uuid)return false;
  bounds=await placedModels.placementBounds(placement);
  if(!current())return false;
 }
 const sphere=bounds.getBoundingSphere(new THREE.Sphere()),target=sphere.center;
 const distance=fittedDistance(sphere.radius);
 const position=new THREE.Vector3(1,.65,1).normalize().multiplyScalar(distance).add(target);
 if(!applySceneCamera({world_uuid:placement.world_uuid,position:position.toArray(),target:target.toArray(),mode:'orbit'}))return false;
 cameraMode();ui.rememberView();ui.recovery.schedule();
 return editModelInView(placement,sphere,current);
}
async function editModelInView(placement,sphere,current){
 const {mountModelTransform}=await (modelEditorModule??=import('./model-transform-editor.js').catch(error=>{modelEditorModule=undefined;throw error;}));
 if(!current()||macro.active||!snapshot||!ui.modelEditingEnabled)return false;
 modelEditor??=mountModelTransform({camera,canvas:renderer.domElement,draw:requestDraw,
  preview:next=>placedModels.previewPlacement(next),dragChanged:dragging=>{controls.enabled=!dragging&&!fly&&!capturing;},
  save:saveViewportPlacement,remove:deleteViewportPlacement,confirmRemove:(label,confirm)=>ui.openNamedAction({
   action:'delete',name:label,kind:'摆件',deleteLabel:'删除摆件',description:'将删除场景中这一个「'+label+'」摆件。模型库里的模型仍可继续使用。',confirm
  }),finished:ui.say});
 const label=modelLibrary?.assets.find(asset=>asset.id===placement.model_id)?.name??'摆件';
 if(blockOutline)blockOutline.visible=false;
 $('hover').textContent='';
 modelEditor.begin(placement,label,sphere,snapshot.bounds.slice(0,3),documentKey(region));
 return true;
}
async function editPickedModel(placement){
 const epoch=beginWorkbenchView();
 const current=()=>epoch===workbenchViewEpoch()&&tool==='select'&&!capturing&&!sceneChanging;
 try{
  const bounds=await placedModels.placementBounds(placement);
  if(current()&&!bounds.isEmpty())await editModelInView(placement,bounds.getBoundingSphere(new THREE.Sphere()),current);
 }catch(error){if(current())ui.say(String(error));}
}
async function saveViewportPlacement(draft,before){
 const library=await api('model_library');
 const latest=library.placements.find(item=>item.id===draft.id);
 if(!latest||['world_uuid','model_id','yaw','scale','plan_id','clip_id'].some(key=>latest[key]!==before[key])||
  latest.position.some((value,axis)=>value!==before.position[axis]))throw Error('摆件已在别处改动，请取消调整后重新定位');
 const saved=await api('save_model_placement',{placement_id:draft.id,model_id:draft.model_id,
  position:draft.position,yaw:draft.yaw,scale:draft.scale});
 updateModels({...library,placements:library.placements.map(item=>item.id===saved.id?saved:item)},macro.getState());
 await ui.refresh();
}
async function deleteViewportPlacement(placement){
 const result=await api('delete_model_placement',{placement_id:placement.id});
 if(!result.removed)throw Error('工坊未确认摆件已删除');
 if(modelLibrary)updateModels({...modelLibrary,placements:modelLibrary.placements.filter(item=>item.id!==placement.id)},macro.getState());
 await ui.refresh();
}
function backgroundVertexBudget(){
 return Math.max(0,lod.capacity.maxVertices-(region?.panorama?0:residentGeometry?.vertices??0));
}
function sceneView(){
 const {cpuTiles,residentTiles,streamTiles,initialTiles,maxVertices}=lod.capacity;
 const render_capacity={cpu_tiles:cpuTiles,resident_tiles:residentTiles,stream_tiles:streamTiles,initial_tiles:initialTiles,
  max_vertices:maxVertices,background_vertex_budget:backgroundVertexBudget(),hardware:renderHardware};
 if(macro.active)return {mode:'map',view:macro.getView(),render_stats:{render_capacity}};
 if(!snapshot)return {mode:'empty',render_stats:{render_capacity}};
 const position=camera.position.toArray().map((n,i)=>n+snapshot.bounds[i]),target=controls.target.toArray().map((n,i)=>n+snapshot.bounds[i]),direction=camera.getWorldDirection(new THREE.Vector3());
 const iris_light_io=iris.savedLight?{requests:iris.savedLight.requests,columns:iris.savedLight.columns}:undefined;
 const fullStats=whole.stats;
 return {mode:fly?'free':'orbit',panoramic:!!region.panorama,view_id:region.view_id,label:region.label,position,target,up:camera.up.toArray(),yaw:(THREE.MathUtils.radToDeg(Math.atan2(direction.x,-direction.z))+360)%360,pitch:THREE.MathUtils.radToDeg(Math.asin(direction.y)),fov:camera.fov,width:view.clientWidth,height:view.clientHeight,world_uuid:region.world_uuid,region_id:region.panorama?undefined:region.id,world_revision:region.world_revision,view_settings:{...settings},loaded_bounds:snapshot.bounds,render_stats:{render_capacity,panorama:region.panorama?(fullStats??panorama.stats):undefined,scene_spatial_samples:sceneSpatialSamples,saved_visuals:worldVisuals?.summary,viewport_frames:viewportFrames,texture_animation_frames:textureAnimationFrames,draw_calls:renderer.info.render.calls,triangles:renderer.info.render.triangles,gpu_geometries:renderer.info.memory.geometries,gpu_textures:renderer.info.memory.textures,model_tiles:fullStats?.tiles??(lod.enabled?lod.meshes.size:0),model_tiles_baked:lod.bakedTiles,model_tiles_read:lod.tileReads,model_tile_requests:lod.tileReadRequests,model_tile_read_ms:lod.tileReadMs,model_tiles_prepared:lod.tilePrepares,model_tile_prepare_ms:lod.tilePrepareMs,model_tile_update:lod.lastUpdate,iris_light_io,visibility_revision:lod.info?.visibility_revision??'',model_vertices:lod.enabled?lod.loadedVertices??0:0,local_geometry_builds:geometryBuilds,cached_tiles:lod.cache.size,loading:fullStats?.pending??!!lod.loading}};
}
function localVertices(collection){
 return collection.meshes().reduce((n,mesh)=>n+(mesh.count??1)*(mesh.geometry.index?.count??mesh.geometry.getAttribute('position').count),0);
}
async function updateWorldVolume(tileLimit){
 if(!snapshot||!region||!lod.enabled||whole.active)return;
 const owner=region,origin=snapshot.bounds.slice(0,3);
 lod.batchTileReads=!!owner.panorama;
 const eye=camera.position.toArray().map((n,i)=>n+origin[i]),target=controls.target.toArray().map((n,i)=>n+origin[i]);
 const cut=owner.panorama?null:snapshot.bounds;
 const budget=owner.panorama?lod.capacity.maxVertices:Infinity;
 updateViewportDepth();
 const frustum=captureFrustum(camera);
 const residentCapacity=lod.capacity.residentTiles;
 const residentLimit=Math.min(lod.tiles.length,residentCapacity);
 // A camera refresh may add a batch. Reaching capacity must not shrink the
 // selection back to the size of the startup or streaming batch.
 const keepResidents=tileLimit===undefined;
 const streamingPanorama=keepResidents&&owner.panorama&&!lod.info?.preview_index&&lod.meshes.size>0;
 const limit=streamingPanorama?Math.min(residentLimit,lod.meshes.size+lod.capacity.streamTiles):tileLimit;
 volumeLoadEye=eye;
 await lod.update(target[0],target[2],camera.position.distanceTo(controls.target),origin,cut,eye,undefined,frustum,budget,limit,keepResidents,residentCapacity);
 if(owner!==region||whole.active||lod.loading||lod.residentRevision!==lod.info?.revision)return;
 if(!lod.info.preview_index&&!lod.budgetLimited&&owner.panorama&&lod.meshes.size<residentLimit)volumeQueued=true;
 trimLocalCache();
 if(owner.panorama){
  // Prefer visible world geometry when retaining the last local view would exceed the scene budget.
  if(residentGeometry&&residentGeometry.vertices+lod.loadedCost>lod.capacity.maxVertices){
   residentGeometry=null;chunks.reset({chunks:[]},319);
  }
  const resident=lod.meshes.size,total=lod.tiles.length;
  const incomplete=resident<total&&(lod.budgetLimited||total>residentCapacity);
  completePreviewButton.hidden=!incomplete;
  $('render-stats').textContent=resident+' / '+total+' 图块 · 完整材质';
  $('source-status').textContent=lod.allTilesResident?'全部实景图块已加载 · 自由相机':
   incomplete?'优先显示驻留图块 · 停稳后补齐当前视口':'正在补载实景图块';
 }else $('source-status').textContent=lod.omittedTiles?'已载入选区周围的实景模型 · 部分远处图块未驻留':'选区周围的实景模型已载入';
 requestDraw();
}
let volumeQueued=false,lastVolumeRefresh=0,volumeLoadEye,refiningVolumeIndex,preparingVolumeFor;
let renderHardware=null,probingCapacity=false,capacityChanged=false;
function rendererHint(){
 try{
  const gl=renderer.getContext(),debug=gl.getExtension('WEBGL_debug_renderer_info');
  if(debug)return gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)||undefined;
 }catch{/* Some WebViews restrict adapter identification. */}
}
async function refreshRenderCapacity(){
 if(probingCapacity)return;
 probingCapacity=true;
 try{
  const adapter=rendererHint();
  const metrics=await invoke('render_capacity',adapter?{renderer:adapter}:{});
  if(!metrics)return;
  const capacity=chooseRenderCapacity(metrics,renderHardware?lod.capacity:undefined);
  renderHardware=metrics;
  if(lod.setCapacity(capacity)){
  if(!lod.enabled&&residentGeometry&&residentGeometry.vertices+lod.loadedCost>capacity.maxVertices)lod.clear();
   capacityChanged=true;
   volumeQueued=true;
  }
 }catch{/* Native capacity discovery is optional. The current budget remains usable. */}
 finally{probingCapacity=false;}
}
void refreshRenderCapacity();
setInterval(()=>{if(!document.hidden&&!macro.active&&!capturing)void refreshRenderCapacity();},60000);
let constructionChange=0;
function syncConstruction(revision){
 const owner=region,ticket=++constructionChange;
 if(!owner||macro.active)return;
 const refreshLocal=owner.transient&&owner.source==='saved_anvil_detail'&&owner.focus_position&&!macro.matchesConstruction(owner);
 if(!refreshLocal){
  if(!lod.enabled)return;
  if((lod.info?.visibility_revision??'')===revision)return;
  api('world_scene_info',{preview:true,render_view:true}).then(async info=>{
   if(ticket!==constructionChange||region!==owner||macro.active)return;
   if(owner.panorama){panoramaInfo=info;wholeFailed=false;}
   await lod.initialize(info);
   if(owner.panorama&&refreshWholeScene())return;
   volumeQueued=true;
   if(info.preview_index)refineVolumeIndex(info);
  }).catch(error=>{if(ticket===constructionChange)ui.say(String(error));});
  return;
 }
 const [x,y,z]=owner.focus_position;
 api('browse_world',{x:Math.floor(x),y,z:Math.floor(z),plan_id:owner.detail_for_plan_id,view_id:owner.view_id,label:owner.label,
  keep_camera:true,allow_saved:true,expected_region_id:owner.id}).catch(error=>{if(ticket===constructionChange)ui.say(String(error));});
}
function refineVolumeIndex(info){
 if(!info?.preview_index)return;
 const key=[info.revision,info.visibility_revision].join(':');
 if(refiningVolumeIndex?.key===key)return;
 const pending={key};
 refiningVolumeIndex=pending;
 api('world_scene_info',{render_view:true}).then(async exact=>{
  if(lod.info?.revision!==exact.revision||exact.revision!==info.revision||(lod.info?.visibility_revision??'')!==(exact.visibility_revision??'')||
     !lod.info.preview_index||!exact.bounds||!lod.enabled)return;
  await lod.initialize(exact);
  volumeQueued=true;
  if(region?.panorama)$('object-summary').textContent=exact.occupied_chunks.length+' 个有内容区块 · 全部使用方块模型与贴图\n自由移动观察，双击表面进入方块编辑';
 }).catch(error=>{if(lod.info?.revision===info.revision)ui.say(String(error));}).finally(()=>{
  if(refiningVolumeIndex===pending)refiningVolumeIndex=undefined;
 });
}
function scheduleVolumeRefresh(now,moved,deferWhileMoving){
 const travel=volumeLoadEye&&snapshot?Math.hypot(camera.position.x+snapshot.bounds[0]-volumeLoadEye[0],camera.position.z+snapshot.bounds[2]-volumeLoadEye[2]):0;
 volumeQueued||=moved&&(!deferWhileMoving||region?.panorama||!volumeLoadEye||travel>=32);
 if(!volumeQueued||!lod.enabled||sceneChanging||preparingVolumeFor===region||now-lastVolumeRefresh<240)return;
 if(panorama.stats.pending&&!panorama.pending.shaded)return;
 if(lod.allTilesResident&&!capacityChanged){volumeQueued=false;return;}
 // Keep the prepared range stable during navigation. The queued refresh runs after the camera settles.
 if(deferWhileMoving&&now-lastCameraMove<irisStreamIdleDelay)return;
 if(lod.loading&&travel<96)return;
 volumeQueued=false;capacityChanged=false;
 lastVolumeRefresh=now;
 updateWorldVolume().catch(error=>ui.say(String(error)));
}
function schedulePanorama(now,moved,shaded){
 const active=region?.panorama&&lod.enabled&&lod.info&&!lod.info.preview_index&&!lod.allTilesResident&&
  !sceneChanging&&!modelEditor?.active&&!document.hidden;
 const stationary=active&&!moved&&now-lastCameraMove>=irisStreamIdleDelay;
 if(!stationary){
  if(panorama.key!==null){
   panorama.invalidate();requestDraw();
   if(active)$('source-status').textContent='相机预览 · 停稳后补齐当前视口';
  }
  return;
 }
 const lighting=lightingFor(region),origin=snapshot.bounds.slice(0,3);
 const key=JSON.stringify([region.world_uuid,lod.info.revision,lod.info.visibility_revision,origin,
  settings.display_mode,settings.show_grid,settings.show_invisible,settings.show_selection,lighting,
  shaded?iris.shader:null,renderer.domElement.width,renderer.domElement.height,camera.projectionMatrix.elements,placedModels.revision,visualsRevision]);
 if(panorama.key!==null&&panorama.key!==key){panorama.invalidate();requestDraw();}
 const residentReady=!lod.loading&&!volumeQueued;
 const mayOverlap=shaded&&lod.tiles.length>lod.capacity.residentTiles;
 if((residentReady||mayOverlap)&&!panorama.pending&&panorama.key!==key&&(!shaded||iris.presented)){
  const frustum=captureFrustum(camera);
  let candidates=lod.visibleTiles(frustum,origin);
  if(!residentReady&&candidates.length<=lod.capacity.residentTiles)return;
  if(lod.residentRevision!==lod.info.revision||candidates.some(tile=>!lod.hasCurrentTile(tile.key))){
   const frozen=camera.clone();
   if(shaded){
    iris.discardBackground();
    iris.queued=null;
    const worldPoint=point=>point.toArray().map((n,i)=>n+origin[i]);
    const visible=new Set(candidates.map(tile=>tile.key));
    const near=lod.wanted(worldPoint(camera.position),worldPoint(controls.target),frustum,origin,lod.capacity.residentTiles)
     .filter(tile=>visible.delete(tile.key));
    candidates=[...near,...candidates.filter(tile=>visible.has(tile.key))];
   }
   panorama.start(key,(signal,progress)=>shaded?
    composeShadedPanorama({iris,data:{lod,chunks,snapshot,region,lighting,modelGroup:placedModels.group,
     animationTime:now,width:renderer.domElement.width,height:renderer.domElement.height,maxTextureSize:renderer.capabilities.maxTextureSize},
     camera:frozen,candidates,spatialAA:sceneAntialias&&!lighting.low_power,key:irisPreviewKey},signal,progress):
    composePanorama({renderer,scene:captureScene(settings.display_mode,lighting),liveScene:scene,terrain:worldGeometry,
     source:lod,camera:frozen,candidates,origin,supersample:sceneAntialias,now},signal,progress),{shaded});
  }else{
   panorama.key=key;
   $('source-status').textContent='当前视口已完整显示';
  }
 }
 if(panorama.ready){
  const stats=panorama.stats;
  $('render-stats').textContent=stats.tiles+' 图块 · 完整视口';
  $('source-status').textContent='当前视口已完整显示 · '+stats.batches+' 批';
 }else if(panorama.failed){
  $('source-status').textContent='全景补齐失败 · '+panorama.error;
 }else if(panorama.stats.pending){
  const {phase,prepared,visible}=panorama.stats;
  const action={materials:'正在准备全景光影材质',geometry:'正在提交全景光影图块',lighting:'正在绘制完整光影'}[phase]??'正在补齐全景';
  $('source-status').textContent=action+' · '+prepared+' / '+visible+' 图块';
 }
}
function restoredSettings(defaults,saved,bounds){
 if(!saved)return defaults;
 const min_y=THREE.MathUtils.clamp(saved.min_y,bounds[1],bounds[4]);
 const max_y=THREE.MathUtils.clamp(saved.max_y,min_y,bounds[4]);
 return {...defaults,...saved,min_y,max_y};
}
async function openPanorama(q,current=()=>true,prepared=false){
 if(!q.scene.bounds)throw Error('当前存档中没有可预览的完整三维内容');
 const info=q.scene.occupied_chunks?q.scene:await api('world_scene_info',{preview:true,render_view:true});
 if(!current())return {cancelled:true};
 if(info.revision!==q.scene.revision)throw Error('打开期间存档已变化，请刷新三维视图');
 ui.rememberView();
 const b=q.scene.bounds,compatible=lod.info?.world_uuid===q.scene.world_uuid&&lod.info.revision===info.revision;
 const sameWorld=compatible&&lod.residentRevision===info.revision&&lod.meshes.size>0;
 const next={id:'world-scene',view_id:q.view_id,panorama:true,transient:true,label:q.label??'全景三维',bounds:b,loaded_bounds:b,
  source:'saved_anvil_volume',world:q.scene.world,world_uuid:q.scene.world_uuid,world_revision:q.scene.revision,environment_revision:q.scene.environment_revision,day_time:q.scene.day_time,dimension:q.scene.dimension,minecraft:q.scene.minecraft};
 const saved=ui.storedView(next);
 const config=restoredSettings({min_y:b[1],max_y:b[4],show_selection:false,show_grid:false,show_plans:false,
  show_invisible:settings.show_invisible??false,display_mode:'scene'},saved?.view,b);
 const marker=await invisibleMap(config.show_invisible);
 if(!current())return {cancelled:true};
 const keepLocal=residentGeometry?.snapshot.uuid===q.scene.world_uuid;
 clearDocument({keepWorld:compatible,keepLocal});
 fly=true;
 snapshot={bounds:b,blocks:{}};
 region=next;
 lod.rebase(b.slice(0,3),null);
 lod.enabled=true;showGeometry(worldGeometry,true);
 settings=config;
 macro.showDetail();
 atmosphere();
 void lod.initialize(info);
 lod.setShowInvisible(!!config.show_invisible,marker);
 if(!applySceneCamera(q.camera??saved?.camera??q.scene.initial_camera))frame('isometric');
 ui.setRegion(region);ui.setViewFields(settings);ui.toolChanged('orbit');
 $('source-state').textContent='存档全景三维';
 $('source-status').textContent='完整模型与贴图 · 自由相机';
 $('object-summary').textContent=info.occupied_chunks.length+(info.preview_index?' 个候选区块 · 相机周围优先加载':' 个有内容区块 · 全部使用方块模型与贴图')+'\n自由移动观察，双击表面进入方块编辑';
 ui.setLimits(q.scene.limits);
 panoramaInfo=info;
 if(refreshWholeScene()){
  cameraMode();
  return {world_uuid:region.world_uuid,world_revision:q.scene.revision,view_id:region.view_id,representation:'minecraft_block_models',tiles:0,whole:true};
 }
 if(prepared){
  volumeQueued=true;
  refineVolumeIndex(info);
  requestDraw();
  return {world_uuid:region.world_uuid,world_revision:q.scene.revision,view_id:region.view_id,representation:'minecraft_block_models',tiles:lod.meshes.size};
 }
 if(info.progressive_loading&&!sameWorld){
  await updateWorldVolume(lod.capacity.initialTiles);
  volumeQueued=true;
 }else await updateWorldVolume();
 if(!current())return {cancelled:true};
 refineVolumeIndex(info);
 cameraMode();
 ui.say(info.progressive_loading&&!sameWorld?'附近区块已就绪 · 其余区块继续加载':'实景已就绪 · WASD 移动，右键转头，空格上升，Q/C 下降');
 return {world_uuid:region.world_uuid,world_revision:q.scene.revision,view_id:region.view_id,representation:'minecraft_block_models',tiles:lod.meshes.size};
}
let captureAnimationTime=0;
function captureScene(displayMode,lighting){
 const result=new THREE.Scene();
 result.background=new THREE.Color();
 const hemisphere=skyLight.clone(),light=sun.clone();
 applySceneLighting(result,hemisphere,light,lighting.day_time,displayMode,lighting.night_vision,lighting.dimension,lighting.minecraft);
 result.add(hemisphere,light,light.target);
 return result;
}
async function captureScope(callback){
 const previous=controls.enabled;
 const cleanup=[];
 captureAnimationTime=performance.now();
 capturing=true;resetNavigation();controls.enabled=false;
 panorama.invalidate();
 renderer.domElement.setAttribute('aria-busy','true');
 try{await panorama.pending?.task;return await callback(cleanup);}
 finally{
  for(const visuals of cleanup)visuals.dispose();
  controls.enabled=previous;capturing=false;
  renderer.domElement.setAttribute('aria-busy','false');
  requestDraw();requestPlanOverlay();
 }
}
function snapshotHeight(data,x,z){
 const b=data.snapshot.bounds,ix=Math.floor(x),iz=Math.floor(z);
 const local=!data.region.panorama&&ix>=b[0]&&ix<=b[3]&&iz>=b[2]&&iz<=b[5];
 const source=local?b:data.lod.enabled&&data.lod.info?.bounds;
 for(let y=source?.[4]??-65;y>=(source?.[1]??-64);y--){
  const state=local?data.snapshot.blocks[[ix,y,iz].join(',')]:data.captureState?.(ix,y,iz)??data.lod.stateAt(ix,y,iz);
  if(state&&!/^minecraft:(air|cave_air|void_air|barrier|structure_void|light)(\[|$)/.test(state))return y;
 }
 return data.region.surface_y??b[1];
}
async function captureModels(q,data,plans,views,cleanup){
 const library=await api('model_library'),origin=data.snapshot.bounds.slice(0,3);
 const placements=visibleModels(library,plans,data.region.world_uuid,q.min_y,q.max_y);
 const {capture,poses}=await placedModels.capture(data.scene,placements,origin,captureAnimationTime);
 let visuals;
 if(q.display_mode!=='editor'&&canReadVisuals(data.region,data.snapshot)){
  const centers=views.map(view=>view.pose.position);
  const saved=await loadVisuals(data.region,data.snapshot,visualColumns(centers),data.world_revision??data.region.world_revision);
  if(saved.world_uuid!==data.region.world_uuid)throw Error('盔甲架和粒子与截图存档不一致');
  visuals=await buildSavedVisuals(applyVisualSnapshot(saved,data.snapshot),origin,centers,{...q,minecraft:data.snapshot.minecraft??data.region.minecraft});
  cleanup.push(visuals);
  capture.add(visuals.group);
 }
 return {group:capture,revision:library.revision,placements:poses,visuals};
}
async function exportViews(q,data,frozenPlans,views){
 const origin=data.snapshot.bounds;
 const overlay=new PlanningOverlay(document.createElement('div'));
 overlay.update(frozenPlans,q.show_plans,(x,z)=>snapshotHeight(data,x,z),data.key);
 const outdoor=q.display_mode!=='editor'&&usesSkyClock(data.lighting.dimension);
 const shaded=outdoor&&data.lighting.pack&&iris.active,images=[];
 data.chunks.animate(captureAnimationTime);
 data.lod.animate(captureAnimationTime);
 for(const {camera:renderCamera,pose,name} of views){
  data.models?.visuals?.animate(renderCamera,captureAnimationTime);
  const output=shaded?await iris.capture({...data,modelGroup:data.models?.group,lowPower:data.lighting.low_power,manualDayTime:data.lighting.manual,nightVision:data.lighting.night_vision,animationTime:captureAnimationTime,camera:renderCamera,width:q.width,height:q.height}):
   renderCapture(renderer,data.scene,renderCamera,q.width,q.height);
  const canvas=overlay.capture(output,renderCamera,origin);
  images.push({name,camera:pose,data_url:canvas.toDataURL('image/png')});
 }
 return {images,report:shaded?iris.report:undefined};
}
async function exportPanoramaBatches(q,data,plans,views,entries,batches){
 const {scene,lod:staged,snapshot:{bounds}}=data,origin=bounds.slice(0,3);
 const targets=views.map(view=>{
  const buffer=new THREE.WebGLRenderTarget(q.width,q.height);
  buffer.texture.colorSpace=THREE.SRGBColorSpace;
  return {...view,buffer};
 });
 const yieldFrame=()=>globalThis.scheduler?.yield?.()??new Promise(resolve=>setTimeout(resolve,0));
 try{
  staged.animate(captureAnimationTime);
  let first=true;
  for(const batch of batches){
   await staged.withCaptureBatch(batch,origin,()=>{
    for(const target of targets){
     if(first)data.models.visuals?.animate(target.camera,captureAnimationTime);
     paintCaptureBatch(renderer,scene,[target],first);
    }
   },'opaque');
   data.models.group.visible=false;
   first=false;
   await yieldFrame();
  }
  for(const view of targets){
   const distance=({tile:{x,z}})=>Math.hypot(x*32+16-view.pose.position[0],z*32+16-view.pose.position[2]);
   const layers=entries.filter(({profile})=>profile.materials.some(material=>material.transparent)||q.show_invisible)
    .sort((a,b)=>distance(b)-distance(a));
   for(const batch of staged.captureBatches(layers)){
    await staged.withCaptureBatch(batch,origin,()=>paintCaptureBatch(renderer,scene,[view],false),'transparent');
    await yieldFrame();
   }
  }
  const overlay=new PlanningOverlay(document.createElement('div'));
  overlay.update(plans,q.show_plans,(x,z)=>snapshotHeight(data,x,z),data.key);
  return {images:targets.map(({name,pose,camera,buffer})=>({name,camera:pose,
   data_url:overlay.capture(readCapture(renderer,buffer),camera,origin).toDataURL('image/png')}))};
 }finally{
  for(const {buffer} of targets)buffer.dispose();
 }
}
async function exportIrisPanoramaBatches(q,data,plans,views,batches){
 const {canvases,report}=await iris.captureBatched({...data,modelGroup:data.models?.group,animationTime:captureAnimationTime,
  width:q.width,height:q.height},batches,views,(current,total)=>ui.say('正在准备全景光影图块 · '+current+' / '+total));
 const overlay=new PlanningOverlay(document.createElement('div')),origin=data.snapshot.bounds;
 overlay.update(plans,q.show_plans,(x,z)=>snapshotHeight(data,x,z),data.key);
 const images=views.map(({name,pose,camera},i)=>({name,camera:pose,
  data_url:overlay.capture(canvases[i],camera,origin).toDataURL('image/png')}));
 return {images,report};
}
async function capturePanorama(q,lighting=lightingFor(q.scene)){
 const current=q.current_view?sceneView():null;
 if(current?.mode==='map'||current?.mode==='empty')throw Error('请先打开三维场景，或指定截图相机');
 if(current&&region?.draft_id)throw Error('当前为草稿预览，请使用方案的 capture_views');
 return captureScope(async cleanup=>{
  const plans=await api('planning_state');
  if(plans.revision!==q.planning_revision)throw Error('规划已变化，请重新截图');
  if(whole.active&&whole.job.source.revision===q.scene.revision&&!q.show_plans&&!q.show_invisible){
   const poses=current?[{...current,name:'当前实景'}]:q.views?.length?q.views:q.angles.map(name=>({name}));
   return whole.capture(q,poses,lighting,plans);
  }
  if(!q.scene.occupied_chunks){
   const scene=await api('world_scene_info',{render_view:true});
   if(scene.revision!==q.scene.revision)throw Error('存档已变化，请刷新实景');
   q={...q,scene};
  }
  const bounds=q.scene.bounds,scene=captureScene(q.display_mode??'scene',lighting);
  const staged=new TexturedWorld(scene,api,compiledParts,undefined,chooseVariantGroups);
  staged.setCapacity(lod.capacity);
  const placed={...q.scene,id:'capture-world',panorama:true,loaded_bounds:bounds};
  const snap={bounds,blocks:{}};
  const requested=current?[{...current,name:'当前实景'}]:q.views?.length?q.views:q.angles.map(name=>({name}));
  const views=requested.map(spec=>({...captureCamera(q.width,q.height,bounds,q.focus??bounds,spec),name:spec.name}));
  try{
   staged.reuseCaptureTiles(lod,q.scene.revision);
   await staged.initialize(q.scene);
   if(q.show_invisible){
    const marker=invisibleMarkerMaterial();await awaitTextures([marker]);staged.setShowInvisible(true,marker.map);
   }
   staged.enabled=true;
   const shaded=lighting.pack&&iris.active&&q.display_mode!=='editor'&&usesSkyClock(lighting.dimension);
   const origin=bounds.slice(0,3),entries=await staged.prepareCapture(origin,views.map(v=>captureFrustum(v.camera)));
   const data={scene,lod:staged,chunks,snapshot:snap,region:placed,key:'export:'+q.scene.revision,lighting};
   data.models=await captureModels(q,data,plans,views,cleanup);
   let placementVertices=0;
   if(shaded)data.models.group.traverseVisible(node=>{if(node.isMesh)placementVertices+=node.geometry.index?.count??node.geometry.attributes.position.count;});
   const vertexLimit=Math.min(nativeTerrainLimit,staged.capacity.maxVertices);
   const batches=[...staged.captureBatches(entries,shaded?{maxVertices:vertexLimit,maxTiles:Math.min(irisCaptureTileLimit,staged.capacity.residentTiles)}:undefined)];
   const streamed=shaded&&(batches.length>1||entries.reduce((n,entry)=>n+entry.profile.vertices,placementVertices)>vertexLimit);
   if(streamed)data.captureState=staged.captureState(entries);
   const {images,report}=streamed
    ?await exportIrisPanoramaBatches(q,data,plans,views,batches)
    :batches.length<=1
     ?await staged.withCaptureBatch(batches[0]??[],origin,()=>exportViews(q,data,plans,views))
     :await exportPanoramaBatches(q,data,plans,views,entries,batches);
   const evidence=staged.evidence(true,entries.map(({tile})=>tile));
   for(const image of images)image.camera.tiles=evidence.tiles.map(t=>({x:t.x,z:t.z,detail:'full',revision:t.revision}));
   return {images,world_uuid:q.scene.world_uuid,world_revision:q.scene.revision,bounds,
    planning_revision:plans.revision,planning_snapshot:plans,
    view:{iris:report,lighting,panoramic:true,includes_background:true,capture_batches:batches.length,show_plans:q.show_plans,show_invisible:!!q.show_invisible},
    scene_geometry:{...evidence,world_uuid:q.scene.world_uuid,model_library_revision:data.models.revision,model_placements:data.models.placements,
     saved_visuals:data.models.visuals?.summary},source:'saved_anvil_textured_render',created_at:new Date().toISOString(),minecraft_client_screenshot:false};
  }finally{staged.clear();staged.markerMaterial.dispose();}
 });
}
async function display(q,acceptsView=()=>true){
 if(!acceptsView()||!macro.acceptsDetail(q.navigation_id))return {cancelled:true};
 ui.rememberView();
 const oldRegion=region,saved=q.region.view_id?ui.storedView(q.region):ui.restoringView(q.region),visibilityOnly=!!q.expected_region_id;
 const current=()=>acceptsView()&&region===oldRegion&&macro.acceptsDetail(q.navigation_id)&&(!visibilityOnly||!macro.active&&
  (q.region.source!=='saved_anvil_detail'||macro.matchesConstruction(q.region)));
 if(!current())return {cancelled:true};
 const oldCamera=snapshot&&region?.world_uuid===q.region.world_uuid&&q.region.keep_camera?sceneView():null;
 const bounds=q.snapshot.bounds,construction=Number.isInteger(q.region.construction_y),edit=q.region.preview_mode==='diff';
 const defaults={min_y:bounds[1],max_y:bounds[4],show_selection:edit?$('outline').checked:false,
  show_grid:construction||(edit&&$('grid').checked),show_plans:construction||!!q.region.detail_for_plan_id,
  show_invisible:settings.show_invisible??false,display_mode:edit||construction?'editor':'scene'};
 const retainingView=visibilityOnly||!!oldCamera?.position;
 const remembered=retainingView?settings:saved?.view;
 const previousMode=retainingView?oldRegion?.preview_mode:saved?.region.preview_mode;
 const config=restoredSettings(defaults,remembered&&previousMode!==q.region.preview_mode?
  {...remembered,display_mode:defaults.display_mode}:remembered,bounds);
 const marker=await invisibleMap(config.show_invisible);
 const meshUpdate=await renderScene(q.snapshot,q.region,config,{incomingDelta:q.snapshot_delta,visibilityOnly,current,commit(){
  if(blockOutline&&(region?.snapshot_hash!==q.region.snapshot_hash||region?.view_id!==q.region.view_id||region?.draft_id!==q.region.draft_id)){
   scene.remove(blockOutline);blockOutline.geometry.dispose();blockOutline.material.dispose();blockOutline=null;
  }
  snapshot=q.snapshot;region=q.region;settings=config;pendingView=undefined;
  macro.showDetail();
  corner=null;
  if(grid){scene.remove(grid);grid.geometry.dispose();grid.material.dispose();}
  const width=bounds[3]-bounds[0]+1,depth=bounds[5]-bounds[2]+1;
  const size=construction?Math.max(width,depth):Math.ceil(Math.max(width,depth)*2/16)*16;
  grid=new THREE.GridHelper(size,size,0x557f83,0x304952);
  grid.position.set(Math.floor(width/2),construction?region.construction_y-bounds[1]-.002:-.03,Math.floor(depth/2));scene.add(grid);
  if(!applySceneCamera(q.camera??(oldCamera?.position?oldCamera:saved?.camera)))frame();
  showGeometry(localGeometry,true);
  const compatible=lod.info?.world_uuid===region.world_uuid&&(!region.world_revision||lod.info.revision===region.world_revision);
  if(!compatible||!region.transient&&residentGeometry.vertices+lod.loadedCost>lod.capacity.maxVertices)lod.clear();
  lod.enabled=!!region.transient&&!region.pristine_void;showGeometry(worldGeometry,lod.enabled);
  if(lod.enabled)lod.rebase(bounds.slice(0,3),bounds);
  else if(lod.loading)lod.cancelUpdate();
  lod.setShowInvisible(!!config.show_invisible,marker);
 }});
 if(!meshUpdate)return {cancelled:true};
 ui.setRegion(region);ui.setViewFields(settings);ui.toolChanged(tool);cameraMode();
 macro.completeDetail(q.navigation_id);
 if(lod.enabled){
  const owner=region;
  preparingVolumeFor=owner;
  const readIndex=lod.info?.world_uuid!==owner.world_uuid||!lod.info||owner.world_revision&&lod.info.revision!==owner.world_revision||owner.environment_revision&&lod.info.environment_revision!==owner.environment_revision||
   (owner.construction_visibility??'')!==(lod.info.visibility_revision??'');
  const ready=readIndex?api('world_scene_info',{preview:true,render_view:true}):Promise.resolve(lod.info);
  ready.then(async info=>{
   if(region!==owner)return;
   if(readIndex)await lod.initialize(info);
   if(region!==owner)return;
   await updateWorldVolume(info.preview_index&&!lod.meshes.size?lod.capacity.initialTiles:undefined);
   if(info.preview_index&&lod.info?.revision===info.revision)refineVolumeIndex(info);
  }).catch(error=>ui.say(String(error))).finally(()=>{if(preparingVolumeFor===owner)preparingVolumeFor=undefined;});
 }
 return {...described(),geometry_reused:meshUpdate?.mode==='reused',local_geometry_builds:geometryBuilds,local_mesh_update:meshUpdate};
}
async function presentTabView(prepared,current){
 await initialModRenderers;
 while(capturing&&current())await new Promise(resolve=>setTimeout(resolve,20));
 if(!current())return {cancelled:true};
 if(prepared.kind==='world_scene')return openPanorama(prepared,current,true);
 return display(prepared,current);
}
async function captures(q){
 const lighting=lightingFor(q.region);
 return captureScope(async cleanup=>{
  const r=q.region,snap=q.snapshot,origin=snap.bounds.slice(0,3);
  const scene=captureScene(q.display_mode,lighting),staged=new TexturedWorld(scene,api,compiledParts,undefined,chooseVariantGroups);
  staged.setCapacity(lod.capacity);
  const localChunks=new ChunkRenderer(scene,(s,o)=>parts(s,{...o,minecraft:snap.minecraft},!!q.show_invisible),origin);
  const helpers=[];
  try{
   const states=new Set([...Object.values(snap.blocks),...Object.values(snap.context_blocks??{})]);
   const opaqueStates=new Set();
   await Promise.all([...states].map(async state=>{if(await opaqueModel(state,snap.minecraft))opaqueStates.add(state);}));
   localChunks.reset(makeIndex(snap,1,{cull:true,opaqueStates}),q.max_y,q.min_y);
   const b=snap.bounds;
   await localChunks.update((b[0]+b[3]+1)/2,(b[2]+b[5]+1)/2,256,256,{prepare:awaitTextures,chooseVariants:chooseVariantGroups,minecraft:snap.minecraft});
   if(q.show_selection){
    const bounds=r.bounds,box=new THREE.BoxGeometry(...origin.map((_,i)=>bounds[i+3]-bounds[i]+1));
    const edges=new THREE.EdgesGeometry(box);box.dispose();
    const outline=new THREE.LineSegments(edges,new THREE.LineBasicMaterial({color:0x35e9f7,depthTest:false}));
    outline.position.set(...origin.map((n,i)=>(bounds[i]+bounds[i+3]+1)/2-n));
    scene.add(outline);helpers.push(outline);
   }
   if(q.show_grid){
    const size=Math.ceil(Math.max(b[3]-b[0]+1,b[5]-b[2]+1)*2/16)*16;
    const grid=new THREE.GridHelper(size,size,0x3b4554,0x282e38);
    grid.position.set(Math.floor((b[3]-b[0]+1)/2),-.03,Math.floor((b[5]-b[2]+1)/2));
    scene.add(grid);helpers.push(grid);
   }
   const focus=[...r.bounds];
   focus[1]=Math.max(focus[1],q.min_y);focus[4]=Math.max(focus[1],Math.min(focus[4],q.max_y));
   const requested=q.views?.length?q.views:q.angles.map(name=>({name}));
   const views=requested.map(spec=>({...captureCamera(q.width,q.height,origin,focus,spec),name:spec.name}));
   const plans=await api('planning_state');
   const environment=await api('world_scene_info');
   const data={scene,lod:staged,chunks:localChunks,snapshot:snap,region:r,lighting,
    key:'capture:'+r.snapshot_hash+':'+q.min_y+':'+q.max_y+':'+q.show_invisible,
    world_revision:environment.revision,environment_revision:environment.environment_revision};
   data.models=await captureModels(q,data,plans,views,cleanup);
   const {images,report}=await exportViews(q,data,plans,views);
   return {region_id:r.id,snapshot_hash:r.snapshot_hash,bounds:r.bounds,loaded_bounds:b,positions:Object.keys(snap.blocks).length,
    unknown_chunks:r.unknown_chunks??[],unsupported_states:[...states].filter(s=>unsupported.has(s)),far_terrain_included:false,world_uuid:r.world_uuid,images,
    view:{iris:report,lighting,min_y:q.min_y,max_y:q.max_y,show_selection:q.show_selection,show_grid:!!q.show_grid,show_plans:!!q.show_plans,display_mode:q.display_mode??'scene'},
    planning_revision:q.show_plans?plans.revision:undefined,draft_id:r.draft_id,draft_revision:r.draft_revision,preview_mode:r.preview_mode,
    model_library_revision:data.models.revision,model_placements:data.models.placements,saved_visuals:data.models.visuals?.summary,
    created_at:new Date().toISOString(),source:report?'workbench_iris_render':'workbench_webgl_render',minecraft_client_screenshot:false};
  }finally{
   localChunks.reset({chunks:[]},319);
   for(const helper of helpers){helper.geometry.dispose();helper.material.dispose();}
   staged.markerMaterial.dispose();
  }
 });
}
async function captureViewport(q){
 if(macro.active||!snapshot)throw Error('当前为地图，请使用地图截图');
 const r=region,snap=snapshot,viewSettings={...settings},pose=sceneView(),lighting=lightingFor(r);
 if(r.panorama){
  const [world,plans]=await Promise.all([api('world_scene_info',{render_view:true,summary_only:whole.active}),api('planning_state')]);
  if(region!==r||world.revision!==r.world_revision)throw Error('场景或存档已变化，请刷新后截图');
  return capturePanorama({...q,...viewSettings,scene:world,planning_revision:plans.revision,
   views:[{...pose,name:'当前完整实景'}]},lighting);
 }
 return captureScope(async cleanup=>{
  await renderQueue;
  if(lod.loading)await lod.loading;
  const plans=await api('planning_state');
  const viewCamera=captureCamera(q.width,q.height,snap.bounds,r.bounds,pose);
  applySceneLighting(scene,skyLight,sun,lighting.day_time,viewSettings.display_mode,lighting.night_vision,lighting.dimension,lighting.minecraft);drawnLighting=undefined;
  const data={scene,lod,chunks,snapshot:snap,region:r,key:sceneKey(),lighting};
  data.models=await captureModels(viewSettings,data,plans,[viewCamera],cleanup);
  placedModels.showLive(false);
  let images,report;
  try{({images,report}=await exportViews({...q,...viewSettings},data,plans,[{...viewCamera,name:'当前完整实景'}]));}
  finally{data.models.group.removeFromParent();placedModels.showLive(true);}
  return {images,region_id:r.panorama?undefined:r.id,snapshot_hash:r.snapshot_hash,world_uuid:r.world_uuid,world_revision:lod.enabled?lod.info?.revision:r.world_revision,
   bounds:snap.bounds,draft_id:r.draft_id,draft_revision:r.draft_revision,preview_mode:r.preview_mode,
   view:{...viewSettings,iris:report,lighting,includes_background:lod.enabled&&!!lod.meshes.size},planning_snapshot:plans,
   scene_geometry:{...(lod.enabled&&lod.atlas?lod.evidence():{tiles:[],models:{}}),representation:'minecraft_block_models_composite',
    model_library_revision:data.models.revision,model_placements:data.models.placements,saved_visuals:data.models.visuals?.summary,
    local_region:r.panorama?undefined:{id:r.id,snapshot_hash:r.snapshot_hash,bounds:snap.bounds,context_included:!!snap.context_blocks,view:viewSettings}},
   created_at:new Date().toISOString(),source:'workbench_composite_render',minecraft_client_screenshot:false};
 });
}
const nonBlockingRequests=new Set(['scene_view','scene_lighting','scene_options','render_state','check_shader_pack','show','ui_diagnostics','planning_update','models_update','extensions_changed']);
function planningLayoutDiagnostics(){
 const actionIds=['save-plan','delete-plan','plan-detail'];
 const actions=Object.fromEntries(actionIds.map(id=>{
  const button=$(id),rect=button.getBoundingClientRect();
  return [id,{left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,height:rect.height}];
 }));
 return {viewport:[innerWidth,innerHeight],scale:devicePixelRatio,actions,
  heightHelp:$('plan-height-help').textContent,upperPlaceholder:$('plan-max-y').getAttribute('placeholder')};
}
let initialMapPending = !renderRestore;
async function switchProject(id){
 if(switchingProject||reloadingRenderSettings||working||capturing||sceneChanging||ui.busy||modelEditor?.saving)throw Error('请等待当前工程的操作完成后再切换');
 modelEditor?.close();
 switchingProject=true;
 try{
  while(polling)await new Promise(resolve=>setTimeout(resolve,25));
  ui.rememberView();
  await macro.flushView();
  await finishWorkbenchWrites();
  await ui.recovery.flush();
  await (irisPreview.releasing??iris.deactivate());
  const epoch=await invokeProject('switch_project',{id});
  sessionStorage.removeItem('terraweave-render-restore');
  const next=new URL(location.href);
  next.searchParams.set('project_epoch',String(epoch));
  location.replace(next.href);
 }catch(error){
  switchingProject=false;
  irisPreview.restore();
  throw error;
 }
}
function restoreEditorSession(activateLast){
 setTimeout(()=>ui.restoreSession(activateLast).catch(error=>ui.say(String(error))),0);
}
async function poll(){
 if(polling||switchingProject||reloadingRenderSettings)return;polling=true;
 try{
  await initialModRenderers;
  const q=await invokeProject('workbench_poll');
  if (working) return;
  if (!q) {
   if (initialMapPending) {initialMapPending=false;await macro.open().catch(error=>ui.say(String(error)));restoreEditorSession(true);}
   return;
  }
  const initialiseSession=initialMapPending;
  const openOnShow=initialiseSession&&q.kind==='show';
  initialMapPending = false;
  working=true;sceneChanging=!nonBlockingRequests.has(q.kind);let response;
  const epoch=workbenchViewEpoch();
  const current=()=>epoch===workbenchViewEpoch()&&(!q.view_epoch||q.view_epoch===epoch);
  try{
   let result;
   if(['map','world_scene','display','display_cached','display_delta','select','scene_camera','scene_options'].includes(q.kind)&&!current())result={cancelled:true};
   else if(q.kind==='map'){
    result=await macro.open(q.view);
    if(q.view)result.view=macro.getView();
   }
   else if(q.kind==='ui_diagnostics'){const samples=[],pids=[];for(let i=0;i<6;i++){const start=performance.now(),data=await api('ui_snapshot');samples.push(performance.now()-start);pids.push(data.backend_pid);}result={samples_ms:samples,median_ms:[...samples].sort((a,b)=>a-b)[3],worker_processes:[...new Set(pids)]};
    if(q.inspect_layout)result.planning_layout=planningLayoutDiagnostics();
   }
   else if(q.kind==='scene_view')result=sceneView();
   else if(q.kind==='scene_lighting'){
    if(q.lighting){setLighting(q.lighting);persistLighting();}
    result=sceneLightingStatus();
   }
   else if(q.kind==='scene_camera'){
    if(macro.active||!snapshot||!region)throw Error('请先打开三维场景');
    if(q.expected_view_id!==undefined&&q.expected_view_id!==region.view_id)throw Error('当前三维视图已变化');
    const vertical=q.position[0]===q.target[0]&&q.position[2]===q.target[2];
    applySceneCamera({world_uuid:region.world_uuid,position:q.position,target:q.target,mode:q.mode??(fly?'free':'orbit'),up:vertical?[0,0,-1]:[0,1,0]});
    cameraMode();ui.recovery.schedule();result=sceneView();
   }
   else if(q.kind==='scene_options'){
    if(macro.active||!snapshot||!region)throw Error('请先打开三维场景');
    if(q.expected_view_id!==undefined&&q.expected_view_id!==region.view_id)throw Error('当前三维视图已变化');
    const {min_y=settings.min_y,max_y=settings.max_y}=q.options;
    if(region.panorama&&['min_y','max_y','show_grid','show_selection'].some(key=>Object.hasOwn(q.options,key)))throw Error('切层、网格和选区框仅支持局部三维视图');
    if(min_y<snapshot.bounds[1]||max_y>snapshot.bounds[4]||min_y>max_y)throw Error('切层须位于当前局部窗口的高度范围内');
    result=await setView(q.options)?sceneView():{cancelled:true};
   }
   else if(q.kind==='render_state')result={ready:!!appliedRenderSettings,...appliedRenderSettings,error:renderSettingsError,view:sceneView(),lighting:sceneLightingStatus()};
   else if(q.kind==='release_gpu_cache')result=await releaseGpuCache(true);
   else if(q.kind==='check_shader_pack'){
    const pack=await api('iris_pack_source',{shader:q.shader});
    result=await invoke('iris_check_pack',{pack});
   }
   else if(q.kind==='world_scene')result=await openPanorama(q,current);
   else if(q.kind==='capture_scene')result=await capturePanorama(q);
   else if(q.kind==='capture_viewport')result=await captureViewport(q);
   else if(q.kind==='planning_update'){await macro.refresh(await readWorkbenchSnapshot({fresh:true}));result={planning_updated:true};}
   else if(q.kind==='models_update'){const data=await readWorkbenchSnapshot({fresh:true});updateModels(data.models,data.planning);result={models_updated:true};}
   else if(q.kind==='render_settings_changed'){
    if(q.reload_assets===false){await refreshRenderSettings();result={applied:true};}
    else{await ui.recovery.flush();result={reload:true};}
   }
   else if(q.kind==='extensions_changed'){
    if(q.render_changed){await ui.recovery.flush();result={reload:true};}
    else{await ui.refresh();window.dispatchEvent(new Event('workbench-plugins-changed'));result={applied:true};}
   }
   else if(q.kind==='draft_deleted')result=await ui.draftDeleted(q.draft_id);
   else if(q.kind==='capture_map')result=await macro.capture(q);
   else if(q.expected_region_id&&(macro.active||region?.id!==q.expected_region_id))result={cancelled:true};
   else if(q.kind==='display')result=await display(q,current);
   else if(q.kind==='display_cached'){
    const cached=cachedLocalSnapshot(q.region.snapshot_hash);
    if(!macro.acceptsDetail(q.navigation_id))result={cancelled:true};
    else if(!cached)result={cache_miss:true};
    else result={...await display({...q,snapshot:cached},current),snapshot_reused:true};
   }
   else if(q.kind==='display_delta'){
    const delta=q.snapshot_delta;
    if(!macro.acceptsDetail(q.navigation_id))result={cancelled:true};
    else if(!residentGeometry?.hash||residentGeometry.hash!==delta?.from_hash)result={cache_miss:true};
    else result={...await display({...q,snapshot:applySnapshotDelta(residentGeometry.snapshot,delta)},current),snapshot_delta_applied:true};
   }
   else if(q.kind==='select'){
    if(!snapshot||q.region.snapshot_hash!==region.snapshot_hash)throw Error('请先打开对应快照');
    region=q.region;markers();ui.setRegion(region);ui.setViewFields(settings);result=described();
   }else if(q.kind==='capture')result=await captures(q);
   else if(q.kind==='show'){await invoke('workbench_show');if(openOnShow)await macro.open().catch(error=>ui.say(String(error)));else await ui.refresh();result={shown:true,window_state:await invoke('workbench_window_action',{action:'state'})};}
   else throw Error('未知工作台请求');
   response={ok:true,result};
  }catch(e){response={ok:false,error:String(e)};ui.say(String(e));}
  finally{sceneChanging=false;}
  await invokeProject('workbench_complete',{id:q.id,result:response});
  if(q.kind==='release_gpu_cache'&&response.result?.released){location.reload();return;}
  if(response.result?.reload){await reloadRenderSettings(sceneView(),true);return;}
  if(initialiseSession)restoreEditorSession(openOnShow);
  if(!q.expected_region_id&&!ui.painting&&!['scene_view','scene_lighting','scene_options','render_state','check_shader_pack','show','planning_update','models_update','extensions_changed','draft_deleted'].includes(q.kind)&&!response.result?.cache_miss&&!response.result?.cancelled)ui.refresh();
 }catch(e){ui.say('工作台连接错误：'+String(e));}
 finally{polling=false;working=false;}
}
setInterval(()=>{if(working)invoke('workbench_heartbeat').catch(()=>{});else poll();},50);
const ray=new THREE.Raycaster(),mouse=new THREE.Vector2();
const constructionPlane=new THREE.Plane(new THREE.Vector3(0,1,0)),constructionPoint=new THREE.Vector3();
function screenPosition(e){
 const rect=renderer.domElement.getBoundingClientRect();
 return [e.clientX-rect.left,e.clientY-rect.top,rect.width,rect.height];
}
function hit(e,pose=displayedCamera()){
 const [x,y,width,height]=screenPosition(e);
 if(!pose||!width||!height||x<0||x>width||y<0||y>height)return null;
 if(whole.active)return whole.hit([x,y,width,height]);
 mouse.set(x/width*2-1,-y/height*2+1);
 pose.updateMatrixWorld();
 ray.setFromCamera(mouse,pose);
 const worldPoint=intersection=>intersection.point.toArray().map((n,i)=>n+snapshot.bounds[i]);
 const localHit=region.panorama?null:ray.intersectObjects(chunks.meshes(),false)[0];
 const previousFar=ray.far;
 try{
  ray.far=localHit?.distance??Infinity;
  for(const intersection of lod.enabled?ray.intersectObjects(lod.meshList(),false):[]){
   if(localHit&&intersection.distance>=localHit.distance)break;
   const block=lod.hitBlock(intersection);
   const covered=!region.panorama&&block.coordinate.every((n,i)=>n>=snapshot.bounds[i]&&n<=snapshot.bounds[i+3]);
   if(!covered)return {...block,point:worldPoint(intersection),distance:intersection.distance,source:'saved_anvil'};
  }
 }finally{ray.far=previousFar;}
 if(localHit)return {coordinate:localHit.object.userData.ps[localHit.instanceId??0].k.split(',').map(Number),state:localHit.object.userData.s,normal:localHit.face.normal.toArray(),point:worldPoint(localHit),distance:localHit.distance,source:'local_snapshot'};
 if(!Number.isInteger(region.construction_y)||!grid?.visible)return null;
 constructionPlane.constant=snapshot.bounds[1]-region.construction_y;
 if(!ray.ray.intersectPlane(constructionPlane,constructionPoint))return null;
 const point=constructionPoint.toArray().map((n,i)=>n+snapshot.bounds[i]);
 const coordinate=[Math.floor(point[0]),region.construction_y,Math.floor(point[2])];
 if(!coordinate.every((n,i)=>n>=snapshot.bounds[i]&&n<=snapshot.bounds[i+3]))return null;
 return {point,coordinate,state:'minecraft:air',normal:[0,1,0],source:'construction_grid'};
}
let lastHover=0,primaryPointer;
const hover=$('hover');
const paintingTool=()=>tool==='paint'||tool==='erase';
function showVoxelEdits(items,epoch){voxelEdits={items,epoch};requestPlanOverlay();}
const voxelStroke=createVoxelStroke({
 canvas:renderer.domElement,hit,canContinue:brush=>brush.epoch===workbenchViewEpoch()&&paintingTool()&&!!region&&!macro.active&&!capturing,
 options:ui.brushOptions,commit:ui.paintStroke,draw:requestPlanOverlay,report:ui.say
});
function sceneTarget(hit){
 if(!hit)return null;
 return planningPoint(hit.point[0],hit.point[2],{
  height:hit.point[1]+.02,blockY:hit.coordinate[1],snap:getPlanSnap()
 });
}
function cancelSceneDrag(){
 const id=sceneDrag;
 sceneDrag=null;
 sceneSketch.cancelDrag();
 if(id!==null&&renderer.domElement.hasPointerCapture(id))renderer.domElement.releasePointerCapture(id);
}
function clearSceneSketch(){
 cancelSceneDrag();
 scenePointer=null;
 sceneSketch.reset();
 refreshPlanningControls();
 requestPlanOverlay();
}
renderer.domElement.addEventListener('pointermove',async e=>{
 if(voxelStroke.move(e))return;
 if(!region||sceneChanging||capturing||flyLook||modelEditor?.active)return;
 if(planningTool()){
  scenePointer={clientX:e.clientX,clientY:e.clientY};
  requestPlanOverlay(true);
  return;
 }
 const editing=marking||paintingTool();
 if(performance.now()-lastHover<(editing?34:90)||document.body.classList.contains('fullscreen-preview'))return;
 lastHover=performance.now();
 const block=whole.active?await whole.pick(screenPosition(e)):hit(e);
 if(editing){
  voxelHover=block&&(tool!=='erase'||block.source!=='construction_grid')?
   (marking?block.coordinate:voxelEditPosition(block,tool==='erase',e.shiftKey)):null;
  requestPlanOverlay();
 }
 hover.textContent=block?block.coordinate.join(', ')+'\n'+block.state:'';
});
renderer.domElement.addEventListener('pointerleave',()=>{
 hover.textContent='';
 voxelHover=null;
 scenePointer=null;
 sceneSketch.hover(null);
 requestPlanOverlay();
});
renderer.domElement.addEventListener('pointerdown',async e=>{
 if(modelEditor?.active&&e.button===0)return;
 if(e.button===0)primaryPointer={clientX:e.clientX,clientY:e.clientY,timeStamp:e.timeStamp,planning:planningTool()};
 if(e.button!==0||e.altKey||tool==='orbit'||sceneChanging&&!(ui.painting&&paintingTool())||capturing||!region)return;
 const pose=displayedCamera(),h=whole.active?await whole.pick(screenPosition(e)):hit(e,pose);
 if(tool==='select'&&pose&&ui.modelEditingEnabled){
  const placement=placedModels.pickPlacement(ray,h?.distance);
  if(placement){void editPickedModel(placement);return;}
 }
 if(planningTool()){
  if(!pose){ui.say('等待当前视角完成渲染');return;}
  const screen=screenPosition(e),target=sceneTarget(h);
  const handle=planOverlay.handleAt(screen,sceneSketch.handles,pose,snapshot.bounds);
  if(!target&&handle===null){ui.say('请在可见的方块或水面上取点');return;}
  if(sceneSketch.start(target,screen,handle)){
   sceneDrag=e.pointerId;
   renderer.domElement.setPointerCapture(e.pointerId);
  }
  hover.textContent='';
  redrawSketch();
  return;
 }
 if(!h){if(marking||paintingTool())ui.say(pose?'请点击可见的方块表面':'视角画面正在更新，请稍后点击');return;}
 if(marking){
  if(ui.busy){ui.say('请等当前操作完成');return;}
  if(!inVoxelBounds(h.coordinate,snapshot.bounds)){ui.say('角点超出当前局部窗口，请在该处打开三维细化');return;}
  if(!corner){
   corner=h.coordinate;voxelHover=corner;
   ui.say('第一个角点 '+corner.join(', ')+' · 移动鼠标预览范围，再点击第二个角点');
   requestPlanOverlay();return;
  }
  const b=voxelBounds(corner,h.coordinate),pending={bounds:b,epoch:workbenchViewEpoch()};
  corner=null;rangeSelection=pending;requestPlanOverlay();
  ui.saveBounds(b).finally(()=>{if(rangeSelection===pending){rangeSelection=null;requestPlanOverlay();}});
  return;
 }
 if(paintingTool()){voxelStroke.begin(e,h,tool==='erase');return;}
 ui.picked(h.coordinate,h.state,h.appearance??snapshot.block_entities?.[h.coordinate.join()]);
 if(blockOutline){scene.remove(blockOutline);blockOutline.geometry.dispose();blockOutline.material.dispose();}const shape=new THREE.BoxGeometry(1.005,1.005,1.005);blockOutline=new THREE.LineSegments(new THREE.EdgesGeometry(shape),new THREE.LineBasicMaterial({color:0x65acff,depthTest:false}));shape.dispose();blockOutline.position.copy(local(h.coordinate.map(v=>v+.5)));scene.add(blockOutline);requestDraw();
});
renderer.domElement.addEventListener('pointerup',async e=>{
 if(voxelStroke.release(e))return;
 if(sceneDrag!==e.pointerId)return;
 sceneDrag=null;
 const target=region&&!sceneChanging&&!capturing?sceneTarget(whole.active?await whole.pick(screenPosition(e)):hit(e)):null;
 sceneSketch.finish(target,screenPosition(e));
 if(!target)ui.say('请在场景表面放置控制点');
 redrawSketch();
});
for(const event of ['pointercancel','lostpointercapture'])renderer.domElement.addEventListener(event,e=>{
 voxelStroke.interrupt(e);
 if(sceneDrag===e.pointerId){
  cancelSceneDrag();
  redrawSketch();
 }
});
renderer.domElement.addEventListener('pointerdown',e=>{if(voxelStroke.active&&e.button!==0){e.stopImmediatePropagation();e.preventDefault();return;}controls.mouseButtons.LEFT=!modelEditor?.active&&(e.altKey||tool==='orbit')?THREE.MOUSE.ROTATE:null;controls.mouseButtons.RIGHT=e.shiftKey?THREE.MOUSE.PAN:THREE.MOUSE.ROTATE;},true);
renderer.domElement.addEventListener('contextmenu',e=>e.preventDefault());
renderer.domElement.addEventListener('dblclick',async e=>{
 if(modelEditor?.active||planningTool()||primaryPointer?.planning)return;
 if(e.button!==0||!region?.panorama||sceneChanging||capturing)return;
 // Pointer events retain subpixel coordinates on high-DPI displays.
 const recentPointer=primaryPointer&&e.timeStamp-primaryPointer.timeStamp<=500
  &&Math.abs(e.clientX-primaryPointer.clientX)<=1&&Math.abs(e.clientY-primaryPointer.clientY)<=1;
 const pointer=recentPointer?primaryPointer:e;
 const selected=whole.active?await whole.pick(screenPosition(pointer)):hit(pointer);
 if(!selected)return;
 const [x,y,z]=selected.coordinate;
 ui.run(()=>api('browse_world',{x,y,z,view_id:crypto.randomUUID(),plan_id:macro.getSelected()?.id,allow_saved:true}),'正在进入此位置的三维细化…');
});
document.addEventListener('keydown',e=>{
 if(e.defaultPrevented||document.querySelector('dialog[open]'))return;
 if(e.key==='Escape'&&voxelStroke.cancel(true)){e.preventDefault();return;}
 if(!e.target.closest('input,textarea,select,[contenteditable]')&&
  !e.ctrlKey&&!e.metaKey&&!e.altKey&&!capturing&&currentSketch().active&&['Enter','Escape'].includes(e.key)){
  if(e.key==='Enter'&&e.target.closest('button'))return;
  e.preventDefault();
  if(e.key==='Escape')cancelActiveSketch();
  else if(!e.repeat)void savePlanning();
  return;
 }
 if(capturing||ui.loadingDocument||macro.active||e.target.closest('input,textarea,select')||e.ctrlKey||e.metaKey)return;
 heldKeys.add(e.code);
 if(fly&&['KeyW','KeyS','KeyA','KeyD','Space','KeyC'].includes(e.code))e.preventDefault();
 if(e.key==='Escape')ui.toolChanged('select');
});
document.addEventListener('keyup',e=>heldKeys.delete(e.code));
window.addEventListener('blur',()=>{resetNavigation();if(!voxelStroke.preview?.released)voxelStroke.cancel();});
document.addEventListener('visibilitychange',()=>{if(document.hidden)resetNavigation();});
new ResizeObserver(()=>{if(!capturing)resizeViewport();}).observe(view);
for(const button of document.querySelectorAll('[data-display-mode]'))button.onclick=()=>{const edit=button.dataset.displayMode==='editor';$('grid').checked=edit;$('outline').checked=edit;setView({display_mode:button.dataset.displayMode,show_grid:edit,show_selection:edit});};
$('fly-toggle').onclick=()=>{if(capturing)return;resetNavigation();fly=!fly;cameraMode();ui.say(fly?'自由相机已开启 · 右键转头，WASD 移动，空格上升，Q/C 下降，Shift 加速':'环绕相机已开启');};
$('camera-move-switch').onclick=()=>{
 if(!region||macro.active||capturing)return;
 if(!fly)$('fly-toggle').click();
 view.focus({preventScroll:true});
};
renderer.domElement.addEventListener('pointerdown',e=>{if(!capturing&&fly&&(e.button===2||e.button===1)){flyLook={x:e.clientX,y:e.clientY,mode:e.button===1?'pan':'look'};renderer.domElement.setPointerCapture(e.pointerId);}},true);
renderer.domElement.addEventListener('pointermove',e=>{if(capturing||!fly||!flyLook)return;const dx=e.clientX-flyLook.x,dy=e.clientY-flyLook.y;if(flyLook.mode==='pan'){const right=new THREE.Vector3(1,0,0).applyQuaternion(camera.quaternion),up=new THREE.Vector3(0,1,0).applyQuaternion(camera.quaternion),move=right.multiplyScalar(-dx).addScaledVector(up,dy).multiplyScalar(moveSpeed()*.005);camera.position.add(move);controls.target.add(move);}else{const angles=new THREE.Euler().setFromQuaternion(camera.quaternion,'YXZ');angles.y-=dx*.004;angles.x=THREE.MathUtils.clamp(angles.x-dy*.004,-Math.PI/2+.01,Math.PI/2-.01);camera.quaternion.setFromEuler(angles);controls.target.copy(camera.position).add(camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(24));}flyLook={...flyLook,x:e.clientX,y:e.clientY};});for(const event of ['pointerup','pointercancel','lostpointercapture'])renderer.domElement.addEventListener(event,()=>flyLook=null);
renderer.domElement.addEventListener('wheel',e=>{if(macro.active||capturing)return;e.preventDefault();e.stopImmediatePropagation();if(voxelStroke.active)return;const sensitivity=$('wheel-sensitivity').value;if(fly){const move=camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(wheelTravel(e,sensitivity));camera.position.add(move);controls.target.add(move);}else{const offset=camera.position.clone().sub(controls.target),distance=offset.length(),next=THREE.MathUtils.clamp(distance*wheelZoomFactor(e,sensitivity),Math.max(.1,controls.minDistance),controls.maxDistance);if(distance)camera.position.copy(controls.target).addScaledVector(offset,next/distance);}},{capture:true,passive:false});
const walkingKeys=new Set(['KeyW','KeyA','KeyS','KeyD']);
const movementKeys=new Set([...walkingKeys,'KeyQ','KeyC','Space']);
document.addEventListener('keydown',e=>{
 const editing=e.target.closest('input,textarea,select,[contenteditable=true]');
 if(capturing&&!editing){e.preventDefault();e.stopImmediatePropagation();return;}
 if(e.target.closest('#camera-x,#camera-y,#camera-z,#camera-yaw,#camera-pitch')&&e.key==='Enter'){
  e.preventDefault();e.stopImmediatePropagation();$('set-camera-angle').click();return;
 }
 if(capturing||!region||macro.active||editing||e.ctrlKey||e.metaKey||e.altKey||!movementKeys.has(e.code)||
  voxelStroke.active||modelEditor?.dragging||document.querySelector('dialog[open]'))return;
 if(!fly){
  if(walkingKeys.has(e.code))showCameraMoveHint();
  return;
 }
 heldKeys.add(e.code);e.preventDefault();e.stopImmediatePropagation();
},true);
$('set-camera-angle').onclick=()=>{if(!region||capturing)return;resetNavigation();const values=cameraFields.map(id=>{const value=cameraDraft.has(id)?cameraDraft.get(id):$(id).value;return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())?Number(value):NaN;});if(!values.every(Number.isFinite)){ui.say('相机坐标和角度必须为有效数字');return;}const yaw=THREE.MathUtils.degToRad(values[3]),pitch=THREE.MathUtils.degToRad(THREE.MathUtils.clamp(values[4],-89.9,89.9)),direction=new THREE.Vector3(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),-Math.cos(yaw)*Math.cos(pitch));controls.update();camera.position.copy(local(values.slice(0,3)));controls.target.copy(camera.position).addScaledVector(direction,24);camera.up.set(0,1,0);camera.lookAt(controls.target);syncCameraFields(true);ui.say('已应用相机位置与朝向');};
function surfaceHeight(x,z){
 const bounds=snapshot?.bounds;
 if(!region||!bounds)return null;
 const ix=Math.floor(x),iz=Math.floor(z);
 const isLocal=!region.panorama&&ix>=bounds[0]&&ix<=bounds[3]&&iz>=bounds[2]&&iz<=bounds[5];
 const limits=isLocal?bounds:lod.enabled&&lod.info?.bounds;
 if(!limits)return null;
 for(let y=limits[4];y>=limits[1];y--){
  const block=isLocal?snapshot.blocks[[ix,y,iz].join(',')]:lod.stateAt(ix,y,iz);
  if(block&&!/^minecraft:(air|cave_air|void_air|barrier|structure_void|light)(\[|$)/.test(block))return y;
 }
 return null;
}
function updatePlanningOverlay(){
 const bounds=snapshot?.bounds;
 const key=[region?.id,geometryBuilds,lod.signature,lod.meshes.size].join(':');
 const height=(x,z)=>surfaceHeight(x,z)??region.surface_y??bounds[1];
 if(planOverlay.update(macro.getState(),!!bounds&&settings.show_plans,height,key))requestPlanOverlay();
}
function drawPlanningOverlay(){
 const pose=displayedCamera();
 const y=coordinatePin?.height??(coordinatePin?surfaceHeight(coordinatePin.x,coordinatePin.z):null);
 const pin=y===null?null:{...coordinatePin,height:coordinatePin.height??y+1.02,blockY:coordinatePin.blockY??y};
 const epoch=workbenchViewEpoch(),boxes=[];
 if(region&&!region.panorama&&settings.show_selection&&usesIris())boxes.push({bounds:region.bounds,color:'#35e9f7'});
 if(rangeSelection?.epoch===epoch)boxes.push({bounds:rangeSelection.bounds,color:'#a8eaff',dashed:true});
 else if(marking&&(corner||voxelHover)){
  const first=corner??voxelHover,last=inVoxelBounds(voxelHover??first,snapshot?.bounds)?(voxelHover??first):first;
  if(inVoxelBounds(first,snapshot?.bounds))boxes.push({bounds:voxelBounds(first,last),color:'#a8eaff',dashed:true});
 }
 const voxelColor=erase=>erase?'#ffa38f':'#9aeac4';
 const stroke=voxelStroke.preview;
 if(!stroke&&paintingTool()&&voxelHover)boxes.push({bounds:voxelBounds(voxelHover,voxelHover),color:voxelColor(tool==='erase'),dashed:true});
 if(voxelEdits?.epoch===epoch)for(const {point,erase} of voxelEdits.items)boxes.push({bounds:voxelBounds(point,point),color:voxelColor(erase)});
 if(stroke?.brush.epoch===epoch)for(const point of stroke.points.values())boxes.push({bounds:voxelBounds(point,point),color:voxelColor(stroke.brush.erase)});
 planOverlay.draw(pose,snapshot?.bounds,sceneSketch.preview(),sceneSketch.cursor,pin,boxes);
}
async function updatePlanningTarget(now){
 if(!planTargetDirty||now-lastPlanHover<30)return;
 planTargetDirty=false;
 lastPlanHover=now;
 const pointer=scenePointer,owner=region;
 const block=sceneSketch.active&&pointer&&region&&!flyLook&&!sceneChanging?
  (whole.active?await whole.pick(screenPosition(pointer)):hit(pointer)):null;
 if(owner!==region||pointer!==scenePointer)return;
 sceneSketch.hover(sceneTarget(block));
 refreshPlanningControls();
 requestPlanOverlay();
}
let lastSessionPersist=0,lastLowPowerDecorationFrame=-Infinity;
renderer.setAnimationLoop(()=>{
 const now=performance.now(),delta=Math.min(.1,(now-lastFrame)/1000);lastFrame=now;
 if(capturing||macro.active){if(panorama.key!==null)panorama.invalidate();return;}
 if(fly&&region&&!voxelStroke.active&&heldKeys.size){const direction=camera.getWorldDirection(new THREE.Vector3()),side=new THREE.Vector3().crossVectors(direction,camera.up).normalize(),move=new THREE.Vector3(),speed=delta*moveSpeed()*(heldKeys.has('ShiftLeft')||heldKeys.has('ShiftRight')?4:1);if(heldKeys.has('KeyW'))move.add(direction);if(heldKeys.has('KeyS'))move.sub(direction);if(heldKeys.has('KeyD'))move.add(side);if(heldKeys.has('KeyA'))move.sub(side);if(heldKeys.has('Space'))move.y++;if(heldKeys.has('KeyC')||heldKeys.has('KeyQ'))move.y--;if(move.lengthSq())move.normalize().multiplyScalar(speed);camera.position.add(move);controls.target.add(move);}
 if(!fly)controls.update();
 updatePlanningOverlay();
 const cameraChanged=drawnPosition.distanceToSquared(camera.position)>1e-12||1-Math.abs(drawnRotation.dot(camera.quaternion))>1e-12;
 if(cameraChanged)lastCameraMove=now;
 if(cameraChanged||needsDraw)updateViewportDepth();
 const shaded=usesIris(),lowPower=shaded&&previewLighting.low_power;
 const largePanorama=region?.panorama&&lod.meshes.size>0&&
  (lod.tiles.length>lod.capacity.residentTiles||lod.budgetLimited);
 if(cameraChanged&&largePanorama&&lod.loading){lod.cancelUpdate();volumeQueued=true;}
 const spatialAA=settings.display_mode==='scene';
 if(spatialAA!==sceneAntialias){sceneAntialias=spatialAA;requestDraw();}
 const animate=!lowPower||needsDraw;
 const lowPowerDecoration=lowPower&&!animate&&now-lastLowPowerDecorationFrame>=125;
 if(lowPowerDecoration)lastLowPowerDecorationFrame=now;
 const localAnimation=(animate||lowPowerDecoration)&&!!localGeometry.parent&&chunks.animate(now,animate);
 const sceneAnimation=(animate||lowPowerDecoration)&&lod.animate(now,animate),modelAnimation=animate&&placedModels.animate(now);
 const visualAnimation=settings.display_mode==='scene'&&(worldVisuals?.summary.particles>0||worldVisuals?.summary.captives>0)&&now-lastVisualFrame>=(lowPower?125:50);
 if(visualAnimation||cameraChanged&&worldVisuals){worldVisuals.animate(camera,now);if(visualAnimation)lastVisualFrame=now;}
 if(cameraChanged&&region&&now-lastSessionPersist>350){lastSessionPersist=now;ui.recovery.schedule();}
 if(refreshWholeScene(shaded)){
  whole.update(camera,controls.target,renderer,lightingFor(region));
 }else{
  schedulePanorama(now,cameraChanged,shaded);
  scheduleVolumeRefresh(now,cameraChanged,lowPower&&!!iris.presented||largePanorama);
 }
 if(needsDraw||cameraChanged||localAnimation||sceneAnimation||modelAnimation||visualAnimation){
  if(!needsDraw&&!cameraChanged&&(localAnimation&&chunks.texturesChanged||sceneAnimation&&lod.texturesChanged))textureAnimationFrames++;
  requestPlanOverlay(!usesIris());
  drawViewport();
  viewportFrames++;
  drawnPosition.copy(camera.position);
  drawnRotation.copy(camera.quaternion);
  needsDraw=false;
  needsCameraSync=true;
 }else if(shaded&&!lowPower&&!panorama.ready&&!panorama.pending?.shaded&&iris.shouldAnimate(now)){drawViewport();viewportFrames++;}
 updatePlanningTarget(now);
 if(planOverlayDirty){planOverlayDirty=false;drawPlanningOverlay();}
 if(needsCameraSync&&now-lastAngles>250){lastAngles=now;syncCameraFields();needsCameraSync=false;}
});
refreshRenderSettings().catch(error=>{renderSettingsError=String(error);});
const initialModRenderers=callWorkbench('workbench_render_plugins').then(loadModRenderers).catch(error=>ui.say(String(error)));
if(renderRestore){
 sessionStorage.removeItem('terraweave-render-restore');
 const pose=renderRestore;
 (async()=>{
  await initialModRenderers;
  if(pose.mode==='map'||pose.mode==='empty')return macro.open(pose.view);
  if(pose.panoramic)await api('open_world_scene',{view_id:pose.view_id,label:pose.label});
  else if(pose.region_id)await api('open_region',{region_id:pose.region_id});
  applySceneCamera(pose);requestDraw();
 })().then(()=>{if(pose.gpu_cache_released)ui.say('显卡缓存已释放 · 再次打开三维时重新加载');})
    .catch(error=>ui.say(String(error))).finally(()=>restoreEditorSession(false));
}
