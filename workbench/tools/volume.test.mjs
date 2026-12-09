import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {deflateSync,gzipSync} from 'node:zlib';
import {greedyVolume,sectionIndices,volumeSceneInfo} from './world-volume.mjs';
import {buildState,materialSettings} from '../model-terrain.js';
import {decodeSurfaceChunk,sampleSurface,worldIndex} from './world-surface.mjs';
import {savedDetailSnapshot} from './render-context.mjs';
import {identifyWorld} from './world-source.mjs';
import {modelTile} from './world-models.mjs';

function fixture(dims){const sx=dims[0]+2,sy=sx*(dims[2]+2),cells=new Uint32Array(sy*(dims[1]+2));return {cells,put(x,y,z,color=0x778899){cells[(y+1)*sy+(z+1)*sx+x+1]=color;}};}
test('volumetric greedy faces preserve hollow interiors and exposed undersides',()=>{
 const dims=[3,3,3],f=fixture(dims);for(let x=0;x<3;x++)for(let y=0;y<3;y++)for(let z=0;z<3;z++)if(x!==1||y!==1||z!==1)f.put(x,y,z);
 const faces=greedyVolume(f.cells,dims);assert.equal(faces.length,12);assert.equal(faces.reduce((n,q)=>n+q[4]*q[5],0),60);
 const roof=fixture([3,8,3]);for(let x=0;x<3;x++)for(let z=0;z<3;z++)roof.put(x,6,z);const floating=greedyVolume(roof.cells,[3,8,3],[-20,-64,-20]);assert.equal(floating.length,6);assert.ok(floating.some(q=>q[0]===2&&q[1]===-58));assert.ok(floating.some(q=>q[0]===3&&q[1]===-57));
});
test('volume halo removes shared faces and never emits an exterior neighbor as local geometry',()=>{
 const f=fixture([1,1,1]);f.put(0,0,0);f.put(-1,0,0);const faces=greedyVolume(f.cells,[1,1,1]);assert.equal(faces.length,5);assert.ok(!faces.some(q=>q[0]===0));const empty=fixture([1,1,1]);empty.put(-1,0,0);assert.deepEqual(greedyVolume(empty.cells,[1,1,1]),[]);
});
test('packed block palette indices decode across 32-bit boundaries',()=>{
 const palette=Array.from({length:17},(_,i)=>({Name:'test:'+i})),data=Array.from({length:Math.ceil(4096/12)},(_,n)=>{let value=0n;for(let i=0;i<12;i++)value|=BigInt((n*12+i)%17)<<BigInt(i*5);return value;});
 const ids=sectionIndices({block_states:{palette,data}});for(let i=0;i<4096;i++)assert.equal(ids[i],i%17);
});
test('barriers stay invisible in scenery and use the imported icon only in helper mode',async()=>{
 assert.deepEqual(await buildState('minecraft:barrier'),[]);const requested=[],parts=await buildState('minecraft:barrier',{showInvisible:true,makeMaterial:(texture,id)=>{requested.push([texture,id]);return {};}});assert.deepEqual(requested,[['item/barrier','barrier']]);assert.equal(parts[0].geometry.getAttribute('position').count,4);assert.equal(materialSettings('barrier').transparent,true);parts[0].geometry.dispose();
 const heights=Array.from({length:37},()=>{let value=0n;for(let i=0;i<7;i++)value|=75n<<BigInt(i*9);return value;}),blocks=Array(256).fill(0n);for(let i=10*256;i<11*256;i++)blocks[Math.floor(i/16)]|=1n<<BigInt(i%16*4);
 const chunk=decodeSurfaceChunk({DataVersion:3465,Status:'minecraft:full',Heightmaps:{WORLD_SURFACE:heights},sections:[{Y:0,block_states:{palette:[{Name:'minecraft:stone'},{Name:'minecraft:barrier'}],data:blocks}}]});assert.equal(chunk.surface(2,3).state,'minecraft:barrier');assert.deepEqual(chunk.surface(2,3,true),{y:9,state:'minecraft:stone'});
});

test('Java 1.12.2 server regions open in the map and both 3D views without modifying the save',async t=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'tw-anvil-1122-'));
 t.after(()=>fs.rmSync(temp,{recursive:true}));
 const world=path.join(temp,'world'),region=path.join(world,'region'),cache=path.join(temp,'cache');
 fs.mkdirSync(region,{recursive:true});
 const short=n=>Buffer.from([n>>8,n&255]);
 const int=n=>{const b=Buffer.alloc(4);b.writeInt32BE(n);return b;};
 const text=s=>Buffer.concat([short(Buffer.byteLength(s)),Buffer.from(s)]);
 const tag=(type,name,...value)=>Buffer.concat([Buffer.from([type]),text(name),...value]);
 const root=(...tags)=>tag(10,'',...tags,Buffer.from([0]));
 const string=(name,value)=>tag(8,name,text(value));
 const number=(name,value)=>tag(3,name,int(value));
 const byte=(name,value)=>tag(1,name,Buffer.from([value]));
 const bytes=(name,value)=>tag(7,name,int(value.length),value);
 const list=(name,...entries)=>tag(9,name,Buffer.from([10]),int(entries.length),...entries);
 const end=Buffer.from([0]);
 const blocks=Buffer.alloc(4096),data=Buffer.alloc(2048),add=Buffer.alloc(2048);
 blocks.set([1,53,63,44,9],0);
 data[0]=0x31;data[1]=0x8c;add[1]=0x10;
 const section=Buffer.concat([byte('Y',4),bytes('Blocks',blocks),bytes('Data',data),bytes('Add',add),end]);
 const sign=Buffer.concat([string('id','minecraft:sign'),number('x',2),number('y',64),number('z',0),string('Text1','{"text":"旧服"}'),end]);
 const chunk=deflateSync(root(number('DataVersion',1343),tag(10,'Level',byte('TerrainPopulated',1),
  list('Sections',section),list('TileEntities',sign),end)));
 const regionBytes=Buffer.alloc(3*4096);
 regionBytes.writeUInt32BE(0x201,0);regionBytes.writeUInt32BE(chunk.length+1,8192);regionBytes[8196]=2;chunk.copy(regionBytes,8197);
 const file=path.join(region,'r.0.0.mca');fs.writeFileSync(file,regionBytes);
 const bare=worldIndex(identifyWorld(region));
 assert.equal(bare.source_minecraft,'1.12.2');assert.equal(bare.data_version,1343);assert.equal(bare.version_source,'chunks');
 const level=gzipSync(root(tag(10,'Data',number('DataVersion',1343),tag(10,'Version',string('Name','1.12.2'),number('Id',1343),end),end)));
 const levelFile=path.join(world,'level.dat');fs.writeFileSync(levelFile,level);
 const index=worldIndex(identifyWorld(world));
 assert.equal(index.source_minecraft,'1.12.2');assert.equal(index.minecraft,'1.20.1');assert.equal(index.version_source,'level.dat');
 assert.deepEqual([index.min_y,index.max_y],[0,255]);
 const project=path.join(temp,'project'),entry=fileURLToPath(new URL('./creative-workbench.mjs',import.meta.url));
 const call=(tool,args={})=>{
  const result=spawnSync(process.execPath,[entry,'--json'],{encoding:'utf8',input:JSON.stringify({tool,args}),
   env:{...process.env,TERRAWEAVE_STATE:project,TERRAWEAVE_PRIMARY_STATE:project,TERRAWEAVE_WORLD:''}});
  assert.equal(result.status,0,result.stdout||result.stderr);
  return JSON.parse(result.stdout);
 };
 assert.equal(call('save_world_source',{directory:world}).world_uuid,index.world_uuid);
 assert.equal(call('world_map_info').source_minecraft,'1.12.2');
 assert.deepEqual(sampleSurface(0,0,false,index),{y:64,state:'minecraft:granite'});
 assert.deepEqual(sampleSurface(8,0,false,index),{y:null,state:'minecraft:air',empty:true});
 assert.equal(sampleSurface(16,0,false,index),null);
 const snapshot=savedDetailSnapshot([0,64,0,4,65,0],index);
 const stair='minecraft:oak_stairs[facing=north,half=bottom,shape=straight]';
 assert.equal(snapshot.blocks['1,64,0'],stair);
 assert.equal(snapshot.blocks['2,64,0'],'minecraft:oak_sign[rotation=12]');
 assert.equal(snapshot.blocks['3,64,0'],'legacy:unmapped_300[data=8]');
 assert.equal(snapshot.blocks['0,65,0'],'minecraft:air');
 assert.equal(snapshot.block_entities['2,64,0'].front.lines[0],'旧服');
 assert.deepEqual(volumeSceneInfo(cache,index).occupied_chunks,[[0,0,64,79]]);
 const tile=modelTile(0,0,cache,index);
 assert.equal(tile.groups.find(group=>group.state===stair)?.positions.length,1);
 const models={
  '/assets/minecraft/blockstates/oak_stairs.json':{variants:{'facing=north,half=bottom,shape=straight':{model:'minecraft:block/oak_stairs'}}},
  '/assets/minecraft/models/block/oak_stairs.json':{elements:[{from:[0,0,0],to:[16,8,16],faces:{up:{texture:'minecraft:block/oak_planks'}}}]}
 };
 const parts=await buildState(stair,{minecraft:index.minecraft,readJson:async name=>models[name],makeMaterial:sprite=>sprite});
 assert.ok(parts.some(part=>part.material==='block/oak_planks'&&part.geometry.getAttribute('position').count>0));
 for(const part of parts)part.geometry.dispose();
 for(const [suffix,dimension] of [['DIM-1','minecraft:the_nether'],['DIM1','minecraft:the_end']]){
  const dimensionRegion=path.join(world,suffix,'region');fs.mkdirSync(dimensionRegion,{recursive:true});
  fs.writeFileSync(path.join(dimensionRegion,'r.0.0.mca'),regionBytes);
  const selected=worldIndex(identifyWorld(world,undefined,dimension));
  assert.equal(selected.dimension,dimension);assert.equal(selected.source_minecraft,'1.12.2');
  assert.equal(sampleSurface(0,0,false,selected).state,'minecraft:granite');
 }
 assert.deepEqual(fs.readFileSync(file),regionBytes);assert.deepEqual(fs.readFileSync(levelFile),level);
});
