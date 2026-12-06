import assert from 'node:assert/strict';
import fs from 'node:fs';
import {test} from 'node:test';
import * as THREE from 'three';
import {TexturedWorld} from '../textured-world.js';
import {OfflineIrisView,irisTerrainBatches} from '../offline-iris-view.js';
import {applySceneLighting,clockLabel,effectiveDayTime,nightVisionFill,readPreviewLighting,savePreviewLighting} from '../scene-lighting.js';
import {sortTransparentFaces,sortTransparentInstances,sortTransparentScene} from '../transparent-sort.js';
import {LegacyFluidFog,legacyOverworldAtmosphere} from '../vanilla-atmosphere.js';
import {cameraMedium} from './fluid-shape.mjs';
import {applyVisualSnapshot,buildSavedVisuals,visualColumns} from '../vanilla-world-details.js';
import {savedArmorStands} from './world-visuals.mjs';
import {chooseRenderCapacity,DEFAULT_RENDER_CAPACITY} from '../render-capacity.js';
import {buildState,materialSettings,modelFaceTint} from '../model-terrain.js';
import {textureAnimation,textureFrame} from '../texture-animation.js';
import {blockEntityAppearance} from './block-entity-appearance.mjs';
import {cellsInChunk,makeIndex,patchLocalIndex} from '../chunk-index.js';
import {affectedChunkColumns,snapshotDelta} from '../snapshot-delta.js';

test('lily pads keep their tinted, cutout surface instead of a missing-model cube',async()=>{
 const face={texture:'#leaf',tintindex:0};
 const assets={
  '/assets/minecraft/blockstates/lily_pad.json':{variants:{'':{model:'minecraft:block/lily_pad'}}},
  '/assets/minecraft/models/block/lily_pad.json':{textures:{leaf:'minecraft:block/lily_pad'},
   elements:[{from:[0,.25,0],to:[16,.25,16],faces:{up:face,down:face}}]},
 };
 const parts=await buildState('minecraft:lily_pad',{
  readJson:async name=>assets[name],
  makeMaterial:(texture,id,tint)=>({texture,...materialSettings(id,tint)}),
 });
 assert.equal(parts.length,1);
 const [{geometry,material}]=parts;
 geometry.computeBoundingBox();
 assert.equal(geometry.boundingBox.min.y,.25/16);
 assert.equal(geometry.boundingBox.max.y,.25/16);
 assert.equal(geometry.index.count,12);
 assert.deepEqual(material,{texture:'block/lily_pad',color:0x208030,alphaTest:.1});
 geometry.dispose();
});

test('an omitted axis uses the saved version default without losing explicit axes',async()=>{
 const face={texture:'#surface',cullface:'up'};
 const assets={
  '/assets/minecraft/blockstates/deepslate.json':{variants:{
   'axis=y':{model:'minecraft:block/default_axis'},
   'axis=x':{model:'minecraft:block/explicit_axis'},
  }},
  '/assets/minecraft/models/block/default_axis.json':{textures:{surface:'block/top'},elements:[{from:[0,0,0],to:[16,16,16],faces:{up:face}}]},
  '/assets/minecraft/models/block/explicit_axis.json':{textures:{surface:'block/side'},elements:[{from:[0,0,0],to:[16,16,16],faces:{up:face}}]},
 };
 const options={readJson:async name=>assets[name],makeMaterial:texture=>({texture})};
 for(const [state,texture] of [['deepslate','block/top'],['deepslate[axis=x]','block/side']]){
  const [{material,geometry}]=await buildState('minecraft:'+state,options);
  assert.equal(material.texture,texture);
  geometry.dispose();
 }
});

test('26.3 texture descriptors survive aliases and retain per-face translucency and tint',async()=>{
 const prefix='/assets/minecraft/';
 const files={
  'blockstates/redstone_wire.json':{variants:{'':{model:'minecraft:block/wire'}}},
  'models/block/wire.json':{parent:'block/wire_base',textures:{
   layer:{sprite:'minecraft:block/redstone_dust_dot',force_translucent:true},
   solid:'minecraft:block/redstone_dust_dot'
  }},
  'models/block/wire_base.json':{textures:{alias:'#layer'},elements:[{
   from:[0,0,0],to:[16,16,16],faces:{
    up:{texture:'alias',tintindex:0},down:{texture:'#solid',tintindex:0}
   }
  }]}
 };
 const parts=await buildState('minecraft:redstone_wire[power=15]',{minecraft:'26.3',
  readJson:async name=>files[name.slice(prefix.length)],
  makeMaterial:(sprite,id,tint,forceTranslucent)=>({sprite,...materialSettings(id,tint,forceTranslucent)})});
 assert.equal(parts.length,2);
 for(const {geometry,material} of parts){
  assert.equal(material.sprite,'block/redstone_dust_dot');
  assert.equal(material.color,modelFaceTint('redstone_wire',{power:'15'},0));
  assert.equal(geometry.index.count,6);
  geometry.dispose();
 }
 assert.equal(parts[0].material.transparent,true);
 assert.equal(parts[0].material.depthWrite,false);
 assert.equal(parts[1].material.transparent,undefined);
});

test('vanilla translucent blocks preserve partial texture alpha',()=>{
 for(const block of ['slime_block','honey_block','frosted_ice','nether_portal']){
  const material=materialSettings(block);
  assert.equal(material.transparent,true,block);
  assert.equal(material.depthWrite,false,block);
 }
 assert.equal(materialSettings('glass').transparent,false);
 assert.equal(materialSettings('grass_block').transparent,false);
});

test('translucent indices and pickable instances follow the camera across overlapping layers',()=>{
 const geometry=new THREE.BufferGeometry();
 geometry.setAttribute('position',new THREE.Float32BufferAttribute([0,0,-1,1,0,-1,0,1,-1,0,0,-5,1,0,-5,0,1,-5],3));
 geometry.setIndex([0,1,2,3,4,5]);
 const material=new THREE.MeshBasicMaterial({transparent:true,depthWrite:false});
 const mesh=new THREE.Mesh(geometry,material);
 const instances=new THREE.InstancedMesh(new THREE.BoxGeometry(),material,2);
 const matrix=new THREE.Matrix4();
 instances.setMatrixAt(0,matrix.makeTranslation(0,0,-1));
 instances.setMatrixAt(1,matrix.makeTranslation(0,0,-5));
 instances.userData.ps=['near','far'];
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
 scene.add(mesh,instances);
 sortTransparentFaces(mesh);
 sortTransparentInstances(instances);
 sortTransparentScene(scene,camera);
 assert.deepEqual([...geometry.index.array],[3,4,5,0,1,2]);
 assert.deepEqual(instances.userData.ps,['far','near']);
 instances.getMatrixAt(0,matrix);
 assert.equal(matrix.elements[14],-5);
 camera.position.z=-8;
 camera.lookAt(0,0,0);
 sortTransparentScene(scene,camera);
 assert.deepEqual([...geometry.index.array],[0,1,2,3,4,5]);
 assert.deepEqual(instances.userData.ps,['near','far']);
 instances.getMatrixAt(0,matrix);
 assert.equal(matrix.elements[14],-1);
});

test('a pane without direction data joins its frame and neighboring pane across a chunk edge',async()=>{
 const pane='minecraft:glass_pane',wood='minecraft:dark_oak_planks';
 const disconnected='minecraft:glass_pane[east=false,north=false,south=false,west=false]';
 const snapshot={minecraft:'1.20.1',bounds:[15,64,0,17,64,2],blocks:{
  '15,64,0':pane,'16,64,0':pane,'17,64,0':wood,
  '15,64,1':disconnected,'16,64,1':pane+'[east=false]',
  '17,64,1':wood,'17,64,2':pane,
 },context_blocks:{'14,64,0':wood,'18,64,0':'minecraft:air'}};
 const find=(index,key)=>index.chunks.flatMap(chunk=>cellsInChunk(chunk)).find(cell=>cell.k===key);
 const options={cull:true,opaqueStates:new Set([wood])};
 const index=makeIndex(snapshot,1,options),first=find(index,'15,64,0');
 assert.equal(first.s,pane);
 assert.equal(first.model_state,pane+'[east=true,south=true,west=true]');
 assert.equal(find(index,'15,64,1').model_state,undefined);
 assert.equal(find(index,'16,64,1').model_state,pane+'[east=false,north=true,west=true]');
 const edited={...snapshot,blocks:{...snapshot.blocks,'16,64,0':'minecraft:air','15,64,1':'minecraft:air'}};
 const patched=patchLocalIndex(index,edited,affectedChunkColumns(snapshotDelta(snapshot,edited)),options.opaqueStates);
 assert.equal(find(patched,'15,64,0').model_state,pane+'[west=true]');
 assert.equal(snapshot.blocks['15,64,0'],pane);
 const parts=await buildState(first.model_state,{
  readJson:name=>JSON.parse(fs.readFileSync(new URL('..'+name,import.meta.url))),
  makeMaterial:sprite=>({sprite}),
 });
 const bounds=new THREE.Box3();
 for(const {geometry} of parts){geometry.computeBoundingBox();bounds.union(geometry.boundingBox);geometry.dispose();}
 assert.equal(bounds.min.x,0);
 assert.equal(bounds.max.x,1);
 assert.ok(parts.some(({material})=>material.sprite==='block/glass'));
 assert.ok(parts.some(({material})=>material.sprite==='block/glass_pane_top'));
});

test('animation honors frame rectangles, listed order, duration and interpolation',()=>{
 const animation=textureAnimation(32,16,{width:16,height:16,frametime:4,frames:[1,{index:0,time:2}],interpolate:true});
 assert.equal(animation.columns,2);
 assert.deepEqual(textureFrame(animation,0),{index:1,next:0,mix:0});
 assert.deepEqual(textureFrame(animation,100),{index:1,next:0,mix:.5});
 assert.deepEqual(textureFrame(animation,200),{index:0,next:1,mix:0});
 assert.deepEqual(textureFrame(animation,300),{index:1,next:0,mix:0});
 assert.equal(textureAnimation(17,32,{width:16,height:16}),null);
 assert.equal(textureAnimation(16,32,null),null);
});

test('emissive model layers keep their separate unlit and depth-offset atlas material',async()=>{
 const face={from:[1,0,8],to:[15,16,8],faces:{south:{texture:'#surface'}}};
 const assets={
  '/assets/minecraft/blockstates/open_eyeblossom.json':{variants:{'':{model:'block/open_eyeblossom'}}},
  '/assets/minecraft/models/block/open_eyeblossom.json':{textures:{surface:'block/open_eyeblossom'},elements:[
   face,{...face,light_emission:15}
  ]}
 };
 const parts=await buildState('minecraft:open_eyeblossom',{minecraft:'26.3',
  readJson:async name=>assets[name],makeMaterial:(_sprite,_id,_tint,_transparent,lightEmission)=>lightEmission
   ?new THREE.MeshBasicMaterial({polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1})
   :new THREE.MeshLambertMaterial()});
 assert.equal(parts.length,2);
 const world=new TexturedWorld(new THREE.Scene(),()=>{},buildState);
 const atlas={texture:new THREE.Texture()},resources={atlas,materials:new Map()};
 const lit=world.atlasMaterial(parts[0].material,resources),unlit=world.atlasMaterial(parts[1].material,resources);
 assert.equal(lit.isMeshLambertMaterial,true);
 assert.equal(unlit.isMeshBasicMaterial,true);
 assert.equal(unlit.polygonOffset,true);
 assert.equal(unlit.polygonOffsetFactor,-1);
 assert.equal(unlit.polygonOffsetUnits,-1);
 assert.equal(unlit.map,atlas.texture);
 for(const {geometry,material} of parts){geometry.dispose();material.dispose();}
 lit.dispose();unlit.dispose();atlas.texture.dispose();world.markerMaterial.dispose();
});

test('redstone and stems use state-dependent tint, while neutral tinted faces retain their textures',()=>{
 assert.equal(modelFaceTint('redstone_wire',{power:'0'},0),0x4c0000);
 assert.equal(modelFaceTint('redstone_wire',{power:'15'},0),0xff3200);
 assert.equal(modelFaceTint('pumpkin_stem',{age:'7'},0),0xe0c71c);
 assert.equal(modelFaceTint('attached_melon_stem',{},0),0xe0c71c);
 assert.ok(modelFaceTint('pink_petals',{},0));
 assert.equal(modelFaceTint('leaf_litter',{},0),0x5c3c32);
 assert.equal(modelFaceTint('stonecutter',{},0),false);
});

test('placed pot sherds and moving-piston state survive Anvil appearance decoding',()=>{
 assert.deepEqual(blockEntityAppearance({id:'minecraft:decorated_pot',sherds:['minecraft:brick','minecraft:angler_pottery_sherd']}),
  {kind:'decorated_pot',sherds:[null,'angler']});
 assert.deepEqual(blockEntityAppearance({id:'minecraft:piston',blockState:{Name:'minecraft:oak_log',Properties:{axis:'x'}},progress:.5,extending:1}),
  {kind:'moving_piston',state:'minecraft:oak_log[axis=x]',progress:.5,extending:true});
});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const info=revision=>({revision,occupied_chunks:[[0,0,0,15]],helper_chunks:[]});
const tile={x:0,z:0,groups:[{state:'minecraft:stone',mask:0,fluid_mask:0,positions:[0]}]};
test('render capacity uses independent CPU and GPU limits and a conservative fallback',()=>{
 const profile=(ram,free,vram,unified=false)=>chooseRenderCapacity({system_total_mib:ram,system_available_mib:free,dedicated_mib:vram,unified});
 assert.equal(chooseRenderCapacity(),DEFAULT_RENDER_CAPACITY);
 assert.deepEqual(profile(8192,4096,null),DEFAULT_RENDER_CAPACITY);
 const tightGpu=profile(64*1024,28*1024,1024),tightRam=profile(8192,3072,24*1024);
 assert.ok(tightGpu.cpuTiles>tightRam.cpuTiles);
 assert.ok(tightGpu.maxVertices<tightRam.maxVertices);
 const powerful=profile(32*1024,16*1024,8192),shared=profile(32*1024,16*1024,8192,true);
 assert.ok(profile(16*1024,6*1024,null,null).maxVertices>DEFAULT_RENDER_CAPACITY.maxVertices);
 for(const key of Object.keys(DEFAULT_RENDER_CAPACITY))assert.ok(powerful[key]>DEFAULT_RENDER_CAPACITY[key],key);
 assert.ok(shared.maxVertices<powerful.maxVertices);
 for(const reserved of [256,8192]){
  const unknown=profile(32*1024,16*1024,reserved,null);
  assert.equal(unknown.cpuTiles,powerful.cpuTiles);
  assert.equal(unknown.maxVertices,DEFAULT_RENDER_CAPACITY.maxVertices);
 }
 assert.deepEqual(profile(512*1024,256*1024,96*1024),powerful);
 const scarce=profile(32*1024,1024,24*1024);
 assert.ok(scarce.cpuTiles<powerful.cpuTiles&&scarce.maxVertices<tightRam.maxVertices);
 const recovering={system_total_mib:32*1024,system_available_mib:1600,dedicated_mib:24*1024,unified:false};
 assert.deepEqual(chooseRenderCapacity(recovering,scarce),scarce);
 assert.deepEqual(chooseRenderCapacity({...recovering,system_available_mib:2048},scarce),DEFAULT_RENDER_CAPACITY);
 assert.equal(chooseRenderCapacity({},powerful),powerful);
});
class Harness extends TexturedWorld{
 constructor(call,material=new THREE.MeshBasicMaterial()){super(new THREE.Scene(),call,async()=>[{geometry:new THREE.BoxGeometry(),material}]);this.createdAtlases=[];this.createdGroups=[];}
 createAtlas(materials){const texture=new THREE.Texture(),rects=new Map(materials.filter(m=>m.map).map(m=>[m.map,{}])),atlas={texture,rects};this.createdAtlases.push(atlas);return atlas;}
 bake(data,origin,resources){const group=new THREE.Group();group.userData={tile:data,origin};const mesh=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial());group.add(mesh);this.createdGroups.push(group);(resources?.lookups??this.lookups).set(data.x+','+data.z,new Map([[0,'minecraft:stone']]));return group;}
}
test('cancel while textures load cannot create an orphan atlas or resurrect cleared geometry',async()=>{
 const gate=deferred(),waiting=deferred(),texture=new THREE.Texture();Object.defineProperty(texture.userData,'ready',{get(){waiting.resolve();return gate.promise;}});const world=new Harness(async()=>tile,new THREE.MeshBasicMaterial({map:texture}));await world.initialize(info('a'));world.enabled=true;const loading=world.update(0,0,10,[0,0,0],null);await waiting.promise;world.clear();world.enabled=false;gate.resolve();await loading;assert.equal(world.createdAtlases.length,0);assert.equal(world.atlas,null);assert.equal(world.meshes.size,0);assert.equal(world.lookups.size,0);
});
test('world revisions release old tile caches and late reads cannot repopulate stale revisions',async()=>{
 const gate=deferred(),world=new Harness(async args=>args),call=async(name,args)=>args.world_revision==='a'?gate.promise:tile;world.call=call;await world.initialize(info('a'));const pending=world.tile({key:'0,0',x:0,z:0});await world.initialize(info('b'));await world.tile({key:'0,0',x:0,z:0});gate.resolve(tile);await pending;assert.equal(world.cache.size,1);assert.deepEqual([...world.cache.keys()],['b:0,0']);
});
test('failed refresh retains the last complete scene and releases replacement resources',async()=>{
 let fail=false;const world=new Harness(async()=>{if(fail)throw Error('read failed');return tile;});await world.initialize(info('a'));world.enabled=true;await world.update(0,0,10,[0,0,0],null);const atlas=world.atlas,mesh=world.meshes.get('0,0');fail=true;await world.initialize(info('b'));await assert.rejects(world.update(0,0,10,[0,0,0],null),/read failed/);assert.equal(world.atlas,atlas);assert.equal(world.meshes.get('0,0'),mesh);assert.equal(world.scene.children.length,1);world.clear();
});
test('cancel during baking disposes staged GPU resources and leaves no stale lookups',async()=>{
 const baked=deferred(),world=new Harness(async()=>tile),originalBake=world.bake;world.bake=function(...args){const group=originalBake.apply(this,args);baked.resolve();return group;};await world.initialize(info('a'));world.enabled=true;const loading=world.update(0,0,10,[0,0,0],null);await baked.promise;let atlasDisposed=0,geometryDisposed=0;world.createdAtlases[0].texture.addEventListener('dispose',()=>atlasDisposed++);world.createdGroups[0].children[0].geometry.addEventListener('dispose',()=>geometryDisposed++);world.clear();world.enabled=false;await loading;assert.equal(atlasDisposed,1);assert.equal(geometryDisposed,1);assert.equal(world.atlas,null);assert.equal(world.scene.children.length,0);assert.equal(world.lookups.size,0);
});
test('concurrent scene initialization shares one read and tile cache stays bounded',async()=>{
 const gate=deferred();let reads=0;const world=new Harness(async name=>{if(name==='world_scene_info'){reads++;return gate.promise;}return tile;});const first=world.initialize(),second=world.initialize();assert.equal(reads,1);gate.resolve(info('shared'));await Promise.all([first,second]);for(let x=0;x<220;x++)await world.tile({x,z:0,key:x+',0'});assert.equal(world.cache.size,192);
});
test('late initial metadata cannot replace a newer explicitly supplied world revision',async()=>{
 const gate=deferred(),world=new Harness(async()=>gate.promise),initial=world.initialize();await world.initialize(info('newer'));gate.resolve(info('older'));await initial;assert.equal(world.info.revision,'newer');
});

test('switches share compatible in-flight tile reads and a failed read can be retried',async()=>{
 const gate=deferred(),reads=[];
 const world=new Harness(async(name,args)=>{
  reads.push(args.visibility_key);
  return reads.length===1?gate.promise:{...tile,revision:args.visibility_key};
 });
 const t={key:'0,0',x:0,z:0},base={...info('a'),visibility_revision:'',visibility_tiles:{}};
 await world.initialize(base);
 const before=world.tile(t),otherView=world.tile(t);
 assert.deepEqual(reads,['']);
 await world.initialize({...base,visibility_revision:'hidden',visibility_tiles:{'0,0':'hidden'}});
 assert.equal((await world.tile(t)).revision,'hidden');
 gate.reject(Error('superseded read'));
 await Promise.all([assert.rejects(before,/superseded/),assert.rejects(otherView,/superseded/)]);
 await world.initialize(base);
 assert.equal((await world.tile(t)).revision,'');
 assert.deepEqual(reads,['','hidden','']);
});

test('restoring the visible scene during a pending hide releases progress immediately',async()=>{
 const gate=deferred(),started=deferred(),progress=[];
 const world=new Harness(async(name,args)=>{
  if(args.visibility_key){started.resolve();return gate.promise;}
  return tile;
 });
 const base={...info('palace'),visibility_revision:'',visibility_tiles:{}};
 const update=()=>world.update(0,0,1,[0,0,0],null);
 await world.initialize(base);world.enabled=true;await update();
 const original=world.meshes.get('0,0');
 world.progress=(done,total)=>progress.push([done,total]);
 await world.initialize({...base,visibility_revision:'hidden',visibility_tiles:{'0,0':'hidden'}});
 const pending=update();await started.promise;
 await world.initialize(base);
 assert.deepEqual(progress.at(-1),[0,0]);
 assert.equal(world.loading,null);
 assert.equal(world.allTilesResident,true);
 await update();
 gate.resolve({...tile,revision:'hidden'});await pending;
 assert.equal(world.meshes.get('0,0'),original);
 assert.deepEqual(progress.at(-1),[0,0]);
 assert.equal(world.bakedTiles,1);world.clear();
});

test('model preparation and revisiting vertex-budget candidates reuse cached work',async()=>{
 const gate=deferred(),started=deferred();
 let variants=0,parts=0;
 const world=new Harness(async(name,{x,z})=>({...tile,x,z}));
 world.chooseVariants=async(state,items)=>{variants++;return [{items}];};
 world.parts=async()=>{
  parts++;started.resolve();await gate.promise;
  return [{geometry:new THREE.BoxGeometry(),material:new THREE.MeshBasicMaterial()}];
 };
 const left={intersectsBox:box=>box.min.x===0},right={intersectsBox:box=>box.min.x===32};
 const update=frustum=>world.update(0,0,1,[0,0,0],null,[0,0,0],undefined,frustum,17);
 await world.initialize({revision:'same',occupied_chunks:[[0,0],[2,0]]});world.enabled=true;
 const first=update(left);await started.promise;gate.resolve();await first;
 await update(right);await update(left);
 assert.deepEqual([...world.meshes.keys()],['0,0']);
 assert.equal(variants,2);assert.equal(parts,1);assert.equal(world.bakedTiles,3);
 world.clear();
});
test('a large world keeps the camera neighborhood and caps resident tile count',async()=>{
 const world=new Harness(async()=>tile);
 await world.initialize({revision:'large',bounds:[0,-64,0,23999,319,16],
  occupied_chunks:Array.from({length:1500},(_,x)=>[x,0,-64,240]),helper_chunks:[]});
 const start=world.wanted([0,80,0],[16,60,0],null,[0,0,0]);
 const end=world.wanted([23980,80,0],[23968,60,0],null,[0,0,0]);
 assert.equal(start.length,64);assert.equal(end.length,64);
 assert.ok(start.some(t=>t.x===0));assert.ok(end.some(t=>t.x===749));
 assert.equal(start.some(t=>t.x===749),false);
});
test('initial preview only reads the nearest requested tiles even when the target is far away',async()=>{
 const calls=[];
 const world=new Harness(async(name,{x,z})=>{calls.push([x,z]);return {...tile,x,z};});
 await world.initialize({revision:'preview',occupied_chunks:[[250,0],[8,0],[4,0],[0,0],[2,0]],helper_chunks:[]});
 world.enabled=true;
 await world.update(4000,16,4000,[0,0,0],null,[4,80,16],undefined,null,10000,2);
 assert.deepEqual(calls,[[0,0],[1,0]]);
 assert.equal(world.meshes.size,2);
});
test('live capacity changes trim CPU data and reselect meshes under both vertex and tile budgets',async()=>{
 const world=new Harness(async(name,{x,z})=>({...tile,x,z}));
 await world.initialize({revision:'capacity',occupied_chunks:Array.from({length:12},(_,x)=>[2*x,0])});
 const update=()=>world.update(0,0,0,[0,0,0],null,[0,0,0],undefined,null,1e8,10000);
 world.enabled=true;await update();
 const first=world.meshes.get('0,0');assert.equal(world.allTilesResident,true);
 const smaller={cpuTiles:6,residentTiles:4,streamTiles:3,initialTiles:2,maxVertices:51};
 assert.equal(world.setCapacity(smaller),true);assert.equal(world.setCapacity({...smaller}),false);
 assert.equal(world.cache.size,6);assert.equal(world.allTilesResident,false);
 await update();
 assert.equal(world.meshes.size,3);assert.equal(world.loadedVertices,108);
 assert.equal(world.meshes.get('0,0'),first);
 assert.equal(world.setCapacity(DEFAULT_RENDER_CAPACITY),true);
 await update();assert.equal(world.allTilesResident,true);
 world.enabled=false;world.setCapacity(smaller);
 assert.equal(world.meshes.size,0);assert.equal(world.loadedVertices,0);assert.ok(world.cache.size<=6);
 world.clear();
});
test('a palace-sized background stays resident in a local editing window when the camera moves and turns',async()=>{
 let reads=0;
 const world=new Harness(async(name,{x,z})=>{reads++;return {...tile,x,z};});
 await world.initialize({revision:'palace',occupied_chunks:Array.from({length:130},(_,x)=>[x*2,0])});
 world.enabled=true;
 const origin=[0,0,0],cut=[0,0,0,16,16,16];
 await world.update(0,0,0,origin,cut);
 const meshes=world.meshes,atlas=world.atlas;
 await world.update(4100,0,0,origin,cut,[4100,100,0],undefined,{intersectsBox:box=>box.min.x>=4000});
 assert.equal(world.allTilesResident,true);
 assert.equal(world.meshes,meshes);
 assert.equal(world.atlas,atlas);
 assert.equal(world.createdGroups.length,130);
 assert.equal(reads,130);
 world.clear();
});
test('turning to a newly visible area keeps off-screen meshes when they still fit the budget',async()=>{
 const reads=[];
 const world=new Harness(async(name,{x,z})=>{reads.push(x);return {...tile,x,z};});
 await world.initialize({revision:'large',occupied_chunks:Array.from({length:420},(_,x)=>[x*2,0])});
 world.enabled=true;
 const origin=[0,0,0],eye=[0,80,0],first={intersectsBox:box=>box.min.x===0},turned={intersectsBox:box=>box.min.x===3200};
 await world.update(0,0,0,origin,null,eye,undefined,first);
 assert.equal(world.meshes.size,64);
 const seen=world.meshes.get('0,0'),atlas=world.atlas;
 await world.update(3200,0,0,origin,null,eye,undefined,turned);
 const revealed=world.meshes.get('100,0');
 assert.ok(revealed);
 assert.equal(world.meshes.size,65);
 await world.update(0,0,0,origin,null,eye,undefined,first);
 assert.equal(world.meshes.get('0,0'),seen);
 assert.equal(world.meshes.get('100,0'),revealed);
 assert.equal(world.atlas,atlas);
 assert.equal(world.bakedTiles,65);
 assert.equal(reads.length,65);
 world.clear();
});
test('a preview index cannot be mistaken for a complete scene with different tiles',async()=>{
 const world=new Harness(async(name,{x,z})=>({...tile,x,z}));
 await world.initialize({...info('same-revision'),preview_index:true});
 world.enabled=true;
 await world.update(0,0,0,[0,0,0],null);
 await world.initialize({revision:'same-revision',occupied_chunks:[[2,0]]});
 assert.equal(world.allTilesResident,false);
 await world.update(0,0,0,[0,0,0],null);
 assert.equal(world.allTilesResident,true);
 assert.deepEqual([...world.meshes.keys()],['1,0']);
 world.clear();
});
test('streaming prioritizes visible tiles and retains shared meshes and their block lookups',async()=>{
 const calls=[];
 const world=new Harness(async(name,{x,z})=>{calls.push(x);return {...tile,x,z};});
 await world.initialize({revision:'streamed',occupied_chunks:[[0,0],[2,0],[20,0]]});
 world.enabled=true;
 const origin=[0,0,0],first={intersectsBox:box=>box.min.x<64},turned={intersectsBox:box=>box.min.x>=32};
 await world.update(0,0,0,origin,null,[0,80,0],undefined,first,10000,2);
 const atlas=world.atlas,retained=world.meshes.get('1,0'),lookup=world.lookups.get('1,0');
 await world.update(320,0,0,origin,null,[0,80,0],undefined,turned,10000,2);
 assert.deepEqual([...world.meshes.keys()].sort(),['1,0','10,0']);
 assert.deepEqual(calls,[0,1,10]);
 assert.equal(world.createdGroups.length,3);
 assert.equal(world.atlas,atlas);
 assert.equal(world.meshes.get('1,0'),retained);
 assert.equal(world.lookups.get('1,0'),lookup);
 assert.equal(world.stateAt(32,-64,0),'minecraft:stone');
 world.clear();
});
test('a vertex-limited scene can swap the visible tile without a change in candidate membership',async()=>{
 const world=new Harness(async(name,{x,z})=>({...tile,x,z}));
 await world.initialize({revision:'limited',occupied_chunks:[[0,0],[2,0]]});
 world.enabled=true;
 const origin=[0,0,0],left={intersectsBox:box=>box.min.x<32},right={intersectsBox:box=>box.min.x>=32};
 await world.update(0,0,0,origin,null,[0,80,0],undefined,left,17);
 assert.deepEqual([...world.meshes.keys()],['0,0']);
 const candidateKey=world.signature;
 assert.equal(world.coverageKey,'0,0');
 await world.update(0,0,0,origin,null,[0,80,0],undefined,right,17);
 assert.deepEqual([...world.meshes.keys()],['1,0']);
 assert.equal(world.signature,candidateKey);
 assert.equal(world.coverageKey,'1,0');
 assert.equal(world.loadedVertices,36);
 assert.equal(world.omittedTiles,1);
 world.clear();
});

test('complete captures retain all visible tiles even when only one fits in memory at a time',async()=>{
 const world=new Harness(async(name,{x,z})=>({...tile,x,z,bounds:[x*32,-64,z*32,x*32+31,319,z*32+31]}));
 world.setCapacity({...DEFAULT_RENDER_CAPACITY,maxVertices:17});
 await world.initialize({revision:'capture',occupied_chunks:[[0,0],[2,0],[4,0],[6,0]]});
 const origin=[0,0,0],frustum={intersectsBox:box=>box.min.x<96};
 const entries=await world.prepareCapture(origin,[frustum]);
 const drawn=[];
 for(const batch of world.captureBatches(entries)){
  assert.equal(batch.length,1);
  await world.withCaptureBatch(batch,origin,async()=>{
   await Promise.resolve();
   assert.equal(world.scene.children.length,1);
   drawn.push(...world.meshes.keys());
  });
  assert.equal(world.scene.children.length,0);
 }
 assert.deepEqual(drawn,['0,0','1,0','2,0']);
 const read=world.captureState(entries);
 const first=entries[0].tile.groups[0];
 const cell=first.positions[0];
 assert.equal(read(cell%32,Math.floor(cell/1024)-64,Math.floor(cell/32)%32),first.state);
 world.clear();
});

test('the streamed shader keeps every instance when a tile crosses the native vertex budget',()=>{
 const models=[{positions:Array(9).fill(0),stage:'gbuffers_terrain'},
  {indices:[0,1,2,0,2,3],stage:'gbuffers_water'}];
 const batches=[{model:0,entity:-1,positions:[[0,62,0],[1,62,0],[2,62,0]]},
  {model:1,entity:9,positions:[[0,63,0],[1,63,0],[2,63,0]]}];
 const streamed=[...irisTerrainBatches({models,batches},12)];
 assert.ok(streamed.length>1);
 for(const part of streamed){
  const vertices=part.batches.reduce((total,batch)=>{
   const model=part.models[batch.model];
   return total+(model.indices?.length??model.positions.length/3)*batch.positions.length;
  },0);
  assert.ok(vertices<=12);
 }
 assert.deepEqual(streamed.flatMap(part=>part.batches.flatMap(batch=>
  batch.positions.map(pos=>[part.models[batch.model].stage,batch.entity,pos]))),
 batches.flatMap(batch=>batch.positions.map(pos=>[models[batch.model].stage,batch.entity,pos])));
});

test('preview lighting preserves old preferences and saves night vision',()=>{
 let value='{"manual":18000,"pack":true}';
 const storage={getItem:()=>value,setItem:(_key,next)=>{value=next;}};
 const settings=readPreviewLighting(storage);
 assert.deepEqual(settings,{manual:18000,pack:true,night_vision:false,low_power:false});
 savePreviewLighting(storage,{...settings,night_vision:true});
 assert.deepEqual(readPreviewLighting(storage),{...settings,night_vision:true});
});

test('preview lighting uses the legacy default and keeps overrides per project',()=>{
 const values=new Map();
 const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
 savePreviewLighting(storage,{manual:6000,pack:true,night_vision:false});
 savePreviewLighting(storage,{manual:18000,pack:false,night_vision:true,low_power:true},'project-one');
 assert.deepEqual(readPreviewLighting(storage,'project-one'),{manual:18000,pack:false,night_vision:true,low_power:true});
 assert.deepEqual(readPreviewLighting(storage,'project-two'),{manual:6000,pack:true,night_vision:false,low_power:false});
});

test('workbench night vision raises terrain fill without changing the sky or daylight',()=>{
 const scene=new THREE.Scene(),fill=new THREE.HemisphereLight(),sun=new THREE.DirectionalLight();
 scene.background=new THREE.Color();
 applySceneLighting(scene,fill,sun,18000,'scene');
 const sky=scene.background.getHex(),nightFill=fill.intensity,key=sun.intensity;
 applySceneLighting(scene,fill,sun,18000,'scene',true);
 assert.ok(fill.intensity>nightFill);
 assert.equal(scene.background.getHex(),sky);
 assert.equal(sun.intensity,key);
 applySceneLighting(scene,fill,sun,18000,'scene',false);
 assert.equal(fill.intensity,nightFill);
 applySceneLighting(scene,fill,sun,6000,'scene');
 const dayFill=fill.intensity;
 applySceneLighting(scene,fill,sun,6000,'scene',true);
 assert.equal(fill.intensity,dayFill);
});

test('legacy night vision preserves light ratios and modern night vision raises the ambient floor',()=>{
 assert.deepEqual(nightVisionFill([.12,.24,.48],1,'1.20.1'),[.25,.5,1]);
 assert.deepEqual(nightVisionFill([.1,.5,1.2],1,'26.3'),[.9,.9,1.2]);
 assert.deepEqual(nightVisionFill([.1,.5,1.2],0,'26.3'),[.1,.5,1.2]);
 assert.deepEqual(nightVisionFill([.1,.5,1.2],1,'1.21.11'),[.1,.5,1.2]);
});

test('Java 1.20.1 Overworld sky and fog use biome colors, sunlight, weather and night vision',()=>{
 const world={min_y:-64,chunks:[],biome_effects:{'minecraft:plains':{temperature:.8,sky:7907327,fog:12638463,water_fog:329011}}};
 const sample=(time,vision=false,source=world)=>legacyOverworldAtmosphere(source,[32,70,32],0,time,vision);
 const day=sample(6000),night=sample(18000),bright=sample(18000,true);
 assert.equal(day.temperature,.8);
 assert.ok(day.sky[2]>.99&&night.sky.every(channel=>channel===0));
 assert.ok(day.fog[0]>night.fog[0]);
 assert.equal(Math.max(...bright.fog),1);
 assert.ok(sample(6000,false,{...world,raining:true,thundering:true}).fog[2]<day.fog[2]);
 assert.equal(legacyOverworldAtmosphere({chunks:[]},[0,0,0],0,6000,false),null);
});

test('legacy camera tests the fluid surface and interpolates water fog across five seconds',()=>{
 const get=(x,y,z)=>z===0&&x===0&&y===0?'minecraft:water[level=6]':x===1&&y===0&&z===0?'minecraft:lava[level=0]':null;
 assert.equal(cameraMedium([.5,.2,.5],[],get),1);
 assert.equal(cameraMedium([.5,.3,.5],[],get),0);
 assert.equal(cameraMedium([.9,.4,.5],[[1.01,.4,.5]],get),2);
 const fog=new LegacyFluidFog();
 assert.deepEqual(fog.color('world',1,70,-64,0x223344,0),[0x22/255,0x33/255,0x44/255]);
 const first=fog.color('world',1,70,-64,0x663344,100);
 assert.ok(first[0]<first[1]);
 const middle=fog.color('world',1,70,-64,0x663344,2600);
 assert.ok(middle[0]>middle[1]&&middle[0]>first[0]);
 assert.deepEqual(fog.color('world',2,70,-64,null,3000),[.6,.1,0]);
 assert.deepEqual(fog.color('world',1,70,-64,0x223344,3050),[0x22/255,0x33/255,0x44/255]);
});

test('particle sources follow the displayed draft and the visible column budget',()=>{
 const saved={entities:[],emitters:[{position:[1,64,1],state:'minecraft:torch',type:'torch'},
  {position:[40,64,0],state:'minecraft:campfire[lit=true]',type:'campfire'}]};
 const data=applyVisualSnapshot(saved,{blocks:{'1,64,1':'minecraft:air','2,64,2':'minecraft:soul_wall_torch[facing=north]'}});
 assert.deepEqual(data.emitters.map(e=>e.type),['campfire','soul_torch']);
 assert.equal(visualColumns([[0,90,0],[6,20,5]]).length,25);
});

test('world visuals retain armor stands and ignore other saved entities',async()=>{
 const stand={id:'minecraft:armor_stand',Pos:[1,64,2],UUID:[1,2,3,4],Rotation:[90,0],ShowArms:1,Pose:{Head:[10,0,0]}};
 const chicken={id:'minecraft:chicken',Pos:[2,64,3],Passengers:[stand]};
 const data=savedArmorStands([chicken,stand,{...stand,UUID:[5,6,7,8],Invisible:1}]);
 assert.equal(data.length,1);
 assert.equal(data[0].type,'minecraft:armor_stand');
 assert.deepEqual(data[0].position,[1,64,2]);
 assert.deepEqual(data[0].pose.Head,[10,0,0]);
 assert.equal(data[0].arms,true);
 const layer=await buildSavedVisuals({entities:[{type:chicken.id,position:chicken.Pos}],emitters:[],errors:[]},[0,64,0],[[0,64,0]]);
 assert.equal(layer.group.children.length,0);
 assert.deepEqual(layer.summary.entities,{});
});

test('manual preview time changes the sky and light without needing saved time',()=>{
 const scene=new THREE.Scene(),fill=new THREE.HemisphereLight(),sun=new THREE.DirectionalLight();
 scene.background=new THREE.Color();
 assert.equal(effectiveDayTime(null,null),6000);
 assert.equal(effectiveDayTime(0,null),0);
 assert.equal(clockLabel(effectiveDayTime(null,18000)),'00:00');
 applySceneLighting(scene,fill,sun,6000,'scene');
 const sky=scene.background.getHex(),brightness=fill.intensity;
 applySceneLighting(scene,fill,sun,18000,'scene');
 assert.notEqual(scene.background.getHex(),sky);
 assert.ok(fill.intensity<brightness);
});

test('Iris sends manual time and night vision to the pack without presenting a late frame after navigation',async t=>{
 const started=deferred(),finish=deferred(),requests=[],failed=[];
 const inputs={pack:{shadow_distance:8,sun_path_rotation:0},world:{world_uuid:'new',environment_revision:'day',day_time:null,chunks:[]}};
 const previous=globalThis.window;
 globalThis.window={__TAURI_INTERNALS__:{invoke:async(command,args)=>{
  if(command==='workbench_call'){requests.push(args);return inputs;}
  assert.equal(command,'iris_draw');assert.equal(args.frame.eye_in_water,0);
  assert.equal(args.frame.day_time,18000);assert.equal(args.frame.reset_history,true);
  assert.equal(args.frame.night_vision,true);
  started.resolve();return finish.promise;
 }}};
 t.after(()=>{if(previous===undefined)delete globalThis.window;else globalThis.window=previous;});
 const iris=Object.assign(Object.create(OfflineIrisView.prototype),{shader:'sky.zip',canvas:{hidden:true},error:{},key:'sky.zip:local::day',
  say:error=>failed.push(error),atlas:{texture:{version:0},animate(){}},atlasVersion:0,start:0});
 const data={key:'local',manualDayTime:18000,nightVision:true,region:{world_uuid:'new',environment_revision:'day'},camera:new THREE.PerspectiveCamera(),
  width:4,height:4,snapshot:{bounds:[0,0,0,15,15,15],blocks:{}},chunks:{meshes:()=>[{}]},
  lod:{enabled:false,coverageKey:'9,9',info:{revision:'old-world',environment_revision:'old-night'},stateAt:()=>assert.fail('Parked block lookup')}};
 iris.show(data);await started.promise;
 assert.equal(requests[0].args.environment_revision,'day');
 assert.equal(requests[0].args.revision,undefined);
 iris.setView(null);finish.resolve(new Uint8Array(64));await iris.pending;
 assert.equal(iris.canvas.hidden,true);assert.equal(iris.presented,null);assert.deepEqual(failed,[]);
});

test('Iris forwards animated placement transforms without rebuilding the prepared world',async t=>{
 const frames=[];
 const previous=globalThis.window;
 globalThis.window={__TAURI_INTERNALS__:{invoke:async(command,args)=>{
  if(command==='workbench_call')return {pack:{shadow_distance:8,sun_path_rotation:0},
   world:{world_uuid:'model-scene',environment_revision:'day',day_time:6000,chunks:[]}};
  assert.equal(command,'iris_draw');frames.push(args.frame);
  return new Uint8Array(64);
 }}};
 t.after(()=>{if(previous===undefined)delete globalThis.window;else globalThis.window=previous;});
 const modelGroup=new THREE.Group(),pivot=new THREE.Group(),mesh=new THREE.Mesh();
 modelGroup.add(pivot);pivot.add(mesh);
 pivot.position.set(10,20,30);mesh.position.x=1.25;
 const iris=Object.assign(Object.create(OfflineIrisView.prototype),{shader:'sky.zip',key:'sky.zip:local::day:'+mesh.id,
  atlas:{texture:{version:0},animate(){}},atlasVersion:0,start:0});
 const data={key:'local',modelGroup,region:{world_uuid:'model-scene',environment_revision:'day'},camera:new THREE.PerspectiveCamera(),
  width:4,height:4,snapshot:{bounds:[0,0,0,15,15,15],blocks:{}},lod:{enabled:false}};
 await iris.draw(data,{current:()=>frames.length===0});
 assert.deepEqual(frames[0].placement_transforms[0].slice(12,15),[11.25,20,30]);
 pivot.rotation.y=Math.PI/2;
 await iris.draw(data,{current:()=>frames.length===1});
 const moved=frames[1].placement_transforms[0].slice(12,15);
 assert.ok(Math.hypot(...moved.map((value,i)=>value-[10,20,28.75][i]))<1e-8);
});

test('a superseded shader failure cannot suppress a queued new view',async()=>{
 const gate=deferred(),shown=[],errors=[];
 const iris=Object.assign(Object.create(OfflineIrisView.prototype),{shader:'sky.zip',canvas:{hidden:false},error:{},say:text=>errors.push(text),
  draw:async(data,{current})=>{shown.push(data.key);if(data.key==='first')await gate.promise;assert.ok(current());}});
 const data={lod:{enabled:true,meshes:new Map([['0,0',{}]])},region:{panorama:true}};
 iris.show({...data,key:'first'});const first=iris.pending;
 iris.show({...data,key:'second'});gate.reject(Error('Old request'));await first;await iris.pending;
 assert.deepEqual(shown,['first','second']);assert.deepEqual(errors,[]);
});
test('Iris keeps the last shaded frame while the same view loads new tiles',async()=>{
 const nextFrame=deferred(),latestFrame=deferred(),otherFrame=deferred(),requests=[];
 const region={panorama:true};
 const iris=Object.assign(Object.create(OfflineIrisView.prototype),{
  shader:'sky.zip',canvas:{hidden:true},error:{},say:assert.fail,
  draw:async({key,region:frameRegion},{current})=>{
   requests.push(key);
   if(frameRegion!==region)await otherFrame.promise;
   else if(key==='next tiles')await nextFrame.promise;
   else if(key==='latest tiles')await latestFrame.promise;
   if(!current())return;
   iris.canvas.hidden=false;
   iris.presented={key};
  },
 });
 const data={region,lod:{enabled:true,meshes:new Map([['0,0',{}]])}};
 iris.show({...data,key:'initial tiles'});
 await iris.pending;
 const initial=iris.presented;
 iris.show({...data,key:'next tiles'});
 const next=iris.pending;
 iris.show({...data,key:'latest tiles'});
 assert.equal(iris.canvas.hidden,false);
 assert.equal(iris.presented,initial);
 nextFrame.resolve();
 await next;
 assert.equal(iris.canvas.hidden,false);
 assert.equal(iris.presented,initial);
 latestFrame.resolve();
 await iris.pending;
 assert.deepEqual(iris.presented,{key:'latest tiles'});
 assert.deepEqual(requests,['initial tiles','next tiles','latest tiles']);

 iris.show({...data,region:{panorama:true},key:'latest tiles'});
 assert.equal(iris.canvas.hidden,true);
 assert.equal(iris.presented,null);
 assert.deepEqual(requests,['initial tiles','next tiles','latest tiles','latest tiles']);
 iris.setView(null);
 otherFrame.resolve();
 await iris.pending;
 assert.equal(iris.canvas.hidden,true);
 assert.equal(iris.presented,null);
});

test('Iris keeps presenting shaded frames through preview resolution changes and exports at the requested size',async t=>{
 const frames=[],painted=[],errors=[];
 let sceneReads=0;
 const inputs={pack:{shadow_distance:8,sun_path_rotation:0},world:{world_uuid:'low-power',environment_revision:'day',day_time:6000,chunks:[]}};
 const original={window:globalThis.window,document:globalThis.document,ImageData:globalThis.ImageData};
 const context={putImageData:image=>painted.push([image.width,image.height,image.pixels[0]])};
 globalThis.document={createElement:()=>({getContext:()=>context})};
 globalThis.ImageData=class {constructor(pixels,width,height){Object.assign(this,{pixels,width,height});}};
 globalThis.window={__TAURI_INTERNALS__:{invoke:async(command,{frame,previewToken}={})=>{
  if(command==='workbench_call'){sceneReads++;return inputs;}
  if(command==='iris_report')return {};
  assert.equal(command,'iris_draw');
  const gate=deferred();frames.push({frame,gate,previewToken});
  await gate.promise;
  return new Uint8Array(previewToken?0:frame.width*frame.height*4);
 }}};
 t.after(()=>{for(const [key,value] of Object.entries(original)){if(value===undefined)delete globalThis[key];else globalThis[key]=value;}});
 const iris=Object.assign(Object.create(OfflineIrisView.prototype),{shader:'sky.zip',canvas:{hidden:true},ctx:context,error:{},key:'sky.zip:local::day',
  say:message=>errors.push(message),atlas:{texture:{version:0},animate(){}},atlasVersion:0,start:0});
 const data={key:'local',region:{world_uuid:'low-power',environment_revision:'day'},camera:new THREE.PerspectiveCamera(),
  width:800,height:500,snapshot:{bounds:[0,0,0,15,15,15],blocks:{}},chunks:{meshes:()=>[{}]},lod:{enabled:false}};
 const next=()=>new Promise(resolve=>setImmediate(resolve));
 async function finish(index,width,height){
  await next();
  const {frame,gate}=frames[index];
  assert.deepEqual([frame.width,frame.height],[width,height]);
  gate.resolve();
  await iris.pending;
 }
 iris.show(data);
 await finish(0,800,500);
 const full=iris.presented;
 iris.previewToken='shared-preview';
 iris.previewBuffer=new ArrayBuffer(800*500*4);
 new Uint8Array(iris.previewBuffer)[0]=123;
 data.camera.position.x=70;
 iris.show({...data,key:'new-background-coverage',lod:{enabled:true,coverageKey:'outside-the-prepared-window',meshes:new Map(),stateAt:()=>undefined},reduced:true});
 assert.equal(iris.presented,full);
 assert.equal(iris.canvas.hidden,false);
 await finish(1,400,250);
 assert.equal(frames[1].frame.moving_preview,true);
 assert.equal(frames[1].frame.camera[0],70);
 assert.equal(sceneReads,1);
 assert.equal(iris.presented.key,'local');
 assert.equal(iris.presented.reduced,true);
 assert.equal(iris.presented.transport,'shared');
 assert.equal(frames[1].previewToken,'shared-preview');
 const reduced=iris.presented;
 iris.show(data);
 assert.equal(iris.presented,reduced);
 assert.equal(iris.canvas.hidden,false);
 await next();
 frames[2].gate.reject(Error('frame interrupted'));
 await iris.pending;
 assert.equal(iris.presented,reduced);
 assert.equal(iris.canvas.hidden,false);
 assert.equal(errors.length,1);
 iris.show(data);
 await finish(3,800,500);
 assert.equal(frames[3].frame.moving_preview,undefined);
 assert.equal(frames[3].previewToken,'shared-preview');
 assert.equal(iris.presented.reduced,false);
 const settled=iris.presented;
 const capture=iris.capture({...data,width:701,height:451,reduced:true});
 await finish(4,701,451);
 assert.equal(frames[4].frame.samples,8);
 assert.equal(frames[4].frame.moving_preview,undefined);
 assert.equal(frames[4].previewToken,undefined);
 const image=await capture;
 assert.deepEqual([image.width,image.height],[701,451]);
 assert.equal(iris.presented,settled);
 assert.deepEqual(painted,[[800,500,0],[400,250,123],[800,500,123],[701,451,0]]);
});

test('Iris reads only newly resident lighting columns and invalidates reuse on a new world revision',async t=>{
 const previous=globalThis.window,requests=[];
 globalThis.window={__TAURI_INTERNALS__:{invoke:async(command,{args})=>{
  assert.equal(command,'workbench_call');
  requests.push(args);
  return {pack:args.light_only?undefined:{profile:'test'},world:{chunks:args.chunk_positions.map(([x,z])=>({x,z}))}};
 }}};
 t.after(()=>{if(previous===undefined)delete globalThis.window;else globalThis.window=previous;});
 const iris=Object.create(OfflineIrisView.prototype);
 const data=x=>({region:{world_uuid:'resident',panorama:true},lod:{enabled:true,meshes:new Map([['tile',{userData:{tile:{x,z:0}}}]])}});
 iris.inputs=await iris.readInputs(data(0),'sky.zip','world-on-disk','light');
 iris.inputs=await iris.readInputs(data(1),'sky.zip','world-on-disk','light');
 assert.deepEqual(requests.map(request=>[request.light_only,request.chunk_positions.length]),[[false,16],[true,8]]);
 assert.equal(iris.inputs.pack.profile,'test');
 assert.equal(iris.inputs.world.chunks.length,16);
 iris.inputs=await iris.readInputs(data(1),'sky.zip','changed','light');
 assert.equal(requests.at(-1).light_only,false);
 assert.equal(requests.at(-1).chunk_positions.length,16);
});

test('a paused Iris preview can resume presenting its resident scene before a replacement is available',async t=>{
 const previous={window:globalThis.window,ImageData:globalThis.ImageData};
 const calls=[],paints=[];
 globalThis.ImageData=class {constructor(_pixels,width,height){Object.assign(this,{width,height});}};
 globalThis.window={__TAURI_INTERNALS__:{invoke:async(command,{frame,token})=>{
  calls.push({command,frame,token});
  if(command==='iris_draw')return new Uint8Array(frame.width*frame.height*4);
  assert.equal(command,'iris_activate_preview');
  return true;
 }}};
 t.after(()=>{for(const [key,value] of Object.entries(previous)){if(value===undefined)delete globalThis[key];else globalThis[key]=value;}});
 const region={world_uuid:'ready-world',panorama:true},snapshot={bounds:[0,0,0,31,31,31],blocks:{}};
 const inputs={pack:{shadow_distance:8,sun_path_rotation:0},world:{world_uuid:'ready-world',environment_revision:'day',day_time:6000,chunks:[]}};
 const atlas={texture:{version:1},animate(){}};
 const resident={viewKey:'old',renderKey:'old-baked',region,snapshot,inputs,placements:[]};
 const iris=Object.assign(Object.create(OfflineIrisView.prototype),{shader:'sky.zip',resident,key:resident.renderKey,
  startBackground(data){this.background={key:data.key,token:'replacement',ready:false};},
  canvas:{hidden:false},error:{},atlas,atlasVersion:1,ctx:{putImageData:image=>paints.push(image.width)},start:0});
 const data={key:'new',region,snapshot,camera:new THREE.PerspectiveCamera(),lowPower:true,width:80,height:50,
  lod:{enabled:true,coverageKey:'adjacent',info:{revision:'world',environment_revision:'day'},stateAt:()=>undefined}};
 await iris.draw(data);
 assert.equal(iris.background.ready,false);
 assert.equal(iris.presented.key,'old');
 data.camera.position.x=13;
 await iris.draw({...data,reduced:true});
 assert.equal(iris.presented.key,'old');
 assert.deepEqual(paints,[80,40]);
 const {lightKey}=iris.sceneInputKey(data);
 Object.assign(iris.background,{ready:true,inputs,lightKey,renderKey:iris.renderKey(data,inputs,'adjacent',[]),
  prepared:{atlas,atlasVersion:1,ownsAtlas:false,missing:[]}});
 await iris.draw(data);
 assert.equal(iris.presented.key,'new');
 assert.deepEqual(calls.map(c=>c.command),['iris_draw','iris_draw','iris_activate_preview','iris_draw']);
});

test('stopping the Iris preview abandons queued frames and waits for staged upload cleanup',async()=>{
 const drawing=deferred(),uploading=deferred();
 const background={task:uploading.promise,cancelUploadWait:()=>uploading.resolve()};
 const iris=Object.assign(Object.create(OfflineIrisView.prototype),{viewKey:'scene',viewRegion:{},canvas:{hidden:false},error:{},
  background,backgroundWork:background,pending:drawing.promise,queued:{key:'scene'}});
 const stopping=iris.stop();
 assert.equal(iris.queued,null);
 assert.equal(iris.background,null);
 assert.equal(iris.canvas.hidden,true);
 let stopped=false;
 void stopping.then(()=>{stopped=true;});
 await Promise.resolve();
 assert.equal(stopped,false);
 drawing.resolve();
 await stopping;
 assert.equal(stopped,true);
});
test('changing construction visibility only replaces affected model tiles',async()=>{
 const reads=[];
 const world=new Harness(async(name,{x,z,visibility_key})=>{reads.push([x,visibility_key]);return {...tile,x,z};});
 const metadata={revision:'construction',occupied_chunks:[[0,0],[2,0]],visibility_revision:'',visibility_tiles:{}};
 await world.initialize(metadata);
 world.enabled=true;
 await world.update(0,0,0,[0,0,0],null);
 const unaffected=world.meshes.get('1,0'),old=world.meshes.get('0,0');
 await world.initialize({...metadata,visibility_revision:'hidden',visibility_tiles:{'0,0':'changed'}});
 assert.equal(world.allTilesResident,false);
 await world.update(0,0,0,[0,0,0],null);
 assert.equal(world.meshes.get('1,0'),unaffected);
 assert.notEqual(world.meshes.get('0,0'),old);
 assert.deepEqual(reads,[[0,''],[1,''],[0,'changed']]);
 await world.initialize(metadata);
 await world.update(0,0,0,[0,0,0],null);
 assert.equal(world.meshes.get('1,0'),unaffected);
 assert.equal(reads.length,3);
 world.clear();
});

test('unchanged exposed faces retain their mesh, lookup and updated capture metadata',async()=>{
 const progress=[],reads=[];
 const world=new Harness(async(name,{x,z,visibility_key})=>{
  reads.push(x);
  return {...tile,x,z,revision:visibility_key||'base',render_hash:x===0?'roof-'+visibility_key:'unchanged'};
 });
 const base={revision:'palace',occupied_chunks:[[0,0],[2,0],[4,0]],visibility_revision:'',visibility_tiles:{}};
 const update=()=>world.update(0,0,1,[0,0,0],null);
 await world.initialize(base);world.enabled=true;await update();
 const shared=world.meshes.get('1,0'),lookup=world.lookups.get('1,0'),distant=world.meshes.get('2,0');
 world.progress=(done,total)=>progress.push([done,total]);
 await world.initialize({...base,visibility_revision:'hidden',visibility_tiles:{'0,0':'hidden','1,0':'border'}});
 await update();
 assert.equal(world.meshes.get('1,0'),shared);
 assert.equal(world.lookups.get('1,0'),lookup);
 assert.equal(shared.children[0].userData.tile.revision,'border');
 assert.equal(world.meshes.get('2,0'),distant);
 assert.deepEqual(reads,[0,1,2,0,1]);
 assert.deepEqual(world.lastUpdate,{candidates:2,reads:2,rebuilt:1,retained:2,atlas_replaced:false});
 assert.deepEqual(progress[0],[0,4]);
 await world.initialize(base);await update();
 assert.equal(world.lastUpdate.reads,0);
 assert.equal(world.lastUpdate.rebuilt,1);
 world.clear();
});
