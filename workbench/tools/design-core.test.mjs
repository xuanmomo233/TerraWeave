import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {diffChanges,editOverlay,draftApplyPlan,historyActions,advanceHistory,draftPatch,replayDraftPatch} from './design-core.mjs';
import {makeIndex,cellsInChunk} from '../chunk-index.js';
import {designService} from './design-service.mjs';
import {documentKey} from '../editor-state.js';

const base={bounds:[-1,0,0,1,0,0],blocks:{'-1,0,0':'minecraft:air','0,0,0':'minecraft:stone','1,0,0':'minecraft:glass'}};
function testStorage(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'terraweave-draft-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 return {
  folder:name=>{const dir=path.join(root,name);fs.mkdirSync(dir,{recursive:true});return dir;},
  read:file=>JSON.parse(fs.readFileSync(file,'utf8')),
  atomic:(file,data)=>fs.writeFileSync(file,JSON.stringify(data))
 };
}
test('draft list reuses diffs and follows visibility, replaced files and deleted drafts',async t=>{
 const storage=testStorage(t),filename=path.join(storage.folder('drafts'),'roof.json');
 const layer={id:'layer',visible:true},plans={layers:[layer],objects:[{id:'plan',layer_id:'layer'}]};
 let reads=0;
 const service=designService({...storage,planning:{read:()=>plans},readRegionMetadata:()=>({bounds:base.bounds}),
  read:file=>{reads++;return storage.read(file);}});
 const draft={schema:2,id:'roof',plan_id:'plan',base_region_id:'base',base_cells:base.blocks,
  changes:{'0,0,0':'minecraft:glass'},created_at:'2026-01-01',revision:1,label:'屋顶'};
 storage.atomic(filename,draft);
 const list=()=>service.execute('list_drafts',{});
 assert.equal((await list())[0].changed_positions,1);
 layer.visible=false;
 assert.equal((await list())[0].design_visible,false);assert.equal(reads,1);
 storage.atomic(filename+'.new',{...draft,label:'新屋顶',revision:2,changes:{}});
 fs.renameSync(filename+'.new',filename);
 const [updated]=await list();assert.equal(updated.label,'新屋顶');assert.equal(updated.changed_positions,0);assert.equal(reads,2);
 fs.unlinkSync(filename);assert.deepEqual(await list(),[]);
});
test('draft junction review distinguishes a false slab support from an intentional half step',async t=>{
 const storage=testStorage(t),top='minecraft:stone_slab[type=top,waterlogged=false]',bottom='minecraft:stone_slab[type=bottom,waterlogged=false]';
 const file=path.join(storage.folder('drafts'),'roof.json');
 storage.atomic(file,{id:'roof',world_uuid:'world-test',revision:7,base_region_id:'base',
  changes:{'0,64,0':top,'1,64,0':bottom,'2,64,0':'minecraft:stone'}});
 const stored=fs.readFileSync(file,'utf8');
 const service=designService({...storage,readRegionMetadata:()=>({minecraft:'1.20.1'}),
  readSavedPositions:(world,keys,options)=>{
   assert.equal(world,'world-test');
   assert.equal(options.allowUnknown,true);
   return Object.fromEntries(keys.filter(key=>key!=='3,64,0').map(key=>[key,'minecraft:stone']));
  }});
 const args={draft_id:'roof',draft_revision:7,checks:[
  {kind:'support',a:[0,63,0],b:[0,64,0]},
  {kind:'half_step',a:[0,64,0],b:[1,64,0]},
  {kind:'level',a:[1,64,0],b:[2,64,0]},
  {kind:'level',a:[2,64,0],b:[3,64,0]},
 ]};
 const report=await service.execute('review_draft_junctions',args);
 assert.equal(report.passed,false);
 assert.deepEqual(report.findings.map(item=>[item.status,item.actual]),[['fail',.5],['pass',-.5],['fail',.5],['unknown',undefined]]);
 assert.equal(report.findings[0].b.state,top);
 assert.equal(fs.readFileSync(file,'utf8'),stored);
 await assert.rejects(service.execute('review_draft_junctions',{...args,draft_revision:6}),/修订已变化/);
});
test('草稿验收同时检查原有门洞规格和本次楼梯及平台净空',async t=>{
 const storage=testStorage(t),id='entry',air='minecraft:air',stone='minecraft:stone';
 const file=path.join(storage.folder('drafts'),id+'.json');
 const clearance=(role,origin,length)=>({
  name:role,instances:[{origin,facing:'east'}],
  checks:[{role,from:[0,0,0],to:[length-1,1,2],allow:[air]}]
 });
 const door=clearance('门洞',[3,65,0],1);
 const stairs=clearance('楼梯踏面',[5,66,0],1);
 const landing=clearance('平台及出口',[7,66,0],3);
 function block(x,y,z){
  if(x<0||x>9||z<0||z>2)return air;
  if(x<5)return y===64?stone:air;
  if(y!==65)return air;
  return x===5?'minecraft:stone_slab[type=bottom,waterlogged=false]':stone;
 }
 const record={id,revision:1,world_uuid:'test-world',base_region_id:'base',component_checks:[door],
  changes:{'3,65,0':stone,'5,66,2':stone,'8,66,2':stone}};
 storage.atomic(file,record);
 const service=designService({...storage,readRegionMetadata:()=>({minecraft:'1.20.1'}),
  reviewWorld:()=>({revision:'world-r1',block})});
 const args={draft_id:id,draft_revision:1,lighting:false,component_checks:[stairs,landing],
  walk_start:[0,65,1],walk_targets:[[9,66,1]]};
 const result=await service.execute('review_draft',args);
 assert.equal(result.passed,false);
 assert.equal(result.walk[0].status,'reachable');
 assert.deepEqual(result.components,{instances:3,cells:30,errors:3,unknown:0});
 assert.deepEqual(result.findings.filter(f=>f.rule==='component').map(f=>f.position),
  [[3,65,0],[5,66,2],[8,66,2]]);
 assert.deepEqual(storage.read(file),record);

 storage.atomic(file,{...record,revision:2,changes:{}});
 await assert.rejects(service.execute('review_draft',args),/修订已变化/);
 const repaired=await service.execute('review_draft',{...args,draft_revision:2});
 assert.equal(repaired.passed,true);
 assert.equal(repaired.components.errors,0);
});
test('bundled draft edits display the saved revision and preserve it when preview fails',async t=>{
 const rendered=[],scope={...base,uuid:'world-test'};
 const region={id:'base',world_uuid:scope.uuid,snapshot_id:'base-hash',snapshot_hash:'base-hash',bounds:scope.bounds,source:'live_paper_main_thread',label:'基础区域'};
 let writes=0,failDisplay=false,current=region;
 const service=designService({
  ...testStorage(t),
  readRegion:()=>({region,snapshot:scope}),readRegionMetadata:()=>region,currentRegion:()=>current,
  planning:{read:()=>({objects:[],layers:[]})},
  saveSnapshot:()=>{writes++;return {snapshot_id:'draft-hash',snapshot_hash:'draft-hash'};},
  savePreview:()=>{},
  displayRegion:(r,_kind,_navigation,snapshot,expected)=>{
   if(failDisplay)throw Error('预览连接中断');
   rendered.push({region:r,snapshot,expected});
   return r;
  },
  validateEdits:()=>{},normalizeState:state=>state,
  readSavedPositions:()=>{throw Error('Existing region baselines are already pinned');}
 });
 const d=await service.execute('create_draft',{region_id:'base'}),draft_id=d.id;
 const blocks=[{x:-1,y:0,z:0,state:'minecraft:oak_planks'}];
 await assert.rejects(service.execute('edit_draft',{draft_id,blocks,preview:{mode:'invalid'}}),/Unknown draft view/);
 assert.equal((await service.execute('inspect_draft',{draft_id})).draft.revision,1);
 const edited=await service.execute('edit_draft',{draft_id,blocks,preview:{mode:'diff'}});
 assert.equal(edited.preview.draft_revision,edited.revision);
 assert.equal(rendered.at(-1).snapshot.blocks['-1,0,0'],'minecraft:oak_planks');
 assert.equal(rendered.at(-1).region.keep_camera,true);
 const undone=await service.execute('undo_draft',{draft_id,preview:{mode:'diff'}});
 assert.equal(undone.preview.snapshot_hash,'base-hash');
 assert.equal(writes,1);
 failDisplay=true;
 const redone=await service.execute('redo_draft',{draft_id,preview:{mode:'diff'}});
 assert.equal(redone.preview_error,'预览连接中断');
 assert.equal((await service.execute('inspect_draft',{draft_id})).draft.revision,redone.revision);
 assert.equal((await service.execute('inspect_draft',{draft_id})).changes[0].after,'minecraft:oak_planks');
 failDisplay=false;
 const hidden=await service.execute('update_draft',{draft_id,visible:false});
 assert.deepEqual(hidden.change_focus,[-1,0,0]);
 const located=await service.execute('preview_draft',{draft_id,mode:'diff',reveal_changes:true,expected_region_id:region.id});
 assert.equal(located.design_visible,false);
 assert.equal(located.reveal_changes,true);
 assert.equal(rendered.at(-1).snapshot.blocks['-1,0,0'],'minecraft:air');
 assert.deepEqual(rendered.at(-1).region.diff.map(change=>change.coordinate),[[-1,0,0]]);
 assert.equal(rendered.at(-1).expected,region.id);
 current={id:'another-view'};
 assert.deepEqual(await service.execute('preview_draft',{draft_id,expected_region_id:region.id}),{cancelled:true});
});
test('a hidden draft reveals the next visible overlapping draft, then the saved world',async t=>{
 const storage=testStorage(t),air='minecraft:air',shared='0,64,0',halo='-17,64,0',outside='1,64,0';
 const scope={uuid:'world-test',bounds:[-16,48,-16,16,80,16],blocks:{[shared]:'minecraft:gold_block',[outside]:'minecraft:dirt'},
  context_blocks:{[halo]:'minecraft:sandstone'}};
 const region={id:'base',label:'存档',world_uuid:scope.uuid,snapshot_id:'base-hash',snapshot_hash:'base-hash',bounds:scope.bounds,source:'saved_anvil_detail'};
 const plans={objects:[{id:'upper-plan',layer_id:'upper',visible:true},{id:'middle-plan',layer_id:'middle',visible:true}],layers:[{id:'upper',visible:true},{id:'middle',visible:true}]};
 let rendered;
 const service=designService({...storage,readRegion:()=>({region,snapshot:scope}),readRegionMetadata:()=>region,
  planning:{read:()=>plans},saveSnapshot:()=>({snapshot_id:'preview-hash',snapshot_hash:'preview-hash'}),
  savePreview:()=>{},displayRegion:(r,kind,nav,snapshot)=>{rendered=snapshot;return r;}});
 const add=(id,date,changes,plan_id,world_uuid=scope.uuid)=>storage.atomic(path.join(storage.folder('drafts'),id+'.json'),{
  id,world_uuid,label:id,plan_id,base_region_id:region.id,bounds:scope.bounds,focus:[0,64,0],revision:1,schema:2,created_at:date,
  base_cells:{[shared]:air,[halo]:air,[outside]:'minecraft:dirt'},changes
 });
 add('lower','2026-01-01',{[shared]:'minecraft:stone',[halo]:'minecraft:stone',[outside]:'minecraft:glass'});
 add('middle','2026-01-02',{[shared]:air,[halo]:'minecraft:glass'},'middle-plan');
 add('upper','2026-01-03',{[shared]:'minecraft:oak_planks',[halo]:'minecraft:oak_planks'},'upper-plan');
 add('unrelated','2026-01-04',{[shared]:'minecraft:diamond_block'},undefined,'another-world');
 const preview=mode=>service.execute('preview_draft',{draft_id:'upper',mode});
 await preview('target');
 assert.equal(rendered.blocks[shared],'minecraft:oak_planks');
 plans.objects[0].visible=false;
 const hidden=await preview('target');
 assert.equal(hidden.design_visible,false);
 assert.deepEqual(hidden.overlapping_drafts,[{id:'lower',revision:1,visible:true},{id:'middle',revision:1,visible:true}]);
 assert.deepEqual(hidden.overlap_candidates,[{id:'lower',revision:1},{id:'middle',revision:1}]);
 assert.equal(rendered.blocks[shared],air,'A visible lower draft can explicitly remove a block');
 assert.equal(rendered.context_blocks[halo],'minecraft:glass');
 assert.equal(rendered.blocks[outside],'minecraft:dirt','Unrelated positions remain as saved');
 plans.layers[1].visible=false;
 await preview('target');
 assert.equal(rendered.blocks[shared],'minecraft:stone');
 assert.equal(rendered.context_blocks[halo],'minecraft:stone');
 await service.execute('update_draft',{draft_id:'lower',visible:false});
 await preview('target');
 assert.equal(rendered.blocks[shared],'minecraft:gold_block');
 assert.equal(rendered.context_blocks[halo],'minecraft:sandstone');
 await preview('base');
 assert.equal(rendered.blocks[shared],air);
 assert.equal(rendered.context_blocks[halo],air);
 plans.objects[0].visible=true;
 await preview('target');
 assert.equal(rendered.blocks[shared],'minecraft:oak_planks');
});
test('drafts from a view do not inherit its tab identity',()=>{
 assert.match(documentKey({view_id:'scene-a',draft_id:'draft-a',transient:true}),/^draft:draft-a$/);
});
test('draft overlay preserves its base and distinguishes additions, replacements and removals',()=>{
 const copy=structuredClone(base),next=editOverlay(base,base.bounds,{},[{x:-1,y:0,z:0,state:'minecraft:oak_planks'},{x:0,y:0,z:0,state:'minecraft:air'},{x:1,y:0,z:0,state:'minecraft:stone'}]);
 assert.deepEqual(base,copy);assert.deepEqual(diffChanges(base,next).counts,{added:1,replaced:1,removed:1});
 assert.deepEqual(editOverlay(base,base.bounds,next,[{x:0,y:0,z:0,state:'minecraft:stone'}],true),{});
 assert.throws(()=>editOverlay(base,[0,0,0,1,0,0],{},[{x:-1,y:0,z:0,state:'minecraft:stone'}]),/outside/);
});
test('revised designs recognize their applied progress and can remove an earlier design',()=>{
 const empty={blocks:{'0,0,0':'minecraft:air'}};
 assert.deepEqual(draftApplyPlan(empty,{'0,0,0':'minecraft:oak_planks'},{'0,0,0':'minecraft:stone'},{'0,0,0':'minecraft:stone'})[0],{x:0,y:0,z:0,state:'minecraft:oak_planks',before:'minecraft:stone'});
 assert.equal(draftApplyPlan(empty,{}, {'0,0,0':'minecraft:stone'},{'0,0,0':'minecraft:stone'})[0].state,'minecraft:air');
 assert.equal(draftApplyPlan(empty,{'0,0,0':'minecraft:stone'},{'0,0,0':'minecraft:stone'},{'0,0,0':'minecraft:air'})[0].before,'minecraft:air','undo restores a valid base for resuming the design');
 assert.equal(draftApplyPlan(empty,{'0,0,0':'minecraft:oak_planks'},{'0,0,0':'minecraft:stone'},{'0,0,0':'minecraft:diamond_block'})[0].before,'minecraft:stone','external changes are still conflicts');
});
test('partial undo/redo retains conflicting coordinates and only replays successfully undone cells',()=>{
 const record={undoable:true,undone_keys:[],changes:[{x:0,y:0,z:0,before:'minecraft:air',after:'minecraft:stone'},{x:1,y:0,z:0,before:'minecraft:glass',after:'minecraft:oak_planks'}]};
 const actions=historyActions(record,'undo'),partial=advanceHistory(record,'undo',actions,[{coordinate:'1,0,0'}]);
 assert.equal(partial.state,'partly_undone');assert.deepEqual(partial.undone_keys,['0,0,0']);
 const redo=historyActions(partial,'redo');assert.equal(redo.length,1);assert.equal(redo[0].before,'minecraft:air');
 assert.equal(advanceHistory(partial,'redo',redo,[]).state,'applied');
 assert.throws(()=>historyActions({...record,undoable:false},'undo'),/block-entity/);
});
test('Y cutaways retain exact world coordinates and hide cells outside both layer bounds',()=>{
 const snapshot={bounds:[-1,-1,0,0,1,0],blocks:{'-1,-1,0':'minecraft:stone','-1,0,0':'minecraft:glass','0,1,0':'minecraft:oak_planks'}};
 const index=makeIndex(snapshot),cells=index.chunks.flatMap(c=>cellsInChunk(c,0,0));
 assert.deepEqual(cells.map(c=>c.k),['-1,0,0']);
});
test('draft brush undo stores sparse edits, restores its base, and preserves redo semantics',()=>{
 const changes={'-1,0,0':'minecraft:oak_planks'},patch=draftPatch(base,{},changes);
 assert.equal(patch.length,1);assert.deepEqual(replayDraftPatch(base,changes,patch,'undo'),{});assert.deepEqual(replayDraftPatch(base,{},patch,'redo'),changes);
 assert.throws(()=>replayDraftPatch(base,{'-1,0,0':'minecraft:diamond_block'},patch,'undo'),/changed/);
});
import {reviewDraft} from './draft-review.mjs';
import {reviewJunctions} from './structure-review.mjs';
import {resolveBridgeAxis} from './bridge-axis.mjs';
import {validateComponents} from './component-review.mjs';

test('长凳实例按朝向复核：有支撑的多余栏柱、错向和未知格各自定位',()=>{
 const seat={role:'座面',from:[0,0,0],to:[0,0,0],allow:['minecraft:spruce_stairs'],facing:'right'};
 const cap={role:'栏顶',from:[0,1,1],to:[0,1,1],allow:['minecraft:dark_oak_slab'],properties:{type:'bottom'}};
 const clear={role:'栏顶上方',from:[0,2,1],to:[0,2,1],allow:['minecraft:air']};
 const spec=[{name:'长凳',instances:[{origin:[69,73,83],facing:'east'},{origin:[93,73,117],facing:'south'}],checks:[seat,cap,clear]}];
 validateComponents(spec);
 const before={'69,73,83':'minecraft:spruce_stairs[facing=south,half=bottom,shape=straight]','69,74,84':'minecraft:dark_oak_slab[type=bottom]',
  '93,73,117':'minecraft:spruce_stairs[facing=west,half=bottom,shape=straight]','92,74,117':'minecraft:dark_oak_slab[type=double]','92,75,117':'minecraft:dark_oak_fence'};
 const block=(...p)=>before[p.join(',')]??'minecraft:air';
 const run=(changes={},read=block)=>reviewDraft(changes,read,'1.20.1',{components:spec,lighting:false});
 const errors=run().findings.filter(f=>f.rule==='component');
 assert.deepEqual(errors.map(f=>f.position),[[92,74,117],[92,75,117]]);
 const repaired={'92,74,117':before['69,74,84'],'92,75,117':'minecraft:air'};
 assert.deepEqual(run(repaired).components,{instances:2,cells:6,errors:0,unknown:0});
 assert.equal(run({...repaired,'93,73,117':before['69,73,83']}).components.errors,1);
 assert.equal(run(repaired,(...p)=>p.join(',')==='69,73,83'?undefined:block(...p)).components.unknown,1);
 assert.equal(run({...repaired,'69,73,83':'minecraft:air'}).components.errors,1);
 assert.throws(()=>validateComponents([{...spec[0],checks:[{...seat,to:[999999,0,0]}]}]),/采样格/);
});

const bridgeDeck={name:'桥面',y:[81,81],materials:['minecraft:spruce_planks'],radius:8};
test('回汀桥 (92,75,117) 独立栏柱与下半砖的半格空隙',()=>{
 const fence='minecraft:dark_oak_fence[east=false,north=false,south=false,waterlogged=false,west=false]';
 const changes={'92,75,117':fence},air='minecraft:air';
 function findings(below,above=air){
  const block=(x,y,z)=>x===92&&z===117&&y===74?below:x===92&&z===117&&y===76?above:air;
  return reviewDraft(changes,block,'1.20.1',{lighting:false}).findings.filter(f=>f.rule==='support');
 }
 const slab=type=>'minecraft:dark_oak_slab[type='+type+',waterlogged=false]';
 const joint=type=>reviewJunctions([{kind:'support',a:[92,74,117],b:[92,75,117]}],key=>key==='92,74,117'?slab(type):fence,'1.20.1').findings[0];
 assert.equal(joint('bottom').actual,0.5);
 assert.equal(joint('bottom').status,'fail');
 assert.equal(joint('double').actual,0);
 assert.equal(joint('double').status,'pass');
 const [gap]=findings(slab('bottom'));
 assert.deepEqual(gap.position,[92,75,117]);
 assert.equal(gap.status,'error');
 assert.match(gap.message,/半格/);
 assert.equal(findings(slab('bottom'),slab('top'))[0].status,'error');
 assert.equal(findings('minecraft:water',air)[0].status,'error');
 for(const below of [slab('top'),slab('double'),'minecraft:dark_oak_planks'])assert.deepEqual(findings(below),[]);
 assert.deepEqual(findings(air,slab('bottom')),[]);
 assert.equal(findings(undefined)[0].status,'unknown');
 // Editing just the supporting slab must recheck the fence in the saved world.
 const adjacent=reviewDraft({'92,74,117':slab('bottom')},(x,y,z)=>x===92&&y===75&&z===117?fence:air,'1.20.1',{lighting:false});
 assert.ok(adjacent.findings.some(f=>f.rule==='support'&&f.position.join(',')==='92,75,117'));
});
test('栏杆验收读取世界坐标中的相邻方块',()=>{
 const changes={'60,73,72':'minecraft:dark_oak_fence[east=true,north=false,south=false,west=false]'};
 const block=(x,y,z)=>x===61&&y===73&&z===72?'minecraft:stone':'minecraft:air';
 assert.equal(reviewDraft(changes,block,'1.20.1',{lighting:false}).passed,true);
 assert.equal(reviewDraft(changes,()=>'minecraft:air','1.20.1',{lighting:false}).counts.error,1);
});
test('云梁西廊 -59、桥亭 -56、东廊 -53 可通行，直桥验收仍报两侧偏移',async t=>{
 const storage=testStorage(t),id='yunliang',planks='minecraft:spruce_planks',empty='minecraft:air';
 const region={world_uuid:'world',minecraft:'1.20.1',bounds:[11,80,-68,81,84,-44]};
 function saved(x,y,z){
  if(x<11||x>81||y!==81)return empty;
  const middle=x>=40&&x<=52,center=middle?-56:x<40?-59:-53;
  return Math.abs(z-center)<=(middle?6:3)?planks:empty;
 }
 const file=path.join(storage.folder('drafts'),id+'.json');
 storage.atomic(file,{id,label:id,revision:1,world_uuid:'world',schema:2,plan_id:'area',
  bounds:region.bounds,base_region_id:'base',base_cells:{},changes:{}});
 const service=designService({...storage,readRegionMetadata:()=>region,reviewWorld:()=>({revision:'world-r1',block:saved}),
  planning:{read:()=>({objects:[{id:'area'}],layers:[]})}});
 const axis={points:[[11,-56],[81,-56]],layers:[bridgeDeck]};
 const configured=await service.execute('update_draft',{draft_id:id,bridge_axis:axis});
 const args={draft_id:id,draft_revision:configured.revision,lighting:false};
 const old=await service.execute('review_draft',{...args,walk_start:[11,82,-59],walk_targets:[[81,82,-53]]});
 assert.equal(old.walk[0].status,'reachable');
 assert.equal(old.passed,false);
 assert.equal(old.bridge_axis.errors,58);
 assert.match(old.findings.find(f=>f.position[0]===11).message,/实测 -59，偏移 -3 格/);
 assert.match(old.findings.find(f=>f.position[0]===81).message,/实测 -53，偏移 3 格/);
 const snapshot=storage.read(file);
 for(let x=11;x<=81;x++)for(let z=-63;z<=-49;z++){
  if(x>=40&&x<=52)continue;
  const state=Math.abs(z+56)<=3?planks:empty;
  if(state!==saved(x,81,z))snapshot.changes[[x,81,z]]=state;
 }
 storage.atomic(file,{...snapshot,revision:snapshot.revision+1});
 await assert.rejects(service.execute('review_draft',args),/修订已变化/);
 const fixed=await service.execute('review_draft',{...args,draft_revision:snapshot.revision+1});
 assert.equal(fixed.passed,true);
 assert.deepEqual(fixed.bridge_axis,{points:axis.points,sections:71,errors:0,unknown:0});
});

test('折线桥逐段跟随路线的现行折点，并检查共用转角',()=>{
 let points=[[0,0],[6,0],[6,6]];
 const route={object:id=>{assert.equal(id,'turn');return {plan:{type:'route',points}};}};
 const spec={route_plan_id:'turn',layers:[{...bridgeDeck,width:3,radius:4}]};
 const block=(x,y,z)=>y===81&&((x>=0&&x<=7&&Math.abs(z)<=1)||(x>=5&&x<=7&&z>=0&&z<=6))?'minecraft:spruce_planks':'minecraft:air';
 const run=(changes={})=>reviewDraft(changes,block,'1.20.1',{bridgeAxis:resolveBridgeAxis(spec,route),lighting:false});
 assert.equal(run().passed,true);
 assert.equal(run({'6,81,0':'minecraft:air'}).passed,false);
 points=[[0,0],[4,0],[4,6]];
 assert.ok(run().bridge_axis.errors>0);
});

test('桥轴检查覆盖斜向栅格、半格轴、未知邻块和对称上翘屋角',()=>{
 const run=(points,block,layer=bridgeDeck)=>reviewDraft({},block,'1.20.1',{bridgeAxis:resolveBridgeAxis({points,layers:[layer]}),lighting:false});
 const material=bridgeDeck.materials[0],air='minecraft:air';
 assert.equal(run([[0,0],[5,5]],(x,y,z)=>Math.abs(z-x)<=1?material:air).passed,true);
 assert.equal(run([[5,5],[0,0]],(x,y,z)=>Math.abs(z-x-1)<=1?material:air).bridge_axis.errors,6);
 assert.equal(run([[0,0.5],[5,0.5]],(x,y,z)=>z===0||z===1?material:air).passed,true);
 assert.equal(run([[0,0],[5,0]],(x,y,z)=>z===2?undefined:z===0?material:air).bridge_axis.unknown,6);
 const eaves=(x,y,z)=>Math.abs(z)<=2&&y===(Math.abs(z)===2?83:82)?material:air;
 assert.equal(run([[0,0],[5,0]],eaves,{...bridgeDeck,y:[81,83]}).passed,true);
 assert.equal(run([[0.2,0.1],[5.2,0.1]],(x,y,z)=>z===0?material:air).passed,true);
 assert.throws(()=>resolveBridgeAxis({points:[[0,0],[0,0]],layers:[bridgeDeck]}),/重合/);
 assert.throws(()=>resolveBridgeAxis({route_plan_id:null,layers:[bridgeDeck]}),/规划 ID/);
});

test('draft review reads the edited neighborhood, reports structural errors and distinguishes unknown terrain',()=>{
 const changes={'0,65,0':'minecraft:air','2,65,0':'minecraft:oak_door[half=lower,facing=east,hinge=left]',
  '4,65,0':'minecraft:glass_pane[east=true]','6,65,0':'minecraft:stone_stairs[facing=west,shape=inner_left,half=bottom]'};
 const r=reviewDraft(changes,(x,y,z)=>x===-1?undefined:x===0&&z===0&&y===66?'minecraft:lantern[hanging=false]':'minecraft:air','1.20.1',{lighting:false});
 for(const rule of ['terrain','support','door','stairs','connection'])assert.ok(r.findings.some(f=>f.rule===rule),rule);
 assert.equal(r.passed,false);
});

test('draft review walks a staircase in its ascending direction and flags a broken approach',()=>{
 const scene=(x,y,z)=>z===0&&((x===0&&y===64)||(x===2&&y===65))?'minecraft:stone':'minecraft:air';
 const options={walk_start:[0,65,0],walk_targets:[[2,66,0]],lighting:false};
 const stair=facing=>({'1,65,0':'minecraft:stone_stairs[shape=straight,half=bottom,facing='+facing+']'});
 assert.equal(reviewDraft(stair('east'),scene,'1.20.1',options).walk[0].status,'reachable');
 assert.equal(reviewDraft(stair('west'),scene,'1.20.1',options).walk[0].status,'blocked');
});

test('draft lighting checks dark floors and accounts for a freshly added light',()=>{
 const changes={'0,64,0':'minecraft:stone'},read=()=>'minecraft:air';
 assert.equal(reviewDraft(changes,read,'1.20.1').counts.warning,1);
 changes['1,65,0']='minecraft:torch';
 assert.equal(reviewDraft(changes,read,'1.20.1').counts.warning,0);
});
