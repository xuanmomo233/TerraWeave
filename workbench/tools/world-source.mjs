import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {PROJECT,ROOT} from './workspace-paths.mjs';
import {readVoidWorld} from './void-world.mjs';
import {readLevelNbt} from './nbt.mjs';
import {terrainProjectSource} from './terrain-project-source.mjs';

const localId=directory=>'local-'+createHash('sha256').update(directory.replaceAll('\\','/').toLowerCase()).digest('hex').slice(0,32);
const localUuid=/^local-[a-f0-9]{32}$/;
export const overworld='minecraft:overworld';
export const dimensions=Object.freeze({
 [overworld]:{folder:'overworld',legacy:'',paperSuffix:'',min_y:-64,max_y:319},
 'minecraft:the_nether':{folder:'the_nether',legacy:'DIM-1',paperSuffix:'_nether',min_y:0,max_y:255},
 'minecraft:the_end':{folder:'the_end',legacy:'DIM1',paperSuffix:'_the_end',min_y:0,max_y:255}
});
export const regionFilePattern=/^r\.-?\d+\.-?\d+\.mca$/;
const formatUuid=bytes=>bytes.toString('hex').match(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/).slice(1).join('-');
function paperUuid(directory,regionDirectory,allowLegacy){
 const metadata=path.join(path.dirname(regionDirectory),'data','paper','metadata.dat');
 if(fs.existsSync(metadata)){
  const parts=readLevelNbt(metadata)?.data?.uuid;
  if(!Array.isArray(parts)||parts.length!==4||parts.some(value=>!Number.isInteger(value)||value< -0x80000000||value>0x7fffffff))
   throw Error('Paper 维度 metadata.dat 的 UUID 无法读取');
  const bytes=Buffer.alloc(16);
  parts.forEach((value,index)=>bytes.writeInt32BE(value,index*4));
  return formatUuid(bytes);
 }
 if(!allowLegacy)return;
 const uid=path.join(directory,'uid.dat');
 if(!fs.existsSync(uid))return;
 const bytes=fs.readFileSync(uid);
 if(bytes.length!==16)throw Error('存档 uid.dat 无效');
 return formatUuid(bytes);
}
function linkFile(root){return path.join(root,'world-source.json');}
function readLink(root){
 const settings=linkFile(root);
 return fs.existsSync(settings)?JSON.parse(fs.readFileSync(settings,'utf8')):null;
}
const isDirectory=file=>fs.statSync(file,{throwIfNoEntry:false})?.isDirectory();
const levelAt=directory=>{
 const file=path.join(directory,'level.dat');
 return fs.statSync(file,{throwIfNoEntry:false})?.isFile()?file:undefined;
};
const hasRegions=directory=>fs.readdirSync(directory,{withFileTypes:true}).some(item=>item.isFile()&&regionFilePattern.test(item.name));
const levelHash=source=>source.level_file?createHash('sha256').update(fs.readFileSync(source.level_file)).digest('hex'):undefined;
function nestedDimension(directory,dimension){
 const {folder,legacy}=dimensions[dimension];
 const candidates=[path.join(directory,'dimensions','minecraft',folder,'region'),path.join(directory,legacy,'region')];
 if(dimension===overworld&&['DIM-1','DIM1','the_nether','the_end'].includes(path.basename(directory)))candidates.pop();
 return candidates.find(isDirectory);
}
export function overworldRegionDirectory(directory){
 return nestedDimension(directory,overworld)??(isDirectory(directory)&&hasRegions(directory)?directory:null);
}
function directLayout(directory){
 const leaf=path.basename(directory)==='region'?path.dirname(directory):directory,name=path.basename(leaf);
 const modern=path.basename(path.dirname(leaf))==='minecraft'&&path.basename(path.dirname(path.dirname(leaf)))==='dimensions';
 const hint=Object.keys(dimensions).find(key=>{
  const {folder,legacy}=dimensions[key];
  return name===(modern?folder:legacy);
 });
 const metadata=modern?path.dirname(path.dirname(path.dirname(leaf))):hint?path.dirname(leaf):leaf;
 return {hint,metadata};
}
export function identifyWorld(directory,root=ROOT,requested){
 if(requested!==undefined&&!Object.hasOwn(dimensions,requested))throw Error('请选择主世界、下界或末地');
 const absolute=fs.realpathSync(path.resolve(root,directory));
 if(!isDirectory(absolute))throw Error('请选择存档或 .mca 区块目录');
 const {hint,metadata}=directLayout(absolute);
 let level_file=levelAt(absolute),storage=absolute,dimension=requested,region_directory;
 if(hint){
  const region=path.basename(absolute)==='region'?absolute:path.join(absolute,'region');
  if(isDirectory(region)&&(!requested||requested===hint)){
   dimension=hint;region_directory=region;storage=metadata;level_file??=levelAt(metadata);
  }
 }
 if(!region_directory){
  const keys=requested?[requested]:Object.keys(dimensions);
  for(const key of keys){
   let candidate=nestedDimension(absolute,key);
   let candidateStorage=absolute;
   const suffix=dimensions[key].paperSuffix;
   if(!candidate&&suffix&&level_file&&nestedDimension(absolute,overworld)){
    const sibling=absolute+suffix;
    candidate=nestedDimension(sibling,key);
    if(candidate)candidateStorage=sibling;
   }
   if(!candidate)continue;
   region_directory=candidate;dimension=key;storage=candidateStorage;level_file=levelAt(storage)??level_file;
   break;
  }
 }
 if(!region_directory&&hasRegions(absolute)){
  region_directory=absolute;dimension=requested??hint??overworld;
  storage=metadata;level_file??=levelAt(metadata);
 }
 if(!region_directory&&!level_file&&requested&&isDirectory(path.join(absolute,'region'))&&hasRegions(path.join(absolute,'region'))){
  region_directory=path.join(absolute,'region');dimension=requested;
 }
 if(!region_directory)throw Error('找不到所选维度的 .mca 区块目录');
 const voidWorld=dimension===overworld?readVoidWorld(storage):null;
 const standalone=dimension===overworld||!nestedDimension(storage,overworld);
 const idPath=dimension===overworld&&level_file?storage:region_directory+'#'+dimension;
 const uuid=level_file&&paperUuid(storage,region_directory,standalone)||localId(idPath);
 return {directory:absolute,region_directory,level_file,dimension,world_uuid:uuid,world:voidWorld?.name??path.basename(level_file?path.dirname(level_file):absolute),
  ...(voidWorld?{void_world:voidWorld}:{})};
}
export function worldSource(root=ROOT,override=root===ROOT?process.env.TERRAWEAVE_WORLD:undefined){
 let directory,dimension;
 try{
  const link=readLink(root);
  if(link?.type==='terrain_design')return terrainProjectSource(root,link);
  directory=link?.directory;
  dimension=link?.dimension;
  if(!directory&&override)directory=path.resolve(PROJECT,override);
  if(!directory)return null;
  const source=identifyWorld(directory,root,dimension);
  if(link?.paper_world_uuid&&source.world_uuid!==link.paper_world_uuid)throw Error('存档的 Paper 世界 UUID 已变化');
  if(localUuid.test(link?.world_uuid)){
   if(!localUuid.test(source.world_uuid))source.paper_world_uuid=source.world_uuid;
   source.world_uuid=link.world_uuid;
  }
  return source;
 }catch(error){
  return {directory:typeof directory==='string'?path.resolve(root,directory):undefined,dimension,error:error.message};
 }
}
export function saveWorldSource(directory,expectedUuid,root=ROOT,dimension){
 if(typeof directory!=='string'||!directory.trim())throw Error('请填写存档目录');
 const source=identifyWorld(directory.trim(),root,dimension);
 const current=worldSource(root);
 const linked=current?.directory===source.directory&&current.dimension===source.dimension&&!current.error?current:source;
 if(expectedUuid&&linked.world_uuid!==expectedUuid)throw Error('此工程已有另一个世界的规划或草稿，请为该存档打开独立工程目录');
 return writeLink(root,linked);
}
function writeLink(root,source){
 fs.mkdirSync(root,{recursive:true});
 const settings=linkFile(root);
 const backup=settings+'.previous';
 if(fs.existsSync(settings))fs.copyFileSync(settings,backup);
 const pending=settings+'.pending-'+randomUUID();
 fs.writeFileSync(pending,JSON.stringify({directory:path.relative(root,source.directory),world_uuid:source.world_uuid,paper_world_uuid:source.paper_world_uuid,
  dimension:source.dimension,level_sha256:levelHash(source)}),{flag:'wx'});
 fs.renameSync(pending,settings);
 return source;
}

export function worldLinkForBackup(expectedUuid,root=ROOT){
 const current=worldSource(root);
 if(!current?.directory)return null;
 if(current.terrain)return {type:'terrain_design',design_id:current.terrain.design_id,world_uuid:current.world_uuid};
 if(!current.error)return {directory:current.directory,world_uuid:current.world_uuid,paper_world_uuid:current.paper_world_uuid,dimension:current.dimension,level_sha256:levelHash(current)};
 const link=readLink(root);
 const id=expectedUuid??link?.world_uuid??localId(current.directory);
 return {directory:current.directory,world_uuid:id,paper_world_uuid:link?.paper_world_uuid,dimension:link?.dimension,level_sha256:link?.level_sha256};
}

export function relocateWorldSource(directory,expectedUuid,confirmLegacy,root=ROOT,dimension){
 if(typeof directory!=='string'||!directory.trim())throw Error('请填写迁移后的存档目录');
 const old=worldLinkForBackup(expectedUuid,root);
 if(!old)throw Error('当前工程没有已关联的存档，请使用正常的读取入口');
 if(old.type==='terrain_design')throw Error('工程地形的来源是本工程内的地形方案');
 const source=identifyWorld(directory.trim(),root,dimension??old.dimension);
 if(old.dimension&&source.dimension!==old.dimension)throw Error('迁移关联时必须保持原维度，请在独立工程打开其他维度');
 const established=expectedUuid??old.world_uuid;
 if(source.world_uuid===established)return writeLink(root,source);
 if(localUuid.test(established)&&source.world_uuid===old.paper_world_uuid)
  return writeLink(root,{...source,world_uuid:established,paper_world_uuid:old.paper_world_uuid});
 if(!localUuid.test(established)||!localUuid.test(source.world_uuid))throw Error('目标存档的世界标识不同，请在新工程打开');
 const matches=old.level_sha256&&old.level_sha256===levelHash(source);
 if(!matches){
  if(old.level_sha256)throw Error('目标存档的 level.dat 与原存档指纹不同，请检查迁移路径或在新工程打开');
  if(confirmLegacy!==true)throw Error('旧工程缺少存档指纹，请核对路径后确认这是同一个存档');
 }
 return writeLink(root,{...source,world_uuid:established});
}
