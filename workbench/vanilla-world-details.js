import * as THREE from 'three';
import {invokeProject} from './workbench-api.js';
import {emitterKind} from './world-particle-emitters.js';
import {resourcePath} from './tools/resource-location.mjs';
import {modAdapter} from './mod-render-adapters.js';

const rad=Math.PI/180;
const box=(uv,offset,size)=>({uv,offset,size});
const part=(name,pivot,boxes)=>({name,pivot,boxes});
const stand=[part('Head',[0,1,0],[box([0,0],[-1,-7,-1],[2,7,2])]),
 part('Body',[0,0,0],[box([0,26],[-6,0,-1.5],[12,3,3]),box([16,0],[-3,3,-1],[2,7,2]),box([48,16],[1,3,-1],[2,7,2]),box([0,48],[-4,10,-1],[8,2,2])]),
 part('RightArm',[-5,2,0],[box([24,0],[-2,-2,-1],[2,12,2])]),part('LeftArm',[5,2,0],[box([32,16],[0,-2,-1],[2,12,2])]),
 part('RightLeg',[-1.9,12,0],[box([8,0],[-1,0,-1],[2,11,2])]),part('LeftLeg',[1.9,12,0],[box([40,16],[-1,0,-1],[2,11,2])]),
 part('Base',[0,12,0],[box([0,32],[-6,11,-6],[12,1,12])])];
const geometryCache=new WeakMap(),materialCache=new Map();
const heldItem=new THREE.PlaneGeometry(.55,.55);
const armorParts={
 Head:{slot:'head',shape:box([0,0],[-4.5,-8.5,-4.5],[9,9,9])},
 Body:{slot:'chest',shape:box([16,16],[-4.5,-.5,-2.5],[9,13,5]),
  legs:box([16,16],[-4.25,7,-2.25],[8.5,5.5,4.5])},
 LeftArm:{slot:'chest',shape:box([40,16],[-1.5,-2.5,-2.5],[5,13,5])},
 RightArm:{slot:'chest',shape:box([40,16],[-3.5,-2.5,-2.5],[5,13,5])},
 LeftLeg:{slot:'legs',shape:box([0,16],[-2.25,-.25,-2.25],[4.5,12.5,4.5]),feet:box([0,16],[-2.5,6,-2.5],[5,6.5,5])},
 RightLeg:{slot:'legs',shape:box([0,16],[-2.25,-.25,-2.25],[4.5,12.5,4.5]),feet:box([0,16],[-2.5,6,-2.5],[5,6.5,5])}
};
const defaultPose={LeftArm:[-10,0,-10],RightArm:[-15,0,10],LeftLeg:[-1,0,-1],RightLeg:[1,0,1]};
async function sprite(name,emissive=false,color=0xffffff,minecraft='1.20.1'){
 const key=JSON.stringify([name,emissive,color,minecraft]);
 if(!materialCache.has(key)){
  const promise=(async()=>{
   const url=await invokeProject('read_asset',{name:resourcePath('textures',name,'.png'),minecraft});
   const map=await new THREE.TextureLoader().loadAsync(url);
   map.colorSpace=THREE.SRGBColorSpace;map.magFilter=THREE.NearestFilter;map.minFilter=THREE.NearestFilter;map.generateMipmaps=false;
   const Material=emissive?THREE.MeshBasicMaterial:THREE.MeshLambertMaterial;
   return new Material({map,color,alphaTest:emissive?.02:.1,transparent:emissive,depthWrite:!emissive});
  })();
  materialCache.set(key,promise);
  promise.catch(()=>{if(materialCache.get(key)===promise)materialCache.delete(key);});
 }
 return materialCache.get(key);
}

function cuboid(spec){
 if(geometryCache.has(spec))return geometryCache.get(spec);
 const {uv:[u,v],offset:[x,y,z],size:[w,h,d]}=spec;
 const g=new THREE.BoxGeometry(w,h,d);
 const attr=g.getAttribute('uv');
 const left=u+d,right=left+w,lower=v+d;
 const faces=[[right,lower,right+d,lower+h],[u,lower,left,lower+h],
  [left,v,right,lower],[right,v,right+w,lower],[right+d,lower,right+d+w,lower+h],[left,lower,right,lower+h]];
 for(let face=0;face<6;face++){
  const [s,t,r,b]=faces[face];
  for(let i=0;i<4;i++)attr.setXY(face*4+i,(i&1?r:s)/64,1-(i&2?b:t)/64);
 }
 g.translate(x+w/2,y+h/2,z+d/2);
 g.scale(1/16,1/16,1/16);
 geometryCache.set(spec,g);
 return g;
}

async function armorStandModel(entity){
 const material=entity.invisible||entity.marker?null:await sprite('entity/armorstand/wood');
 const root=new THREE.Group(),model=new THREE.Group();
 root.rotation.y=(180-entity.rotation[0])*rad;
 root.add(model);model.position.y=1.5;model.scale.set(-1,-1,1);
 const equipment=entity.equipment??{};
 function addMesh(joint,geometry,mat){
  const mesh=new THREE.Mesh(geometry,mat);
  mesh.userData.irisStage='gbuffers_entities';joint.add(mesh);return mesh;
 }
 async function armor(joint,slot,shape){
  const kind=/^minecraft:(leather|chainmail|iron|golden|diamond|netherite|turtle|copper)_(helmet|chestplate|leggings|boots)$/.exec(equipment[slot]);
  if(!kind)return false;
  const name=kind[1]==='golden'?'gold':kind[1];
  const texture=await sprite('models/armor/'+name+'_layer_'+(slot==='legs'?2:1),false,name==='leather'?0xa06540:0xffffff).catch(()=>null);
  if(texture)addMesh(joint,cuboid(shape),texture);
  return !!texture;
 }
 async function item(joint,slot,position){
  const name=/^minecraft:([a-z0-9_]+)$/.exec(equipment[slot])?.[1];
  if(!name||name==='air')return;
  const texture=await sprite('item/'+name).catch(()=>sprite('block/'+name).catch(()=>null));
  if(!texture)return;
  texture.side=THREE.DoubleSide;
  const mesh=addMesh(joint,heldItem,texture);mesh.position.fromArray(position);
  if(slot!=='head')mesh.rotation.z=-Math.PI/6;
 }
 await Promise.all(stand.map(async p=>{
   const joint=new THREE.Group();joint.position.fromArray(p.pivot.map(value=>value/16));
   const pose=entity.pose?.[p.name]??defaultPose[p.name]??[0,0,0];
   joint.rotation.set(...pose.map(n=>n*rad),'ZYX');
   if(material&&(!p.name.endsWith('Arm')||entity.arms)&&(p.name!=='Base'||!entity.no_base)){
    for(const shape of p.boxes)addMesh(joint,cuboid(shape),material);
   }
   model.add(joint);
   const worn=armorParts[p.name];
   if(worn){
    const shown=await armor(joint,worn.slot,worn.shape);
    if(worn.legs)await armor(joint,'legs',worn.legs);
    if(worn.feet)await armor(joint,'feet',worn.feet);
    if(worn.slot==='head'&&!shown)await item(joint,'head',[0,-.35,0]);
   }
   if(p.name==='RightArm'||p.name==='LeftArm')await item(joint,p.name==='RightArm'?'mainhand':'offhand',[0,.58,.14]);
 }));
 if(entity.small)root.scale.setScalar(.5);
 return root;
}

const particles={torch:['flame','generic_0'],soul_torch:['soul_fire_flame','generic_0'],redstone_torch:['generic_0'],
 campfire:['big_smoke_0','flame'],soul_campfire:['big_smoke_0','soul_fire_flame'],bubble_column:['bubble'],
 fire:['generic_0'],soul_fire:['generic_0']};
const particleQuad=new THREE.PlaneGeometry(1,1);
function emitterPoint({position,state}){
 const [x,y,z]=position,face=/facing=([a-z]+)/.exec(state)?.[1];
 const offset={east:[-.27,0],west:[.27,0],north:[0,.27],south:[0,-.27]}[face];
 return [x+.5+(offset?.[0]??0),y+(offset?.length?.92:.7),z+.5+(offset?.[1]??0)];
}
function sequence(x,y,z,index){let n=Math.imul(x,73428767)^Math.imul(y,912931)^Math.imul(z,438289)^index;return ((n^(n>>>15))>>>0)/4294967296;}

export function visualColumns(cameras,radius=2){
 const columns=new Map();
 for(const [x,,z] of cameras){
  const cx=Math.floor(x/16),cz=Math.floor(z/16);
  for(let dz=-radius;dz<=radius;dz++)for(let dx=-radius;dx<=radius;dx++){
   const pos=[cx+dx,cz+dz],key=pos.join(',');
   if(!columns.has(key)&&columns.size<256)columns.set(key,pos);
  }
 }
 return [...columns.values()];
}

export function applyVisualSnapshot(data,snapshot){
 const blocks=snapshot?.blocks;
 if(!blocks)return data;
 const emitters=new Map(data.emitters.map(emitter=>[emitter.position.join(','),emitter]));
 const captives=new Map((data.captives??[]).map(entry=>[entry.position.join(','),entry]));
 for(const [key,state] of Object.entries(blocks)){
  const type=emitterKind(state);
  if(type)emitters.set(key,{type,state,position:key.split(',').map(Number)});
  else if(emitters.has(key))emitters.delete(key);
  const mob=snapshot.block_entities?.[key]?.mob;
  if(mob&&modAdapter(state)?.captiveModel)captives.set(key,{state,mob,position:key.split(',').map(Number)});
  else if(captives.has(key)&&captives.get(key).state!==state)captives.delete(key);
 }
 const imported=snapshot.armor_stands??[],ids=new Set(imported.map(stand=>stand.template_id));
 return {...data,entities:[...data.entities.filter(stand=>!stand.template_id||!ids.has(stand.template_id)),...imported],
  emitters:[...emitters.values()],captives:[...captives.values()]};
}

export async function buildSavedVisuals(data,origin,cameras,{min_y=-Infinity,max_y=Infinity,minecraft='1.20.1'}={}){
 const group=new THREE.Group(),live=[];
 const distance=(point)=>Math.min(...cameras.map(camera=>Math.hypot(...point.map((value,axis)=>value-camera[axis]))));
 const inRange=({position:[,y]})=>y>=min_y&&y<max_y+1;
 const stands=data.entities.filter(entity=>entity.type==='minecraft:armor_stand');
 const visible=stands.filter(entity=>inRange(entity)&&distance(entity.position)<=64).sort((a,b)=>distance(a.position)-distance(b.position)).slice(0,128);
 const built=await Promise.all(visible.map(async entity=>({entity,model:await armorStandModel(entity).catch(()=>null)})));
 let renderedStands=0;
 for(const {entity,model} of built){
  if(!model)continue;
  model.position.fromArray(entity.position.map((value,axis)=>value-origin[axis]));group.add(model);renderedStands++;
 }
 const candidates=(data.captives??[]).filter(entry=>modAdapter(entry.state)?.captiveModel&&inRange(entry)&&distance(entry.position)<=64)
  .sort((a,b)=>distance(a.position)-distance(b.position)).slice(0,128);
 const animals=await Promise.all(candidates.map(async entry=>({entry,
  model:await modAdapter(entry.state).captiveModel(entry.mob,(name,tint)=>sprite(name,false,tint,minecraft),
   name=>invokeProject('read_asset',{name,minecraft}).then(JSON.parse)).catch(()=>null)
 })));
 const captured=[],missing=new Set();
 for(const {entry,model} of animals){
  if(!model){missing.add(entry.mob.type);continue;}
  const shell=new THREE.Group(),animal=model.group;
  const box=new THREE.Box3().setFromObject(animal),size=box.getSize(new THREE.Vector3());
  if(box.isEmpty()||!Number.isFinite(size.lengthSq()))continue;
  const [width,height]=modAdapter(entry.state).captiveSpace(entry.state);
  const baby=entry.mob.variants?.Age<0||entry.mob.variants?.IsBaby;
  const diameter=Math.hypot(size.x,size.z);
  const ageScale=baby&&!model.babyModel ? .5 : 1;
  const scale=Math.min((entry.mob.scale??1)*ageScale,width/diameter,height/Math.max(size.y,.01));
  const center=box.getCenter(new THREE.Vector3());
  animal.position.set(-center.x,-box.min.y,-center.z);
  shell.scale.setScalar(scale);shell.add(animal);
  const rotation=entry.mob.rotation[0],facing=/facing=([a-z]+)/.exec(entry.state)?.[1];
  const yaw=(180-rotation+({south:0,west:90,north:180,east:270}[facing]??0))*rad;
  const [x,y,z]=entry.position.map((n,i)=>n-origin[i]);
  const baseY=Math.min(.9-size.y*scale,Math.max(.1,entry.mob.offset?.[1]??(model.mode==='idle'?.12:.25)));
  const slack=Math.max(0,(width-diameter*scale)/2);
  const axis=i=>Math.min(.5+slack/2,Math.max(.5-slack/2,entry.mob.offset?.[i]??.5));
  const home=[x+axis(0),y+baseY,z+axis(2)],phase=sequence(...entry.position,7)*Math.PI*2;
  shell.traverse(node=>{if(node.isMesh)node.userData.worldEffect=true;});
  shell.position.fromArray(home);shell.rotation.y=yaw;group.add(shell);
  captured.push({model,shell,home,phase,yaw,scale,slack:slack/2});
 }
 const emitters=data.emitters.filter(emitter=>inRange(emitter)&&particles[emitter.type]&&distance(emitter.position)<=32)
  .sort((a,b)=>distance(a.position)-distance(b.position)).slice(0,96);
 for(const emitter of emitters){
  const home=emitterPoint(emitter).map((value,axis)=>value-origin[axis]);
  const entries=await Promise.all(particles[emitter.type].map(name=>sprite('particle/'+name,true,emitter.type==='redstone_torch'?0xff2520:0xffffff).catch(()=>null)));
  for(const [i,material] of entries.entries())if(material){
   const mesh=new THREE.Mesh(particleQuad,material);
   mesh.userData.irisStage='gbuffers_particles';mesh.userData.worldEffect=true;
   mesh.userData.fullBright=particles[emitter.type][i].includes('flame')||emitter.type==='redstone_torch';
   mesh.renderOrder=2;
   const offset=sequence(...emitter.position,i),smoke=particles[emitter.type][i].includes('smoke')||
    particles[emitter.type][i]==='generic_0'&&emitter.type!=='redstone_torch',bubble=emitter.type==='bubble_column';
   live.push({mesh,home,offset,smoke,bubble});group.add(mesh);
  }
 }
 return {group,summary:{entities:renderedStands?{'minecraft:armor_stand':renderedStands}:{},entity_records:stands.length,emitters:emitters.length,particles:live.length,
  captives:captured.length,captive_records:candidates.length,missing_captive_models:[...missing],
  entity_storage:data.has_entity_data,read_errors:data.errors},
  dispose(){
   group.removeFromParent();
   for(const {shell} of captured)shell.traverse(node=>{if(node.isMesh)node.geometry.dispose();});
  },
  animate(camera,now){
   for(const {model,shell,home,phase,yaw,scale,slack} of captured){
    const t=now/1000+phase,moving=model.mode==='swim'||model.mode==='hover',distance=moving?Math.min(.105,slack):0;
    shell.position.set(home[0]+Math.sin(t*1.5)*distance,home[1]+(moving?.012*Math.sin(t*3):0),home[2]+Math.cos(t*1.5)*distance);
    shell.rotation.y=yaw+Math.sin(t*1.5)*(moving?.45:.08);
    if(model.mode==='squash')shell.scale.y=scale*(.9+.08*Math.sin(t*4));
    model.animate(t);
   }
   for(const {mesh,home,offset,smoke,bubble} of live){
    const phase=(Math.floor(now/50)/(smoke?34:19)+offset)%1;
    const spread=smoke?.19:.033,size=smoke?.14+phase*.22:bubble?.12:.11*(1-phase*.65);
    mesh.position.set(home[0]+Math.sin(phase*3+offset*20)*spread,home[1]+phase*(smoke?1.18:bubble?.68:.24),home[2]+Math.cos(phase*4+offset*31)*spread);
    mesh.scale.setScalar(size);mesh.quaternion.copy(camera.quaternion);
   }
  }
 };
}
