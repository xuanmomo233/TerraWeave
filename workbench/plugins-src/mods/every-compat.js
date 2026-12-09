import {resourcePath} from '../../tools/resource-location.mjs';
import {everyCompatWood,everyCompatTextures,everyCompatChest} from './everycompat-assets.mjs';
import {fanBlade,unwrapFramework} from './refurbished-furniture.js';
import {emitterKind} from './every-compat-particles.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {cuboid,orient} from '../../special-models.js';
import {woodCanvas} from './wood-palette.js';
import {hooks as architectsPalette} from './architects-palette.js';
import {hooks as decorativeBlocks} from './decorative-blocks.js';

function closetModel(props){
 const height=props.type==='right'?16:14,hingeRight=props.hinge==='right';
 const back=cuboid([14/16,height/16,11/16],[.5,height/32,6.5/16],[14,height,11]);
 const door=cuboid([14/16,height/16,4/16],[.5,height/32,13/16],[14,height,4],[0,11+height]);
 const geometry=mergeGeometries([back,door]);
 back.dispose();door.dispose();
 if(hingeRight){
  const index=geometry.index;
  geometry.translate(-.5,0,0).scale(-1,1,1).translate(.5,0,0);
  for(let i=0;i<index.count;i+=3){
   const second=index.getX(i+1);
   index.setX(i+1,index.getX(i+2));
   index.setX(i+2,second);
  }
 }
 const opposite={north:'south',east:'west',south:'north',west:'east'};
 return orient(geometry,opposite[props.facing??'south']);
}

async function woodDonorTextures({namespace,wood,kind},read,model,modelTexture){
 const types=kind==='leaf'?{leaves:[wood+'_leaves']}:
  {planks:[wood+'_planks'],log:[wood+'_log',wood+'_stem',wood+'_wood'],
   stripped:['stripped_'+wood+'_log','stripped_'+wood+'_stem','stripped_'+wood+'_wood']};
 const textures={};
 await Promise.all(Object.entries(types).map(async ([type,names])=>{
  for(const name of names)try{
   const source=await read('/assets/'+resourcePath('blockstates',namespace+':'+name,'.json'));
   const [variant]=Object.values(source.variants??{}).flat();
   if(!variant?.model)continue;
   const donor=await model(variant.model,read);
   const faces=donor.elements?.map(element=>element.faces)??[];
   const side=faces.find(face=>face?.north)?.north??faces.find(face=>face?.east)?.east;
   const top=faces.find(face=>face?.up)?.up;
   if(side)textures[type]=modelTexture(side.texture,donor.textures).sprite;
   if(top)textures[type+'_top']=modelTexture(top.texture,donor.textures).sprite;
   if(side||top)break;
  }catch{
   // Old packs may only provide the conventionally named PNG.
  }
 }));
 return textures;
}

async function blockState(id,props,load){
  const template=everyCompatWood(id);
  if(!template)throw Error('缺少模组方块状态 '+id);
  for(const candidate of template.candidates){
   const bs=await load(candidate).catch(()=>null);
   if(!bs)continue;
   if(bs.variants){
    const selectors=Object.keys(bs.variants).map(selector=>selector.split(',').filter(Boolean).map(pair=>pair.split('=')));
    const matching=selectors.find(entries=>entries.every(([key,choices])=>props[key]===undefined||choices.split('|').includes(props[key])));
    if(!matching)continue;
    for(const [key,choices] of matching)props[key]??=choices.split('|')[0];
   }
   if(bs.multipart)fillMultipartDefaults(bs.multipart,props);
   return {bs,data:template.choices.get(candidate)};
  }
  throw Error('缺少跨模组木材的基础模型 '+id);
}
function fillMultipartDefaults(parts,props){
 const values=new Map();
 function gather(condition){
  for(const [key,raw] of Object.entries(condition??{})){
   if(key==='AND'||key==='OR'){
    raw.forEach(gather);
    continue;
   }
   if(props[key]!==undefined)continue;
   const list=values.get(key)??new Set();
   String(raw).split('|').forEach(value=>list.add(value));
   values.set(key,list);
  }
 }
 for(const part of parts)gather(part.when);
 for(const [key,options] of values){
  const first=options.values().next().value;
  if(key.startsWith('connect_')&&!options.has('none'))continue;
  props[key]=['single','none','false',key==='facing'?'north':'y'].find(value=>options.has(value))??first;
 }
}

export const hooks={
 emitterKind,
 texturePattern:woodCanvas,
 blockState,
 unwrap:raw=>unwrapFramework(raw)??architectsPalette.unwrap(raw),
 modelFallback:decorativeBlocks.modelFallback,
 async prepare({id,props,read,readModel,variants,modelTexture,makeMaterial:mkmat,specialModel},wood){
 const compatWood=wood??everyCompatWood(id)?.choices.values().next().value;
 let chest=everyCompatChest(compatWood,props.type);
 if(chest&&!wood){
  const models=await Promise.all(variants.map(variant=>readModel(variant.model).catch(()=>null)));
  if(models.some(input=>input?.elements?.length))chest=null;
 }
 const donorTextures=wood||chest?await woodDonorTextures(compatWood,read,readModel,modelTexture):null;
 if(chest){
  const chestMaterial=()=>mkmat(chest.sprite,id,false,false,0,
   donorTextures?.planks??compatWood.namespace+':block/'+compatWood.wood+'_planks',chest.pattern);
  const crate=chest.closet?[{geometry:closetModel(props),material:chestMaterial()}]:
   specialModel(chest.trapped?'trapped_chest':'chest',props,chestMaterial);
  return {parts:crate};
 }

  return {data:{wood,donorTextures}};
 },
 async variant(host,{input,variant,data:{wood,donorTextures}}){
  const textures=model=>wood?everyCompatTextures(model,wood,donorTextures):model;
  const models=[{model:textures(input)}];
  const blade=await fanBlade(host,variant,textures);
  if(blade)models.push(blade);
  return {models};
 }
};
