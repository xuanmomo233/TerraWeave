import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';

const clientInfo={name:'terraweave_workbench',title:'TerraWeave',version:'1.0.0'};
const restrictions=[
 'features.apps=false','features.computer_use=false','features.browser_use=false',
 'features.shell_tool=false','features.shell_snapshot=false','features.skill_mcp_dependency_install=false',
 'sandbox_mode="read-only"','approval_policy="never"','web_search="disabled"','project_doc_max_bytes=0',
];

function binaries(){
 if(process.env.TERRAWEAVE_CODEX_CLI)return [process.env.TERRAWEAVE_CODEX_CLI];
 if(process.platform!=='win32')return ['codex'];
 const result=['codex.exe'];
 const base=process.env.LOCALAPPDATA&&path.join(process.env.LOCALAPPDATA,'OpenAI','Codex','bin');
 if(!base)return result;
 try{
  const found=fs.readdirSync(base,{withFileTypes:true}).filter(entry=>entry.isDirectory()).flatMap(entry=>{
   const file=path.join(base,entry.name,'codex.exe'),stat=fs.statSync(file,{throwIfNoEntry:false});
   return stat?.isFile()?[{file,time:stat.mtimeMs}]:[];
  }).sort((a,b)=>b.time-a.time);
  return [...result,...found.map(item=>item.file)];
 }catch(error){if(error.code!=='ENOENT')throw error;return result;}
}

function start(binary,cwd,config,onEvent){
 const child=spawn(binary,['app-server','--listen','stdio://',...config.flatMap(value=>['-c',value])],{
  cwd,windowsHide:true,stdio:['pipe','pipe','pipe'],
 });
 child.stderr.resume();
 const pending=new Map(),lines=createInterface({input:child.stdout});
 let serial=0,closed=false,closing;
 function fail(error){
  if(closed)return;
  closed=true;
  for(const entry of pending.values()){clearTimeout(entry.timer);entry.reject(error);}
  pending.clear();
  onEvent('disconnected',{message:error.message});
 }
 child.once('error',fail);
 child.once('exit',()=>fail(Error('本机 Codex 连接已结束')));
 child.stdin.on('error',fail);
 const send=message=>child.stdin.write(JSON.stringify(message)+'\n');
 lines.on('line',line=>{
  let message;try{message=JSON.parse(line);}catch{return;}
  if(message.method){
   if(message.id!==undefined){
    if(!closed)send({id:message.id,error:{code:-32601,message:'织境工坊仅提供本工程的地图工具'}});
   }else onEvent(message.method,message.params??{});
   return;
  }
  const entry=pending.get(message.id);
  if(!entry)return;
  clearTimeout(entry.timer);pending.delete(message.id);
  if(message.error)entry.reject(Error(message.error.message??'Codex 请求失败'));
  else entry.resolve(message.result);
 });
 function request(method,params={}){
  if(closed)throw Error('本机 Codex 连接已关闭');
  const id=++serial;
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{pending.delete(id);reject(Error('等待 Codex 响应超时 · '+method));},14000);
   pending.set(id,{resolve,reject,timer});
   send({method,id,params});
  });
 }
 const ready=request('initialize',{clientInfo}).then(()=>send({method:'initialized'}));
 return {ready,request,close(){
  if(closing)return closing;
  fail(Error('本机 Codex 连接已关闭'));
  lines.close();
  closing=new Promise(resolve=>{
   if(child.exitCode!==null||!child.pid){resolve();return;}
   const timer=setTimeout(()=>{if(child.exitCode===null&&!child.killed)child.kill();},700);
   child.once('close',()=>{clearTimeout(timer);resolve();});
   child.stdin.end();
  });
  return closing;
 }};
}

export async function connectCodex(context,onEvent=()=>{}){
 let bootstrap,binary;
 for(const candidate of binaries()){
  bootstrap=start(candidate,context.root,restrictions,()=>{});
  try{await bootstrap.ready;binary=candidate;break;}
  catch(error){await bootstrap.close();if(error.code!=='ENOENT')throw error;}
 }
 if(!binary)throw Error('找不到本机 Codex。请安装 Codex CLI 或指定 TERRAWEAVE_CODEX_CLI');
 let config;
 try{({config}=await bootstrap.request('config/read',{includeLayers:false,cwd:context.root}));}
 finally{await bootstrap.close();}
 const off=names=>names.map(name=>JSON.stringify(name)+' = { enabled = false }');
 const command=JSON.stringify(process.execPath);
 const args=JSON.stringify([path.join(context.project,'tools','creative-workbench.mjs'),'--stdio','--agent-tools','--codex-workbench-tools']);
 const env='TERRAWEAVE_STATE = '+JSON.stringify(context.root)+', TERRAWEAVE_PRIMARY_STATE = '+JSON.stringify(context.primary??context.root);
 const workbench='map_workbench = { command = '+command+', args = '+args+', cwd = '+JSON.stringify(context.project)+
  ', default_tools_approval_mode = "approve", env = { '+env+' } }';
 const servers=[workbench,...off(Object.keys(config?.mcp_servers??{}).filter(name=>name!=='map_workbench'))];
 const plugins=off(Object.keys(config?.plugins??{}));
 const rpc=start(binary,context.root,[...restrictions,'mcp_servers={ '+servers.join(', ')+' }','plugins={ '+plugins.join(', ')+' }'],onEvent);
 try{await rpc.ready;return rpc;}
 catch(error){await rpc.close();throw error;}
}

export async function verifyWorkbenchTools(rpc,threadId){
 let cursor=null,workbench=false;
 do{
  const {data,nextCursor}=await rpc.request('mcpServerStatus/list',{threadId,limit:50,cursor});
  for(const server of data??[]){
   const names=Object.keys(server.tools??{});
   if(server.name==='map_workbench')workbench||=names.includes('get_working_context');
   else if(names.length)throw Error('此会话加载了额外的 MCP 工具，无法限定到当前工坊工程');
  }
  cursor=nextCursor??null;
 }while(cursor);
 if(!workbench)throw Error('Codex 没有连上当前工程的工坊工具');
}
