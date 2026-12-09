import {legacyAnvilDataVersion} from '../minecraft-version.js';
import legacy from './schematic-legacy-blocks.mjs';

const nibble=(bytes,index)=>((bytes[index>>1]>>(index%2*4))&15);
const paletteEntries=new Map();

export function legacyStateForPreview(id,data){
 let state=legacy[id+':'+data]??legacy[id+':0']??`legacy:unmapped_${id}[data=${data}]`;
 if(state==='minecraft:grass_path')state='minecraft:dirt_path';
 state=state.replace(/^minecraft:(sign|wall_sign)\[/,'minecraft:oak_$1[');
 if(/_stairs\[/.test(state))state=state.replace(/shape=[a-z_]+/,'shape=straight');
 if(/^minecraft:(?:mossy_)?cobblestone_wall\[/.test(state))state=state.replace(/=false/g,'=none').replace('up=none','up=true');
 const cauldron=/^minecraft:cauldron\[level=([0-3])\]$/.exec(state);
 if(cauldron)state=cauldron[1]==='0'?'minecraft:cauldron':`minecraft:water_cauldron[level=${cauldron[1]}]`;
 return state;
}

function paletteEntry(id,data){
 const key=id*16+data;
 if(!paletteEntries.has(key)){
  const state=legacyStateForPreview(id,data);
  const [Name,properties]=state.split('[');
  const Properties=properties&&Object.fromEntries(properties.slice(0,-1).split(',').map(p=>p.split('=')));
  paletteEntries.set(key,Properties?{Name,Properties}:{Name});
 }
 return paletteEntries.get(key);
}

function normalizeSection({Y,Blocks,Data,Add,BlockLight,SkyLight}){
 if(!Number.isInteger(Y)||Y<0||Y>15||!Buffer.isBuffer(Blocks)||Blocks.length!==4096||
  !Buffer.isBuffer(Data)||Data.length!==2048||Add!==undefined&&(!Buffer.isBuffer(Add)||Add.length!==2048))
  throw Error('1.12.2 区块包含无效的方块段');
 const palette=[],ids=new Map(),values=new Uint16Array(4096);
 for(let i=0;i<values.length;i++){
  const id=Blocks[i]+(Add?nibble(Add,i)*256:0),data=nibble(Data,i),key=id*16+data;
  if(!ids.has(key)){
   ids.set(key,palette.length);
   palette.push(paletteEntry(id,data));
  }
  values[i]=ids.get(key);
 }
 const block_states={palette};
 if(palette.length>1){
  const bits=Math.max(4,Math.ceil(Math.log2(palette.length))),per=Math.floor(64/bits),shift=BigInt(bits);
  block_states.data=[];
  for(let i=0;i<values.length;i+=per){
   let word=0n;
   for(let j=Math.min(per,values.length-i)-1;j>=0;j--)word=(word<<shift)|BigInt(values[i+j]);
   block_states.data.push(word);
  }
 }
 return {Y,block_states,BlockLight,SkyLight};
}

export function normalizeLegacyAnvil(chunk){
 if(chunk.DataVersion!==legacyAnvilDataVersion)return chunk;
 const level=chunk.Level;
 if(!Array.isArray(level?.Sections)||level.TerrainPopulated===0)return chunk;
 const sections=level.Sections.map(normalizeSection);
 if(new Set(sections.map(section=>section.Y)).size!==sections.length)throw Error('1.12.2 区块包含重复的方块段');
 return {DataVersion:chunk.DataVersion,Status:'full',sections,block_entities:level.TileEntities??[],
  xPos:level.xPos,zPos:level.zPos};
}
