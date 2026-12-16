import * as THREE from 'three';
import {paintCaptureBatch} from './capture-renderer.js';
import {createTextureAtlas,TexturedWorld} from './textured-world.js';
import {awaitTextures} from './model-terrain.js';

export const yieldPanorama=()=>globalThis.scheduler?.yield?.()??new Promise(resolve=>setTimeout(resolve,0));
export function untilPanoramaAbort(task,signal){
 signal.throwIfAborted();
 return new Promise((resolve,reject)=>{
  const abort=()=>reject(signal.reason);
  signal.addEventListener('abort',abort,{once:true});
  task.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
 });
}

export class PanoramaViewport {
 key=null;
 pending=null;
 ready=null;
 failed=false;
 cancellations=0;

 constructor(changed){this.changed=changed;}

 invalidate(){
  if(this.pending&&!this.pending.controller.signal.aborted){
   this.pending.controller.abort();
   this.cancellations++;
  }
  this.ready?.dispose?.();
  this.ready=null;
  this.key=null;
  this.failed=false;
 }

 start(key,draw,{shaded=false}={}){
  if(this.pending||this.key===key)return;
  this.invalidate();
  this.key=key;
  const controller=new AbortController(),{signal}=controller;
  const pending={controller,done:0,total:0,shaded};
  this.pending=pending;
  pending.task=(async()=>{
   try{
    const frame=await draw(signal,(done,total,phase)=>{Object.assign(pending,{done,total,phase});});
    if(signal.aborted){frame?.dispose?.();return;}
    this.ready=frame;
   }catch(error){
    if(!signal.aborted){this.failed=true;this.error=String(error);}
   }finally{
    this.pending=null;
    this.changed();
   }
  })();
 }

 get stats(){
  return {tiles:this.ready?.tiles??0,batches:this.ready?.batches??0,
   pending:!!this.pending&&!this.pending.controller.signal.aborted,
   prepared:this.pending?.done??0,visible:this.pending?.total??this.ready?.tiles??0,
   phase:this.pending?.phase,cancelled:this.cancellations,failed:this.failed,...(this.failed?{error:this.error}:{}),
   ...(this.ready?.profile?{profile:this.ready.profile}:{}),...(this.ready?.cache?{cache:this.ready.cache}:{})};
    }
   }

export function panoramaTileReader(source,targetScene,maxCachedTiles=24){
 const staged=new TexturedWorld(targetScene,source.call,source.parts,undefined,source.chooseVariants);
 staged.setCapacity({...source.capacity,cpuTiles:Math.min(source.capacity.cpuTiles,maxCachedTiles)});
 // Freeze the index and visibility keys. The live view can continue changing while this task yields.
 staged.info=source.info;
 staged.batchTileReads=source.batchTileReads;
 staged.setShowInvisible(source.showInvisible,source.markerMaterial.map);
 const reader={staged,sharedReads:0,async read(index,signal){
  signal.throwIfAborted();
  if(source.residentRevision===staged.info.revision&&source.hasCurrentTile(index.key)&&
     source.visibilityKey(index.key)===staged.visibilityKey(index.key)){
   const group=source.meshes.get(index.key);
   return {resident:group,...group.userData};
  }
  if(source.batchTileReads&&source.enabled&&source.info?.revision===staged.info.revision&&
     source.visibilityKey(index.key)===staged.visibilityKey(index.key)){
   const raw=await untilPanoramaAbort(source.tile(index,()=>reader.sharedReads++),signal);
   const prepared=await untilPanoramaAbort(source.prepareSharedTile(raw,yieldPanorama),signal);
   signal.throwIfAborted();
   return prepared;
  }
  const visible=staged.visibilityKey(index.key),key=staged.info.revision+':'+index.key+(visible?':'+visible:'');
  const raw=source.cache.get(key)??await untilPanoramaAbort(staged.tile(index),signal);
  signal.throwIfAborted();
  const prepared=source.preparedTiles.get(raw)??await staged.prepareTile(raw,()=>!signal.aborted,yieldPanorama);
  signal.throwIfAborted();
  return prepared;
 }};
 return reader;
}

export async function* panoramaTilePages(candidates,reader,signal,pageSize=4,readAhead=false){
 const load=async offset=>{
  await yieldPanorama();
  signal.throwIfAborted();
  return Promise.all(candidates.slice(offset,offset+pageSize).map(tile=>reader.read(tile,signal)));
 };
 let next;
 for(let offset=0;offset<candidates.length;offset+=pageSize){
  const page=await (next??load(offset));
  next=readAhead&&offset+pageSize<candidates.length?load(offset+pageSize):null;
  next?.catch(()=>{});
  yield page;
 }
}

export function panoramaAtlasSignature(iris,data,info=data.lod.info){
 return JSON.stringify([iris.shader,data.region.world_uuid,info.revision,info.environment_revision,data.snapshot.bounds]);
}
export function seedPanoramaAtlas(iris,data,signature){
 const seed=[...(data.lod.atlas?.rects.keys()??[])].map(map=>({map}));
 const atlas=createTextureAtlas(seed,undefined,data.maxTextureSize,256);
 iris.panoramaAtlas?.atlas.texture.dispose();
 return iris.panoramaAtlas={atlas,signature,scope:crypto.randomUUID(),missing:new Map()};
}

export async function composeShadedPanorama({iris,data,camera,candidates,spatialAA,key},signal,progress){
 const started=performance.now(),{lod}=data;
 const extraTiles=Math.min(96,Math.floor(lod.capacity.cpuTiles/2));
 const reader=panoramaTileReader(lod,new THREE.Group(),extraTiles),{staged}=reader;
 const releaseTileCache=lod.batchTileReads?lod.reserveTileCache(extraTiles):()=>{};
 const signature=panoramaAtlasSignature(iris,data,staged.info);
 const tileKey=index=>JSON.stringify([index.key,staged.visibilityKey(index.key)]);
 const keys=candidates.map(tileKey);
 try{
  let retained=iris.panoramaAtlas?.signature===signature?iris.panoramaAtlas:null;
  let hits=retained?new Set(await iris.panoramaHits({scope:retained.scope,keys},signal)):new Set();
  let pending=candidates.filter(index=>!hits.has(tileKey(index)));
  async function materialsFor(indexes){
   const materials=new Set();
   let done=0;
   for await(const page of panoramaTilePages(indexes,reader,signal,24)){
    for(const {profile} of page)for(const material of profile.materials)materials.add(material);
    progress(done+=page.length,indexes.length,'materials');
   }
   const list=[...materials];
   await untilPanoramaAbort(awaitTextures(list),signal);
   return list;
  }
  const replaceAtlas=(materials,reserve)=>{
   const atlas=staged.createAtlas(materials,undefined,data.maxTextureSize,reserve);
   iris.panoramaAtlas?.atlas.texture.dispose();
   retained=iris.panoramaAtlas={atlas,signature,scope:crypto.randomUUID(),missing:new Map()};
  };
  if(!retained){
   // The resident textures seed the atlas. Spare cells let the following pages
   // add textures without changing coordinates already submitted to the renderer.
   retained=seedPanoramaAtlas(iris,data,signature);
  }
  const atlasFull=Error('全景贴图图集需要重新排布');
  let incremental=true,result,profile;
  while(!result){
   profile={materials_ms:Math.round(performance.now()-started)};
   const selection={scope:retained.scope,keys,gpu_budget:Math.min(192*1024*1024,lod.capacity.maxVertices*24)};
   async function* geometry(borrowed=new Set()){
    let done=hits.size+borrowed.size;
    progress(done,candidates.length,'geometry');
    for await(const page of panoramaTilePages(pending.filter(index=>!borrowed.has(tileKey(index))),reader,signal,24,true)){
     if(incremental){
      const materials=[...new Set(page.flatMap(({profile})=>profile.materials))];
      await untilPanoramaAbort(awaitTextures(materials),signal);
      if(!retained.atlas.extend(materials.map(material=>material.map)))throw atlasFull;
     }
     for(let start=0;start<page.length;start+=8){
      for(const batch of staged.captureBatches(page.slice(start,start+8))){
       yield batch.map(entry=>({...entry,key:tileKey({key:entry.tile.x+','+entry.tile.z})}));
       progress(done+=batch.length,candidates.length,'geometry');
      }
     }
    }
    progress(done,candidates.length,'lighting');
   }
   try{
    result=await iris.previewPanorama({...data,panoramaInfo:staged.info},geometry,{camera},
     {signal,atlas:retained.atlas,spatialAA,selection,hits,pending:pending.map(index=>({...index,captureKey:tileKey(index)})),missingByTile:retained.missing,profile});
   }catch(error){
    if(error!==atlasFull)throw error;
    signal.throwIfAborted();
    incremental=false;
    hits=new Set();pending=candidates;
    const materials=await materialsFor(pending);
    signal.throwIfAborted();
    replaceAtlas(materials,0);
   }
  }
  const {canvases:[canvas],report}=result;
  signal.throwIfAborted();
  iris.presentPanorama(canvas,camera,typeof key==='function'?key():key,report);
  profile.model_reads=staged.tileReads+reader.sharedReads;
  profile.model_read_ms=Math.round(staged.tileReadMs);
  profile.model_prepare_ms=Math.round(staged.tilePrepareMs);
  profile.total_ms=Math.round(performance.now()-started);
  return {tiles:candidates.length,batches:report.capture_batches,samples:report.spatial_samples??1,shaded:true,
   cache:report.capture_cache,profile,camera};
 }finally{
  releaseTileCache();
  staged.clear();staged.markerMaterial.dispose();
 }
}

async function paintTiles(renderer,scene,views,staged,source,batch,origin,pass,signal){
 const fresh=batch.filter(entry=>!entry.resident),borrowed=batch.filter(entry=>entry.resident);
 if(fresh.length){
  const materials=[...new Set(fresh.flatMap(({profile})=>profile.materials))];
  await awaitTextures(materials);
  signal.throwIfAborted();
  const contains=atlas=>atlas&&materials.every(material=>!material.map||atlas.rects.has(material.map));
  // Use the live texture atlas when it contains all the maps in this batch.
  const atlas=contains(source.atlas)?source.atlas:contains(staged.atlas)?staged.atlas:staged.createAtlas(materials);
  if(staged.atlas!==atlas){
   if(staged.ownsPanoramaAtlas)staged.atlas.texture.dispose();
   for(const material of staged.materials.values())material.dispose();
   staged.materials.clear();
   staged.atlas=atlas;
   staged.ownsPanoramaAtlas=atlas!==source.atlas;
  }
 }
 await staged.withCaptureBatch(fresh,origin,()=>{
  const restore=[];
  try{
   for(const {resident} of borrowed){
    const parent=resident.parent;
    scene.add(resident);
    const visibility=resident.children.map(node=>node.visible);
    restore.push({resident,parent,visibility});
    for(const node of resident.children)node.visible&&=!!node.material.transparent===(pass==='transparent');
   }
   paintCaptureBatch(renderer,scene,views,false);
  }finally{
   for(const {resident,parent,visibility} of restore){
    parent.add(resident);
    resident.children.forEach((node,i)=>node.visible=visibility[i]);
   }
  }
 },pass);
}

export async function composePanorama({renderer,scene,liveScene,terrain,source,camera,candidates,origin,supersample,now},signal,progress){
 const reader=panoramaTileReader(source,scene),{staged}=reader;
 const {width,height}=renderer.domElement,limit=renderer.capabilities.maxTextureSize;
 const scale=supersample&&Math.max(width,height)*2<=limit?2:1;
 const buffer=new THREE.WebGLRenderTarget(width*scale,height*scale);
 const resolveScene=new THREE.Scene(),resolveCamera=new THREE.OrthographicCamera(-1,1,1,-1,0,2);
 const plane=new THREE.PlaneGeometry(2,2);
 const material=new THREE.MeshBasicMaterial({map:buffer.texture,toneMapped:false,depthTest:false,depthWrite:false});
 resolveCamera.position.z=1;
 resolveScene.add(new THREE.Mesh(plane,material));
 const views=[{camera,buffer}],transparent=[],distance=tile=>Math.hypot(tile.x*32+16-origin[0]-camera.position.x,tile.z*32+16-origin[2]-camera.position.z);
 const dispose=()=>{buffer.dispose();plane.dispose();material.dispose();};
 let done=0,batches=0,complete=false;
 staged.motionTime=now;
 try{
  paintCaptureBatch(renderer,scene,views,true);
  progress(0,candidates.length);
  for await(const page of panoramaTilePages(candidates,reader,signal)){
   for(const batch of staged.captureBatches(page)){
    signal.throwIfAborted();
    await paintTiles(renderer,scene,views,staged,source,batch,origin,'opaque',signal);
    progress(done+=batch.length,candidates.length);
    batches++;
    await yieldPanorama();
   }
   for(const [i,{profile}] of page.entries()){
    if(staged.showInvisible||profile.materials.some(material=>material.transparent))transparent.push(candidates[done-page.length+i]);
   }
  }
  signal.throwIfAborted();
  const visible=terrain.visible;
  try{terrain.visible=false;paintCaptureBatch(renderer,liveScene,views,false);}
  finally{terrain.visible=visible;}
  transparent.sort((a,b)=>distance(b)-distance(a));
  for await(const page of panoramaTilePages(transparent,reader,signal)){
   for(const batch of staged.captureBatches(page)){
    signal.throwIfAborted();
    await paintTiles(renderer,scene,views,staged,source,batch,origin,'transparent',signal);
    batches++;
    await yieldPanorama();
   }
  }
  signal.throwIfAborted();
  complete=true;
  return {tiles:done,batches,samples:scale*scale,draw:()=>renderer.render(resolveScene,resolveCamera),dispose};
 }finally{
  if(!staged.ownsPanoramaAtlas)staged.atlas=null;
  staged.clear();staged.markerMaterial.dispose();
  if(!complete)dispose();
 }
}
