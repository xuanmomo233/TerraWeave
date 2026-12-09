let adapters=new Map(),revision='';

export function replaceModAdapters(packages,key=''){
 const next=new Map();
 for(const {namespaces,hooks={}} of packages)for(const namespace of namespaces){
  if(next.has(namespace))throw Error('重复的模组适配：'+namespace);
  next.set(namespace,hooks);
 }
 adapters=next;
 revision=key;
}

export const modAdapterRevision=()=>revision;
export function modAdapter(state){
 const colon=typeof state==='string'?state.indexOf(':'):-1;
 return colon>0?adapters.get(state.slice(0,colon)):undefined;
}
