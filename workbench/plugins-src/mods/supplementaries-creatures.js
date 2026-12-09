import * as THREE from 'three';
import {dyes} from '../../tools/block-entity-appearance.mjs';
import {resourceLocation} from '../../tools/resource-location.mjs';

const u=1/16,dye=Object.values(dyes);
const box=(position,size,uv,role)=>({position,size,uv,role});
const vanilla=path=>'minecraft:entity/'+path;
const texture=(path,atlas,boxes,mode='idle',extra={})=>({sprite:vanilla(path),atlas,boxes,mode,...extra});
const pick=(list,index)=>list[index]??list[0];
const tail='tail',wing='wing';
const fishBoxes=(w,h,len)=>[
 box([0,0,0],[w,h,len],[0,0]),box([0,0,len/2+1.5],[.15,h+1,3],[w,0],tail),
 box([0,h/2+.5,0],[.15,1,len*.55],[0,12]),box([w/2,0,0],[2,.15,2],[0,0],wing),box([-w/2,0,0],[2,.15,2],[0,0],wing)
];
const bird=(size=1)=>[
 box([0,5,0],[4,6,5],[2,8]),box([0,10,-2],[3,3,3],[2,0]),box([0,9,-4],[2,1,2],[11,7]),
 box([2.5,6,1],[1,5,6],[19,8],wing),box([-2.5,6,1],[1,5,6],[19,8],wing),
 box([0,3,4],[3,2,4],[22,1],tail),box([1,1,0],[1,2,1],[14,18]),box([-1,1,0],[1,2,1],[14,18])
].map(part=>({...part,position:part.position.map(n=>n*size),size:part.size.map(n=>n*size)}));
const quadruped=(w,h,len,head,leg)=>[
 box([0,leg+h/2,1],[w,h,len],[18,4]),
 box([0,leg+h*.75,-len/2],[head,head,head],[0,0]),
 ...[-1,1].flatMap(x=>[-1,1].map(z=>box([x*(w/2-1),leg/2,z*(len/2-1.5)],[2,leg,2],[0,16],'feet')))
];
const winged=(bodyUV=[0,0])=>[
 box([0,6,0],[5,7,3],bodyUV),box([0,11,0],[5,5,5],[0,0]),
 box([3,7,-.5],[2,5,2],[22,0]),box([-3,7,-.5],[2,5,2],[22,0]),
 box([4,7,2],[6,.15,4],[16,13],wing),box([-4,7,2],[6,.15,4],[16,13],wing)
];

function definition(mob){
 const v=mob.variants??{},name=mob.type.replace(/^minecraft:/,'');
 switch(name){
  case 'cod': return texture('fish/cod',[32,32],fishBoxes(2,4,8),'swim');
  case 'salmon': return texture('fish/salmon',[32,32],fishBoxes(3,5,10),'swim');
  case 'pufferfish':{
   const size=3+2*Math.min(2,Math.max(0,v.Size??0));
   return texture('fish/pufferfish',[32,32],fishBoxes(size,size,size),'swim');
  }
  case 'tadpole':
   return texture('tadpole/tadpole',[16,16],[box([0,0,0],[3,2,3],[0,0]),box([0,0,3],[.15,2,4],[0,6],tail)],'swim');
  case 'tropical_fish':{
   const variant=Number(v.Variant??0)>>>0,body=(variant&255)?'b':'a';
   const pattern=Math.min(6,((variant>>>8)&255)+1);
   return texture('fish/tropical_'+body,[32,32],fishBoxes(2,body==='a'?3:5,body==='a'?6:7),'swim',
    {tint:dye[(variant>>>16)&255]??0xffffff,overlay:vanilla('fish/tropical_'+body+'_pattern_'+pattern),overlayTint:dye[variant>>>24]??0xffffff});
  }
  case 'axolotl':{
   const variant=pick(['lucy','wild','gold','cyan','blue'],v.Variant);
   const boxes=[box([0,2,1],[5,4,7],[0,11]),box([0,2,-4],[7,4,5],[0,0]),box([0,2,6],[.15,4,6],[22,0],tail),
    ...[-1,1].flatMap(side=>[box([side*4.4,3,-4],[2,3,.15],[0,15],wing),box([side*3,1,-1],[3,.15,2],[2,13]),box([side*3,1,4],[3,.15,2],[2,13])])];
   return texture('axolotl/axolotl_'+variant,[64,64],boxes,'swim');
  }
  case 'bee':
   return texture('bee/bee'+(v.AngerTime>0?'_angry':'')+(v.HasNectar?'_nectar':''),[64,64],[
    box([0,5,0],[7,7,10],[0,0]),...(v.HasStung?[]:[box([0,4,5],[1,1,3],[26,7])]),
    box([7,8,0],[9,.15,6],[0,18],wing),box([-7,8,0],[9,.15,6],[0,18],wing),
    ...[-1,0,1].map(z=>box([0,1.5,3*z],[7,.15,1],[24,15]))
   ],'hover');
  case 'slime':
  case 'magma_cube':{
   return texture('slime/'+(name==='slime'?'slime':'magmacube'),[64,32],[
    box([0,4,0],[8,8,8],[0,0]),box([-2,5,-4.01],[2,2,.15],[32,0]),box([2,5,-4.01],[2,2,.15],[32,4])
   ],'squash');
  }
  case 'frog':{
   const saved=v.variant??v.Variant;
   const variant=typeof saved==='string'?saved.split(':').at(-1):pick(['temperate','warm','cold'],saved);
   return texture('frog/'+(['temperate','warm','cold'].includes(variant)?variant:'temperate')+'_frog',[48,48],[
    box([0,3,1],[7,4,7],[0,0]),box([0,4,-3],[7,4,4],[0,15]),box([-2.5,6,-3],[2,2,2],[0,23]),box([2.5,6,-3],[2,2,2],[0,23]),
    box([4,1,2],[2,2,5],[20,0]),box([-4,1,2],[2,2,5],[20,0]),box([3,1,-2],[1,2,2],[18,17]),box([-3,1,-2],[1,2,2],[18,17])
   ]);
  }
  case 'allay':
  case 'vex':
   return texture(name==='allay'?'allay/allay':'illager/vex',[32,32],winged(),'hover');
  case 'bat':
   return texture('bat',[64,64],[box([0,4,0],[5,8,3],[0,16]),box([0,9,0],[6,5,4],[0,0]),
    box([-2,12,0],[2,3,1],[24,0]),box([2,12,0],[2,3,1],[24,0]),box([7,7,3],[11,.15,7],[0,34],wing),box([-7,7,3],[11,.15,7],[0,34],wing)],'hover');
  case 'parrot':
   return texture('parrot/parrot_'+pick(['red_blue','blue','green','yellow_blue','grey'],v.Variant),[32,32],bird());
  case 'chicken':
   return texture('chicken',[64,32],[box([0,5,1],[6,6,8],[0,9]),box([0,9,-3],[4,6,3],[0,0]),
    box([0,7,-5.5],[4,2,2],[14,0]),box([0,5.5,-5],[2,2,2],[14,4]),box([-3.5,5,0],[1,4,6],[24,13],wing),
    box([3.5,5,0],[1,4,6],[24,13],wing),box([1.5,1.5,0],[1,3,2],[26,0]),box([-1.5,1.5,0],[1,3,2],[26,0])]);
  case 'rabbit':{
   const variant=pick(['brown','white','black','white_splotched','gold','salt'],v.RabbitType);
   return texture('rabbit/'+(v.RabbitType===99?'caerbannog':variant),[64,32],[
    box([0,3,1],[4,4,6],[0,0]),box([0,6,-2],[5,4,4],[32,8]),box([1.5,10,-2],[2,5,1],[46,1]),
    box([-1.5,10,-2],[2,5,1],[52,1]),box([2,1,2],[2,2,4],[16,1]),box([-2,1,2],[2,2,4],[16,1]),
    box([0,4,4],[3,2,2],[52,6],tail)
   ]);
  }
  case 'cat':
  case 'ocelot':{
   const names=['tabby','black','red','siamese','british_shorthair','calico','persian','ragdoll','white','jellie','all_black'];
   const skin=typeof v.variant==='string'?v.variant.split(':').at(-1):
    typeof v.Variant==='string'?v.Variant.split(':').at(-1):pick(names,v.CatType??v.Variant);
   return texture('cat/'+(name==='ocelot'?'ocelot':names.includes(skin)?skin:'tabby'),[64,32],
    [...quadruped(4,5,12,5,5),box([0,8,9],[1,1,8],[0,15],tail)]);
  }
  case 'fox':
   return texture('fox/'+(v.Type==='snow'?'snow_fox':'fox')+(v.Sleeping?'_sleep':''),[48,32],[
    ...quadruped(6,5,11,6,v.Sleeping?1:4),box([0,5,10],[4,4,9],[30,0],tail),
    box([-2.5,11,-5],[2,3,1],[0,0]),box([2.5,11,-5],[2,3,1],[0,0])
   ]);
  case 'cow':
   return texture('cow/cow',[64,32],[...quadruped(12,10,16,8,10),
    box([-4,22,-8],[2,3,1],[22,0]),box([4,22,-8],[2,3,1],[22,0])]);
  case 'pig':
   return texture('pig/pig',[64,32],[...quadruped(10,8,14,8,6),box([0,10,-12],[4,3,2],[16,16])]);
  case 'sheep':{
   const boxes=quadruped(9,8,12,6,10);
   return texture('sheep/sheep',[64,32],boxes,'idle',v.Sheared?{}:
    {fur:{sprite:vanilla('sheep/sheep_fur'),tint:dye[v.Color??0]??0xffffff,part:box([0,14,1],[10,9,13],[28,8])}});
  }
  case 'goat':
   return texture('goat/goat',[64,64],[...quadruped(9,10,12,6,10),box([-2,22,-4],[2,5,2],[0,0]),box([2,22,-4],[2,5,2],[0,0])]);
  case 'endermite':
   return texture('endermite',[64,32],Array.from({length:4},(_,i)=>box([0,2,i*2.5-4],[4-i*.5,3-i*.4,2.5],[i*8,0],i>1?tail:undefined)));
 }
 return null;
}

function meshBox(def,atlas,grow=0){
 const [x,y,z]=def.position,[w,h,d]=def.size,[s,t]=def.uv;
 const g=new THREE.BoxGeometry(w+grow,h+grow,d+grow),uv=g.getAttribute('uv'),[aw,ah]=atlas;
 const a=s+d,b=a+w,c=t+d;
 const rects=[[b,c,b+d,c+h],[s,c,a,c+h],[a,t,b,c],[b,t,b+w,c],[b+d,c,b+d+w,c+h],[a,c,b,c+h]];
 for(const [face,[l,top,r,bottom]] of rects.entries())for(let i=0;i<4;i++)
  uv.setXY(face*4+i,(i&1?r:l)/aw,1-(i&2?bottom:top)/ah);
 g.scale(u,u,u);
 const pivot=new THREE.Vector3(x*u,y*u,z*u);
 return {g,pivot};
}

const vector=(v,fallback=[0,0,0])=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite)?v:fallback;
function geckoCube(cube,atlas){
 const size=vector(cube.size),origin=vector(cube.origin),unit=.0625;
 if(size.some(n=>n<0||n>64)||origin.some(n=>Math.abs(n)>128))return null;
 const uv=Array.isArray(cube.uv)?cube.uv:[0,0];
 const shaped=meshBox(box(origin.map((n,i)=>n+size[i]/2),size,uv),atlas,Number.isFinite(cube.inflate)?cube.inflate*2:0);
 if(cube.uv&&typeof cube.uv==='object'&&!Array.isArray(cube.uv)){
  const coords=shaped.g.getAttribute('uv');
  const indices=shaped.g.index.array,visible=[];
  for(const [face,key] of ['east','west','up','down','south','north'].entries()){
   const layer=cube.uv[key],uv=layer?.uv,span=layer?.uv_size;
   if(!Array.isArray(uv)||!Array.isArray(span)||[...uv,...span].some(n=>!Number.isFinite(n)))continue;
   visible.push(...indices.subarray(face*6,face*6+6));
   for(let i=0;i<4;i++)coords.setXY(face*4+i,(uv[0]+(i&1?span[0]:0))/atlas[0],
    1-(uv[1]+(i&2?span[1]:0))/atlas[1]);
  }
  if(!visible.length){shaped.g.dispose();return null;}
  shaped.g.setIndex(visible);
 }
 const pivot=new THREE.Vector3(...vector(cube.pivot,origin)).multiplyScalar(unit);
 const mesh=shaped.g;
 mesh.translate(...shaped.pivot.clone().sub(pivot).toArray());
 const turning=vector(cube.rotation).map(n=>n*Math.PI/180);
 mesh.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...turning,'ZYX')));
 mesh.translate(...pivot.toArray());
 return mesh;
}

function motionChannel(keys){
 if(Array.isArray(keys?.vector))keys=keys.vector;
 if(Array.isArray(keys)&&keys.length===3&&keys.every(Number.isFinite))return ()=>keys;
 const points=Object.entries(keys??{}).flatMap(([key,value])=>{
  const time=Number(key),angles=value?.post?.vector??value?.post??value?.vector??value;
  return Number.isFinite(time)&&Array.isArray(angles)&&angles.length===3&&angles.every(Number.isFinite)?[{time,angles}]:[];
 }).sort((a,b)=>a.time-b.time);
 if(!points.length)return null;
 return time=>{
  const right=points.findIndex(frame=>frame.time>time);
  if(right===-1)return points.at(-1).angles;
  if(right===0)return points[0].angles;
  const a=points[right-1],b=points[right],mix=(time-a.time)/(b.time-a.time);
  return a.angles.map((n,i)=>n+(b.angles[i]-n)*mix);
 };
}

async function geckoCreature(mob,load,readJson){
 if(!readJson)return null;
 const {namespace,name}=resourceLocation(mob.type),short=name.split('/').at(-1);
 const baby=mob.variants?.Age<0||mob.variants?.IsBaby;
 const candidates=baby?['baby_'+name,name]:[name];
 let match,modelName=name;
 for(const candidate of candidates){
  match=(await Promise.all(['geo/'+candidate+'.geo.json','geo/entity/'+candidate+'.geo.json','models/entity/'+candidate+'.geo.json']
   .map(file=>readJson(namespace+'/'+file).catch(()=>null)))).find(Boolean);
  if(match){modelName=candidate;break;}
 }
 const model=match?.['minecraft:geometry']?.[0];
 if(!model?.description||!Array.isArray(model.bones)||!model.bones.length||model.bones.length>128)return null;
 const atlas=[model.description.texture_width,model.description.texture_height];
 if(atlas.some(n=>!Number.isInteger(n)||n<1||n>1024))return null;
 let skin;
 const variant=mob.variants?.Variant??mob.variants?.variant;
 const named=Number.isInteger(variant)&&variant>=0&&variant<16?['_'+(variant+1),'_'+variant]:['_1'];
 const skins=[...named.map(suffix=>modelName+suffix),modelName,name,name+'/'+short];
 for(const key of skins.map(file=>namespace+':entity/'+file)){
  skin=await load(key).catch(()=>null);
  if(skin)break;
 }
 if(!skin)return null;
 const group=new THREE.Group(),nodes=new Map();
 for(const bone of model.bones){
  if(!bone?.name||!Array.isArray(bone.cubes)&&bone.cubes!==undefined||bone.cubes?.length>96)return null;
  const node=new THREE.Group(),pivot=new THREE.Vector3(...vector(bone.pivot)).multiplyScalar(u);
  const angles=vector(bone.rotation).map(n=>n*Math.PI/180);
  node.rotation.set(...angles,'ZYX');
  nodes.set(bone.name,{node,bone,pivot,angles});
 }
 let meshes=0;
 for(const {node,bone,pivot} of nodes.values()){
  let parent=nodes.get(bone.parent),ancestor=parent;
  const seen=new Set([node]);
  while(ancestor){
   if(seen.has(ancestor.node)){parent=undefined;break;}
   seen.add(ancestor.node);
   ancestor=nodes.get(ancestor.bone.parent);
  }
  (parent?.node??group).add(node);
  node.position.copy(pivot);
  if(parent)node.position.sub(parent.pivot);
  for(const cube of bone.cubes??[]){
   const geometry=geckoCube(cube,atlas);
   if(!geometry)continue;
   geometry.translate(...pivot.clone().negate().toArray());
   const mesh=new THREE.Mesh(geometry,skin);mesh.userData.irisStage='gbuffers_entities';node.add(mesh);meshes++;
  }
 }
 if(!meshes)return null;
 const active=[...nodes.values()].filter(({bone})=>/(?:wing|tail)/i.test(bone.name));
 const animations=await readJson(namespace+'/animations/entity/'+modelName+'.animation.json')
  .catch(()=>readJson(namespace+'/animations/'+modelName+'.animation.json').catch(()=>null));
 const clips=Object.entries(animations?.animations??{});
 const clip=(clips.find(([key])=>/(?:idle|swim|fly)$/.test(key))??clips.find(([,value])=>value?.loop===true))?.[1];
 const length=Number.isFinite(clip?.animation_length)&&clip.animation_length>0?clip.animation_length:2;
 const channels=Object.entries(clip?.bones??{}).flatMap(([name,track])=>{
  const rig=nodes.get(name),rotation=motionChannel(track.rotation),position=motionChannel(track.position);
  return rig&&(rotation||position)?[{rig,rotation,position,home:rig.node.position.clone()}]:[];
 });
 return {group,mode:/(?:fly|moth|pixie)$/.test(name)?'hover':'idle',babyModel:modelName.startsWith('baby_'),animate(t){
  for(const {node,bone,angles} of active){
   if(/wing/i.test(bone.name))node.rotation.z=angles[2]+Math.sin(t*10)*(/left/i.test(bone.name)?-.25:.25);
   else node.rotation.y=angles[1]+Math.sin(t*3)*.15;
  }
  for(const {rig:{node,angles},rotation,position,home} of channels){
   const time=t%length;
   if(rotation){const offset=rotation(time);node.rotation.set(...angles.map((n,i)=>n+offset[i]*Math.PI/180),'ZYX');}
   if(position){const offset=position(time);node.position.set(home.x+offset[0]*u,home.y+offset[1]*u,home.z+offset[2]*u);}
  }
 }};
}

export async function buildCaptiveMob(mob,load,readJson){
 const model=definition(mob);
 if(!model)return geckoCreature(mob,load,readJson);
 const [skin,overlay,fur]=await Promise.all([
  load(model.sprite,model.tint),model.overlay?load(model.overlay,model.overlayTint):null,
  model.fur?load(model.fur.sprite,model.fur.tint):null
 ]);
 const group=new THREE.Group(),limbs=[];
 for(const part of model.boxes){
  const {g,pivot}=meshBox(part,model.atlas),joint=new THREE.Group();
  joint.position.copy(pivot);
  joint.add(new THREE.Mesh(g,skin));
  if(overlay)joint.add(new THREE.Mesh(meshBox(part,model.atlas,.035).g,overlay));
  if(part.role)limbs.push({joint,role:part.role,side:pivot.x<0?-1:1});
  group.add(joint);
 }
 if(fur){
  const {g,pivot}=meshBox(model.fur.part,model.atlas);
  const layer=new THREE.Mesh(g,fur);layer.position.copy(pivot);group.add(layer);
 }
 group.traverse(node=>{if(node.isMesh)node.userData.irisStage='gbuffers_entities';});
 return {group,mode:model.mode,animate(t){
  for(const {joint,role,side} of limbs){
   if(role===tail)joint.rotation.y=Math.sin(t*6+joint.position.z*5)*(model.mode==='swim'?.38:.16);
   if(role===wing)joint.rotation.z=Math.sin(t*(model.mode==='hover'?22:5))*side*(model.mode==='hover'?.65:.12);
  }
 }};
}
