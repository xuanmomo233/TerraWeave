export const hooks={blockEntity(entity,_context,{signSide}){
  const camouflage=value=>{
   const state=value?.state??value?.blockState??value;
   const fluid=value?.fluid?.Name;
   if(fluid==='minecraft:water'||fluid==='minecraft:lava')return fluid+'[level=0]';
   if(!/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(state?.Name??''))return undefined;
   const fields=Object.entries(state.Properties??{}).filter(([key,value])=>/^[a-z0-9_.-]+$/.test(key)&&/^[a-z0-9_.-]+$/.test(value)).sort();
   return state.Name+(fields.length?'['+fields.map(e=>e.join('=')).join(',')+']':'');
  };
  const primary=camouflage(entity.camo??entity.camo_state),secondary=camouflage(entity.camo_two??entity.camo_state_two);
  const firstHeight=Number.isInteger(entity.first_height)&&entity.first_height>=1&&entity.first_height<=15?entity.first_height:undefined;
  const offsets=Number.isInteger(entity.offsets)&&entity.offsets>=0&&entity.offsets<=0xffffff?entity.offsets:undefined;
  const face=Number.isInteger(entity.face)&&entity.face>=0&&entity.face<6?entity.face:undefined;
  const text=entity.front_text||entity.back_text?{front:signSide(entity.front_text),back:signSide(entity.back_text)}:{};
  if(primary||secondary||firstHeight!==undefined||offsets!==undefined||face!==undefined||text.front){
   return {kind:'framed_camo',primary,secondary,...(firstHeight!==undefined?{firstHeight}:{}),
    ...(offsets!==undefined?{offsets}:{}),...(face!==undefined?{face}:{}),...text};
  }
  return undefined;
}};
