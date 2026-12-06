import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {validateBounds,callTool,TOOLS} from './creative-workbench.mjs';
import {mapService} from './map-service.mjs';
import {assetRoots,readRenderConfig,saveRenderSettings} from './render-packs.mjs';

test('exact inclusive regions cover negative coordinates and reject unsafe or excessive volume',()=>{
 assert.equal(validateBounds([-1,55,-1,16,75,16]),6804);
 assert.equal(validateBounds([0,-64,0,47,-1,47]),147456);
 for(const b of [[0,0,0,0,0],[1,0,0,0,0,0],[0,-65,0,0,0,0],[0,0,0,0,320,0],[0,0,0,1000,1000,1000],[0,0,0,.5,1,1],[0,0,0,NaN,1,1]])assert.throws(()=>validateBounds(b));
});
test('CLI and MCP reject unsupported tools and inputs before side effects',async()=>{
 await assert.rejects(callTool('arbitrary_shell',{}),/Unknown/);
 await assert.rejects(callTool('workbench_status',{path:'D:/'}),/Invalid/);
 await assert.rejects(callTool('load_region',{}),/Missing/);
 await assert.rejects(callTool('apply_blocks',{blocks:[],physics:'yes'}),/Unknown/);
 await assert.rejects(callTool('compact_storage',{remove_backups:'false'}),/boolean/);
 await assert.rejects(callTool('load_region',{bounds:[0,0,0,128,0,0]}),/128/);
 await assert.rejects(callTool('load_region',{bounds:[0,0,0,.5,0,0]}),/integer/);
});
test('capture tools expose images honestly and creative tools are declared mutating',()=>{
 assert.ok(TOOLS.find(t=>t.name==='capture_views').description.includes('not Minecraft-client screenshots'));
 for(const name of ['load_region','set_selection','capture_views','export_draft'])assert.notEqual(TOOLS.find(t=>t.name===name).annotations?.readOnlyHint,true);
 for(const name of ['start_server','stop_server','apply_blocks','apply_draft','undo_edit'])assert.equal(TOOLS.some(t=>t.name===name),false);
 for(const name of ['capture_map','capture_world_scene','capture_views','capture_current_view']){
  assert.equal(TOOLS.find(t=>t.name===name).inputSchema.properties.include_image.type,'boolean');
 }
});

test('scene MCP tools validate camera geometry and forward only supplied lighting preferences',async()=>{
 const maps=mapService({root:'.',desktopRequest:async request=>request});
 const pose={position:[0,75,0],target:[10,75,0],mode:'free',expected_view_id:'bridge-view'};
 assert.deepEqual(await maps.execute('set_scene_camera',pose),{kind:'scene_camera',...pose});
 await assert.rejects(maps.execute('set_scene_camera',{...pose,target:pose.position}),/相机位置/);
 await assert.rejects(maps.execute('set_scene_camera',{...pose,mode:'map'}),/相机模式/);
 assert.deepEqual(await maps.execute('get_scene_lighting',{}),{kind:'scene_lighting'});
 assert.deepEqual(await maps.execute('set_scene_lighting',{day_time:null,night_vision:false}),
  {kind:'scene_lighting',lighting:{manual:null,night_vision:false}});
 assert.deepEqual(await maps.execute('set_scene_lighting',{low_power:true}),{kind:'scene_lighting',lighting:{low_power:true}});
 await assert.rejects(maps.execute('set_scene_lighting',{day_time:24000}),/预览时间/);
 await assert.rejects(maps.execute('set_scene_lighting',{night_vision:'false'}),/boolean/);
 await assert.rejects(maps.execute('set_scene_lighting',{low_power:1}),/boolean/);
});

test('render selection updates preserve the independent resource stack and shader selection',t=>{
 const assets=fs.mkdtempSync(path.join(os.tmpdir(),'terraweave-pack-settings-'));
 t.after(()=>fs.rmSync(assets,{recursive:true,force:true}));
 for(const name of ['base','overlay'])fs.mkdirSync(path.join(assets,'resourcepacks',name,'assets'),{recursive:true});
 const file=path.join(assets,'render-settings.json');
 fs.writeFileSync(file,JSON.stringify({shader:'temporarily-missing.zip',pack_order:[],roots:[]}));
 const selected=saveRenderSettings(assets,{pack_order:['base','overlay']},'1.20.1');
 assert.equal(selected.configured_shader,'temporarily-missing.zip');
 assert.equal(selected.shader,'off');
 assert.deepEqual(assetRoots(assets),['overlay','base'].map(name=>path.join(assets,'resourcepacks',name,'assets')));
 const updated=saveRenderSettings(assets,{shader:'off'},'1.20.1');
 assert.deepEqual(updated.pack_order,['base','overlay']);
 assert.throws(()=>saveRenderSettings(assets,{pack_order:null},'1.20.1'),/材质包/);
 assert.throws(()=>saveRenderSettings(assets,{shader:'temporarily-missing.zip'},'1.20.1'),/光影/);
});

test('project render configurations inherit legacy selections and save independently',t=>{
 const sandbox=fs.mkdtempSync(path.join(os.tmpdir(),'terraweave-project-packs-'));
 t.after(()=>fs.rmSync(sandbox,{recursive:true,force:true}));
 const assets=path.join(sandbox,'assets'),one=path.join(sandbox,'one'),two=path.join(sandbox,'two');
 const overlay=path.join(assets,'resourcepacks','overlay','assets');
 fs.mkdirSync(overlay,{recursive:true});
 const legacy={pack_order:['overlay'],roots:['resourcepacks/overlay/assets'],shader:'missing.zip'};
 const legacyFile=path.join(assets,'render-settings.json');
 fs.writeFileSync(legacyFile,JSON.stringify(legacy));
 assert.deepEqual(readRenderConfig(assets,one),legacy);
 assert.deepEqual(readRenderConfig(assets,two),legacy);
 saveRenderSettings(assets,{pack_order:[],shader:'off'},'1.20.1',one);
 assert.deepEqual(readRenderConfig(assets,one),{pack_order:[],roots:[],shader:'off'});
 assert.deepEqual(readRenderConfig(assets,two),legacy);
 saveRenderSettings(assets,{shader:'off'},'1.20.1',two);
 assert.deepEqual(assetRoots(assets,one),[]);
 assert.deepEqual(assetRoots(assets,two),[fs.realpathSync(overlay)]);
 assert.deepEqual(JSON.parse(fs.readFileSync(legacyFile,'utf8')),legacy);
});

test('live map view saves only the acknowledged view and scene options stay scoped to their view',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'terraweave-map-view-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const view={x:12,z:-6,scale:2,rotation:-30,slice_y:60},request=[];
 let acknowledge=false;
 const maps=mapService({root,desktopRequest:async data=>{
  request.push(data);
  return data.kind==='map'?acknowledge?{view:data.view,desktop_acknowledged:true}:{cancelled:true}:data;
 }});
 assert.deepEqual(await maps.execute('set_map_view',{view}),{cancelled:true});
 const settings=path.join(root,'map-view.json');
 assert.equal(fs.existsSync(settings),false);
 acknowledge=true;
 const displayed=await maps.execute('set_map_view',{view});
 assert.deepEqual(displayed.view,{...view,rotation:330});
 assert.deepEqual(JSON.parse(fs.readFileSync(settings,'utf8')),displayed.view);
 assert.deepEqual(await maps.execute('set_scene_options',{show_plans:true,min_y:20,expected_view_id:'local-view'}),
  {kind:'scene_options',options:{show_plans:true,min_y:20},expected_view_id:'local-view'});
 await assert.rejects(maps.execute('set_scene_options',{display_mode:'unknown'}),/无效/);
 await assert.rejects(maps.execute('set_scene_options',{show_grid:1}),/无效/);
 assert.equal(request.length,3);
});
