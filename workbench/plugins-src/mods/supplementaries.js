import * as THREE from 'three';
import {supplementariesModels} from './supplementaries-models.js';
import {standaloneDecoration} from './supplementaries-decoration.js';
import {noticeBoardPart} from './notice-board.js';
import {buildCaptiveMob} from './supplementaries-creatures.js';
import {signInk} from '../../special-models.js';

function roadSignText(ink,transform){
 const material=signInk(ink,false,true);
 if(!material)return null;
 return {geometry:new THREE.PlaneGeometry(15/16,9/64).applyMatrix4(transform),material};
}

export const hooks={
 standalone:({id,props,options})=>standaloneDecoration(id,props,options.blockEntity),
 modelFallback({id,props}){
  if(id==='supplementaries:jar_tinted')return 'supplementaries:block/jar';
  if(id==='supplementaries:diode_block')return 'supplementaries:block/relayer'+(props.powered==='true'?'_on':'_off');
 },
 textureFallback(_id,sprite){
  if(/^farmersdelight:block\/tomatoes_vine_stage[0-3]$/.test(sprite))return sprite.replace('tomatoes_vine','tomatoes_on_rope');
 },
 async variant({id,props,state,options,readModel,read,buildState,orientVariant},{input,standalone,variant:v}){
  const supplementary=standalone??await supplementariesModels(input,id,props,options.blockEntity,readModel,read);
  const parts=[];
 if(supplementary?.notice){
  const part=noticeBoardPart(supplementary.notice);
  if(part){orientVariant(part.geometry,v);parts.push(part);}
 }
 for(const label of supplementary?.signText??[]){
  const part=roadSignText(label.ink,label.transform);
  if(part){orientVariant(part.geometry,v);parts.push(part);}
 }
 if(supplementary?.held&&supplementary.held!==state&&(options.heldDepth??0)<3){
  const held=await buildState(supplementary.held,{...options,blockEntity:undefined,variantIndices:undefined,heldDepth:(options.heldDepth??0)+1}).catch(()=>[]);
  parts.push(...held);
 }
 if((options.heldDepth??0)<3)for(const plant of supplementary?.mounted??[]){
  const plantParts=await buildState(plant.state,{...options,blockEntity:undefined,variantIndices:undefined,
   occlusionMask:0,fluidMask:0,heldDepth:(options.heldDepth??0)+1}).catch(()=>[]);
  for(const part of plantParts){
   part.geometry.applyMatrix4(plant.transform);
   orientVariant(part.geometry,v);
   parts.push(part);
  }
 }

  return {models:supplementary?.models??[{model:input}],parts};
 },
 captiveModel:buildCaptiveMob,
 captiveSpace(state){return state.startsWith('supplementaries:cage')?[.78,.77]:[.47,.68];}
};
