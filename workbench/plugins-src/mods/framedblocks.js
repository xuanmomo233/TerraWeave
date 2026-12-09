import {previewFramed} from './framed-preview.js';

export const hooks={
 async build({id,props,options,buildState,makeMaterial:mkmat}){
 if(id.startsWith('framedblocks:framed_')&&!options.rawModel){
  const isolated={...options,blockEntity:undefined,neighbors:undefined,occlusionMask:0,fluidMask:0,variantIndices:undefined};
  const readRaw=async state=>{
   // Dummy Forge material identifies faces which receive the saved camouflage.
   const parts=await buildState(state,{...isolated,rawModel:true,
    makeMaterial:(sprite,...args)=>({sprite,material:sprite==='forge:white'?null:mkmat(sprite,...args)})});
   return parts.map(({geometry,material})=>({geometry,...material}));
  };
  const framed=await previewFramed(id,props,options.blockEntity,donor=>buildState(donor,isolated),readRaw,mkmat);
  if(framed){
   const water=props.waterlogged==='true'?await buildState('minecraft:water[level=0]',{...options,fluidMask:options.fluidMask??0}):[];
   return [...framed,...water];
  }
  throw Error('尚缺 FramedBlocks 独立几何 '+id);
 }
 },
 textureFallback(id,sprite){
  if(id==='framedblocks:powered_framing_saw'&&sprite==='framedblocks:block/stonecutter_saw_still')return 'block/stonecutter_saw';
 }
};
