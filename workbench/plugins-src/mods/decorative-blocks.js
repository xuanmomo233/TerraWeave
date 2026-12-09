import {hooks as server} from './decorative-blocks-server.mjs';

export const hooks={
 ...server,
 build({id,props,options,fluidGeometry,makeMaterial:mkmat}){
 if(id==='decorative_blocks:thatch'){
  const mask=options.fluidMask??options.occlusionMask??0;
  if(mask===63)return [];
  const level=Number(props.level??0),height=(level>=8?8:8-level)/9;
  return [{geometry:fluidGeometry(options.fluidCorners??[height,height,height,height],mask),
   material:mkmat('decorative_blocks:block/thatch_'+(level?'flowing':'still'),id,false)}];
 }
 },
 modelFallback(_host,variant){
  if(variant.model==='decorative_blocks:block/oak_seat_post_full')return 'decorative_blocks:block/oak_seat_post';
 }
};
