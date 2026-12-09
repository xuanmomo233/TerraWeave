import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {air,inside,keyOf} from './design-core.mjs';
import {generateWall,wallFields} from './wall-generator.mjs';
import {extensionApiVersion,packageContent,pluginPackageFolder,pluginPackageStore,pluginProfileSchema,pluginReference} from './plugin-package-store.mjs';

const schema=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const string={type:'string'};
const legacyFeatures=[
 {id:'model_library',title:'Blockbench 模型库',description:'导入、布置和管理 Blockbench 模型。停用时保留并显示已经放置的模型。'},
 {id:'building_templates',title:'建筑模板导入',description:'把 WorldEdit 和 Litematica 模板放入草稿，保留支持的附加数据。'},
].map(feature=>({...feature,schema:1,api_version:extensionApiVersion,version:'1.0.0',kind:'feature',capability:feature.id}));
const supportedFeatures=new Set(legacyFeatures.map(feature=>feature.id));
const maxPackages=35;
const agentPrefix='plugin_generate_';
const stampFields={offset_y:{type:'integer',label:'离地偏移',min:0,max:32,default:0}};
const blockState=/^[a-z0-9_.-]+:[a-z0-9_/.-]+(?:\[[a-z0-9_]+=[a-z0-9_.-]+(?:,[a-z0-9_]+=[a-z0-9_.-]+)*\])?$/;
const idPattern=/^[a-z][a-z0-9_]{0,39}$/;
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const validState=v=>typeof v==='string'&&v.length<=256&&blockState.test(v);
export const pluginStateFile='workbench-plugins.json';
export const newProjectPluginProfile=()=>({schema:pluginProfileSchema,plugins:[],enabled:{}});

function hasProjectData(root){
 const existing=['project.json','workspace.json','planning.json','world-source.json','render-settings.json','editor-state.json','map-view.json',
  'regions','snapshots','drafts','models','history','worlds'];
 return existing.some(name=>{
  const entry=path.join(root,name),stat=fs.lstatSync(entry,{throwIfNoEntry:false});
  return stat&&(stat.isDirectory()?fs.readdirSync(entry).length>0:true);
 });
}

export const PLUGIN_TOOLS=[
 {name:'list_workbench_plugins',description:'List installed workbench packages, their versions, activation and input fields.',inputSchema:schema({}),annotations:{readOnlyHint:true}},
 {name:'install_workbench_plugin',description:'Install a .twplugin.json package or update it to a higher version for all workbench projects. New packages start disabled; updates preserve activation.',inputSchema:schema({manifest:{type:'object'}},['manifest'])},
 {name:'install_workbench_plugins',description:'Validate and install multiple .twplugin.json packages together. Preserve activation on updates.',inputSchema:schema({manifests:{type:'array',items:{type:'object'},minItems:1,maxItems:maxPackages}},['manifests'])},
 {name:'set_workbench_plugin_enabled',description:'Enable or disable a plugin for all workbench projects. Existing drafts and edits are retained.',inputSchema:schema({plugin_id:string,enabled:{type:'boolean'}},['plugin_id','enabled'])},
 {name:'set_workbench_plugins_enabled',description:'Enable or disable a selection of installed plugins in one operation.',inputSchema:schema({plugin_ids:{type:'array',items:string,minItems:1,maxItems:maxPackages},enabled:{type:'boolean'}},['plugin_ids','enabled'])},
 {name:'uninstall_workbench_plugin',description:'Remove an installed package from all workbench projects while retaining its existing project data.',inputSchema:schema({plugin_id:string},['plugin_id'])},
];

function validateManifest(value){
 if(!plain(value)||value.schema!==1||typeof value.id!=='string'||!idPattern.test(value.id)||
  typeof value.title!=='string'||!value.title.trim()||value.title.length>80||
  typeof value.description!=='string'||value.description.length>400||!['wall','stamp','feature','code','mod_render'].includes(value.kind))
  throw Error('插件需提供 schema 1、唯一 ID、标题、说明和受支持的扩展类型');
 const {id,title,description,kind}=value;
 const version=value.version??'1.0.0';
 if(typeof version!=='string'||!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(version))throw Error('插件版本须为 数字.数字.数字');
 const api_version=value.api_version??extensionApiVersion;
 if(api_version!==extensionApiVersion)throw Error('此工坊不支持插件 API '+String(api_version)+'，当前支持 '+extensionApiVersion);
 const identity={schema:1,api_version,id,title,description,kind,version};
 const payload=kind==='mod_render'?['namespaces','renderer','server']:kind==='code'?['source','capability']:kind==='feature'?['capability']:kind==='wall'?['palette']:['blocks'];
 const allowed=new Set([...Object.keys(identity),...payload]);
 if(Object.keys(value).some(key=>!allowed.has(key)))throw Error('插件包含未支持的字段');
 const legacy=legacyFeatures.find(plugin=>plugin.id===id);
 if(legacy&&kind==='code'&&legacy.capability!==value.capability||legacy&&kind!=='code'&&(legacy.kind!==kind||kind==='feature'&&legacy.capability!==value.capability))
  throw Error('此插件 ID 属于另一项扩展');
 if(kind==='mod_render'){
  const {namespaces,renderer,server}=value;
  if(!Array.isArray(namespaces)||namespaces.length!==1||typeof namespaces[0]!=='string'||!idPattern.test(namespaces[0])||
   namespaces[0]==='minecraft'||id!=='mod_'+namespaces[0])throw Error('模组适配插件须有唯一 Minecraft 模组 ID');
  for(const entry of [renderer,server])if(entry!==undefined&&(typeof entry!=='string'||!entry.trim()||Buffer.byteLength(entry)>768*1024))
   throw Error('模组适配入口须为不超过 768 KiB 的 JavaScript 模块');
  return {...identity,namespaces,...(renderer?{renderer}:{}),...(server?{server}:{})};
 }
 if(kind==='code'){
  if(typeof value.source!=='string'||!value.source.trim()||Buffer.byteLength(value.source)>768*1024)
   throw Error('代码插件须包含不超过 768 KiB 的独立 JavaScript 模块');
  if(value.capability!==undefined&&!supportedFeatures.has(value.capability))throw Error('此工坊版本不支持声明的界面入口');
  return {...identity,source:value.source,...(value.capability?{capability:value.capability}:{})};
 }
 if(kind==='feature'){
  if(!supportedFeatures.has(value.capability))throw Error('此工坊版本不支持插件请求的宿主能力');
  return {...identity,capability:value.capability};
 }
 if(kind==='wall'){
  const palette=value.palette;
  if(!plain(palette)||Object.keys(palette).length!==4||
   !['foundation','wall','pier','coping'].every(key=>validState(palette[key])))
   throw Error('墙体插件需要四种有效的方块状态');
  return {...identity,palette};
 }
 if(!Array.isArray(value.blocks)||value.blocks.length<1||value.blocks.length>4096)throw Error('构件插件需要 1–4096 个方块');
 const blocks=value.blocks.map(block=>{
  if(!plain(block)||Object.keys(block).length!==4||![block.x,block.y,block.z].every(v=>Number.isSafeInteger(v)&&Math.abs(v)<=64)||
   !validState(block.state)||air(block.state))throw Error('构件方块需要 ±64 范围内的相对坐标与非空气状态');
  const {x,y,z,state}=block;
  return {x,y,z,state};
 });
 if(new Set(blocks.map(keyOf)).size!==blocks.length)throw Error('构件含重复坐标');
 return {...identity,blocks};
}

function upgradeCatalog(stored){
 if(!plain(stored)||![1,2,pluginProfileSchema].includes(stored.schema)||!Array.isArray(stored.plugins)||stored.plugins.length>(stored.schema===1?32:maxPackages)||
  !plain(stored.enabled)||Object.values(stored.enabled).some(value=>typeof value!=='boolean'))
  throw Error('工程插件配置格式无效');
 const decode=stored.schema===pluginProfileSchema?pluginReference:validateManifest;
 const plugins=stored.plugins.filter(plugin=>plugin?.id!=='iris_shaders'&&plugin?.capability!=='iris_shaders'&&plugin?.id!=='terrain_wall').map(decode);
 if(stored.schema===1){
  const minimal=stored.defaults==='minimal';
  for(const plugin of legacyFeatures){
   if(!minimal||Object.hasOwn(stored.enabled,plugin.id))plugins.push(plugin);
  }
 }
 if(new Set(plugins.map(plugin=>plugin.id)).size!==plugins.length)throw Error('工程插件配置中有重复的插件 ID');
 return {schema:stored.schema,plugins,enabled:Object.fromEntries(plugins.map(plugin=>
  [plugin.id,stored.enabled[plugin.id]??(stored.schema===1&&stored.defaults!=='minimal'&&legacyFeatures.includes(plugin))]))};
}

const fields=plugin=>plugin.kind==='wall'?wallFields:stampFields;
function parameters(plugin,raw){
 const definition=fields(plugin);
 if(raw!==undefined&&(!plain(raw)||Object.keys(raw).some(key=>!Object.hasOwn(definition,key))))throw Error('插件参数无效');
 return Object.fromEntries(Object.entries(definition).map(([key,spec])=>{
  const value=raw?.[key]??spec.default;
  if(!Number.isSafeInteger(value)||value<spec.min||value>spec.max)throw Error(spec.label+'范围为 '+spec.min+'–'+spec.max);
  return [key,value];
 }));
}

function stamp({plan,settings,surface,blocks}){
 const [x,z]=plan.points[0].map(Math.floor),ground=surface(x,z);
 if(!Number.isInteger(ground?.y))return {blocks:[],blocked:[{coordinate:[x,null,z],reason:'unsupported_ground'}],focus:[x,64,z]};
 const y=ground.y+1+settings.offset_y;
 return {blocks:blocks.map(block=>({x:x+block.x,y:y+block.y,z:z+block.z,state:block.state})),blocked:[],focus:[x,y,z]};
}

function generatorTool(plugin){
 return {name:agentPrefix+plugin.id,description:plugin.description+' Preview first, then submit the returned token to save a draft revision.',
  inputSchema:schema({plan_id:string,draft_id:string,settings:schema(Object.fromEntries(
   Object.entries(fields(plugin)).map(([key,p])=>[key,{type:p.type,minimum:p.min,maximum:p.max,default:p.default}]))),apply_token:string})};
}

function compareVersions(current,next){
 const right=next.split('.').map(Number);
 for(const [index,part] of current.split('.').map(Number).entries()){
  const order=Math.sign(right[index]-part);
  if(order)return order;
 }
 return 0;
}

export function workbenchPlugins({root,planning,world,designs,normalizeState,prepareAssets,legacyWorld=false,officialFolder,shared}){
 const {packages}=shared;
 const existingProject=legacyWorld||hasProjectData(root);
 const previousStore=pluginPackageStore(path.join(shared.primary,pluginPackageFolder));
 function importLegacy(item,schema){
  if(schema!==pluginProfileSchema)return packages.install(officialUpgrade(item));
  const ref=pluginReference(item);
  try{packages.read(ref);return ref;}
  catch(error){if(error.code!=='ENOENT')throw error;}
  try{packages.importBytes(ref,previousStore.bytes(ref));}
  catch(error){if(error.code!=='ENOENT')throw error;}
  return ref;
 }
 function migrate(){
  const merged=new Map(),enabled={};

  for(const oldRoot of shared.roots()){
   const oldFile=path.join(oldRoot,pluginStateFile);
   let old;
   if(fs.existsSync(oldFile)){
    try{old=upgradeCatalog(JSON.parse(fs.readFileSync(oldFile,'utf8')));}
    catch(error){throw new Error('无法迁移插件配置 '+oldFile+'：'+error.message,{cause:error});}
   }
   else if(oldRoot===root?existingProject:hasProjectData(oldRoot))old=upgradeCatalog({schema:1,plugins:[],enabled:{}});
   else continue;
   for(const item of old.plugins){
    const ref=importLegacy(item,old.schema);
    const previous=merged.get(ref.id),order=previous?compareVersions(previous.version,ref.version):1;
    if(!order&&previous.sha256!==ref.sha256)throw Error('旧工程中的同版本插件内容不同：'+ref.id+' '+ref.version);
    if(order>0)merged.set(ref.id,ref);
    enabled[ref.id]=!!enabled[ref.id]||!!old.enabled[ref.id];
   }
  }
  return {schema:pluginProfileSchema,plugins:[...merged.values()],enabled};
 }
 const readStored=()=>shared.read(migrate);
 function read(){
  const stored=readStored();
  const catalog=stored.schema===pluginProfileSchema?{...stored,plugins:stored.plugins.map(ref=>{
    try{return {...validateManifest(packages.read(ref)),reference:ref};}
    catch(error){return {...ref,title:ref.id,description:'无法加载已安装的插件包',kind:'unavailable',error:error.message,reference:ref};}
   })}:stored;
  return {...catalog,plugins:catalog.plugins.map(officialUpgrade)};
 }
 function officialUpgrade(plugin){
  const upgrades={building_templates:'building-templates',model_library:'model-library'};
  if(!officialFolder||plugin.kind!=='feature'||!Object.hasOwn(upgrades,plugin.id))return plugin;
  try{
   const packaged=validateManifest(JSON.parse(fs.readFileSync(path.join(officialFolder,upgrades[plugin.id]+'.twplugin.json'),'utf8')));
   return packaged.kind==='code'&&packaged.id===plugin.id?packaged:plugin;
  }catch{return plugin;}
 }
 function save(catalog){
  const plugins=catalog.plugins.map(plugin=>plugin.reference??packages.install(plugin));
  const profile={schema:pluginProfileSchema,plugins,enabled:catalog.enabled};
  shared.save(profile);
 }
 const active=(catalog,plugin)=>!plugin.error&&catalog.enabled[plugin.id]===true;
 function capabilities(catalog=read()){
  return Object.fromEntries([...supportedFeatures].map(id=>[id,
   catalog.plugins.some(plugin=>plugin.capability===id&&active(catalog,plugin))]));
 }
 function status(catalog){
  return {extensions:capabilities(catalog),plugins:catalog.plugins.map(plugin=>({
   id:plugin.id,title:plugin.title,description:plugin.description,kind:plugin.kind,version:plugin.version,api_version:plugin.api_version,
   enabled:catalog.enabled[plugin.id]===true,error:plugin.error,
   ...(['stamp','wall'].includes(plugin.kind)?{tool:generatorTool(plugin).name,fields:fields(plugin)}:{capability:plugin.capability}),
  }))};
 }
 function runtime({includeTools=false}={}){
  try{
   const catalog=read();
   return {extensions:capabilities(catalog),
    code:catalog.plugins.filter(plugin=>plugin.kind==='code'&&active(catalog,plugin)),
    render:catalog.plugins.filter(plugin=>plugin.kind==='mod_render'&&active(catalog,plugin)).map(plugin=>({...plugin,revision:plugin.reference.sha256})),
    tools:includeTools?catalog.plugins.filter(plugin=>['wall','stamp'].includes(plugin.kind)&&active(catalog,plugin)).map(generatorTool):[]};
  }catch(error){
   return {extensions:capabilities(newProjectPluginProfile()),code:[],render:[],tools:[],error:error.message};
  }
 }

 async function generate(plugin,args){
  const previous=args.draft_id?designs.readDraft(args.draft_id):null;
  if(previous&&(previous.generator?.plugin_id!==plugin.id||previous.archived||previous.visible===false))
   throw Error('请选择这个插件创建且当前可见的草稿');
  if(previous&&args.plan_id&&previous.plan_id!==args.plan_id)throw Error('生成草稿只能沿用原规划');
  const {plan,state}=planning.object(previous?.plan_id??args.plan_id);
  const terrain=world();
  if(!terrain.world_uuid||terrain.world_uuid!==state.world_uuid||previous&&previous.world_uuid!==terrain.world_uuid)
   throw Error('请关联规划所属的世界存档');
  const settings=parameters(plugin,{...previous?.generator.settings,...args.settings});
  const previousOwned=previous?.generator.owned??{};
  const surface=(x,z)=>{
   const top=terrain.surface(x,z);
   if(!Number.isInteger(top?.y)||previousOwned[[x,top.y,z]]!==top.state)return top;
   for(let y=top.y;y>=terrain.bounds[1];y--){
    const key=[x,y,z].join(','),saved=terrain.block(x,y,z);
    if(saved===undefined)return null;
    const ground=saved===previousOwned[key]?previous?.base_cells?.[key]??'minecraft:air':saved;
    if(!air(ground))return {y,state:ground};
   }
   return null;
  };
  const candidate=plugin.kind==='wall'?generateWall({plan,plans:state.objects,settings,surface,palette:plugin.palette}):
   stamp({plan,settings,surface,blocks:plugin.blocks});
  if(candidate.focus[1]<terrain.bounds[1]||candidate.focus[1]>terrain.bounds[4])
   candidate.focus[1]=Math.min(terrain.bounds[4],Math.max(terrain.bounds[1],candidate.focus[1]));
  const palette=new Map();
  if(candidate.blocks.length&&terrain.minecraft!=='1.20.1')await prepareAssets(terrain.minecraft);
  for(const block of candidate.blocks){
   if(!palette.has(block.state))palette.set(block.state,await normalizeState(block.state,terrain.minecraft));
  }
  const target=new Map(candidate.blocks.map(block=>[keyOf(block),palette.get(block.state)]));
  const base_cells={...previous?.base_cells},changes={...previous?.changes},owned={};
  const blocked=[...candidate.blocked],manual=[];
  let changed=0;
  for(const key of new Set([...Object.keys(previousOwned),...target.keys()])){
   const coordinate=key.split(',').map(Number);
   const before=terrain.block(...coordinate);
   const base=base_cells[key]??before;
   const current=changes[key]??base;
   const wasOwned=Object.hasOwn(previousOwned,key);
   const desired=target.get(key)??base;
   if(Object.hasOwn(previous?.template_blocks??{},key)||wasOwned&&current!==previousOwned[key]||!wasOwned&&Object.hasOwn(changes,key)){
    if(wasOwned)owned[key]=previousOwned[key];
    if(target.has(key)||current!==desired)manual.push({coordinate,current,generated:desired});
    continue;
   }
   if(!inside(terrain.bounds,coordinate)||before===undefined||base===undefined){
    blocked.push({coordinate,reason:'unknown_or_outside_world'});
    continue;
   }
   if(!wasOwned&&before===desired&&!air(before))continue;
   if(wasOwned?before!==base&&before!==previousOwned[key]&&before!==previous?.applied_states?.[key]:!air(before)){
    blocked.push({coordinate,reason:'existing_block',state:before});
    continue;
   }
   if(desired!==base){base_cells[key]=base;changes[key]=desired;}
   else delete changes[key];
   if(target.has(key))owned[key]=desired;
   if(current!==desired)changed++;
  }
  const generator={plugin_id:plugin.id,settings,owned};
  const token=createHash('sha256').update(JSON.stringify([plugin,plan.id,state.revision,terrain.revision,previous?.id,previous?.revision,generator,base_cells,changes])).digest('hex');
  const result={plugin_id:plugin.id,plan_id:plan.id,draft_id:previous?.id??null,draft_revision:previous?.revision??null,settings,
   focus:candidate.focus,layout:candidate.summary,proposed_positions:changed,
   blocked:{count:blocked.length,examples:blocked.slice(0,24)},manual_conflicts:{count:manual.length,examples:manual.slice(0,24)},
   apply_token:blocked.length||!candidate.blocks.length||!changed&&!previous?null:token};
  if(args.apply_token===undefined)return result;
  if(!result.apply_token||args.apply_token!==token)throw Error('生成预览已失效或存在阻挡，请重新预览');
  const draft=await designs.saveGenerated({previous,plan,label:plan.name+' · '+plugin.title,focus:candidate.focus,base_cells,changes,generator});
  return {...result,draft_id:draft.id,draft_revision:draft.revision,draft};
 }

 function installInto(catalog,manifest){
   if(Buffer.byteLength(JSON.stringify(manifest??null))>1048576)throw Error('插件包过大');
   const plugin=validateManifest(manifest);
   const index=catalog.plugins.findIndex(item=>item.id===plugin.id);
   if(index<0){
    if(catalog.plugins.length>=maxPackages)throw Error('已达工程插件数量上限');
    catalog.plugins.push(plugin);
    catalog.enabled[plugin.id]=false;
    return {installed:plugin.id};
   }
   const previous=catalog.plugins[index],order=compareVersions(previous.version,plugin.version);
   if(order<0)throw Error('插件已安装较新版本，如需回退请先从该工程卸载');
   if(order===0&&packageContent(plugin).ref.sha256!==(previous.reference??packageContent(previous).ref).sha256)
    throw Error('同版本的插件内容不同，请提高版本号后再安装');
   catalog.plugins[index]=plugin;
   return order===0?{reused:plugin.id}:{updated:plugin.id};
 }
 function change(name,args){
  const catalog=read();
  if(name==='install_workbench_plugin'||name==='install_workbench_plugins'){
   const batch=name==='install_workbench_plugins',manifests=batch?args.manifests:[args.manifest];
   if(!Array.isArray(manifests)||!manifests.length||manifests.length>maxPackages||Buffer.byteLength(JSON.stringify(manifests))>3*1024*1024)
    throw Error('单次安装的插件包总大小须在 3 MiB 以内');
   if(new Set(manifests.map(manifest=>manifest?.id)).size!==manifests.length)throw Error('同一次安装中包含重复的插件 ID');
   const results=manifests.map(manifest=>{
    try{return installInto(catalog,manifest);}
    catch(error){throw new Error((manifest?.id?manifest.id+' · ':'')+error.message,{cause:error});}
   });
   save(catalog);
   return {...(batch?{results}:results[0]),...status(catalog)};
  }
  if(name==='set_workbench_plugins_enabled'){
   const ids=args.plugin_ids;
   if(typeof args.enabled!=='boolean'||!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||
    ids.some(id=>!catalog.plugins.some(plugin=>plugin.id===id&&!plugin.error)))throw Error('批量操作包含无效或无法加载的插件');
   for(const id of ids)catalog.enabled[id]=args.enabled;
   save(catalog);
   return status(catalog);
  }
  if(name==='set_workbench_plugin_enabled'||name==='uninstall_workbench_plugin'){
   const index=catalog.plugins.findIndex(plugin=>plugin.id===args.plugin_id);
   if(index<0)throw Error('工坊未安装此插件');
   const before=capabilities(catalog);
   if(name==='uninstall_workbench_plugin'){
    catalog.plugins.splice(index,1);
    delete catalog.enabled[args.plugin_id];
   }else{
    if(typeof args.enabled!=='boolean')throw Error('插件启用状态无效');
    catalog.enabled[args.plugin_id]=args.enabled;
   }
   save(catalog);
   const updated=status(catalog);
   return {...updated,features_changed:Object.keys(before).some(id=>before[id]!==updated.extensions[id])};
  }
 }
 async function execute(name,args){
  if(PLUGIN_TOOLS.some(tool=>tool.name===name&&!tool.annotations?.readOnlyHint))
   return shared.write(()=>change(name,args));
  const catalog=read();
  if(name==='list_workbench_plugins')return status(catalog);
  const plugin=catalog.plugins.find(plugin=>agentPrefix+plugin.id===name&&['wall','stamp'].includes(plugin.kind)&&active(catalog,plugin));
  if(!plugin)throw Error('插件未启用或不存在');
  if(args.settings!==undefined&&!plain(args.settings)||args.draft_id!==undefined&&typeof args.draft_id!=='string'||
   args.plan_id!==undefined&&typeof args.plan_id!=='string'||args.apply_token!==undefined&&!/^[a-f0-9]{64}$/.test(args.apply_token))
   throw Error('插件调用参数无效');
  return generate(plugin,args);
 }
 function restoreLegacyProfile(profile){
  const old=upgradeCatalog(profile);
  shared.write(()=>{
   const installed=readStored(),ids=new Set(installed.plugins.map(p=>p.id));
   for(const item of old.plugins){
    if(ids.has(item.id))continue;
    installed.plugins.push(importLegacy(item,old.schema));
    installed.enabled[item.id]=false;
   }
   shared.save(installed);
  });
 }
 return {initialize:readStored,restoreLegacyProfile,runtime,execute};
}
