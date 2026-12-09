import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {pathToFileURL} from 'node:url';
import {bridgeTransport,worldWriter} from './world-writer.mjs';
import {registerConstructionSource} from './construction-view.mjs';
import {arcartxWriter} from './arcartx-writer.mjs';

const version=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8')).version;
const id={type:'string'};
const tool=(name,description,properties,required)=>({name,description,inputSchema:{type:'object',properties,required,additionalProperties:false}});
const tools=[
 tool('apply_exported_design','Apply a frozen TerraWeave export through the configured plugin. Repeat the same operation ID to resume safely.',{export_path:{type:'string'},operation_id:id},['export_path']),
 tool('world_write_status','Read persisted batch receipts for a write operation.',{operation_id:id},['operation_id']),
 tool('list_world_writes','List write receipts from this connector.',{},[]),
 tool('undo_world_write','Reverse committed cells using current before-state checks.',{operation_id:id},['operation_id']),
 tool('redo_world_write','Reapply cells that were successfully undone.',{operation_id:id},['operation_id']),
 tool('list_arcartx_worlds','List loaded target worlds on the configured ArcartX decoration bridge.',{},[]),
 tool('deploy_arcartx_decorations','Deploy a .twax.zip to an explicit world UUID. Conflicts preserve the whole batch. Repeat the same operation ID after a timeout.',
  {export_path:id,world_uuid:id,operation_id:id},['export_path','world_uuid']),
 tool('undo_arcartx_deployment','Undo an ArcartX import in the given world. The server checks every anchor for subsequent changes.',
  {world_uuid:id,original_operation_id:id,operation_id:id},['world_uuid','original_operation_id']),
 tool('arcartx_write_status','Read a persisted ArcartX receipt or pending request status.',{operation_id:id},['operation_id'])
];
let service,directory;
function configured(){
 const bridge=process.env.TERRAWEAVE_WRITE_BRIDGE;
 if(!bridge)throw Error('请为写入 MCP 设置 TERRAWEAVE_WRITE_BRIDGE，指向已配置的配套插件数据目录');
 directory=process.env.TERRAWEAVE_WRITER_STATE??path.join(bridge,'writer-state');
 return service??=worldWriter({directory,send:bridgeTransport(bridge)});
}
export function callWriter(name,args={}){
 const definition=tools.find(t=>t.name===name);
 if(!definition||!args||typeof args!=='object'||Array.isArray(args)||
  Object.keys(args).some(k=>!Object.hasOwn(definition.inputSchema.properties,k))||
  definition.inputSchema.required.some(k=>typeof args[k]!=='string')||
  Object.values(args).some(value=>typeof value!=='string'))throw Error('无效的写入 MCP 请求');
 if(name.includes('arcartx')){
  const bridge=process.env.TERRAWEAVE_ARCARTX_BRIDGE;
  if(!bridge)throw Error('请为 world_writer 设置 TERRAWEAVE_ARCARTX_BRIDGE，指向目标服的 plugins/TerraWeaveArcartX');
  const decorations=arcartxWriter(bridge);
  if(name==='list_arcartx_worlds')return decorations.worlds();
  if(name==='deploy_arcartx_decorations')return decorations.deploy(args.export_path,args.world_uuid,args.operation_id);
  if(name==='undo_arcartx_deployment')return decorations.undo(args.world_uuid,args.original_operation_id,args.operation_id);
  return decorations.status(args.operation_id);
 }
 const writer=configured();
 if(name==='apply_exported_design'){
  const file=path.resolve(args.export_path),stat=fs.statSync(file);
  if(!stat.isFile()||stat.size>64*1024*1024)throw Error('方案文件超出写入上限');
  const design=JSON.parse(fs.readFileSync(file,'utf8'));
  registerConstructionSource(file,design,directory);
  return writer.apply(design,args.operation_id);
 }
 if(name==='world_write_status')return writer.status(args.operation_id);
 if(name==='list_world_writes')return writer.history();
 return writer.reverse(args.operation_id,name==='undo_world_write'?'undo':'redo');
}
async function handle(q){
 if(q.id===undefined)return;
 let result;
 if(q.method==='initialize')result={protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'TerraWeave World Writer',version}};
 else if(q.method==='tools/list')result={tools};
 else if(q.method==='ping')result={};
 else if(q.method==='tools/call'){
  try{result={content:[{type:'text',text:JSON.stringify(await callWriter(q.params.name,q.params.arguments??{}))}]};}
  catch(error){result={isError:true,content:[{type:'text',text:error.message}]};}
 }else return {jsonrpc:'2.0',id:q.id,error:{code:-32601,message:'Method not found'}};
 return {jsonrpc:'2.0',id:q.id,result};
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
 if(process.argv.includes('--stdio')){
  const lines=readline.createInterface({input:process.stdin,crlfDelay:Infinity});
  for await(const line of lines){
   try{const reply=await handle(JSON.parse(line));if(reply)console.log(JSON.stringify(reply));}
   catch(error){console.log(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32700,message:error.message}}));}
  }
 }else{
  try{console.log(JSON.stringify(await callWriter(process.argv[2],JSON.parse(process.argv[3]??'{}'))));}
  catch(error){console.error(error.message);process.exitCode=1;}
 }
}
