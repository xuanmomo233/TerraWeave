import * as THREE from 'three';
import {invokeProject} from './workbench-api.js';
import {captureCamera} from './capture-renderer.js';
import {WholeGPU} from './whole-gpu.js';

// Full and local rendering share the same viewport, world-space camera and controls.
// Native captures and the GPU share the same immutable model catalog. During
// navigation the GPU reuses the volume and only fetches nearby raster batches.
export function useWholeScene(scene,settings,{shaded=false,models=false}={}){
 return !!scene && scene.chunk_count>=4096 && scene.source==='saved_anvil_volume' &&
  !scene.terrain&&!scene.visibility_revision&&!settings.show_invisible&&!settings.show_plans&&
  settings.display_mode==='scene'&&!shaded&&!models;
}

function parameters(camera,bounds,lighting,distance){
 const vector=v=>v.applyQuaternion(camera.quaternion).toArray();
 const daylight=Math.max(0,Math.min(1,Math.sin((lighting.day_time??6000)*Math.PI/12000)*2+.5));
 return {
  position:camera.position.toArray().map((v,i)=>v+bounds[i]),
  forward:vector(new THREE.Vector3(0,0,-1)),right:vector(new THREE.Vector3(1,0,0)),up:vector(new THREE.Vector3(0,1,0)),
  fov:camera.fov,distance,light:lighting.night_vision?1:.32+.68*daylight,
 };
}

function unpack(data,width,height,pick){
 const bytes=data instanceof ArrayBuffer?data:new Uint8Array(data).buffer;
 const size=width*height;
 if(bytes.byteLength!==size*(pick?12:4))throw Error('全景帧长度与视口不匹配');
 return {rgba:new Uint8Array(bytes,0,size*4),hits:pick?new Uint16Array(bytes,size*4,size*4):null,width,height};
}

export class WholePanorama{
 constructor({draw,progress,fail,acceleration=()=>{},invoke=invokeProject}){
  this.draw=draw;this.progress=progress;this.fail=fail;this.invoke=invoke;this.acceleration=acceleration;
  this.screen=new THREE.Scene();
  this.camera=new THREE.OrthographicCamera(-1,1,1,-1,0,2);
  this.camera.position.z=1;
  this.material=new THREE.MeshBasicMaterial({toneMapped:false,depthTest:false,depthWrite:false});
  this.screen.add(new THREE.Mesh(new THREE.PlaneGeometry(2,2),this.material));
 }
 get active(){return !!this.job;}
 get stats(){
  const j=this.job;
  if(!j)return null;
  const i=j.info;
  const g=j.gpu,ready=g?.ready;
  return {tiles:i?.tiles??0,visible:i?.tiles??0,chunks:i?.chunks??0,prepared:i?.chunks??j.loaded,total:j.source.chunk_count,
   missing_chunks:i?.missing_chunks??0,pending:ready?g.tasks>0||g.deferred:!!g||!i||!!j.running||!j.frame,failed:false,whole:true,bytes:i?.bytes??0,
   cached:!!i?.reused,materials:i?.materials??0,states:i?.palette.length??0,samples:ready?2:j.frame?.samples??0,
   width:ready?g.renderer.domElement.width:j.frame?.width??0,height:ready?g.renderer.domElement.height:j.frame?.height??0,
   backend:ready?'gpu':'native',gpu_error:j.gpuError,gpu_tiles:g?.tiles.size,gpu_faces:g?.faces,gpu_requests:g?.requests,
   volume_blocks:g?.volume.nonAir,model_variants:g?.volume.variants,model_quads:g?.volume.quads,volume_ready:!!ready,
   sample_mode:ready?'msaa':'ssaa',samples_per_pixel:ready?(g.target?4:g.samples):(j.frame?.samples??0)**2,
   rendered_frames:g?.presented??0};
 }
 open(source){
  if(this.job?.source.revision===source.revision)return this.job.ready;
  this.close();
  const token=crypto.randomUUID(),job=this.job={source,token,loaded:0};
  this.progress(0,source.chunk_count);
  let reading=false;
  const timer=setInterval(async()=>{
   if(reading||job!==this.job)return;
   reading=true;
   try{
    const done=await this.invoke('whole_progress',{token});
    if(job===this.job){job.loaded=done;this.progress(done,source.chunk_count);}
   }catch{}finally{reading=false;}
  },400);
  job.timer=timer;
  job.ready=this.invoke('whole_prepare',{token,revision:source.revision}).then(info=>{
   if(job!==this.job)return;
   if(info.world_uuid!==source.world_uuid||info.revision!==source.revision||info.chunks!==source.chunk_count)
    throw Error('全景与当前存档不一致');
   job.info=info;
   this.progress(info.chunks,source.chunk_count,info);
   this.draw();
   return info;
  }).catch(error=>{
   if(job===this.job){this.close();this.fail(String(error));}
  }).finally(()=>clearInterval(timer));
  return job.ready;
 }
 close(){
  const job=this.job;if(!job)return;
  this.job=null;clearInterval(job.timer);
  job.gpu?.dispose();
  this.material.map?.dispose();this.material.map=null;this.material.needsUpdate=true;
  void this.invoke('whole_cancel',{token:job.token,release:true}).catch(()=>{});
 }
 update(camera,target,renderer,lighting){
  const j=this.job;if(!j?.info)return;
  const canvas=renderer.domElement;
  if(!canvas.width||!canvas.height)return;
  const {width,height}=canvas,samples=2;
  const pose=parameters(camera,j.source.bounds,lighting,camera.position.distanceTo(target));
  const key=JSON.stringify([width,height,samples,pose]);
  j.requested=key;
  if(!j.gpu&&!j.gpuError&&WholeGPU.supported(renderer,j.info)){
   const failed=e=>{
    if(j!==this.job)return;
    j.gpuError=String(e);j.gpu?.dispose();j.gpu=null;
    this.acceleration(null,j.gpuError);
    this.draw();
   };
   try{j.gpu=new WholeGPU(j,renderer,this.invoke,this.draw,failed,this.acceleration);}
   catch(e){failed(e);}
  }
  if(j.gpu){
   j.gpu.update(camera,pose,key);
   if(j.gpu.ready){
    if(j.frame){
     j.frame=null;this.material.map?.dispose();this.material.map=null;this.material.needsUpdate=true;
    }
    return;
   }
   if(width>3840||height>3840||width*height>5_000_000)return;
  }
  // Never repeatedly cancel frames during movement. A slow device finishes
  // one full-quality frame then draws only the newest pending camera pose.
  if(j.running)return;
  if(j.frame?.key===key)return;
  const submitted=camera.clone();
  j.running={key,samples};
  this.invoke('whole_frame',{token:j.token,camera:pose,width,height,samples,capture:false}).then(data=>{
   if(j!==this.job||j.gpu?.ready)return;
   const frame=unpack(data,width,height,true);
   let texture=this.material.map;
   if(!texture||texture.image.width!==width||texture.image.height!==height){
    texture?.dispose();
    texture=new THREE.DataTexture(frame.rgba,width,height,THREE.RGBAFormat);
    texture.flipY=true;texture.colorSpace=THREE.SRGBColorSpace;
    texture.magFilter=texture.minFilter=THREE.NearestFilter;
    this.material.map=texture;this.material.needsUpdate=true;
   }else texture.image.data=frame.rgba;
   texture.needsUpdate=true;
   j.frame={...frame,key,samples,camera:submitted};
   this.draw();
  }).catch(error=>{
   if(j!==this.job||j.gpu?.ready)return;
   this.close();this.fail(String(error));
  }).finally(()=>{j.running=null;});
 }
 present(renderer){
  if(this.job?.gpu?.ready&&this.job.gpu.camera){
   try{return this.job.gpu.present();}
   catch(e){this.job.gpu.error(e);return 0;}
  }
  if(!this.job?.frame)return 0;
  renderer.render(this.screen,this.camera);
  return this.job.frame.samples**2;
 }
 hit(screen){
  const j=this.job;
  if(j?.gpu?.ready)return j.pick?.key===j.requested&&j.pick.x===screen[0]&&j.pick.y===screen[1]?j.pick.value:null;
  const f=j?.frame;if(!f)return null;
  return this.decodeHit(screen,j,f);
 }
 async pick(screen){
  const j=this.job,g=j?.gpu;
  if(!g?.ready||!g.camera)return this.hit(screen);
  const [x,y,w,h]=screen,key=j.requested;
  if(j.pick?.key===key&&j.pick.x===x&&j.pick.y===y)return j.pick.value;
  const camera=g.camera.clone();
  const ray=new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(x/w*2-1,1-y/h*2),camera);
  const pose=parameters(camera,j.source.bounds,{},1);
  pose.forward=ray.ray.direction.toArray();
  const data=await this.invoke('whole_frame',{token:j.token,camera:pose,width:1,height:1,samples:1,capture:false}).catch(()=>null);
  if(!data||j!==this.job||key!==j.requested)return null;
  const value=this.decodeHit([0,0,1,1],j,{...unpack(data,1,1,true),camera});
  j.pick={key,x,y,value};return value;
 }
 decodeHit(screen,j,f){
  const [sx,sy,w,h]=screen;
  const px=Math.floor(sx*f.width/w),py=Math.floor(sy*f.height/h);
  if(px<0||py<0||px>=f.width||py>=f.height)return null;
  const off=(py*f.width+px)*4,id=f.hits[off+3];if(!id)return null;
  const enc=f.hits[off+1],side=enc>>10,normal=[0,0,0];normal[side>>1]=side%2?1:-1;
  const coordinate=[f.hits[off],enc&1023,f.hits[off+2]].map((v,i)=>v+j.info.origin[i]);
  const point=coordinate.map((n,i)=>n+.5+.5*normal[i]);
  const distance=Math.hypot(...f.camera.position.toArray().map((v,i)=>v+j.source.bounds[i]-point[i]));
  return {coordinate,state:j.info.palette[id],point,distance,normal,source:'saved_anvil'};
 }
 async capture(q,views,lighting,plans){
  const j=this.job;
  if(!j||q.scene.revision!==j.source.revision)throw Error('全景修订不匹配');
  const info=await j.ready;
  if(j!==this.job||!info)throw Error('全景数据已失效，请刷新后重试');
  const {width,height}=q,images=[],bounds=j.source.bounds;
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d',{alpha:false});
  for(const spec of views){
   const {camera,pose}=captureCamera(width,height,bounds,q.focus??bounds,spec);
   const distance=Math.hypot(...pose.position.map((v,i)=>v-pose.target[i]));
   const data=await this.invoke('whole_frame',{token:j.token,camera:parameters(camera,bounds,lighting,distance),
    width,height,samples:2,capture:true});
   if(j!==this.job)throw Error('已切换全景');
   const {rgba}=unpack(data,width,height,false);
   ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer),width,height),0,0);
   images.push({name:spec.name,camera:{...pose,tile_count:info.tiles},data_url:canvas.toDataURL('image/png')});
  }
  return {images,world_uuid:info.world_uuid,world_revision:info.revision,bounds,
   planning_revision:plans.revision,planning_snapshot:plans,
   view:{lighting,panoramic:true,includes_background:true,whole:true,show_plans:false,show_invisible:false},
   scene_geometry:{representation:'minecraft_block_models_whole',world_uuid:info.world_uuid,revision:info.revision,
    bounds,chunk_count:info.chunks,tile_count:info.tiles,non_air:info.non_air,palette:info.palette,tiles:[],
    models:info.geometry.blocks,texture_index:info.geometry.materials,atlas_rgba16:info.rgba16,water:info.geometry.water},
   source:'saved_anvil_textured_render',created_at:new Date().toISOString(),minecraft_client_screenshot:false};
 }
}
