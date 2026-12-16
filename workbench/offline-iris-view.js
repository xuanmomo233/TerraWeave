import {invoke} from '@tauri-apps/api/core';
import {Matrix4,Vector3} from 'three';
import {createTextureAtlas,preparedModelParts} from './textured-world.js';
import {decorationMatrix} from './decoration-motion.js';
import {awaitTextures} from './model-terrain.js';
import {callWorkbench,invokeProject} from './workbench-api.js';
import {cameraMedium} from './tools/fluid-shape.mjs';
import {celestial,effectiveDayTime} from './scene-lighting.js';
import {LegacyFluidFog,legacyOverworldAtmosphere,legacyBiomeEffect} from './vanilla-atmosphere.js';
import {panoramaAtlasSignature,seedPanoramaAtlas,untilPanoramaAbort} from './panorama-viewport.js';


const blockEntity=/^minecraft:(?:conduit|chest|trapped_chest|ender_chest|.*_bed|.*_banner|.*_sign|.*_head|.*_skull|.*shulker_box|end_portal)(?:\[|$)/;
const celestialUp=new Vector3(0,1,0);
const toArray=attribute=>Array.from(attribute.array);
const moonNames=['full_moon','waning_gibbous','third_quarter','waning_crescent','new_moon','waxing_crescent','first_quarter','waxing_gibbous'];

async function celestialTextures(minecraft){
 const read=name=>invokeProject('read_asset',{name:'minecraft/textures/environment/'+name+'.png',minecraft});
 try{return await Promise.all([read('sun'),read('moon_phases')]);}
 catch{
  const [sun,...directory]=await Promise.all([read('celestial/sun'),...moonNames.map(name=>read('celestial/moon/'+name))]);
  const phases=await Promise.all(directory.map(async url=>{
   const image=new Image();image.src=url;await image.decode();return image;
  }));
  const size=Math.max(...phases.map(p=>Math.max(p.width,p.height))),canvas=document.createElement('canvas');
  canvas.width=size*4;canvas.height=size*2;
  const ctx=canvas.getContext('2d');ctx.imageSmoothingEnabled=false;
  phases.forEach((phase,i)=>ctx.drawImage(phase,i%4*size,Math.floor(i/4)*size,size,size));
  return [sun,canvas.toDataURL('image/png')];
 }
}

function entityId(state,rules,water){
 const [name,properties='']=state.replace(/\]$/,'').split('[');
 const values=new Set(properties.split(','));
 const matches=rules.filter(r=>r.name===(water?'minecraft:water':name)&&r.properties.every(p=>values.has(p)));
 matches.sort((a,b)=>b.properties.length-a.properties.length);
 return matches[0]?.id??-1;
}
function positionsFor(tile,group,cut){
 const out=[];
 for(const n of group.positions){
  const point=[n%32+tile.bounds[0],Math.floor(n/1024)-64,Math.floor(n/32)%32+tile.bounds[2]];
  if(cut&&point.every((v,i)=>v>=cut[i]&&v<=cut[i+3]))continue;
  out.push(point);
 }
 return out;
}
export const nativeTerrainLimit=7_000_000;
export const irisCaptureTileLimit=125;
const loadedTiles=lod=>lod.enabled?[...lod.meshes.values()].map(group=>group.userData.tile):[];
function modelMeshes(group){
 const result=[];
 group?.traverseVisible(node=>{if(node.isMesh)result.push(node);});
 return result;
}
function previewMeshes(data){
 return [...modelMeshes(data.modelGroup),...(!data.region?.panorama?(data.chunks?.motionMeshes?.()??[]):[]),
  ...(data.lod?.enabled?(data.lod.motionMeshes?.()??[]).filter(mesh=>mesh.visible):[])];
}
function lightPositions(data,tiles=loadedTiles(data.lod)){
 const keys=new Set();
 const column=(x,z)=>{keys.add(x+','+z);};
 for(const tile of tiles){
  for(let z=tile.z*2-1;z<=tile.z*2+2;z++)for(let x=tile.x*2-1;x<=tile.x*2+2;x++)column(x,z);
 }
 if(!data.region.panorama){
  const b=data.snapshot.bounds;
  for(let z=Math.floor(b[2]/16)-1;z<=Math.floor(b[5]/16)+1;z++){
   for(let x=Math.floor(b[0]/16)-1;x<=Math.floor(b[3]/16)+1;x++)column(x,z);
  }
 }
 return [...keys].sort().map(key=>key.split(',').map(Number));
}

function meshSource(geometry,material,atlas,stage){
 const {x,y,w,h}=atlas.rects.get(material.map)??atlas.white,d=atlas.dimension;
 const color=material.color?.getHex()??0xffffff;
 return {positions:toArray(geometry.getAttribute('position')),normals:toArray(geometry.getAttribute('normal')),
  uvs:toArray(geometry.getAttribute('uv')),indices:geometry.index?Array.from(geometry.index.array):null,
  rect:[x/d,1-(y+h)/d,w/d,h/d],color:[color>>16&255,color>>8&255,color&255],stage};
}

function terrainItems({lod,chunks,snapshot,region},tiles=loadedTiles(lod),includeLocal=true,motionTime){
 const items=[],missing=new Set();
 for(const tile of tiles){
  for(const g of tile.groups){
   const parts=preparedModelParts(g);if(!parts.length)continue;
   const positions=positionsFor(tile,g,region.panorama?null:snapshot.bounds);
   if(!positions.length)continue;
   for(const part of parts){
    if(part.motion&&motionTime===undefined)continue;
    if(part.material.wireframe)missing.add(g.state);
    else items.push({geometry:part.geometry,material:part.material,state:g.state,positions,motion:part.motion,motionTime});
   }
  }
 }
 if(includeLocal&&!region.panorama)for(const mesh of chunks.meshes()){
  if(mesh.userData.motion)continue;
  const {ps,s}=mesh.userData;
  if(!ps?.length||!s||/^minecraft:(?:barrier|structure_void|light)(\[|$)/.test(s))continue;
  if(mesh.material.wireframe)missing.add(s);
  else items.push({geometry:mesh.geometry,material:mesh.material,state:s,positions:ps.map(cell=>cell.p)});
 }
 return {items,missing};
}

function terrainSourceBuilder(atlas,pack){
 const models=[],batches=[],cache=new Map(),ids=new Map();
 const add=({geometry,material,state,positions,motion,motionTime})=>{
  const water=!!material.userData.water;
  const stage=material.transparent?'gbuffers_water':blockEntity.test(state)?'gbuffers_block':'gbuffers_terrain';
  const key=[geometry.id,material.id,stage,motionTime??''].join(':');
  let model=cache.get(key);
  if(model===undefined){
   model=models.length;cache.set(key,model);
   if(motion){
    const posed=geometry.clone().applyMatrix4(decorationMatrix(motion,motionTime));
    models.push(meshSource(posed,material,atlas,stage));
    posed.dispose();
   }else models.push(meshSource(geometry,material,atlas,stage));
  }
  const idKey=water?'minecraft:water':state;
  if(!ids.has(idKey))ids.set(idKey,entityId(state,pack.block_rules,water));
  batches.push({model,positions,entity:ids.get(idKey)});
 };
 return {models,batches,add};
}
function terrainSources(items,atlas,pack){
 const {models,batches,add}=terrainSourceBuilder(atlas,pack);
 for(const item of items)add(item);
 return {models,batches};
}
async function backgroundSources(items,atlas,pack,current){
 const {models,batches,add}=terrainSourceBuilder(atlas,pack);
 let deadline=performance.now()+8;
 for(const item of items){
  add(item);
  if(performance.now()>=deadline){
   await yieldPreparation();
   if(!current())return null;
   deadline=performance.now()+8;
  }
 }
 return {models,batches};
}

const yieldPreparation=()=>globalThis.scheduler?.yield?.()??new Promise(resolve=>setTimeout(resolve,0));
async function collectScene(data,placed,inputs,animationTime,header=false,current,previousAtlas,captureAtlas){
 const {lod,snapshot}=data;
 const tiles=header?[]:loadedTiles(lod);
 const residentAtlas=header?null:data.panoramaResidentAtlas;
 const keys=residentAtlas?[...lod.meshes.values()].flatMap(({userData:{tile,profile,visibility_key}})=>
  profile&&!profile.animated&&!profile.materials.some(material=>material.wireframe)?[
   {key:JSON.stringify([tile.x+','+tile.z,visibility_key??'']),x:tile.x,z:tile.z}]:[]):[];
 const {items,missing}=terrainItems(data,[]);
 for(const [i,tile] of tiles.entries()){
  const next=terrainItems(data,[tile],false);
  for(const item of next.items)items.push(item);
  for(const state of next.missing)missing.add(state);
  if(i%8===7){
   await yieldPreparation();
   if(current&&!current())return null;
  }
 }
 if(!header&&!items.length&&!placed.length)throw Error(missing.size?'离线光影缺少可渲染方块模型':'离线场景尚未准备好');
 const modelMaterials=placed.map(mesh=>mesh.material);
 await awaitTextures([...items.map(item=>item.material),...modelMaterials]);
 const shared=lod.atlas&&items.every(item=>!item.material.map||lod.atlas.rects.has(item.material.map));
 const useResidentAtlas=residentAtlas?.atlas.extend(items.map(item=>item.material.map));
 const textureAtlas=captureAtlas??(useResidentAtlas?residentAtlas.atlas:shared?lod.atlas:createTextureAtlas(items.map(item=>item.material),previousAtlas));
 const ownsAtlas=!captureAtlas&&!useResidentAtlas&&!shared;
 let modelAtlas;
 try {
  textureAtlas.animate(animationTime);
  const sources=current?await backgroundSources(items,textureAtlas,inputs.pack,current):terrainSources(items,textureAtlas,inputs.pack);
  if(!sources){if(ownsAtlas)textureAtlas.texture.dispose();return null;}
  const {models,batches}=sources;
  let placements,placementAtlas;
  if(placed.length){
   modelAtlas=createTextureAtlas(modelMaterials);
   const modelIds=new Map();
   placements=placed.map(({geometry,material,userData})=>{
    const stage=userData.irisStage??'gbuffers_block';
    const key=[geometry.id,material.id,stage,!!userData.fullBright].join(':');
    if(!modelIds.has(key)){
     modelIds.set(key,models.length);
     models.push({...meshSource(geometry,material,modelAtlas,stage),full_bright:!!userData.fullBright});
    }
    return modelIds.get(key);
   });
   placementAtlas=modelAtlas.canvas.toDataURL('image/png');
  }
  const [sun,moon]=await celestialTextures(snapshot.minecraft);
  return {scene:{models,batches,placements,placement_atlas:placementAtlas,atlas:textureAtlas.canvas.toDataURL('image/png'),
   atlas_mip:Math.floor(Math.log2(textureAtlas.tileSize)),placement_atlas_mip:Math.floor(Math.log2(modelAtlas?.tileSize??1)),sun,moon,light:inputs.world.chunks,origin:snapshot.bounds.slice(0,3),
   ...(useResidentAtlas?{panorama_residency:{scope:residentAtlas.scope,keys}}:{})},missing:[...missing],atlas:textureAtlas,
   atlasVersion:textureAtlas.texture.version,ownsAtlas,placed};
 }catch(error){if(ownsAtlas)textureAtlas.texture.dispose();throw error;}
 finally{modelAtlas?.texture.dispose();}
}

function* previewParts({models,batches,light}){
 let group=[],size=0;
 for(const model of models){
  const entries=model.positions.length+model.normals.length+model.uvs.length+(model.indices?.length??0);
  if(group.length&&size+entries>32000){yield {models:group};group=[];size=0;}
  group.push(model);size+=entries;
 }
 if(group.length)yield {models:group};
 group=[];size=0;
 for(const batch of batches){
  for(let start=0;start<batch.positions.length;start+=8192){
   const count=Math.min(batch.positions.length-start,8192);
   if(group.length&&size+count>8192){yield {batches:group};group=[];size=0;}
   group.push(count===batch.positions.length?batch:{...batch,positions:batch.positions.slice(start,start+count)});
   size+=count;
  }
 }
 if(group.length)yield {batches:group};
 for(let i=0;i<light.length;i+=6)yield {light:light.slice(i,i+6).map(chunk=>({...chunk,sections:chunk.sections.map(({y,block,sky})=>({y,block,sky}))}))};
}

function biomeAt(world,p){
 const [x,y,z]=p.map(Math.floor);
 const chunk=world.chunks.find(c=>c.x===Math.floor(x/16)&&c.z===Math.floor(z/16));
 const section=chunk?.sections.find(s=>s.y===Math.floor(y/16));
 return section?.biomes[(y&15)>>2<<4|(z&15)>>2<<2|(x&15)>>2]??'minecraft:plains';
}
export function shadowMatrices(camera,inputs,dayTime,anchor=camera.position){
 const sun=celestial(dayTime,inputs.pack.sun_path_rotation);
 const light=sun.y>=0?sun.clone():sun.clone().negate();
 const rotation=new Matrix4().lookAt(light,new Vector3(),Math.abs(light.y)>.985?new Vector3(0,0,1):celestialUp).invert();
 const shadowView=rotation.clone().multiply(new Matrix4().makeTranslation(-anchor.x,-anchor.y,-anchor.z));
 // The pack samples shadows with camera-relative positions. Compensate
 // for the offset between the live camera and the fixed shadow camera.
 const offset=camera.position.clone().sub(anchor);
 const shadowRotation=rotation.multiply(new Matrix4().makeTranslation(offset.x,offset.y,offset.z));
 const d=inputs.pack.shadow_distance;
 const shadowProjection=new Matrix4().makeOrthographic(-d,d,d,-d,-100.05,156);
 return {shadowView,shadowProjection,shadowRotation,sun,light};
}
function frameData(camera,region,snapshot,lod,inputs,width,height,start,dayTime,capturedState,nightVision=false,fluidFog,animationTime=performance.now(),shadowAnchor){
 camera.updateMatrixWorld();
 const rotation=camera.matrixWorldInverse.clone().setPosition(0,0,0);
 const {shadowView,shadowProjection,shadowRotation,sun,light}=shadowMatrices(camera,inputs,dayTime,shadowAnchor);
 const p=camera.position.toArray().map((n,i)=>n+snapshot.bounds[i]);
 const get=(x,y,z)=>{const key=[x,y,z].join(',');return snapshot.blocks[key]??snapshot.context_blocks?.[key]??capturedState?.(x,y,z)??(lod.enabled?lod.stateAt(x,y,z):undefined);};
 const legacy=(snapshot.minecraft??region.minecraft)==='1.20.1';
 const forward=camera.getWorldDirection(new Vector3()),worldEye=new Vector3(...p);
 const midpoint=worldEye.clone().addScaledVector(forward,.05),halfHeight=.05*Math.tan(camera.fov*Math.PI/360);
 const side=new Vector3().setFromMatrixColumn(camera.matrixWorld,0).multiplyScalar(halfHeight*camera.aspect);
 const up=new Vector3().setFromMatrixColumn(camera.matrixWorld,1).multiplyScalar(halfHeight);
 const nearSamples=[midpoint,...[[1,1],[-1,1],[1,-1],[-1,-1]].map(([x,y])=>midpoint.clone().addScaledVector(side,x).addScaledVector(up,y))];
 const medium=cameraMedium(p,nearSamples.map(point=>point.toArray()),get);
 const biome=biomeAt(inputs.world,p),swamp=biome==='minecraft:swamp'||biome==='minecraft:mangrove_swamp';
 const temperatures={'minecraft:forest':.7,'minecraft:birch_forest':.6,'minecraft:taiga':.25,'minecraft:snowy_plains':0,'minecraft:desert':2,'minecraft:mangrove_swamp':.8,'minecraft:swamp':.8};
 const atmosphere=legacy?legacyOverworldAtmosphere(inputs.world,p,forward.x,dayTime,nightVision):null;
 const fog=legacy&&fluidFog?fluidFog.color(inputs.world.world_uuid,medium,p[1],inputs.world.min_y,
  medium===1?legacyBiomeEffect(inputs.world,p)?.water_fog:undefined,animationTime):null;
 return {width,height,near:camera.near,far:camera.far,view:camera.matrixWorldInverse.toArray(),
  rotation:rotation.toArray(),inverse_rotation:rotation.clone().invert().toArray(),
  projection:camera.projectionMatrix.toArray(),inverse_projection:camera.projectionMatrixInverse.toArray(),
  shadow_view:shadowView.toArray(),shadow_rotation:shadowRotation.toArray(),shadow_projection:shadowProjection.toArray(),
  shadow_rotation_inverse:shadowRotation.clone().invert().toArray(),shadow_projection_inverse:shadowProjection.clone().invert().toArray(),
  baked_shadow:!!shadowAnchor,
  camera:p,sun:sun.clone().multiplyScalar(100).applyMatrix4(rotation).toArray(),up:celestialUp.clone().multiplyScalar(100).applyMatrix4(rotation).toArray(),
  shadow_light:light.multiplyScalar(100).applyMatrix4(rotation).toArray(),sun_world:sun.toArray(),
  fog_color:fog??atmosphere?.fog??[.753,.847,1],sky_color:atmosphere?.sky,
  day_time:dayTime,moon_phase:inputs.world.moon_phase,
  time_counter:(performance.now()-start)/1000,rain:inputs.world.raining?1:0,thunder:inputs.world.raining&&inputs.world.thundering?1:0,
  vanilla_day_cos:legacy?celestial(dayTime).y:undefined,biome_temp:atmosphere?.temperature??temperatures[biome]??.8,
  in_swamp:swamp?1:0,eye_in_water:medium,animation_seconds:Math.max(0,(animationTime-start)/1000)};
}

export function* irisTerrainBatches({models,batches},limit=nativeTerrainLimit){
 let vertices=0,current={models:[],batches:[]},indexes=new Map();
 for(const batch of batches){
  const source=models[batch.model],count=source.indices?.length??source.positions.length/3;
  if(!count)continue;
  for(let start=0;start<batch.positions.length;){
   const available=vertices===0?Math.max(1,Math.floor(limit/count)):Math.floor((limit-vertices)/count);
   if(!available||current.batches.length>=100000||(!indexes.has(batch.model)&&current.models.length>=20000)){
    yield current;
    vertices=0;current={models:[],batches:[]};indexes=new Map();
    continue;
   }
   const end=Math.min(batch.positions.length,start+available);
   if(!indexes.has(batch.model)){
    indexes.set(batch.model,current.models.length);current.models.push(source);
   }
   current.batches.push({...batch,model:indexes.get(batch.model),positions:batch.positions.slice(start,end)});
   vertices+=(end-start)*count;
   start=end;
  }
 }
 if(current.batches.length)yield current;
}

function rgbaCanvas(rgba,width,height){
 const canvas=document.createElement('canvas');
 canvas.width=width;canvas.height=height;
 canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba),width,height),0,0);
 return canvas;
}

export class OfflineIrisView{
 constructor(host,say,present,requestDraw){
  this.canvas=document.createElement('canvas');
  this.canvas.className='offline-iris-view';
  this.canvas.hidden=true;
  this.ctx=this.canvas.getContext('2d',{alpha:false});
  this.error=document.createElement('div');
  this.error.className='offline-iris-error';this.error.hidden=true;
  host.append(this.canvas,this.error);
  this.say=say;
  this.present=present;
  this.requestDraw=requestDraw;
  this.presented=null;
  this.inputs=null;
  this.inputsKey='';
  this.key='';
  this.resident=null;
  this.scenePreparations=0;

  this.start=performance.now();
  this.fluidFog=new LegacyFluidFog();
  this.nextFrameAt=0;
 }
 get active(){return !!this.shader;}
 connectPreviewBuffer(){
  const webview=globalThis.window?.chrome?.webview;
  if(this.previewToken||!webview?.releaseBuffer)return;
  const token=crypto.randomUUID();
  this.previewToken=token;
  const receive=event=>{
   const data=event.additionalData;
   if(data?.kind!=='terraweave-iris-preview'||data.token!==token)return;
   webview.removeEventListener('sharedbufferreceived',receive);
   this.previewBuffer=event.getBuffer();
  };
  const cleanup=()=>{
   webview.removeEventListener('sharedbufferreceived',receive);
   window.removeEventListener('pagehide',cleanup);
   if(this.previewBuffer)webview.releaseBuffer(this.previewBuffer);
   this.previewBuffer=null;this.previewToken=null;this.previewCleanup=null;
  };
  this.previewCleanup=cleanup;
  window.addEventListener('pagehide',cleanup,{once:true});
  webview.addEventListener('sharedbufferreceived',receive);
  invoke('iris_preview_buffer',{token}).catch(()=>false).then(posted=>{
   if(!posted&&this.previewToken===token)webview.removeEventListener('sharedbufferreceived',receive);
  });
 }
 shouldAnimate(now){
  return this.active&&!document.hidden&&!this.canvas.hidden&&!this.pending&&!this.panoramaWork&&now>=this.nextFrameAt;
 }
 configure(id){
  this.discardBackground();
  this.setView(null);
  if(this.ownsAtlas)this.atlas?.texture.dispose();
  this.atlas=null;this.ownsAtlas=false;
  this.shader=id?.toLowerCase().endsWith('.zip')?id:null;
  this.key='';this.inputs=null;this.inputsKey='';
  this.savedLight=null;
  this.panoramaAtlas?.atlas.texture.dispose();this.panoramaAtlas=null;
  this.backgroundErrorKey=null;
  this.shadowAnchor=null;

  this.preparedMeshes=null;
  this.resident=null;
  this.lastDayTime=undefined;
  this.presented=null;
  this.canvas.hidden=true;this.error.hidden=!this.active;
  this.error.textContent='正在加载原版光影…';
 }
 setView(key,region=null){
  if(this.viewKey===key&&this.viewRegion===region)return;
  this.discardBackground();
  const keepFrame=region!==null&&this.viewRegion===region;
  this.viewKey=key;this.viewEpoch=(this.viewEpoch??0)+1;
  this.viewRegion=region;
  this.queued=null;this.error.hidden=true;
  if(!keepFrame){this.presented=null;this.canvas.hidden=true;}
 }
 residentFor(data){
  return data.reduced===true?this.matchingResident(data):null;
 }
 matchingResident(data){
  const scene=this.resident;
  return scene&&scene.renderKey===this.key&&scene.region===data.region&&scene.snapshot===data.snapshot?scene:null;
 }
 bakedShadowAnchor(camera,region,snapshot,inputs,cache=true){
  const scope=JSON.stringify([region.world_uuid,snapshot.bounds.slice(0,3),inputs.pack.hash]);
  const anchor=this.shadowAnchor;
  if(anchor?.scope===scope&&anchor.position.distanceTo(camera.position)<=Math.min(64,inputs.pack.shadow_distance*.4))return anchor.position;
  const position=camera.position.clone();
  if(cache)this.shadowAnchor={scope,position};
  return position;
 }

 readInputs(data,shader,source,environment,current){
  return this.readSavedLight(data,shader,source,environment,lightPositions(data),{current});
 }
 readSavedLight(data,shader,revision,environment_revision,positions,{lookahead=positions,onRequest,current=()=>true}={}){
  const worldId=data.region.world_uuid;
  const scope=JSON.stringify([shader,worldId,revision,environment_revision]);
  if(this.savedLight?.scope!==scope){
   this.savedLight={scope,chunks:new Map(),queue:Promise.resolve(),requests:0,columns:0};
  }
  const state=this.savedLight,{chunks}=state;
  const job=state.queue.then(async()=>{
   if(!current())return;
   const uncached=position=>!chunks.has(position.join(','));
   const required=new Set(positions.map(position=>position.join(',')));
   const wanted=new Map([...positions,...lookahead].map(position=>[position.join(','),position]));
   const missing=positions.some(uncached)?[...wanted.values()].filter(uncached):[];
   // The terrain worker handles light requests sequentially. Resolve previous
   // reads before choosing misses so preview and panorama share in-flight data.
   for(let start=0;start<missing.length||start===0&&!state.pack;start+=256){
    if(!current())return;
    const request=missing.slice(start,start+256),started=performance.now();
    const {pack,world}=await callWorkbench('offline_iris_inputs',{
     shader,revision,environment_revision,chunk_positions:request,light_only:!!state.pack
    });
    if(world.world_uuid&&world.world_uuid!==worldId||world.world_revision&&revision&&world.world_revision!==revision||
       world.environment_revision&&environment_revision&&world.environment_revision!==environment_revision)throw Error('原版光影输入与当前存档不一致');
    state.requests++;state.columns+=request.length;
    onRequest?.(request.length,performance.now()-started);
    state.pack=state.pack??pack;
    const {chunks:returned,...metadata}=world;
    state.world=metadata;
    for(const position of request)chunks.set(position.join(','),null);
    for(const chunk of returned)chunks.set(chunk.x+','+chunk.z,chunk);
   }
   const selected=[];
   for(const key of required){
    const chunk=chunks.get(key);
    if(chunk)selected.push(chunk);
    if(chunks.has(key)){chunks.delete(key);chunks.set(key,chunk);}
   }
   const capacity=Math.min(2304,Math.max(data.lod.capacity?.cpuTiles??192,data.lod.capacity?.residentTiles??320)*4+512);
   while(chunks.size>capacity)chunks.delete(chunks.keys().next().value);
   return {pack:state.pack,world:{...state.world,chunks:selected}};
  });
  state.queue=job.then(()=>{},()=>{});
  return job;
 }
 sceneInputKey(data){
  const {lod,region,snapshot}=data;
  const environment=data.environment_revision??(lod.enabled?lod.info?.environment_revision:undefined)??region.environment_revision;
  const source=data.world_revision??(lod.enabled?lod.info?.revision:undefined);
  const coverage=lod.enabled?lod.coverageKey:'';
  return {environment,source,coverage,lightKey:JSON.stringify([this.shader,region.world_uuid,environment,source,coverage,snapshot.bounds])};
 }
 withPanoramaResidentAtlas(data){
  if(!data.region.panorama||!data.lod.atlas?.rects||!data.lod.info)return data;
  const signature=panoramaAtlasSignature(this,data);
  const panoramaResidentAtlas=this.panoramaAtlas?.signature===signature?this.panoramaAtlas:seedPanoramaAtlas(this,data,signature);
  return {...data,panoramaResidentAtlas};
 }
 renderKey(data,inputs,coverage,placed){
  const placementKey=placed.length?':'+placed.map(mesh=>mesh.id).join(','):'';
  return this.shader+':'+data.key+':'+coverage+':'+inputs.world.environment_revision+placementKey;
 }
 usePrepared(prepared,inputs,lightKey,renderKey){
  this.resident=null;
  this.scenePreparations=(this.scenePreparations??0)+1;
  if(this.ownsAtlas&&this.atlas!==prepared.atlas)this.atlas?.texture.dispose();
  this.atlas=prepared.atlas;this.ownsAtlas=prepared.ownsAtlas;
  this.atlasVersion=prepared.atlasVersion;
  this.missing=prepared.missing;
  this.preparedMeshes=prepared.placed;


  this.inputs=inputs;this.inputsKey=lightKey;this.key=renderKey;
 }
 discardBackground(){
  const job=this.background;
  this.background=null;
  job?.cancelUploadWait?.();
  if(!job?.ready)return;
  if(job.prepared.ownsAtlas)job.prepared.atlas.texture.dispose();
  void invoke('iris_discard_preview',{token:job.token}).catch(()=>{});
 }
 async stop(){
  const background=this.backgroundWork?.task;
  this.setView(null);
  await Promise.allSettled([this.pending,background,this.panoramaWork]);
 }
 async deactivate(){
  await this.stop();
  this.configure(null);
  try{this.previewCleanup?.();}
  finally{await invoke('iris_release_gpu');}
 }
 startBackground(data){
  if(this.backgroundWork||this.background||this.backgroundErrorKey===data.key)return;
  const job={key:data.key,token:crypto.randomUUID(),ready:false};
  this.background=this.backgroundWork=job;
  const shader=this.shader,placed=previewMeshes(data);
  const {source,environment,coverage,lightKey}=this.sceneInputKey(data);
  const current=()=>this.background===job&&this.viewKey===job.key;
  let prepared,begun=false;
  job.task=(async()=>{
   const inputs=lightKey===this.inputsKey?this.inputs:await this.readInputs(data,shader,source,environment,current);
   if(!current())return;
   if(inputs.world.world_uuid!==data.region.world_uuid)throw Error('原版光影输入与当前存档不一致');
   const renderKey=this.renderKey(data,inputs,coverage,placed);
   prepared=await collectScene(this.withPanoramaResidentAtlas(data),placed,inputs,performance.now(),false,current,this.atlas);
   await yieldPreparation();
   if(!prepared||!current())return;
   const {models,batches,light,...textures}=prepared.scene;
   begun=true;
   await invoke('iris_begin_preview',{token:job.token,packHash:inputs.pack.hash,scene:{...textures,models:[],batches:[],light:[]}});
   for(const part of previewParts({models,batches,light})){
    if(!current())return;
    if(!await invoke('iris_preview_part',{token:job.token,...part}))throw Error('光影图块批次无法准备');
    await yieldPreparation();
   }
   if(!current())return;
   const eye=data.camera.position.toArray().map((coordinate,axis)=>coordinate+data.snapshot.bounds[axis]);
   const staged=await invoke('iris_stage_preview',{token:job.token,eye});
   if(!current())return;
   if(!staged)throw Error('当前光影场景已变化');
   while(current()){
    await new Promise(resolve=>{
     const complete=()=>{job.cancelUploadWait=null;resolve();};
     const frame=requestAnimationFrame(complete);
     job.cancelUploadWait=()=>{cancelAnimationFrame(frame);complete();};
    });
    if(!current())return;
    const ready=await invoke('iris_upload_preview',{token:job.token});
    if(!current())return;
    if(ready===null)throw Error('待显示的光影场景已失效');
    if(ready)break;
   }
   if(!current())return;
   job.inputs=inputs;job.lightKey=lightKey;job.renderKey=renderKey;
   const {scene:_,...resources}=prepared;
   job.prepared=resources;
   job.ready=true;
  })().catch(error=>{
   if(current()){
    this.background=null;
    this.backgroundErrorKey=job.key;
    this.error.hidden=false;this.error.textContent=String(error);
    this.say(String(error));
   }
  }).finally(()=>{
   if(!job.ready){
    if(prepared?.ownsAtlas)prepared.atlas.texture.dispose();
    if(begun)void invoke('iris_discard_preview',{token:job.token}).catch(()=>{});
   }
   this.backgroundWork=null;
   if(this.active)this.requestDraw?.();
  });
 }
 async draw(data,{exportFrame=false,current=()=>true}={}){
  const {key,snapshot,region,camera,lod,modelGroup}=data;
  let resident=!exportFrame?this.residentFor(data):null;
  let activated=false;
  const old=!exportFrame&&this.matchingResident(data);
  if(!resident&&old&&old.viewKey!==key){
   const job=this.background;
   if(job?.key===key&&job.ready){
    this.background=null;
    try{
     if(!await invoke('iris_activate_preview',{token:job.token}))throw Error('待显示的光影场景已失效');
     this.usePrepared(job.prepared,job.inputs,job.lightKey,job.renderKey);
     activated=true;
    }catch(error){if(job.prepared.ownsAtlas)job.prepared.atlas.texture.dispose();throw error;}
   }else{
    this.startBackground(data);
    resident=old;
   }
  }
  let placed=resident?[]:activated&&this.preparedMeshes?this.preparedMeshes:previewMeshes(data);
  const shader=this.shader;
  const animationTime=data.animationTime??performance.now();
  const cameraMoved=()=>!exportFrame&&this.queued&&this.residentFor(this.queued);
  if(!resident&&!activated){
   const {environment,source,coverage,lightKey}=this.sceneInputKey(data);
   if(this.inputsKey!==lightKey){
    this.inputs=await this.readInputs(data,shader,source,environment);
    this.inputsKey=lightKey;
   }
   if(this.inputs.world.world_uuid!==region.world_uuid)throw Error('原版光影输入与当前存档不一致');
   if(!current())return;

   const renderKey=this.renderKey(data,this.inputs,coverage,placed);
   if(this.key!==renderKey){
    if(cameraMoved())return;

    const prepared=await collectScene(exportFrame?data:this.withPanoramaResidentAtlas(data),placed,this.inputs,animationTime,false,current);
    if(!exportFrame)await yieldPreparation();
    if(!prepared||!current()||cameraMoved()){
     if(prepared?.ownsAtlas)prepared.atlas.texture.dispose();
     return;
    }
    this.resident=null;
    try{await invoke('iris_prepare',{pack:this.inputs.pack,scene:prepared.scene});}
    catch(error){if(prepared.ownsAtlas)prepared.atlas.texture.dispose();throw error;}
    this.usePrepared(prepared,this.inputs,lightKey,renderKey);
   }
   placed=this.preparedMeshes??placed;
  }
  if(!current())return;
  const inputs=resident?.inputs??this.inputs;
  const reduced=!exportFrame&&data.reduced===true;
  const edge=Math.max(data.width,data.height);
  const scale=reduced?Math.min(0.5,480/edge):1;
  const width=Math.max(1,Math.floor(data.width*scale)),height=Math.max(1,Math.floor(data.height*scale));
  const frameCamera=exportFrame?camera:camera.clone();
  const dayTime=effectiveDayTime(inputs.world.day_time,data.manualDayTime);
  const fog=(this.fluidFog??=new LegacyFluidFog());
  const shadowAnchor=data.lowPower?this.bakedShadowAnchor(frameCamera,region,snapshot,inputs,!exportFrame):undefined;
  const frame=frameData(frameCamera,region,snapshot,lod,inputs,width,height,this.start,dayTime,undefined,
   data.nightVision===true,exportFrame?fog.clone():fog,animationTime,shadowAnchor);
  frame.night_vision=data.nightVision===true;
  frame.spatial_antialias=!reduced&&(exportFrame||data.spatialAA===true);
  const shown=this.presented;
  if(resident&&!reduced&&shown?.key===resident.viewKey&&!shown.reduced&&shown.width===width&&shown.height===height&&
   shown.spatialAA===frame.spatial_antialias&&
   shown.dayTime===dayTime&&shown.nightVision===frame.night_vision&&shown.camera.matrixWorld.equals(frameCamera.matrixWorld)&&
   shown.camera.projectionMatrix.equals(frameCamera.projectionMatrix))return this.canvas;
  if(reduced)frame.moving_preview=true;
  if(resident){
   frame.placement_transforms=resident.placements.map((transform,i)=>{
    const mesh=resident.meshes?.[i];
    if(!mesh?.userData.worldEffect&&!mesh?.userData.workbenchPlacement)return transform;
    mesh.updateWorldMatrix(true,false);
    return mesh.matrixWorld.toArray();
   });
  }else if(placed.length){
   frame.placement_transforms=placed.map(mesh=>{mesh.updateWorldMatrix(true,false);return mesh.matrixWorld.toArray();});
  }
  if(this.lastDayTime!==dayTime)frame.reset_history=true;
  let atlasVersion=this.atlasVersion;
  if(!resident&&!activated){
   this.atlas.animate(animationTime);
   atlasVersion=this.atlas.texture.version;
   if(atlasVersion!==this.atlasVersion)frame.atlas_update=this.atlas.canvas.toDataURL('image/png');
  }
  if(exportFrame){frame.reset_history=true;frame.isolated_capture=true;frame.samples=8;}
  const previewBuffer=!exportFrame&&this.previewBuffer?.byteLength>=width*height*4?this.previewBuffer:null;
  const rgba=await invoke('iris_draw',previewBuffer?{frame,previewToken:this.previewToken}:{frame});
  this.lastDayTime=dayTime;
  this.atlasVersion=atlasVersion;
  if(!current())return;
  if(exportFrame)return rgbaCanvas(rgba,width,height);
  if(!resident)this.resident={renderKey:this.key,viewKey:key,region,snapshot,inputs,meshes:placed,placements:frame.placement_transforms??[]};
  const shared=previewBuffer&&rgba.byteLength===0;
  const image=new ImageData(shared?new Uint8ClampedArray(previewBuffer,0,width*height*4):new Uint8ClampedArray(rgba),width,height);
  if(this.canvas.width!==width||this.canvas.height!==height){this.canvas.width=width;this.canvas.height=height;}
  this.ctx.putImageData(image,0,0);
  const messages=[];

  if(this.missing?.length)messages.push('光影预览缺少 '+this.missing.length+' 种方块模型 · '+this.missing.slice(0,3).join('、'));
  this.canvas.hidden=false;this.error.hidden=!messages.length;this.error.textContent=messages.join('；');
  const previous=this.presented;
  const presentedKey=resident?.viewKey??key;
  this.presented={key:presentedKey,camera:frameCamera,nightVision:frame.night_vision,dayTime,width,height,reduced,
   spatialAA:frame.spatial_antialias,transport:shared?'shared':'ipc'};
  if(!previous||previous.key!==presentedKey||
   !previous.camera.matrixWorld.equals(frameCamera.matrixWorld)||
   !previous.camera.projectionMatrix.equals(frameCamera.projectionMatrix))this.present?.();
  return this.canvas;
 }
 show(data){
  this.setView(data.key,data.region);
  if(this.panoramaWork)return;
  if(this.active)this.connectPreviewBuffer();
  if(!this.residentFor(data)&&!data.modelGroup?.children.length&&!(data.lod.enabled&&data.lod.meshes.size)&&
    (data.region.panorama||!data.chunks.meshes().length))return;
  if(this.pending){this.queued=data;return;}
  const epoch=this.viewEpoch,current=()=>this.viewEpoch===epoch;
  this.nextFrameAt=performance.now()+1000/30;
  this.pending=this.draw(data,{current}).catch(e=>{
   if(!current())return;
   if(!this.presented){this.canvas.hidden=true;this.present?.();}
   this.error.hidden=false;
   this.error.textContent=String(e);
   this.say(String(e));
  }).finally(()=>{
   this.pending=null;
   const next=this.queued;this.queued=null;
   if(next&&this.active&&next.key===this.viewKey)this.show(next);
  });
 }
 async capture(data){
  this.discardBackground();
  this.queued=null;
  await this.pending;
  const canvas=await this.draw(data,{exportFrame:true});
  this.report={...await invoke('iris_report'),world_revision:this.inputs.world.world_revision,environment_revision:this.inputs.world.environment_revision,day_time:this.lastDayTime,missing_models:this.missing??[]};
  return canvas;
 }
 previewPanorama(data,batches,view,options){
  const task=this.captureBatched(data,batches,[view],null,options);
  this.panoramaWork=task;
  return task.finally(()=>{
   if(this.panoramaWork===task)this.panoramaWork=null;
   this.requestDraw?.();
  });
 }
 panoramaHits(selection,signal){
  return untilPanoramaAbort(invoke('iris_panorama_hits',{selection}),signal);
 }
 presentPanorama(canvas,camera,key,report){
  const {width,height}=canvas;
  if(this.canvas.width!==width||this.canvas.height!==height){this.canvas.width=width;this.canvas.height=height;}
  this.ctx.drawImage(canvas,0,0);
  this.canvas.hidden=false;
  const missing=report.missing_models??[];
  this.error.hidden=!missing.length;
  if(missing.length)this.error.textContent='光影预览缺少 '+missing.length+' 种方块模型 · '+missing.slice(0,3).join('、');
  this.presented={key,camera,width,height,nightVision:report.night_vision,dayTime:report.day_time,reduced:false,
   spatialAA:report.spatial_samples>1,transport:'ipc'};
  this.present?.();
 }
 async captureBatched(data,batches,views,progress,{signal,atlas,spatialAA,selection,hits,pending,missingByTile,profile}={}){
  this.discardBackground();
  this.queued=null;
  await this.pending;
  if(signal)await this.backgroundWork?.task;
  signal?.throwIfAborted();
  const {snapshot,region,lod,lighting,animationTime,width,height}=data;
  const shader=this.shader,missing=new Set();
  const {revision,environment_revision}=data.panoramaInfo??lod.info;
  const source={revision,environment_revision};
  const timings={light_ms:0,light_requests:0,light_columns:0,source_ms:0,submit_ms:0,submit_requests:0,prepare_ms:0,geometry_wall_ms:0,draw_ms:0};
  const origin=snapshot.bounds.slice(0,3),modelGroup=data.modelGroup,placed=modelMeshes(modelGroup);
  const eyeChunks=new Map();
  const keepLight=([x,,z])=>{
   const point=[Math.floor(x/16),Math.floor(z/16)];eyeChunks.set(point.join(','),point);
  };
  for(const {camera} of views)keepLight(camera.position.toArray().map((value,index)=>value+origin[index]));
  for(const placement of data.models?.placements??[])keepLight(placement.position);
  const wait=task=>signal?untilPanoramaAbort(task,signal):task;
  const readLight=(positions,lookahead)=>wait(this.readSavedLight(data,shader,source.revision,source.environment_revision,positions,{
   lookahead,current:()=>!signal?.aborted,onRequest:(count,ms)=>{
    timings.light_requests++;timings.light_columns+=count;timings.light_ms+=ms;
   }
  }));
  const inputs=await readLight([...eyeChunks.values()]);
  if(hits)for(const key of hits)for(const state of missingByTile.get(key)??[])missing.add(state);
  const headerStart=performance.now();
  const header=await collectScene(data,placed,inputs,animationTime,true,signal?()=>!signal.aborted:undefined,undefined,atlas);
  const token=signal?crypto.randomUUID():undefined;
  const cancel=()=>{void invoke('iris_cancel_panorama',{token}).catch(()=>{});};
  const submissions=[];
  const retainedLight=new Set(),acknowledgedLight=new Set();
  let submitError;
  let begun=false;
  try{
   signal?.throwIfAborted();
   if(token){
    await invoke('iris_begin_panorama',{token});
    signal.addEventListener('abort',cancel,{once:true});
    signal.throwIfAborted();
   }else{this.key='';this.resident=null;}
   begun=true;
   const preparedScene=await invoke('iris_prepare',{pack:inputs.pack,scene:header.scene,batched:true,panoramaToken:token,panorama:selection});
   const borrowed=new Set(preparedScene?.borrowed??[]);
   const remaining=pending?.filter(tile=>!borrowed.has(tile.captureKey));
   timings.prepare_ms=performance.now()-headerStart;
   const geometryStart=performance.now();
   let index=0,prepared=0;
   for await(const batch of typeof batches==='function'?batches(borrowed):batches){
    signal?.throwIfAborted();
    progress?.(++index,batches.length);
    const tiles=batch.map(entry=>entry.tile);
    const lookahead=remaining?.slice(prepared,prepared+32);
    const {world:{chunks:light}}=await readLight(lightPositions(data,tiles),lookahead?lightPositions(data,lookahead):undefined);
    prepared+=batch.length;
    if(selection){
     const page=[];
     for(const {tile,key,profile:tileProfile} of batch){
      signal.throwIfAborted();
      const start=performance.now();
      const terrain=terrainItems(data,[tile],true,animationTime);
      if(terrain.missing.size)missingByTile.set(key,[...terrain.missing]);
      for(const state of terrain.missing)missing.add(state);
      const sources=await backgroundSources(terrain.items,header.atlas,inputs.pack,()=>!signal.aborted);
      signal.throwIfAborted();
      const parts=[...irisTerrainBatches(sources,Math.min(400_000,lod.capacity.maxVertices))];
      timings.source_ms+=performance.now()-start;
      page.push({key,parts,reusable:!tileProfile.animated});
     }
     signal.throwIfAborted();
     const submission=performance.now();
     timings.submit_requests++;
     const temporary_light=[];
     const freshLight=light.filter(({x,z})=>!acknowledgedLight.has(x+','+z)).map(({x,z,top,sections})=>{
      const column=x+','+z;
      if(retainedLight.size<2048)retainedLight.add(column);
      if(!retainedLight.has(column))temporary_light.push([x,z]);
      return {x,z,top,sections:sections.map(({y,block,sky})=>({y,block,sky}))};
     });
     // Keep a small number of pages in flight so the next light read and source
     // conversion can run while the native worker prepares the previous pages.
     submissions.push(invoke('iris_panorama_page',{page:{light:freshLight,temporary_light,tiles:page}}).then(()=>{
      for(const {x,z} of freshLight){
       const column=x+','+z;
       if(retainedLight.has(column))acknowledgedLight.add(column);
      }
     }).catch(error=>{submitError??=error;})
      .then(()=>{timings.submit_ms+=performance.now()-submission;}));
     if(submissions.length>=3)await submissions.shift();
     if(submitError)throw submitError;
     continue;
    }
    const terrain=terrainItems(data,tiles,true,animationTime);
    for(const state of terrain.missing)missing.add(state);
    for(const geometry of irisTerrainBatches(terrainSources(terrain.items,header.atlas,inputs.pack),Math.min(nativeTerrainLimit,lod.capacity.maxVertices))){
     await invoke('iris_capture_batch',{source:{...geometry,light}});
    }
   }
   await Promise.all(submissions);
   if(submitError)throw submitError;
   timings.geometry_wall_ms=performance.now()-geometryStart;
   const dayTime=effectiveDayTime(inputs.world.day_time,lighting.manual),canvases=[];
   if(selection)header.atlas.animate(animationTime);
   const atlasUpdate=selection&&header.atlas.texture.version!==header.atlasVersion?header.atlas.canvas.toDataURL('image/png'):undefined;
   for(const {camera} of views){
    signal?.throwIfAborted();
    data.models?.visuals?.animate(camera,animationTime);
    modelGroup?.updateWorldMatrix(true,true);
    const anchor=lighting.low_power?this.bakedShadowAnchor(camera,region,snapshot,inputs,false):undefined;
    const frame=frameData(camera,region,snapshot,lod,inputs,width,height,this.start,dayTime,data.captureState,lighting.night_vision===true,new LegacyFluidFog(),animationTime,anchor);
    frame.night_vision=lighting.night_vision===true;
    frame.reset_history=true;
    frame.isolated_capture=true;
    if(atlasUpdate&&canvases.length===0)frame.atlas_update=atlasUpdate;
    if(signal)frame.spatial_antialias=spatialAA===true;
    frame.placement_transforms=placed.map(mesh=>mesh.matrixWorld.toArray());
    // Each sample rereads the streamed geometry. Use one complete lighting pass for a large still.
    const start=performance.now();
    const rgba=await invoke('iris_draw',{frame});
    timings.draw_ms+=performance.now()-start;
    signal?.throwIfAborted();
    canvases.push(rgbaCanvas(rgba,width,height));
   }
   const report={...await invoke('iris_report'),world_revision:inputs.world.world_revision,
    environment_revision:inputs.world.environment_revision,day_time:dayTime,missing_models:[...missing]};
   if(profile)for(const [field,value] of Object.entries(timings))profile[field]=Math.round(value);
   return {canvases,report};
  }finally{
   if(token&&signal.aborted)cancel();
   await Promise.all(submissions);
   if(header?.ownsAtlas)header.atlas.texture.dispose();
   if(token){signal.removeEventListener('abort',cancel);cancel();}
   if(begun)await invoke('iris_end_capture');
  }
 }
}
