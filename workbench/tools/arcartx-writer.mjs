import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const maxArchive=96*1024*1024;
const sha256=value=>createHash('sha256').update(value).digest('hex');
function validId(value){
 if(typeof value!=='string'||!uuid.test(value))throw Error('请提供有效的世界或操作 UUID');
 return value;
}
async function optional(file){
 try{return JSON.parse(await fs.readFile(file,'utf8'));}
 catch(error){if(error.code!=='ENOENT')throw error;return null;}
}
async function publish(file,bytes,duplicate){
 await fs.mkdir(path.dirname(file),{recursive:true});
 const stage=file+'.pending-'+randomUUID();
 try{
  await fs.writeFile(stage,bytes,{flag:'wx'});
  try{await fs.link(stage,file);}
  catch(error){
   if(error.code!=='EEXIST')throw error;
   await duplicate(await fs.readFile(file));
  }
 }finally{await fs.rm(stage,{force:true});}
}

export function arcartxWriter(directory,{timeout=90_000}={}){
 const root=path.resolve(directory);
 const receipt=id=>path.join(root,'receipts',validId(id)+'.json');
 const requestFile=id=>path.join(root,'requests',validId(id)+'.json');
 async function health(){
  const heartbeat=await optional(path.join(root,'heartbeat.json'));
  if(heartbeat?.schema!==1||heartbeat.bridge!=='terraweave_arcartx'||!Number.isFinite(heartbeat.at_ms)||Date.now()-heartbeat.at_ms>10_000||
     !Array.isArray(heartbeat.worlds))throw Error('ArcartX 附属插件未在线，请核对 TERRAWEAVE_ARCARTX_BRIDGE 和插件版本');
  return heartbeat;
 }
 async function checkWorld(worldUuid){
  if(!(await health()).worlds.some(world=>world.world_uuid===worldUuid))
   throw Error('指定世界未加载。先用 list_arcartx_worlds 查询世界 UUID');
 }
 function checkedReceipt(record,id,requestHash){
  if(record.operation_id!==id||record.request_hash!==requestHash)throw Error('此操作 ID 已用于其他 ArcartX 请求');
  return record;
 }
 async function submit(id,request,prepare){
  const data=Buffer.from(JSON.stringify(request)),requestHash=sha256(data);
  const previous=await optional(receipt(id));
  if(previous)return checkedReceipt(previous,id,requestHash);
  await checkWorld(request.world_uuid);
  if(prepare)await prepare();
  try{
   await publish(requestFile(id),data,existing=>{
    if(sha256(existing)!==requestHash)throw Error('此操作 ID 已用于其他 ArcartX 请求');
   });
  }catch(error){
   if(error.code!=='ENOENT')throw error;
   const committed=await optional(receipt(id));
   if(committed)return checkedReceipt(committed,id,requestHash);
   throw error;
  }
  const deadline=Date.now()+timeout;
  while(Date.now()<deadline){
   const result=await optional(receipt(id));
   if(result)return checkedReceipt(result,id,requestHash);
   await sleep(100);
  }
  throw Error('等待 ArcartX 服务器回执超时。操作 ID '+id+'，可用 arcartx_write_status 查询或带同一 ID 重试');
 }
 return {
  async worlds(){
   const {worlds,minecraft,pending_operation_id}=await health();
   return {worlds,minecraft,pending_operation_id};
  },
  async deploy(exportPath,worldUuid,operationId=randomUUID()){
   validId(worldUuid);validId(operationId);
   const file=path.resolve(exportPath),stat=await fs.stat(file);
   if(!file.toLowerCase().endsWith('.twax.zip')||!stat.isFile()||stat.size<1||stat.size>maxArchive)
    throw Error('请选择不超过 96 MiB 的 ArcartX 摆件导出包 .twax.zip');
   const archive=await fs.readFile(file);
   if(archive.length<1||archive.length>maxArchive)throw Error('ArcartX 摆件导出包大小无效');
   const hash=sha256(archive);
   return submit(operationId,{schema:1,action:'import',world_uuid:worldUuid,package_sha256:hash},()=>
    publish(path.join(root,'imports',hash+'.twax.zip'),archive,existing=>{
     if(sha256(existing)!==hash)throw Error('目标服已有同名但内容不同的摆件包');
    }));
  },
  undo(worldUuid,originalId,operationId=randomUUID()){
   return submit(validId(operationId),{schema:1,action:'undo',world_uuid:validId(worldUuid),original_operation_id:validId(originalId)});
  },
  async status(operationId){
   const previous=await optional(receipt(operationId));
   if(previous)return previous;
   const request=await optional(requestFile(operationId));
   if(!request)return {operation_id:operationId,status:'unknown',complete:false};
   const heartbeat=await optional(path.join(root,'heartbeat.json'));
   return {operation_id:operationId,world_uuid:request.world_uuid,action:request.action,
    status:heartbeat?.pending_operation_id===operationId?'pending':'queued',complete:false};
  },
 };
}
