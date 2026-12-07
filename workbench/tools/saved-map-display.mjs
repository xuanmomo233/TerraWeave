import fs from 'node:fs';
import path from 'node:path';
import {readLevelNbt} from './nbt.mjs';

function mapFile(index,id){
 if(!Number.isInteger(id)||id<0||id>2147483647)return undefined;
 const directory=index.level_file?path.dirname(index.level_file):
  index.region_directory&&path.basename(index.region_directory)==='region'?path.dirname(index.region_directory):index.directory;
 return directory?path.join(directory,'data','map_'+id+'.dat'):undefined;
}

function mapStat(file){
 try{return file&&fs.statSync(file,{throwIfNoEntry:false});}
 catch{return undefined;}
}

function stamp(stat){return stat?.isFile()?[stat.size,stat.mtimeMs]:null;}

export function savedMapDependenciesCurrent(index,stamps){
 return Object.entries(stamps??{}).every(([id,previous])=>
  JSON.stringify(stamp(mapStat(mapFile(index,Number(id)))))===JSON.stringify(previous));
}

export function savedMapDisplays(index){
 const maps=new Map(),stamps={};
 return {stamps,attach(appearance){
  if(appearance?.kind!=='supplementaries_notice_board'||appearance.map_id===undefined)return appearance;
  const id=appearance.map_id;
  if(!maps.has(id)){
   const file=mapFile(index,id),stat=mapStat(file);
   const info=stamp(stat);
   stamps[id]=info;
   const colors=info&&stat.size<=1_000_000?readLevelNbt(file)?.data?.colors:null;
   maps.set(id,Buffer.isBuffer(colors)&&colors.length===128*128?colors.toString('base64'):undefined);
  }
  return {...appearance,map_colors:maps.get(id)};
 }};
}
