import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import {projectName} from './chat-sessions.mjs';
import {imageUploads} from './chat-uploads.mjs';
import {projectAgentRules} from './agent-project-rules.mjs';
import {connectCodex,verifyWorkbenchTools} from './codex-workbench-rpc.mjs';
import {codexEditPoint,codexHistoryScopes,findCodexHistoryThread,listCodexHistory,listIncludedCodexHistory} from './codex-workbench-history.mjs';
import html from './codex-workbench-panel.html';

const sessions=new Map(),stores=new Map();
const uploads=imageUploads();
const contextPrefix='[织境工坊本轮上下文]\n';
const sessionId=/^[a-zA-Z0-9_-]{1,100}$/;
const pageSize=20;

function threadStore(primary){
 if(stores.has(primary))return stores.get(primary);
 const dir=path.join(primary,'plugins','codex-workbench');
 fs.mkdirSync(dir,{recursive:true});
 const db=new DatabaseSync(path.join(dir,'threads.sqlite'));
 db.exec(`PRAGMA busy_timeout=10000;
  CREATE TABLE IF NOT EXISTS threads (project TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(project,id));
  CREATE TABLE IF NOT EXISTS composition (project TEXT PRIMARY KEY, model TEXT, effort TEXT);
  CREATE TABLE IF NOT EXISTS last_session (project TEXT PRIMARY KEY, id TEXT NOT NULL, scope TEXT NOT NULL, archived INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS thread_pins (project TEXT NOT NULL, id TEXT NOT NULL, scope TEXT NOT NULL, pinned INTEGER NOT NULL, PRIMARY KEY(project,id));
  CREATE TABLE IF NOT EXISTS unread_threads (project TEXT NOT NULL, id TEXT NOT NULL, scope TEXT NOT NULL, token TEXT NOT NULL,
   status TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(project,id));`);
 const store={
  list:root=>db.prepare('SELECT id,title,updated FROM threads WHERE project=? ORDER BY updated DESC LIMIT 100').all(root),
  save:(root,id,title)=>db.prepare('INSERT INTO threads VALUES (?,?,?,?) ON CONFLICT(project,id) DO UPDATE SET updated=excluded.updated').run(root,id,title,Date.now()),
  last:root=>db.prepare('SELECT id,scope,archived FROM last_session WHERE project=?').get(root),
  visit:(root,id,scope,archived)=>db.prepare('INSERT INTO last_session VALUES (?,?,?,?) ON CONFLICT(project) DO UPDATE SET id=excluded.id,scope=excluded.scope,archived=excluded.archived')
   .run(root,id,scope,Number(archived)),
  forgetVisit:(root,id)=>db.prepare('DELETE FROM last_session WHERE project=? AND id=?').run(root,id),
  pins:root=>db.prepare('SELECT id,scope FROM thread_pins WHERE project=? ORDER BY pinned DESC,rowid DESC').all(root),
  pin:(root,id,scope)=>db.prepare('INSERT INTO thread_pins VALUES (?,?,?,?) ON CONFLICT(project,id) DO NOTHING').run(root,id,scope,Date.now()),
  unpin:(root,id)=>db.prepare('DELETE FROM thread_pins WHERE project=? AND id=?').run(root,id),
  unread:root=>db.prepare('SELECT id,scope,token,status,updated FROM unread_threads WHERE project=?').all(root),
  recordUnread:(root,{id,scope,token,status,updated})=>db.prepare('INSERT INTO unread_threads VALUES (?,?,?,?,?,?) ON CONFLICT(project,id) DO UPDATE SET scope=excluded.scope,token=excluded.token,status=excluded.status,updated=excluded.updated')
   .run(root,id,scope,token,status,updated),
  markRead:(root,id,token)=>db.prepare('DELETE FROM unread_threads WHERE project=? AND id=? AND token=?').run(root,id,token),
  forget(id){
   db.exec('BEGIN IMMEDIATE');
   try{
    for(const table of ['threads','thread_pins','last_session','unread_threads'])db.prepare('DELETE FROM '+table+' WHERE id=?').run(id);
    db.exec('COMMIT');
   }catch(error){db.exec('ROLLBACK');throw error;}
  },
  settings:root=>db.prepare('SELECT model,effort FROM composition WHERE project=?').get(root)??{},
  setSettings:(root,model,effort)=>db.prepare('INSERT INTO composition VALUES (?,?,?) ON CONFLICT(project) DO UPDATE SET model=excluded.model,effort=excluded.effort').run(root,model,effort),
  close:()=>db.close(),
 };
 stores.set(primary,store);return store;
}

const safeDetails=new Set(['title','name','label','type','plan_id','draft_id','draft_revision','revision','selected_id',
 'changed','changed_positions','placement_count','placements','already','operation_id','conflict_count','world_uuid','formats','path','message']);
function traceData(value){
 if(typeof value==='string')return value.slice(0,320);
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const entries=Object.entries(value).filter(([key,val])=>safeDetails.has(key)&&
  ['string','number','boolean'].includes(typeof val)).map(([key,val])=>[key,typeof val==='string'?val.slice(0,320):val]);
 if(Array.isArray(value.formats))entries.push(['formats',value.formats.filter(item=>typeof item==='string').slice(0,12).join(' / ')]);
 return entries.length?Object.fromEntries(entries):null;
}
function toolResult(result){
 if(!result)return null;
 if(Array.isArray(result))return toolResult({content:result});
 if(result.structuredContent)return traceData(result.structuredContent);
 const parts=result.content?.filter(part=>part.type==='text'&&typeof part.text==='string')??[];
 const part=parts[0]?.text;
 if(!part)return null;
 try{return traceData(JSON.parse(part));}catch{return traceData(part);}
}

function preview(value,limit){
 const text=typeof value==='string'?value:'';
 return text.length>limit?text.slice(0,limit)+'\n…（其余内容已省略）':text;
}
const detailValue=value=>typeof value==='string'?preview(value,2400):traceData(value);
const imageInput=item=>item.type==='image'||item.type==='localImage';

function message(item,turnId,editable=false){
 if(item.type==='userMessage')return {id:item.id,type:'user',
  text:(item.content??[]).filter(input=>input.type==='text'&&!input.text.startsWith(contextPrefix)).map(input=>input.text).join('\n'),
  images:(item.content??[]).filter(imageInput).length,turnId,editable};
 if(item.type==='agentMessage')return {id:item.id,type:item.phase==='commentary'?'progress':'assistant',label:'进度说明',text:item.text??''};
 if(item.type==='plan')return {id:item.id,type:'progress',label:'方案',text:item.text??''};
 if(item.type==='mcpToolCall'||item.type==='dynamicToolCall'||item.type==='collabToolCall')return {id:item.id,type:'tool',tool:item.tool,server:item.server,status:item.status,
  arguments:traceData(item.arguments),result:toolResult(item.result),duration:item.durationMs,
  error:typeof item.error==='string'?item.error.slice(0,320):item.error?.message?.slice(0,320)};
 if(item.type==='commandExecution')return {id:item.id,type:'command',status:item.status,command:preview(item.command,1600),
  output:preview(item.aggregatedOutput,4800),exitCode:item.exitCode,duration:item.durationMs};
 if(item.type==='fileChange')return {id:item.id,type:'files',status:item.status,
  changes:(item.changes??[]).slice(0,30).map(change=>({
   path:preview(change.path,1200),kind:change.kind?.type,diff:preview(change.diff,6000),
  })),count:item.changes?.length??0};
 if(item.type==='webSearch')return {id:item.id,type:'tool',tool:'web_search',status:'completed',arguments:detailValue(item.query)};
 if(item.type==='reasoning'&&item.summary?.length)return {id:item.id,type:'progress',label:'分析摘要',text:preview(item.summary.join('\n\n'),3200)};
}

function turnMessages(turn){
 const first=turn.items?.find(item=>item.type==='userMessage');
 return (turn.items??[]).map(item=>message(item,turn.id,first===item&&turn.status!=='inProgress')).filter(Boolean);
}

function titleFrom(text){return Array.from(text.trim().split(/\r?\n/,1)[0]).slice(0,40).join('')||'图片参考';}
function imageType(bytes){
 if(bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))return 'png';
 if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'jpg';
 if(bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')return 'webp';
 if(['GIF87a','GIF89a'].includes(bytes.toString('ascii',0,6)))return 'gif';
 throw Error('图片格式无效，请使用 PNG、JPEG、WebP 或 GIF');
}
function savePictures(root,pictures){
 if(!pictures.length)return [];
 const folder=path.join(root,'codex-workbench','attachments');
 fs.mkdirSync(folder,{recursive:true});
 return pictures.map(({bytes})=>{
  const file=path.join(folder,createHash('sha256').update(bytes).digest('hex')+'.'+imageType(bytes));
  try{fs.writeFileSync(file,bytes,{flag:'wx'});}catch(error){if(error.code!=='EEXIST')throw error;}
  return {type:'localImage',path:file};
 });
}

function threadView(scope='project',id=null,origin=null,archived=false){
 return {key:id??'pending-'+randomUUID(),id,scope,origin,archived,rows:new Map(),cursor:null,task:null};
}

class ProjectSession {
 constructor(context){
  this.context=context;
  this.store=threadStore(context.primary??context.root);
  this.current=threadView();
  this.views=new Map();
  this.pending=new Map();
  this.activeTasks=new Set();
  this.managing=new Set();
  this.navigation=0;
  this.settings=this.store.settings(context.root);
  this.models=[];
  this.scopes=codexHistoryScopes(context);
  this.historyScope='project';
  this.historyArchived=false;
  this.threadList=[];
  this.includedRows=[];
  this.listSequence=0;
  this.pins=this.store.pins(context.root);
  this.unreads=new Map(this.store.unread(context.root).map(entry=>[entry.id,entry]));
  this.resumed=new Set();
  this.retiredRpcs=new Map();
  this.revision=0;
 }
 changed(){this.revision++;}
 onEvent(rpc,method,params){
  if(method==='disconnected'){
   if(this.closing)return;
   if(rpc===this.rpc){this.ready=false;this.error=params.message;}
   for(const task of this.activeTasks)if(task.rpc===rpc)this.finish(task,'failed',params.message);
   this.changed();return;
  }
  if(method==='account/updated'){
   if(rpc!==this.rpc)return;
   rpc?.request('account/read',{refreshToken:false}).then(info=>{
    if(rpc!==this.rpc||this.closing)return;
    this.setAccount(info);
    return this.refreshThreadList();
   }).catch(()=>{});
   return;
  }
  const view=this.views.get(params.threadId),task=view?.task;
  if(!task||task.rpc!==rpc)return;
  const turnId=params.turnId??params.turn?.id;
  if(task.turn&&turnId&&turnId!==task.turn)return;
  const {rows}=view;
  if(method==='turn/started'){
   task.turn=params.turn.id;
  }else if(method==='item/reasoning/summaryTextDelta'){
   const row=rows.get(params.itemId)??{id:params.itemId,type:'progress',label:'分析摘要',text:''};
   rows.set(row.id,{...row,text:preview(row.text+params.delta,3200)});
  }else if(method==='item/agentMessage/delta'||method==='item/plan/delta'){
   const row=rows.get(params.itemId)??{id:params.itemId,type:'assistant',text:''};
   rows.set(row.id,{...row,text:row.text+params.delta});
  }else if(method==='item/commandExecution/outputDelta'||method==='item/mcpToolCall/progress'){
   const row=rows.get(params.itemId);
   if(!row)return;
   rows.set(row.id,method==='item/mcpToolCall/progress'?{...row,progress:preview(params.message,900)}:
    {...row,output:(row.output+params.delta).slice(-4800)});
  }else if(method==='turn/plan/updated'){
   const id='plan:'+params.turnId;
   rows.set(id,{id,type:'progress',label:'执行计划',text:preview(params.explanation,2200),
    steps:(params.plan??[]).slice(0,15).map(step=>({step:preview(step.step,350),status:step.status}))});
  }else if(method==='item/started'||method==='item/completed'){
   if(params.item.type==='userMessage')task.firstInput??=params.item.id;
   const row=message(params.item,params.turnId,task.firstInput===params.item.id);
   if(row)rows.set(row.id,{...rows.get(row.id),...row});
  }else if(method==='turn/completed'){
   for(const row of turnMessages(params.turn))rows.set(row.id,{...rows.get(row.id),...row});
   const status=params.turn.status;
   this.finish(task,status,status==='failed'?(params.turn.error?.message??'Codex 任务失败'):undefined);
  }else return;
  this.changed();
 }
 finish(task,status,error){
  const {view}=task;
  if(view.task!==task)return;
  this.activeTasks.delete(task);
  view.task=null;view.status=status;view.updated=Date.now();view.error=error;
  view.notice=status==='interrupted'?'任务已停止':null;
  if(status==='completed'||status==='failed'){
   if(view.id){
    const entry={id:view.id,scope:view.scope,token:randomUUID(),status,updated:view.updated};
    this.unreads.set(view.id,entry);
    try{this.store.recordUnread(this.context.root,entry);}
    catch(error){console.warn('保存 Codex 未读状态失败：'+error.message);}
   }else if(this.current!==view){
    view.unreadToken=randomUUID();
   }
  }
  if(!view.unreadToken)this.pending.delete(view.key);
  if(!view.id&&task.previous&&this.current===view){
   this.current=task.previous;this.current.error=error;this.current.notice=view.notice;
  }
  this.releaseRetiredRpc(task.rpc);
  this.changed();
 }
 setAccount(info){
  const account=info.account;
  const identity=JSON.stringify([account?.type,account?.email,account?.workspaceName]);
  if(this.accountIdentity!==undefined&&this.accountIdentity!==identity){
   for(const task of this.activeTasks){
    void this.stopTask(task).catch(()=>{});
    this.finish(task,'interrupted');
   }
   this.current=threadView();
   this.views.clear();this.pending.clear();this.resumed.clear();
   this.threadList=[];this.includedRows=[];this.listCursor=null;this.loadingThreads=false;this.historyError='';
   this.navigation++;this.listSequence++;
  }
  this.accountIdentity=identity;
  this.account=account?{type:account.type,plan:account.planType??null}:null;
  this.requiresAuth=info.requiresOpenaiAuth!==false;
  this.changed();
 }
 async connect(){
  if(this.connection)return this.connection;
  this.connection=(async()=>{
   this.mcpLoadedRevision=this.mcpToolRevision;
   this.rpc=await this.openRpc();
   this.setAccount(await this.rpc.request('account/read',{refreshToken:false}));
   this.ready=true;
   void this.loadModels();
   void this.refreshThreadList();
   await this.restoreLast().catch(error=>{this.current.error=error.message;});
   this.changed();
  })().catch(error=>{this.ready=false;this.error=error.message;this.changed();});
  return this.connection;
 }
 async openRpc(){
  let rpc;
  rpc=await connectCodex(this.context,(method,params)=>{if(rpc)this.onEvent(rpc,method,params);});
  return rpc;
 }
 releaseRetiredRpc(rpc){
  const retired=this.retiredRpcs.get(rpc);
  if(retired&&!retired.closing&&![...this.activeTasks].some(task=>task.rpc===rpc)){
   retired.closing=rpc.close().finally(()=>{
    retired.resolve();
    this.retiredRpcs.delete(rpc);
   });
  }
 }
 async refreshMcpTools(){
  while(this.mcpRefresh)await this.mcpRefresh;
  const revision=this.mcpToolRevision;
  if(revision===undefined||revision===this.mcpLoadedRevision)return;
  // Some Codex versions cache tools for the lifetime of a loaded session.
  this.mcpRefresh=this.openRpc().then(rpc=>{
   const previous=this.rpc;
   const retired={resumed:this.resumed};
   retired.closed=new Promise(resolve=>{retired.resolve=resolve;});
   this.rpc=rpc;this.resumed=new Set();this.mcpLoadedRevision=revision;
   this.retiredRpcs.set(previous,retired);
   this.releaseRetiredRpc(previous);
  });
  try{await this.mcpRefresh;}finally{this.mcpRefresh=null;}
 }
 async close(){
  this.closing=true;
  await this.connection?.catch(()=>{});
  await this.mcpRefresh?.catch(()=>{});
  await Promise.allSettled([this.rpc?.close(),...[...this.retiredRpcs].map(([rpc,retired])=>
   rpc.close().finally(retired.resolve))]);
  this.retiredRpcs.clear();
 }
 async reconnect(){
  if(this.activeTasks.size)throw Error('请先结束所有正在执行的会话');
  await this.close();
  this.connection=null;this.rpc=null;this.closing=false;this.error='';this.resumed.clear();
  this.current=threadView();this.views.clear();this.pending.clear();this.threadList=[];this.includedRows=[];this.listSequence++;
  return this.connect();
 }
 async loadModels(){
  const rpc=this.rpc;
  try{
   const {data}=await rpc.request('model/list',{limit:100,includeHidden:false});
   if(rpc!==this.rpc)return;
   this.models=(data??[]).filter(model=>typeof model.model==='string'&&!model.hidden).map(model=>({
    id:model.model,label:model.displayName??model.model,default:!!model.isDefault,
    image:model.inputModalities===undefined||model.inputModalities.includes('image'),
    efforts:(model.supportedReasoningEfforts??[]).map(item=>item.reasoningEffort).filter(Boolean),
    effort:model.defaultReasoningEffort,
   }));
   if(this.models.length&&this.settings.model&&!this.models.some(model=>model.id===this.settings.model))this.settings={};
  }catch{if(rpc===this.rpc)this.models=[];}
  if(rpc===this.rpc)this.changed();
 }
 configure(model,effort){
  if(this.current.task)throw Error('发送下一条任务时可切换模型');
  const selected=model==null?this.models.find(item=>item.default):this.models.find(item=>item.id===model);
  if(model!=null&&!selected||effort!=null&&!selected?.efforts.includes(effort))throw Error('请从可用的模型与推理档位中选择');
  this.settings={model:model??null,effort:effort??null};
  this.store.setSettings(this.context.root,this.settings.model,this.settings.effort);
  this.changed();
 }
 async history(earlier=false,view=this.current){
  const thread=view.id,cursor=earlier?view.cursor:null;
  if(!thread)return;
  if(earlier&&!cursor)return;
  const generation=(view.historyGeneration??0)+1;
  view.historyGeneration=generation;
  const taskVersion=view.taskVersion;
  const result=await this.rpc.request('thread/turns/list',{threadId:thread,limit:pageSize,
   sortDirection:'desc',itemsView:'full',cursor});
  if(this.views.get(thread)!==view||view.historyGeneration!==generation)return;
  const records=(result.data??[]).slice().reverse().flatMap(turnMessages);
  const rows=new Map(records.map(row=>[row.id,row]));
  view.rows=earlier||view.taskVersion!==taskVersion?new Map([...rows,...view.rows]):rows;
  view.cursor=result.nextCursor??null;
  this.changed();
 }
 async refreshThreadList({scope=this.historyScope,query=this.historyQuery??'',more=false,archived=this.historyArchived}={}){
  if(!this.ready)return;
  if(!['project','workspace'].includes(scope)||typeof query!=='string'||query.length>150||typeof archived!=='boolean')throw Error('会话筛选参数无效');
  const search=query.trim(),append=more&&scope===this.historyScope&&search===this.historyQuery&&archived===this.historyArchived;
  if(append&&!this.listCursor)return;
  const sequence=++this.listSequence,cursor=append?this.listCursor:null,rpc=this.rpc;
  this.historyScope=scope;this.historyQuery=search;this.historyArchived=archived;this.loadingThreads=true;this.historyError='';
  if(!append){this.threadList=[];this.includedRows=[];this.listCursor=null;}
  this.changed();
  const titles=new Map(this.store.list(this.context.root).map(item=>[item.id,item.title]));
  try{
   const included=[...new Set([...this.pins,...this.unreads.values()].filter(item=>item.scope===scope).map(item=>item.id))];
   const [list,additional]=await Promise.all([
    listCodexHistory(rpc,this.scopes[scope],{query:search,cursor,titles,archived}),
    append?this.includedRows:listIncludedCodexHistory(rpc,this.scopes[scope],included,{query:search,titles,archived}),
   ]);
   if(sequence!==this.listSequence||rpc!==this.rpc)return;
   this.threadList=[...new Map([...(append?this.threadList:[]),...list.threads].map(item=>[item.id,item])).values()];
   this.includedRows=additional;
   this.listCursor=list.cursor;
  }catch(error){if(sequence===this.listSequence)this.historyError=error.message;}
  finally{if(sequence===this.listSequence){this.loadingThreads=false;this.changed();}}
 }
 assertIdle(view){
  if(view.task||this.managing.has(view.id))throw Error('此会话正在执行其他操作');
 }
 async authorizedThread(id,scope,archived){
  if(!['project','workspace'].includes(scope)||typeof archived!=='boolean'||!sessionId.test(id??'')||!this.ready)
   throw Error('无法在当前范围操作此会话');
  const rpc=this.rpc,identity=this.accountIdentity;
  const origin=await findCodexHistoryThread(rpc,this.scopes[scope],id,archived);
  if(rpc!==this.rpc||identity!==this.accountIdentity)throw Error('Codex 账号已变更，请重试');
  if(!origin)throw Error('此会话不在当前 Codex 账号和选定范围的历史中');
  return origin;
 }
 remember(view){
  if(view.id)this.store.visit(this.context.root,view.id,view.scope,view.archived);
 }
 async select(id,scope=this.historyScope,archived=this.historyArchived){
  const navigation=++this.navigation;
  if(id===null){
   this.current=threadView();this.changed();return;
  }
  const running=this.pending.get(id)??this.views.get(id)??[...this.views.values()].find(view=>view.key===id);
  if((running?.task||running?.unreadToken)&&running.scope===scope&&!archived){
   this.current=running;this.remember(running);this.changed();return;
  }
  const origin=await this.authorizedThread(running?.id??id,scope,archived);
  if(navigation!==this.navigation)return;
  await this.openThread(origin,scope,archived);
 }
 markRead(viewKey,token){
  if(typeof viewKey!=='string'||typeof token!=='string')return;
  const view=this.current.key===viewKey?this.current:this.pending.get(viewKey)??
   [...this.views.values()].find(item=>item.key===viewKey);
  if(!view)return;
  if(view.id){
   if(this.unreads.get(view.id)?.token!==token)return;
   this.store.markRead(this.context.root,view.id,token);
   this.unreads.delete(view.id);
  }else{
   if(view.unreadToken!==token)return;
   view.unreadToken=null;this.pending.delete(view.key);
  }
  this.changed();
 }
 async openThread(origin,scope,archived){
  const view=this.views.get(origin.id)??threadView(scope,origin.id);
  Object.assign(view,{origin,scope,archived});
  this.views.set(origin.id,view);this.current=view;
  this.remember(view);
  this.changed();
  if(!view.task)await this.history(false,view);
 }
 async restoreLast(){
  const last=this.store.last(this.context.root),navigation=this.navigation;
  if(!last||!this.scopes[last.scope])return;
  const archived=!!last.archived,dirs=this.scopes[last.scope];
  const original=await findCodexHistoryThread(this.rpc,dirs,last.id,archived);
  const moved=original?null:await findCodexHistoryThread(this.rpc,dirs,last.id,!archived);
  if(navigation!==this.navigation)return;
  const thread=original??moved;
  if(thread)await this.openThread(thread,last.scope,original?archived:!archived);
  else this.store.forgetVisit(this.context.root,last.id);
 }
 async manage({operation,thread,scope=this.historyScope,archived=this.historyArchived,name,confirmed}){
  const pin=operation==='pin'||operation==='unpin',view=this.views.get(thread);
  if(this.managing.has(thread)||!pin&&view?.task)throw Error('此会话正在执行其他操作');
  const method={rename:'thread/name/set',archive:'thread/archive',restore:'thread/unarchive',delete:'thread/delete'}[operation];
  if(!pin&&!['rename','archive','restore','delete'].includes(operation))throw Error('会话操作无效');
  if(operation==='rename'&&(typeof name!=='string'||!name.trim()||name.trim().length>100||/[\r\n]/.test(name)))
   throw Error('请输入 1 至 100 字的会话名称');
  if(operation==='delete'&&confirmed!==true)throw Error('请确认永久删除会话');
  if(operation==='archive'&&archived||operation==='restore'&&!archived)throw Error('会话的归档状态已变化');
  this.managing.add(thread);
  try{
   const origin=await this.authorizedThread(thread,scope,archived);
   if(pin){
    if(operation==='pin')this.store.pin(this.context.root,thread,scope);
    else this.store.unpin(this.context.root,thread);
    this.pins=this.store.pins(this.context.root);
    await this.refreshThreadList();return;
   }
   if(origin.status?.type==='active'||view?.task)throw Error('请先结束该会话正在执行的任务');
   await this.rpc.request(method,{threadId:thread,...(operation==='rename'?{name:name.trim()}:{})});
   if(operation==='delete'){
    this.store.forget(thread);
    this.pins=this.store.pins(this.context.root);
    this.unreads.delete(thread);
   }
   if(operation==='archive'||operation==='delete'){
    if(this.current.id===thread)this.current=threadView();
    this.views.delete(thread);this.resumed.delete(thread);
    if(operation==='archive'&&this.store.last(this.context.root)?.id===thread)this.store.visit(this.context.root,thread,scope,true);
   }else if(view){
    if(operation==='restore'){
     view.archived=false;
     if(this.current===view||this.store.last(this.context.root)?.id===thread)this.remember(view);
    }else view.origin={...origin,name:name.trim()};
   }
   this.changed();
   await this.refreshThreadList();
  }finally{this.managing.delete(thread);}
 }
 requireCurrent(key){
  if(key&&key!==this.current.key)throw Error('当前会话已切换，请确认后重试');
  return this.current;
 }
 async edit({turnId,itemId,text,viewKey},selection){
  const view=this.requireCurrent(viewKey);
  this.assertIdle(view);
  if(!view.id||view.archived||!turnId||!itemId)throw Error('当前会话无法编辑这条消息');
  this.managing.add(view.id);
  let edit;
  try{
   const origin=await this.authorizedThread(view.id,view.scope,false);
   const point=await codexEditPoint(this.rpc,view.id,turnId,itemId);
   edit={thread:view.id,cwd:origin.cwd,lastTurnId:point.lastTurnId,images:(point.item.content??[]).filter(imageInput)};
  }finally{this.managing.delete(view.id);}
  await this.start(text,selection,undefined,view.key,edit);
 }
 async start(text,selection,batch,viewKey,edit){
  const source=this.requireCurrent(viewKey);
  this.assertIdle(source);
  if(source.archived)throw Error('请先从归档中恢复此会话');
  if(typeof text!=='string'||!text.trim()&&!batch||text.length>28000)throw Error('请输入任务或添加图片，文字上限为 28000 字');
  if(!this.ready||this.requiresAuth&&!this.account)throw Error('请连接已登录的本机 Codex');
  const selected=this.models.find(model=>model.id===this.settings.model)??this.models.find(model=>model.default);
  if(batch&&selected?.image===false)throw Error('当前模型不支持图片，请切换模型');
  const images=edit?.images??savePictures(this.context.root,uploads.take(batch,this.context.root));
  if(!text.trim()&&!images.length)throw Error('请输入任务或添加可用的图片');
  const view=edit?threadView(source.scope):source;
  const task={view,turn:null,settings:{...this.settings},edit,previous:edit?source:null};
  if(!view.id){view.title=titleFrom(text);this.pending.set(view.key,view);}
  this.current=view;this.navigation++;
  view.task=task;view.taskVersion=(view.taskVersion??0)+1;
  view.status='running';view.error=null;view.notice=null;view.updated=Date.now();
  this.activeTasks.add(task);this.changed();
  void this.send(task,text.trim(),selection,images).catch(error=>
   this.finish(task,task.cancelled?'interrupted':'failed',task.cancelled?undefined:error.message));
 }
 async send(task,text,selection,images){
  const {view}=task;
  const {root}=this.context;
  await this.refreshMcpTools();
  if(this.closing||task.cancelled)throw Error('任务已停止');
  const rpc=task.rpc=this.rpc,resumed=this.resumed;
  const previous=[...this.retiredRpcs.values()].find(connection=>connection.resumed.has(view.id));
  if(previous){
   task.waitingForTools=true;
   view.notice='等待后台任务让出会话，以刷新插件工具';
   this.changed();
   await previous.closed;
   task.waitingForTools=false;
   if(this.closing||task.cancelled)return;
   view.notice=null;
  }
  const rules=projectAgentRules(root).rules;
  const developerInstructions='你在织境工坊内协助 Minecraft 地图、规划和草稿。用 map_workbench 查询实际工程，按用户授权操作。'+
   '通过同一个 MCP 按任务需要使用已启用的插件工具。建造设计的选址、地表采样和草稿验收可在普通会话里调用。只有用户要求采用建造规范时才读取对应指南。'+
   '作品的草稿由工坊编辑和验收，服务器写入由独立写入工具负责。'+(rules?'\n\n当前工程规则\n'+rules:'');
  const options={cwd:root,approvalPolicy:'never',sandbox:'read-only',developerInstructions};
  if(!view.id){
   const edit=task.edit;
   const {thread,model}=edit?.lastTurnId?await rpc.request('thread/fork',{
    ...options,cwd:edit.cwd,threadId:edit.thread,lastTurnId:edit.lastTurnId,excludeTurns:true,
   }):await rpc.request('thread/start',edit?{...options,cwd:edit.cwd}:options);
   if(view.task!==task)return;
   view.id=thread.id;view.origin=thread;view.model=model;view.unreadToken=null;
   this.views.set(view.id,view);this.pending.delete(view.key);
   if(this.current===view)this.remember(view);
   this.changed();
   await verifyWorkbenchTools(rpc,thread.id);
   resumed.add(thread.id);
   if(edit?.lastTurnId)await this.history(false,view);
  }else if(!resumed.has(view.id)){
   const {model}=await rpc.request('thread/resume',{...options,cwd:view.origin?.cwd??root,
    threadId:view.id,excludeTurns:true});
   view.model=model;
   await verifyWorkbenchTools(rpc,view.id);
   resumed.add(view.id);
  }
  const {plan_id,plan_name,draft_id,draft_label,draft_revision}=selection??{};
  const details={工程:projectName(root),规划:plan_name,规划ID:plan_id,草稿:draft_label,草稿ID:draft_id,草稿修订:draft_revision};
  const input=[...(text?[{type:'text',text,text_elements:[]}]:[]),...images,
   {type:'text',text:contextPrefix+JSON.stringify(details),text_elements:[]}];
  if(task.cancelled)throw Error('任务已停止');
  const {turn}=await rpc.request('turn/start',{threadId:view.id,input,
   ...(task.settings.model?{model:task.settings.model}:{}),...(task.settings.effort?{effort:task.settings.effort}:{})});
  this.store.save(root,view.id,(!task.edit&&(view.origin?.name||view.origin?.preview?.slice(0,60)))||titleFrom(text));
  if(view.task===task){
   task.turn=turn.id;
   if(task.cancelled)await this.stopTask(task);
  }
  this.changed();
 }
 async stopTask(task){
  if(!task)return;
  task.cancelled=true;
  if(task.waitingForTools){this.finish(task,'interrupted');return;}
  if(task.turn){
   try{await task.rpc.request('turn/interrupt',{threadId:task.view.id,turnId:task.turn});}
   catch(error){task.cancelled=false;this.changed();throw error;}
  }
  this.changed();
 }
 async interrupt(viewKey){
  await this.stopTask(this.requireCurrent(viewKey).task);
 }
 async steer(text,viewKey){
  const view=this.requireCurrent(viewKey),task=view.task;
  if(!task?.turn||task.cancelled)throw Error('当前任务尚未开始或已经结束');
  if(typeof text!=='string'||!text.trim()||text.length>28000)throw Error('请输入要补充的内容');
  await task.rpc.request('turn/steer',{threadId:view.id,expectedTurnId:task.turn,
   input:[{type:'text',text:text.trim(),text_elements:[]}]});
 }
 async accountDetails(){
  if(!this.ready)throw Error('请先连接本机 Codex');
  this.setAccount(await this.rpc.request('account/read',{refreshToken:false}));
  if(this.account?.type!=='chatgpt')return {windows:[]};
  const {rateLimits}=await this.rpc.request('account/rateLimits/read');
  return {windows:[rateLimits?.primary,rateLimits?.secondary].filter(x=>Number.isFinite(x?.usedPercent))
   .map(({usedPercent,windowDurationMins,resetsAt})=>({usedPercent,windowDurationMins,resetsAt}))};
 }
 threadTitle(view){
  return view.origin?.name||view.title||this.threadList.find(item=>item.id===view.id)?.title||
   view.origin?.preview?.split(/\r?\n/,1)[0]?.slice(0,100)||
   this.store.list(this.context.root).find(item=>item.id===view.id)?.title||null;
 }
 listedThreads(){
  const pins=new Set(this.pins.map(item=>item.id)),search=(this.historyQuery??'').toLowerCase();
  const items=new Map([...this.includedRows,...this.threadList].map(row=>[row.id,row]));
  const pendingViews=[...this.pending.values(),...this.views.values()];
  for(const view of pendingViews){
   if(view.scope!==this.historyScope||view.archived!==this.historyArchived)continue;
   const id=view.id??view.key,existing=items.get(id);
   if(existing){
    if(view.status)items.set(id,{...existing,status:view.status,updated:Math.max(existing.updated,view.updated??0)});
   }else if(view.task||view.id&&view.status||view.unreadToken){
    const title=this.threadTitle(view)??'无标题会话';
    if(!search||title.toLowerCase().includes(search))items.set(id,{id,title,updated:view.updated,status:view.status,pending:!view.id,
     unread:!!view.unreadToken});
   }
  }
  const pinOrder=new Map(this.pins.map((item,index)=>[item.id,index]));
  return [...items.values()].map(item=>{
   const unread=this.unreads.get(item.id);
   return {...item,pinned:pins.has(item.id),unread:!!unread||!!item.unread,
    status:item.status??unread?.status,updated:Math.max(item.updated??0,unread?.updated??0)};
  }).sort((a,b)=>
   Number(b.pinned)-Number(a.pinned)||(a.pinned?pinOrder.get(a.id)-pinOrder.get(b.id):
    Number(b.status==='running')-Number(a.status==='running')||Number(b.unread)-Number(a.unread)||b.updated-a.updated));
 }
 state(since){
  const view=this.current,task=view.task;
  const common={project:projectName(this.context.root),account:this.account,requiresAuth:this.requiresAuth,
   ready:!!this.ready,working:!!task,hasRunning:this.activeTasks.size>0,canSteer:!!task?.turn&&!task?.cancelled,stopping:!!task?.cancelled,
   error:this.error||view.error||null,notice:view.notice??null,model:view.model??null,
   historyScope:this.historyScope,historyArchived:this.historyArchived,
   selectedArchived:view.archived,selectedScope:view.scope,pendingThread:!view.id&&!!(task||view.status==='failed'),
   unreadToken:(view.id?this.unreads.get(view.id)?.token:view.unreadToken)??null,
   loadingThreads:this.loadingThreads,historyError:this.historyError,hasMoreThreads:!!this.listCursor};
  if(since===this.revision)return {...common,unchanged:true};
  return {...common,revision:this.revision,thread:view.id,viewKey:view.key,threads:this.listedThreads(),
   threadTitle:this.threadTitle(view),selectedPinned:this.pins.some(pin=>pin.id===view.id),
   rows:[...view.rows.values()],hasEarlier:!!view.cursor,models:this.models,settings:this.settings};
 }
}

async function handle(event,context){
 if(event.action==='upload_begin')return uploads.begin(context.root);
 if(event.action==='upload_image'){uploads.append({...event,chat:context.root});return true;}
 if(event.action==='upload_cancel'){uploads.cancel(event.batch,context.root);return true;}
 let session=sessions.get(context.root);
 if(!session){session=new ProjectSession(context);sessions.set(context.root,session);}
 session.mcpToolRevision=context.mcpToolRevision;
 if(event.action==='state'){
  await session.connect();
  return {...session.state(event.since),selection:context.selection,agentWorkflows:context.agentWorkflows??[]};
 }
 if(event.action==='reconnect')await session.reconnect();
 else if(event.action==='account')return session.accountDetails();
 else if(event.action==='configure')session.configure(event.model??null,event.effort??null);
 else if(event.action==='threads')await session.refreshThreadList({scope:event.scope,query:event.query,more:!!event.more,archived:event.archived});
 else if(event.action==='select')await session.select(event.thread??null,event.scope,event.archived);
 else if(event.action==='mark_read')session.markRead(event.viewKey,event.token);
 else if(event.action==='manage')await session.manage(event);
 else if(event.action==='edit')await session.edit(event,context.selection);
 else if(event.action==='earlier')await session.history(true);
 else if(event.action==='send')await session.start(event.text,context.selection,event.batch,event.viewKey);
 else if(event.action==='steer')await session.steer(event.text,event.viewKey);
 else if(event.action==='stop')await session.interrupt(event.viewKey);
 else throw Error('未知 Codex 面板操作');
 return {...session.state(),selection:context.selection};
}

export function activate(api){api.registerPanel({id:'codex',title:'Codex',html},handle);}
export async function deactivate(){
 await Promise.allSettled([...sessions.values()].map(session=>session.close()));
 sessions.clear();
 uploads.close();
 for(const store of stores.values())store.close();
 stores.clear();
}
