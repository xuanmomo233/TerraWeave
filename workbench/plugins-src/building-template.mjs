import fs from 'node:fs';
import path from 'node:path';
import {gunzipSync} from 'node:zlib';
import {parseNbt} from '../tools/nbt.mjs';
import legacy from '../tools/schematic-legacy-blocks.mjs';
import {air} from '../tools/design-core.mjs';
import {baselineMinecraft,javaReleases} from '../minecraft-version.js';
import {templateDetails} from '../tools/template-details.mjs';

const maxBytes=64*1024*1024, maxVolume=8*1024*1024;
const axes=['x','y','z'];

// All editable target worlds use the post-1.17 cauldron and path block IDs.
export function templateStateForTarget(state,version=baselineMinecraft){
 const cauldron=/^minecraft:cauldron\[level=([0-3])\]$/.exec(state);
 if(cauldron)return cauldron[1]==='0'?'minecraft:cauldron':'minecraft:water_cauldron[level='+cauldron[1]+']';
 if(state==='minecraft:grass_path')return 'minecraft:dirt_path';
 if(state==='minecraft:grass'&&javaReleases[version]>=javaReleases['1.20.3'])return 'minecraft:short_grass';
 if(state==='minecraft:short_grass'&&javaReleases[version]<javaReleases['1.20.3'])return 'minecraft:grass';
 return state;
}

function vector(values){
 if(!Array.isArray(values)||values.length!==3||!values.every(Number.isSafeInteger))throw Error('模板坐标或尺寸无效');
 return values;
}
function varints(bytes){
 if(!Buffer.isBuffer(bytes))throw Error('缺少 WorldEdit 方块数据');
 let pos=0;
 return {
  next(){
   let value=0;
   for(let shift=0;shift<=28;shift+=7){
    if(pos===bytes.length)throw Error('方块索引数据被截断');
    const byte=bytes[pos++];
    value+=(byte&127)*2**shift;
    if(byte<128)return value;
   }
   throw Error('无效的方块索引');
  },
  finish(){if(pos!==bytes.length)throw Error('方块索引数量与尺寸不符');}
 };
}
function packedStates(words,count,paletteSize){
 const bits=Math.max(2,Math.ceil(Math.log2(paletteSize)));
 if(!Array.isArray(words)||words.length!==Math.ceil(count*bits/64)||words.some(w=>typeof w!=='bigint'))throw Error('Litematica 方块数组长度与区域尺寸不符');
 const mask=(1n<<BigInt(bits))-1n;
 return index=>{
  const start=index*bits, word=Math.floor(start/64), shift=start%64;
  let value=words[word]>>BigInt(shift);
  if(shift+bits>64)value|=words[word+1]<<BigInt(64-shift);
  return Number(value&mask);
 };
}
function stateName(entry){
 if(typeof entry?.Name!=='string')throw Error('Litematica 调色板缺少方块名称');
 const fields=Object.entries(entry.Properties??{}).map(([k,v])=>k+'='+v);
 return entry.Name+(fields.length?'['+fields.join(',')+']':'');
}

export function readBuildingTemplate(file,origin,includeAir=false){
 vector(origin);
 if(typeof includeAir!=='boolean')throw Error('include_air 必须是布尔值');
 const ext=path.extname(file).toLowerCase();
 if(!['.schem','.schematic','.litematic'].includes(ext))throw Error('请选择 .schem、.schematic 或 .litematic 文件');
 const stat=fs.statSync(file);
 if(!stat.isFile()||stat.size>maxBytes)throw Error('模板文件超过 64 MiB 或路径无效');
 const bytes=fs.readFileSync(file);
 const compounds=new WeakMap();
 const root=parseNbt(bytes[0]===31&&bytes[1]===139?gunzipSync(bytes,{maxOutputLength:maxBytes}):bytes,compounds);
 const schematic=root.Schematic??root;
 const details=templateDetails(compounds,root.MinecraftDataVersion??schematic.DataVersion);
 const cells=new Map(),blockDetails=new Map(),stands=[];
 let volume=0,regions=0,entities=0,blockEntities=0;
 function region(size,offset,makeReader,tiles=[],mobs=[],entityOffset=offset){
  vector(size);vector(offset);
  const count=size.reduce((a,b)=>a*b,1);
  if(size.some(n=>n<=0)||count>maxVolume-volume)throw Error('模板尺寸无效或总体积超过 8388608 格');
  volume+=count;regions++;
  const coordinate=(p,translation)=>origin.map((n,i)=>n+translation[i]+p[i]);
  const tileMap=new Map(tiles.map(record=>[vector(record.Pos??axes.map(axis=>record[axis])).join(','),record]));
  const stateAt=makeReader(count);
  let i=0;
  for(let y=0;y<size[1];y++)for(let z=0;z<size[2];z++)for(let x=0;x<size[0];x++){
   const state=stateAt(i++);
   if(typeof state!=='string'||!state)throw Error('方块索引在调色板中不存在');
   if(!includeAir&&air(state))continue;
   const bx=origin[0]+offset[0]+x,by=origin[1]+offset[1]+y,bz=origin[2]+offset[2]+z;
   const key=[bx,by,bz].join(',');
   cells.set(key,{x:bx,y:by,z:bz,state});
   blockDetails.delete(key);
   const tile=tileMap.get([x,y,z].join(','));
   if(tile){
    const result=details.block(tile,state);
    if(result)blockDetails.set(key,result);
    else blockEntities++;
   }
   if(cells.size>147456)throw Error('单次草稿导入最多 147456 个方块，请拆分模板');
  }
  for(const record of mobs){
   const local=record.Pos??record.Data?.Pos;
   const stand=details.stand(record,Array.isArray(local)&&coordinate(local,entityOffset));
   if(stand)stands.push(stand);else entities++;
   if(stands.length>2048)throw Error('单次导入最多 2048 个盔甲架');
  }
 }
 if(ext==='.litematic'){
  if(![4,5,6,7].includes(root.Version)||!root.Regions||!Object.keys(root.Regions).length)throw Error('无法识别 Litematica 版本或区域');
  for(const part of Object.values(root.Regions)){
   const signed=vector(axes.map(k=>part.Size?.[k])),pos=vector(axes.map(k=>part.Position?.[k]));
   if(!Array.isArray(part.BlockStatePalette)||!part.BlockStatePalette.length)throw Error('Litematica 区域缺少调色板');
   const palette=part.BlockStatePalette.map(stateName);
   region(signed.map(Math.abs),pos.map((n,i)=>n+Math.min(0,signed[i]+1)),count=>{
    const index=packedStates(part.BlockStates,count,palette.length);
    return i=>palette[index(i)];
   },part.TileEntities,part.Entities,pos);
  }
 }else{
  const s=schematic;
  const size=[s.Width,s.Height,s.Length];
  if(ext==='.schem'){
   if(![1,2,3].includes(s.Version))throw Error('不支持的 Sponge 原理图版本');
   const data=s.Version===3?s.Blocks:s;
   const palette=new Map();
   for(const [state,id] of Object.entries(data?.Palette??{})){
    if(!Number.isSafeInteger(id)||id<0||palette.has(id))throw Error('WorldEdit 调色板索引无效');
    palette.set(id,state);
   }
   const indices=varints(s.Version===3?data?.Data:s.BlockData);
   // WorldEdit v1/v2 saved absolute minimum in Offset and clipboard offset in Metadata.
   const offset=s.Version===3?s.Offset??[0,0,0]:['WEOffsetX','WEOffsetY','WEOffsetZ'].map(k=>s.Metadata?.[k]??0);
   const entityOffset=s.Version===3?offset:offset.map((n,i)=>n-(s.Offset?.[i]??0));
   region(size.map(n=>Number.isInteger(n)?n&65535:n),offset,()=>()=>palette.get(indices.next()),
    data.BlockEntities??data.TileEntities,s.Entities,entityOffset);
   indices.finish();
  }else{
   if(s.Materials!=='Alpha')throw Error('仅支持 Alpha 数字 ID 格式的旧版原理图');
   region(size,[s.WEOffsetX??0,s.WEOffsetY??0,s.WEOffsetZ??0],count=>{
    if(!Buffer.isBuffer(s.Blocks)||!Buffer.isBuffer(s.Data)||s.Blocks.length!==count||s.Data.length!==count||
     (s.AddBlocks!==undefined&&(!Buffer.isBuffer(s.AddBlocks)||s.AddBlocks.length!==Math.ceil(count/2))))throw Error('旧版原理图数组长度不符');
    return i=>{
     const high=(s.AddBlocks?.[i>>1]??0)>>((i%2)*4)&15;
     const key=(s.Blocks[i]+high*256)+':'+s.Data[i];
     if(!Object.hasOwn(legacy,key))throw Error('无法转换旧版方块 ID '+key);
     return legacy[key];
    };
   },s.TileEntities,s.Entities);
  }
 }
 return {blocks:[...cells.values()],blockDetails:Object.fromEntries(blockDetails),stands,
  summary:{format:ext.slice(1),regions,volume,placed_cells:cells.size,armor_stands:stands.length,block_entities:blockDetails.size,
   skipped_entities:entities,skipped_block_entities:blockEntities}};
}
