import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';
import {deflateSync,gzipSync} from 'node:zlib';
import {decodeAnvilLz4} from './anvil-lz4.mjs';
import {identifyWorld,saveWorldSource,worldSource} from './world-source.mjs';
import {decodeSurfaceChunk,materialColor,readWorldChunk,sampleSurface,surfaceTile,worldIndex} from './world-surface.mjs';
import {javaReleases} from '../minecraft-version.js';
import {blockEntityAppearance} from './block-entity-appearance.mjs';
import {normalizeAnvilPalette} from './anvil-block-palette.mjs';
import {normalizeBlockState} from './block-states.mjs';
import {savedDetailSnapshot} from './render-context.mjs';
import {modelTile} from './world-models.mjs';
import {snapshotBytes} from './project-store.mjs';
import {constructionView,registerConstructionSource} from './construction-view.mjs';
import {blockConverter} from './design-conversion.mjs';
import {validateDesignPacket} from './world-writer.mjs';
import {readBuildingTemplate,templateStateForTarget} from '../plugins-src/building-template.mjs';
import {readWorldVisuals} from './world-visuals.mjs';
import {replaceModAdapters} from '../mod-render-adapters.js';
import {hooks as supplementaries} from '../plugins-src/mods/supplementaries-server.mjs';

replaceModAdapters([{namespaces:['supplementaries'],hooks:supplementaries}]);

const short=n=>Buffer.from([n>>>8,n&255]);
const int=n=>{const b=Buffer.alloc(4);b.writeInt32BE(n);return b;};
const text=s=>Buffer.concat([short(Buffer.byteLength(s)),Buffer.from(s)]);
const tag=(type,name,value)=>Buffer.concat([Buffer.from([type]),text(name),value]);
const compound=(...tags)=>Buffer.concat([...tags,Buffer.from([0])]);
const list=(type,...values)=>Buffer.concat([Buffer.from([type]),int(values.length),...values]);
const root=payload=>tag(10,'',payload);
const str=(key,value)=>tag(8,key,text(value));
const num=(key,value)=>tag(3,key,int(value));

test('WorldEdit imports respect clipboard offsets, varints, and the air option',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'terraweave-schem-'));
 t.after(()=>fs.rmSync(dir,{recursive:true}));
 const file=path.join(dir,'test.schem'),origin=[10,70,-3];
 const dimensions=['Width','Height','Length'].map((key,i)=>tag(2,key,short(i===0?2:1)));
 const palette=tag(10,'Palette',compound(num('minecraft:air',0),num('minecraft:stone',130)));
 const bytes=(key,values)=>tag(7,key,Buffer.concat([int(values.length),Buffer.from(values)]));
 for(const version of [1,2,3]){
  const make=values=>version===3?tag(10,'Schematic',compound(num('Version',3),...dimensions,
   tag(11,'Offset',Buffer.concat([int(3),int(-2),int(0),int(0)])),
   tag(10,'Blocks',compound(palette,bytes('Data',values))))):
   compound(num('Version',version),...dimensions,palette,bytes('BlockData',values),
    tag(11,'Offset',Buffer.concat([int(3),int(128),int(64),int(48)])),
    tag(10,'Metadata',compound(num('WEOffsetX',-2),num('WEOffsetY',0),num('WEOffsetZ',0))));
  const write=values=>{const data=make(values);fs.writeFileSync(file,gzipSync(root(version===3?compound(data):data)));};
  write([0,130,1]);
  assert.deepEqual(readBuildingTemplate(file,origin).blocks,[{x:9,y:70,z:-3,state:'minecraft:stone'}]);
  assert.equal(readBuildingTemplate(file,origin,true).blocks[0].state,'minecraft:air');
  write([0,130]);
  assert.throws(()=>readBuildingTemplate(file,origin),/截断/);
 }
 assert.equal(templateStateForTarget('minecraft:cauldron[level=2]'),'minecraft:water_cauldron[level=2]');
 assert.equal(templateStateForTarget('minecraft:short_grass','1.20.1'),'minecraft:grass');
});

test('Litematica signed regions read a palette index spanning two long words',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'terraweave-litematic-'));
 t.after(()=>fs.rmSync(dir,{recursive:true}));
 const file=path.join(dir,'test.litematic');
 const vector=(name,x,y,z)=>tag(10,name,compound(num('x',x),num('y',y),num('z',z)));
 const entries=['air','glass','sand','stone','dirt'].map(s=>compound(str('Name','minecraft:'+s)));
 const words=Buffer.alloc(16);
 // Entry 21 spans bits 63..65. Index 3 sets bit 63 and the next word's low bit.
 words.writeBigUInt64BE(1n<<63n);words.writeBigUInt64BE(1n,8);
 const at=Buffer.alloc(8);
 at.writeDoubleBE(-20.5);
 const entity=compound(str('id','minecraft:armor_stand'),tag(9,'Pos',list(6,at,Buffer.alloc(8),Buffer.alloc(8))));
 const region=tag(10,'signed',compound(vector('Position',5,0,-4),vector('Size',-22,1,1),
  tag(9,'BlockStatePalette',list(10,...entries)),tag(12,'BlockStates',Buffer.concat([int(2),words])),tag(9,'Entities',list(10,entity))));
 fs.writeFileSync(file,gzipSync(root(compound(num('Version',6),tag(10,'Regions',compound(region))))));
 const parsed=readBuildingTemplate(file,[10,64,0]);
 assert.deepEqual(parsed.blocks,[{x:15,y:64,z:-4,state:'minecraft:stone'}]);
 assert.deepEqual(parsed.stands[0].position,[-5.5,64,-4]);
});

function flatRegion(directory,dataVersion,sectionY,state,minY){
 fs.mkdirSync(directory,{recursive:true});
 const palette=tag(9,'palette',list(10,compound(str('Name',state))));
 const section=compound(tag(1,'Y',Buffer.from([sectionY&255])),tag(10,'block_states',compound(palette)));
 const height=BigInt((sectionY+1)*16-minY);
 const packed=Buffer.alloc(4+37*8);
 packed.writeInt32BE(37);
 let word=0n;
 for(let i=0;i<7;i++)word|=height<<BigInt(i*9);
 for(let i=0;i<37;i++)packed.writeBigUInt64BE(word,4+i*8);
 const chunk=deflateSync(root(compound(num('DataVersion',dataVersion),str('Status','minecraft:full'),
  tag(9,'sections',list(10,section)),tag(10,'Heightmaps',compound(tag(12,'WORLD_SURFACE',packed))))));
 const bytes=Buffer.alloc(3*4096);
 bytes.writeUInt32BE(2<<8|1,0);bytes.writeUInt32BE(chunk.length+1,8192);bytes[8196]=2;chunk.copy(bytes,8197);
 const file=path.join(directory,'r.0.0.mca');
 fs.writeFileSync(file,bytes);
 return file;
}

test('Supplementaries saved chunks retain inscriptions, bunting order and decoration data',t=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'terraweave-supplementaries-region-'));
 t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
 const input=path.join(folder,'region'),project=path.join(folder,'project');
 fs.mkdirSync(input);
 const palette=['minecraft:air','supplementaries:blackboard','supplementaries:flower_box','supplementaries:sign_post','supplementaries:rope_buntings',
  'supplementaries:notice_board','supplementaries:item_shelf','supplementaries:cage']
  .map(name=>compound(str('Name',name)));
 const packed=Buffer.alloc(4+256*8);packed.writeInt32BE(256);packed.writeBigUInt64BE(0x76554321n,4);
 const section=compound(tag(1,'Y',Buffer.from([4])),tag(10,'block_states',compound(
  tag(9,'palette',list(10,...palette)),tag(12,'data',packed))));
 const pixels=Buffer.alloc(4+16*8);pixels.writeInt32BE(16);pixels.writeBigUInt64BE(0xf000000000000021n,4);
 const at=(x,id,...data)=>compound(str('id','supplementaries:'+id),num('x',x),num('y',64),num('z',0),...data);
 const stack=(slot,id,...data)=>compound(tag(1,'Slot',Buffer.from([slot])),str('id',id),tag(1,'Count',Buffer.from([1])),...data);
 const inventory=(...entries)=>tag(9,'Items',list(10,...entries));
 const bookTag=tag(10,'tag',compound(tag(9,'pages',list(8,text('第一张'),text('{"text":"第二张\\n到码头"}')))));
 const mapTag=tag(10,'tag',compound(num('map',6)));
 const yaw=Buffer.alloc(4);yaw.writeFloatBE(67.5);
 const entities=[
  at(0,'blackboard',tag(12,'Pixels',pixels)),
  at(1,'flower_box',tag(9,'Items',list(10,stack(2,'snowyspirit:ginger_flower'),stack(0,'minecraft:dandelion')))),
  at(2,'sign_post',tag(10,'SignUp',compound(tag(1,'Active',Buffer.from([1])),tag(1,'Left',Buffer.from([1])),
   tag(5,'Yaw',yaw),str('WoodType','minecraft:birch'),tag(10,'TextHolder',compound(
    tag(9,'message',list(8,text('{"text":"向北去码头"}'))),str('color','green')))))),
  at(3,'rope_buntings',tag(9,'Items',list(10,
   stack(3,'supplementaries:bunting',tag(10,'tag',compound(str('Color','orange')))),
   stack(0,'supplementaries:bunting',tag(10,'tag',compound(str('Color','blue'))))))),
  at(4,'notice_board',num('PageNumber',3),inventory(stack(0,'minecraft:written_book',bookTag))),
  at(5,'notice_board',inventory(stack(0,'minecraft:filled_map',mapTag))),
  at(6,'item_shelf',inventory(stack(0,'minecraft:diamond'))),
  at(7,'cage',tag(10,'MobHolder',compound(tag(10,'EntityData',compound(str('id','minecraft:rabbit'),num('RabbitType',3))))))
 ];
 const chunk=deflateSync(root(compound(num('DataVersion',3465),str('Status','minecraft:full'),
  tag(9,'sections',list(10,section)),tag(9,'block_entities',list(10,...entities)))));
 const bytes=Buffer.alloc(3*4096);
 bytes.writeUInt32BE(2<<8|1);bytes.writeUInt32BE(chunk.length+1,8192);bytes[8196]=2;chunk.copy(bytes,8197);
 fs.writeFileSync(path.join(input,'r.0.0.mca'),bytes);
 const data=path.join(folder,'data');fs.mkdirSync(data);
 const map=path.join(data,'map_6.dat');
 const writeMap=byte=>{
  const colors=tag(7,'colors',Buffer.concat([int(128*128),Buffer.alloc(128*128,byte)]));
  fs.writeFileSync(map,gzipSync(root(compound(tag(10,'data',compound(colors))))));
 };
 writeMap(6);
 saveWorldSource(input,undefined,project);
 const index=worldIndex(worldSource(project)),snapshot=savedDetailSnapshot([0,64,0,7,64,0],index);
 const board=snapshot.block_entities['0,64,0'],flowers=snapshot.block_entities['1,64,0'];
 assert.equal(board.columns[0],'120000000000000f');
 assert.deepEqual(flowers.slots,['minecraft:dandelion',null,'snowyspirit:ginger_flower']);
 const sign=snapshot.block_entities['2,64,0'],flags=snapshot.block_entities['3,64,0'];
 assert.equal(sign.boards[0],null);
 assert.equal(sign.boards[1].ink.lines[0],'向北去码头');
 assert.equal(sign.boards[1].wood,'minecraft:birch');
 assert.equal(sign.boards[1].yaw,67.5);
 assert.deepEqual(flags.slots,['blue',null,null,'orange']);
 const book=snapshot.block_entities['4,64,0'],noticeMap=snapshot.block_entities['5,64,0'];
 assert.equal(book.text,'第二张\n到码头');
 assert.equal(noticeMap.map_id,6);
 assert.equal(Buffer.from(noticeMap.map_colors,'base64')[0],6);
 assert.equal(snapshot.block_entities['6,64,0'].item,'minecraft:diamond');
 const [captive]=readWorldVisuals(index,[[0,0]]).captives;
 assert.deepEqual(captive.position,[7,64,0]);
 assert.equal(captive.mob.type,'minecraft:rabbit');
 assert.equal(captive.mob.variants.RabbitType,3);
 assert.deepEqual(snapshot.block_entities['7,64,0'].mob,captive.mob);
 const cache=path.join(folder,'models'),tile=modelTile(0,0,cache,index);
 assert.deepEqual(tile.groups.find(group=>group.state==='supplementaries:blackboard').block_entity,board);
 assert.deepEqual(tile.groups.find(group=>group.state==='supplementaries:flower_box').block_entity,flowers);
 assert.deepEqual(tile.groups.find(group=>group.state==='supplementaries:sign_post').block_entity,sign);
 assert.deepEqual(tile.groups.find(group=>group.state==='supplementaries:rope_buntings').block_entity,flags);
 assert.equal(tile.groups.find(group=>group.block_entity?.map_id===6).block_entity.map_colors,noticeMap.map_colors);
 writeMap(18);
 fs.utimesSync(map,new Date(),new Date(Date.now()+2000));
 const updated=modelTile(0,0,cache,index);
 assert.equal(Buffer.from(updated.groups.find(group=>group.block_entity?.map_id===6).block_entity.map_colors,'base64')[0],18);
 assert.notEqual(updated.render_hash,tile.render_hash);
});

test('bare Anvil region directories infer a Java release and preserve the chosen dimension without writing metadata',t=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'terraweave-region-only-'));
 t.after(()=>fs.rmSync(folder,{recursive:true}));
 const input=path.join(folder,'exported-chunks'),project=path.join(folder,'project');
 const file=flatRegion(input,javaReleases['1.21.4'],3,'minecraft:netherrack',0);
 const before=fs.readFileSync(file);
 const source=saveWorldSource(input,undefined,project,'minecraft:the_nether');
 const index=worldIndex(worldSource(project));
 assert.equal(index.minecraft,'1.21.4');
 assert.equal(index.dimension,'minecraft:the_nether');
 assert.equal(index.version_source,'chunks');
 assert.equal(index.day_time,null);
 assert.equal(index.region_directory,input);
 assert.equal(source.world_uuid,index.world_uuid);
 assert.deepEqual(sampleSurface(0,0,false,index),{y:63,state:'minecraft:netherrack'});
 assert.deepEqual(fs.readdirSync(input),['r.0.0.mca']);
 assert.deepEqual(fs.readFileSync(file),before);
});

test('zoomed-out map texels integrate alternating blocks across their footprint',t=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'terraweave-map-filter-'));
 t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
 flatRegion(folder,javaReleases['1.20.1'],4,'minecraft:stone',-64);
 const index=worldIndex(identifyWorld(folder)),cache=path.join(folder,'cache');
 const white='minecraft:white_wool',dark='minecraft:deepslate';
 const construction={block:(x,y,z)=>x<8?((Math.floor(x/2)+Math.floor(z/2))%2?white:dark):'minecraft:air'};
 const near=surfaceTile(0,0,0,cache,index,79,construction),far=surfaceTile(0,0,2,cache,index,79,construction);
 const avg=[16,8,0].reduce((color,k)=>color|(Math.round(((materialColor(white)>>k&255)+(materialColor(dark)>>k&255))/2)<<k),0);
 assert.deepEqual(near.colors.slice(0,4),[materialColor(dark),materialColor(dark),materialColor(white),materialColor(white)]);
 assert.deepEqual(far.colors.slice(0,2),[avg,avg]);
 assert.deepEqual(far.availability.slice(0,5),[2,2,1,1,0]);
 assert.deepEqual(far.coverage.slice(0,5),[255,255,255,255,0]);
});

for(const [version,layout] of [
 ['1.20.1',{overworld:'region',the_nether:'DIM-1/region',the_end:'DIM1/region'}],
 ['26.1',{overworld:'dimensions/minecraft/overworld/region',the_nether:'dimensions/minecraft/the_nether/region',the_end:'dimensions/minecraft/the_end/region'}]
])test('dimension-specific Anvil reads and heightmaps for Java '+version,t=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'terraweave-dimension-read-'));
 t.after(()=>fs.rmSync(folder,{recursive:true}));
 const world=path.join(folder,'world'),dataVersion=javaReleases[version];
 flatRegion(path.join(world,layout.overworld),dataVersion,4,'minecraft:stone',-64);
 flatRegion(path.join(world,layout.the_nether),dataVersion,3,'minecraft:netherrack',0);
 flatRegion(path.join(world,layout.the_end),dataVersion,4,'minecraft:end_stone',0);
 const level=gzipSync(root(compound(tag(10,'Data',compound(
  num('DataVersion',dataVersion),tag(10,'Version',compound(str('Name',version),num('Id',dataVersion)))
 )))));
 fs.writeFileSync(path.join(world,'level.dat'),level);
 assert.equal(identifyWorld(world).dimension,'minecraft:overworld');
 const seen=new Set();
 for(const [name,state,y] of [['overworld','stone',79],['the_nether','netherrack',63],['the_end','end_stone',79]]){
  const key='minecraft:'+name,index=worldIndex(identifyWorld(world,folder,key));
  assert.equal(identifyWorld(path.join(world,layout[name])).dimension,key);
  assert.equal(index.version_source,'level.dat');
  assert.equal(index.minecraft,version);
  seen.add(index.world_uuid);
  assert.deepEqual(sampleSurface(0,0,true,index),{y,state:'minecraft:'+state});
  const surface=surfaceTile(0,0,0,path.join(folder,'cache'),index);
  assert.equal(surface.heights[0],y);
  assert.equal(surfaceTile(0,0,0,path.join(folder,'cache'),index,y).availability[0],2);
  assert.equal(savedDetailSnapshot([0,y,0,0,y,0],index).blocks['0,'+y+',0'],'minecraft:'+state);
  assert.ok(modelTile(0,0,path.join(folder,'models'),index).groups.some(group=>group.state==='minecraft:'+state));
 }
 assert.equal(seen.size,3);
 if(version==='1.20.1'){
  const paper=path.join(folder,'paper'),sibling=path.join(folder,'paper_nether'),nether=path.join(sibling,'DIM-1','region');
  flatRegion(path.join(paper,'region'),dataVersion,4,'minecraft:stone',-64);
  flatRegion(nether,dataVersion,3,'minecraft:netherrack',0);
  fs.writeFileSync(path.join(paper,'level.dat'),level);
  fs.writeFileSync(path.join(sibling,'level.dat'),level);
  assert.equal(identifyWorld(paper,folder,'minecraft:the_nether').region_directory,nether);
  assert.equal(identifyWorld(sibling).dimension,'minecraft:the_nether');
 }
});

for(const [version,dataVersion] of Object.entries(javaReleases)){
 test('Java '+version+' 离线读取 · DataVersion '+dataVersion,t=>{
  const world=fs.mkdtempSync(path.join(os.tmpdir(),'terraweave-java-release-'));
  t.after(()=>fs.rmSync(world,{recursive:true}));
  const relative=dataVersion>=4786?'dimensions/minecraft/overworld/region':'region';
  const region=path.join(world,relative);
  fs.mkdirSync(region,{recursive:true});
  const versionTag=tag(10,'Version',compound(str('Name',version),num('Id',dataVersion)));
  fs.writeFileSync(path.join(world,'level.dat'),gzipSync(root(compound(tag(10,'Data',compound(num('DataVersion',dataVersion),versionTag))))));
  const palette=tag(9,'palette',list(10,compound(str('Name','minecraft:stone'))));
  const section=compound(tag(1,'Y',Buffer.from([0])),tag(10,'block_states',compound(palette)));
  const chunk=root(compound(num('DataVersion',dataVersion),str('Status','minecraft:full'),tag(9,'sections',list(10,section))));
  const codecs=[gzipSync,deflateSync,b=>b];
  const compression=dataVersion%codecs.length;
  const payload=codecs[compression](chunk);
  const mca=Buffer.alloc(3*4096);
  mca.writeUInt32BE(2<<8|1,0);
  mca.writeUInt32BE(payload.length+1,8192);
  mca[8196]=compression+1;
  payload.copy(mca,8197);
  fs.writeFileSync(path.join(region,'r.0.0.mca'),mca);
  const index=worldIndex(identifyWorld(world));
  assert.equal(index.minecraft,version);
  assert.equal(index.data_version,dataVersion);
  assert.equal(index.chunk_count,1);
  assert.equal(index.region_directory,region);
  assert.equal(savedDetailSnapshot([0,0,0,0,0,0],index).blocks['0,0,0'],'minecraft:stone');
 });
}

test('saved submerged plants keep their models without exposing water faces around them',t=>{
 const world=fs.mkdtempSync(path.join(os.tmpdir(),'terraweave-seagrass-'));
 t.after(()=>fs.rmSync(world,{recursive:true}));
 const region=path.join(world,'region');
 fs.mkdirSync(region);
 const version=javaReleases['1.20.1'];
 fs.writeFileSync(path.join(world,'level.dat'),gzipSync(root(compound(tag(10,'Data',compound(
  num('DataVersion',version),tag(10,'Version',compound(str('Name','1.20.1'),num('Id',version)))
 ))))));
 const states=['air','water','seagrass','mud'].map(name=>compound(str('Name','minecraft:'+name)));
 const cell=(x,y,z)=>y*256+z*16+x;
 const words=Array(256).fill(0n);
 const set=(x,y,z,id)=>{
  const i=cell(x,y,z);
  words[i>>4]|=BigInt(id)<<BigInt((i&15)*4);
 };
 for(let y=2;y<=4;y++)for(let z=2;z<=4;z++)for(let x=2;x<=4;x++){
  set(x,y,z,x===3&&z===3?(y===3?2:y===2?3:1):1);
 }
 const packed=Buffer.alloc(4+words.length*8);
 packed.writeInt32BE(words.length);
 words.forEach((value,i)=>packed.writeBigUInt64BE(value,4+i*8));
 const section=compound(tag(1,'Y',Buffer.from([0])),tag(10,'block_states',compound(tag(9,'palette',list(10,...states)),tag(12,'data',packed))));
 const content=deflateSync(root(compound(num('DataVersion',version),str('Status','full'),tag(9,'sections',list(10,section)))));
 const mca=Buffer.alloc(3*4096);
 mca.writeUInt32BE(2<<8|1,0);
 mca.writeUInt32BE(content.length+1,8192);
 mca[8196]=2;content.copy(mca,8197);
 fs.writeFileSync(path.join(region,'r.0.0.mca'),mca);
 const tile=modelTile(0,0,path.join(world,'model-cache'),worldIndex(identifyWorld(world)));
 const packedTile=(x,y,z)=>(y+64)*1024+z*32+x;
 const plant=tile.groups.find(g=>g.positions.includes(packedTile(3,3,3)));
 assert.equal(plant.state,'minecraft:seagrass');
 assert.equal(plant.fluid_mask,63);
 const water=tile.groups.find(g=>g.positions.includes(packedTile(2,3,3)));
 assert.equal(water.fluid_mask&1,1);
});

test('saved pane models connect across panorama tiles and leave stored connection states intact',t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'terraweave-panes-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const region=path.join(directory,'region');fs.mkdirSync(region);
 const version=javaReleases['1.20.1'];
 const pane='minecraft:glass_pane',tinted='minecraft:cyan_stained_glass_pane';
 const states=['minecraft:air','minecraft:dark_oak_planks',pane,tinted].map(state=>compound(str('Name',state)));
 const explicit=compound(str('Name',pane),tag(10,'Properties',compound(...['east','north','south','west'].map(side=>str(side,'false')))));
 const makeChunk=cells=>{
  const data=Buffer.alloc(4+256*8);data.writeInt32BE(256);
  for(const [x,z,id] of cells){
   const at=4+z*8;
   data.writeBigUInt64BE(data.readBigUInt64BE(at)|BigInt(id)<<BigInt(x*4),at);
  }
  const section=compound(tag(1,'Y',Buffer.from([4])),tag(10,'block_states',compound(
   tag(9,'palette',list(10,...states,explicit)),tag(12,'data',data))));
  return deflateSync(root(compound(num('DataVersion',version),str('Status','minecraft:full'),tag(9,'sections',list(10,section)))));
 };
 const chunks=[makeChunk([[14,0,1],[15,0,2]]),makeChunk([[0,0,3],[1,0,1],[1,1,4],[2,1,1],[8,8,2]])];
 const mca=Buffer.alloc(4*4096);
 for(const [i,data] of chunks.entries()){
  const sector=i+2,offset=sector*4096;
  mca.writeUInt32BE(sector<<8|1,(i+1)*4);
  mca.writeUInt32BE(data.length+1,offset);mca[offset+4]=2;data.copy(mca,offset+5);
 }
 fs.writeFileSync(path.join(region,'r.0.0.mca'),mca);
 const index={directory,minecraft:'1.20.1',regions:[{x:0,z:0,size:mca.length,mtime:1}]};
 const cache=path.join(directory,'model-cache');
 const left=modelTile(0,0,cache,index),right=modelTile(1,0,cache,index);
 const group=(tile,x,z)=>tile.groups.find(g=>g.positions.includes(128*1024+z*32+x));
 const first=group(left,31,0),second=group(right,0,0);
 assert.equal(first.state,pane);assert.equal(first.model_state,pane+'[east=true,west=true]');
 assert.equal(second.state,tinted);assert.equal(second.model_state,tinted+'[east=true,west=true]');
 const standalone=group(right,1,1);
 assert.equal(standalone.state,pane+'[east=false,north=false,south=false,west=false]');
 assert.equal(standalone.model_state,undefined);
 assert.equal(group(right,8,8).model_state,undefined);
 assert.equal(decodeSurfaceChunk(readWorldChunk(1,0,directory)).block(15,64,0),pane);
});

test('legacy and modern banner and container NBT preserves their visible information',()=>{
 assert.deepEqual(blockEntityAppearance({id:'minecraft:banner',Patterns:[{Pattern:'cr',Color:14}]}),
  blockEntityAppearance({id:'minecraft:banner',patterns:[{pattern:'minecraft:cross',color:'red'}]}));
 assert.deepEqual(blockEntityAppearance({id:'minecraft:chest',CustomName:'{"text":"箱子"}',Items:[{Slot:3,id:'minecraft:diamond',Count:7}]}),
  blockEntityAppearance({id:'minecraft:chest',CustomName:{text:'箱子'},Items:[{Slot:3,id:'minecraft:diamond',count:7}]}));
});

test('26.2 overworld resolves modern regions, decodes external chunks and preserves sign appearance',t=>{
 const world=fs.mkdtempSync(path.join(os.tmpdir(),'terraweave-modern-anvil-'));
 t.after(()=>fs.rmSync(world,{recursive:true}));
 const region=path.join(world,'dimensions/minecraft/overworld/region');
 fs.mkdirSync(region,{recursive:true});
 fs.writeFileSync(path.join(world,'level.dat'),gzipSync(root(compound(tag(10,'Data',compound(
  num('DataVersion',4903),tag(10,'Version',compound(str('Name','26.2'),num('Id',4903)))
 ))))));
 const sign=compound(str('id','minecraft:sign'),num('x',0),num('y',0),num('z',0),
  tag(10,'front_text',compound(str('color','red'),tag(9,'messages',list(8,text('{"text":"入口"}'),text('26.2'))))));
 const section=compound(tag(1,'Y',Buffer.from([0])),tag(10,'block_states',compound(
  tag(9,'palette',list(10,compound(str('Name','minecraft:oak_sign'),tag(10,'Properties',compound(str('rotation','0'),str('waterlogged','false'))))))
 )));
 const chunk=root(compound(num('DataVersion',4903),str('Status','minecraft:full'),
  tag(9,'sections',list(10,section)),tag(9,'block_entities',list(10,sign))));
 const mca=Buffer.alloc(3*4096);
 mca.writeUInt32BE(2<<8|1,0);
 mca.writeUInt32BE(1,8192);
 mca[8196]=0x82;
 fs.writeFileSync(path.join(region,'r.0.0.mca'),mca);
 fs.writeFileSync(path.join(region,'c.0.0.mcc'),deflateSync(chunk));
 const source=identifyWorld(world);
 assert.equal(source.region_directory,region);
 const data=readWorldChunk(0,0,world);
 assert.equal(data.DataVersion,4903);
 assert.equal(decodeSurfaceChunk(data).block(0,0,0),'minecraft:oak_sign[rotation=0,waterlogged=false]');
 const index={...source,minecraft:'26.2',revision:'fixture',regions:[{x:0,z:0,size:12288,mtime:1}]};
 const snapshot=savedDetailSnapshot([0,0,0,0,0,0],index);
 assert.deepEqual(snapshot.block_entities['0,0,0'].front.lines,['入口','26.2','','']);
 assert.match(snapshotBytes(snapshot),/入口/);
 const tile=modelTile(0,0,path.join(world,'model-cache'),index);
 assert.equal(tile.minecraft,'26.2');
 assert.equal(tile.groups.find(group=>group.block_entity).block_entity.front.color,0xb02e26);
});

test('26.3 reads default and explicit block palettes in a world with older chunks',t=>{
 const world=fs.mkdtempSync(path.join(os.tmpdir(),'terraweave-26.3-'));
 t.after(()=>fs.rmSync(world,{recursive:true}));
 const directory=path.join(world,'dimensions/minecraft/overworld/region');
 fs.mkdirSync(directory,{recursive:true});
 const version=javaReleases['26.3'];
 const level=compound(num('DataVersion',version),
  tag(10,'Version',compound(str('Name','26.3'),num('Id',version))));
 fs.writeFileSync(path.join(world,'level.dat'),gzipSync(root(compound(tag(10,'Data',level)))));
 const chunk=(dataVersion,states)=>deflateSync(root(compound(num('DataVersion',dataVersion),
  str('Status','minecraft:full'),tag(9,'sections',list(10,compound(
   tag(1,'Y',Buffer.from([19])),tag(10,'block_states',compound(...states))
  ))))));
 const indices=Buffer.alloc(256*8);
 indices.writeBigUInt64BE(0x2_1_0n);
 const payloads=[
  chunk(version,[tag(9,'palette',list(10,
   compound(str('','minecraft:poplar_log')),
   compound(str('id','minecraft:poplar_log'),tag(10,'properties',compound(str('axis','x')))),
   compound(str('','minecraft:oak_stairs')))),
   tag(12,'data',Buffer.concat([int(256),indices]))]),
  chunk(version,[tag(9,'palette',list(8,text('minecraft:grass_block')))]),
  chunk(javaReleases['26.2'],[tag(9,'palette',list(10,compound(str('Name','minecraft:stone'))))])
 ];
 const mca=Buffer.alloc((2+payloads.length)*4096);
 for(const [cx,payload] of payloads.entries()){
  const sector=cx+2,offset=sector*4096;
  mca.writeUInt32BE(sector<<8|1,cx*4);
  mca.writeUInt32BE(payload.length+1,offset);
  mca[offset+4]=2;payload.copy(mca,offset+5);
 }
 fs.writeFileSync(path.join(directory,'r.0.0.mca'),mca);
 const index=worldIndex(identifyWorld(world));
 assert.equal(index.minecraft,'26.3');
 const expected=['minecraft:poplar_log[axis=y]','minecraft:poplar_log[axis=x]',
  'minecraft:oak_stairs[facing=north,half=bottom,shape=straight,waterlogged=false]'];
 assert.deepEqual(sampleSurface(1,0,true,world),{y:319,state:expected[0]});
 const snap=savedDetailSnapshot([0,304,0,32,304,0],index);
 assert.deepEqual([0,1,2,16,32].map(x=>snap.blocks[x+',304,0']),[...expected,'minecraft:grass_block[snowy=false]','minecraft:stone']);
 const colors=surfaceTile(0,0,0,path.join(world,'map-cache'),index,304);
 assert.deepEqual([0,1,2,16,32].map(x=>colors.availability[x]),[2,2,2,2,2]);
 const models=modelTile(0,0,path.join(world,'model-cache'),index);
 assert.ok(expected.every(state=>models.groups.some(group=>group.state===state)));
 const project=path.join(world,'conversion-project'),source=path.join(world,'building.json');
 fs.writeFileSync(source,JSON.stringify({schema:1,minecraft:'1.20.1',world_uuid:index.world_uuid,
  draft_id:'00000000-0000-4000-8000-000000000002',draft_revision:1,
  base:{'0,304,0':'minecraft:air'},changes:{'0,304,0':'minecraft:grass'},previously_applied:{}}));
 const call=(tool,args)=>{
  const result=spawnSync(process.execPath,['tools/creative-workbench.mjs','--json'],{
   cwd:new URL('..',import.meta.url),encoding:'utf8',input:JSON.stringify({tool,args}),
   env:{...process.env,TERRAWEAVE_STATE:project,TERRAWEAVE_PRIMARY_STATE:project,TERRAWEAVE_WORLD:world}
  });
  assert.equal(result.status,0,result.stdout||result.stderr);
  return JSON.parse(result.stdout);
 };
 const input={export_path:source},analysis=call('analyze_design_conversion',input);
 const converted=call('convert_design_export',{...input,analysis_token:analysis.analysis_token});
 const result=JSON.parse(fs.readFileSync(converted.path,'utf8'));
 assert.match(result.world_uuid,/^local-/);
 assert.deepEqual(result.base,{'0,304,0':expected[0]});
 assert.deepEqual(result.changes,{'0,304,0':'minecraft:short_grass'});
 assert.throws(()=>validateDesignPacket(result),/无效的织境工坊方案/);
 const audit=call('audit_world_version',{target_version:'26.2'});
 assert.equal(audit.scope.terrain_chunks,3);
 assert.ok(audit.issues.some(issue=>issue.kind==='incompatible_block'&&issue.id==='minecraft:poplar_log[axis=x]'));
 assert.match(fs.readFileSync(audit.report_path,'utf8'),/世界存档版本差异/);
 assert.deepEqual(fs.readFileSync(path.join(directory,'r.0.0.mca')),mca);
});

test('26.4 authoring and compact palettes use the 26.4 block catalog',()=>{
 assert.equal(normalizeBlockState('calcite_pillar','26.4'),'minecraft:calcite_pillar[axis=y]');
 assert.equal(normalizeBlockState('calcite_pillar[axis=x]','26.4'),'minecraft:calcite_pillar[axis=x]');
 assert.throws(()=>normalizeBlockState('calcite_pillar[axis=diagonal]','26.4'),/属性/);
 assert.throws(()=>normalizeBlockState('calcite_pillar','26.3'),/不存在/);
 const chunk=normalizeAnvilPalette({DataVersion:javaReleases['26.4'],status:'minecraft:full',sections:[{Y:0,block_states:{palette:[
  'minecraft:calcite_pillar',{id:'minecraft:calcite_pillar',properties:{axis:'z'}},
 ],data:Array(256).fill(0n)}}]});
 assert.deepEqual(chunk.sections[0].block_states.palette,[
  {Name:'minecraft:calcite_pillar',Properties:{axis:'y'}},
  {Name:'minecraft:calcite_pillar',Properties:{axis:'z'}},
 ]);
 assert.equal(decodeSurfaceChunk(chunk).block(0,0,0),'minecraft:calcite_pillar[axis=y]');
});

test('26.3 authoring and Anvil use actual defaults, including properties absent from the model',()=>{
 const cases=[
  ['acacia_fence','acacia_fence[east=false,north=false,south=false,waterlogged=false,west=false]'],
  ['andesite_wall','andesite_wall[east=none,north=none,south=none,up=true,waterlogged=false,west=none]'],
  ['poplar_trapdoor[waterlogged=true]','poplar_trapdoor[facing=north,half=bottom,open=false,powered=false,waterlogged=true]'],
  ['stone','stone']
 ];
 for(const [input,expected] of cases)assert.equal(normalizeBlockState(input,'26.3'),'minecraft:'+expected);
 assert.throws(()=>normalizeBlockState('poplar_log[axis=diagonal]','26.3'),/属性/);
 assert.throws(()=>normalizeBlockState('not_a_real_block','26.3'),/不存在/);
 const chunk=normalizeAnvilPalette({DataVersion:5023,sections:[{block_states:{palette:[
  {id:'minecraft:stone',properties:{}},'minecraft:acacia_fence'
 ]}}],block_entities:[{id:'minecraft:piston',blockState:{id:'minecraft:poplar_trapdoor',properties:{waterlogged:'true'}}}]});
 assert.deepEqual(chunk.sections[0].block_states.palette[0],{Name:'minecraft:stone'});
 assert.equal(chunk.sections[0].block_states.palette[1].Properties.north,'false');
 assert.equal(blockEntityAppearance(chunk.block_entities[0]).state,'minecraft:'+cases[2][1]);
});

test('all supported version pairs convert a common fully specified building block',()=>{
 const state='minecraft:oak_stairs[facing=east,half=top,shape=inner_left,waterlogged=true]';
 const versions=Object.keys(javaReleases);
 for(const source of versions)for(const target of versions){
  assert.deepEqual(blockConverter(source,target)(state),{state,kind:'exact'},source+' → '+target);
 }
});

test('conversion adapts verified aliases and requires explicit substitutes for unavailable states',()=>{
 assert.deepEqual(blockConverter('1.20.1','26.3')('minecraft:grass'),
  {state:'minecraft:short_grass',kind:'adapted'});
 assert.deepEqual(blockConverter('26.3','1.20.1')('minecraft:iron_chain[axis=x,waterlogged=true]'),
  {state:'minecraft:chain[axis=x,waterlogged=true]',kind:'adapted'});
 assert.equal(blockConverter('1.20.1','26.3')('minecraft:barrier').state,'minecraft:barrier[waterlogged=false]');
 assert.match(blockConverter('26.3','1.20.1')('minecraft:barrier[waterlogged=true]').reason,/waterlogged=true/);
 assert.match(blockConverter('26.1','1.21.11')('minecraft:note_block[instrument=trumpet]').reason,/trumpet/);
 const state='minecraft:poplar_log[axis=z]';
 assert.match(blockConverter('26.3','1.20.1')(state).reason,/目标版本没有/);
 assert.equal(blockConverter('26.3','1.20.1',{[state]:'minecraft:oak_log[axis=z]'})(state).state,'minecraft:oak_log[axis=z]');
 assert.match(blockConverter('26.3','1.20.1',{[state]:'minecraft:oak_log[facing=east]'})(state).reason,/替换后的方块/);
});

test('modern Paper metadata identifies the overworld and preserves an older project ID',t=>{
 const rootDir=fs.mkdtempSync(path.join(os.tmpdir(),'terraweave-paper-uuid-'));
 t.after(()=>fs.rmSync(rootDir,{recursive:true}));
 const game=path.join(rootDir,'world'),project=path.join(rootDir,'project');
 const overworld=path.join(game,'dimensions','minecraft','overworld');
 fs.mkdirSync(path.join(overworld,'region'),{recursive:true});
 const level=tag(10,'Data',compound(num('DataVersion',javaReleases['26.3'])));
 fs.writeFileSync(path.join(game,'level.dat'),gzipSync(root(compound(level))));
 const local=saveWorldSource(game,undefined,project).world_uuid;
 assert.match(local,/^local-/);
 const metadata=path.join(overworld,'data','paper','metadata.dat');
 fs.mkdirSync(path.dirname(metadata),{recursive:true});
 const bits=Buffer.from('56393027df574faf867c38deb58b6e9c','hex');
 const writeUuid=()=>fs.writeFileSync(metadata,gzipSync(root(compound(tag(10,'data',compound(
  tag(11,'uuid',Buffer.concat([int(4),bits]))
 ))))));
 writeUuid();
 const uuid='56393027-df57-4faf-867c-38deb58b6e9c';
 assert.equal(identifyWorld(game).world_uuid,uuid);
 assert.equal(worldSource(project).world_uuid,local);
 assert.equal(worldSource(project).paper_world_uuid,uuid);
 saveWorldSource(game,local,project);
 const ledger=path.join(rootDir,'writer-ledger'),operation='00000000-0000-4000-8000-000000000001';
 fs.mkdirSync(ledger);
 fs.mkdirSync(path.join(project,'exports'));
 fs.mkdirSync(path.join(project,'drafts'));
 fs.writeFileSync(path.join(project,'drafts','draft.json'),JSON.stringify({id:'draft',world_uuid:local,plan_id:'plan'}));
 const exportPath=path.join(project,'exports','draft.json'),design={draft_id:'draft',world_uuid:uuid,plan_id:'plan'};
 fs.writeFileSync(exportPath,JSON.stringify(design));
 registerConstructionSource(exportPath,design,ledger);
 fs.writeFileSync(path.join(ledger,operation+'.json'),JSON.stringify({
  id:operation,kind:'apply',order:1,...design,batches:[{changes:[{x:0,y:70,z:0,before:'minecraft:air',after:'minecraft:stone'}]}]
 }));
 const planning={objects:[{id:'plan',visible:false}],layers:[]};
 assert.equal(constructionView(project,local,planning,uuid)?.block(0,70,0,'minecraft:stone'),'minecraft:air');
 bits[15]^=255;writeUuid();
 assert.match(worldSource(project).error,/UUID 已变化/);
});

test('reads an actual lz4-java compressed block and rejects a corrupted checksum',()=>{
 const payload=Buffer.from('TFo0QmxvY2smFgAAAIACAAAYqFIBr1RlcnJhV2VhdmUKAP//YFBXZWF2ZUxaNEJsb2NrFgAAAAAAAAAAAAAAAA==','base64');
 assert.equal(decodeAnvilLz4(payload,1024).toString(),'TerraWeave'.repeat(64));
 assert.throws(()=>decodeAnvilLz4(payload,639),/length/);
 payload[17]^=1;
 assert.throws(()=>decodeAnvilLz4(payload,1024),/checksum/);
});
