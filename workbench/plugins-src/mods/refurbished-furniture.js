export function unwrapFramework(raw){
 if(raw.loader==='framework:open_model'&&Array.isArray(raw.components))return {...raw,elements:raw.components};
}
export async function fanBlade({readModel,props},variant,textures=model=>model){
 const fanBase=/^refurbished_furniture:block\/(.+_ceiling_fan)_base_(?:on|off)$/.exec(variant.model??'')?.[1];
 if(!fanBase)return;
 const blade=await readModel('refurbished_furniture:extra/'+fanBase+'_blade');
 const motion=props.powered==='true'?{axis:[0,1,0],pivot:[.5,.5,.5],spin:50*20*Math.PI/180}:undefined;
 return {model:textures(blade),motion,unculled:true};
}
export const hooks={
 unwrap:unwrapFramework,
 async variant(host,{input,variant}){
  const blade=await fanBlade(host,variant);
  if(blade)return {models:[{model:input},blade]};
 }
};
