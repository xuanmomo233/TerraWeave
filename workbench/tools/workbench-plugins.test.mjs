import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFile,spawnSync} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {generateWall} from './wall-generator.mjs';
import {pluginStateFile,workbenchPlugins} from './workbench-plugins.mjs';
import {sharedPluginLibrary} from './shared-plugin-library.mjs';
import {pluginPackageStore,pluginProfileSchema} from './plugin-package-store.mjs';
import {activateModAdapters} from './mod-render-runtime.mjs';
import {modAdapter} from '../mod-render-adapters.js';

const plan={id:'wall',name:'北墙',type:'route',points:[[0,0],[29,0],[29,9]]};
const road={id:'road',type:'route',width:4,points:[[10,-8],[10,8]]};
const surface=()=>({y:64,state:'minecraft:grass_block'});
const settings={height:7,tower_spacing:18,trial_length:24,gate_at:-1};
const wallPreset={schema:1,id:'example_wall',title:'城墙测试插件',description:'测试用户安装的城墙预设',kind:'wall',
 palette:{foundation:'minecraft:cobblestone',wall:'minecraft:stone_bricks',pier:'minecraft:polished_andesite',coping:'minecraft:stone_bricks'}};
const tool='plugin_generate_example_wall';

test('a trial keeps five road columns and four vertical blocks free through the wall',()=>{
 const result=generateWall({plan,plans:[road],settings,surface});
 assert.equal(result.blocked.length,0);
 assert.deepEqual(result.summary.gate,[10,64,0]);
 assert.equal(result.summary.gate_width,5);
 assert.equal(result.summary.route_cells,24);
 const states=new Map(result.blocks.map(b=>[[b.x,b.y,b.z].join(','),b.state]));
 for(let x=8;x<=12;x++)for(let z=-1;z<=1;z++)for(let y=65;y<=68;y++)
  assert.equal(states.get([x,y,z].join(',')),'minecraft:air');
 assert.equal(states.get('10,69,0'),'minecraft:stone_bricks');
 assert.equal(states.get('7,73,0'),'minecraft:stone_bricks');
});

function fixture(t,legacyWorld=true,primary){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'terraweave-plugin-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const saved=new Map(),drafts=new Map();
 const plugins=workbenchPlugins({
  root,legacyWorld,shared:sharedPluginLibrary(primary??root),
  planning:{object:()=>({plan,state:{world_uuid:'world',revision:1,objects:[plan,road]}})},
  world:()=>({world_uuid:'world',minecraft:'1.20.1',revision:1,bounds:[-100,-64,-100,100,319,100],
   surface,block:(x,y,z)=>saved.get([x,y,z].join(','))??(y<=64?'minecraft:grass_block':'minecraft:air')}),
  normalizeState:state=>state,
  designs:{readDraft:id=>drafts.get(id),saveGenerated({previous,...value}){
   const draft={...value,id:previous?.id??'draft',plan_id:plan.id,world_uuid:'world',revision:(previous?.revision??0)+1};
   drafts.set(draft.id,draft);
   return draft;
  }},
 });
 return {root,plugins,saved,drafts};
}

test('one mod adapter per package, with independent activation across projects',async t=>{
 const first=fixture(t,false),second=fixture(t,false,first.root);
 const manifest=id=>({schema:1,kind:'mod_render',id:'mod_'+id,namespaces:[id],title:id,description:id,
  server:'export const hooks={blockEntity:()=>({kind:'+JSON.stringify(id)+'})}'});
 const invalid={...manifest('one'),namespaces:['one','two']};
 await assert.rejects(first.plugins.execute('install_workbench_plugin',{manifest:invalid}),/唯一 Minecraft 模组 ID/);
 await assert.rejects(first.plugins.execute('install_workbench_plugins',{manifests:[manifest('two'),invalid]}),/唯一 Minecraft 模组 ID/);
 assert.deepEqual((await first.plugins.execute('list_workbench_plugins',{})).plugins,[]);
 const {results}=await first.plugins.execute('install_workbench_plugins',{manifests:[manifest('one'),manifest('two')]});
 assert.deepEqual(results,[{installed:'mod_one'},{installed:'mod_two'}]);
 await activateModAdapters(first.plugins.runtime().render);
 assert.equal(modAdapter('one:block'),undefined);
 await assert.rejects(first.plugins.execute('set_workbench_plugins_enabled',{plugin_ids:['mod_one','mod_absent'],enabled:true}),/批量操作/);
 assert.deepEqual(first.plugins.runtime().render,[]);
 await first.plugins.execute('set_workbench_plugins_enabled',{plugin_ids:['mod_one','mod_two'],enabled:true});
 await activateModAdapters(second.plugins.runtime().render);
 assert.deepEqual(modAdapter('one:block').blockEntity(),{kind:'one'});
 assert.deepEqual(modAdapter('two:block').blockEntity(),{kind:'two'});
 await second.plugins.execute('set_workbench_plugin_enabled',{plugin_id:'mod_one',enabled:false});
 await activateModAdapters(first.plugins.runtime().render);
 assert.equal(modAdapter('one:block'),undefined);
 assert.deepEqual(modAdapter('two:block').blockEntity(),{kind:'two'});
 await second.plugins.execute('uninstall_workbench_plugin',{plugin_id:'mod_two'});
 await activateModAdapters(first.plugins.runtime().render);
 assert.equal(modAdapter('two:block'),undefined);
});

test('clean desktop profiles stay minimal and legacy profiles keep their tools until explicitly disabled',async t=>{
 const fresh=fixture(t,false);
 for(const name of ['regions','snapshots','captures'])fs.mkdirSync(path.join(fresh.root,name));
 assert.deepEqual(fresh.plugins.runtime().extensions,{model_library:false,building_templates:false});
 assert.deepEqual(fresh.plugins.runtime({includeTools:true}).tools,[]);
 assert.deepEqual((await fresh.plugins.execute('list_workbench_plugins',{})).plugins,[]);
 await assert.rejects(fresh.plugins.execute('set_workbench_plugin_enabled',{plugin_id:'model_library',enabled:true}),/未安装/);
 const manifest=JSON.parse(fs.readFileSync(new URL('../plugins/model-library.twplugin.json',import.meta.url),'utf8'));
 await fresh.plugins.execute('install_workbench_plugin',{manifest});
 assert.equal(fresh.plugins.runtime().extensions.model_library,false);
 await fresh.plugins.execute('set_workbench_plugin_enabled',{plugin_id:'model_library',enabled:true});
 assert.equal(fresh.plugins.runtime().extensions.model_library,true);
 assert.equal(fresh.plugins.runtime().extensions.building_templates,false);
 const old=fixture(t),original={schema:1,plugins:[{...wallPreset,id:'terrain_wall'}],enabled:{terrain_wall:true,iris_shaders:false}};
 fs.writeFileSync(path.join(old.root,pluginStateFile),JSON.stringify(original));
 assert.deepEqual(old.plugins.runtime().extensions,{model_library:true,building_templates:true});
 assert.ok(!(await old.plugins.execute('list_workbench_plugins',{})).plugins.some(plugin=>plugin.id==='terrain_wall'));
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(old.root,pluginStateFile),'utf8')),original);
 await old.plugins.execute('set_workbench_plugin_enabled',{plugin_id:'building_templates',enabled:false});
 assert.deepEqual(old.plugins.runtime().extensions,{model_library:true,building_templates:false});
 await old.plugins.execute('uninstall_workbench_plugin',{plugin_id:'model_library'});
 assert.equal(old.plugins.runtime().extensions.model_library,false);
 assert.ok(!(await old.plugins.execute('list_workbench_plugins',{})).plugins.some(plugin=>plugin.id==='model_library'));
});

test('a damaged plugin profile leaves core MCP tools available without rewriting the file',t=>{
 const {root}=fixture(t);
 const profile=path.join(root,pluginStateFile),damaged='{"schema":2,';
 fs.writeFileSync(profile,damaged);
 const runner=fileURLToPath(new URL('./creative-workbench.mjs',import.meta.url));
 const requests=[
  {id:1,method:'initialize'},
  {id:2,method:'tools/list'},
  {id:3,method:'tools/call',params:{name:'planning_state'}},
  {id:4,method:'tools/call',params:{name:'list_workbench_plugins'}},
 ].map(request=>JSON.stringify({jsonrpc:'2.0',...request})).join('\n')+'\n';
 const result=spawnSync(process.execPath,[runner,'--stdio'],{encoding:'utf8',input:requests,timeout:8000,
  env:{...process.env,TERRAWEAVE_STATE:root,TERRAWEAVE_PRIMARY_STATE:root,TERRAWEAVE_WORLD:''}});
 assert.equal(result.status,0,result.stderr);
 const [init,listing,planning,plugins]=result.stdout.trim().split('\n').map(line=>JSON.parse(line).result);
 assert.ok(init.protocolVersion);
 assert.ok(listing.tools.some(tool=>tool.name==='save_plan'));
 for(const name of ['set_shader_pack','set_resource_packs','offline_iris_inputs'])
  assert.ok(listing.tools.some(tool=>tool.name===name));
 assert.ok(!listing.tools.some(tool=>tool.name==='import_bbmodel'));
 assert.equal(planning.isError,false);
 assert.equal(plugins.isError,true);
 assert.match(plugins.content[0].text,/workbench-plugins.json/);
 assert.equal(fs.readFileSync(profile,'utf8'),damaged);
});

test('the built-in Agent discovers active generators, importer capabilities and registered plugin tools',async t=>{
 const {root,plugins}=fixture(t,false);
 const packages=['building-templates','layout-example','build-design'].map(name=>
  JSON.parse(fs.readFileSync(new URL('../plugins/'+name+'.twplugin.json',import.meta.url))));
 packages.push(wallPreset);
 for(const manifest of packages)await plugins.execute('install_workbench_plugin',{manifest});
 const optional=[tool,'import_building_template','layout_example_formats','recommend_build_sites',
  'sample_world_surface','review_draft','review_draft_junctions','read_build_design_guide'];
 const design=packages.find(item=>item.id==='build_design');
 const designRevision=createHash('sha256').update(JSON.stringify([design.version,design.api_version,design.source])).digest('hex');
 const inspect=(forAgent=true,workflow,codexTools=false)=>{
  const requests=[{method:'tools/list'},...['compact_storage',tool,'import_building_template'].map(name=>
   ({method:'tools/call',params:{name}})),
   {method:'tools/call',params:{name:'sample_world_surface',arguments:{points:[]}}},
   {method:'tools/call',params:{name:'read_build_design_guide',arguments:{file:'SKILL.md'}}}];
  const command=[fileURLToPath(new URL('./creative-workbench.mjs',import.meta.url)),'--stdio'];
  if(forAgent)command.push('--agent-tools');
  if(workflow)command.push('--agent-workflow=build_design:'+workflow+'@'+designRevision);
  if(codexTools)command.push('--codex-workbench-tools');
  const result=spawnSync(process.execPath,command,{
   encoding:'utf8',timeout:12000,input:requests.map((request,i)=>JSON.stringify({jsonrpc:'2.0',id:i+1,...request})).join('\n')+'\n',
   env:{...process.env,TERRAWEAVE_STATE:root,TERRAWEAVE_PRIMARY_STATE:root,TERRAWEAVE_WORLD:''}
  });
  assert.equal(result.status,0,result.stderr);
  return result.stdout.trim().split('\n').map(line=>{const message=JSON.parse(line);return message.result??message.error;});
 };
 let [listing,admin]=inspect();
 let names=listing.tools.map(tool=>tool.name);
 assert.ok(names.includes('create_draft'));
 assert.equal(listing.tools.find(tool=>tool.name==='create_draft').inputSchema.properties.bridge_axis,undefined);
 assert.ok(!names.includes('compact_storage'));
 assert.match(admin.content[0].text,/未开放/);
 for(const name of optional)assert.ok(!names.includes(name),name);
 for(const {id} of packages)await plugins.execute('set_workbench_plugin_enabled',{plugin_id:id,enabled:true});
 const [active,,,,samples,guide]=inspect();
 listing=active;
 names=listing.tools.map(tool=>tool.name);
 for(const name of optional)assert.ok(names.includes(name),name);
 assert.equal(samples.isError,true);
 assert.match(samples.content[0].text,/1–24/);
 assert.match(JSON.parse(guide.content[0].text).content,/name: terraweave-build-design/);
 assert.ok(listing.tools.find(tool=>tool.name==='create_draft').inputSchema.properties.bridge_axis);
 assert.ok(listing.tools.find(tool=>tool.name==='create_draft').inputSchema.properties.component_checks);
 const [mcpListing,,,,,mcpGuide]=inspect(false);
 assert.match(JSON.parse(mcpGuide.content[0].text).content,/name: terraweave-build-design/);
 assert.ok(mcpListing.tools.find(tool=>tool.name==='create_draft').inputSchema.properties.bridge_axis);
 for(const name of optional.slice(3))assert.ok(mcpListing.tools.some(tool=>tool.name===name),name);
 const [site,,,,siteSamples,siteGuide]=inspect(true,'site');
 const siteNames=site.tools.map(tool=>tool.name);
 for(const name of ['recommend_build_sites','sample_world_surface','read_build_design_guide'])assert.ok(siteNames.includes(name),name);
 for(const name of ['create_draft','edit_draft','review_draft'])assert.ok(!siteNames.includes(name),name);
 assert.match(siteSamples.content[0].text,/1–24/);
 assert.match(JSON.parse(siteGuide.content[0].text).content,/name: terraweave-build-design/);
 const [trial]=inspect(true,'trial');
 assert.ok(trial.tools.find(tool=>tool.name==='create_draft').inputSchema.properties.bridge_axis);
 const [codex,codexAdmin,,,,codexGuide]=inspect(true,undefined,true);
 for(const name of optional)assert.ok(codex.tools.some(tool=>tool.name===name),name);
 assert.match(JSON.parse(codexGuide.content[0].text).content,/name: terraweave-build-design/);
 assert.match(codexAdmin.content[0].text,/未开放/);
 assert.match(listing.tools.find(tool=>tool.name==='import_building_template').description,/\.schem\b/);
 for(const {id} of packages)await plugins.execute('set_workbench_plugin_enabled',{plugin_id:id,enabled:false});
 const [after,,wall,template,disabledSamples,disabledGuide]=inspect();
 assert.ok(!after.tools.some(tool=>optional.includes(tool.name)));
 assert.equal(disabledSamples.isError,true);
 assert.equal(disabledGuide.isError,true);
 assert.equal(wall.isError,true);
 assert.equal(template.isError,true);
 const [stale]=inspect(true,'site');
 assert.match(stale.message,/工作流已停用或变更/);
});

test('external code tools accept optional schema fields and register template formats by project',t=>{
 const {root}=fixture(t,false);
 const source=`export function activate(api){
  api.registerTool({name:'layout_ping',description:'Run an external command',inputSchema:{type:'object'}},()=>({ok:true}));
  api.registerImporter(['.twlayout'],()=>({blocks:[]}));
 }`;
 const manifest={schema:1,id:'layout',title:'布局',description:'外部格式',kind:'code',source};
 const messages=[
  ['install_workbench_plugin',{manifest}],
  ['set_workbench_plugin_enabled',{plugin_id:'layout',enabled:true}],
  ['layout_ping',{}],
  ['ui_snapshot',{}],
  ['uninstall_workbench_plugin',{plugin_id:'layout'}],
  ['ui_snapshot',{}],
  ['layout_ping',{}],
 ].map(([name,args],index)=>({jsonrpc:'2.0',id:index+1,method:'tools/call',params:{name,arguments:args}}));
 const runner=fileURLToPath(new URL('./creative-workbench.mjs',import.meta.url));
 const result=spawnSync(process.execPath,[runner,'--stdio'],{encoding:'utf8',
  input:messages.map(message=>JSON.stringify(message)).join('\n')+'\n',timeout:12000,
  env:{...process.env,TERRAWEAVE_STATE:root,TERRAWEAVE_PRIMARY_STATE:root,TERRAWEAVE_WORLD:''}});
 assert.equal(result.status,0,result.stderr);
 const responses=result.stdout.trim().split('\n').map(line=>JSON.parse(line).result);
 const payload=response=>JSON.parse(response.content[0].text);
 assert.deepEqual(payload(responses[2]),{ok:true});
 assert.deepEqual(payload(responses[3]).template_formats,['.twlayout']);
 assert.deepEqual(payload(responses[5]).template_formats,[]);
 assert.equal(responses[6].isError,true);
});

test('installed data plugins are inactive until enabled and expose their own tools',async t=>{
 const {plugins}=fixture(t);
 const manifest={schema:1,id:'corner',title:'转角样板',description:'放置试样',kind:'stamp',
  blocks:[{x:0,y:0,z:0,state:'minecraft:stone_bricks'}]};
 await plugins.execute('install_workbench_plugin',{manifest});
 assert.ok(!plugins.runtime({includeTools:true}).tools.some(v=>v.name==='plugin_generate_corner'));
 await plugins.execute('set_workbench_plugin_enabled',{plugin_id:manifest.id,enabled:true});
 assert.ok(plugins.runtime({includeTools:true}).tools.some(v=>v.name==='plugin_generate_corner'));
 await assert.rejects(plugins.execute('install_workbench_plugin',{manifest:{...manifest,id:'extra',script:'foo'}}),/未支持/);
 await plugins.execute('uninstall_workbench_plugin',{plugin_id:manifest.id});
 assert.ok(!plugins.runtime({includeTools:true}).tools.some(v=>v.name==='plugin_generate_corner'));
 await plugins.execute('install_workbench_plugin',{manifest});
 assert.ok(!plugins.runtime({includeTools:true}).tools.some(v=>v.name==='plugin_generate_corner'));
});

test('all projects share installation, upgrades, activation and uninstall',async t=>{
 const primary=fs.mkdtempSync(path.join(os.tmpdir(),'terraweave-shared-'));
 t.after(()=>fs.rmSync(primary,{recursive:true,force:true}));
 const first=fixture(t,false,primary).plugins,second=fixture(t,false,primary).plugins;
 const manifest={schema:1,id:'example',title:'示例',description:'安装记录',kind:'code',version:'1.0.0',source:'export function activate() {}'};
 const install=(host,value)=>host.execute('install_workbench_plugin',{manifest:value});
 await install(first,manifest);
 assert.equal((await second.execute('list_workbench_plugins',{})).plugins[0].enabled,false);
 await second.execute('set_workbench_plugin_enabled',{plugin_id:'example',enabled:true});
 assert.equal(first.runtime().code[0].version,'1.0.0');
 await install(first,{...manifest,version:'1.1.0'});
 assert.equal(second.runtime().code[0].version,'1.1.0');
 await assert.rejects(install(second,manifest),/较新版本/);
 await assert.rejects(install(second,{...manifest,version:'1.1.0',source:'different'}),/同版本/);
 await first.execute('set_workbench_plugin_enabled',{plugin_id:'example',enabled:false});
 assert.equal(second.runtime().code.length,0);
 await second.execute('uninstall_workbench_plugin',{plugin_id:'example'});
 assert.equal((await first.execute('list_workbench_plugins',{})).plugins.length,0);
});

test('migration merges hidden projects and old package references only once',async t=>{
 const {root,plugins}=fixture(t,false),id='11111111-2222-3333-4444-555555555555';
 const project=path.join(root,'projects',id);fs.mkdirSync(project,{recursive:true});
 fs.writeFileSync(path.join(project,'project.json'),JSON.stringify({schema:1,id,name:'旧工程',hidden:true}));
 const manifest={schema:1,id:'old_layout',title:'旧插件',description:'旧版内联安装记录',kind:'code',version:'1.0.0',source:'export function activate() {}'};
 const raw=JSON.stringify({schema:2,plugins:[manifest],enabled:{old_layout:true}});
 fs.writeFileSync(path.join(root,pluginStateFile),raw);
 const ref=pluginPackageStore(path.join(root,'extension-packages')).install({...manifest,version:'1.1.0'});
 fs.writeFileSync(path.join(project,pluginStateFile),JSON.stringify({schema:pluginProfileSchema,plugins:[ref],enabled:{old_layout:false}}));
 assert.equal(plugins.runtime().code[0].version,'1.1.0');
 assert.equal(fs.readFileSync(path.join(root,pluginStateFile),'utf8'),raw);
 await plugins.execute('uninstall_workbench_plugin',{plugin_id:manifest.id});
 assert.deepEqual((await fixture(t,false,root).plugins.execute('list_workbench_plugins',{})).plugins,[]);
});

test('independent project processes can concurrently install and toggle the same global catalog',async t=>{
 const {root}=fixture(t,false);
 const ids=['11111111-2222-3333-4444-555555555555','22222222-2222-3333-4444-555555555555'];
 const roots=ids.map(id=>{
  const dir=path.join(root,'projects',id);fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'project.json'),JSON.stringify({schema:1,id,name:id}));
  fs.writeFileSync(path.join(dir,pluginStateFile),JSON.stringify({schema:3,plugins:[],enabled:{}}));return dir;
 });
 const module=new URL('./creative-workbench.mjs',import.meta.url).href;
 const invoke=async(index,tool,args={})=>{
  const code="const {callTool}=await import(process.argv[1]);console.log(JSON.stringify(await callTool(process.argv[2],JSON.parse(process.argv[3]),{origin:'desktop'})))";
  const {stdout}=await promisify(execFile)(process.execPath,['--input-type=module','-e',code,module,tool,JSON.stringify(args)],{
   env:{...process.env,TERRAWEAVE_PRIMARY_STATE:root,TERRAWEAVE_STATE:roots[index],TERRAWEAVE_WORLD:''}});
  return JSON.parse(stdout);
 };
 const manifests=['alpha','beta'].map(id=>({schema:1,id,title:id,description:'跨工程测试',kind:'stamp',version:'1.0.0',blocks:[{x:0,y:0,z:0,state:'minecraft:stone'}]}));
 await Promise.all(manifests.map((manifest,index)=>invoke(index,'install_workbench_plugin',{manifest})));
 await Promise.all(manifests.map(({id},index)=>invoke(index,'set_workbench_plugin_enabled',{plugin_id:id,enabled:true})));
 const list=async index=>(await invoke(index,'list_workbench_plugins')).plugins.map(p=>[p.id,p.enabled]).sort();
 assert.deepEqual(await list(0),[['alpha',true],['beta',true]]);assert.deepEqual(await list(1),await list(0));
 await invoke(1,'set_workbench_plugin_enabled',{plugin_id:'alpha',enabled:false});await invoke(0,'uninstall_workbench_plugin',{plugin_id:'beta'});
 assert.deepEqual(await list(1),[['alpha',false]]);
});
test('regeneration retains manual edits, rejects stale previews and stops at saved obstacles',async t=>{
 const {plugins,saved,drafts}=fixture(t);
 await plugins.execute('install_workbench_plugin',{manifest:wallPreset});
 await plugins.execute('set_workbench_plugin_enabled',{plugin_id:wallPreset.id,enabled:true});
 const trial=await plugins.execute(tool,{plan_id:plan.id,settings});
 assert.ok(trial.apply_token);
 assert.equal(drafts.size,0);
 const created=await plugins.execute(tool,{plan_id:plan.id,settings,apply_token:trial.apply_token});
 const draft=drafts.get(created.draft_id);
 const manual=Object.keys(draft.changes).find(key=>draft.changes[key]==='minecraft:stone_bricks');
 const updated={draft_id:draft.id,settings:{height:8,trial_length:0}};
 const stale=await plugins.execute(tool,updated);
 draft.changes[manual]='minecraft:bricks';
 draft.revision++;
 await assert.rejects(plugins.execute(tool,{...updated,apply_token:stale.apply_token}),/已失效/);
 const preview=await plugins.execute(tool,updated);
 assert.ok(preview.manual_conflicts.examples.some(issue=>issue.coordinate.join(',')===manual));
 saved.set('28,66,0','minecraft:chest');
 const blocked=await plugins.execute(tool,updated);
 assert.ok(blocked.blocked.examples.some(issue=>issue.coordinate.join(',')==='28,66,0'));
 assert.equal(blocked.apply_token,null);
 saved.clear();
 const applied=await plugins.execute(tool,{...updated,apply_token:preview.apply_token});
 assert.equal(applied.draft.changes[manual],'minecraft:bricks');
 await plugins.execute('set_workbench_plugin_enabled',{plugin_id:wallPreset.id,enabled:false});
 await assert.rejects(plugins.execute(tool,updated),/未启用/);
 assert.equal(drafts.get(draft.id).changes[manual],'minecraft:bricks');
});
