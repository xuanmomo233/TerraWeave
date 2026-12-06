import fs from 'node:fs';
import path from 'node:path';
import {readAnvilChunk,readWorldChunk,stateName} from './world-surface.mjs';
import {emitterKind} from '../world-particle-emitters.js';
import {completeAnvilChunk} from '../minecraft-version.js';

function numbers(value,length){return Array.isArray(value)&&value.length===length&&value.every(Number.isFinite)?value:null;}
export function savedArmorStands(list,stands=[],seen=new Set()){
 if(!Array.isArray(list))return stands;
 for(const nbt of list){
  if(stands.length>=2048)break;
  if(!nbt)continue;
  if(nbt.id==='minecraft:armor_stand'&&!nbt.Invisible&&!nbt.Marker){
   const position=numbers(nbt.Pos,3),uuid=numbers(nbt.UUID,4)?.join(',');
   if(position&&position.every(value=>Math.abs(value)<30000000)&&(!uuid||!seen.has(uuid))){
    if(uuid)seen.add(uuid);
    stands.push({type:nbt.id,position,rotation:numbers(nbt.Rotation,2)??[0,0],small:nbt.Small===1,arms:nbt.ShowArms===1,
     no_base:nbt.NoBasePlate===1,pose:nbt.Pose?Object.fromEntries(['Head','Body','LeftArm','RightArm','LeftLeg','RightLeg']
      .flatMap(key=>numbers(nbt.Pose[key],3)?[[key,nbt.Pose[key]]]:[])):undefined});
   }
  }
  savedArmorStands(nbt.Passengers,stands,seen);
 }
 return stands;
}

function collectEmitters(chunk,cx,cz,emitters){
 if(!completeAnvilChunk(chunk))return;
 for(const section of chunk.sections){
  const palette=section.block_states?.palette;
  if(!palette?.length)continue;
  const states=palette.map(stateName),types=states.map(emitterKind);
  if(!types.some(Boolean))continue;
  const width=Math.max(4,Math.ceil(Math.log2(palette.length))),packed=section.block_states.data;
  const perWord=Math.floor(64/width),mask=(1n<<BigInt(width))-1n;
  for(let i=0;i<4096&&emitters.length<768;i++){
   const word=packed?.[Math.floor(i/perWord)];
   const index=palette.length===1?0:word===undefined?-1:Number((BigInt.asUintN(64,word)>>BigInt((i%perWord)*width))&mask);
   const type=types[index];
   if(type)emitters.push({type,state:states[index],position:[cx*16+(i&15),section.Y*16+(i>>8),cz*16+((i>>4)&15)]});
  }
 }
}

export function readWorldVisuals(index,positions){
 if(!index.region_directory)throw Error('请先关联存档');
 if(!Array.isArray(positions)||positions.length>256||positions.some(p=>!numbers(p,2)||p.some(v=>!Number.isSafeInteger(v)||Math.abs(v)>1875000)))
  throw Error('盔甲架与粒子的区块请求无效');
 const directory=path.join(path.dirname(index.region_directory),'entities');
 const has_entity_data=fs.statSync(directory,{throwIfNoEntry:false})?.isDirectory()===true;
 const entities=[],emitters=[],errors=[],seen=new Set();
 for(const [x,z] of new Map(positions.map(p=>[p.join(','),p])).values()){
  try{if(has_entity_data)savedArmorStands(readAnvilChunk(directory,x,z)?.Entities,entities,seen);}
  catch{errors.push([x,z,'entities']);}
  try{collectEmitters(readWorldChunk(x,z,index),x,z,emitters);}
  catch{errors.push([x,z,'terrain']);}
 }
 return {world_uuid:index.world_uuid,world_revision:index.revision,has_entity_data,entities,emitters,errors};
}
