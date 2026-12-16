import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {crc32,deflateSync,inflateSync} from 'node:zlib';
import {parseNbt,readLevelNbt} from './nbt.mjs';
import {identifyWorld,worldSource} from './world-source.mjs';
import {readWorldChunk,sampleSurface,surfaceTile,worldIndex} from './world-surface.mjs';
import {savedChunkReader} from './render-context.mjs';

function gray16(file,w,h,sample){
 const uint=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;};
 const chunk=(type,data)=>{const body=Buffer.concat([Buffer.from(type),data]);return Buffer.concat([uint(data.length),body,uint(crc32(body))]);};
 const header=Buffer.concat([uint(w),uint(h),Buffer.from([16,0,0,0,0])]);
 const rows=Buffer.alloc((2*w+1)*h);
 for(let z=0;z<h;z++)for(let x=0;x<w;x++)rows.writeUInt16BE(sample(x,z),(2*w+1)*z+1+x*2);
 fs.writeFileSync(file,Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]));
}

test('editable tile revisions, masks and Anvil export agree across a tile and negative region boundary',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'tw-canvas-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const pkg=JSON.parse(fs.readFileSync(new URL('../plugins/terrain-design.twplugin.json',import.meta.url)));
 const extension=await import('data:text/javascript;base64,'+Buffer.from(pkg.source).toString('base64'));
 const tools=new Map(),api={registerTool:(def,fn)=>tools.set(def.name,args=>fn(args,{root})),registerImporter(){}};
 extension.activate(api);
 const call=(name,args)=>tools.get(name)(args);
 const w=260,h=32,file=path.join(root,'dem.png');
 gray16(file,w,h,(x,z)=>20000+x+z);
 const design=call('create_terrain_design',{name:'跨界河岸',width:w,depth:h,origin:[-128,-16],heightmap_path:file,min_y:0,max_y:100});
 const id=design.design_id,folder=path.join(root,'authoring','terrain-designs',id);
 const thumbnail=call('preview_terrain_design',{design_id:id,max_side:128}).images[0];
 assert.deepEqual([thumbnail.width,thumbnail.height],[128,15]);
 fs.unlinkSync(file);
 const get=revision=>JSON.parse(fs.readFileSync(path.join(folder,revision+'.json')));
 fs.writeFileSync(path.join(root,'world-source.json'),JSON.stringify({
  type:'terrain_design',design_id:id,world_uuid:'12345678-4321-1234-4321-123456789012',
 }));
 const index1=worldIndex(worldSource(root)),tile1=surfaceTile(0,0,0,path.join(root,'map'),index1);
 assert.equal(sampleSurface(0,0,false,index1).y,63);
 assert.equal(savedChunkReader(index1).block(0,31,0),'minecraft:water[level=0]');
 assert.equal(readWorldChunk(0,20,index1),null);
 call('paint_terrain_design',{design_id:id,expected_revision:1,append_strokes:[
  {kind:'level',height:70,points:[[127,16],[129,16]],radius:4,feather:0},
  {kind:'water',height:75,points:[[127,16],[129,16]],radius:4,feather:0},
 ]});
 const [a,b]=[get(1),get(2)];
 assert.equal(a.canvas.tiles.length,3);assert.equal(a.canvas.tiles[2],b.canvas.tiles[2]);
 assert.notEqual(a.canvas.tiles[0],b.canvas.tiles[0]);assert.notEqual(a.canvas.tiles[1],b.canvas.tiles[1]);
 gray16(file,w,h,x=>x===128?65535:0);
 call('apply_terrain_mask',{design_id:id,expected_revision:2,mask_path:file,layer:'material',value:'andesite'});
 const samples=revision=>call('read_terrain_design',{design_id:id,revision,samples:[[127,16],[128,16],[129,16]]}).samples;
 assert.ok(samples(1).every(row=>row.position[1]===30));
 assert.ok(samples(2).every(row=>row.water_y===75&&row.position[1]===70));
 assert.deepEqual(samples(3).map(row=>row.material),['grass_block','andesite','grass_block']);
 gray16(file,w,h,()=>65535);
 call('apply_terrain_mask',{design_id:id,expected_revision:3,mask_path:file,layer:'biome',value:'swamp',min_y:70});
 assert.equal(samples(4)[1].biome,'swamp');
 assert.equal(call('read_terrain_design',{design_id:id,samples:[[2,1]]}).samples[0].biome,'river');
 const native=worldIndex(worldSource(root)),nativeReader=savedChunkReader(native);
 const tile4=surfaceTile(0,0,0,path.join(root,'map'),native);
 assert.equal(native.world_uuid,index1.world_uuid);
 assert.notEqual(tile4.revision,tile1.revision);
 assert.equal(tile4.heights[0],75);
 assert.equal(sampleSurface(0,0,false,index1).y,63);
 assert.equal(fs.existsSync(path.join(root,'exports')),false);
 let output;
 do{output=call('export_terrain_world',{design_id:id,revision:4});}while(!output.complete);
 assert.deepEqual(call('export_terrain_world',{design_id:id,revision:4}),output);
 const source=identifyWorld(output.world_directory,root),index=worldIndex(source),reader=savedChunkReader(index);
 assert.equal(index.chunk_count,34);
 const exportedTile=surfaceTile(0,0,0,path.join(root,'exported-map'),index);
 assert.deepEqual(tile4.colors,exportedTile.colors);
 assert.deepEqual(tile4.heights,exportedTile.heights);
 assert.deepEqual(tile4.availability,exportedTile.availability);
 assert.deepEqual(surfaceTile(0,0,0,path.join(root,'map'),native,74).colors,
  surfaceTile(0,0,0,path.join(root,'exported-map'),index,74).colors);
 for(const x of [-1,0,1]){
  assert.equal(reader.block(x,70,0),x===0?'minecraft:andesite':'minecraft:grass_block');
  assert.equal(reader.block(x,75,0),'minecraft:water[level=0]');
  assert.equal(reader.block(x,76,0),'minecraft:air');
  for(let y=69;y<=76;y++)assert.equal(nativeReader.block(x,y,0),reader.block(x,y,0));
 }
 assert.equal(readLevelNbt(path.join(output.world_directory,'level.dat')).Data.DataVersion,3465);
 const region=fs.readFileSync(path.join(output.world_directory,'region','r.0.0.mca'));
 const start=(region.readUInt32BE(0)>>>8)*4096;
 const decoded=parseNbt(inflateSync(region.subarray(start+5,start+4+region.readUInt32BE(start))));
 assert.equal(decoded.sections.length,24);
 assert.equal(decoded.Heightmaps.WORLD_SURFACE.length,37);
 assert.ok(decoded.sections[0].biomes.palette.includes('minecraft:swamp'));
});

test('filtered terrain fill previews connected edits and exports precise 16-bit heights',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'tw-terrain-selection-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const pkg=JSON.parse(fs.readFileSync(new URL('../plugins/terrain-design.twplugin.json',import.meta.url)));
 const extension=await import('data:text/javascript;base64,'+Buffer.from(pkg.source).toString('base64'));
 const tools=new Map();
 extension.activate({registerTool:(def,fn)=>tools.set(def.name,args=>fn(args,{root})),registerImporter(){}});
 const call=(name,args)=>tools.get(name)(args);
 const {design_id}=call('create_terrain_design',{name:'两处河滩',width:16,depth:16,seed:123});
 const fill=(revision,args)=>call('fill_terrain_selection',{design_id,expected_revision:revision,...args});
 assert.equal(fill(1,{layer:'water',value:73,filter:{bounds:[2,2,5,5]}}).changed_columns,16);
 assert.equal(fill(2,{layer:'water',value:73,filter:{bounds:[9,2,12,5]}}).changed_columns,16);
 const repaint={layer:'material',value:'gravel',start:[3,3],match_start:'material',
  filter:{water:'wet',materials:['grass_block'],min_y:68,max_y:68,max_slope:3}};
 const dry=fill(3,{...repaint,dry_run:true});
 assert.equal(dry.revision,3);assert.equal(dry.matched_columns,16);
 assert.deepEqual(dry.changed_bounds,[2,2,5,5]);
 const read=()=>call('read_terrain_design',{design_id,samples:[[3,3],[10,3],[7,3]]});
 assert.deepEqual(read().samples.map(sample=>sample.material),['grass_block','grass_block','grass_block']);
 assert.equal(fill(3,repaint).revision,4);
 assert.deepEqual(read().samples.map(sample=>sample.material),['gravel','grass_block','grass_block']);
 assert.throws(()=>fill(3,repaint),/已变更/);
 assert.equal(fill(4,{layer:'level',value:81,filter:{bounds:[14,14,14,14]}}).changed_columns,1);
 const height=call('export_terrain_heightmap',{design_id,revision:5,bounds:[12,12,15,15],min_y:0,max_y:255});
 assert.deepEqual([height.width,height.height,height.bit_depth,height.clipped_columns],[4,4,16,0]);
 assert.deepEqual(height.origin,[12,12]);
 const restored=call('create_terrain_design',{name:'高度图往返',width:4,depth:4,heightmap_path:height.path,min_y:height.min_y,max_y:height.max_y});
 const roundTrip=call('read_terrain_design',{design_id:restored.design_id,samples:[[2,2],[0,0]]});
 assert.deepEqual(roundTrip.samples.map(sample=>sample.position[1]),[81,68]);
 const restore=call('restore_terrain_revision',{design_id,expected_revision:5,restore_revision:3});
 assert.equal(restore.revision,6);assert.equal(restore.restored_from_revision,3);
 assert.deepEqual(read().samples.map(sample=>sample.material),['grass_block','grass_block','grass_block']);
 const versions=call('list_terrain_revisions',{design_id,limit:2});
 assert.deepEqual(versions.revisions.map(item=>item.revision),[6,5]);
 assert.equal(versions.next_before_revision,5);
 const older=call('list_terrain_revisions',{design_id,before_revision:5,limit:2});
 assert.deepEqual(older.revisions.map(item=>item.revision),[4,3]);
 assert.throws(()=>call('restore_terrain_revision',{design_id,expected_revision:5,restore_revision:3}),/已变更/);
});
