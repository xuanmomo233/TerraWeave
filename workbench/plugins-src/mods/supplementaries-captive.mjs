const idPattern=/^[a-z0-9_.-]+:[a-z0-9_/-]+$/;
const resource=value=>typeof value==='string'&&value.length<=128&&idPattern.test(value);
const savedKinds=['Variant','variant','Type','RabbitType','Age','Size','Color','CatType','CollarColor','Sitting','Sleeping','HasNectar','HasStung','AngerTime','Sheared','IsBaby'];
const fishBuckets=new Set(['cod','salmon','pufferfish','tropical_fish','axolotl','tadpole']);

export function capturedMob(entity){
 const bucket=entity?.BucketHolder,holder=entity?.MobHolder,stack=bucket?.Bucket;
 const bucketTag=stack?.components?.['minecraft:bucket_entity_data']??stack?.tag;
 const data=holder?.EntityData??bucketTag?.EntityTag??bucketTag??{};
 let type=data.id;
 if(bucket&&resource(stack?.id)&&(!resource(type)||!holder)){
  const [,species]=/^minecraft:(.+)_bucket$/.exec(stack.id)??[];
  if(fishBuckets.has(species))type='minecraft:'+species;
  else if(!resource(type)){
   const [,namespace,name]=/^entity\.([a-z0-9_.-]+)\.([a-z0-9_/-]+)$/.exec(bucket.Name??'')??[];
   if(namespace&&name)type=namespace+':'+name;
  }
 }
 if(!resource(type))return undefined;
 const variants={};
 for(const key of savedKinds){
  const value=data[key];
  if(Number.isFinite(value)||typeof value==='string'&&value.length<=128)variants[key]=value;
 }
 if(Number.isInteger(data.BucketVariantTag))variants.Variant=data.BucketVariantTag;
 const rotation=Array.isArray(data.Rotation)&&data.Rotation.length===2&&data.Rotation.every(Number.isFinite)?data.Rotation.map(n=>n%360):[0,0];
 const offset=Array.isArray(data.Pos)&&data.Pos.length===3&&data.Pos.every(Number.isFinite)?
  data.Pos.map(n=>((n%1)+1)%1):undefined;
 const scale=Number.isFinite(holder?.Scale)&&holder.Scale>0?Math.min(holder.Scale,8):undefined;
 const fluid=holder?.Fluid??bucket?.Fluid??(bucket&&fishBuckets.has(type.split(':').at(-1))&&type.startsWith('minecraft:')?'minecraft:water':undefined);
 return {type,variants,rotation,...(scale?{scale}:{}),...(offset?{offset}:{}),...(resource(fluid)?{fluid}:{}),
  ...(Number.isInteger(bucket?.FishTexture??holder?.FishTexture)?{fish_texture:bucket?.FishTexture??holder.FishTexture}:{}),
  bucket:!!bucket};
}
// Saved Supplementaries container entities.
