import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {AsyncLocalStorage} from 'node:async_hooks';
import {PROJECT,ROOT} from './workspace-paths.mjs';
import {dimensions,identifyWorld,worldSource,saveWorldSource,relocateWorldSource,worldLinkForBackup} from './world-source.mjs';
import {backupProject,restoreProjectBackup} from './project-backup.mjs';
import {DESIGN_CONVERSION_TOOLS,designConversion} from './design-conversion.mjs';
import {WORLD_VERSION_AUDIT_TOOL,auditWorldVersion} from './world-version-audit.mjs';
import {TAB_VIEW_TOOLS,tabViewService} from './tab-view-service.mjs';
import {createProject,currentProject,deleteProject,importTerrainProject,listProjects,primaryRoot,primaryWorld,projectFor,projectLocations,renameProject,setProjectHidden} from './project-catalog.mjs';
import {writeVoidWorld} from './void-world.mjs';
import {planBounds,planningFocusY} from './planning-core.mjs';
import {savedDetailSnapshot,savedBlocks} from './render-context.mjs';
import {normalizeBlockState} from './block-states.mjs';
import {DESIGN_TOOLS,designService} from './design-service.mjs';
import {savedChunkReader} from './render-context.mjs';
import {projectStore,snapshotBytes} from './project-store.mjs';
import {planningService,PLANNING_TOOLS} from './planning-service.mjs';
import {sceneModelAssets} from './scene-model-assets.mjs';
import {createExtensionHost,importerFor} from './extension-host.mjs';
import {withPanelContext} from './panel-context-script.mjs';
import {sharedPluginLibrary} from './shared-plugin-library.mjs';
import {mapService,MAP_TOOLS,desktopCaptureTimeout,freezeWholeScene} from './map-service.mjs';
import {worldIndex,readSurfaceChunk} from './world-surface.mjs';
import {assetRoots,ensurePackAnimationMetadata,loadModAssets,maxRenderSources,readRenderConfig,readRenderSettings,saveRenderSettings} from './render-packs.mjs';
import {activateModAdapters} from './mod-render-runtime.mjs';
import {modAdapterRevision} from '../mod-render-adapters.js';
import {checkIrisSupport,nativeIrisSources,savedIrisInputs} from './iris-runtime.mjs';
import {ensureVanillaAssets} from './vanilla-assets.mjs';
import {snapshotDelta} from '../snapshot-delta.js';
import {PLUGIN_TOOLS,workbenchPlugins} from './workbench-plugins.mjs';

export {PROJECT,ROOT};
const store=projectStore(ROOT);
const planning=planningService(ROOT,()=>store.listRegions(),()=>worldSource()?.world_uuid);
const models=sceneModelAssets(ROOT);
const extensionHost=createExtensionHost();
const invocation=new AsyncLocalStorage();
const renderSettingsWrites=new Set(['save_render_settings','set_resource_packs','set_shader_pack','load_mod_assets']);
const metadataWrites=new Set([...PLANNING_TOOLS.filter(t=>!t.annotations?.readOnlyHint).map(t=>t.name),'save_map_view','save_workspace','update_draft','delete_draft','backup_project','relocate_world_source','convert_design_export','open_region','commit_tab_view','set_scene_camera','set_scene_lighting','set_scene_options','set_map_view']);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const snapshotPins=snapshot=>{const digest=hash(snapshotBytes(snapshot));return {snapshot_id:digest,snapshot_hash:digest};};
const valid=id=>typeof id==='string'&&/^[a-zA-Z0-9-]{1,99}$/.test(id);
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const version=read(new URL('../package.json',import.meta.url)).version;
function atomic(file,value){fs.mkdirSync(path.dirname(file),{recursive:true});const pending=file+'.pending-'+randomUUID();fs.writeFileSync(pending,JSON.stringify(value),{flag:'wx'});fs.renameSync(pending,file);}
function folder(name){const p=path.join(ROOT,name);fs.mkdirSync(p,{recursive:true});return p;}
function publicRegion(r){const {diff,...rest}=r;return {...rest,...(diff?{changed_positions:diff.length}:{})};}
export function validateEdits(blocks,maximum=16384){
 if(!Array.isArray(blocks)||blocks.length>maximum)throw Error('Too many block edits');
 const seen=new Set();
 for(const b of blocks){if(!b||Object.keys(b).some(k=>!['x','y','z','state','before'].includes(k))||typeof b.state!=='string'||b.before!==undefined&&typeof b.before!=='string')throw Error('Invalid block edit');validateBounds([b.x,b.y,b.z,b.x,b.y,b.z]);const k=[b.x,b.y,b.z].join(',');if(seen.has(k))throw Error('Duplicate edit coordinate');seen.add(k);}
}
export function validateBounds(b){
 if(!Array.isArray(b)||b.length!==6||!b.every(Number.isSafeInteger))throw Error('Six integer bounds required');
 let n=1;for(let i=0;i<3;i++){if(b[i]>b[i+3])throw Error('Reversed bounds');n*=b[i+3]-b[i]+1;}
 if(b[1]<-64||b[4]>319||[b[0],b[2],b[3],b[5]].some(x=>Math.abs(x)>30000000)||n>147456)throw Error('Region exceeds world limits or 147456 positions');return n;
}
function inside(b,p){return p.every((v,i)=>v>=b[i]&&v<=b[i+3]);}
function region(id){
 if(id===undefined){const current=read(path.join(ROOT,'current-region.json'));id=current.id;}
 if(!valid(id))throw Error('Invalid region identity');
 const r=store.decorate(read(path.join(folder('regions'),store.resolve(id)+'.json')));
 if(!Object.hasOwn(r,'day_time')){
  try{const index=worldIndex();if(index.world_uuid===r.world_uuid)return {...r,day_time:index.day_time};}catch{}
 }
 return r;
}
export function loadRegionData(id){
 const r=region(id);
 try{
  if(!valid(r.snapshot_id))throw Error('快照标识无效');
  const bytes=fs.readFileSync(path.join(folder('snapshots'),r.snapshot_id+'.json'));
  if(hash(bytes)!==r.snapshot_hash)throw Error('快照校验失败');
  const s=JSON.parse(bytes);validateBounds(r.bounds);
  if(!inside(s.bounds,r.bounds.slice(0,3))||!inside(s.bounds,r.bounds.slice(3)))throw Error('选区超出快照范围');
  return {region:r,snapshot:s};
 }catch(error){
  const message=error.code==='ENOENT'?'快照文件缺失':error.message;
  throw Object.assign(new Error('区域快照不可用 · '+message,{cause:error}),{code:'SNAPSHOT_UNAVAILABLE'});
 }
}
function desktopStatus(root=ROOT){
 let app=null;try{app=read(path.join(root,'heartbeat.json'));}catch{}
 let alive=false;if(app?.pid){try{process.kill(app.pid,0);alive=true;}catch{}}
 return {running:alive&&Date.now()-Number(app.at_ms)<10000,...(app?{pid:app.pid}:{})};
}
function workbenchStatus(){
 let current=null;try{current=region();}catch{}
 const state=planning.read(),selected=state.objects.find(p=>p.id===state.selected_id);return {desktop:desktopStatus(),source:worldSource(),planning_context:{world_uuid:state.world_uuid,revision:state.revision,selected_plan:selected??null,layer:selected?state.layers.find(l=>l.id===selected.layer_id):null},current_region:current?publicRegion(current):null};
}
async function ensureWorkbench(root){
 if(desktopStatus(root).running)return;
 const candidates=process.platform==='darwin'
  ? ['bin/织境工坊.app/Contents/MacOS/terraweave','bin/TerraWeave.app/Contents/MacOS/terraweave','native-build/release/terraweave','native-build/debug/terraweave']
  : ['织境工坊.exe','../织境工坊.exe','bin/TerraWeave.exe','native-build/debug/terraweave.exe'];
 const app=[process.env.TERRAWEAVE_DESKTOP_EXE,...candidates.map(file=>path.join(PROJECT,file))]
  .find(file=>file&&fs.existsSync(file));
 if(!app)throw Error('Build the desktop workbench first');
 fs.mkdirSync(root,{recursive:true});
 const env={...process.env,TERRAWEAVE_STATE:root,TERRAWEAVE_PRIMARY_STATE:primaryRoot,MAP_WORKBENCH_TEST_HIDDEN:'1'};
 if(primaryWorld)env.TERRAWEAVE_PRIMARY_WORLD=primaryWorld;
 if(root!==ROOT){
  delete env.TERRAWEAVE_WORLD;
  if(root===primaryRoot&&primaryWorld)env.TERRAWEAVE_WORLD=primaryWorld;
 }
 const log=fs.openSync(path.join(root,'desktop.log'),'a');
 try{
  const child=spawn(app,[],{cwd:PROJECT,env,stdio:['ignore',log,log],windowsHide:true,detached:true});
  await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});
  child.unref();
 }finally{fs.closeSync(log);}
 for(const deadline=Date.now()+60000;Date.now()<deadline;){await sleep(100);if(desktopStatus(root).running)return;}
 throw Error('工程窗口未能启动，请查看该工程的 desktop.log');
}
export async function desktopRequest(request,{start=true,timeout=120000,root=ROOT}={}){
 if(start)await ensureWorkbench(root);
 else if(!desktopStatus(root).running)return null;
 const id=Date.now()+'-'+randomUUID();
 const queued=path.join(root,'requests',id+'.json'),deadline=Date.now()+timeout;
 const viewEpoch=invocation.getStore()?.viewEpoch;
 const ownsView=['display','display_cached','display_delta','select','map','world_scene','scene_camera','scene_options'].includes(request.kind);
 atomic(queued,{...request,...(ownsView&&viewEpoch?{view_epoch:viewEpoch}:{}),id,expires_at_ms:deadline});
 if(request.kind==='show')fs.writeFileSync(path.join(root,'wake-window'),'');
 const response=path.join(root,'responses',id+'.json');
 let checkOwner=Date.now()+250;
 while(Date.now()<deadline){
  if(fs.existsSync(response)){const r=read(response);fs.unlinkSync(response);if(!r.ok)throw Error(r.error??'Desktop operation failed');return {...r.result,desktop_acknowledged:true,request_id:id};}
  if(Date.now()>=checkOwner){
   checkOwner=Date.now()+1000;
   if(!fs.existsSync(path.join(root,'heartbeat.json'))&&fs.existsSync(queued)){
    let withdrawn=true;
    try{fs.unlinkSync(queued);}
    catch(error){if(error.code!=='ENOENT')throw error;withdrawn=false;}
    if(withdrawn)throw Error('该工程窗口已关闭或切换，桌面请求未执行');
   }
  }
  await sleep(25);
 }
 try{fs.unlinkSync(queued);}catch(error){if(error.code!=='ENOENT')throw error;}
 throw Error('桌面请求已超时 '+id);
}
function saveSnapshot(snapshot,options){return store.saveSnapshot(snapshot,options);}
async function displayRegion(r,kind='display',navigation_id,preparedSnapshot,expected_region_id,preferCached=false){
 const request={kind,region_id:r.id,snapshot_hash:r.snapshot_hash,navigation_id,expected_region_id,view_metadata:{entity_id:r.entity_id,is_current_revision:r.is_current_revision,revision_count:r.revision_count,last_verified_at:r.last_verified_at}};
 let previous;
 if(kind==='display'&&r.transient){
  try{previous=region();}catch{}
 }
 let shortcut;
 if(preferCached||previous?.snapshot_hash===r.snapshot_hash)shortcut={...request,kind:'display_cached'};
 else if(previous&&preparedSnapshot&&previous.world_uuid===r.world_uuid){
  let oldSnapshot;
  try{oldSnapshot=loadRegionData(previous.id).snapshot;}
  catch(error){if(!['ENOENT','SNAPSHOT_UNAVAILABLE'].includes(error.code))throw error;}
  const delta=snapshotDelta(oldSnapshot,preparedSnapshot);
  if(delta){
   const snapshot_delta={...delta,from_hash:previous.snapshot_hash};
   if(Buffer.byteLength(JSON.stringify(snapshot_delta))<=32000)shortcut={...request,kind:'display_delta',snapshot_delta};
  }
 }
 let ack;
 if(shortcut){
  try{ack=await desktopRequest(shortcut);}
  catch(error){
   // An already open desktop from before the update may not support this request.
   if(error.message!=='Error: 未知工作台请求')throw error;
  }
 }
 if(!ack||ack.cache_miss)ack=await desktopRequest(request);
 if(ack.cancelled)return ack;
 if(ack.snapshot_hash!==r.snapshot_hash||ack.region_id!==r.id)throw Error('Desktop acknowledged a different region');
 atomic(path.join(ROOT,'current-region.json'),{id:r.id});return {...publicRegion(r),...ack};
}
async function loadSaved(bounds,label='地图区域',selection=bounds,metadata={}){
 validateBounds(bounds);if(bounds.some((v,i)=>i<3&&bounds[i+3]-v>=128))throw Error('Preview spans at most 128 blocks along each axis');
 if(typeof label!=='string'||label.length>120)throw Error('Region label must be at most 120 characters');
 const index=worldIndex(),snapshot=savedDetailSnapshot(bounds,index);
 const pins=saveSnapshot(snapshot,{repair:metadata.repair}),r={id:randomUUID(),label,notes:metadata.notes??'',bounds:selection,loaded_bounds:bounds,...pins,world:snapshot.world,world_uuid:snapshot.uuid,minecraft:snapshot.minecraft,dimension:snapshot.dimension,source:snapshot.source,world_revision:snapshot.world_revision,environment_revision:snapshot.environment_revision,day_time:index.day_time,unknown_chunks:snapshot.unknown_chunks,block_entity_count:snapshot.block_entity_count,block_entity_positions:snapshot.block_entity_positions,captured_at:new Date().toISOString()};
 return displayRegion(store.commit(r,metadata.entity_id,true));
}
function entries(data,air=true){return Object.entries(data.snapshot.blocks).filter(([key,state])=>inside(data.region.bounds,key.split(',').map(Number))&&(air||!/^minecraft:(air|cave_air|void_air)$/.test(state)));}
function inspect(id){
 const d=loadRegionData(id),rows=entries(d),states={};for(const [,state]of rows)states[state]=(states[state]??0)+1;
 const tiles=d.region.source==='design_draft'?null:(d.region.block_entity_positions??d.snapshot.block_entity_positions)?.filter(p=>inside(d.region.bounds,p)).length??(JSON.stringify(d.region.bounds)===JSON.stringify(d.snapshot.bounds)?d.region.block_entity_count??d.snapshot.block_entity_count:null);
  return {region:publicRegion(d.region),positions:rows.length,expected_positions:validateBounds(d.region.bounds),non_air:rows.filter(([,s])=>!/^minecraft:(air|cave_air|void_air)$/.test(s)).length,block_states:states,block_entity_count:tiles,capture_scope:d.region.source==='design_draft'?'Saved design draft, not yet the live world. Images pin this exact draft snapshot.':d.region.source==='saved_anvil_detail'?'Exact block states from the last saved Anvil data. The test server was offline when this preview opened.':'Exact saved server block states at captured_at. Images use this same snapshot; entities, NBT, game lighting and unsupported models have separate limits.'};
}
const integer={type:'integer'},bounds={type:'array',items:integer,minItems:6,maxItems:6};
const schema=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const regionId={type:'string'};
export const TOOLS=[
 {name:'workspace_status',description:'Read project name, logical region items, content-addressed storage usage and retention settings.',inputSchema:schema({}),annotations:{readOnlyHint:true}},
 {name:'save_workspace',description:'Save project metadata and optional project name. Does not duplicate snapshots.',inputSchema:schema({label:{type:'string'}})},
 {name:'list_region_versions',description:'List retained internal versions for one logical region, separate from the region tree.',inputSchema:schema({region_id:regionId}) ,annotations:{readOnlyHint:true}},
 {name:'save_checkpoint',description:'Pin a meaningful region revision so automatic cache cleanup retains it.',inputSchema:schema({region_id:regionId,label:{type:'string'}})},
 {name:'compact_storage',description:'Reclaim old working snapshots and preview versions. Optional explicit cleanup can purge archived test objects, old capture batches, retired backups and obsolete imported fixtures.',inputSchema:schema({keep_versions:{type:'integer'},preview_versions:{type:'integer'},remove_backups:{type:'boolean'},remove_legacy_imports:{type:'boolean'},purge_archived:{type:'boolean'},remove_old_captures:{type:'boolean'}})},
 {name:'workbench_status',description:'Read desktop, configured save and planning status.',inputSchema:schema({}),annotations:{readOnlyHint:true}},
 {name:'get_working_context',agent:true,description:'Start here. Read the bound project, world, selected plan and current stored region or draft revision. Use get_scene_view for the live viewport.',inputSchema:schema({}),annotations:{readOnlyHint:true}},
 {name:'recent_tool_activity',description:'Read recent MCP planning and draft operation receipts for the bound project.',inputSchema:schema({}),annotations:{readOnlyHint:true}},
 {name:'show_workbench',description:'Show the existing workbench window, or start it once if absent.',inputSchema:schema({})},
 {name:'load_region',description:'Read exact saved Anvil block states for inclusive bounds, display them and save a marked region. Up to 147456 positions.',inputSchema:schema({bounds,label:{type:'string'}},['bounds'])},
 {name:'set_selection',description:'Mark inclusive bounds within a displayed snapshot and persist the region for discussion and screenshots.',inputSchema:schema({bounds,region_id:regionId,label:{type:'string'}},['bounds'])},
 {name:'list_regions',description:'List stable logical region items, not every internal refresh version.',inputSchema:schema({include_archived:{type:'boolean'}}),annotations:{readOnlyHint:true}},
 {name:'archive_region',description:'Archive or restore a region item without deleting its saved data.',inputSchema:schema({region_id:regionId,archived:{type:'boolean'}},['region_id'])},
 {name:'open_region',description:'Display an exact persisted marked region and its pinned snapshot.',inputSchema:schema({region_id:regionId,reuse_geometry:{type:'boolean'}},['region_id'])},
 {name:'refresh_region',description:'Read the marked region from the configured save again, retaining its bounds, title and planning notes.',inputSchema:schema({region_id:regionId})},
 {name:'update_region',description:'Save the region title and planning notes without changing its pinned block snapshot.',inputSchema:schema({region_id:regionId,label:{type:'string'},notes:{type:'string'}})},
 {name:'inspect_region',description:'Get exact marked-region identity, snapshot SHA256, bounds and material counts. Defaults to the user current saved region.',inputSchema:schema({region_id:regionId}),annotations:{readOnlyHint:true}},
 {name:'read_region_blocks',description:'Read exact saved block states and coordinates, including air by default. Report inspected pages, not an unperformed building review.',inputSchema:schema({region_id:regionId,offset:integer,limit:integer,include_air:{type:'boolean'}}),annotations:{readOnlyHint:true}},
 {name:'capture_views',agent:true,description:'Return actual workbench PNG images from north/south/east/west/top/isometric views of a marked region, with world camera coordinates and snapshot hash. Supports Y cutaways, selection outline and custom cameras. These are rendered previews, not Minecraft-client screenshots.',inputSchema:schema({region_id:regionId,angles:{type:'array',items:{type:'string',enum:['north','south','east','west','top','isometric']}},width:integer,height:integer,min_y:integer,max_y:integer,show_selection:{type:'boolean'},views:{type:'array',items:schema({name:{type:'string'},position:{type:'array',items:{type:'number'},minItems:3,maxItems:3},target:{type:'array',items:{type:'number'},minItems:3,maxItems:3}},['name','position','target'])}})},
 {name:'list_captures',description:'List saved preview captures, region identities and view metadata.',inputSchema:schema({}),annotations:{readOnlyHint:true}},
 {name:'delete_captures',description:'Delete specific saved preview groups and collect snapshots with no remaining references.',inputSchema:schema({capture_ids:{type:'array',items:{type:'string'},minItems:1}},['capture_ids']),annotations:{destructiveHint:true}},
 {name:'read_capture',description:'Return the actual PNG image content for a saved capture, checking the original image hashes.',inputSchema:schema({capture_id:{type:'string'}},['capture_id']),annotations:{readOnlyHint:true}},
 ...DESIGN_TOOLS,...DESIGN_CONVERSION_TOOLS,WORLD_VERSION_AUDIT_TOOL,...TAB_VIEW_TOOLS,...PLUGIN_TOOLS,
 ...PLANNING_TOOLS,...MAP_TOOLS,
];
TOOLS.find(t=>t.name==='capture_views').inputSchema.properties.show_grid={type:'boolean'};
TOOLS.find(t=>t.name==='capture_views').inputSchema.properties.show_plans={type:'boolean'};
TOOLS.find(t=>t.name==='capture_views').inputSchema.properties.show_invisible={type:'boolean'};
TOOLS.find(t=>t.name==='capture_views').inputSchema.properties.display_mode={type:'string',enum:['scene','editor']};
TOOLS.find(t=>t.name==='capture_views').inputSchema.properties.include_image={type:'boolean',description:'Set false to save the PNG and return only paths and metadata.'};
function liveContext(r){return r.source==='design_draft'&&r.base_region_id?loadRegionData(r.base_region_id).region:r;}
function refreshTransient(r){
 const [minX,minY,minZ,maxX,maxY,maxZ]=r.loaded_bounds;
 const [x,y,z]=r.focus_position??[(minX+maxX)/2,Math.ceil((minY+maxY)/2),(minZ+maxZ)/2];
 return maps.browse({
  x:Math.floor(x),z:Math.floor(z),y,
  plan_id:r.detail_for_plan_id,view_id:r.view_id,label:r.label,keep_camera:true
 });
}
function readSavedPositions(uuid,keys,options){
 const world=worldIndex();
 if(world.world_uuid!==uuid)throw Error('草稿属于另一个存档');
 return savedBlocks(keys,world,options);
}
const designs=designService({folder,atomic,read,readRegion:loadRegionData,readRegionMetadata:region,currentRegion:()=>{try{return region();}catch{return null;}},
 importTemplate:async args=>{const runtime=await extensionRuntime();return importerFor(runtime.entries,args.path)(args,runtime.render);},
 reviewWorld:uuid=>{
  const world=worldIndex();
  if(world.world_uuid!==uuid)throw Error('草稿属于另一个存档');
  return {revision:world.revision,block:savedChunkReader(world).block};
 },
 currentWorldRevision:uuid=>{const world=worldIndex();return world.world_uuid===uuid?world.revision:undefined;},
 currentConstruction:uuid=>{const world=worldIndex();return world.world_uuid===uuid?maps.construction(world):null;},
 exportWorldUuid:uuid=>{const source=worldSource();return source?.world_uuid===uuid?source.paper_world_uuid??uuid:uuid;},
 snapshotPins,saveSnapshot,savePreview:store.savePreview,displayRegion,readSavedPositions,normalizeState:normalizeBlockState,prepareBlockAssets:ensureVanillaAssets,validateBounds,validateEdits,planning,captureDetail:args=>maps.browse(args)});
const maps=mapService({root:ROOT,planning,desktopRequest,snapshotPins,saveSnapshot,savePreview:store.savePreview,displayRegion});
const pluginLibrary=sharedPluginLibrary(primaryRoot);
const plugins=workbenchPlugins({root:ROOT,atomic,planning,designs,normalizeState:normalizeBlockState,prepareAssets:ensureVanillaAssets,legacyWorld:!!process.env.TERRAWEAVE_WORLD,
 shared:pluginLibrary,officialFolder:path.join(PROJECT,'plugins'),
 world:()=>{
  const index=worldIndex(),chunks=new Map();
  const {block}=savedChunkReader(index);
  return {...index,block,bounds:[-30000000,index.min_y,-30000000,30000000,index.max_y,30000000],surface(x,z){
   const cx=Math.floor(x/16),cz=Math.floor(z/16),key=cx+','+cz;
   if(!chunks.has(key)){
    try{chunks.set(key,readSurfaceChunk(cx,cz,index));}
    catch{chunks.set(key,null);}
   }
   return chunks.get(key)?.surface(x-cx*16,z-cz*16);
  }};
 }});
const sceneModelReads=new Set(['model_library','read_bbmodel']);
const pluginHostReads=new Map([
 ['recommend_build_sites',args=>maps.execute('recommend_build_sites',args)],
 ['sample_world_surface',args=>maps.execute('sample_world_surface',args)],
 ['review_draft',args=>designs.execute('review_draft',args)],
 ['review_draft_junctions',args=>designs.execute('review_draft_junctions',args)],
]);
const renderCatalog=(plugins,unavailable)=>plugins.filter(plugin=>!unavailable.has(plugin.id))
 .map(({id,namespaces,revision,renderer})=>({id,namespaces,revision,renderer:!!renderer}));
async function extensionRuntime(){
 const runtime=plugins.runtime({includeTools:true}),entries=await extensionHost.reconcile(runtime.code);
 const handlers=new Map();
 const occupied=new Set([...TOOLS,...runtime.tools].map(tool=>tool.name));
 for(const entry of entries)for(const definition of entry.definitions){
  if(occupied.has(definition.name))continue;
  const operation=entry.hostReads?.get(definition.name);
  if(operation&&!pluginHostReads.has(operation))continue;
  occupied.add(definition.name);
  handlers.set(definition.name,{entry,definition,operation});
 }
 const template_formats=[...new Set(entries.flatMap(entry=>entry.formats))].sort();
 const extensions={...runtime.extensions,
  building_templates:template_formats.length>0,
  model_library:handlers.has('import_bbmodel'),
  build_design:handlers.get('recommend_build_sites')?.entry.id==='build_design'&&handlers.get('review_draft')?.entry.id==='build_design',
 };
 const panels=entries.flatMap(entry=>(entry.panels??[]).map(panel=>({...panel,plugin:entry.id,revision:entry.revision})));
 const agentWorkflows=new Map(),workflowTools=new Set();
 for(const entry of entries)for(const workflow of entry.agentWorkflows??[]){
  for(const name of workflow.tools)if(handlers.get(name)?.entry===entry)workflowTools.add(name);
  if(workflow.tools.some(name=>handlers.get(name)?.entry!==entry))continue;
  const id=entry.id+':'+workflow.id;
  agentWorkflows.set(id,{...workflow,id,pluginTitle:entry.title,token:id+'@'+entry.revision});
 }
 return {...runtime,extensions,template_formats,panels,entries,handlers,agentWorkflows,workflowTools};
}
function selectedAgentWorkflow(runtime,token){
 if(token===undefined)return null;
 const workflow=typeof token==='string'&&runtime.agentWorkflows.get(token.split('@')[0]);
 if(!workflow||workflow.token!==token)throw Error('工作流已停用或变更，请重新选择');
 return workflow;
}
function allowsAgentTool(runtime,workflow,tool,codexTools=false){
 return (codexTools||!workflow||!runtime.workflowTools.has(tool.name)||workflow.tools.includes(tool.name))&&
  (!workflow?.readOnly||tool.annotations?.readOnlyHint);
}
function validateWorkflowTarget(workflow,selection,expected){
 if(workflow.requires==='none')return;
 if(workflow.requires==='draft'){
  if(!selection?.draft_id)throw Error('请先打开要验收的草稿');
  if(selection.draft_id!==expected?.draft_id||selection.draft_revision!==expected?.draft_revision)
   throw Error('当前草稿已变化，请核对后重发');
  if(designs.readDraft(selection.draft_id).revision!==selection.draft_revision)throw Error('草稿修订已变化，请刷新后重发');
  return;
 }
 if(!selection?.plan_id)throw Error('请先选择要操作的规划');
 if(selection.plan_id!==expected?.plan_id)throw Error('当前规划已变化，请核对后重发');
 const {plan}=planning.object(selection.plan_id);
 if(workflow.requires==='area'&&plan.type!=='area')throw Error('请先选择区域规划');
}
async function advertisedTools(forAgent=false,workflowToken,codexTools=false){
 const runtime=await extensionRuntime();
 const {extensions:flags,tools,handlers,render,template_formats}=runtime;
 const workflow=forAgent?selectedAgentWorkflow(runtime,workflowToken):null;
 const designReview=flags.build_design&&(!forAgent||codexTools||!workflow||workflow.tools.includes('review_draft'));
 const core=TOOLS.filter(tool=>(!forAgent||tool.agent)&&(tool.name!=='import_building_template'||flags.building_templates)&&
  (tool.name!=='load_mod_assets'||render.length)).map(({agent,...tool})=>{
  if(tool.name==='import_building_template')return {...tool,description:tool.description+' Enabled formats: '+template_formats.join(', ')+'.'};
  if(!designReview&&['create_draft','update_draft'].includes(tool.name))return withoutDesignReviewFields(tool);
  return tool;
 });
 const advertised=[...core,...tools,...[...handlers.values()].map(record=>record.definition)];
 return forAgent?advertised.filter(tool=>allowsAgentTool(runtime,workflow,tool,codexTools)):advertised;
}
function withoutDesignReviewFields(tool){
 const {bridge_axis,component_checks,...properties}=tool.inputSchema.properties;
 return {...tool,inputSchema:{...tool.inputSchema,properties}};
}
async function checkFeature(name){
 if(name!=='import_building_template')return;
 const {extensions,error}=await extensionRuntime();
 if(error)throw Error(error);
 if(!extensions.building_templates)throw Error('工坊未启用模板导入插件，请先安装并启用');
}
const tabViews=tabViewService({
 folder,atomic,read,
 stamp(){const w=worldIndex();return JSON.stringify([w.revision,w.environment_revision,planning.read().revision,modAdapterRevision(),
  fs.readdirSync(folder('drafts')).filter(name=>name.endsWith('.json')).sort().map(name=>{
   const stat=fs.statSync(path.join(ROOT,'drafts',name),{throwIfNoEntry:false});return [name,stat?.mtimeMs,stat?.size];
  })]);},
 async prepare(args){
  const w=worldIndex();
  if(!w.pristine_void)await ensureVanillaAssets(w.minecraft);
  ensurePackAnimationMetadata(path.join(PROJECT,'assets'),ROOT);
  if(args.kind==='panorama')return maps.execute('open_world_scene',{view_id:args.view_id,label:args.label,prepare:true});
  if(args.kind==='draft')return designs.execute('preview_draft',{draft_id:args.draft_id,mode:args.mode,reveal_changes:args.reveal_changes,reuse_preview_id:args.region_id,prepare:true});
  if(args.region_id){
   try{
    const cached=loadRegionData(args.region_id);
    if(args.kind==='region'||cached.region.world_revision===w.revision&&
      (cached.region.construction_visibility??'')===(maps.construction(w)?.visibility_revision??''))
     return {kind:'display',...cached,saved:true};
   }catch(error){if(args.kind!=='detail'||!['ENOENT','SNAPSHOT_UNAVAILABLE'].includes(error.code))throw error;}
  }
  if(args.kind!=='detail'||!Array.isArray(args.point)||args.point.length!==3)throw Error('没有可重新打开的三维位置');
  const [x,y,z]=args.point;
  return maps.browse({x:Math.floor(x),y,z:Math.floor(z),view_id:args.view_id,label:args.label,plan_id:args.plan_id,prepare:true});
 },
 commit(view){
  const r=view.region;
  if(view.saved){
   if(region(r.id).snapshot_hash!==r.snapshot_hash)return {stale:true};
  }else{
   const pins=saveSnapshot(view.snapshot);
   if(pins.snapshot_hash!==r.snapshot_hash)throw Error('预览快照不一致');
   store.savePreview(r);
  }
  atomic(path.join(ROOT,'current-region.json'),{id:r.id});
  if(!view.saved)store.compact();
  return {region_id:r.id,snapshot_hash:r.snapshot_hash};
 }
});
const convertDesign=designConversion({folder,atomic});
TOOLS.push({name:'world_source',description:'Read the configured local Anvil save.',inputSchema:schema({}),annotations:{readOnlyHint:true}});
const worldDimension={type:'string',enum:Object.keys(dimensions)};
TOOLS.push(
 {name:'read_editor_state',description:'Read the workspace session and pending form edits.',inputSchema:schema({}),annotations:{readOnlyHint:true}},
 {name:'save_editor_state',description:'Store a recoverable workspace session separately from saved designs.',inputSchema:schema({state:{type:'object'}},['state'])}
);
TOOLS.push(
 {name:'list_projects',description:'List visible workbench projects and their running windows. Include hidden projects on request.',inputSchema:schema({include_hidden:{type:'boolean'}}),annotations:{readOnlyHint:true}},
 {name:'create_project',description:'Create a separate project with a blank map, a void world, or a selected Anvil folder and dimension.',inputSchema:schema({name:{type:'string'},type:{type:'string'},directory:{type:'string'},dimension:worldDimension},['name','type'])},
 {name:'project_locations',description:'Read the project folder and its separately linked world folder.',inputSchema:schema({id:{type:'string'}},['id']),annotations:{readOnlyHint:true}},
 {name:'rename_project',description:'Rename a project while preserving its identity and data.',inputSchema:schema({id:{type:'string'},name:{type:'string'}},['id','name'])},
 {name:'set_project_hidden',description:'Hide a project from the default list or restore it. Keep the project and save files.',inputSchema:schema({id:{type:'string'},hidden:{type:'boolean'}},['id','hidden'])},
 {name:'delete_project',description:'Permanently delete a closed project folder. External linked saves stay in their original location. Requires explicit confirmation.',inputSchema:schema({id:{type:'string'},confirmed:{type:'boolean'}},['id','confirmed']),annotations:{destructiveHint:true}},
 {name:'open_project',description:'Show the desktop window for a project.',inputSchema:schema({id:{type:'string'}},['id'])}
);
TOOLS.push({name:'save_world_source',description:'Link a complete Anvil save or a folder of .mca regions for read-only preview. Select a dimension explicitly when the folder layout does not identify it.',inputSchema:schema({directory:{type:'string'},dimension:worldDimension},['directory'])});
TOOLS.push(
 {name:'backup_project',description:'Copy the current project to a verified backup folder.',inputSchema:schema({directory:{type:'string'}},['directory'])},
 {name:'restore_project_backup',description:'Restore a verified backup as an independent project.',inputSchema:schema({directory:{type:'string'}},['directory'])},
 {name:'relocate_world_source',description:'Reconnect the same world and dimension at a new path while preserving its existing project identity.',inputSchema:schema({directory:{type:'string'},confirm_legacy:{type:'boolean'},dimension:worldDimension},['directory'])}
);
TOOLS.push({name:'create_void_world',description:'Create a local empty world for a project without a linked world, retaining its planning overlays.',inputSchema:schema({name:{type:'string'}},['name'])});
TOOLS.push({name:'ui_snapshot',description:'Read editor panels in one consistent lightweight response.',inputSchema:schema({}),annotations:{readOnlyHint:true}});
TOOLS.push({name:'render_settings',description:'List the offline workbench resource pack stack and available shader profiles.',inputSchema:schema({}),annotations:{readOnlyHint:true}});
const packOrder={type:'array',items:{type:'string'},maxItems:maxRenderSources,uniqueItems:true},shaderPack={type:'string'};
TOOLS.push({name:'load_mod_assets',description:'Inspect local mod JARs and refresh resources already enabled in the project. Preserve the load order and activation. Set scan_only to inspect without refreshing.',inputSchema:schema({scan_only:{type:'boolean'}})});
TOOLS.push(
 {name:'save_render_settings',description:'Set the resource pack stack, the offline shader, or both. Omitted settings are retained.',inputSchema:schema({pack_order:packOrder,shader:shaderPack})},
 {name:'set_resource_packs',description:'Apply an ordered stack of installed resource packs from low to high priority. Pass an empty array for vanilla resources.',inputSchema:schema({pack_order:packOrder},['pack_order'])},
 {name:'set_shader_pack',description:'Select an installed Iris shader pack by ID or use off to disable it. Check native compatibility when the current desktop window is running.',inputSchema:schema({shader:shaderPack},['shader'])},
 {name:'get_render_state',description:'Read the resource packs and shader loaded by the current desktop window, plus the active viewport and render status.',inputSchema:schema({}),annotations:{readOnlyHint:true}}
);
TOOLS.push({name:'release_gpu_cache',description:'Release the current desktop GPU cache and return to the map. Existing project tabs remain available and reopen on demand.',inputSchema:schema({})});
TOOLS.push({name:'iris_pack_source',description:'Read shader programs after static compatibility checks.',inputSchema:schema({shader:{type:'string'}},['shader']),annotations:{readOnlyHint:true}});
TOOLS.push({name:'offline_iris_inputs',description:'Read a local Iris ZIP and saved-world light, weather and biome data for resident chunks. Use light_only for subsequent batches with the same pack.',inputSchema:schema({shader:{type:'string'},revision:regionId,environment_revision:regionId,chunk_positions:{type:'array',items:{type:'array',items:integer}},light_only:{type:'boolean'}},['shader']),annotations:{readOnlyHint:true}});
TOOLS.push({name:'capture_current_view',agent:true,description:'Capture exactly the current 3D viewport and preserve the camera and document. Use include_image:false to save the PNG and return only metadata and file paths.',inputSchema:schema({width:{type:'integer'},height:{type:'integer'},include_image:{type:'boolean'}})});
function captureRecord(id){if(!valid(id))throw Error('Invalid capture identity');const dir=path.join(folder('captures'),id),r=read(path.join(dir,'capture.json'));return {...r,capture_id:id,images:r.images.map((img,i)=>({...img,path:path.join(dir,'view-'+i+'.png')}))};}
function captureWithOwner(r){if(r.source==='minecraft_client_stream')return {...r,document_title:'客户端光影'};if(r.source==='workbench_composite_render'&&!r.region_id)return {...r,document_title:'当前完整实景'};if(['saved_anvil_volume_render','saved_anvil_textured_render'].includes(r.source))return {...r,document_title:'全景三维'};if(['saved_world_surface_and_planning','saved_world_slice_and_planning'].includes(r.source))return {...r,document_title:'地图总览'};let owner;try{owner=region(r.region_id);}catch{}return {...r,document_title:owner?.label,entity_id:owner?.entity_id};}
function listCaptureRecords(limit){
 const directory=folder('captures');
 return fs.readdirSync(directory,{withFileTypes:true})
  .filter(entry=>entry.isDirectory()&&valid(entry.name)&&fs.existsSync(path.join(directory,entry.name,'capture.json')))
  .reverse().slice(0,limit).map(entry=>captureWithOwner(captureRecord(entry.name)));
}
const needsVanilla = new Set(['load_region','open_region','browse_world','open_plan_detail','open_world_scene','capture_world_scene','capture_views','preview_draft','world_model_tile','world_model_tiles']);
const emptySceneTools = new Set(['browse_world','open_plan_detail','open_world_scene']);
async function projectWorlds(){
 const plan=fs.existsSync(path.join(ROOT,'planning.json'))?planning.read():null;
 return new Set([...store.listRegions(true).map(r=>r.world_uuid),
  ...(await designs.execute('list_drafts',{include_archived:true})).map(d=>d.world_uuid),
  ...(plan?.objects.length?[plan.world_uuid]:[])].filter(Boolean));
}
async function execute(name,args){
 await checkFeature(name);
 const render=plugins.runtime().render;
 const renderErrors=await activateModAdapters(render),unavailable=new Map(renderErrors.map(item=>[item.id,item.error]));
 if(name==='recent_tool_activity')return activityFiles().slice(0,80).flatMap(file=>{
  try{return [read(path.join(ROOT,'tool-activity',file))];}catch(error){if(error.code==='ENOENT')return [];throw error;}
 });
 if(name==='get_working_context'){
  const project=currentProject(),state=planning.read(),selected=state.objects.find(p=>p.id===state.selected_id);
  let current;try{current=region();}catch{}
  let draft;
  if(current?.draft_id)try{draft=designs.readDraft(current.draft_id);}catch{}
  return {project:{id:project.id,name:project.name},world_uuid:state.world_uuid,planning_revision:state.revision,
   selected_plan:selected?{id:selected.id,name:selected.name,type:selected.type,bounds:planBounds(selected),points:selected.points.length}:null,
   stored_region:current?{id:current.id,bounds:current.bounds,view_id:current.view_id}:null,
   draft:draft?{id:draft.id,revision:draft.revision,changes:Object.keys(draft.changes).length}:null,
   workflow:['inspect_plan','create_draft','edit_draft','preview_draft','export_draft']};
 }
 if(PLUGIN_TOOLS.some(tool=>tool.name===name)||name.startsWith('plugin_generate_')){
  const management=PLUGIN_TOOLS.some(tool=>tool.name===name);
  const before=management&&name!=='list_workbench_plugins'?await extensionRuntime():null;
  const result=await plugins.execute(name,args);
  if(management){
   const runtime=await extensionRuntime();
   if(before)for(const issue of await activateModAdapters(runtime.render))unavailable.set(issue.id,issue.error);
   result.render_changed=!!before&&before.render.map(item=>item.revision).join(':')!==runtime.render.map(item=>item.revision).join(':');
   result.extensions=runtime.extensions;
   result.template_formats=runtime.template_formats;
   result.panels=runtime.panels;
   if(before)result.features_changed=Object.keys(before.extensions).some(id=>before.extensions[id]!==runtime.extensions[id])||
    before.template_formats.join(',')!==runtime.template_formats.join(',')||JSON.stringify(before.panels)!==JSON.stringify(runtime.panels);
   result.plugins=result.plugins?.map(plugin=>{
    const record=runtime.entries.find(entry=>entry.id===plugin.id);
    return record?{...plugin,commands:record.definitions,formats:record.formats,panels:record.panels,error:record.error}:
     unavailable.has(plugin.id)?{...plugin,error:unavailable.get(plugin.id)}:plugin;
   });
  }
  if(before){
   const others=pluginLibrary.roots().filter(root=>root!==ROOT||invocation.getStore()?.origin!=='desktop');
   const replies=await Promise.allSettled(others.map(root=>desktopRequest({kind:'extensions_changed',render_changed:result.render_changed},{root,start:false,timeout:15000})));
   const failed=replies.find(reply=>reply.status==='rejected');if(failed)result.desktop_sync_error=failed.reason.message;
  }
  return result;
 }
 if(name==='read_editor_state'){
  let state=null;
  try{state=read(path.join(ROOT,'editor-state.json'));}catch(error){if(error.code!=='ENOENT')throw error;}
  return {key:hash(ROOT).slice(0,24),state};
 }
 if(name==='save_editor_state'){
  const state=args.state,file=path.join(ROOT,'editor-state.json');
  if(!state||state.version!==1||!Number.isSafeInteger(state.updated_at)||!Array.isArray(state.tabs)||
   !state.forms||typeof state.forms!=='object'||Array.isArray(state.forms)||
   state.tabs.length>100||Buffer.byteLength(JSON.stringify(state))>1_500_000)throw Error('工程会话数据无效或过大');
  if(fs.existsSync(file)&&read(file).updated_at>state.updated_at)return {saved:false};
  atomic(file,state);
  return {saved:true};
 }
 if(name==='list_projects')return listProjects(desktopStatus,{includeHidden:args.include_hidden===true});
 if(name==='project_locations')return projectLocations(args.id);
 if(name==='rename_project')return renameProject(args.id,args.name);
 if(name==='set_project_hidden')return setProjectHidden(args.id,args.hidden);
 if(name==='delete_project')return deleteProject(args.id,args.confirmed,desktopStatus);
 if(name==='create_project'){plugins.initialize();return createProject(args);}
 if(name==='open_project'){
  const project=projectFor(args.id);
  return {...await desktopRequest({kind:'show'},{root:project.root}),id:project.id,name:project.name};
 }
 if(needsVanilla.has(name)){
  const index=worldIndex();
  if(!(emptySceneTools.has(name)&&index.pristine_void))await ensureVanillaAssets(index.minecraft);
  ensurePackAnimationMetadata(path.join(PROJECT,'assets'),ROOT);
 }
 if(name==='world_source')return worldSource();
 if(TAB_VIEW_TOOLS.some(tool=>tool.name===name))return tabViews(name,args);
 if(DESIGN_CONVERSION_TOOLS.some(tool=>tool.name===name))return convertDesign(name,args);
 if(name==='audit_world_version')return auditWorldVersion({targetVersion:args.target_version,folder,atomic});
 if(name==='restore_project_backup'){plugins.initialize();return restoreProjectBackup(args.directory,plugins.restoreLegacyProfile);}
 if(name==='backup_project'){
  let identity;
  if(worldSource()?.error){
   const worlds=await projectWorlds().catch(()=>new Set());
   if(worlds.size===1)[identity]=worlds;
  }
  return backupProject(currentProject(),args.directory,worldLinkForBackup(identity));
 }
 if(name==='relocate_world_source'){
  const dimension=args.dimension??worldSource()?.dimension;
  worldIndex(identifyWorld(args.directory,ROOT,dimension));
  const worlds=await projectWorlds();
  if(worlds.size>1)throw Error('工程内有多个存档身份，请先拆分工程数据');
  const [identity]=worlds;
  return relocateWorldSource(args.directory,identity,args.confirm_legacy,ROOT,dimension);
 }
 if(name==='save_world_source'){
  worldIndex(identifyWorld(args.directory,ROOT,args.dimension));
  const worlds=await projectWorlds();
  if(worlds.size>1)throw Error('工程内有多个存档身份，请先拆分工程数据');
  return saveWorldSource(args.directory,[...worlds][0],ROOT,args.dimension);
 }
 if(name==='create_void_world'){
  const label=typeof args.name==='string'?args.name.trim():'';
  if(!label||label.length>64||/[\u0000-\u001f\u007f]/u.test(label))throw Error('世界名称须为 1 至 64 个字，且不能含控制符');
  const source=worldSource();
  if((source&&!source.error)||(await projectWorlds()).size)throw Error('当前工程已关联世界，原有世界不会被替换');
  const state=planning.read();
  const plan=state.objects.find(p=>p.id===state.selected_id)??state.objects[0];
  const bounds=plan?planBounds(plan):[0,0,0,0];
  const spawn=[Math.floor((bounds[0]+bounds[2])/2),Math.floor(plan?planningFocusY(plan)??64:64),Math.floor((bounds[1]+bounds[3])/2)];
  return {...saveWorldSource(writeVoidWorld(ROOT,label,spawn)),plan_id:plan?.id};
 }
 if(name==='get_render_state')return desktopRequest({kind:'render_state'},{timeout:15000});
 if(name==='release_gpu_cache')return await desktopRequest({kind:'release_gpu_cache'},{start:false})??{released:true,desktop_running:false};
 if(name==='render_settings'||renderSettingsWrites.has(name)){
  let minecraft;
  try{minecraft=worldIndex().minecraft;}catch{}
  const assets=path.join(PROJECT,'assets'),project_key=hash(ROOT).slice(0,24),{extensions,error:extensions_error}=plugins.runtime();
  if(renderSettingsWrites.has(name)){
   if(name!=='load_mod_assets'&&args.pack_order===undefined&&args.shader===undefined)throw Error('请指定材质包顺序或光影包');
   if(name==='set_shader_pack'&&args.shader!=='off'&&desktopStatus().running){
    const shader=readRenderSettings(assets,minecraft,ROOT).shaders.find(entry=>entry.id===args.shader);
    if(!shader?.supported)throw Error(shader?.issues.join(' · ')||'请选择工作台支持的光影配置');
    await desktopRequest({kind:'check_shader_pack',shader:args.shader},{start:false});
   }
   const before=JSON.stringify(readRenderConfig(assets,ROOT)),paths=JSON.stringify(assetRoots(assets,ROOT));
   const result=name==='load_mod_assets'?
    loadModAssets(assets,minecraft,ROOT,{scanOnly:args.scan_only===true||!render.some(plugin=>!unavailable.has(plugin.id))}):
    saveRenderSettings(assets,args,minecraft,ROOT);
   if(name==='load_mod_assets'){
    const installed=(await plugins.execute('list_workbench_plugins',{})).plugins.filter(plugin=>plugin.kind==='mod_render');
    result.mod_adapters=installed.map(plugin=>({namespace:plugin.id.slice(4),enabled:plugin.enabled&&!unavailable.has(plugin.id),title:plugin.title}));
   }
   const reload_assets=paths!==JSON.stringify(assetRoots(assets,ROOT));
   const changed=reload_assets||before!==JSON.stringify(readRenderConfig(assets,ROOT));
   let reply;
   if(changed&&invocation.getStore()?.origin!=='desktop'){
    try{reply=await desktopRequest({kind:'render_settings_changed',reload_assets},{start:false,timeout:15000});}
    catch(error){result.desktop_sync_error=error.message;}
   }
   return {...result,extensions,extensions_error,project_key,changed,reload_requested:reply?.reload?1:0,desktop_applied:reply?.applied?1:0};
  }
  ensurePackAnimationMetadata(assets,ROOT);
  return {...readRenderSettings(assets,minecraft,ROOT),extensions,extensions_error,project_key,render_plugins:renderCatalog(render,unavailable)};
 }
 if(name==='iris_pack_source'||name==='offline_iris_inputs'){
  if(name==='offline_iris_inputs'&&args.light_only===true)return {world:savedIrisInputs(path.join(ROOT,'volume-cache'),args)};
  const pack=nativeIrisSources(path.join(PROJECT,'assets'),args.shader,worldIndex().minecraft,ROOT),issues=checkIrisSupport(pack);
  if(issues.length)throw Error(issues.join(' · '));
  return name==='iris_pack_source'?pack:{pack,world:savedIrisInputs(path.join(ROOT,'volume-cache'),args)};
 }
 if(name==='capture_current_view'){
  const width=args.width??1280,height=args.height??800;
  if(![width,height].every(n=>Number.isInteger(n)&&n>=256&&n<=1920))throw Error('Capture dimensions must be 256..1920');
  const r=await desktopRequest({kind:'capture_viewport',width,height},{timeout:desktopCaptureTimeout});
  if(r.region_id&&loadRegionData(r.region_id).region.snapshot_hash!==r.snapshot_hash)throw Error('Viewport snapshot changed');
  const dir=path.dirname(r.images[0].path);
  freezeWholeScene(ROOT,dir,r.scene_geometry);
  const geometry=JSON.stringify(r.scene_geometry),plans=JSON.stringify(r.planning_snapshot);
  fs.writeFileSync(path.join(dir,'scene-geometry.json'),geometry);fs.writeFileSync(path.join(dir,'planning.json'),plans);
  delete r.scene_geometry;delete r.planning_snapshot;r.scene_geometry_sha256=hash(geometry);r.planning_snapshot_hash=hash(plans);
  fs.writeFileSync(path.join(dir,'capture.json'),JSON.stringify(r));return r;
 }
 if(name==='ui_snapshot'){
  const {id,name:projectName}=currentProject();
  const {extensions,template_formats,panels,error:extensions_error}=await extensionRuntime();
  return {project:{id,name:projectName},backend_pid:process.pid,regions:store.listRegions(true).map(publicRegion),drafts:await designs.execute('list_drafts',{include_archived:true}),history:await designs.execute('list_history',{}),captures:listCaptureRecords(),status:workbenchStatus(),workspace:store.summary(),planning:planning.execute('planning_state',{}),models:models.summary(),extensions,template_formats,panels,extensions_error};
 }
 if(name==='model_library'&&invocation.getStore()?.origin==='desktop')return models.summary();
 if(name==='read_bbmodel'&&invocation.getStore()?.origin==='desktop')return models.read(args.model_id);
 if(name==='world_model_tiles'||MAP_TOOLS.some(t=>t.name===name))return maps.execute(name,args);
 if(PLANNING_TOOLS.some(t=>t.name===name)){const result=planning.execute(name,args);if(name==='inspect_plan')result.designs=(await designs.execute('list_drafts',{})).filter(d=>d.plan_id===result.plan.id||!d.plan_id&&result.plan.detail_entity_id&&d.base_entity_id===result.plan.detail_entity_id);if(!PLANNING_TOOLS.find(t=>t.name===name).annotations?.readOnlyHint&&invocation.getStore()?.origin!=='desktop'){await desktopRequest({kind:'planning_update'});}return result;}
 if(name==='workspace_status')return store.summary();
 if(name==='save_workspace')return store.saveWorkspace(args.label);
 if(name==='compact_storage'){
  store.retention(args.keep_versions,args.preview_versions);const assets=args.purge_archived||args.remove_old_captures?store.cleanupAssets(args.purge_archived,args.remove_old_captures):{freed_bytes:0};const result=store.compact();result.freed_bytes+=assets.freed_bytes;if(assets.removed_assets)result.removed_assets=assets.removed_assets;
  if(args.remove_backups||args.remove_legacy_imports){const targets=[...(args.remove_backups?[path.join(PROJECT,'project-state/config-backups'),path.resolve(PROJECT,'../../.codex-tmp/terraweave-before-editor-workspace'),path.resolve(PROJECT,'../../.codex-tmp/terraweave-retired-binaries'),'D:\\Temp\\TerraWeave-retired-20261117']:[]),...(args.remove_legacy_imports?[path.join(PROJECT,'project-state/imported'),path.join(PROJECT,'project-state/designs')]:[])];const removed=[];let bytes=0;
   if(args.remove_backups)targets.push(path.resolve(PROJECT,'../../.codex-tmp/terraweave-before-map-workflow'));
   const size=p=>fs.lstatSync(p).isSymbolicLink()?0:fs.statSync(p).isDirectory()?fs.readdirSync(p).reduce((n,f)=>n+size(path.join(p,f)),0):fs.statSync(p).size;
   for(const target of targets)if(fs.existsSync(target)){const resolved=fs.realpathSync.native(target);if(path.resolve(resolved).toLowerCase()!==path.resolve(target).toLowerCase())throw Error('Refusing redirected backup cleanup target');bytes+=size(resolved);fs.rmSync(resolved,{recursive:true,force:true});removed.push(resolved);}
   result.removed_backups=removed;result.freed_bytes+=bytes;
  }
  return result;
 }
 if(name==='save_checkpoint'){const r=region(args.region_id);return store.checkpoint(r.id,args.label);}
 if(name==='list_region_versions'){const r=region(args.region_id);return store.revisions(r.id).map(publicRegion);}
 if(DESIGN_TOOLS.some(t=>t.name===name)){
  const result=await designs.execute(name,args);
  if(name==='delete_draft'&&invocation.getStore()?.origin!=='desktop'){
   try{await desktopRequest({kind:'draft_deleted',draft_id:result.id},{start:false,timeout:3000});}
   catch(error){result.desktop_sync_error=error.message;}
  }else if((name==='restore_draft'||name==='update_draft'&&args.visible!==undefined)&&invocation.getStore()?.origin!=='desktop'){
   await desktopRequest({kind:'planning_update'});
  }
  return result;
 }
 if(name==='workbench_status')return workbenchStatus();
 if(name==='show_workbench')return desktopRequest({kind:'show'});
 if(name==='load_region')return loadSaved(args.bounds,args.label);
 if(name==='list_regions')return store.listRegions(args.include_archived).map(publicRegion);
 if(name==='archive_region')return store.archive(args.region_id,args.archived??true);
 if(name==='open_region')return args.reuse_geometry===true?displayRegion(region(args.region_id),'display',undefined,undefined,undefined,true):displayRegion(loadRegionData(args.region_id).region);
 if(name==='refresh_region'){
  const r=liveContext(region(args.region_id)),source=worldIndex();
  if(r.world_uuid&&r.world_uuid!==source.world_uuid||r.dimension&&r.dimension!==source.dimension)throw Error('请先重新关联该区域所属的世界和维度');
  if(r.transient)return refreshTransient(r);
  return loadSaved(r.loaded_bounds,r.label,r.bounds,{notes:r.notes,entity_id:r.entity_id,repair:true});
 }
 if(name==='update_region'){
  const old=loadRegionData(args.region_id).region,label=args.label??old.label,notes=args.notes??old.notes??'';
  if(typeof label!=='string'||!label.trim()||label.length>120||typeof notes!=='string'||notes.length>10000)throw Error('Invalid region title or planning notes');
  const r={...old,id:randomUUID(),label,notes,updated_at:new Date().toISOString()};return displayRegion(r.source==='design_draft'?store.savePreview(r):store.commit(r,old.entity_id),'select');
 }
 if(name==='set_selection'){
  const old=loadRegionData(args.region_id);validateBounds(args.bounds);
  if(!inside(old.snapshot.bounds,args.bounds.slice(0,3))||!inside(old.snapshot.bounds,args.bounds.slice(3)))throw Error('Selection outside displayed snapshot');
  const r={...old.region,id:randomUUID(),label:args.label??old.region.label,bounds:args.bounds};return displayRegion(r.source==='design_draft'?store.savePreview(r):store.commit(r,old.region.entity_id),'select');
 }
 if(name==='inspect_region')return inspect(args.region_id);
 if(name==='read_region_blocks'){
  const d=loadRegionData(args.region_id),offset=args.offset??0,limit=args.limit??256;
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>512||args.include_air!==undefined&&typeof args.include_air!=='boolean')throw Error('Invalid block page');
  const rows=entries(d,args.include_air??true);if(offset>rows.length)throw Error('Offset exceeds position count');
  return {region:publicRegion(d.region),total:rows.length,offset,next_offset:offset+limit<rows.length?offset+limit:null,blocks:rows.slice(offset,offset+limit).map(([k,state])=>({coordinate:k.split(',').map(Number),state}))};
 }
 if(name==='capture_views'){
  const r=loadRegionData(args.region_id).region,width=args.width??1024,height=args.height??768;
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<256||height<256||width>1920||height>1920)throw Error('Capture dimensions must be integers from 256 to 1920');
  const angles=args.angles??['north','south','east','west','top','isometric'];
  if(!Array.isArray(angles)||angles.length>6||angles.some(a=>!['north','south','east','west','top','isometric'].includes(a)))throw Error('Invalid capture angles');
  const views=args.views??[];if(!Array.isArray(views)||views.length>8||views.some(v=>!v||typeof v.name!=='string'||v.name.length>80||['position','target'].some(k=>!Array.isArray(v[k])||v[k].length!==3||!v[k].every(Number.isFinite))))throw Error('Invalid custom cameras');
  if(!(views.length||angles.length))throw Error('At least one view required');
  for(const key of ['min_y','max_y'])if(args[key]!==undefined&&(!Number.isSafeInteger(args[key])||args[key]<r.loaded_bounds[1]||args[key]>r.loaded_bounds[4]))throw Error('Cutaway is outside loaded height');
  if(args.min_y!==undefined&&args.max_y!==undefined&&args.min_y>args.max_y)throw Error('Reversed cutaway');
  if(args.show_selection!==undefined&&typeof args.show_selection!=='boolean')throw Error('show_selection must be true or false');
  const display_mode=args.display_mode??(r.preview_mode==='diff'?'editor':'scene');if(!['scene','editor'].includes(display_mode))throw Error('Unknown scene display mode');
  let planningSnapshot;if(args.show_plans){planningSnapshot=planning.publicState(planning.read());await desktopRequest({kind:'planning_update'});}
  const result=await desktopRequest({kind:'capture',region_id:r.id,snapshot_hash:r.snapshot_hash,view_metadata:{entity_id:r.entity_id,is_current_revision:r.is_current_revision,revision_count:r.revision_count,last_verified_at:r.last_verified_at},width,height,angles:views.length?[]:angles,views,min_y:args.min_y??r.loaded_bounds[1],max_y:args.max_y??r.loaded_bounds[4],show_selection:args.show_selection??true,show_grid:args.show_grid??false,show_plans:args.show_plans??false,show_invisible:args.show_invisible??false,display_mode});
  if(result.region_id!==r.id||result.snapshot_hash!==r.snapshot_hash)throw Error('Capture belongs to a different region');if(planningSnapshot){if(result.planning_revision!==planningSnapshot.revision)throw Error('3D planning overlay revision mismatch');const folder=path.dirname(result.images[0].path),bytes=JSON.stringify(planningSnapshot);fs.writeFileSync(path.join(folder,'planning.json'),bytes);result.planning_snapshot_hash=hash(bytes);fs.writeFileSync(path.join(folder,'capture.json'),JSON.stringify(result));}return result;
 }
 if(name==='list_captures')return listCaptureRecords(50);
 if(name==='delete_captures')return store.deleteCaptures(args.capture_ids);
 if(name==='read_capture'){const r=captureRecord(args.capture_id);for(const img of r.images)if(hash(fs.readFileSync(img.path))!==img.sha256)throw Error('Saved capture image changed');return r;}
 throw Error('Unknown workbench tool');
}
export async function callTool(name,args={},context={}){return invocation.run(context,()=>invokeTool(name,args));}
const navigationFields={move_speed:[0.1,2048],wheel_sensitivity:[1,100]};
async function invokeTool(name,args={}){
 if((name==='read_navigation_preferences'||name==='save_navigation_preference')&&invocation.getStore()?.origin==='desktop'){
  const file=field=>path.join(primaryRoot,'preferences',field+'.json');
  if(name==='save_navigation_preference'){
   const {field,value}=args;
   if(!Object.hasOwn(navigationFields,field)||!Number.isFinite(value))throw Error('无效的导航参数');
   const [min,max]=navigationFields[field],saved=Math.max(min,Math.min(max,value));
   atomic(file(field),saved);return saved;
  }
  const result={};
  for(const [field,[min,max]] of Object.entries(navigationFields)){
   try{
    const value=read(file(field));
    if(Number.isFinite(value))result[field]=Math.max(min,Math.min(max,value));
   }catch(error){if(error.code!=='ENOENT')throw error;}
  }
  return result;
 }
 if(name==='workbench_panel_event'&&invocation.getStore()?.origin==='desktop'){
  const {entries,agentWorkflows,handlers,tools}=await extensionRuntime();
  const entry=entries.find(e=>e.id===args.plugin&&e.revision===args.revision&&e.panels?.some(p=>p.id===args.panel));
  if(!entry)throw Error('面板已停用或变更');
  const context={root:ROOT,project:PROJECT,primary:primaryRoot,selection:args.selection};
  if(args.plugin==='codex_workbench'){
   const revisions=[...handlers].map(([name,{entry}])=>[name,entry.revision]).sort();
   context.mcpToolRevision=hash(JSON.stringify([revisions,tools]));
  }
  if(args.plugin==='ai_chat'||args.plugin==='codex_workbench'){
   if(args.event?.action==='state')context.agentWorkflows=[...agentWorkflows.values()].map(({id,pluginTitle,title,requires})=>({id,pluginTitle,title,requires}));
   if(args.plugin==='ai_chat'&&args.event?.action==='send'&&args.event.workflow!==undefined){
    context.agentWorkflow=agentWorkflows.get(args.event.workflow);
    if(!context.agentWorkflow)throw Error('工作流已停用，请重新选择');
    validateWorkflowTarget(context.agentWorkflow,args.selection,args.event.workflowTarget);
   }
  }
  const result=await entry.worker.request('panel',args.panel,args.event,context);
  return args.event?.action==='view'&&typeof result==='string'?withPanelContext(result):result;
 }
 if(name==='workbench_render_plugins'&&invocation.getStore()?.origin==='desktop'){
  const pluginsList=plugins.runtime().render,errors=await activateModAdapters(pluginsList);
  return renderCatalog(pluginsList,new Map(errors.map(item=>[item.id,item.error])));
 }
 if(name==='workbench_renderer_source'&&invocation.getStore()?.origin==='desktop'){
  const renderer=plugins.runtime().render.find(item=>item.id===args.plugin&&item.revision===args.revision)?.renderer;
  if(!renderer)throw Error('模组适配已停用或变更');
  return renderer;
 }
 const core=TOOLS.find(tool=>tool.name===name);
 const {agent,workflowToken,codexTools}=invocation.getStore()??{};
 if(core&&!core.agent&&agent)throw Error('此工具未开放给内置 Agent');
 const dynamic=!core||workflowToken!==undefined?await extensionRuntime():null;
 const handler=dynamic?.handlers.get(name);
 const desktopRead=invocation.getStore()?.origin==='desktop'&&sceneModelReads.has(name);
 const privateModelTool=desktopRead?{inputSchema:schema(name==='read_bbmodel'?{model_id:regionId}:{},name==='read_bbmodel'?['model_id']:[]),annotations:{readOnlyHint:true}}:
  invocation.getStore()?.origin==='desktop'&&name==='world_model_tiles'?{inputSchema:schema({world_revision:regionId,tiles:{type:'array'}},['world_revision','tiles']),annotations:{readOnlyHint:true}}:null;
 const tool=core??handler?.definition??dynamic?.tools.find(tool=>tool.name===name)??privateModelTool;
 if(!tool)throw Error('Unknown or disabled workbench tool');
 if(agent&&dynamic&&!allowsAgentTool(dynamic,selectedAgentWorkflow(dynamic,workflowToken),tool,codexTools))throw Error('当前 Agent 任务未开放此工具');
 if(!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).some(k=>!(k in tool.inputSchema.properties)))throw Error('Invalid tool arguments');
 for(const key of tool.inputSchema.required)if(!(key in args))throw Error('Missing '+key);
 for(const key of ['archived','include_archived','visible','preserve_selection','refresh','keep_camera','allow_saved','forget_history','remove_backups','remove_legacy_imports','purge_archived','remove_old_captures','show_grid','show_plans','show_invisible','show_selection','reset','include_image'])if(args[key]!==undefined&&typeof args[key]!=='boolean')throw Error(key+' must be a boolean');
 if(args.navigation_id!==undefined&&!valid(args.navigation_id))throw Error('Invalid navigation ID');
 if(args.physics!==undefined&&typeof args.physics!=='boolean')throw Error('Physics must be true or false');
 if(name==='load_region'){validateBounds(args.bounds);if(args.bounds.some((v,i)=>i<3&&args.bounds[i+3]-v>=128))throw Error('Preview spans at most 128 blocks along each axis');}
 async function call(){
  if(!handler)return execute(name,agent&&name==='world_scene_info'?{...args,summary_only:true}:args);
  const current=(await extensionRuntime()).handlers.get(name);
  if(!current||current.entry.worker!==handler.entry.worker)throw Error('此插件已停用或更新，请重新调用');
  if(current.operation)return pluginHostReads.get(current.operation)(args);
  const source=worldSource();
  const result=await handler.entry.worker.request('tool',name,args,{root:ROOT,planning:planning.read(),world_uuid:source?.world_uuid??null,paper_world_uuid:source?.paper_world_uuid??null});
  if(handler.entry.id==='terrain_design'&&name==='generate_terrain_project'&&result?.complete){
   const project=importTerrainProject(ROOT,args.design_id,args.revision);
   const delivery={...result,project_id:project.id,project_name:project.name,project_directory:project.project_directory,
    terrain_directory:project.directory,minecraft:'1.20.1',chunks:project.chunks,imported:true,reused_project:project.reused};
   if(!project.reused&&desktopStatus(ROOT).running){
    try{await desktopRequest({kind:'show'},{root:project.project_directory});delivery.opened=true;}
    catch(error){delivery.opened=false;delivery.open_error=error.message;}
   }
   return delivery;
  }
  if(!tool.annotations?.readOnlyHint&&name!=='export_arcartx_decorations'&&invocation.getStore()?.origin!=='desktop'&&handler.entry.id==='model_library')
   await desktopRequest({kind:'models_update'},{start:false}).catch(()=>null);
  return result;
 }
 if(tool.annotations?.readOnlyHint)return call();
 if(name.startsWith('plugin_generate_')&&args.apply_token===undefined)return execute(name,args);
 if(['create_project','open_project','rename_project','set_project_hidden','delete_project','save_editor_state','restore_project_backup','audit_world_version','release_gpu_cache'].includes(name))return execute(name,args);
 const renderWrite=renderSettingsWrites.has(name);
 const lock=renderWrite?path.join(PROJECT,'assets','render-settings.lock'):path.join(ROOT,'operation.lock');
 fs.mkdirSync(path.dirname(lock),{recursive:true});let fd;
 const deadline=Date.now()+170000;
 while(fd===undefined){try{fd=fs.openSync(lock,'wx');}catch(error){if(error.code!=='EEXIST')throw error;let owner;try{owner=fs.readFileSync(lock,'utf8');}catch{}if(/^\d+$/.test(owner??'')){let alive=true;try{process.kill(Number(owner),0);}catch(e){if(e.code==='ESRCH')alive=false;}if(!alive){try{if(fs.readFileSync(lock,'utf8')===owner)fs.unlinkSync(lock);}catch{}continue;}}if(Date.now()>deadline)throw Error('工作台操作仍未结束，请稍后重试');await sleep(100);}}
 try{fs.writeSync(fd,String(process.pid));if(!renderWrite)store.initialize();const result=await call();if(!renderWrite&&!handler&&!metadataWrites.has(name)&&!PLUGIN_TOOLS.some(tool=>tool.name===name)&&!result?.preview_reused)try{store.compact();}catch(e){if(result&&!Array.isArray(result))result.storage_warning=e.message;}return result;}finally{fs.closeSync(fd);fs.unlinkSync(lock);}
}
const loggedActions=new Set(['save_plan','delete_plan','create_draft','edit_draft','preview_draft','export_draft','review_draft','import_building_template']);
let clientName='MCP 客户端';
function activityFiles(){
 try{return fs.readdirSync(path.join(ROOT,'tool-activity')).filter(name=>name.endsWith('.json')).sort().reverse();}
 catch(error){if(error.code==='ENOENT')return [];throw error;}
}
function logActivity(name,args,result,error){
 if(!loggedActions.has(name)&&!name.startsWith('plugin_generate_'))return;
 try{
  const time=Date.now(),folder=path.join(ROOT,'tool-activity');
  atomic(path.join(folder,time+'-'+randomUUID()+'.json'),{time,client:clientName,tool:name,
   draft_id:args?.draft_id??result?.draft_id??(name==='create_draft'?result?.id:undefined),
   revision:result?.draft_revision??result?.revision,ok:!error,error:error?String(error.message??error).slice(0,220):undefined});
  for(const old of activityFiles().slice(128))fs.rmSync(path.join(folder,old),{force:true});
 }catch(error){console.error('工具回执记录失败',error.message);}
}
async function handle(q,forAgent=false,workflowToken,codexTools=false){
 if(q.id===undefined)return null;const ok=result=>({jsonrpc:'2.0',id:q.id,result});
 if(q.method==='initialize'&&typeof q.params?.clientInfo?.name==='string')clientName=q.params.clientInfo.name.slice(0,80);
 if(q.method==='initialize')return ok({protocolVersion:'2025-06-18',capabilities:{tools:{listChanged:true}},serverInfo:{name:'TerraWeave',version},instructions:'TerraWeave offline map planning and saved-world preview. For AI construction, assign every authored area to a planning object before drafting. Use planning_state and inspect_plan to reuse a suitable plan, or save_plan to create one. Pass its plan_id to create_draft and use the same plan for refinements of the same area. Use separate plans for independently hideable parts. Directly generated terrain, water, trees and paths need their own planning ownership recorded in the project. For a generated save verify hide and show in both panoramic and local 3D. After applying, check the committed write receipt and that hiding and showing the plan updates its built blocks, then restore the prior visibility. Use export_draft to hand off an immutable revision to the separate world writer MCP. open_world_scene renders complete block models and textures with a free camera; do not replace visible scenery with colored voxels. get_scene_view reads the actual user camera. capture_world_scene defaults to that observed view and freezes block states, model geometry and texture atlas; explicit angles/custom cameras remain available. inspect_captured_scene verifies its exact source. show_invisible reveals barrier glyphs without changing world blocks. planning_state and inspect_plan provide selected map geometry and notes; save_plan supports areas/routes/markers independent of chunk size. Hide/show is separate from deletion. capture_map freezes map planning geometry. browse_world/open_plan_detail enter a saved-world detail view; create_draft with plan_id supports sparse world-scale designs. capture_views supports precise cameras and cutaways. Distinguish saved-world renders, live blocks, planning and drafts; workbench lighting/animation differs from Minecraft-client screenshots. Repeated navigation reuses bounded caches.'});
 if(q.method==='ping')return ok({});
 if(q.method==='tools/list')try{return ok({tools:await advertisedTools(forAgent,workflowToken,codexTools)});}
 catch(error){return {jsonrpc:'2.0',id:q.id,error:{code:-32000,message:error.message}};}
 if(q.method==='tools/call')try{
  const r=await callTool(q.params.name,q.params.arguments??{},{agent:forAgent,workflowToken,codexTools}),content=[{type:'text',text:JSON.stringify(r)}];
  logActivity(q.params.name,q.params.arguments,r);
  const terrainPreview=q.params.name==='preview_terrain_design'&&q.params.arguments?.include_image===true;
  if(terrainPreview||q.params.arguments?.include_image!==false&&['capture_views','read_capture','capture_map','capture_world_scene','capture_current_view'].includes(q.params.name)){
   for(const img of r.images){
    if(terrainPreview&&(path.dirname(path.resolve(img.path))!==path.join(ROOT,'authoring','terrain-previews')||
       !/^[a-f0-9-]+\.png$/.test(path.basename(img.path))))throw Error('无效的地形预览路径');
    const bytes=fs.readFileSync(img.path);
    if(terrainPreview&&hash(bytes)!==img.sha256)throw Error('地形预览文件已修改');
    content.push({type:'image',mimeType:'image/png',data:bytes.toString('base64')});
   }
  }
  return ok({content,isError:false});
 }catch(e){if(typeof q.params?.name==='string')logActivity(q.params.name,q.params.arguments,null,e);return ok({content:[{type:'text',text:JSON.stringify({error:e.message})}],isError:true});}
 return {jsonrpc:'2.0',id:q.id,error:{code:-32601,message:'Method not found'}};
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
 plugins.runtime();
 if(process.argv[2]==='--stdio'){
  const forAgent=process.argv.includes('--agent-tools',3);
  const workflowToken=forAgent?process.argv.slice(3).find(argument=>argument.startsWith('--agent-workflow='))?.slice('--agent-workflow='.length):undefined;
  const codexTools=forAgent&&workflowToken===undefined&&process.argv.includes('--codex-workbench-tools',3);
  const toolListKey=()=>advertisedTools(forAgent,workflowToken,codexTools).then(tools=>JSON.stringify(tools),()=>null);
  let previousTools=await toolListKey(),ready=false;
  fs.watchFile(pluginLibrary.file,{persistent:false,interval:500},async()=>{
   const current=await toolListKey();
   if(ready&&current!==previousTools)process.stdout.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/tools/list_changed'})+'\n');
   previousTools=current;
  });
  let pending='',chain=Promise.resolve();process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>{pending+=chunk;if(pending.length>4*1024*1024){process.stdin.destroy();process.exitCode=1;return;}let n;while((n=pending.indexOf('\n'))>=0){const line=pending.slice(0,n);pending=pending.slice(n+1);if(!line.trim())continue;chain=chain.then(async()=>{try{const q=JSON.parse(line);if(q.method==='notifications/initialized')ready=true;const r=await handle(q,forAgent,workflowToken,codexTools);if(r)process.stdout.write(JSON.stringify(r)+'\n');}catch{process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid JSON'}})+'\n');}});}});
 }else{
  try{let q;if(process.argv[2]==='--json'){let input='';process.stdin.setEncoding('utf8');for await(const chunk of process.stdin)input+=chunk;q=JSON.parse(input);}else q={tool:process.argv[2]??'workbench_status',args:JSON.parse(process.argv[3]??'{}')};process.stdout.write(JSON.stringify(await callTool(q.tool,q.args??{},{viewEpoch:q.view_epoch}))+'\n');}catch(e){process.stdout.write(JSON.stringify({error:e.message})+'\n');process.exitCode=1;}
 }
}
