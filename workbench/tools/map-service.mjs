import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createHash} from 'node:crypto';
import {worldIndex,surfaceTile,sampleSurface,savedWorldCamera,readSurfaceChunk} from './world-surface.mjs';
import {recommendSites,terrainColumn} from './build-sites.mjs';
import {constructionWindowKey,planBounds,planningFocusY} from './planning-core.mjs';
import {cachedVolumeSceneInfo,volumeSceneInfo,volumeTile} from './world-volume.mjs';
import {modelTile} from './world-models.mjs';
import {projectConstructionSnapshot,savedChunkReader,savedDetailSnapshot} from './render-context.mjs';
import {constructionView} from './construction-view.mjs';
import {readWorldVisuals} from './world-visuals.mjs';

// The compressed volume is immutable: updates publish by rename. Captures of
// one revision can therefore share its bytes without keeping a live reference
// to a mutable world or duplicating the entire save for every image.
export function freezeWholeScene(root,folder,geometry){
 if(geometry?.representation!=='minecraft_block_models_whole')return;
 const file=path.join(root,'volume-cache','full-scene.bin'),name='full-scene.bin';
 const target=path.join(folder,name);
 try{
  try{fs.linkSync(file,target);}catch(err){
   if(!['EXDEV','EPERM','ENOTSUP','EMLINK'].includes(err.code))throw err;
   fs.copyFileSync(file,target,fs.constants.COPYFILE_EXCL);
  }
  const fd=fs.openSync(target,'r'),header=Buffer.alloc(72);
  try{fs.readSync(fd,header,0,72,0);}finally{fs.closeSync(fd);}
  if(header.toString('ascii')!=='TWFULL03'+geometry.revision)throw Error('截图期间存档已变化');
  geometry.volume_file=name;
 }catch(error){
  if(error.code!=='ENOENT')throw error;
  geometry.volume_unavailable=true;
 }
}

const n={type:'number'},i={type:'integer'},id={type:'string'},schema=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const camera=schema({x:n,z:n,scale:n,rotation:n,slice_y:{type:['integer','null']}},['x','z','scale','rotation']);
const xyz={type:'array',items:n,minItems:3,maxItems:3};
const toggle={type:'boolean'},sceneOptions={display_mode:{type:'string',enum:['scene','editor']},min_y:i,max_y:i,
 show_plans:toggle,show_invisible:toggle,show_grid:toggle,show_selection:toggle};
export const desktopCaptureTimeout=420000;
export const MAP_TOOLS=[
 {name:'world_map_info',agent:true,description:'Read generated world extent and terrain source for the whole map, independent of local block windows.',inputSchema:schema({}),annotations:{readOnlyHint:true}},
 {name:'world_map_tile',description:'Read a saved-world surface tile or horizontal Y slice. Pass its visibility_key from world_map_info to include construction visibility. A whole-view visibility_revision is also supported.',inputSchema:schema({x:i,z:i,level:i,slice_y:i,world_revision:id,visibility_revision:id,visibility_key:id},['x','z','level']),annotations:{readOnlyHint:true}},
 {name:'world_surface_at',agent:true,description:'Read the actual saved top block and height at a world X/Z coordinate.',inputSchema:schema({x:i,z:i},['x','z']),annotations:{readOnlyHint:true}},
 {name:'world_visuals',description:'Read saved armor stand poses, particle emitters and supported captured creatures from selected Anvil chunks.',inputSchema:schema({chunk_positions:{type:'array',items:{type:'array',items:i,minItems:2,maxItems:2},maxItems:256},world_revision:id},['chunk_positions']),annotations:{readOnlyHint:true}},
 {name:'world_scene_info',agent:true,description:'Read the whole-world volumetric extent and source revision. Request summary_only for a compact response.',inputSchema:schema({preview:{type:'boolean'},render_view:{type:'boolean'},summary_only:{type:'boolean'}}),annotations:{readOnlyHint:true}},
 {name:'read_world_blocks',agent:true,description:'Read up to 128 exact world [x,y,z] positions by revision. Unknown chunks return null; current planning visibility can be applied on request.',
  inputSchema:schema({positions:{type:'array',items:{type:'array',items:i,minItems:3,maxItems:3},minItems:1,maxItems:128},
   world_revision:id,visible:{type:'boolean'}},['positions']),annotations:{readOnlyHint:true}},
 {name:'get_scene_view',agent:true,description:'Read the live camera, current display options and render statistics, or the current map view.',inputSchema:schema({}),annotations:{readOnlyHint:true}},
 {name:'set_scene_camera',agent:true,description:'Move the camera in the current 3D document using world coordinates. Read get_scene_view first and pass expected_view_id while inspecting a specific document.',inputSchema:schema({position:xyz,target:xyz,mode:{type:'string',enum:['free','orbit']},expected_view_id:id},['position','target'])},
 {name:'get_scene_lighting',description:'Read time, night vision, the current renderer, and progress or errors for real-time and baked shadows.',inputSchema:schema({}),annotations:{readOnlyHint:true}},
 {name:'set_scene_lighting',description:'Change the lighting settings. Use day_time:null to follow the save. Use low_power:true to bake and reuse shadows from the selected shader pack. Use pack:true alone for real-time shader rendering. Screenshots use their requested size.',inputSchema:schema({day_time:{type:['integer','null'],minimum:0,maximum:23999},pack:{type:'boolean'},night_vision:{type:'boolean'},low_power:{type:'boolean'}})},
 {name:'set_scene_options',description:'Set 3D display mode, planning and barrier visibility, or the height range, grid and selection outline in a local view. Omitted options are retained.',inputSchema:schema({...sceneOptions,expected_view_id:id})},
 {name:'world_model_tile',description:'Read complete block states and exposed faces using their actual models and textures. visibility_key selects the current construction display.',inputSchema:schema({x:i,z:i,world_revision:id,visibility_key:id},['x','z']),annotations:{readOnlyHint:true}},
 {name:'world_volume_tile',description:'Read a bounded 3D voxel LOD mesh containing exterior, side and underside faces, without generating world chunks.',inputSchema:schema({x:i,z:i,level:i,world_revision:id},['x','z','level']),annotations:{readOnlyHint:true}},
 {name:'open_world_scene',agent:true,description:'Open the world in the project desktop using complete Minecraft block models and textures.',inputSchema:schema({refresh:{type:'boolean'},view_id:id,label:id})},
 {name:'capture_world_scene',agent:true,description:'Save 3D PNGs with exact cameras and planning revision. Use one view for a focused check. Pass include_image:true only when the model should examine the image, or false for paths and metadata.',inputSchema:schema({width:i,height:i,angles:{type:'array',items:{type:'string'}},views:{type:'array',items:schema({name:id,position:{type:'array',items:n},target:{type:'array',items:n}},['name','position','target'])},plan_id:id,show_plans:{type:'boolean'},show_invisible:{type:'boolean'},include_image:{type:'boolean'}})},
 {name:'open_map',description:'Open the complete world planning overview with rotation, layers and map-scale objects.',inputSchema:schema({refresh:{type:'boolean'}})},
 {name:'save_map_view',description:'Remember map center, zoom and arbitrary rotation. Reuses one view-settings file.',inputSchema:schema({view:camera},['view'])},
 {name:'set_map_view',description:'Open the live map at the given world center, blocks per pixel and rotation in degrees. Set slice_y to a height for a horizontal slice or null for the surface.',inputSchema:schema({view:camera},['view'])},
 {name:'browse_world',agent:true,description:'Open a local 3D window at a world position. Use the returned region id with capture_views to examine a terrain detail.',inputSchema:schema({x:i,z:i,y:n,plan_id:id,keep_camera:{type:'boolean'},allow_saved:{type:'boolean'},navigation_id:id,expected_region_id:id,view_id:id,label:id},['x','z'])},
 {name:'open_plan_detail',description:'Enter saved-world 3D at a selected planning object.',inputSchema:schema({plan_id:id,allow_saved:{type:'boolean'},navigation_id:id,view_id:id,y:n},['plan_id'])},
 {name:'capture_map',agent:true,description:'Save a PNG of the world overview and visible planning layers. Pass include_image:false to return only paths and metadata.',inputSchema:schema({view:camera,plan_id:id,width:i,height:i,include_image:{type:'boolean'}})},
 {name:'inspect_captured_plans',description:'Read the exact saved planning geometry associated with a map image, even after subsequent planning edits.',inputSchema:schema({capture_id:id,plan_id:id},['capture_id']),annotations:{readOnlyHint:true}},
 {name:'inspect_captured_scene',description:'Verify a panoramic PNG capture\'s frozen volumetric geometry and list its exact tile bounds, LODs and revisions.',inputSchema:schema({capture_id:id},['capture_id']),annotations:{readOnlyHint:true}},
];

function terrainChunks(index){
 const chunks=new Map();
 return (x,z)=>{
  const cx=Math.floor(x/16),cz=Math.floor(z/16),key=cx+','+cz;
  if(!chunks.has(key)){
   if(chunks.size>=128)chunks.delete(chunks.keys().next().value);
   let chunk=null;
   try{chunk=readSurfaceChunk(cx,cz,index);}catch{}
   chunks.set(key,chunk);
  }
  return chunks.get(key);
 };
}

export function mapService(ctx){
 const {root,planning,desktopRequest,snapshotPins,saveSnapshot,savePreview,displayRegion}=ctx;
 const viewFile=path.join(root,'map-view.json');
 const construction=index=>constructionView(root,index.world_uuid,planning.read(),index.paper_world_uuid);
 const modelCache=path.join(root,'model-cache');
 function readModelTiles(args,tiles){
  const index=worldIndex();
  if(args.world_revision&&index.revision!==args.world_revision)throw Error('世界存档已变化，请刷新实景');
  const view=tiles.some(tile=>tile.visibility_key!==undefined)?construction(index):null;
  const keys=tiles.map(({x,z,visibility_key})=>{
   if(![x,z].every(n=>Number.isSafeInteger(n)&&Math.abs(n)<=1000000))throw Error('Invalid model tile');
   const key=visibility_key===undefined?'':view?.tileKey(x,z)??'';
   if(visibility_key!==undefined&&visibility_key!==key)throw Error('规划显示状态已变化');
   return key;
  });
  return tiles.map(({x,z},i)=>modelTile(x,z,modelCache,index,keys[i]?view:undefined));
 }
 const info=()=>{const index=worldIndex(),projected=construction(index);const {regions,chunks,directory,region_directory,level_file,weather_file,...publicIndex}=index;let view=null;try{view=JSON.parse(fs.readFileSync(viewFile,'utf8'));}catch{}if(view?.slice_y!=null&&(view.slice_y<index.min_y||view.slice_y>index.max_y))view.slice_y=null;return {...publicIndex,view,visibility_revision:projected?.visibility_revision??'',visibility_tiles:projected?.visibility_tiles??{},visibility_map_tiles:projected?.visibility_map_tiles??{}};};
 function sceneInfo(index=worldIndex(),preview=false,renderView=false){
  const volumeCache=path.join(root,'volume-cache');
  const projected=renderView?construction(index):null;
  const common={environment_revision:index.environment_revision,day_time:index.day_time,dimension:index.dimension,minecraft:index.minecraft,representation:'minecraft_block_models',
   ...(index.terrain?{terrain:index.terrain}:{}),
   ...(renderView?{visibility_revision:projected?.visibility_revision??'',visibility_tiles:projected?.visibility_tiles??{}}:{}),
   limits:'Actual saved block states and textures; lighting, animation, entities and some block entities have separate limitations.'};
  const progressive_loading=preview&&index.chunk_count>256;
  const cached=progressive_loading?cachedVolumeSceneInfo(volumeCache,index):null;
  if(progressive_loading&&!cached){
   const [x,z,maxX,maxZ]=index.bounds;
   return {...common,world:index.world,world_uuid:index.world_uuid,revision:index.revision,
    bounds:[x,index.min_y,z,maxX,index.max_y,maxZ],generated_bounds:index.bounds,chunk_count:index.chunk_count,
    occupied_chunks:index.chunks,helper_chunks:[],preview_index:true,progressive_loading,source:'saved_anvil_volume'};
  }
  const data=cached??volumeSceneInfo(volumeCache,index),occupied_chunks=[...data.occupied_chunks];
  if(projected){
   const known=new Set(index.chunks.map(([x,z])=>x+','+z)),present=new Set(occupied_chunks.map(([x,z])=>x+','+z));
   for(const [x,z] of projected.exactChunks)if(known.has(x+','+z)&&!present.has(x+','+z))occupied_chunks.push([x,z,index.min_y,index.max_y]);
  }
  return {...data,occupied_chunks,...common,progressive_loading,unreadable_chunks:undefined,unreadable_chunk_count:data.unreadable_chunks.length};
 }
 function validateView(view){
  if(!view||!['x','z','scale','rotation'].every(k=>Number.isFinite(view[k]))||view.scale<.025||view.scale>2048||Math.abs(view.x)>30000000||Math.abs(view.z)>30000000)throw Error('Invalid map view');
  if(view.slice_y!=null){
   const {min_y,max_y}=worldIndex();
   if(!Number.isInteger(view.slice_y)||view.slice_y<min_y||view.slice_y>max_y)throw Error('地图切片高度须在 Y '+min_y+' 至 '+max_y+' 内');
  }
  return {...view,rotation:(view.rotation%360+360)%360};
 }
 function saveView(view){
  const temp=viewFile+'.pending-'+process.pid;
  fs.writeFileSync(temp,JSON.stringify(view));fs.renameSync(temp,viewFile);
  return view;
 }
 function sceneTab(args){
  const {view_id,label}=args;
  if(view_id!==undefined&&(typeof view_id!=='string'||!/^[a-zA-Z0-9-]{1,64}$/.test(view_id)))throw Error('无效的三维视图标识');
  if(label!==undefined&&(typeof label!=='string'||!label.trim()||label.length>120))throw Error('无效的三维视图名称');
  return {view_id,label};
 }
 async function browse(args){
  const {x,z}=args;if(!Number.isSafeInteger(x)||!Number.isSafeInteger(z)||Math.abs(x)>30000000||Math.abs(z)>30000000)throw Error('Invalid world position');
  const tab=sceneTab(args);
  const index=worldIndex(),cx=Math.floor(x/16),cz=Math.floor(z/16),region=index.regions.find(r=>r.x===Math.floor(cx/32)&&r.z===Math.floor(cz/32));if(!region&&!index.void_world)throw Error('该位置尚无已保存地形；可以规划，但不能把未知数据当实况预览');
  if(args.y!==undefined&&(!Number.isFinite(args.y)||args.y<index.min_y||args.y>index.max_y))throw Error('三维取点高度须在 Y '+index.min_y+' 至 '+index.max_y+' 内');
  const surface=sampleSurface(x,z,true,index);if(!surface)throw Error('该位置的方块数据不可读取，请选择已生成区域');
  const focus=Number.isFinite(args.y)?args.y:surface.y??index.void_world?.spawn[1]??64,minY=Math.max(index.min_y,Math.min(index.max_y-63,Math.floor(focus)-32));
  const bounds=[cx*16-16,minY,cz*16-16,cx*16+31,minY+63,cz*16+31];
  const visible=args.capture_only?null:construction(index);
  const raw=savedDetailSnapshot(bounds,index),snapshot=projectConstructionSnapshot(raw,visible);
  const pins=args.prepare?snapshotPins(snapshot):saveSnapshot(snapshot);
  const label=tab.label??(tab.view_id?'三维 '+x+' / '+Math.floor(focus)+' / '+z:'三维场景');
  const r={id:'world-view-'+randomUUID(),view_id:tab.view_id,label,bounds,loaded_bounds:bounds,world:snapshot.world,world_uuid:snapshot.uuid,minecraft:snapshot.minecraft,dimension:index.dimension,source:snapshot.source,world_revision:index.revision,environment_revision:index.environment_revision,day_time:index.day_time,transient:true,surface_y:surface.y,focus_position:[x+.5,focus,z+.5],unknown_chunks:snapshot.unknown_chunks??[],block_entity_count:snapshot.block_entity_count,block_entity_positions:snapshot.block_entity_positions,detail_for_plan_id:args.plan_id,keep_camera:args.keep_camera??false,captured_at:new Date().toISOString(),...(index.terrain?{terrain_revision:index.terrain.revision}:{}),...pins};
  r.construction_visibility=visible?.visibility_revision??'';
  r.construction_window_key=constructionWindowKey(bounds,visible?.visibility_tiles);
  if(index.void_world) Object.assign(r,{construction_y:Math.floor(focus),pristine_void:index.pristine_void});
  if(args.prepare)return {kind:'display',region:r,snapshot};
  savePreview(r);
  return args.capture_only?r:displayRegion(r,'display',args.navigation_id,snapshot,args.expected_region_id);
 }
 async function execute(name,args){
  if(name==='world_visuals'){
   const index=worldIndex();
   if(args.world_revision&&args.world_revision!==index.revision)throw Error('存档修订已变化，请刷新盔甲架和粒子');
   const visuals=readWorldVisuals(index,args.chunk_positions);
   if(visuals.captives.length){
    const visible=construction(index);
    if(visible)visuals.captives=visuals.captives.filter(({position,state})=>visible.block(...position,state)===state);
   }
   return visuals;
  }
  if(name==='world_map_info')return info();
  if(name==='read_world_blocks'){
   const index=worldIndex(),{positions,world_revision,visible}=args;
   if(world_revision!==undefined&&world_revision!==index.revision)throw Error('世界修订已变化，请重新读取');
   if(!Array.isArray(positions)||!positions.length||positions.length>128||positions.some(point=>
    !Array.isArray(point)||point.length!==3||!point.every(Number.isSafeInteger)||
    Math.abs(point[0])>30000000||Math.abs(point[2])>30000000||point[1]<index.min_y||point[1]>index.max_y))
    throw Error('需要 1 至 128 个世界范围内的方块坐标');
   const {block}=savedChunkReader(index),view=visible?construction(index):null;
   const blocks=positions.map(position=>{
    const state=block(...position);
    return {position,state:state==null?null:view?view.block(...position,state):state};
   });
   return {world_revision:index.revision,source:index.terrain?'project_terrain':'saved_anvil',blocks};
  }
  if(name==='get_scene_view')return desktopRequest({kind:'scene_view'});
  if(name==='set_scene_camera'){
   const {position,target,mode,expected_view_id}=args;
   if(![position,target].every(point=>Array.isArray(point)&&point.length===3&&point.every(value=>Number.isFinite(value)&&Math.abs(value)<=30000000))
    ||Math.hypot(...position.map((value,axis)=>value-target[axis]))<1e-6)throw Error('相机位置和目标须为不同的有效世界坐标');
   if(mode!==undefined&&!['free','orbit'].includes(mode))throw Error('无效的相机模式');
   if(expected_view_id!==undefined)sceneTab({view_id:expected_view_id});
   return desktopRequest({kind:'scene_camera',position,target,mode,expected_view_id});
  }
  if(name==='get_scene_lighting')return desktopRequest({kind:'scene_lighting'});
  if(name==='set_scene_options'){
   const {expected_view_id,...options}=args;
   if(expected_view_id!==undefined)sceneTab({view_id:expected_view_id});
   if(!Object.keys(options).length)throw Error('请指定要更改的三维显示选项');
   for(const [key,value] of Object.entries(options)){
    const spec=sceneOptions[key];
    if(!spec||spec.type==='boolean'&&typeof value!=='boolean'||spec.type==='integer'&&(!Number.isInteger(value)||value< -64||value>319)
     ||spec.enum&&!spec.enum.includes(value))throw Error('无效的三维显示选项：'+key);
   }
   return desktopRequest({kind:'scene_options',options,expected_view_id});
  }
  if(name==='set_scene_lighting'){
   const {day_time,pack,night_vision,low_power}=args,lighting={};
   if(day_time!==undefined){
    if(day_time!==null&&(!Number.isInteger(day_time)||day_time<0||day_time>23999))throw Error('预览时间须为 0 至 23999，或用 null 跟随存档');
    lighting.manual=day_time;
   }
   for(const [key,value] of Object.entries({pack,night_vision,low_power})){
    if(value===undefined)continue;
    if(typeof value!=='boolean')throw Error(key+' must be a boolean');
    lighting[key]=value;
   }
   if(!Object.keys(lighting).length)throw Error('请提供要更改的光照设置');
   return desktopRequest({kind:'scene_lighting',lighting});
  }
  if(name==='inspect_captured_scene'){if(!/^[a-zA-Z0-9-]{1,99}$/.test(args.capture_id))throw Error('Invalid scene capture ID');const folder=path.join(root,'captures',args.capture_id),metadata=JSON.parse(fs.readFileSync(path.join(folder,'capture.json'))),bytes=fs.readFileSync(path.join(folder,'scene-geometry.json'));if(createHash('sha256').update(bytes).digest('hex')!==metadata.scene_geometry_sha256)throw Error('Saved scene geometry changed');const scene=JSON.parse(bytes);if(scene.representation==='minecraft_block_models_whole'){
    const {models,atlas_rgba16,...summary}=scene;
    return {...summary,model_count:models.length,volume_frozen:scene.volume_file==='full-scene.bin'&&fs.existsSync(path.join(folder,'full-scene.bin')),scope:'Full-scene capture with palette, block models, texture samples and revision-bound volume.'};
   }
   return {...scene,models:undefined,atlas_png:undefined,model_count:Object.keys(scene.models??{}).length,tiles:scene.tiles.map(t=>({...t,groups:undefined,quads:undefined,quad_count:t.quads?.length,visible_blocks:t.visible_blocks})),scope:scene.representation?.startsWith('minecraft_block_models')?'Frozen actual block models, exposed faces, texture atlas and world coordinates used for this image.':'Historical voxel LOD capture.'};}
  if(name==='world_scene_info'){
   const scene=sceneInfo(worldIndex(),args.preview===true||args.summary_only===true,args.render_view===true);
   if(!args.summary_only)return scene;
   const {occupied_chunks,helper_chunks,visibility_tiles,...summary}=scene;
   return {...summary,occupied_count:occupied_chunks.length,helper_count:helper_chunks.length};
  }
  if(name==='world_model_tile')return readModelTiles(args,[args])[0];
  if(name==='world_model_tiles'){
   if(!Array.isArray(args.tiles)||args.tiles.length<1||args.tiles.length>8||args.tiles.some(tile=>!tile||typeof tile!=='object'))throw Error('无效的模型图块批次');
   return readModelTiles(args,args.tiles);
  }
  if(name==='world_volume_tile'){const index=worldIndex();if(args.world_revision&&index.revision!==args.world_revision)throw Error('世界存档已变化，请刷新全景三维');return volumeTile(args.x,args.z,args.level,path.join(root,'volume-cache'),index);}
  if(name==='open_world_scene'){
   const tab=sceneTab(args),index=worldIndex();
   if(index.pristine_void){const [x,y,z]=index.void_world.spawn;return browse({x,y,z,...tab,label:tab.label??index.world,prepare:args.prepare});}
   const scene=sceneInfo(index,true,true),initial_camera=savedWorldCamera(index);
   if(args.prepare)return {kind:'world_scene',scene:{...scene,initial_camera},...tab};
   if(scene.progressive_loading)delete scene.occupied_chunks;
   return desktopRequest({kind:'world_scene',scene:{...scene,initial_camera},...tab});
  }
  if(name==='capture_world_scene'){
   const width=args.width??1280,height=args.height??800,angles=args.angles??[],views=args.views??[],current_view=args.angles===undefined&&args.views===undefined;
   if(![width,height].every(v=>Number.isInteger(v)&&v>=256&&v<=1920))throw Error('3D PNG dimensions must be 256..1920');
   if(!Array.isArray(angles)||angles.length>6||angles.some(a=>!['north','south','east','west','top','isometric'].includes(a))||!Array.isArray(views)||views.length>8||views.some(v=>!v||typeof v.name!=='string'||v.name.length>80||['position','target'].some(k=>!Array.isArray(v[k])||v[k].length!==3||!v[k].every(n=>Number.isFinite(n)&&Math.abs(n)<=30000000)))||!current_view&&!views.length&&!angles.length)throw Error('Invalid panoramic cameras');
   const index=worldIndex(),scene=sceneInfo(index,index.chunk_count>=4096,true),state=planning.publicState(planning.read());let focus;
   // Desktop resolves the same revision locally. Do not send a multi-megabyte
   // chunk list through the bounded operation queue for a large panorama.
   if(scene.chunk_count>=4096)delete scene.occupied_chunks;
   if(!scene.bounds)throw Error('No saved world content to preview');if(args.plan_id){const {plan}=planning.object(args.plan_id),b=planBounds(plan);focus=[b[0],plan.min_y??scene.bounds[1],b[1],b[2],plan.max_y??scene.bounds[4],b[3]];}
   const result=await desktopRequest({kind:'capture_scene',scene,width,height,angles:views.length?[]:angles,views,current_view,focus,show_plans:args.show_plans??false,show_invisible:args.show_invisible??false,planning_revision:state.revision},{timeout:desktopCaptureTimeout});
   if(result.world_revision!==scene.revision||worldIndex().revision!==scene.revision)throw Error('世界存档在截图期间发生变化，请刷新重试');
   if(result.planning_revision!==state.revision)throw Error('Planning revision changed during panoramic capture');
   const folder=path.dirname(result.images[0].path);freezeWholeScene(root,folder,result.scene_geometry);const geometry=JSON.stringify(result.scene_geometry),plans=JSON.stringify(state);fs.writeFileSync(path.join(folder,'scene-geometry.json'),geometry);fs.writeFileSync(path.join(folder,'planning.json'),plans);delete result.scene_geometry;delete result.planning_snapshot;result.scene_geometry_sha256=createHash('sha256').update(geometry).digest('hex');result.planning_snapshot_hash=createHash('sha256').update(plans).digest('hex');fs.writeFileSync(path.join(folder,'capture.json'),JSON.stringify(result));return result;
  }
  if(name==='world_map_tile'){
   const index=worldIndex(),view=args.visibility_revision===undefined&&args.visibility_key===undefined?null:construction(index);
   if(args.world_revision!==undefined&&index.revision!==args.world_revision)throw Error('世界存档已变化，请刷新地图');
   const key=view?.mapTileKey(args.x,args.z,args.level)??'';
   if(args.visibility_key!==undefined?args.visibility_key!==key:args.visibility_revision!==undefined&&args.visibility_revision!==(view?.visibility_revision??''))throw Error('规划显示状态已变化');
   return surfaceTile(args.x,args.z,args.level,path.join(root,'map-cache'),index,args.slice_y??null,key?view:null);
  }
  if(name==='recommend_build_sites'){
   const {plan,state}=planning.object(args.plan_id),index=worldIndex(),chunkAt=terrainChunks(index);
   if(state.world_uuid!==index.world_uuid)throw Error('规划与当前存档不匹配');
   const exclusions=(args.exclude_plan_ids??[]).map(id=>{
    const p=state.objects.find(o=>o.id===id&&o.type==='area'&&id!==plan.id);
    if(!p)throw Error('禁占范围需为其他区域规划');
    return p;
   });
   const sites=recommendSites(plan,args,(x,z)=>terrainColumn(chunkAt(x,z),x&15,z&15),exclusions);
   return {plan_id:plan.id,planning_revision:state.revision,world_revision:index.revision,source:'saved_anvil_surface',
    ...sites,measurement:'ground_y_range 是完整占地的地面最低和最高 Y，surveyed_columns 是完整占地实查列数。候选外围的坡度和地基承托尚未检查。'};
  }
  if(name==='sample_world_surface'){
   const {points,world_revision}=args;
   if(!Array.isArray(points)||!points.length||points.length>24||points.some(point=>!Array.isArray(point)||point.length!==2||
    point.some(value=>!Number.isSafeInteger(value)||Math.abs(value)>30000000)))throw Error('请提供 1–24 个有效的 [X,Z] 坐标');
   const index=worldIndex(),chunkAt=terrainChunks(index);
   if(world_revision!==undefined&&index.revision!==world_revision)throw Error('世界存档已变化，请刷新后重新采样');
   return {world_revision:index.revision,source:'saved_anvil_surface',measurement:'仅补查指定点的地面与覆盖物，不替代完整占地的高程范围和实查列数。',samples:points.map(([x,z])=>{
    const chunk=chunkAt(x,z),lx=x&15,lz=z&15;
    const surface=chunk?.surface(lx,lz),ground=terrainColumn(chunk,lx,lz);
    return {x,z,ground_y:ground?.y??null,surface_state:surface?.state??null,water:ground?.water??null,tree:ground?.tree??null,
     ground_status:ground?.blocked?'blocked':ground?.empty?'empty':ground?'known':'unknown'};
   })};
  }
  if(name==='world_surface_at'){
   const index=worldIndex();
   return {x:args.x,z:args.z,surface:sampleSurface(args.x,args.z,false,index),source:index.source};
  }
  if(name==='save_map_view')return saveView(validateView(args.view));
  if(name==='set_map_view'){
   const view=validateView(args.view),result=await desktopRequest({kind:'map',view});
   if(result.cancelled)return result;
   if(!result.view)throw Error('工坊窗口未确认新的地图视角');
   return {...result,view:saveView(validateView(result.view))};
  }
  if(name==='open_map'){return desktopRequest({kind:'map'});}
  if(name==='browse_world')return browse(args);
  if(name==='open_plan_detail'){
   const {plan}=planning.object(args.plan_id),b=planBounds(plan);
   return browse({x:Math.floor((b[0]+b[2])/2),z:Math.floor((b[1]+b[3])/2),y:planningFocusY(plan)??args.y,
    plan_id:plan.id,allow_saved:args.allow_saved,navigation_id:args.navigation_id,view_id:args.view_id,label:args.view_id?plan.name:undefined});
  }
  if(name==='inspect_captured_plans'){if(!/^[a-zA-Z0-9-]{1,99}$/.test(args.capture_id))throw Error('Invalid map capture ID');const folder=path.join(root,'captures',args.capture_id),metadata=JSON.parse(fs.readFileSync(path.join(folder,'capture.json'))),bytes=fs.readFileSync(path.join(folder,'planning.json'));if(createHash('sha256').update(bytes).digest('hex')!==metadata.planning_snapshot_hash)throw Error('Saved planning snapshot changed');const state=JSON.parse(bytes);return args.plan_id?{revision:state.revision,plan:state.objects.find(p=>p.id===args.plan_id),layers:state.layers}:state;}
  if(name==='capture_map'){
   const width=args.width??1280,height=args.height??800;if(!Number.isInteger(width)||!Number.isInteger(height)||width<256||height<256||width>2048||height>2048)throw Error('Map PNG dimensions must be 256..2048');
   const map=info();let view=args.view??map.view;
   if(args.plan_id){const b=planBounds(planning.object(args.plan_id).plan);view={x:(b[0]+b[2])/2,z:(b[1]+b[3])/2,scale:Math.max(.025,(b[2]-b[0]+32)/width,(b[3]-b[1]+32)/height),rotation:view?.rotation??0,slice_y:view?.slice_y};}
   if(!view){const b=map.bounds;view={x:(b[0]+b[2])/2,z:(b[1]+b[3])/2,scale:Math.max((b[2]-b[0])/width,(b[3]-b[1])/height)*1.1,rotation:0};}
   const state=planning.publicState(planning.read()),result=await desktopRequest({kind:'capture_map',view:validateView(view),width,height,planning_revision:state.revision,world_revision:map.revision});if(result.planning_revision!==state.revision)throw Error('Map image planning revision mismatch');const folder=path.dirname(result.images[0].path),bytes=JSON.stringify(state);fs.writeFileSync(path.join(folder,'planning.json'),bytes);result.planning_snapshot_hash=createHash('sha256').update(bytes).digest('hex');result.world_uuid=map.world_uuid;fs.writeFileSync(path.join(folder,'capture.json'),JSON.stringify(result));return result;
  }
  throw Error('Unknown world map tool');
 }
 return {execute,browse,info,construction};
}
