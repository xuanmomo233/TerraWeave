import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

export const extensionApiVersion=1;
export const pluginPackageFolder='extension-packages';
export const pluginProfileSchema=3;
const packageLimit=1024*1024;
const digestOf=bytes=>createHash('sha256').update(bytes).digest('hex');

export function pluginReference(record){
 if(!record||typeof record.id!=='string'||!/^[a-z][a-z0-9_]{0,39}$/.test(record.id)||
  typeof record.version!=='string'||!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(record.version)||
  typeof record.sha256!=='string'||!/^[a-f0-9]{64}$/.test(record.sha256))
  throw Error('工程含无效的插件安装记录');
 return {id:record.id,version:record.version,sha256:record.sha256};
}

export function pluginReferences(profile){
 if(profile?.schema!==pluginProfileSchema)return [];
 if(!Array.isArray(profile.plugins))throw Error('工程插件安装记录无效');
 return profile.plugins.map(pluginReference);
}

export function pluginPackageFilename(record){
 const {id,version}=pluginReference(record);
 return id+'-'+version+'.json';
}

function canonical(value){
 if(Array.isArray(value))return value.map(canonical);
 if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));
 return value;
}

export function packageContent(manifest){
 const bytes=Buffer.from(JSON.stringify(canonical(manifest)));
 if(bytes.length>packageLimit)throw Error('插件包超过 1 MiB');
 return {bytes,ref:pluginReference({...manifest,sha256:digestOf(bytes)})};
}

function decodePackage(bytes,ref){
 if(bytes.length>packageLimit||digestOf(bytes)!==ref.sha256)throw Error('插件包校验失败：'+ref.id);
 const manifest=JSON.parse(bytes.toString('utf8'));
 if(manifest?.id!==ref.id||manifest.version!==ref.version)throw Error('插件包与工程记录不符：'+ref.id);
 return manifest;
}

export function pluginPackageStore(directory){
 const verified=new Map();
 const file=ref=>path.join(directory,pluginPackageFilename(ref));
 function stored(record){
  const ref=pluginReference(record),target=file(ref);
  const stat=fs.lstatSync(target,{bigint:true});
  if(!stat.isFile()||stat.size>BigInt(packageLimit))throw Error('插件包文件无效：'+ref.id);
  const fingerprint=[stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':');
  let entry=verified.get(ref.sha256);
  if(!entry||entry.fingerprint!==fingerprint){
   const bytes=fs.readFileSync(target);
   entry={fingerprint,bytes,manifest:decodePackage(bytes,ref)};
   verified.set(ref.sha256,entry);
   if(verified.size>64)verified.delete(verified.keys().next().value);
  }
  if(entry.manifest.id!==ref.id||entry.manifest.version!==ref.version)throw Error('插件包与工程记录不符：'+ref.id);
  return entry;
 }
 function importBytes(record,bytes){
  const ref=pluginReference(record);
  decodePackage(bytes,ref);
  const target=file(ref);
  function verifyExisting(){
   try{stored(ref);}
   catch(error){throw new Error('共享仓库中的同版本插件不匹配：'+ref.id+' '+ref.version,{cause:error});}
   return ref;
  }
  if(fs.existsSync(target))return verifyExisting();
  fs.mkdirSync(directory,{recursive:true});
  const pending=target+'.pending-'+randomUUID();
  try{
   fs.writeFileSync(pending,bytes,{flag:'wx'});
   try{fs.copyFileSync(pending,target,fs.constants.COPYFILE_EXCL);}
   catch(error){if(error.code!=='EEXIST')throw error;}
   return verifyExisting();
  }finally{fs.rmSync(pending,{force:true});}
 }
 return {read:ref=>stored(ref).manifest,bytes:ref=>stored(ref).bytes,importBytes,install(manifest){
  const {ref,bytes}=packageContent(manifest);
  return importBytes(ref,bytes);
 }};
}
