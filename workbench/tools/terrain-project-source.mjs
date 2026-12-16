import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {loadCanvas} from './terrain-canvas.mjs';
import {terrainChunk} from './terrain-world-export.mjs';
import {terrainChunkWindow,terrainSpans} from './terrain-generator.mjs';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const readJSON=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const validRevision=value=>Number.isSafeInteger(value)&&value>=1;
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
let cached;

export function terrainProjectSource(root,link){
 if(!uuid.test(link.design_id??'')||!uuid.test(link.world_uuid??''))throw Error('地形工程关联无效');
 const directory=path.join(root,'authoring','terrain-designs',link.design_id);
 const {revision}=readJSON(path.join(directory,'current.json'));
 if(!validRevision(revision))throw Error('地形工程修订号无效');
 const record=readTerrainRevision(directory,link.design_id,revision);
 return {directory,dimension:'minecraft:overworld',world_uuid:link.world_uuid,world:record.name,
  terrain:{design_id:link.design_id,revision,origin:record.origin,width:record.options.width,depth:record.options.depth,
   digest:hash([link.world_uuid,record])}};
}

function readTerrainRevision(directory,id,revision){
 const record=readJSON(path.join(directory,revision+'.json'));
 const {width,depth}=record.options??{};
 if(record.design_id!==id||record.revision!==revision||!record.canvas||
    !Array.isArray(record.origin)||record.origin.length!==2||
    ![width,depth].every(n=>Number.isSafeInteger(n)&&n>=1&&n<=4096)||width*depth>4194304||
    !record.origin.every((n,i)=>Number.isSafeInteger(n)&&n>=-30000000&&n+[width,depth][i]-1<=30000000))
  throw Error('地形工程的画布修订无效');
 return record;
}

export function terrainProjectIndex(source){
 const {terrain}=source,[x,z]=terrain.origin,endX=x+terrain.width-1,endZ=z+terrain.depth-1;
 const chunks=[],byRegion=new Map();
 for(let cz=Math.floor(z/16);cz<=Math.floor(endZ/16);cz++)for(let cx=Math.floor(x/16);cx<=Math.floor(endX/16);cx++){
  chunks.push([cx,cz]);
  const rx=Math.floor(cx/32),rz=Math.floor(cz/32),key=rx+','+rz;
  if(!byRegion.has(key))byRegion.set(key,{x:rx,z:rz,chunks:0});
  byRegion.get(key).chunks++;
 }
 return {...source,chunks,regions:[...byRegion.values()],chunk_count:chunks.length,region_count:byRegion.size,
  bounds:[x,z,endX,endZ],minecraft:'1.20.1',min_y:-64,max_y:319,data_version:3465,version_source:'terrain_design',
  revision:terrain.digest,environment_revision:terrain.digest,day_time:6000,moon_phase:0,source:'project_terrain_surface',
  limits:'Terrain design coverage. Ungenerated chunks remain unknown.'};
}

function activeTerrain(source,cx,cz){
 const {terrain,directory}=source,key=directory+'\0'+terrain.digest;
 const [ox,oz]=terrain.origin;
 if(cx*16+15<ox||cz*16+15<oz||cx*16>=ox+terrain.width||cz*16>=oz+terrain.depth)return null;
 if(cached?.key!==key){
  const record=readTerrainRevision(directory,terrain.design_id,terrain.revision);
  if(hash([source.world_uuid,record])!==terrain.digest)throw Error('地形工程修订内容已变化，请刷新工程');
  cached={key,field:loadCanvas(path.join(directory,'tiles'),record),chunks:new Map(),surfaces:new Map()};
 }
 return cached;
}

function cachedChunk(cache,cx,cz,limit,compute){
 const position=cx+','+cz;
 if(cache.has(position))return cache.get(position);
 const result=compute();
 cache.set(position,result);
 if(cache.size>limit)cache.delete(cache.keys().next().value);
 return result;
}

export function readTerrainProjectChunk(cx,cz,source){
 const active=activeTerrain(source,cx,cz);
 if(!active)return null;
 return cachedChunk(active.chunks,cx,cz,64,()=>terrainChunk(cx,cz,active.field,source.terrain.origin));
}

const emptyColumn={y:null,state:'minecraft:air',empty:true};
export function readTerrainProjectSurface(cx,cz,source){
 const active=activeTerrain(source,cx,cz);
 if(!active)return null;
 return cachedChunk(active.surfaces,cx,cz,64,()=>{
  const {field}=active,window=terrainChunkWindow(field,cx,cz,source.terrain.origin);
  const columns=Array.from({length:256},()=>[]),tops=Array(256).fill(emptyColumn);
  for(const {x,z,minY,maxY,state} of terrainSpans(field,window)){
   const i=(z&15)*16+(x&15);
   columns[i].push({minY,maxY,state});
   if(tops[i].y===null||maxY>=tops[i].y)tops[i]={y:maxY,state};
  }
  return {surface:(x,z)=>tops[z*16+x],block:(x,y,z)=>{
   const cells=columns[z*16+x];
   for(let i=cells.length-1;i>=0;i--){
    const {minY,maxY,state}=cells[i];
    if(y>=minY&&y<=maxY)return state;
   }
   return emptyColumn.state;
  }};
 });
}
