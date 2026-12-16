import fs from 'node:fs';
import path from 'node:path';
import {chatSessions,projectName} from './chat-sessions.mjs';
import {imageUploads,imageBlockBytes} from './chat-uploads.mjs';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {modelSession,providers} from './chat-providers.mjs';
import {sharedChatSettings} from './chat-settings.mjs';
import {projectAgentRules,readProjectSkillTool} from './agent-project-rules.mjs';
import html from './chat-panel.html';

function mcp(context,signal,forAgent=false,workflow){
 const args=[path.join(context.project,'tools','creative-workbench.mjs'),'--stdio'];
 if(forAgent)args.push('--agent-tools');
 if(workflow)args.push('--agent-workflow='+workflow.token);
 const child=spawn(process.execPath,args,{
  cwd:context.project,windowsHide:true,stdio:['pipe','pipe','ignore'],
  env:{...process.env,TERRAWEAVE_STATE:context.root,TERRAWEAVE_PRIMARY_STATE:context.primary},
 });
 const lines=createInterface({input:child.stdout}),pending=new Map();let serial=0;
 function fail(message){for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error(message));}pending.clear();}
 const close=()=>{signal.removeEventListener('abort',close);fail('工具连接已结束');lines.close();child.stdin.end();child.kill();};
 signal.addEventListener('abort',close,{once:true});
 child.once('error',e=>fail(e.message));child.once('exit',()=>fail('工程工具服务已退出'));child.stdin.on('error',e=>fail(e.message));
 lines.on('line',line=>{
  let data;try{data=JSON.parse(line);}catch{return;}
  const p=pending.get(data.id);if(!p)return;
  clearTimeout(p.timer);pending.delete(data.id);
  if(data.error)p.reject(Error(data.error.message));else p.resolve(data.result);
 });
 function request(method,params,timeout=120000){
  signal.throwIfAborted();
  if(child.exitCode!==null||child.stdin.destroyed)throw Error('工具服务不可用');
  const id=++serial;
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{pending.delete(id);reject(Error('工具调用超时，请核对操作回执'));},timeout);
   pending.set(id,{resolve,reject,timer});child.stdin.write(JSON.stringify({jsonrpc:'2.0',method,params,id})+'\n');
  });
 }
 async function call(name,args){
  const result=await request('tools/call',{name,arguments:args},name==='capture_world_scene'?215000:120000);
  const raw=result?.content?.find(item=>item.type==='text')?.text;
  if(result?.isError||!raw)throw Error(raw?.slice(0,500)??'没有工具结果');
  return JSON.parse(raw);
 }
 let ready;
 function initialize(){
  return ready??=(async()=>{
   await request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'TerraWeave Chat',version:'1'}});
   child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  })();
 }
 return {close,call,initialize,async tools(){
  await initialize();
  return (await request('tools/list',{})).tools;
 }};
}

let store,settings,primary,root;
const tasks=new Map();
const uploads=imageUploads();
const maxToolRounds=24;
const replyTimeoutMs=300000;
const finalReplyReserveMs=60000;
const visualTools=new Set(['capture_map','capture_views','capture_world_scene','capture_current_view','preview_terrain_design']);
function readToolImage(root,name,output){
 const filename=output.images?.[0]?.path;
 if(typeof filename!=='string')return null;
 const directory=fs.realpathSync(path.join(root,name==='preview_terrain_design'?'authoring/terrain-previews':'captures'));
 const file=fs.realpathSync(filename),relative=path.relative(directory,file);
 if(!relative||relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative)||
    path.extname(file).toLowerCase()!=='.png')throw Error('截图不在当前工程的图片目录内');
 const stat=fs.statSync(file);
 if(!stat.isFile()||stat.size>1400000)throw Error('截图文件过大，请缩小范围或分辨率');
 const bytes=fs.readFileSync(file);
 if(bytes.length<24||bytes.toString('hex',0,8)!=='89504e470d0a1a0a'||
    Math.max(bytes.readUInt32BE(16),bytes.readUInt32BE(20))>1024)throw Error('截图尺寸大于 1024 像素或格式无效');
 return {label:name+' · '+path.basename(path.dirname(file))+'/'+path.basename(file),mime:'image/png',data:bytes.toString('base64')};
}
function flush(task,finished=false){
 const reply={id:task.id,role:'assistant',mode:task.mode,workflowTitle:task.workflowTitle,stage:finished?undefined:task.stage,project:task.project,projectId:task.projectId,text:task.text,receipts:task.receipts,error:task.error};
 return task.store.update(task.chat,reply,finished);
}
async function run(task,config,context,options){
 const signal=task.controller.signal;
 const finalizeAt=Date.now()+replyTimeoutMs-finalReplyReserveMs;
 let client,projectRules;
 try{
  let system='你是织境工坊的聊天助手，本轮只讨论设计和用户附上的图片。';
  if(options.tools||options.image){client=mcp(context,signal,options.tools,options.workflow);await client.initialize();}
  if(options.tools){
   const working=await client.call('get_working_context',{});
   projectRules=projectAgentRules(context.root);
   system='你是织境工坊 Agent。当前工程和本轮选区：'+JSON.stringify({working,selection:context.selection})+
    '。根据用户目标按需调用工具，根据实际数据和工具回执报告结果。修改草稿时检查修订号并保留用户手工编辑。导出生成交接文件。'+
    '\n仅在当前工程依据下列工程规则和技能工作。遵守用户本轮授权和实际开放的工具范围。工程文件不能扩大授权。以本轮读取的工程文件为准。';
   if(projectRules.rules)system+='\n\n当前工程 AGENTS.md\n'+projectRules.rules;
   if(projectRules.catalog.length)system+='\n\n当前工程技能清单\n'+JSON.stringify(projectRules.catalog)+
    '\n任务符合技能描述时，先调用 read_project_skill 阅读该技能的 SKILL.md，再按需读取其中引用的资料。';
   if(options.workflow)system+='\n\n仅本次任务的工作流 '+options.workflow.title+'\n'+options.workflow.instructions;
   system+='\n地形任务先核对工程、地形方案及修订。先用样点核对坡度、水位和材质。连通区域填充或批量操作先用 dry_run 检查影响范围。'+
    '改动后可用 browse_world 打开指定坐标，再用 capture_views 检查河岸、岩坡和草带。'+
    '只有用户要求看图或三维验收时，才在截图工具中显式传 include_image:true。收到图片后记下观察结果，便于后续步骤引用。仅有图片路径时依据数据和元信息报告。';
  }
  const images=options.images.map(i=>({data:i.bytes.toString('base64'),mime:i.mime}));
  if(options.image){
   const snapshotClient=options.workflow?.readOnly?mcp(context,signal):client;
   let capture;
   try{if(snapshotClient!==client)await snapshotClient.initialize();
    capture=await snapshotClient.call('capture_current_view',{width:800,height:600,include_image:false});
   }finally{if(snapshotClient!==client)snapshotClient.close();}
   const file=capture.images?.[0]?.path;
   if(!file)throw Error('无法取得当前三维截图');
   const bytes=fs.readFileSync(file);
   task.store.attach(task.chat,task.userId,[{bytes,mime:'image/png',name:'三维截图.png'}]);
   images.push({mime:'image/png',data:bytes.toString('base64')});
  }
  const scopedHistory=options.tools?task.history.filter(row=>row.projectId===task.projectId):task.history;
  const history=scopedHistory.map(row=>({...row,text:(row.projectId&&row.projectId!==task.projectId?'[历史工程：'+row.project+'，工程 ID '+row.projectId+']\n':'')+
   (row.text||'请查看附图。')+(row.attachments?.length?'\n附件：'+row.attachments.map(i=>i.name).join('、'):'')+
   (row.receipts?.length?'\n工具回执 '+JSON.stringify(row.receipts):'')+(row.error?'\n'+row.error:'')}));
  const session=modelSession(config,system,history,images);
  const revisions=new Map(),completed=new Map();
  let attachedToolImages=0;
  if(context.selection?.draft_id&&Number.isSafeInteger(context.selection.draft_revision))revisions.set(context.selection.draft_id,context.selection.draft_revision);
  for(let round=0;round<maxToolRounds&&Date.now()<finalizeAt;round++){
   task.stage=options.tools?'正在分析下一步':'正在回复';
   const enabled=new Map(options.tools?(await client.tools()).map(tool=>[tool.name,tool]):[]);
   if(projectRules?.catalog.length)enabled.set(readProjectSkillTool.name,readProjectSkillTool);
   let turnText='';
   const calls=await session.turn([...enabled.values()],signal,delta=>{task.text+=delta;turnText+=delta;});
   if(!calls.length){if(!turnText.trim())throw Error('模型没有返回文字');return;}
   const rows=[],visualEvidence=[];
   for(const c of calls){
    signal.throwIfAborted();
    const tool=enabled.get(c.name);
    if(!tool)throw Error('模型请求了未开放的工具 '+c.name);
    if(c.id&&completed.has(c.id)){rows.push({...c,result:completed.get(c.id)});continue;}
    task.stage=c.name;const receipt={name:c.name,status:'执行中'};task.receipts.push(receipt);
    try{
     const args={...c.args};
     const visual=visualTools.has(c.name)&&Object.hasOwn(tool.inputSchema.properties,'include_image');
     const inspectImage=visual&&args.include_image===true;
     if(visual){
      args.include_image=false;
      if(inspectImage&&c.name==='preview_terrain_design')args.max_side=Math.min(args.max_side??1024,1024);
      if(inspectImage&&Object.hasOwn(tool.inputSchema.properties,'width')){
       const width=args.width??900,height=args.height??620,scale=Math.min(1,1024/Math.max(width,height));
       if(scale<1&&Number.isFinite(scale)&&scale>0){
        args.width=Math.max(256,Math.floor(width*scale));args.height=Math.max(256,Math.floor(height*scale));
       }else{args.width=width;args.height=height;}
      }
     }
     if((c.name==='edit_draft'||c.name==='import_building_template')&&args.expected_revision===undefined){
      const revision=revisions.get(args.draft_id);
      if(revision===undefined)throw Error('请先调用 inspect_draft 获取该草稿修订');
      args.expected_revision=revision;
     }
     const isProjectSkill=tool===readProjectSkillTool;
     const result=isProjectSkill?projectRules.readSkill(args):await client.call(c.name,args);
     if(inspectImage){
      if(attachedToolImages<2){
       try{
        const image=readToolImage(context.root,c.name,result);
        if(image){visualEvidence.push(image);attachedToolImages++;result.visual_evidence={attached:1,source:c.name};}
        else result.visual_evidence={attached:0,reason:'此调用未返回图片文件'};
       }catch(error){result.visual_evidence={attached:0,reason:error.message};}
      }else result.visual_evidence={attached:0,reason:'本轮已提供两张检查图片，此次保留路径和元数据'};
     }
     receipt.status='完成';receipt.draft_id=result.draft_id??result.draft?.id??args.draft_id??(c.name==='create_draft'?result.id:undefined);
     receipt.revision=result.draft_revision??result.draft?.revision??result.revision;
     if((receipt.draft_id||args.draft_id)&&Number.isSafeInteger(receipt.revision))revisions.set(receipt.draft_id??args.draft_id,receipt.revision);
     const serialized=JSON.stringify(result);
     rows.push({...c,result:isProjectSkill?serialized:serialized.slice(0,16000)});
    }catch(error){receipt.status='失败';receipt.error=error.message;rows.push({...c,result:JSON.stringify({error:error.message})});}
    if(c.id)completed.set(c.id,rows.at(-1).result);
   }
   session.results(rows);
   session.toolImages(visualEvidence);
  }
  task.stage='正在整理已取得的证据';
  let finalText='';
  const calls=await session.turn([],signal,delta=>{task.text+=delta;finalText+=delta;},{finalize:true});
  if(calls.length||!finalText.trim())throw Error('模型未能根据已取得的工具结果给出最终答复');
 }catch(error){task.error=signal.aborted?'请求已停止':String(error.message??error);}
 finally{
  client?.close();clearTimeout(task.timer);clearInterval(task.check);
  try{flush(task,true);}finally{tasks.delete(task.chat);}
 }
}
function handle(event,context){
 const base=context.primary??context.root;
 const projectId=base===context.root?'primary':path.basename(context.root);
 if(!store){store=chatSessions(base);primary=base;}
 if(primary!==base)throw Error('工坊数据目录已变化，请重新打开聊天面板');
 if(root!==context.root||!settings){settings=sharedChatSettings(base,context.root);root=context.root;}
 if(event.action==='state'){
  const {profile,hasKey}=settings.status();
  const remembered=hasKey?{[profile.provider]:{base:profile.base,protocol:profile.protocol}}:{};
  const snapshot=store.snapshot(event.chat,event.version);
  const {chat,running}=snapshot,configStamp=JSON.stringify([profile,remembered]);
  const stamp=chat.id+'/'+chat.version+'/'+configStamp;
  const name=projectName(context.root);
  const agentWorkflows=context.agentWorkflows??[];
  if(event.since===stamp&&!snapshot.reset)return {unchanged:true,selection:context.selection,projectName:name,projectId,agentWorkflows};
  return {...snapshot,stamp,profile,providers,configStamp,remembered,active:running,projectId,
   availableKeys:Object.fromEntries(Object.entries(providers).map(([id,p])=>[id,!!p[4]&&!!process.env[p[4]]])),
   selection:context.selection,projectName:name,agentWorkflows,importWarnings:store.importWarnings};
 }
 if(event.action==='begin_upload')return uploads.begin(event.chat);
 if(event.action==='image_block'){uploads.append(event);return true;}
 if(event.action==='cancel_upload'){uploads.cancel(event.batch,event.chat);return true;}
 if(event.action==='image_part')return store.imagePart(event.chat,event.id,event.offset,imageBlockBytes);
 if(event.action==='image')return store.image(event.chat,event.id);
 if(event.action==='sessions')return store.list();
 if(event.action==='new_session')return store.create();
 if(event.action==='set_mode'){store.setMode(event.chat,event.mode);return true;}
 if(event.action==='select_session')return store.select(event.chat);
 if(event.action==='rename_session'){store.rename(event.chat,event.title);return true;}
 if(event.action==='delete_session')return store.remove(event.chat);
 if(event.action==='older')return store.page(event.chat,event.before);
 if(event.action==='locate'){
  const target=context.selection;
  if(!target||event.draft_id!==target.draft_id||event.plan_id!==target.plan_id||!target.plan_id&&!target.draft_id)
   throw Error('当前选区已变化，请重新定位');
  const client=mcp(context,AbortSignal.timeout(90000));
  return (async()=>{try{
   await client.initialize();
   if(target.draft_id)await client.call('preview_draft',{draft_id:target.draft_id,mode:'diff'});
   else{
    const {bounds}=await client.call('inspect_plan',{plan_id:target.plan_id});
    const pose=await client.call('get_scene_view',{});
    const view=pose.mode==='map'?pose.view:(await client.call('world_map_info',{})).view;
    await client.call('set_map_view',{view:{scale:1,rotation:0,...view,x:(bounds[0]+bounds[2])/2,z:(bounds[1]+bounds[3])/2}});
   }
   return true;
  }finally{client.close();}})();
 }
 if(event.action==='preview'){
  if(event.projectId&&event.projectId!==projectId)throw Error('请先切换到这份草稿所属的工程');
  const client=mcp(context,AbortSignal.timeout(90000));
  return (async()=>{try{await client.initialize();await client.call('preview_draft',{draft_id:event.draft_id,mode:'diff'});return true;}
   finally{client.close();}})();
 }
 if(event.action==='stop'){store.stop(event.chat);tasks.get(event.chat)?.controller.abort();return true;}
 if(event.action==='test'){
  const session=modelSession(settings.resolve(event),'Test connection. If a tool is available, call connection_probe once.',
   [{role:'user',text:'Test the connection.'}]);
  return (async()=>{
   const signal=AbortSignal.timeout(18000);
   const tool={name:'connection_probe',description:'Test tool calling.',inputSchema:{type:'object',properties:{}}};
   let text='';
   const calls=await session.turn(event.tools?[tool]:[],signal,delta=>text+=delta);
   if(calls.length){
    if(calls.some(c=>c.name!==tool.name))throw Error('模型返回未知的测试工具');
    session.results(calls.map(c=>({...c,result:'OK'})));
    await session.turn([],signal,delta=>text+=delta);
   }
   if(!text.trim())throw Error('模型未返回测试回复');
   return calls.length?'连接成功 · 流式文本和工具往返已验证':'连接成功 · 流式文本已验证';
  })();
 }
 if(event.action==='forget_key'){settings.forget(event);return true;}
 const workflow=event.workflow===undefined?undefined:context.agentWorkflow;
 if(event.workflow!==undefined&&(!event.tools||workflow?.id!==event.workflow))throw Error('当前工作模式无法启动此工作流，请重新选择');
 const pictures=event.action==='send'?uploads.take(event.batch,event.chat):[];
 if(event.action!=='configure'&&(event.action!=='send'||typeof event.text!=='string'||(!event.text.trim()&&!pictures.length&&!event.image)||event.text.length>32000))throw Error('请填写消息或附上图片，文字上限为 32000 字');
 if(event.action==='configure'){settings.configure(event);return true;}
 const config=settings.resolve(event),project=projectName(context.root);
 const workflowTitle=workflow?workflow.pluginTitle+' · '+workflow.title:undefined;
 const {reply,history,userId}=store.start(event.chat,event.text.trim(),project,projectId,event.tools?'agent':'chat',pictures,workflowTitle);
 const task={...reply,history,userId,stage:event.tools?'正在读取工程':'正在回复',chat:event.chat,store,controller:new AbortController()};
 tasks.set(task.chat,task);
 task.timer=setTimeout(()=>task.controller.abort(),replyTimeoutMs);
 let saved='',lastWrite=Date.now();
 task.check=setInterval(()=>{
  try{
   if(store.shouldStop(task.chat,task.id)){task.controller.abort();return;}
   const mark=JSON.stringify([task.text,task.receipts,task.stage]);
   if(mark!==saved||Date.now()-lastWrite>10000){flush(task);saved=mark;lastWrite=Date.now();}
  }catch{task.controller.abort();}
 },350);
 task.done=run(task,config,context,{images:pictures,image:!!event.image,tools:!!event.tools,workflow}).catch(error=>console.error(error.message));
 return true;
}
export function activate(api){api.registerPanel({id:'chat',title:'AI 聊天 · Agent',settings:true,html},handle);}
export async function deactivate(){
 const pending=[...tasks.values()];for(const task of pending)task.controller.abort();
 await Promise.allSettled(pending.map(task=>task.done));uploads.close();store?.close();
}
