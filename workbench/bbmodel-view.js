import * as THREE from 'three';
import {sampleAnimation} from './tools/bbmodel-animation.mjs';
import {animationContext} from './tools/molang.mjs';

const rad=Math.PI/180;
const zero=[0,0,0],triangles=[0,1,2,0,2,3];

function cubeQuads(node){
 const ranges=node.from.map((n,i)=>{
  const center=(n+node.to[i])*.5,half=((node.to[i]-n)*.5+node.inflate)*node.stretch[i];
  return [Math.min(center-half,center+half)-node.origin[i],Math.max(center-half,center+half)-node.origin[i]];
 });
 const [[x,X],[y,Y],[z,Z]]=ranges;
 return {south:[[x,y,Z],[X,y,Z],[X,Y,Z],[x,Y,Z]],north:[[X,y,z],[x,y,z],[x,Y,z],[X,Y,z]],
  east:[[X,y,Z],[X,y,z],[X,Y,z],[X,Y,Z]],west:[[x,y,z],[x,y,Z],[x,Y,Z],[x,Y,z]],
  up:[[x,Y,Z],[X,Y,Z],[X,Y,z],[x,Y,z]],down:[[x,y,z],[X,y,z],[X,y,Z],[x,y,Z]]};
}

function triangulate(points){
 const normal=[0,0,0];
 for(let i=0;i<points.length;i++){
  const p=points[i],q=points[(i+1)%points.length];
  for(let axis=0;axis<3;axis++)normal[axis]+=(p[(axis+1)%3]-q[(axis+1)%3])*(p[(axis+2)%3]+q[(axis+2)%3]);
 }
 const drop=normal.map(Math.abs).indexOf(Math.max(...normal.map(Math.abs)));
 if(!normal[drop])return [];
 const shape=points.map(point=>new THREE.Vector2(point[(drop+1)%3],point[(drop+2)%3]));
 return THREE.ShapeUtils.triangulateShape(shape,[]).flatMap(([a,b,c])=>normal[drop]<0?[a,c,b]:[a,b,c]);
}

function buildNode(node,parent,parentOrigin,definition,materials){
 const group=new THREE.Group();
 const rest=node.origin.map((v,i)=>(v-parentOrigin[i])/16);
 const rotation=node.rotation.map(v=>v*rad);
 group.userData.node={id:node.id,rest,rotation};
 group.position.fromArray(rest);group.rotation.set(...rotation,'ZYX');
 parent.add(group);
 if(node.type==='group'){
  for(const child of node.children)buildNode(child,group,node.origin,definition,materials);
  return;
 }
 const buffers=new Map();
 function face(texture,points,uv,indices){
  if(!indices.length)return;
  if(!buffers.has(texture))buffers.set(texture,{vertices:[],uv:[]});
  const buffer=buffers.get(texture),tex=definition.textures[texture];
  const [w,h]=tex?[tex.width,tex.height]:definition.resolution;
  for(const i of indices){
   buffer.vertices.push(...points[i].map(value=>value/16));
   buffer.uv.push(uv[i][0]/w,1-uv[i][1]/h);
  }
 }
 if(node.type==='cube'){
  const quads=cubeQuads(node);
  for(const [dir,info] of Object.entries(node.faces)){
   const [u,v,U,V]=info.uv,uv=[[u,V],[U,V],[U,v],[u,v]];
   for(let counter=0;counter<info.turn;counter++)uv.unshift(uv.pop());
   face(info.texture,quads[dir],uv,triangles);
  }
 }else{
  for(const part of node.faces)face(part.texture,part.points,part.uv,triangulate(part.points));
 }
 for(const [texture,data] of buffers){
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(data.vertices,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(data.uv,2));
  geometry.computeVertexNormals();
  group.add(new THREE.Mesh(geometry,materials.get(texture)));
 }
}

export async function createBBModel(definition,loadTexture=src=>new THREE.TextureLoader().loadAsync(src)){
 const materials=new Map([[-1,new THREE.MeshLambertMaterial({color:0xb4becd,side:THREE.DoubleSide})]]);
 const group=new THREE.Group();
 try{
  // Load sequentially so a rejected image can release all preceding GPU resources.
  for(const [i,info] of definition.textures.entries()){
   const map=await loadTexture(info.source);
   map.colorSpace=THREE.SRGBColorSpace;
   map.magFilter=THREE.NearestFilter;map.minFilter=THREE.NearestMipmapLinearFilter;
   materials.set(i,new THREE.MeshLambertMaterial({map,alphaTest:.1,side:THREE.DoubleSide}));
  }
  for(const node of definition.nodes)buildNode(node,group,zero,definition,materials);
 }catch(error){
  disposeBBModel({group,materials});
  throw error;
 }
 return {group,materials,animations:definition.animations};
}

export function disposeBBModel({group,materials}){
 group.traverse(node=>node.geometry?.dispose());
 for(const material of materials.values()){material.map?.dispose();material.dispose();}
}

function setModelTransform(group,placement,origin){
 group.position.fromArray(placement.position.map((v,i)=>v-origin[i]));
 group.rotation.y=-placement.yaw*rad;
 group.scale.setScalar(placement.scale);
}

export function modelInstance(asset,placement,origin,started=0){
 const group=asset.group.clone(true),targets=new Map();
 setModelTransform(group,placement,origin);
 group.traverse(node=>{
  if(node.userData.node)targets.set(node.userData.node.id,node);
  if(node.isMesh)node.userData.workbenchPlacement=true;
 });
 return {group,clip:asset.animations.find(clip=>clip.id===placement.clip_id),targets,started,finished:false,variables:new Map(),lastElapsed:0};
}

export function poseModel(instance,now){
 const {clip,targets,started}=instance;
 if(!clip||instance.finished)return false;
 const elapsed=Math.max(0,(now-started)/1000);
 const duration=clip.length;
 const time=duration&&clip.loop==='loop'?elapsed%duration:Math.min(duration,elapsed);
 const ended=clip.loop!=='loop'&&elapsed>=duration;
 const context=animationContext(time,elapsed,Math.max(0,elapsed-instance.lastElapsed),instance.variables);
 instance.lastElapsed=elapsed;
 for(const track of clip.tracks){
  const node=targets.get(track.id);
  if(!node)continue;
  const rest=node.userData.node;
  const values=ended&&clip.loop==='once'&&duration>0
   ?track.channel==='scale'?[1,1,1]:zero:sampleAnimation(track.keys,time,context);
  if(track.channel==='scale')node.scale.fromArray(values);
  if(track.channel==='position')node.position.fromArray(values.map((n,i)=>rest.rest[i]+n/16));
  if(track.channel==='rotation')node.rotation.set(...values.map((n,i)=>rest.rotation[i]+n*rad),'ZYX');
 }
 instance.finished=!duration||ended;
 return true;
}

export function visibleModels(library,plans,world,min=-Infinity,max=Infinity){
 if(!world)return [];
 const objects=new Map((plans?.objects??[]).map(p=>[p.id,p]));
 const layers=new Map((plans?.layers??[]).map(p=>[p.id,p]));
 return (library?.placements??[]).filter(item=>{
  if(item.world_uuid!==world||item.position[1]<min||item.position[1]>max+1)return false;
  if(!item.plan_id)return true;
  const plan=objects.get(item.plan_id);
  return plan&&plan.visible!==false&&layers.get(plan.layer_id)?.visible!==false;
 });
}

export function modelLayer(scene,load,onChange,onError){
 const group=new THREE.Group(),cache=new Map(),instances=new Map();
 const beginnings=new Map();
 scene.add(group);
 let library,plans,criteria,preview,revision=0;
 function changed(){revision++;onChange();}
 function asset(id){
  if(!cache.has(id)){
   const promise=load(id).then(definition=>createBBModel(definition));
   cache.set(id,promise);
   promise.catch(()=>{if(cache.get(id)===promise)cache.delete(id);});
  }
  return cache.get(id);
 }
 function synchronize(){
  if(!criteria)return;
  const {world,origin,min,max}=criteria;
  const shown=visibleModels(library,plans,world,min,max);
  const desired=new Map(shown.map(placement=>[placement.id,JSON.stringify([placement,origin])]));
  for(const [id,current] of instances)if(desired.get(id)!==current.key){
   current.value?.group.removeFromParent();instances.delete(id);changed();
  }
  for(const placement of shown){
   if(instances.has(placement.id))continue;
   const next={key:desired.get(placement.id),placement};
   let beginning=beginnings.get(placement.id);
   if(!beginning||beginning.clip!==placement.clip_id||beginning.asset!==placement.model_id){
    beginning={when:performance.now(),clip:placement.clip_id,asset:placement.model_id};
    beginnings.set(placement.id,beginning);
   }
   instances.set(placement.id,next);
   asset(placement.model_id).then(loaded=>{
    if(instances.get(placement.id)!==next)return;
    next.value=modelInstance(loaded,preview?.id===placement.id?preview:placement,origin,beginning.when);
    poseModel(next.value,performance.now());
    group.add(next.value.group);changed();
   }).catch(error=>{
    if(instances.get(placement.id)!==next)return;
    onError(error);
   });
  }
 }
 return {
  update(data,planning){
   const previous=library;
   library=data;plans=planning;synchronize();
   if(previous?.revision!==data?.revision){
    const keep=new Set(data?.assets.map(item=>item.id));
    for(const [id,promise] of cache)if(!keep.has(id)){cache.delete(id);promise.then(disposeBBModel,()=>{});}
    const retained=new Set(data?.placements.map(item=>item.id));
    for(const id of beginnings.keys())if(!retained.has(id))beginnings.delete(id);
   }
  },
  view(world,origin,min,max){
   const key=JSON.stringify([world,origin,min,max]);
   if(criteria?.key===key)return;
   criteria={key,world,origin,min,max};synchronize();
  },
  animate(now){
   let changed=false;
   for(const {value} of instances.values())if(value&&poseModel(value,now))changed=true;
   return changed;
  },
  get group(){return group;},
  get revision(){return revision;},
  pickPlacement(ray,limit=Infinity){
   if(!group.visible)return undefined;
   const far=ray.far;
   let nearest;
   try{
    ray.far=Math.min(far,limit);
    for(const {placement,value} of instances.values()){
     if(!value)continue;
     const meshes=[];
     value.group.traverseVisible(node=>{if(node.isMesh)meshes.push(node);});
     value.group.updateWorldMatrix(true,true);
     const hit=ray.intersectObjects(meshes,false)[0];
     if(hit&&hit.distance<ray.far){ray.far=hit.distance;nearest=placement;}
    }
    return nearest;
   }finally{ray.far=far;}
  },
  previewPlacement(next){
   const previous=preview;
   preview=next;
   for(const id of new Set([previous?.id,next?.id])){
    const entry=instances.get(id);
    if(entry?.value)setModelTransform(entry.value.group,next?.id===id?next:entry.placement,criteria.origin);
   }
   onChange();
  },
  async placementBounds(placement){
   const cached=await asset(placement.model_id);
   const entry=instances.get(placement.id),origin=criteria?.origin;
   const live=origin&&entry?.key===JSON.stringify([placement,origin])?entry.value:null;
   if(live)return new THREE.Box3().setFromObject(live.group,true).translate(new THREE.Vector3(...origin));
   const now=performance.now(),start=beginnings.get(placement.id);
   const preview=modelInstance(cached,placement,[0,0,0],start&&start.clip===placement.clip_id&&start.asset===placement.model_id?start.when:now);
   poseModel(preview,now);
   return new THREE.Box3().setFromObject(preview.group,true);
  },
  showLive(visible){group.visible=visible;},
  async capture(target,placements,origin,now){
   const capture=new THREE.Group();
   const poses=await Promise.all(placements.map(async placement=>{
    const live=instances.get(placement.id);
    const matching=live?.value?.clip&&live.key===JSON.stringify([placement,criteria.origin]);
    const frozen=matching?new Map([...live.value.targets].map(([id,node])=>[id,{
     position:node.position.clone(),quaternion:node.quaternion.clone(),scale:node.scale.clone()
    }])):null;
    const lastElapsed=matching?live.value.lastElapsed:null;
    const cached=await asset(placement.model_id);
    const start=beginnings.get(placement.id);
    const started=start?.clip===placement.clip_id&&start.asset===placement.model_id?start.when:now;
    const item=modelInstance(cached,placement,origin,started);
    if(frozen){
     for(const [id,pose] of frozen){
      const node=item.targets.get(id);
      node.position.copy(pose.position);node.quaternion.copy(pose.quaternion);node.scale.copy(pose.scale);
     }
    }else poseModel(item,now);
    capture.add(item.group);
    return {...placement,elapsed_ms:placement.clip_id?Math.round(lastElapsed===null?now-started:lastElapsed*1000):null};
   }));
   target.add(capture);
   return {capture,poses};
  }
 };
}
