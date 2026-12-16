import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {callTool,ROOT} from './creative-workbench.mjs';
import {worldIndex} from './world-surface.mjs';
import {savedBlocks} from './render-context.mjs';
import {generateSection,reviewSection,sectionPatch} from './build-pilot.mjs';

const air = /^minecraft:(air|cave_air|void_air)$/;
const natural = /^minecraft:(grass_block|dirt|stone|sand|gravel|coarse_dirt|podzol)(?:\[|$)/;
const flora = /^minecraft:(grass|short_grass|fern|large_fern|tall_grass|poppy|dandelion|azure_bluet|snow|oxeye_daisy|cornflower|lily_of_the_valley|allium)(?:\[|$)/;
const layerName='AI 建造试点';
const siteArgs=process.argv.slice(2);
const sites=siteArgs.map(arg=>arg.split(',').map(Number));
if(sites.length!==2||sites.some(p=>p.length!==2||p.some(n=>!Number.isSafeInteger(n)))||Math.hypot(sites[0][0]-sites[1][0],sites[0][1]-sites[1][1])<24)throw Error('提供两处相距至少 24 格的中心点，格式为 X,Z X,Z');
const index=worldIndex();
const world=await callTool('world_map_info');
assert.equal(world.world_uuid,index.world_uuid);
const calls={};
const invoke=async(name,args={})=>{
 calls[name]=(calls[name]??0)+1;
 return callTool(name,args);
};
const layerState=await invoke('planning_state');
const key=(block)=>[block.x,block.y,block.z].join(',');

async function prepare([x,z]) {
 const surface=new Map(), candidates=[];
 for(let w=-4;w<=7;w++)for(let u=-5;u<=5;u++){
  if(w>4&&Math.abs(u)>1)continue;
  const column=(await invoke('world_surface_at',{x:x+u,z:z+w})).surface;
  if(!Number.isInteger(column?.y)||(!natural.test(column.state)&&!flora.test(column.state)))throw Error(`场地存在不可覆盖方块或未知列 ${x+u},${z+w}`);
  candidates.push({x:x+u,z:z+w,top:column.y,approach:w>4});
 }
 for(let w=8;w<=12;w++){
  const column=(await invoke('world_surface_at',{x,z:z+w})).surface;
  if(!Number.isInteger(column?.y)||(!natural.test(column.state)&&!flora.test(column.state)))break;
  candidates.push({x,z:z+w,top:column.y,approach:true,extension:true});
 }
 const groundCells=savedBlocks(candidates.flatMap(({x,z,top})=>[0,1,2].map(d=>[x,top-d,z].join(','))),index);
 let y=-Infinity;
 for(const p of candidates){
  const foundation=[0,1,2].map(d=>p.top-d).find(height=>natural.test(groundCells[[p.x,height,p.z].join(',')]??''));
  if(foundation===undefined)throw Error(`地基未确认 ${p.x},${p.z}`);
  surface.set([p.x,p.z].join(','),foundation);
  if(!p.extension)y=Math.max(y,foundation+(p.approach?2:1));
 }
 const ground=(x,z)=>surface.get([x,z].join(','));
 const input={origin:[x,y,z]};
 let start=performance.now();
 const original=generateSection(input,ground);
 const firstMs=performance.now()-start;
 start=performance.now();
 const revised=generateSection({...input,lowerEaveLift:1},ground,original);
 const resize=sectionPatch(original,revised);
 const updateMs=performance.now()-start;
 const bytes=[...new Set([...original.cells.keys(),...revised.cells.keys()])];
 const existing=savedBlocks(bytes,index);
 for(const cell of bytes){
  const state=existing[cell]??'';
  if(!air.test(state)&&!flora.test(state))throw Error(`构件触及保留方块 ${cell} ${state}`);
 }
 return {input,original,revised,resize,firstMs,updateMs,existing};
}

const prepared=[];
for(const site of sites) prepared.push(await prepare(site));
let layer=layerState.layers.find(l=>l.name===layerName);
if(!layer){
 const state=await invoke('create_layer',{name:layerName,color:'#8e6440'});
 layer=state.layers.find(l=>l.name===layerName);
}
assert(layer?.visible);
const reportDir=fs.mkdtempSync(path.join(ROOT,'build-pilot-'));
const reportPath=path.join(reportDir,'report.json');
const results=[];
const writeReport=()=>fs.writeFileSync(reportPath,JSON.stringify({world:world.world,minecraft:world.minecraft,worldUuid:world.world_uuid,sites:results},null,2));

async function verify(draftId,revision,section) {
 const junctions=await invoke('review_draft_junctions',{draft_id:draftId,draft_revision:revision,checks:section.checks});
 const overlay=new Map();
 for(let offset=0;offset!==null;){
  const page=await invoke('inspect_draft',{draft_id:draftId,offset,limit:512});
  assert.equal(page.draft.revision,revision);
  for(const r of page.changes)overlay.set(r.coordinate.join(','),r.after);
  offset=page.next_offset;
 }
 const positions=[];
 reviewSection(section,p=>{positions.push(p.join(','));});
 const baseline=savedBlocks(positions,index,{allowUnknown:true});
 const geometry=reviewSection(section,p=>overlay.get(p.join(','))??baseline[p.join(',')]);
 return {junctions,geometry,edited:overlay.size};
}

for(const [i,data] of prepared.entries()){
 const {input,original,revised,resize,firstMs,updateMs,existing}=data;
 const [x,y,z]=input.origin;
 const name=`重檐${i===0?'试段':'复测'} ${x} ${z}`;
 const originalState=await invoke('planning_state');
 assert(!originalState.objects.some(p=>p.name===name),'该场地已有同名试段');
 const start=performance.now(),firstCalls={...calls};
 const planned=await invoke('save_plan',{layer_id:layer.id,type:'area',name,notes:'中式重檐试点。两级屋盖、连续柱梁、檐角、半砖与楼梯接驳。生成仅保存至草稿。',preserve_selection:true,
  min_y:y-8,max_y:y+20,points:[[x-7,z-6],[x+8,z-6],[x+8,z+13],[x-7,z+13]]});
 const plan=planned.objects.find(p=>p.name===name);
 const draft=await invoke('create_draft',{plan_id:plan.id,label:name,focus:[x,y+8,z]});
 const id=draft.id;
 const write=async blocks=>invoke('edit_draft',{draft_id:id,blocks});
 // 对退回生成范围的方块恢复其原始存档状态，保留地被。
 const patch=rows=>rows.map(b=>b.state==='minecraft:air'?{...b,state:existing[key(b)]??b.state}:b);
 let edited=await write([...original.cells.values()]);
 const firstDraftMs=performance.now()-start+firstMs;
 const firstDraftCalls=Object.fromEntries(Object.entries(calls).filter(([n,v])=>v!==(firstCalls[n]??0)).map(([n,v])=>[n,v-(firstCalls[n]??0)]));
 const initial=await verify(id,edited.revision,original);
 assert(initial.junctions.passed && initial.geometry.every(r=>r.status==='pass'));
 const revisionStart=performance.now();
 edited=await write(patch(resize));
 const resizeDraftMs=performance.now()-revisionStart+updateMs;
 const altered=[
  {x:x+4,y:y+1,z:z+3,state:'minecraft:stone_brick_slab[type=top,waterlogged=false]'},
  {x,y:y-1,z:z+7,state:'minecraft:stone_brick_stairs[facing=south,half=bottom,shape=straight,waterlogged=false]'},
  {x,y:y+11,z,state:'minecraft:deepslate_tiles'},
 ];
 const restore=altered.map(b=>revised.cells.get(key(b))??{...b,state:savedBlocks([key(b)],index)[key(b)]});
 let fault;
 try {
  edited=await write(altered);
  fault=await verify(id,edited.revision,revised);
 } finally {
  edited=await write(restore);
 }
 const final=await verify(id,edited.revision,revised);
 const failures=fault.junctions.findings.filter(r=>r.status==='fail');
 const geometryFailures=fault.geometry.filter(r=>r.status==='fail');
 assert.equal(failures.length,1);
 assert.equal(failures[0].actual,0.5);
 assert.deepEqual(geometryFailures.map(r=>r.kind),['stairs','roof_clearance']);
 assert(final.junctions.passed&&final.geometry.every(r=>r.status==='pass'));
 const result={name,planId:plan.id,draftId:id,origin:input.origin,revision:edited.revision,firstDraftMs,firstDraftCalls,
  resizeDraftMs,rebuilt:revised.rebuilt,changedOnResize:resize.length,generated:revised.cells.size,initial,fault,final,captures:[],imageReads:0};
 results.push(result);writeReport();
 console.log(JSON.stringify({name,origin:input.origin,draft:id,revision:edited.revision,report:reportPath}));
}

for(const result of results){
 const [x,y,z]=result.origin;
 try{
  const shown=await invoke('preview_draft',{draft_id:result.draftId,mode:'target',focus:[x,y+8,z]});
  const views=[{name:'台阶',position:[x+0.8,y+1.7,z+8.8],target:[x,y+7,z+1]},
   {name:'檐下',position:[x+2.2,y+2.65,z+4.4],target:[x+4,y+6.8,z+3]},
   {name:'外部斜视',position:[x+17,y+13,z+23],target:[x,y+8,z]}];
  const capture=await invoke('capture_views',{region_id:shown.id,views,width:800,height:560,show_selection:false,show_grid:false});
  result.captures=capture.images.map(({path,sha256})=>({path,sha256}));
 }catch(error){result.captureError=error.message;}
 writeReport();
}
