import {parentPort,workerData} from 'node:worker_threads';
import {Console} from 'node:console';
import {extensionApiVersion} from './plugin-package-store.mjs';

// MCP owns stdout. Plugin diagnostics go to stderr.
process.stdout.write=process.stderr.write.bind(process.stderr);
globalThis.console=new Console({stdout:process.stderr,stderr:process.stderr});

const commands=new Map(),importers=new Map(),panels=new Map(),hostReads=new Map(),agentWorkflows=new Map();
let acceptingRegistrations=true;
const idPattern=/^[a-z][a-z0-9_]{0,63}$/;
const fileExtension=/^\.[a-z0-9]{1,24}$/;
const api=Object.freeze({
 version:extensionApiVersion,
 registerPanel({id,title,html,settings=false},handle){
  if(!acceptingRegistrations||!idPattern.test(id)||typeof title!=='string'||!title.trim()||title.length>80||
   typeof html!=='string'||html.length>262144||typeof handle!=='function'||panels.has(id)||panels.size>=8)throw Error('无效的插件面板');
  if(typeof settings!=='boolean'||settings&&[...panels.values()].some(p=>p.settings))throw Error('每个插件只能指定一个设置入口');
  panels.set(id,{title,html,handle,settings});
 },
 registerTool(definition,run){
  const schema=definition?.inputSchema;
  const properties=schema?.properties??{},required=schema?.required??[];
  if(!acceptingRegistrations||!idPattern.test(definition?.name??'')||
   typeof definition.description!=='string'||schema?.type!=='object'||typeof properties!=='object'||Array.isArray(properties)||
   !Array.isArray(required)||required.some(key=>typeof key!=='string'||!Object.hasOwn(properties,key))||
   typeof run!=='function'||commands.has(definition.name)||commands.size>=32)
   throw Error('无效或重复的插件工具');
  commands.set(definition.name,{definition:{...definition,inputSchema:{...schema,properties,required}},run});
 },
 registerHostRead(definition,operation){
  if(typeof operation!=='string'||!idPattern.test(operation))throw Error('无效的工坊只读操作');
  api.registerTool({...definition,annotations:{...definition.annotations,readOnlyHint:true}},()=>{
   throw Error('此工具需要由工坊读取数据');
  });
  hostReads.set(definition.name,operation);
 },
 registerAgentWorkflow({id,title,requires='none',readOnly=false,tools=[],instructions}){
  if(!acceptingRegistrations||typeof id!=='string'||!idPattern.test(id)||agentWorkflows.has(id)||agentWorkflows.size>=12||
     typeof title!=='string'||!title.trim()||title.length>80||!['none','plan','area','draft'].includes(requires)||
     typeof readOnly!=='boolean'||!Array.isArray(tools)||tools.length>32||tools.some(name=>typeof name!=='string'||!idPattern.test(name))||
     typeof instructions!=='string'||!instructions.trim()||instructions.length>32000)throw Error('无效的 Agent 工作流');
  agentWorkflows.set(id,{id,title,requires,readOnly,tools:[...new Set(tools)],instructions});
 },
 registerImporter(extensions,read){
  if(!acceptingRegistrations||!Array.isArray(extensions)||typeof read!=='function'||
   !extensions.length||extensions.some(ext=>!fileExtension.test(ext)||importers.has(ext))||importers.size+extensions.length>32)
   throw Error('无效或重复的插件文件格式');
  for(const ext of extensions)importers.set(ext,read);
 },
});

let extension;
try{
 const entry='data:text/javascript;base64,'+Buffer.from(workerData.source).toString('base64');
 extension=await import(entry);
 if(typeof extension.activate!=='function')throw Error('插件入口须导出 activate(api)');
 await extension.activate(api);
 acceptingRegistrations=false;
 for(const {tools} of agentWorkflows.values())if(tools.some(name=>!commands.has(name)))throw Error('Agent 工作流只能引用本插件的工具');
 parentPort.postMessage({ready:true,definitions:[...commands.values()].map(item=>item.definition),hostReads:[...hostReads],
  agentWorkflows:[...agentWorkflows.values()],formats:[...importers.keys()],panels:[...panels].map(([id,p])=>({id,title:p.title,...(p.settings?{settings:true}:{})}))});
}catch(error){
 parentPort.postMessage({ready:false,error:error.message});
 parentPort.close();
}

if(extension&&parentPort)parentPort.on('message',async({id,kind,name,args,context})=>{
 try{
  let result;
  if(kind==='deactivate')await extension.deactivate?.();
  else if(kind==='panel'){
   const panel=panels.get(name);
   if(!panel)throw Error('面板未注册');
   result=args.action==='view'?panel.html:await panel.handle(args,context);
  }
  else if(kind==='import'){
   const read=importers.get(name);
   if(!read)throw Error('插件未注册此文件格式');
   result=await read(args,context);
  }else{
   const tool=commands.get(name);
   if(!tool)throw Error('插件工具不存在');
   result=await tool.run(args,context);
  }
  parentPort.postMessage({id,result});
 }catch(error){parentPort.postMessage({id,error:error.message});}
});
