import * as THREE from 'three';
import {dyes} from '../../tools/block-entity-appearance.mjs';

const xAxis=new THREE.Vector3(1,0,0),yAxis=new THREE.Vector3(0,1,0),zAxis=new THREE.Vector3(0,0,1);
const translation=(x,y,z)=>new THREE.Matrix4().makeTranslation(x,y,z);
const rotation=(axis,degrees)=>new THREE.Matrix4().makeRotationAxis(axis,degrees*Math.PI/180);
const horizontal={north:0,east:-90,south:180,west:90};
function centered(turn){
 return translation(.5,.5,.5).multiply(turn).multiply(translation(-.5,-.5,-.5));
}
export function decorationFacing(facing){
 if(facing==='up'||facing==='down')return centered(rotation(xAxis,facing==='up'?90:-90));
 return centered(rotation(yAxis,horizontal[facing]??0));
}

const faces=['east','west','up','down','north','south'];
const sprite=(name)=>'supplementaries:block/'+name;
function cuboid(from,to,texture,uvOrigin=[0,0],atlas=[16,16],emission){
 const [w,h,d]=to.map((n,i)=>n-from[i]),[u,v]=uvOrigin;
 const rects=[[u+d+w,v+d,d,h],[u,v+d,d,h],[u+d,v,w,d],[u+d+w,v,w,d],
  [u+d+w+d,v+d,w,h],[u+d,v+d,w,h]];
 return {from,to,light_emission:emission,faces:Object.fromEntries(faces.map((face,i)=>{
  const [x,y,width,height]=rects[i];
  return [face,{texture,uv:[16*x/atlas[0],16*y/atlas[1],16*(x+width)/atlas[0],16*(y+height)/atlas[1]]}];
 }))};
}
const modelPart=(elements,transform,options={})=>({model:{elements,...options},transform,unculled:true});
const animated=(part,motion)=>({...part,motion});
const plane=(from,to,side,texture,uv=[0,0,16,16],emission)=>({from,to,light_emission:emission,
 faces:Object.fromEntries(side.map(key=>[key,{texture,uv}]))});
const empty=new Set(['block_generator','moving_slidy_block_source','structure_temp']);

export function standaloneDecoration(id,props,appearance){
 const name=id.slice('supplementaries:'.length);
 if(empty.has(name))return {models:[]};
 switch(name){
  case 'bellows':{
   const offset=Math.min(3,Math.max(-3,(appearance?.offset??0)*16));
   const texture=sprite('bellows'),atlas=[64,64];
   return {models:[modelPart([
    cuboid([0,0,0],[16,3,16],texture,[0,0],atlas),
    cuboid([0,13+offset,0],[16,15+offset,16],texture,[0,19],atlas),
    cuboid([1,3,1],[15,13+offset,15],texture,[0,37],atlas),
    cuboid([6,6,0],[10,7,1],texture,[0,0],atlas),cuboid([6,9,0],[10,10,1],texture,[0,2],atlas)
   ],decorationFacing(props.facing))]};
  }
  case 'bubble_block':{
   const shell=cuboid([.25,.25,.25],[15.75,15.75,15.75],sprite('bubble_block'),[0,0],[64,64]);
   for(const face of Object.values(shell.faces))face.uv=[0,0,16,16];
   return {models:[animated(modelPart([shell],undefined,{render_type:'translucent'}),
    {pivot:[.5,.5,.5],axis:[0,1,0],swell:.025,frequency:2.1})]};
  }
  case 'cannon':{
   const t=sprite('cannon'),atlas=[64,64],facing=decorationFacing(props.facing);
   const stand=[
    cuboid([0,0,0],[16,2,16],t,[0,0],atlas),
    cuboid([0,2,5],[2,12,11],t,[48,0],atlas),
    cuboid([14,2,5],[16,12,11],t,[0,0],atlas)
   ];
   const barrel=[cuboid([2,2,1.5],[14,14,7.5],t,[0,46],atlas),
    cuboid([2.3125,2.3125,1.25],[13.6875,13.6875,14.25],t,[0,18],atlas)];
   const aim=centered(rotation(yAxis,-(appearance?.yaw??0)).multiply(rotation(xAxis,appearance?.pitch??0)));
   return {models:[modelPart(stand,facing),modelPart(barrel,facing.clone().multiply(aim))]};
  }
  case 'enderman_head':
  case 'enderman_wall_head':{
   const wall=name.endsWith('_wall_head');
   const skull=cuboid([4,wall?4:0,wall?8:4],[12,wall?12:8,wall?16:12],'supplementaries:entity/enderman_head',[0,0],[64,32]);
   const [a,b,c]=skull.from,[x,y]=skull.to;
   const eyes=plane([a,b,c-.01],[x,y,c-.01],['north'],'supplementaries:entity/enderman_head_eyes',skull.faces.north.uv,15);
   const transform=wall?decorationFacing(props.facing):centered(rotation(yAxis,-(Number(props.rotation)||0)*22.5));
   return {models:[modelPart([skull,eyes],transform)]};
  }
  case 'label':{
   const z=props.type==='jar'?5:props.type==='chest'?1:0;
   return {models:[modelPart([plane([4,5,z-.01],[12,11,z-.01],['north'],'minecraft:item/paper')],
    decorationFacing(props.facing))]};
  }
 }
 return undefined;
}

function flagModels(id,props,appearance){
 const fabric=id.slice('supplementaries:flag_'.length),base=dyes[fabric]??dyes.white;
 const glow=props.lit==='true'||props.glowing==='true'?15:0;
 const transform=decorationFacing(props.facing);
 const layers=[modelPart([plane([8,2,-7],[8,14,7],['east','west'],'supplementaries:entity/banner/flags/base',
  [0,0,16,16],glow)],transform,{workbench_tint:base})];
 for(const [i,pattern] of (appearance?.patterns??[]).entries()){
  const x=8+(i+1)/500;
  const other=16-x,texture='supplementaries:entity/banner/flags/'+pattern.name;
  layers.push(modelPart([plane([x,2,-7],[x,14,7],['east'],texture,[0,0,16,16],glow),
   plane([other,2,-7],[other,14,7],['west'],texture,[0,0,16,16],glow)],transform,{workbench_tint:pattern.color}));
 }
 return layers.map(part=>animated(part,{pivot:[.5,.875,.5],axis:[0,1,0],amplitude:.13,frequency:2.7}));
}

const textureAliases={
 'supplementaries:block/edelwood_stick':'forbidden_arcanus:block/edelwood_branch',
 'supplementaries:block/edelwood_stick_cross':'forbidden_arcanus:block/edelwood_branch',
 'supplementaries:block/prismarine_rod':'minecraft:block/prismarine',
 'supplementaries:block/prismarine_rod_cross':'minecraft:block/prismarine',
 'supplementaries:block/jar_tinted_side':'supplementaries:block/jar_side',
 'supplementaries:block/jar_tinted_bottom':'supplementaries:block/jar_bottom',
 'supplementaries:block/jar_tinted_top':'supplementaries:block/jar_top',
 'supplementaries:block/jar_tinted_cork':'supplementaries:block/jar_cork',
 'supplementaries:block/drawers_shelf_front':'minecraft:block/spruce_planks',
 'supplementaries:block/drawers_shelf_side':'minecraft:block/stripped_spruce_log',
 'supplementaries:block/drawers_shelf_top':'minecraft:block/spruce_planks',
 'supplementaries:block/drawer_sides':'minecraft:block/spruce_planks',
 'supplementaries:block/drawer_top':'minecraft:block/spruce_planks'
};

function archivedTextureModel(model){
 const textures={...model.textures};
 for(const [key,texture] of Object.entries(textures)){
  if(Object.hasOwn(textureAliases,texture))textures[key]={sprite:texture,fallback:textureAliases[texture]};
 }
 return {...model,textures};
}

function globePart(name,appearance){
 const custom=appearance?.name?.toLowerCase().trim().replace(/[^a-z0-9]+/g,'_');
 const sepia=name==='globe_sepia';
 const fallback='supplementaries:entity/globes/globe_'+(sepia?'sepia':'the_world');
 const variant=appearance?.sheared?'sheared'+(sepia?'_sepia':''):custom;
 const texture=variant?{sprite:'supplementaries:entity/globes/globe_'+variant,fallback}:fallback;
 const transform=translation(.5,9/16,.5).multiply(rotation(xAxis,22.5))
  .multiply(rotation(yAxis,-(appearance?.yaw??0))).multiply(translation(-.5,-9/16,-.5));
 const globe=cuboid([4,5,4],[12,13,12],'#planet',[0,0],[32,24]);
 return animated(modelPart([globe],transform,{textures:{planet:texture}}),
  {pivot:[.5,9/16,.5],axis:[0,Math.cos(22.5*Math.PI/180),Math.sin(22.5*Math.PI/180)],spin:.36});
}

function statuePart(){
 const t='supplementaries:entity/statue',atlas=[64,64];
 return modelPart([
  cuboid([6,16,6],[10,20,10],t,[0,0],atlas),
  cuboid([6,10,7],[10,16,9],t,[16,16],atlas),
  cuboid([4,10,7],[6,16,9],t,[40,16],atlas),cuboid([10,10,7],[12,16,9],t,[32,48],atlas),
  cuboid([6,4,7],[8,10,9],t,[0,16],atlas),cuboid([8,4,7],[10,10,9],t,[16,48],atlas)
 ]);
}

export function decorationDetails(model,id,props,appearance){
 const name=id.slice('supplementaries:'.length),part={model};
 if(Object.values(model.textures??{}).some(texture=>Object.hasOwn(textureAliases,texture)))part.model=archivedTextureModel(model);
 if(name.startsWith('flag_'))return {models:[part,...flagModels(id,props,appearance)]};
 switch(name){
  case 'globe':
  case 'globe_sepia':
   return {models:[part,globePart(name,appearance)]};
  case 'statue':
   return {models:[part,statuePart()]};
  case 'doormat':{
   const transform=translation(.5,.064,.5).multiply(rotation(xAxis,-90)).multiply(new THREE.Matrix4().makeScale(.8,1,1));
   return {models:[part],signText:appearance?.ink?[{ink:appearance.ink,transform}]:[]};
  }
  case 'wind_vane':{
   const rooster=plane([8,8,2.5],[8,19,13.5],['east','west'],sprite('wind_vane'),[0,0,5.5,5.5]);
   return {models:[part,animated(modelPart([rooster],centered(rotation(yAxis,appearance?.yaw??0))),
    {pivot:[.5,.5,.5],axis:[0,1,0],amplitude:.23,frequency:1.15})]};
  }
  case 'clock_block':{
   if(!Number.isFinite(appearance?.day_time))return undefined;
   const time=((appearance.day_time+6000)%24000+24000)%24000;
   const hands=[];
   const turns=props.two_faced==='true'?[0,180]:[0];
   for(const side of turns)for(const [length,angle,u] of [[5,time/12000*360,0],[6,time%1000/1000*360,2]]){
    const hand=plane([7.5,8,-.015],[8.5,8+length,-.015],['north'],sprite('clock_hand'),[u,0,u+1,length]);
    const transform=centered(rotation(yAxis,side)).multiply(translation(.5,.5,0))
     .multiply(rotation(zAxis,angle)).multiply(translation(-.5,-.5,0));
    hands.push(animated(modelPart([hand],transform),{pivot:[.5,.5,side?1:0],axis:[0,0,side?-1:1],
     spin:Math.PI*40/(length===5?12000:1000)}));
   }
   return {models:[part,...hands]};
  }
  case 'hourglass':{
   if(!appearance?.sand)return undefined;
   const texture=appearance.sand,progress=appearance.progress??0;
   const sand=[];
   if(progress<1)sand.push(cuboid([5,9,5],[11,9+4*(1-progress),11],texture));
   if(progress>0)sand.push(cuboid([5,3,5],[11,3+4*progress,11],texture));
   return {models:[part,modelPart(sand)]};
  }
 }
 return part.model!==model?{models:[part]}:undefined;
}
