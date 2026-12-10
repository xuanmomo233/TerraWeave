import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

test('Codex completion and failure stay unread until the matching displayed result is acknowledged',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'tw-codex-unread-'));
 const project=fileURLToPath(new URL('../',import.meta.url));
 const context={root,primary:root,project};
 const threads=new Map();
 let serial=0,onEvent;
 const transportKey='tw-codex-unread-transport';
 globalThis[transportKey]={
  connect(callback){
   onEvent=callback;
   return {async request(method,params){
    if(method==='account/read')return {account:{type:'chatgpt',email:'fixture@example.invalid'}};
    if(method==='model/list')return {data:[]};
    if(method==='thread/list')return {data:[...threads.values()].filter(thread=>
     !params.archived&&params.cwd.includes(thread.cwd)&&(!params.includedThreadIds||params.includedThreadIds.includes(thread.id)))};
    if(method==='thread/turns/list')return {data:threads.get(params.threadId).turns};
    if(method==='thread/resume')return {thread:threads.get(params.threadId)};
    if(method==='thread/start'){
     const thread={id:'thread-'+(++serial),cwd:params.cwd,turns:[]};
     threads.set(thread.id,thread);return {thread};
    }
    if(method==='turn/start'){
     const thread=threads.get(params.threadId),n=thread.turns.length+1;
     const turn={id:'turn-'+n,status:'inProgress',items:[
      {id:'message-'+n,type:'userMessage',content:params.input},
     ]};
     thread.name??=params.input[0].text;thread.turns.unshift(turn);
     onEvent('turn/started',{threadId:thread.id,turn});
     return {turn};
    }
    throw Error('Unexpected Codex method: '+method);
   },async close(){}};
  },
 };
 let extension;
 t.after(async()=>{
  await extension?.deactivate();
  delete globalThis[transportKey];
  await fs.rm(root,{recursive:true,force:true});
 });
 const result=await build({entryPoints:[path.join(project,'plugins-src/codex-workbench-extension.mjs')],write:false,
  bundle:true,platform:'node',format:'esm',loader:{'.html':'text'},plugins:[{name:'fixture-app-server',setup(builder){
   builder.onResolve({filter:/codex-workbench-rpc\.mjs$/},()=>({path:'app-server',namespace:'fixture'}));
   builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:
    'export const connectCodex=async (_,callback)=>globalThis['+JSON.stringify(transportKey)+'].connect(callback);'+
    'export async function verifyWorkbenchTools(){}'}));
  }}]});
 extension=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
 let receive;
 const activate=()=>extension.activate({registerPanel(_panel,handler){receive=handler;}});
 activate();
 const send=(action,args={})=>receive({action,...args},context);
 async function start(text){
  await send('send',{text});
  for(let remaining=20;remaining;remaining--){
   const state=await send('state');
   assert.equal(state.error,null);
   if(state.canSteer)return state.thread;
   await new Promise(resolve=>setImmediate(resolve));
  }
  assert.fail('Fixture turn did not start');
 }
 function finish(threadId,status){
  const [turn]=threads.get(threadId).turns;
  turn.status=status;
  if(status==='failed')turn.error={message:'模拟任务失败'};
  onEvent('turn/completed',{threadId,turn});
 }
 function row(state,id){return state.threads.find(item=>item.id===id);}

 await send('state');
 const completed=await start('地形检查');
 await send('select',{thread:null});
 const failed=await start('道路检查');
 await send('select',{thread:null});
 finish(completed,'completed');finish(failed,'failed');
 const list=await send('state');
 assert.deepEqual([row(list,completed).unread,row(list,failed).unread],[true,true]);
 assert.deepEqual([row(list,completed).status,row(list,failed).status],['completed','failed']);
 await extension.deactivate();
 activate();
 await send('state');
 const persisted=await send('threads');
 assert.ok(row(persisted,completed).unread&&row(persisted,failed).unread);
 const opened=await send('select',{thread:completed});
 const firstToken=opened.unreadToken;
 const unrelated=await send('mark_read',{viewKey:opened.viewKey,token:'stale-token'});
 assert.ok(row(unrelated,completed).unread);
 const read=await send('mark_read',{viewKey:opened.viewKey,token:firstToken});
 assert.equal(row(read,completed).unread,false);
 assert.equal(row(read,failed).unread,true);
 await start('复核地形');
 finish(completed,'completed');
 const afterRetry=await send('mark_read',{viewKey:opened.viewKey,token:firstToken});
 assert.notEqual(afterRetry.unreadToken,firstToken);
 assert.equal(row(afterRetry,completed).unread,true);
});
