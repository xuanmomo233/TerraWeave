import assert from 'node:assert/strict';
import fs from 'node:fs';
import {test} from 'node:test';
import * as THREE from 'three';
import {TexturedWorld,preparedModelParts} from '../textured-world.js';
import {modelPartsCache} from '../model-parts-cache.js';
import {OfflineIrisView,irisTerrainBatches} from '../offline-iris-view.js';
import {captureFrustum,farthestSceneDepth} from '../capture-renderer.js';
import {composeShadedPanorama,panoramaTileReader} from '../panorama-viewport.js';
import {applySceneLighting,changePreviewLighting,clockLabel,effectiveDayTime,nightVisionFill,previewLightingMode,readPreviewLighting,savePreviewLighting} from '../scene-lighting.js';

test('selecting a shader pack leaves baked mode and changes to time do not change the mode',()=>{
 const baked={pack:true,low_power:true,manual:null};
 assert.equal(previewLightingMode(baked),'baked');
 assert.equal(previewLightingMode(changePreviewLighting(baked,{manual:6000})),'baked');
 assert.equal(previewLightingMode(changePreviewLighting(baked,{pack:true})),'pack');
 assert.equal(previewLightingMode(changePreviewLighting(baked,{pack:false})),'workbench');
 assert.equal(previewLightingMode(changePreviewLighting(baked,{pack:true,low_power:true})),'baked');
});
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
import {resourcePath} from './resource-location.mjs';
import {drawSavedMap} from '../plugins-src/mods/notice-board.js';
import {buildCaptiveMob} from '../plugins-src/mods/supplementaries-creatures.js';
import {animatedDecorationMesh,placeDecoration} from '../decoration-motion.js';
import {connectingNeighbors} from './connecting-neighbors.mjs';
import {recolorWoodPixels} from '../plugins-src/mods/wood-palette.js';
import {everyCompatWood} from '../plugins-src/mods/everycompat-assets.mjs';
import {emitterKind} from '../world-particle-emitters.js';
import {replaceModAdapters} from '../mod-render-adapters.js';
import {hooks as supplementaries} from '../plugins-src/mods/supplementaries.js';
import {hooks as supplementariesData} from '../plugins-src/mods/supplementaries-server.mjs';
import {hooks as framedblocks} from '../plugins-src/mods/framedblocks.js';
import {hooks as framedblocksData} from '../plugins-src/mods/framedblocks-server.mjs';
import {hooks as rechiseled} from '../plugins-src/mods/rechiseled.js';
import {hooks as everycomp} from '../plugins-src/mods/every-compat.js';
import {hooks as refurbished} from '../plugins-src/mods/refurbished-furniture.js';

const modAdapters=Object.entries({supplementaries:{...supplementaries,...supplementariesData},
 framedblocks:{...framedblocks,...framedblocksData},rechiseled,everycomp,refurbished_furniture:refurbished,furniture:{}})
 .map(([namespace,hooks])=>({namespaces:[namespace],hooks}));
replaceModAdapters(modAdapters);

test('Fusion texture UVs follow saved neighbor states and preserve legacy full atlas proportions',async()=>{
 const id='rechiseled:test_connecting';
 const files={
  '/assets/rechiseled/blockstates/test_connecting.json':{variants:{'':{model:'rechiseled:block/test'}}},
  '/assets/rechiseled/models/block/test.json':{loader:'fusion:model',type:'fusion:connecting',
   connections:{type:'fusion:match_state',block:'rechiseled:adjacent',properties:{open:['true']}},
   elements:[{from:[0,0,0],to:[16,16,16],faces:{south:{texture:'rechiseled:block/connected'}}}]},
  '/assets/rechiseled/textures/block/connected.png.mcmeta':{fusion:{type:'connecting',connections:{type:'false'}},texture_size:[128,128]}
 };
 const model=async neighbor=>{
  const data=connectingNeighbors((x,y,z)=>x===1&&y===0&&z===0?neighbor:null,0,0,0);
  const [part]=await buildState(id,{neighbors:data,readJson:async n=>files[n],makeMaterial:()=>({})});
  const uv=Array.from(part.geometry.attributes.uv.array);part.geometry.dispose();return uv;
 };
 const stock=await model('rechiseled:adjacent[open=false]'),connected=await model('rechiseled:adjacent[open=true]');
 assert.equal(stock[0],0);
 assert.equal(stock[1],7/8);
 assert.equal(connected[0],1/8);
 assert.equal(connected[1],7/8);
});

test('FramedBlocks separates two saved camouflage materials and Every Compat keeps source alpha',async()=>{
 const cube=n=>({elements:[{from:[0,0,0],to:[16,16,16],faces:{up:{texture:n},north:{texture:n}}}]});
 const files={
  '/assets/minecraft/blockstates/stone.json':{variants:{'':{model:'minecraft:block/stone'}}},
  '/assets/minecraft/models/block/stone.json':cube('minecraft:block/stone'),
  '/assets/minecraft/blockstates/oak_planks.json':{variants:{'':{model:'minecraft:block/oak_planks'}}},
  '/assets/minecraft/models/block/oak_planks.json':cube('minecraft:block/oak_planks'),
  '/assets/another_furniture/blockstates/oak_chair.json':{variants:{'facing=north,tucked=false,variant=1':{model:'another_furniture:block/oak_chair'}}},
  '/assets/another_furniture/models/block/oak_chair.json':cube('another_furniture:block/chair/oak_back'),
 };
 const readJson=async name=>{if(!files[name])throw Error(name);return files[name];};
 const makeMaterial=(sprite,id,tint,blend,emission,fallback,pattern)=>({sprite,fallback,pattern});
 const appearance=blockEntityAppearance({id:'framedblocks:framed_double_slab',
  camo:{type:'framedblocks:block',state:{Name:'minecraft:oak_planks'}},
  camo_two:{type:'framedblocks:block',state:{Name:'minecraft:stone'}}});
 const halves=await buildState('framedblocks:framed_double_slab',{readJson,makeMaterial,blockEntity:appearance});
 assert.equal(halves.length,2);
 for(const p of halves)p.geometry.computeBoundingBox();
 const oak=halves.find(p=>p.material.sprite==='block/oak_planks'),stone=halves.find(p=>p.material.sprite==='block/stone');
 assert.equal(oak.geometry.boundingBox.max.y,.5);assert.equal(stone.geometry.boundingBox.min.y,.5);
 halves.forEach(p=>p.geometry.dispose());
 const [chair]=await buildState('everycomp:af/biomesoplenty/redwood_chair[facing=north]',{readJson,makeMaterial});
 assert.equal(chair.material.fallback,'biomesoplenty:block/redwood_planks');
 assert.equal(chair.material.pattern,'another_furniture:block/chair/oak_back');
 chair.geometry.dispose();
 const base=new Uint8ClampedArray([20,20,20,255,120,120,120,91,15,15,15,0]);
 recolorWoodPixels(base,new Uint8ClampedArray([50,12,5,255,195,120,45,255]));
 assert.deepEqual([...base],[50,12,5,255,195,120,45,91,15,15,15,0]);
});

test('FramedBlocks uses saved adjustable heights and corner offsets',async()=>{
 const readJson=async name=>{
  if(name.includes('/blockstates/'))return {variants:{'':{model:'minecraft:block/'+name.split('/').at(-1).replace('.json','')}}};
  return {elements:[{from:[0,0,0],to:[16,16,16],faces:{up:{texture:'block/'+name.split('/').at(-1).replace('.json','')}}}]};
 };
 const makeMaterial=sprite=>({sprite});
 const camo={state:{Name:'minecraft:oak_planks'}},camo_two={state:{Name:'minecraft:stone'}};
 const shapes=[
  ['framed_adj_double_slab',{first_height:5},[[0,5/16],[5/16,1]]],
  ['framed_collapsible_copycat_block',{offsets:3|(4<<4)},[[3/16,12/16]]],
  ['framed_collapsible_block[face=up]',{offsets:2|(4<<5)|(6<<10)|(8<<15)},[[0,14/16]]],
 ];
 for(const [state,nbt,bounds] of shapes){
  const id='framedblocks:'+state.split('[')[0];
  const appearance=blockEntityAppearance({id,camo,camo_two,...nbt});
  const parts=await buildState('framedblocks:'+state,{readJson,makeMaterial,blockEntity:appearance});
  const actual=parts.map(({geometry})=>{
   geometry.computeBoundingBox();
   const {min,max}=geometry.boundingBox;
   geometry.dispose();
   return [min.y,max.y];
  }).sort((a,b)=>a[0]-b[0]);
  assert.deepEqual(actual,bounds,state);
 }
 const unnamed=blockEntityAppearance({id:'framedblocks:framed_adj_double_slab',first_height:12});
 assert.equal(unnamed.firstHeight,12);
});

test('Every Compat resolves registered prefixes and the actual donor texture path',async()=>{
 const id='everycomp:q/regions_unexplored/vertical_redwood_planks';
 assert.equal(everyCompatWood(id).candidates[0],'quark:vertical_oak_planks');
 assert.ok(everyCompatWood('everycomp:lc/regions_unexplored/shelf_2x2_redwood').candidates.includes('lightmanscurrency:shelf_2x2_oak'));
 assert.ok(everyCompatWood('everycomp:mcf/regions_unexplored/redwood_picket_fence').candidates.includes('mcwfences:oak_picket_fence'));
 const files={
  '/assets/quark/blockstates/vertical_oak_planks.json':{variants:{'':{model:'quark:block/vertical_oak_planks'}}},
  '/assets/quark/models/block/vertical_oak_planks.json':{elements:[{from:[0,0,0],to:[16,16,16],faces:{north:{texture:'quark:block/vertical_oak_planks'}}}]},
  '/assets/regions_unexplored/blockstates/redwood_planks.json':{variants:{'':{model:'regions_unexplored:block/redwood_planks'}}},
  '/assets/regions_unexplored/models/block/redwood_planks.json':{elements:[{from:[0,0,0],to:[16,16,16],faces:{north:{texture:'regions_unexplored:block/planks/redwood'}}}]},
 };
 const [part]=await buildState(id,{readJson:async name=>{
  if(!Object.hasOwn(files,name))throw Error(name);
  return files[name];
 },makeMaterial:(sprite,block,tint,blend,emission,fallback,pattern)=>({sprite,fallback,pattern})});
 assert.equal(part.material.fallback,'regions_unexplored:block/planks/redwood');
 assert.equal(part.material.pattern,'quark:block/vertical_oak_planks');
 part.geometry.dispose();
 files['/assets/quark/blockstates/oak_trapped_chest.json']={variants:{'':{model:'quark:block/oak_chest'}}};
 const [chest]=await buildState('everycomp:q/regions_unexplored/redwood_trapped_chest[type=left,facing=east]',{
  readJson:async name=>{
   if(!Object.hasOwn(files,name))throw Error(name);
   return files[name];
  },makeMaterial:(sprite,block,tint,blend,emission,fallback,pattern)=>({sprite,fallback,pattern})});
 assert.equal(chest.material.sprite,'everycomp:entity/chest/q/regions_unexplored/redwood_trapped_chest_left');
 assert.deepEqual(chest.material.pattern,{sprite:'quark:quark_variant_chests/oak/trap_left',
  mask:'everycomp:quark_variant_chests/oak_chest_left_m'});
 chest.geometry.dispose();
 const pixels=new Uint8ClampedArray([128,100,80,255,255,230,20,255]);
 recolorWoodPixels(pixels,new Uint8ClampedArray([200,40,25,255]),new Uint8ClampedArray([0,0,0,255,0,0,0,0]));
 assert.deepEqual([...pixels],[200,40,25,255,255,230,20,255]);
});

test('Every Compat renders placeholder chests and one-sided table details from supplied assets',async()=>{
 const crate='everycomp:bp/biomesoplenty/redwood_trapped_chest';
 const raw='/assets/everycomp/models/block/fixture.json';
 const files={
  '/assets/everycomp/blockstates/bp/biomesoplenty/redwood_trapped_chest.json':{variants:{'':{model:'everycomp:block/fixture'}}},
  [raw]:{textures:{particle:'minecraft:block/acacia_planks'}},
  '/assets/buildersdelight/blockstates/oak_table_1.json':{variants:{'':{model:'buildersdelight:block/oak_table_1'}}},
  '/assets/buildersdelight/models/block/oak_table_1.json':{elements:[{
   from:[4,0,0],to:[4,16,16],faces:{north:{texture:'#missing'},east:{texture:'buildersdelight:block/oak_table_1'}}}]}
 };
 const options={
  readJson:async name=>{if(!Object.hasOwn(files,name))throw Error(name);return files[name];},
  makeMaterial:(sprite,id,tint,blend,emission,fallback,pattern)=>({sprite,pattern})
 };
 const [chest]=await buildState(crate+'[facing=east,type=right]',options);
 assert.equal(chest.material.sprite,'everycomp:entity/chest/bp/biomesoplenty/redwood_trapped_chest_right');
 assert.equal(chest.material.pattern.sprite,'blocksplus:entity/chest/acacia_trapped/right');
 assert.ok(chest.geometry.attributes.position.count>4);
 chest.geometry.dispose();
 files[raw]={elements:[{from:[0,0,0],to:[8,8,8],faces:{east:{texture:'everycomp:block/fixture'}}}]};
 const [direct]=await buildState(crate,options);
 assert.equal(direct.material.sprite,'everycomp:block/fixture');
 direct.geometry.dispose();
 const [table]=await buildState('everycomp:bdl/biomesoplenty/redwood_table_1',options);
 assert.equal(table.geometry.attributes.position.count,4);
 table.geometry.dispose();
 assert.equal(everyCompatWood('everycomp:abd/biomesoplenty/fence_log_redwood').candidates[0],'absentbydesign:fence_log_oak');
 assert.equal(everyCompatWood('everycomp:mbt/biomesoplenty/stripped_redwood_log_soul_wall_torch').candidates[0],
  'more_beautiful_torches:stripped_oak_log_soul_torch_wall');
 assert.equal(emitterKind('everycomp:bc/biomesoplenty/redwood_soul_campfire[facing=east,lit=true]'),'soul_campfire');
 assert.equal(emitterKind('everycomp:bc/biomesoplenty/redwood_soul_campfire[lit=false]'),null);
 assert.equal(emitterKind('everycomp:mbt/biomesoplenty/redwood_log_redstone_wall_torch[lit=false]'),null);
});

test('Every Compat reads Refurbished Furniture fan blades and rotates only the powered rotor',async()=>{
 const id='everycomp:rfm/biomesoplenty/redwood_dark_ceiling_fan';
 const base='refurbished_furniture:block/oak_dark_ceiling_fan_base_off';
 const wood='refurbished_furniture:block/oak_dark_ceiling_fan';
 const files={
  '/assets/refurbished_furniture/blockstates/oak_dark_ceiling_fan.json':{variants:{
   'facing=north,powered=false':{model:base,x:90},'facing=north,powered=true':{model:base,x:90}}},
  '/assets/refurbished_furniture/models/block/oak_dark_ceiling_fan_base_off.json':{
   elements:[{from:[4,12,4],to:[12,16,12],faces:{down:{texture:wood}}}]},
  '/assets/refurbished_furniture/models/extra/oak_dark_ceiling_fan_blade.json':{
   parent:'refurbished_furniture:block/ceiling_fan_blade',textures:{body:wood}},
  '/assets/refurbished_furniture/models/block/ceiling_fan_blade.json':{
   loader:'framework:open_model',components:[{from:[2,8,9],to:[12,8,24],faces:{up:{texture:'#body'}}}]}
 };
 const options={
  readJson:async name=>{if(!Object.hasOwn(files,name))throw Error(name);return files[name];},
  makeMaterial:(sprite,id,tint,blend,emission,fallback,pattern)=>({sprite,pattern})
 };
 const powered=await buildState(id+'[facing=north,powered=true]',options);
 assert.equal(powered.length,2);
 const rotor=powered.find(part=>part.motion);
 assert.ok(rotor);
 assert.ok(rotor.motion.axis[2]<-.999);
 assert.equal(rotor.material.pattern.mask,'everycomp:block/rfm/oak_ceiling_fan_m');
 const stopped=await buildState(id+'[facing=north,powered=false]',options);
 assert.equal(stopped.reduce((count,part)=>count+part.geometry.attributes.position.count,0),8);
 assert.ok(stopped.every(part=>!part.motion));
 for(const part of [...powered,...stopped])part.geometry.dispose();
});

test('Supplementaries captives keep bucket variants and animate without replacing geometry',async()=>{
 const colors=(14<<24)|(11<<16)|(3<<8)|1;
 const jar=blockEntityAppearance({id:'supplementaries:jar',BucketHolder:{
  Bucket:{id:'minecraft:tropical_fish_bucket',tag:{BucketVariantTag:colors}},FishTexture:7}});
 assert.equal(jar.mob.type,'minecraft:tropical_fish');
 assert.equal(jar.mob.variants.Variant,colors);
 assert.equal(jar.fluid,'minecraft:water');
 const textures=[];
 const fish=await buildCaptiveMob(jar.mob,async(name,tint)=>{
  textures.push([name,tint]);return new THREE.MeshLambertMaterial();
 });
 assert.deepEqual(textures,[['minecraft:entity/fish/tropical_b',0x3c44aa],
  ['minecraft:entity/fish/tropical_b_pattern_4',0xb02e26]]);
 const tail=fish.group.children[1],geometry=tail.children[0].geometry;
 fish.animate(.1);const start=tail.rotation.y;
 fish.animate(1);assert.notEqual(tail.rotation.y,start);
 assert.equal(tail.children[0].geometry,geometry);
 assert.equal(await buildCaptiveMob({type:'missingmod:animal'},async()=>null),null);
 fish.group.traverse(node=>{if(node.isMesh){node.geometry.dispose();node.material.dispose();}});
 const decoration=animatedDecorationMesh({geometry:new THREE.BoxGeometry(),material:new THREE.MeshLambertMaterial(),
  motion:{pivot:[.5,.5,.5],axis:[0,1,0],spin:1}},[12,3,8],{},0);
 const frame=decoration.matrix.clone(),mesh=decoration.geometry;
 placeDecoration(decoration,500);
 assert.ok(!decoration.matrix.equals(frame));
 assert.equal(decoration.geometry,mesh);
 assert.ok(new THREE.Vector3(.5,.5,.5).applyMatrix4(decoration.matrix).distanceTo(new THREE.Vector3(12.5,3.5,8.5))<1e-8);
 decoration.geometry.dispose();decoration.material.dispose();
});

test('Supplementaries decorations use saved cannon aim, clock time and both sides of flag patterns',async()=>{
 const modelPath=name=>'/assets/supplementaries/models/block/'+name+'.json';
 const statePath=name=>'/assets/supplementaries/blockstates/'+name+'.json';
 const stub={elements:[{from:[7,0,7],to:[9,16,9],faces:{north:{texture:'block/spruce_planks'}}}]};
 const files={
  [statePath('clock_block')]:{variants:{'':{model:'supplementaries:block/clock'}}},
  [modelPath('clock')]:stub,
  [statePath('flag_red')]:{variants:{'':{model:'supplementaries:block/flag'}}},
  [modelPath('flag')]:stub,
 };
 const render=async (state,nbt,context)=>buildState(state,{
  blockEntity:blockEntityAppearance(nbt,context),
  readJson:async name=>{assert.ok(files[name],name);return files[name];},
  makeMaterial:(texture,id,tint)=>({texture,tint})
 });
 const straight=await render('supplementaries:cannon[facing=north]',{id:'supplementaries:cannon',yaw:0,pitch:0});
 const aimed=await render('supplementaries:cannon[facing=north]',{id:'supplementaries:cannon',yaw:40,pitch:23});
 assert.notDeepEqual(straight[0].geometry.attributes.position.array,aimed[0].geometry.attributes.position.array);
 const morning=await render('supplementaries:clock_block[facing=north,two_faced=true]',{id:'supplementaries:clock_block'},{day_time:0});
 const noon=await render('supplementaries:clock_block[facing=north,two_faced=true]',{id:'supplementaries:clock_block'},{day_time:6000});
 const hands=parts=>parts.filter(part=>part.material.texture.endsWith('clock_hand')).flatMap(part=>Array.from(part.geometry.attributes.position.array));
 assert.equal(hands(morning).length,48);
 assert.notDeepEqual(hands(morning),hands(noon));
 const flag=await render('supplementaries:flag_red[facing=west]',{id:'supplementaries:flag',Patterns:[{Pattern:'cr',Color:11}]});
 const pattern=flag.find(part=>part.material.texture.endsWith('/cross'));
 assert.equal(pattern.geometry.index.count,12);
 assert.equal(pattern.material.tint,0x3c44aa);
 for(const part of [...straight,...aimed,...morning,...noon,...flag])part.geometry.dispose();
});

test('Supplementaries displays the saved notice page and map colors, and rests block items on the shelf',async t=>{
 const pixels=Buffer.alloc(128*128);pixels.set([6,7,18,26,246]);
 let map;
 const ink=[];
 const context={createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),
  putImageData:value=>{map=value.data;},measureText:text=>({width:text.length*5}),fillText:text=>ink.push(text)};
 assert.equal(drawSavedMap(context,pixels.toString('base64')),true);
 assert.deepEqual([...map.slice(0,20)],[127,178,56,255,67,94,29,255,255,0,0,255,167,167,167,255,127,167,150,255]);
 const original=globalThis.document;
 globalThis.document={createElement:()=>({getContext:()=>context})};
 t.after(()=>{if(original===undefined)delete globalThis.document;else globalThis.document=original;});
 const surface={elements:[{from:[0,0,0],to:[16,16,16],faces:{north:{texture:'block/stone'},up:{texture:'block/stone'}}}]};
 const shelf={elements:[{from:[0,1,13],to:[16,4,16],faces:{up:{texture:'supplementaries:block/item_shelf'}}}]};
 const assets={
  '/assets/supplementaries/blockstates/notice_board.json':{variants:{'facing=east':{model:'supplementaries:block/notice_board',y:90}}},
  '/assets/supplementaries/models/block/notice_board.json':surface,
  '/assets/supplementaries/blockstates/item_shelf.json':{variants:{'facing=west':{model:'supplementaries:block/item_shelf',y:270}}},
  '/assets/supplementaries/models/block/item_shelf.json':shelf,
  '/assets/example/models/item/display_cube.json':{parent:'example:block/display_cube'},
  '/assets/example/models/block/display_cube.json':{...surface,textures:{},display:{fixed:{scale:[.5,.5,.5],rotation:[0,90,0]}},gui_light:'side'},
 };
 async function build(block,appearance){
  const parts=await buildState(block,{blockEntity:appearance,readJson:async name=>assets[name],
   makeMaterial:sprite=>({sprite})});
  for(const p of parts){p.geometry.computeBoundingBox();p.geometry.dispose();}
  return parts;
 }
 const book=blockEntityAppearance({id:'supplementaries:notice_board',PageNumber:3,Items:[{Slot:0,id:'minecraft:written_book',
  components:{'minecraft:written_book_content':{pages:[{raw:{text:'第一页'}},{raw:{text:'第二页\n码头'}}]}}}]});
 const notice=await build('supplementaries:notice_board[facing=east,has_book=true]',book);
 assert.deepEqual(ink,['第二页','码头']);
 assert.ok(notice.find(p=>p.material.map).geometry.boundingBox.min.x>1);
 const mapped=await build('supplementaries:notice_board[facing=east,has_book=true]',
  {kind:'supplementaries_notice_board',map_id:2,map_colors:pixels.toString('base64')});
 assert.ok(mapped.find(p=>p.material.map).geometry.boundingBox.max.y===1);
 const display=await build('supplementaries:item_shelf[facing=west]',{kind:'supplementaries_display_item',item:'example:display_cube'});
 const object=display.find(p=>p.material.sprite==='block/stone').geometry.boundingBox;
 assert.equal(object.min.y,.25);
 assert.ok(Math.abs((object.max.x+object.min.x)/2-29/32)<1e-6);
});

test('Supplementaries road signs keep independent arrows, text and wood, and buntings keep directional colors',async t=>{
 const model=name=>'/assets/supplementaries/models/block/'+name+'.json';
 const state=name=>'/assets/supplementaries/blockstates/'+name+'.json';
 const assets={
  [state('sign_post')]:{variants:{'':{model:'supplementaries:block/sign_post'}}},
  [model('sign_post')]:{loader:'supplementaries:sign_post'},
  [model('sign_posts/template')]:{elements:[{from:[-4,2,6],to:[16,7,7],faces:{north:{texture:'#sign'}}}]},
  [state('rope_buntings')]:{multipart:[{apply:{model:'supplementaries:block/bunting'}}]},
  [model('bunting')]:{loader:'supplementaries:bunting'},
 };
 const drawn=[],before=globalThis.document;
 globalThis.document={createElement:()=>({getContext:()=>({fillText:text=>drawn.push(text),strokeText(){}})})};
 t.after(()=>{if(before===undefined)delete globalThis.document;else globalThis.document=before;});
 async function build(block,nbt){
  const parts=await buildState(block,{readJson:async name=>{if(!assets[name])throw Error(name);return assets[name];},
   blockEntity:blockEntityAppearance(nbt),makeMaterial:(sprite,id,tint,blend,emission,fallback)=>({sprite,fallback})});
  for(const part of parts){part.geometry.computeBoundingBox();part.geometry.dispose();}
  return parts;
 }
 const signs=await build('supplementaries:sign_post',{id:'supplementaries:sign_post',
  SignDown:{Active:1,Left:0,Yaw:90,WoodType:'biomesoplenty:redwood',
   TextHolder:{message:['{"text":"红木码头"}'],color:'blue',has_glowing_text:1}},
  SignUp:{Active:1,Left:1,Yaw:180,WoodType:'minecraft:spruce',
   TextHolder:{message:[{text:'山路'}],color:'yellow'}}});
 assert.deepEqual(drawn,['红木码头','山路']);
 const redwood=signs.find(p=>p.material.fallback==='biomesoplenty:block/redwood_planks');
 const spruce=signs.find(p=>p.material.sprite==='supplementaries:block/sign_posts/sign_post_spruce');
 assert.ok(redwood&&spruce);
 assert.ok(redwood.geometry.boundingBox.max.y<.5&&spruce.geometry.boundingBox.min.y>.5);
 const labels=signs.filter(part=>part.material.isMaterial);
 assert.equal(labels.length,2);
 assert.ok(labels[0].material.isMeshBasicMaterial);
 assert.ok(labels[0].geometry.boundingBox.max.x-labels[0].geometry.boundingBox.min.x>.9);
 assert.ok(labels[1].geometry.boundingBox.max.z-labels[1].geometry.boundingBox.min.z>.9);

 const flags={id:'supplementaries:rope_buntings',Items:[
  {Slot:3,id:'supplementaries:bunting',Count:1,tag:{Color:'light_blue'}},
  {Slot:2,id:'supplementaries:bunting',Count:1,tag:{Color:'red'}}]};
 const row=await build('supplementaries:rope_buntings[flip_tile=false]',flags);
 assert.equal(row.length,4);
 assert.equal(row.filter(part=>part.motion).length,2);
 const blue=row.find(p=>p.material.sprite.endsWith('bunting_light_blue'));
 const red=row.find(p=>p.material.sprite.endsWith('bunting_red'));
 assert.equal(blue.geometry.boundingBox.max.x,1);
 assert.equal(red.geometry.boundingBox.min.z,0);
 const rotated=await build('supplementaries:rope_buntings[flip_tile=true]',flags);
 assert.equal(rotated.find(p=>p.material.sprite.endsWith('bunting_red')).geometry.boundingBox.max.z,1);
});

test('Supplementaries rotates chalk and keeps a flower box slot empty',async()=>{
 const model=(namespace,name)=>'/assets/'+namespace+'/models/block/'+name+'.json';
 const state=(namespace,name)=>'/assets/'+namespace+'/blockstates/'+name+'.json';
 const simple=texture=>({elements:[{from:[6,0,6],to:[10,12,10],faces:{up:{texture}}}]});
 const assets={
  [state('supplementaries','blackboard')]:{variants:{'facing=east':{model:'supplementaries:block/board',y:90}}},
  [model('supplementaries','board')]:{loader:'supplementaries:blackboard',frame:'supplementaries:block/frame'},
  [model('supplementaries','frame')]:simple('supplementaries:block/blackboard'),
  [state('supplementaries','flower_box')]:{variants:{'face=wall':{model:'supplementaries:block/flower_box'}}},
  [model('supplementaries','flower_box')]:{loader:'supplementaries:flower_box',box:'supplementaries:block/tray'},
  [model('supplementaries','tray')]:simple('supplementaries:block/tray'),
  [state('minecraft','dandelion')]:{variants:{'':{model:'minecraft:block/dandelion'}}},
  [model('minecraft','dandelion')]:simple('minecraft:block/dandelion'),
  [model('supplementaries','plants/ginger_flower')]:simple('snowyspirit:block/ginger_pot'),
 };
 async function build(block,nbt){
  const parts=await buildState(block,{readJson:async name=>assets[name],
   blockEntity:blockEntityAppearance(nbt),makeMaterial:(texture,id,tint,blend,emission)=>({texture,tint,emission})});
  for(const part of parts){part.geometry.computeBoundingBox();part.geometry.dispose();}
  return parts;
 }
 const pixels=Array(16).fill(0n);pixels[0]=14n;pixels[15]=1n<<60n;
 const board=await build('supplementaries:blackboard[facing=east,glowing=true]',{id:'supplementaries:blackboard',Pixels:pixels});
 const red=board.find(p=>p.material.tint===0x993333),white=board.find(p=>p.material.tint===0xffffff);
 assert.ok(red&&white);
 assert.equal(red.material.emission,15);
 assert.equal(red.geometry.boundingBox.min.x,5/16);
 assert.equal(red.geometry.boundingBox.min.y,15/16);
 assert.equal(white.geometry.boundingBox.min.y,0);
 const planter=await build('supplementaries:flower_box[face=wall]',{id:'supplementaries:flower_box',Items:[
  {Slot:2,id:'snowyspirit:ginger_flower',Count:1},{Slot:0,id:'minecraft:dandelion',Count:1}]});
 const vanilla=planter.find(p=>p.material.texture==='block/dandelion'),modded=planter.find(p=>p.material.texture==='snowyspirit:block/ginger_pot');
 assert.equal(planter.length,3);
 assert.ok(vanilla.geometry.boundingBox.max.x<.5&&modded.geometry.boundingBox.min.x>.5);
 assert.ok(modded.geometry.boundingBox.min.z>.5);
});

test('Supplementaries renders saved books, liquid level and a cross-mod timber fill',async()=>{
 const state=name=>'/assets/supplementaries/blockstates/'+name+'.json';
 const model=name=>'/assets/supplementaries/models/block/'+name+'.json';
 const cube=texture=>({elements:[{from:[6,0,4],to:[10,10,12],faces:{up:{texture}}}]});
 const variant=name=>({variants:{'':{model:'supplementaries:block/'+name}}});
 const files={
  [state('book_pile')]:variant('book_pile'),[model('book_pile')]:{loader:'supplementaries:book_pile'},
  [model('books/book_written')]:cube('supplementaries:block/books/book_written'),
  [model('books/book_enchanted')]:cube('supplementaries:block/books/book_enchanted'),
  [state('jar')]:variant('jar'),[model('jar')]:{loader:'supplementaries:jar',model:'supplementaries:block/jar_model',liquid_width:8,liquid_max_height:12,liquid_y_offset:1},
  [model('jar_model')]:cube('supplementaries:block/jar_top'),
  '/assets/moonlight/soft_fluids/honey.json':{still_texture:'moonlight:block/soft_fluids/honey_liquid'},
  [state('timber_frame')]:variant('timber_frame_loader'),
  [model('timber_frame_loader')]:{loader:'supplementaries:frame_block',overlay:'supplementaries:block/timber_frame_overlay'},
  [model('timber_frame_overlay')]:cube('supplementaries:block/timber_frame'),
  '/assets/farmersdelight/blockstates/rich_soil.json':{variants:{'':{model:'farmersdelight:block/rich_soil'}}},
  '/assets/farmersdelight/models/block/rich_soil.json':cube('farmersdelight:block/rich_soil'),
 };
 const parts=async (state,entity)=>{
  const rendered=await buildState(state,{
   blockEntity:blockEntityAppearance(entity),readJson:async name=>{if(!files[name])throw Error(name);return files[name];},
   makeMaterial:(texture,_id,_tint,blend)=>({texture,blend})
  });
  return rendered.map(({geometry,material})=>{
   geometry.computeBoundingBox();const top=geometry.boundingBox.max.y;geometry.dispose();
   return {...material,top};
  });
 };
 const books=await parts('supplementaries:book_pile[books=2]',{id:'supplementaries:book_pile',Items:[
  {Slot:1,id:'minecraft:written_book',Count:1},{Slot:0,id:'minecraft:enchanted_book',Count:1}]});
 assert.deepEqual(books.map(part=>part.texture),['supplementaries:block/books/book_enchanted','supplementaries:block/books/book_written']);
 assert.ok(books[1].top>books[0].top);
 const jar=await parts('supplementaries:jar',{id:'supplementaries:jar',FluidHolder:{Fluid:'moonlight:honey',Count:6}});
 assert.deepEqual(jar[1],{texture:'moonlight:block/soft_fluids/honey_liquid',blend:true,top:7/16});
 const frame=await parts('supplementaries:timber_frame[has_block=true]',{id:'supplementaries:timber_frame',Mimic:{Name:'farmersdelight:rich_soil'}});
 assert.ok(frame.some(part=>part.texture==='farmersdelight:block/rich_soil'));
});

test('mod blockstates resolve namespaced model parents and textures',async()=>{
 const assets={
  '/assets/furniture/blockstates/cabinet.json':{variants:{'facing=east':{model:'furniture:block/cabinet',y:90}}},
  '/assets/furniture/models/block/cabinet.json':{parent:'library:block/cabinet_shape',render_type:'forge:translucent',
   textures:{panel:'furniture:block/cabinet.v2'}},
  '/assets/library/models/block/cabinet_shape.json':{
   elements:[{from:[0,0,0],to:[12,8,10],faces:{up:{texture:'#panel'},south:{texture:'minecraft:block/oak_planks'}}}]},
 };
 const parts=await buildState('furniture:cabinet[facing=east]',{
  readJson:async name=>{assert.ok(assets[name],name);return assets[name];},
  makeMaterial:(texture,id,tint,translucent)=>({texture:resourcePath('textures',texture,'.png'),translucent})
 });
 assert.deepEqual(parts.map(p=>p.material),[
  {texture:'furniture/textures/block/cabinet.v2.png',translucent:true},
  {texture:'minecraft/textures/block/oak_planks.png',translucent:true}
 ]);
 for(const p of parts)p.geometry.dispose();
 assert.throws(()=>resourcePath('models','furniture:../secret','.json'),/无效/);
});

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
 constructor(call,material=new THREE.MeshBasicMaterial()){super(new THREE.Scene(),call,modelPartsCache(async()=>[{geometry:new THREE.BoxGeometry(),material}]));this.createdAtlases=[];this.createdGroups=[];}
 createAtlas(materials){const texture=new THREE.Texture(),rects=new Map(materials.filter(m=>m.map).map(m=>[m.map,{}])),atlas={texture,rects};this.createdAtlases.push(atlas);return atlas;}
 bake(data,origin,resources){const group=new THREE.Group();group.userData={tile:data,origin};const mesh=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial());group.add(mesh);this.createdGroups.push(group);(resources?.lookups??this.lookups).set(data.x+','+data.z,new Map([[0,'minecraft:stone']]));return group;}
}
test('the compiled-model cache deduplicates requests and evicts by geometry bytes',async()=>{
 const calls=[];
 const geometry=new THREE.BufferGeometry();
 geometry.setAttribute('position',new THREE.BufferAttribute(new Float32Array(3),3));
 const cache=modelPartsCache(async state=>{calls.push(state);return [{geometry}];},{maxEntries:10,maxBytes:24});
 const [first,second]=await Promise.all([cache.get('a'),cache.get('a')]);
 assert.equal(first,second);
 await cache.get('b');
 await cache.get('a');
 await cache.get('c');
 await cache.get('a');
 await cache.get('b');
 assert.deepEqual(calls,['a','b','c','b']);
});

test('clearing a world drops its tile caches without invalidating a frozen capture',async()=>{
 const world=new Harness(async()=>tile);
 await world.initialize(info('a'));
 world.enabled=true;
 await world.update(0,0,10,[0,0,0],null);
 const capture=new Harness(async()=>{throw Error('the capture should reuse the tile');});
 capture.reuseCaptureTiles(world,'a');
 const resident=world.meshes.get('0,0').userData.tile;
 world.clear();
 assert.equal(world.cache.size,0);
 const prepared=await capture.prepareTile(await capture.tile({key:'0,0',x:0,z:0}));
 assert.equal(prepared.tile,resident);
 assert.ok(preparedModelParts(prepared.tile.groups[0]).length);
 capture.clear();
});

test('a tile read started before clear cannot repopulate the tile cache',async()=>{
 const gate=deferred(),world=new Harness(()=>gate.promise);
 await world.initialize(info('a'));
 const pending=world.tile({key:'0,0',x:0,z:0});
 world.clear();
 gate.resolve(tile);
 await pending;
 assert.equal(world.cache.size,0);
 assert.equal(world.pendingTiles.size,0);
});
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
 world.parts=modelPartsCache(async()=>{
  parts++;started.resolve();await gate.promise;
  return [{geometry:new THREE.BoxGeometry(),material:new THREE.MeshBasicMaterial()}];
 });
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

test('a fully visible panorama can enumerate overflow without extending residency',async()=>{
 const world=new Harness(async(name,{x,z})=>({...tile,x,z}));
 const capacity={...DEFAULT_RENDER_CAPACITY,residentTiles:2,streamTiles:1,maxVertices:1000};
 const origin=[0,0,0],overhead={intersectsBox:()=>true};
 world.setCapacity(capacity);
 await world.initialize({revision:'overhead',occupied_chunks:[[0,0],[2,0],[4,0]]});
 world.enabled=true;
 assert.deepEqual(world.visibleTiles({intersectsBox:box=>box.min.x<64},origin).map(tile=>tile.key),['0,0','1,0']);
 assert.equal(world.visibleTiles(overhead,origin).length,3);
 const update=()=>world.update(0,0,0,origin,null,[0,80,0],undefined,overhead,world.capacity.maxVertices,3,true);
 await update();
 assert.equal(world.meshes.size,2);
 assert.equal(world.allTilesResident,false);

 world.setCapacity({...capacity,maxVertices:1});
 await update();
 assert.equal(world.meshes.size,0);
 assert.equal(world.allTilesResident,false);
 assert.equal(world.budgetLimited,true);
 world.clear();
});
test('panorama coverage can reach terrain farther than the default camera plane',async()=>{
 const bounds=[-12000,0,-12000,12000,127,12000],origin=bounds.slice(0,3);
 const camera=new THREE.PerspectiveCamera(50,1,0.1,5000);
 camera.position.set(12000,20000,12000);
 camera.lookAt(12000,19976,11999);
 const world=new Harness(async()=>tile);
 await world.initialize({revision:'far',bounds,occupied_chunks:[[0,0,64,64],[500,0,64,64]]});
 assert.equal(world.visibleTiles(captureFrustum(camera),origin).length,0);
 camera.far=farthestSceneDepth(camera,bounds,origin)+16;
 camera.updateProjectionMatrix();
 assert.equal(world.visibleTiles(captureFrustum(camera),origin).length,2);
});
test('a shaded panorama reads only new or visibility-changed tiles while retaining its atlas',async t=>{
 const original=globalThis.document;
 globalThis.document={createElement:()=>({getContext:()=>({fillRect(){}})})};
 t.after(()=>{if(original===undefined)delete globalThis.document;else globalThis.document=original;});
 const reads=[],rendered=[];
 const lod=new Harness(async(name,{x,z,visibility_key})=>{
  assert.equal(name,'world_model_tile');
  reads.push([x,z,visibility_key]);
  return {...tile,x,z};
 });
 const info={revision:'saved',environment_revision:'light',visibility_revision:'original',occupied_chunks:[[0,0],[2,0],[4,0]]};
 await lod.initialize(info);
 const region={world_uuid:'same-world'},snapshot={bounds:[0,-64,0,95,319,31]};
 const cache=new Set();
 const iris={shader:'shade.zip',panoramaHits:async({keys})=>keys.filter(key=>cache.has(key)),
  async previewPanorama(_data,pages,_view,{selection,hits,spatialAA}){
   assert.equal(spatialAA,true);
   const prepared=[];
   for await(const page of pages())for(const {key} of page){prepared.push(key);cache.add(key);}
   rendered.push({prepared,reused:hits.size});
   return {canvases:[{}],report:{capture_batches:selection.keys.length,spatial_samples:4}};
  },presentPanorama(){} };
 const draw=candidates=>composeShadedPanorama({iris,data:{lod,region,snapshot},candidates,spatialAA:true},new AbortController().signal,()=>{});
 await draw(lod.tiles.slice(0,2));
 const scope=iris.panoramaAtlas.scope;
 await draw(lod.tiles.slice(1));
 assert.deepEqual(rendered[1],{prepared:['["2,0",""]'],reused:1});
 assert.deepEqual(reads,[[0,0,''],[1,0,''],[2,0,'']]);
 await lod.initialize({...info,visibility_revision:'updated',visibility_tiles:{'1,0':'hidden'}});
 await draw(lod.tiles.slice(1));
 assert.deepEqual(rendered[2],{prepared:['["1,0","hidden"]'],reused:1});
 assert.equal(iris.panoramaAtlas.scope,scope);
 assert.deepEqual(reads.at(-1),[1,0,'hidden']);
 iris.panoramaAtlas.atlas.texture.dispose();
});
test('resident and panorama preparation share a batched tile read and the prepared model',async()=>{
 const calls=[],started=deferred(),gate=deferred();
 const world=new Harness(async(name,request)=>{
  calls.push({name,request});
  started.resolve();
  await gate.promise;
  return request.tiles.map(({x,z})=>({...tile,x,z}));
 });
 world.enabled=true;
 world.batchTileReads=true;
 await world.initialize({revision:'shared',visibility_revision:'current',occupied_chunks:[[0,0],[2,0]]});
 const reader=panoramaTileReader(world,new THREE.Scene()),first=world.tiles[0];
 const resident=world.tile(first).then(raw=>world.prepareSharedTile(raw));
 const panorama=reader.read(first,new AbortController().signal);
 const second=reader.read(world.tiles[1],new AbortController().signal);
 await started.promise;
 gate.resolve();
 const [fromResident,fromPanorama]=await Promise.all([resident,panorama,second]);
 assert.equal(fromPanorama,fromResident);
 assert.equal(world.tilePrepares,2);
 assert.deepEqual(calls,[{name:'world_model_tiles',request:{world_revision:'shared',tiles:[{x:0,z:0,visibility_key:''},{x:1,z:0,visibility_key:''}]}}]);
 reader.staged.clear();reader.staged.markerMaterial.dispose();world.clear();
});
test('a late high resolution panorama texture rebuilds the atlas at native size',async t=>{
 const original=globalThis.document;
 globalThis.document={createElement:()=>({getContext:()=>({fillRect(){},clearRect(){},drawImage(){}})})};
 t.after(()=>{if(original===undefined)delete globalThis.document;else globalThis.document=original;});
 const map=new THREE.Texture({width:128,height:128});
 const lod=new Harness(async()=>tile,new THREE.MeshBasicMaterial({map}));
 await lod.initialize(info('saved'));
 const region={world_uuid:'same-world'},snapshot={bounds:[0,-64,0,31,319,31]};
 const sizes=[],scopes=[];
 const iris={shader:'shade.zip',async previewPanorama(_data,pages,_view,{atlas,selection}){
  sizes.push(atlas.tileSize);scopes.push(selection.scope);
  for await(const page of pages())assert.equal(page.length,1);
  return {canvases:[{}],report:{capture_batches:1,spatial_samples:4}};
 },presentPanorama(){} };
 await composeShadedPanorama({iris,data:{lod,region,snapshot,maxTextureSize:256},candidates:lod.tiles},new AbortController().signal,()=>{});
 assert.deepEqual(sizes,[16,128]);
 assert.notEqual(scopes[0],scopes[1]);
 assert.equal(iris.panoramaAtlas.atlas.rects.get(map).w,127);
 iris.panoramaAtlas.atlas.texture.dispose();map.dispose();
});
test('native panorama residency skips submitting a borrowed tile',async t=>{
 const original=globalThis.document;
 globalThis.document={createElement:()=>({getContext:()=>({fillRect(){}})})};
 t.after(()=>{if(original===undefined)delete globalThis.document;else globalThis.document=original;});
 const reads=[],submitted=[];
 const lod=new Harness(async(_name,{x,z})=>{reads.push(x);return {...tile,x,z};});
 await lod.initialize({revision:'same-world',occupied_chunks:[[0,0],[2,0]]});
 const data={lod,region:{world_uuid:'saved'},snapshot:{bounds:[0,0,0,63,319,31]}};
 const iris={shader:'shade.zip',async previewPanorama(_data,geometry,_view,{selection}){
  assert.equal(selection.keys.length,2);
  for await(const page of geometry(new Set([selection.keys[0]])))for(const {key} of page)submitted.push(key);
  return {canvases:[{}],report:{capture_batches:2,spatial_samples:4}};
 },presentPanorama(){} };
 await composeShadedPanorama({iris,data,candidates:lod.tiles},new AbortController().signal,()=>{});
 assert.deepEqual(reads,[1]);
 assert.deepEqual(submitted,['["1,0",""]']);
 iris.panoramaAtlas.atlas.texture.dispose();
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
test('the first shaded panorama shares pending resident lighting without rereading overlapping columns',async t=>{
 const previous=globalThis.window,requests=[],started=deferred(),gate=deferred();
 globalThis.window={__TAURI_INTERNALS__:{invoke:async(command,{args})=>{
  assert.equal(command,'workbench_call');
  requests.push(args);
  if(requests.length===1){started.resolve();await gate.promise;}
  return {pack:args.light_only?undefined:{profile:'test'},world:{world_uuid:'same',world_revision:'saved',environment_revision:'light',
   chunks:args.chunk_positions.map(([x,z])=>({x,z}))}};
 }}};
 t.after(()=>{if(previous===undefined)delete globalThis.window;else globalThis.window=previous;});
 const iris=Object.create(OfflineIrisView.prototype),data={region:{panorama:true,world_uuid:'same'},
  lod:{enabled:true,meshes:new Map([['tile',{userData:{tile:{x:0,z:0}}}]])}};
 const resident=iris.readInputs(data,'shade.zip','saved','light');
 await started.promise;
 const panorama=iris.readSavedLight(data,'shade.zip','saved','light',[[0,0],[1,1],[3,3]]);
 gate.resolve();
 const [preview,complete]=await Promise.all([resident,panorama]);
 assert.equal(preview.world.chunks.length,16);
 assert.deepEqual(complete.world.chunks,[{x:0,z:0},{x:1,z:1},{x:3,z:3}]);
 assert.equal(preview.pack,complete.pack);
 assert.deepEqual(requests[1].chunk_positions,[[3,3]]);
 assert.equal(requests[1].light_only,true);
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
