function geometryBytes(parts){
 const buffers=new Set();
 for(const {geometry} of parts){
  for(const attribute of [...Object.values(geometry.attributes),geometry.index]){
   const buffer=(attribute?.array??attribute?.data?.array)?.buffer;
   if(buffer)buffers.add(buffer);
  }
 }
 let bytes=0;
 for(const buffer of buffers)bytes+=buffer.byteLength;
 return bytes;
}

export function modelPartsCache(build,{maxEntries=2048,maxBytes=48*1024*1024}={}){
 const values=new Map(),pending=new Map();
 let bytes=0;
 function get(state,options={}){
  const key=state+'|'+JSON.stringify(options);
  const hit=values.get(key);
  if(hit){
   values.delete(key);
   values.set(key,hit);
   return Promise.resolve(hit.parts);
  }
  if(pending.has(key))return pending.get(key);
  const result=Promise.resolve().then(()=>build(state,options)).then(parts=>{
   const size=geometryBytes(parts);
   if(size>maxBytes||pending.get(key)!==result)return parts;
   values.set(key,{parts,size});
   bytes+=size;
   while(values.size>maxEntries||bytes>maxBytes){
    const oldest=values.keys().next().value;
    bytes-=values.get(oldest).size;
    values.delete(oldest);
   }
   return parts;
  }).finally(()=>{
   if(pending.get(key)===result)pending.delete(key);
  });
  pending.set(key,result);
  return result;
 }
 return {get,clear(){values.clear();pending.clear();bytes=0;}};
}
