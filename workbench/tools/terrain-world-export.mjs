import fs from 'node:fs';
import path from 'node:path';
import {deflateSync} from 'node:zlib';
import {terrainChunkWindow,terrainSpans} from './terrain-generator.mjs';
import {writeVoidWorld} from './void-world.mjs';
import {biomeAt} from './terrain-canvas.mjs';

const int=value=>{const b=Buffer.alloc(4);b.writeInt32BE(value);return b;};
const string=value=>{
 const bytes=Buffer.from(value),length=Buffer.alloc(2);
 length.writeUInt16BE(bytes.length);return Buffer.concat([length,bytes]);
};
const tag=(type,name,data)=>Buffer.concat([Buffer.from([type]),string(name),data]);
const compound=(...items)=>Buffer.concat([...items,Buffer.alloc(1)]);
const list=(type,name,items)=>tag(9,name,Buffer.concat([Buffer.from([type]),int(items.length),...items]));
function packedBytes(values,bits){
 const perWord=Math.floor(64/bits),words=Math.ceil(values.length/perWord);
 const bytes=Buffer.alloc(words*8);
 for(let i=0;i<values.length;i++){
  const index=Math.floor(i/perWord)*8,shift=i%perWord*bits,value=values[i];
  if(shift<32){
   bytes.writeUInt32BE((bytes.readUInt32BE(index+4)|(value<<shift))>>>0,index+4);
   if(shift+bits>32)bytes.writeUInt32BE(bytes.readUInt32BE(index)|(value>>>(32-shift)),index);
  }else bytes.writeUInt32BE((bytes.readUInt32BE(index)|(value<<(shift-32)))>>>0,index);
 }
 return bytes;
}
function longArray(name,bytes){
 return tag(12,name,Buffer.concat([int(bytes.length/8),bytes]));
}
function blockState(state){
 const [name,properties]=state.split('[');
 return properties?{Name:name,Properties:Object.fromEntries(properties.slice(0,-1).split(',').map(pair=>pair.split('=')))}:{Name:name};
}
function stateEntry({Name,Properties}){
 const entries=[tag(8,'Name',string(Name))];
 if(Properties)entries.push(tag(10,'Properties',compound(...Object.entries(Properties).map(([key,value])=>tag(8,key,string(value))))));
 return compound(...entries);
}
function paletteData(values,entry,minBits){
 const first=values[0];
 if(values.every(value=>value===first))return {palette:[entry(first)]};
 const palette=[],ids=new Map(),indices=new Uint8Array(values.length);
 for(let i=0;i<values.length;i++){
  const value=values[i];
  if(!ids.has(value)){ids.set(value,palette.length);palette.push(entry(value));}
  indices[i]=ids.get(value);
 }
 return {palette,data:packedBytes(indices,Math.max(minBits,Math.ceil(Math.log2(palette.length))))};
}
function paletted(name,{palette,data},entry,kind){
 const items=[list(kind,'palette',palette.map(entry))];
 if(data)items.push(longArray('data',data));
 return tag(10,name,compound(...items));
}
const airPalette={palette:[{Name:'minecraft:air'}]};
function terrainChunkData(cx,cz,field,origin){
 const window=terrainChunkWindow(field,cx,cz,origin);
 if(!window)return null;
 const {originX:ox,originZ:oz}=window;
 const sections=Array(24).fill(null),wholeColumns=Array(24).fill(null);
 const states=[airPalette.palette[0]],ids=new Map([['minecraft:air',0]]);
 const surface=new Uint16Array(256),noLeaves=new Uint16Array(256),floor=new Uint16Array(256);
 for(const {x,z,minY,maxY,state} of terrainSpans(field,window)){
  if(!ids.has(state)){ids.set(state,states.length);states.push(blockState(state));}
  const column=(z&15)*16+(x&15),h=maxY+65,id=ids.get(state);
  for(let y=minY;y<=maxY;){
   const section=(y+64)>>4;
   if((y&15)===0&&maxY-y>=15){
    const entire=wholeColumns[section]??=new Uint8Array(256);
    entire[column]=id;
    y+=16;
    continue;
   }
   const cells=sections[section]??=new Uint8Array(4096),end=Math.min(maxY,y+15-(y&15));
   for(;y<=end;y++)cells[(y&15)*256+column]=id;
  }
  surface[column]=Math.max(surface[column],h);
  if(!state.includes('_leaves['))noLeaves[column]=Math.max(noLeaves[column],h);
  if(!state.startsWith('minecraft:water['))floor[column]=Math.max(floor[column],h);
 }
 const biomes=[];
 for(let i=0;i<64;i++){
  const x=cx*16+(i%4)*4+2-ox,z=cz*16+((i>>2)%4)*4+2-oz;
  const p=z*field.width+x;
  const biome=x<0||x>=field.width||z<0||z>=field.depth?'the_void':biomeAt(field,p);
  biomes.push('minecraft:'+biome);
 }
 const biomeData=paletteData(biomes,value=>value,1);
 const records=sections.map((partial,section)=>{
  const entire=wholeColumns[section];
  if(!entire)return partial?paletteData(partial,id=>states[id],4):airPalette;
  if(!partial&&entire.every(id=>id===entire[0]))return {palette:[states[entire[0]]]};
  const cells=partial??new Uint8Array(4096);
  for(let column=0;column<256;column++){
   const id=entire[column];
   if(id)for(let y=0;y<16;y++)cells[y*256+column]=id;
  }
  return paletteData(cells,id=>states[id],4);
 });
 return {records,biomeData,heights:{WORLD_SURFACE:surface,MOTION_BLOCKING:surface,MOTION_BLOCKING_NO_LEAVES:noLeaves,OCEAN_FLOOR:floor}};
}

export function terrainChunkPayload(cx,cz,field,origin){
 const chunk=terrainChunkData(cx,cz,field,origin);
 if(!chunk)return null;
 const {records,biomeData,heights}=chunk;
 const biomeTag=paletted('biomes',biomeData,string,8);
 const sections=records.map((record,i)=>compound(tag(1,'Y',Buffer.from([i-4])),
  paletted('block_states',record,stateEntry,10),biomeTag));
 const data=compound(tag(3,'DataVersion',int(3465)),tag(3,'xPos',int(cx)),tag(3,'yPos',int(-4)),tag(3,'zPos',int(cz)),
  tag(8,'Status',string('minecraft:full')),tag(4,'LastUpdate',Buffer.alloc(8)),tag(4,'InhabitedTime',Buffer.alloc(8)),
  list(10,'sections',sections),list(10,'block_entities',[]),list(10,'block_ticks',[]),list(10,'fluid_ticks',[]),
  tag(10,'structures',compound(tag(10,'starts',compound()),tag(10,'References',compound()))),
  tag(10,'Heightmaps',compound(...Object.entries(heights).map(([name,height])=>longArray(name,packedBytes(height,9))))));
 return Buffer.concat([Buffer.from([10,0,0]),data]);
}

const words=bytes=>Array.from({length:bytes.length/8},(_,i)=>bytes.readBigUInt64BE(i*8));
const readPalette=({palette,data})=>data?{palette,data:words(data)}:{palette};
export function terrainChunk(cx,cz,field,origin){
 const chunk=terrainChunkData(cx,cz,field,origin);
 if(!chunk)return null;
 const biomes=readPalette(chunk.biomeData);
 return {xPos:cx,zPos:cz,yPos:-4,DataVersion:3465,Status:'minecraft:full',
  sections:chunk.records.map((record,index)=>({Y:index-4,block_states:readPalette(record),biomes})),
  Heightmaps:Object.fromEntries(Object.entries(chunk.heights).map(([name,height])=>[name,words(packedBytes(height,9))])),
  block_entities:[]};
}

function assembleRegion(file,positions,staging){
 const header=Buffer.alloc(8192),data=[header];
 let sector=2;
 for(const [cx,cz] of positions){
  const payload=fs.readFileSync(path.join(staging,cx+'_'+cz+'.z'));
  const count=Math.ceil((5+payload.length)/4096),bytes=Buffer.alloc(count*4096);
  const slot=((cz&31)*32+(cx&31))*4;
  header.writeUInt32BE(sector*256+count,slot);
  header.writeUInt32BE(Math.floor(Date.now()/1000),4096+slot);
  bytes.writeInt32BE(payload.length+1);bytes[4]=2;payload.copy(bytes,5);
  data.push(bytes);sector+=count;
 }
 fs.writeFileSync(file,Buffer.concat(data));
}

export function exportTerrainWorld(root,record,field){
 const key=record.design_id+'-r'+record.revision;
 const directory=path.join(root,'exports','terrain-worlds',key);
 const staging=path.join(root,'terrain-export-cache',key);
 const [ox,oz]=record.origin,x0=Math.floor(ox/16),z0=Math.floor(oz/16);
 const nx=Math.floor((ox+field.width-1)/16)-x0+1,nz=Math.floor((oz+field.depth-1)/16)-z0+1,total=nx*nz;
 const finished={complete:true,world_directory:directory,revision:record.revision,chunks:total,minecraft:'1.20.1'};
 if(fs.existsSync(directory)){
  const receipt=JSON.parse(fs.readFileSync(path.join(directory,'terrain-export.json'),'utf8'));
  if(receipt.design_id!==record.design_id||receipt.revision!==record.revision)throw Error('世界导出目标已被占用');
  return finished;
 }
 fs.mkdirSync(staging,{recursive:true});
 const checkpoint=path.join(staging,'cursor'),start=Date.now();
 let cursor=fs.existsSync(checkpoint)?Number(fs.readFileSync(checkpoint,'utf8')):0;
 if(!Number.isInteger(cursor)||cursor<0||cursor>total)throw Error('地形导出进度损坏');
 while(cursor<total){
  const cx=x0+cursor%nx,cz=z0+Math.floor(cursor/nx);
  fs.writeFileSync(path.join(staging,cx+'_'+cz+'.z'),deflateSync(terrainChunkPayload(cx,cz,field,record.origin)));
  cursor++;
  if(Date.now()-start>4500)break;
 }
 fs.writeFileSync(checkpoint+'.tmp',String(cursor));fs.renameSync(checkpoint+'.tmp',checkpoint);
 if(cursor<total)return {complete:false,revision:record.revision,completed_chunks:cursor,chunks:total};
 const x=field.width>>1,z=field.depth>>1,i=z*field.width+x;
 const spawn=[x+ox,Math.max(field.ground[i],field.wet[i]?(field.waterLevels?.[i]??field.waterY):-65)+1,z+oz];
 const output=writeVoidWorld(staging,record.name,spawn);
 const regions=new Map();
 for(let cz=z0;cz<z0+nz;cz++)for(let cx=x0;cx<x0+nx;cx++){
  const region='r.'+Math.floor(cx/32)+'.'+Math.floor(cz/32)+'.mca';
  if(!regions.has(region))regions.set(region,[]);
  regions.get(region).push([cx,cz]);
 }
 for(const [name,positions] of regions)assembleRegion(path.join(output,'region',name),positions,staging);
 fs.unlinkSync(path.join(output,'terraweave-void.json'));
 fs.writeFileSync(path.join(output,'terrain-export.json'),JSON.stringify({design_id:record.design_id,revision:record.revision}));
 fs.mkdirSync(path.dirname(directory),{recursive:true});
 fs.renameSync(output,directory);
 fs.rmSync(staging,{recursive:true,force:true});
 return finished;
}
