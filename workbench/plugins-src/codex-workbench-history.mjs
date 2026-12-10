import fs from 'node:fs';
import path from 'node:path';

const sourceKinds=['cli','vscode','appServer','unknown'];
const pageSize=25;

function normalizedDirectory(value){
 if(typeof value!=='string')return null;
 const input=process.platform==='win32'?value.replace(/^\\\\\?\\UNC\\/i,'\\\\').replace(/^\\\\\?\\/,''):value;
 if(!path.isAbsolute(input))return null;
 let directory=path.resolve(input);
 try{directory=fs.realpathSync.native(directory);}catch{}
 return process.platform==='win32'?directory.toLowerCase():directory;
}

export function codexHistoryScopes({root,project}){
 const workspace=[project],parent=path.dirname(project);
 if(path.basename(project).toLowerCase()==='workbench'&&fs.existsSync(path.join(parent,'.git')))workspace.push(parent);
 return {
  project:[...new Set([root,normalizedDirectory(root)].filter(Boolean))],
  workspace:[...new Set(workspace.flatMap(directory=>[directory,normalizedDirectory(directory)]).filter(Boolean))],
 };
}

function inScope(thread,directories){
 const directory=normalizedDirectory(thread.cwd);
 return !!directory&&directories.some(candidate=>normalizedDirectory(candidate)===directory)&&!thread.ephemeral;
}
function paramsFor(directories,archived){
 return {cwd:directories,sourceKinds,currentAccountOnly:true,modelProviders:[],archived};
}

function historyRow(thread,titles){
 return {
  id:thread.id,title:(thread.name||titles.get(thread.id)||thread.preview||'无标题会话').split(/\r?\n/,1)[0].slice(0,100),
  updated:(thread.updatedAt??thread.createdAt??0)*1000,
  source:typeof thread.source==='string'?thread.source:null,
  ...(thread.status?.type==='active'?{status:'running'}:{}),
 };
}

export async function listCodexHistory(rpc,directories,{query='',cursor=null,titles=new Map(),archived=false}={}){
 const result=await rpc.request('thread/list',{...paramsFor(directories,archived),limit:pageSize,sortKey:'updated_at',
  ...(query?{searchTerm:query}:{}),...(cursor?{cursor}:{})});
 const threads=(result.data??[]).filter(thread=>inScope(thread,directories)&&typeof thread.id==='string')
  .map(thread=>historyRow(thread,titles));
 return {threads,cursor:result.nextCursor??null};
}

export async function listIncludedCodexHistory(rpc,directories,ids,{query,titles,archived}){
 const result=new Map(),search=query.toLowerCase();
 for(let offset=0;offset<ids.length;offset+=pageSize){
  const batch=ids.slice(offset,offset+pageSize);
  const {data}=await rpc.request('thread/list',{...paramsFor(directories,archived),includedThreadIds:batch,limit:batch.length});
  for(const thread of data??[]){
   if(!batch.includes(thread.id)||!inScope(thread,directories))continue;
   const row=historyRow(thread,titles);
   if(!search||row.title.toLowerCase().includes(search)||(thread.preview??'').toLowerCase().includes(search))result.set(row.id,row);
  }
 }
 return ids.map(id=>result.get(id)).filter(Boolean);
}

export async function findCodexHistoryThread(rpc,directories,id,archived=false){
 const {data}=await rpc.request('thread/list',{...paramsFor(directories,archived),includedThreadIds:[id],limit:1});
 return (data??[]).find(thread=>thread.id===id&&inScope(thread,directories))??null;
}

export async function codexEditPoint(rpc,threadId,turnId,itemId){
 let cursor=null,edited,seen=new Set();
 do{
  const page=await rpc.request('thread/turns/list',{threadId,limit:25,sortDirection:'desc',itemsView:'full',cursor});
  for(const turn of page.data??[]){
   if(edited)return {item:edited,lastTurnId:turn.id};
   if(turn.id!==turnId)continue;
   const first=turn.items?.find(item=>item.type==='userMessage');
   if(first?.id!==itemId||turn.status==='inProgress')throw Error('这条消息暂时无法编辑');
   edited=first;
  }
  cursor=page.nextCursor??null;
  if(cursor&&seen.has(cursor))throw Error('Codex 返回了重复的历史页');
  seen.add(cursor);
 }while(cursor);
 if(!edited)throw Error('此消息已从会话中移除');
 return {item:edited,lastTurnId:null};
}
