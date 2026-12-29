import * as THREE from 'three';
import {BlockVolume} from './whole-volume.js';

// Immutable geometry stays in the graphics context. A scene streams each
// visible tile once, not an image and pick buffer for every camera change.
// This is a raster prepass radius, not a view distance. The volume pass
// uses exactly the same models all the way to the world boundary.
const BASE_RADIUS=144;
// Early raster depth saves the most work when a roof or a wall covers
// multiple pixels. At high altitudes every sample goes to the volume.
export function rasterRadius(eye,heights,nx,nz){
 const x=Math.floor(eye.x/32),z=Math.floor(eye.z/32);
 const top=x>=0&&x<nx&&z>=0&&z<nz?heights[z*nx+x]:0;
 const gap=Math.max(0,eye.y-top);
 return Math.min(616,BASE_RADIUS+gap*1.86);
}
const CACHE_LIMIT=86*1024*1024;
const V3=THREE.Vector3;
const axis=[[-1,0,0],[1,0,0],[0,-1,0],[0,1,0],[0,0,-1],[0,0,1]];
const arrayBuffer=b=>b instanceof ArrayBuffer?b:new Uint8Array(b).buffer;

export function templates(info){
 const faces=[],states=[],sides=[];
 function add(face,state){
  faces.push(...face);states.push(state);
  const u=new V3(...face.slice(3,6)),v=new V3(...face.slice(6,9)),n=v.cross(u).normalize();
  const k=axis.findIndex(a=>n.x*a[0]+n.y*a[1]+n.z*a[2]>.99999);
  sides.push(k<0?0:1<<k);
 }
 const water=info.palette.findIndex(n=>/^minecraft:water(?:\[|$)/.test(n));
 for(const [i,n] of axis.entries()){
  const p=n.map(v=>v>0?1:0),a=(i>>1),b=(a+1)%3,c=(a+2)%3;
  const u=[0,0,0],v=[0,0,0];u[i%2?c:b]=1;v[i%2?b:c]=1;
  add([...p,...u,...v,0,0,16,0,0,16,info.geometry.water],Math.max(0,water));
 }
 for(const [k,b] of info.geometry.blocks.entries()){
  for(const shape of b.variants)for(const q of shape.q)add(q,k);
 }
 if(states.length!==info.face_count||states.length>65535||!info.palette.length)throw Error('全景模型表不一致');
 return {faces,states,sides:new Uint8Array(sides)};
}

function makeAtlas(info){
 const {faces,sides}=templates(info);
 const count=sides.length;
 // Bake oriented corners and UVs once. Each vertex fetches a single texel
 // instead of rebuilding the same quad from four texels every frame.
 const texels=new Uint32Array(1024*4*Math.ceil(count/256));
 const pack=(a,b)=>THREE.DataUtils.toHalfFloat(a)|(THREE.DataUtils.toHalfFloat(b)<<16);
 for(let k=0;k<count;k++){
  const i=16*k;
  for(let j=0;j<4;j++){
   const x=j&1,y=j>>1,index=i+j*4;
   const pos=n=>faces[i+n]+x*faces[i+n+3]+y*faces[i+n+6];
   const uv=n=>(faces[i+9+n]+x*faces[i+11+n]+y*faces[i+13+n])/16;
   texels[index]=pack(pos(0),pos(1));texels[index+1]=pack(pos(2),uv(0));
   texels[index+2]=pack(uv(1),faces[i+15]);
  }
 }
 const bank=new THREE.DataTexture(texels,1024,texels.length/4096,THREE.RGBAIntegerFormat,THREE.UnsignedIntType);
 bank.needsUpdate=true;
 const raw=Uint8Array.from(atob(info.rgba16),s=>s.charCodeAt(0));
 const atlas=new THREE.DataArrayTexture(raw,16,16,raw.byteLength/1024);
 atlas.generateMipmaps=true;atlas.magFilter=THREE.NearestFilter;
 atlas.minFilter=THREE.NearestMipmapLinearFilter;atlas.needsUpdate=true;
 return {bank,atlas,sides};
}

// Positions, normals and UVs are the workbench's baked block model templates.
// The direction of a face is fixed by its two vectors. 12 bytes per instance.
const vertexShader=`
 uniform highp usampler2D bank;
 in vec4 record;
 in vec2 tint;
 out vec3 st;
 flat out vec4 light;
 out float dist;
 void main(){
  int f=int(record.w),base=(f&255)*4;
  uvec4 a=texelFetch(bank,ivec2(base+gl_VertexID,f>>8),0);
  vec2 zu=unpackHalf2x16(a.y);
  vec3 local=vec3(unpackHalf2x16(a.x),zu.x);
  vec4 viewPos=modelViewMatrix*vec4(local+record.xyz,1.);
  dist=-viewPos.z;
  gl_Position=projectionMatrix*viewPos;
  st=vec3(zu.y,unpackHalf2x16(a.z));
  uvec2 t=uvec2(tint);
  light=vec4(t.x&255u,t.x>>8u,t.y&255u,t.y>>8u);
  if(f<6)light.a=-light.a;
 }`;

const fragmentShader=`
 precision highp sampler2DArray;
 uniform highp sampler2DArray atlas;
 uniform float day;
 uniform float mist;
 in vec3 st;
 flat in vec4 light;
 in float dist;
 out vec4 frag;
 void main(){
  vec4 albedo=texture(atlas,st);
  vec3 color;
  if(light.a<0.)color=(light.rgb+vec3((albedo.r-.65)*12.))/255.;
  else{
   if(albedo.a<.03)discard;
   color=albedo.rgb*light.rgb/149.;
  }
  color*=vec3(1.03,1.02,1.01);
  float fog=clamp(dist*mist-.17,0.,.29);
  frag=vec4(mix(color,vec3(.843,.91,.925),fog)*day,abs(light.a)/255.);
 }`;

function meshFor(buffer,start,n,mat,ox,oz,height){
 const geo=new THREE.InstancedBufferGeometry();
 geo.setIndex([0,2,1,1,2,3]);geo.instanceCount=n;
 // Supply four per-vertex entries for WebGL implementations that validate
 // counts even though the quad coordinates are derived from gl_VertexID.
 geo.setAttribute('position',new THREE.BufferAttribute(new Float32Array(12),3));
 const data=new THREE.InstancedInterleavedBuffer(new Uint16Array(buffer,start,n*6),6);
 geo.setAttribute('record',new THREE.InterleavedBufferAttribute(data,4,0));
 geo.setAttribute('tint',new THREE.InterleavedBufferAttribute(data,2,4));
 geo.boundingBox=new THREE.Box3(new V3(ox,0,oz),new V3(ox+32,height+2,oz+32));
 geo.boundingSphere=geo.boundingBox.getBoundingSphere(new THREE.Sphere());
 const mesh=new THREE.Mesh(geo,mat);mesh.frustumCulled=false;
 return mesh;
}

// Remove only faces provably turned away from this camera. Within a tile
// crossing we keep both signs; no per-frame sort or rebuilding on rotation.
export function backMask(p,x,z,h){
 return (p.x<x?2:p.x>=x+32?1:0)|(p.z<z?32:p.z>=z+32?16:0)|(p.y>h+1?4:p.y<0?8:0);
}
export function frontFaces(raw,mask,sides){
 if(!mask)return raw;
 const packed=new Uint32Array(raw.length);
 let n=0;
 for(let i=0;i<raw.length;i+=3){
  const f=raw[i+1]>>>16;
  if((sides[f]&mask)!==0)continue;
  packed[n++]=raw[i];packed[n++]=raw[i+1];packed[n++]=raw[i+2];
 }
 return packed.subarray(0,n);
}

export class WholeGPU {
 static supported(renderer,info){
  const dims=info?.dimensions,gl=renderer.getContext?.();
  return !!(dims&&info.face_count<=65535&&gl?.texImage3D&&renderer.capabilities.maxTextureSize>=Math.max(4096,dims[0],dims[2])&&info.materials<=gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS)&&gl.getParameter(gl.MAX_SAMPLES)>=4);
 }
 constructor(job,renderer,invoke,changed,onError,progress){
  this.job=job;this.invoke=invoke;this.changed=changed;this.onError=onError;
  this.renderer=renderer;this.dead=false;this.ready=false;this.progress=progress;
  this.tiles=new Map();this.fetching=new Set();this.tasks=0;
  this.frame=0;this.bytes=0;this.position=new V3();
  this.fences=[];this.deferred=false;this.presented=0;
  this.loaded=0;this.requests=0;
  const gl=renderer.getContext();
  const [w,,d]=job.info.dimensions;
  this.width=w;this.depth=d;this.nx=Math.ceil(w/32);this.nz=Math.ceil(d/32);
  this.offset=new V3(...job.info.origin.map((n,i)=>n-job.source.bounds[i]));
  this.bank=makeAtlas(job.info);
  this.root=new THREE.Scene();
  this.group=new THREE.Group();this.group.position.copy(this.offset);this.root.add(this.group);
  this.heights=new Uint16Array(this.nx*this.nz);
  this.uniforms={bank:{value:this.bank.bank},atlas:{value:this.bank.atlas},day:{value:1},mist:{value:0}};
  const mat=(vs,fs,opts={})=>new THREE.ShaderMaterial({uniforms:this.uniforms,glslVersion:THREE.GLSL3,vertexShader:vs,fragmentShader:fs,toneMapped:false,...opts});
  this.opaque=mat(vertexShader,fragmentShader);
  this.glass=mat(vertexShader,fragmentShader,{transparent:true,depthWrite:false});
  this.volume=new BlockVolume(this);
  this.frustum=new THREE.Frustum();this.vp=new THREE.Matrix4();
  this.samples=gl.getParameter(gl.SAMPLES);
  this.target=null;
  if(this.samples<4){
   this.target=new THREE.WebGLRenderTarget(1,1,{samples:4,depthBuffer:true,stencilBuffer:false});
   this.blit=new THREE.Scene();
   this.blitCamera=new THREE.OrthographicCamera(-1,1,1,-1,0,2);this.blitCamera.position.z=1;
   this.quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    uniforms:{frame:{value:this.target.texture}},depthTest:false,depthWrite:false,
    vertexShader:'varying vec2 v; void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:'varying vec2 v;uniform sampler2D frame;void main(){gl_FragColor=texture2D(frame,v);}'}));
   this.blit.add(this.quad);
  }
  this.progress(0);
  this.assemble().catch(e=>this.error(e));
 }
 error(e){if(!this.dead)this.onError(e);}
 async assemble(){
  await this.volume.load();
  if(this.dead)return;
  this.ready=true;this.reselect=true;this.progress(100);this.changed();
 }
 async load(list){
  this.tasks++;this.requests++;
  list.forEach(o=>this.fetching.add(o.k));
  try{
   const b=arrayBuffer(await this.invoke('whole_geometry',{token:this.job.token,tiles:list.map(o=>[o.x,o.z])}));
   if(this.dead)return;
   let offset=0;
   for(let o of list){
    const [n,g,h]=new Uint32Array(b,offset,3);
    offset+=12;
    if(offset+12*(n+g)>b.byteLength)throw Error('全景模型批次不完整');
    const size=12*(n+g);this.bytes+=size;
    const packed=b.slice(offset,offset+size),vertices=new Uint16Array(packed);
    let floor=h;
    for(let k=1;k<vertices.length;k+=6)floor=Math.min(floor,vertices[k]);
    this.tiles.set(o.k,{...o,meshes:[],h,n,g,b:packed,floor,size,used:this.frame,visible:false});
    offset+=size;
   }
   this.reselect=true;
   if(this.ready)this.changed();
  }catch(e){this.error(e);}
  finally{list.forEach(o=>this.fetching.delete(o.k));this.tasks--;}
 }
 prepare(tile){
  const {n,g,h,b}=tile,x=tile.x*32,z=tile.z*32,mask=backMask(this.position,x,z,h);
  if(mask===tile.mask)return;
  for(const m of tile.meshes){this.group.remove(m);m.geometry.dispose();}
  tile.mask=mask;tile.meshes=[];
  const raw=new Uint32Array(b,0,n*3);
  const front=frontFaces(raw,mask,this.bank.sides);
  tile.faces=front.length/3+g;
  if(front.length)tile.meshes.push(meshFor(front.buffer,0,front.length/3,this.opaque,x,z,h));
  if(g)tile.meshes.push(meshFor(b,12*n,g,this.glass,x,z,h));
  for(const m of tile.meshes){m.visible=true;this.group.add(m);}
 }
 select(){
  const p=this.position,box=new THREE.Box3(),list=[];
  const dy=Math.max(0,p.y-this.job.info.dimensions[1],-p.y);
  const radius=rasterRadius(p,this.heights,this.nx,this.nz);
  const reach=Math.sqrt(Math.max(0,radius*radius-dy*dy));
  if(reach>0){
   for(let z=Math.max(0,Math.floor((p.z-reach)/32));z<=Math.min(this.nz-1,Math.floor((p.z+reach)/32));z++)
   for(let x=Math.max(0,Math.floor((p.x-reach)/32));x<=Math.min(this.nx-1,Math.floor((p.x+reach)/32));x++){
    const k=x+z*this.nx,raw=this.tiles.get(k),y=raw?.h??(this.heights[k]||this.job.info.dimensions[1]);
    box.min.set(x*32,raw?raw.floor-1:0,z*32);box.max.set(x*32+32,y+2,z*32+32);
    const r=box.distanceToPoint(p);
    if(r>radius)continue;
    box.translate(this.offset);
    const visible=this.frustum.intersectsBox(box);
    if(raw){if(visible||r<125)raw.used=this.frame;raw.wanted=visible?this.frame:0;raw.distance=r;continue}
    if((visible||r<125)&&!this.fetching.has(k))list.push({x,z,k,d:r+(visible?0:160)});
   }
  }
  let drawn=0,faces=0;
  for(const tile of this.tiles.values()){
   const active=tile.wanted===this.frame;
   if(active){
    this.prepare(tile);
    // Nearest opaque geometry writes depth first. Keep transparent objects in
    // Three's normal back-to-front order after the volume has filled the gaps.
    for(const mesh of tile.meshes)if(mesh.material===this.opaque)mesh.renderOrder=Math.floor(tile.distance/16);
    drawn++;faces+=tile.faces;
   }
   if(active!==tile.visible){
    tile.visible=active;
    for(const mesh of tile.meshes)mesh.visible=active;
   }
  }
  this.drawn=drawn;this.faces=faces;
  if(this.bytes>CACHE_LIMIT||this.tiles.size>760){
   const cold=[...this.tiles.values()].filter(t=>t.used!==this.frame&&!t.visible).sort((a,b)=>a.used-b.used);
   for(const t of cold){if(this.bytes<CACHE_LIMIT*.85&&this.tiles.size<690)break;this.drop(t);}
  }
  list.sort((a,b)=>a.d-b.d);
  while(this.tasks<2&&list.length)this.load(list.splice(0,8));
 }
 drop(t){
  for(const m of t.meshes){this.group.remove(m);m.geometry.dispose();}
  this.tiles.delete(t.k);this.bytes-=t.size;
 }
 update(camera,pose,key){
  if(this.deferred){
   if(!this.canSubmit())return;
   this.deferred=false;this.changed();
  }
  if(this.key===key&&!this.reselect)return;
  this.reselect=false;this.frame++;this.key=key;
  camera.updateMatrixWorld();
  this.position.copy(camera.position).sub(this.offset);
  this.frustum.setFromProjectionMatrix(this.vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  if(this.ready)this.select();
  this.volume.update(camera);
  this.uniforms.day.value=pose.light;
  this.uniforms.mist.value=1/(5*Math.max(270,pose.distance));
  this.camera=camera;
 }
 canSubmit(){
  const gl=this.renderer.getContext();
  while(this.fences.length){
   const entry=this.fences[0];
   const result=gl.clientWaitSync(entry.sync,0,0);
   if(result===gl.TIMEOUT_EXPIRED)break;
   gl.deleteSync(entry.sync);this.fences.shift();
  }
  // Retain the newest pose instead of queuing old views during GPU contention.
  // Let the driver pipeline normally while latency stays below four refreshes.
  return this.fences.length<2||(
   this.fences.length<5&&performance.now()-this.fences[0].submitted<66);
 }
 present(){
  const r=this.renderer;
  const samples=this.target?4:this.samples;
  if(!this.canSubmit()){this.deferred=true;return samples;}
  this.deferred=false;
  this.volume.accelerate(r,this.camera);
  if(this.target){
   this.target.setSize(r.domElement.width,r.domElement.height);
   const prev=r.getRenderTarget();
   try{r.setRenderTarget(this.target);r.render(this.root,this.camera);}finally{r.setRenderTarget(prev);}
   r.render(this.blit,this.blitCamera);
  }else r.render(this.root,this.camera);
  const gl=r.getContext(),sync=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
  if(sync)this.fences.push({sync,submitted:performance.now()});
  this.presented++;
  return samples;
 }
 dispose(){
  this.dead=true;
  for(const e of this.fences)this.renderer.getContext().deleteSync(e.sync);
  this.fences.length=0;
  for(const t of this.tiles.values())this.drop(t);
  this.volume.dispose();
  for(const obj of [this.opaque,this.glass,this.bank.atlas,this.bank.bank,this.target,this.quad?.material,this.quad?.geometry])obj?.dispose();
 }
}
