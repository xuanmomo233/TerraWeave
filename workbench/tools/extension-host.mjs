import {Worker} from 'node:worker_threads';
import {createHash} from 'node:crypto';
import path from 'node:path';

function start(plugin){
 const worker=new Worker(new URL('./extension-worker.mjs',import.meta.url),{
  workerData:{source:plugin.source},execArgv:[],
 });
 let serial=0,closed=false,resolveReady,rejectReady;
 const waiting=new Map();
 const ready=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject;});
 const activation=setTimeout(()=>{
  fail(Error('插件启动超时'));
  void worker.terminate();
 },8000);
 function fail(error){
  closed=true;
  clearTimeout(activation);
  rejectReady(error);
  for(const {reject,timer} of waiting.values()){clearTimeout(timer);reject(error);}
  waiting.clear();
 }
 worker.on('error',fail);
 worker.on('exit',()=>fail(Error('插件进程已退出')));
 worker.on('message',message=>{
  if(message.ready!==undefined){
   clearTimeout(activation);
   if(message.ready){resolveReady(message);worker.unref();}
   else fail(Error(message.error));
   return;
  }
  const pending=waiting.get(message.id);
  if(!pending)return;
  waiting.delete(message.id);
  clearTimeout(pending.timer);
  if(message.error)pending.reject(Error(message.error));
  else pending.resolve(message.result);
  if(!waiting.size)worker.unref();
 });
 async function request(kind,name,args,context,timeout=30_000){
  await ready;
  if(closed)throw Error('插件已停用');
  const id=++serial;
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{
    fail(Error('插件执行超时：'+plugin.id));
    void worker.terminate();
   },timeout);
   waiting.set(id,{resolve,reject,timer});
   worker.ref();
   try{worker.postMessage({id,kind,name,args,context});}
   catch(error){
    waiting.delete(id);clearTimeout(timer);if(!waiting.size)worker.unref();reject(error);
   }
  });
 }
 return {ready,request,async stop(){
  try{await request('deactivate',null,null,null,1000);}
  catch{}
  finally{await worker.terminate();}
 }};
}

export function createExtensionHost(){
 const sessions=new Map();
 let changes=Promise.resolve();
 async function reconcile(packages){
   const desired=new Map(packages.map(pkg=>[pkg.id,{pkg,revision:createHash('sha256')
    .update(JSON.stringify([pkg.version,pkg.api_version,pkg.source])).digest('hex')}]));
   for(const [id,session] of sessions){
    if(desired.get(id)?.revision===session.revision)continue;
    sessions.delete(id);
    await session.worker.stop();
   }
   const entries=[];
   for(const [id,{pkg,revision}] of desired){
    if(!sessions.has(id))sessions.set(id,{revision,worker:start(pkg)});
    const {worker}=sessions.get(id);
    entries.push(worker.ready.then(({definitions,hostReads,agentWorkflows,formats,panels})=>({id,title:pkg.title,definitions,hostReads:new Map(hostReads),agentWorkflows,formats,panels,revision,worker}),
     error=>({id,error:error.message,definitions:[],formats:[]})));
   }
   return Promise.all(entries);
 }
 return {reconcile(packages){
  const next=changes.then(()=>reconcile(packages));
  changes=next.catch(()=>{});
  return next;
 }};
}

export function importerFor(entries,filename){
 const suffix=path.extname(filename).toLowerCase();
 const importer=entries.find(entry=>entry.formats.includes(suffix));
 if(!importer)throw Error('未启用支持 '+suffix+' 的导入插件');
 return (args,render=[])=>importer.worker.request('import',suffix,args,render.map(({namespaces,revision,server})=>({namespaces,revision,server})));
}
