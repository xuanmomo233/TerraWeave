import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {inflateRawSync} from 'node:zlib';
import {isDeepStrictEqual} from 'node:util';
import {checkIrisSupport,nativeIrisSources} from './iris-runtime.mjs';

export const animationMetadata=/^assets\/[a-z0-9_.-]+\/textures\/[a-z0-9_./-]+\.png\.mcmeta$/;
const resource=/^assets\/[a-z0-9_.-]+\/(?:blockstates\/[a-z0-9_./-]+\.json|models\/[a-z0-9_./-]+\.json|(?:geo|animations)\/[a-z0-9_./-]+\.json|textures\/[a-z0-9_./-]+\.png(?:\.mcmeta)?)$/;
const softFluid=/^data\/([a-z0-9_.-]+)\/moonlight\/soft_fluids\/([a-z0-9_./-]+\.json)$/;
const read=(file,fallback)=>{
 try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch(e){if(e.code==='ENOENT')return fallback;throw e;}
};
const entries=dir=>fs.existsSync(dir)?fs.readdirSync(dir,{withFileTypes:true}):[];
const maxMods=128,maxPacks=20;
export const maxRenderSources=maxMods+maxPacks;
const configFile='render-settings.json';
const defaults={pack_order:['流云琼阁启动器材质包.zip'],shader:'off',roots:['liuyun-textures']};
const safeRoot=root=>typeof root==='string'&&(root==='liuyun-textures'||/^render-pack-cache\/[a-f0-9]{64}$/.test(root)||
 /^resourcepacks\/[^/\\:<>|?*\u0000-\u001f]+\/assets$/.test(root)&&!['.','..'].includes(root.split('/')[1]));
export function readRenderConfig(assets,project=assets){
 const local=read(path.join(project,configFile),null),config=local??read(path.join(assets,configFile),defaults)??defaults;
 return {pack_order:Array.isArray(config.pack_order)?config.pack_order:defaults.pack_order,
  shader:typeof config.shader==='string'?config.shader:'off',
  roots:Array.isArray(config.roots)?config.roots.filter(safeRoot):defaults.roots};
}
const compatibility=new Map();
function shaderEntry(assets,id,minecraft,project,roots){
 const file=path.join(assets,'shaderpacks',id),stamp=fs.statSync(file),options=fs.statSync(file+'.txt',{throwIfNoEntry:false});
 const key=JSON.stringify([minecraft,stamp.size,stamp.mtimeMs,options?.size,options?.mtimeMs,roots]);
 const previous=compatibility.get(file);
 if(previous?.key===key&&!fs.existsSync(file+'.inputs'))return previous.entry;
 let issues;
 try{issues=checkIrisSupport(nativeIrisSources(assets,id,minecraft,project));}catch(error){issues=[error.message];}
 const entry={id,name:id,format:'iris_zip',supported:issues.length===0,issues};
 compatibility.set(file,{key,entry});
 return entry;
}

export function readRenderSettings(assets,minecraft,project=assets,{includeShaders=true}={}){
 const config=readRenderConfig(assets,project);
 const mods=entries(path.join(assets,'mods')).filter(e=>e.isFile()&&/\.jar$/i.test(e.name)).map(e=>'mods/'+e.name);
 const packs=[...mods,...entries(path.join(assets,'resourcepacks')).filter(e=>e.isDirectory()||e.isFile()&&/\.zip$/i.test(e.name)).map(e=>e.name)];
 const shaders=includeShaders?entries(path.join(assets,'shaderpacks'))
  .filter(e=>e.isFile()&&e.name.toLowerCase().endsWith('.zip'))
  .map(e=>shaderEntry(assets,e.name,minecraft,project,config.roots)):[];
 const selected=shaders.find(entry=>entry.id===config.shader);
 const shader=selected?.supported?config.shader:'off';
 const shader_error=!includeShaders||!config.shader||config.shader==='off'||selected?.supported?undefined:
  selected?selected.issues.join(' · '):'找不到已选光影包：'+config.shader;
 const missing_packs=config.pack_order.filter(name=>!packs.includes(name));
 return {pack_order:config.pack_order,shader,configured_shader:config.shader??'off',packs,mods,missing_packs,mods_directory:path.join(assets,'mods'),shaders,shader_error};
}

// Index the ZIP central directory, then extract only the supported asset paths.
export function visitZipEntries(bytes,accept,visit){
 let end=-1;
 for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--){
  if(bytes.readUInt32LE(i)===0x06054b50&&i+22+bytes.readUInt16LE(i+20)===bytes.length){end=i;break;}
 }
 if(end<0||bytes.readUInt16LE(end+4)||bytes.readUInt16LE(end+6))throw Error('不支持此 ZIP 格式');
 const count=bytes.readUInt16LE(end+10);
 if(count===65535)throw Error('资源包 ZIP 过大');
 let offset=bytes.readUInt32LE(end+16),total=0,imported=0;
 for(let i=0;i<count;i++){
  if(offset+46>end||bytes.readUInt32LE(offset)!==0x02014b50)throw Error('资源包 ZIP 目录不完整');
  const flags=bytes.readUInt16LE(offset+8),method=bytes.readUInt16LE(offset+10);
  const size=bytes.readUInt32LE(offset+24),compressed=bytes.readUInt32LE(offset+20),at=bytes.readUInt32LE(offset+42);
  const nameLength=bytes.readUInt16LE(offset+28);
  const name=bytes.toString('utf8',offset+46,offset+46+nameLength);
  offset+=46+nameLength+bytes.readUInt16LE(offset+30)+bytes.readUInt16LE(offset+32);
  const maxEntryBytes=name.endsWith('.png')?16*1024*1024:2_000_000;
  if(!accept(name)||name.split('/').some(part=>part==='..'||part==='.')||size>maxEntryBytes)continue;
  if(flags&1||at+30>bytes.length||bytes.readUInt32LE(at)!==0x04034b50)throw Error('资源包 ZIP 条目无效');
  const start=at+30+bytes.readUInt16LE(at+26)+bytes.readUInt16LE(at+28);
  if(start+compressed>bytes.length||![0,8].includes(method))throw Error('资源包 ZIP 压缩方式不受支持');
  const data=method===8?inflateRawSync(bytes.subarray(start,start+compressed),{maxOutputLength:maxEntryBytes}):bytes.subarray(start,start+compressed);
  if(data.length!==size||(total+=data.length)>256_000_000)throw Error('资源包解压超出限制');
  visit(name,data);imported++;
 }
 return imported;
}

function extractPack(bytes,target,mod){
 const imported=visitZipEntries(bytes,name=>resource.test(name)||mod&&softFluid.test(name),(name,data)=>{
  const fluid=softFluid.exec(name);
  const to=path.join(target,fluid?fluid[1]+'/soft_fluids/'+fluid[2]:name.slice(7));
  fs.mkdirSync(path.dirname(to),{recursive:true});
  fs.writeFileSync(to,data,{flag:'wx'});
 });
 if(!imported)throw Error('未找到可导入的 Minecraft 方块资源');
 fs.writeFileSync(path.join(target,'.animation-metadata'),'1');
}

const packPath=(assets,name)=>path.join(assets,name.startsWith('mods/')?'mods':'resourcepacks',path.basename(name));

function archiveBytes(file){
 if(fs.statSync(file).size>256_000_000)throw Error('资源档案超过 256 MB');
 return fs.readFileSync(file);
}
function archiveRoot(assets,file,bytes=archiveBytes(file)){
 const mod=/\.jar$/i.test(file);
 const digest=createHash('sha256').update(bytes);
 if(mod)digest.update('terraweave-mod-assets-5');
 const root='render-pack-cache/'+digest.digest('hex');
 cachePack(bytes,path.join(assets,root),mod);
 return root;
}

const loaderDependencies=new Set(['minecraft','java','forge','neoforge','fabricloader']);
function readModArchive(bytes){
 const namespaces=new Set(),ids=new Set(),dependencies=new Set();
 visitZipEntries(bytes,name=>{
  if(resource.test(name))namespaces.add(name.split('/')[1]);
  return ['fabric.mod.json','META-INF/mods.toml','META-INF/neoforge.mods.toml'].includes(name);
 },(name,data)=>{
  if(name==='fabric.mod.json'){
   const manifest=JSON.parse(data.toString('utf8'));
   if(typeof manifest.id==='string')ids.add(manifest.id);
   for(const id of Object.keys(manifest.depends??{}))dependencies.add(id);
  }else{
   for(const section of data.toString('utf8').split(/^\s*\[\[/m).slice(1)){
    const id=/^\s*modId\s*=\s*["']([a-z0-9_.-]+)["']/m.exec(section)?.[1];
    if(!id)continue;
    if(section.startsWith('mods]]'))ids.add(id);
    else if(section.startsWith('dependencies.')&&/^\s*(?:mandatory\s*=\s*true|type\s*=\s*["']required["'])/m.test(section))dependencies.add(id);
   }
  }
 });
 return {ids:[...ids],namespaces:[...namespaces],dependencies:[...dependencies].filter(id=>!loaderDependencies.has(id))};
}

export function loadModAssets(assets,minecraft,project=assets,options){
 const catalog=readRenderSettings(assets,minecraft,project,{includeShaders:false});
 const active=new Set(catalog.pack_order),loaded=[],skipped=[],inventory=[],prepared=new Map();
 for(const mod of catalog.mods){
  try{
   const file=packPath(assets,mod),bytes=archiveBytes(file),metadata=readModArchive(bytes);
   inventory.push({name:mod,...metadata});
   if(active.has(mod)&&options?.scanOnly!==true){
    prepared.set(mod,archiveRoot(assets,file,bytes));
    loaded.push(mod);
   }
  }catch(error){skipped.push({name:path.basename(mod),reason:error.message});}
 }
 const available=new Set(inventory.flatMap(item=>[...item.ids,...item.namespaces]));
 const missing=catalog.missing_packs;
 const stale=catalog.pack_order.some(name=>name.startsWith('mods/')&&!prepared.has(name));
 // Keep the entire saved stack when an enabled file cannot be refreshed. New JARs
 // are listed after discovery and enter the stack only when the user enables them.
 const refresh=!missing.length&&!stale&&loaded.length>0;
 const config=refresh?
  saveRenderSettings(assets,{pack_order:catalog.pack_order},minecraft,project,prepared,options):
  readRenderSettings(assets,minecraft,project,options);
 return {...config,mod_inventory:inventory.map(item=>({...item,missing_dependencies:item.dependencies.filter(id=>!available.has(id))})),
  loaded_mods:refresh?loaded:[],skipped_mods:skipped};
}
function cachePack(bytes,destination,mod=false){
 if(fs.existsSync(destination))return;
 const stage=destination+'.pending-'+randomUUID();
 fs.mkdirSync(stage,{recursive:true});
 try{extractPack(bytes,stage,mod);fs.renameSync(stage,destination);}
 catch(error){
  fs.rmSync(stage,{recursive:true,force:true});
  if(!fs.statSync(path.join(destination,'.animation-metadata'),{throwIfNoEntry:false})?.isFile())throw error;
 }
}

// Backfill only derived files for previously imported ZIPs. Keep the selected stack and the source ZIP untouched.
export function ensurePackAnimationMetadata(assets,project=assets){
 const {roots,pack_order:order}=readRenderConfig(assets,project);
 for(const [i,relative] of roots.entries()){
  if(!/^render-pack-cache\/[a-f0-9]{64}$/.test(relative))continue;
  const destination=path.join(assets,relative),marker=path.join(destination,'.animation-metadata'),name=order[i];
  if(fs.existsSync(marker)||typeof name!=='string'||(!/^mods\/[^/\\]+\.jar$/i.test(name)&&path.basename(name)!==name))continue;
  const archive=packPath(assets,name),stat=fs.statSync(archive,{throwIfNoEntry:false});
  if(!stat?.isFile()||stat.size>256_000_000)continue;
  const bytes=fs.readFileSync(archive);
  if(createHash('sha256').update(bytes).digest('hex')!==path.basename(relative))continue;
  if(!fs.existsSync(destination)){cachePack(bytes,destination);continue;}
  visitZipEntries(bytes,entry=>animationMetadata.test(entry),(entry,data)=>{
   const target=path.join(destination,entry.slice(7));
   if(!fs.existsSync(target.slice(0,-7))||fs.existsSync(target))return;
   const pending=target+'.pending-'+randomUUID();
   fs.writeFileSync(pending,data,{flag:'wx'});
   try{fs.renameSync(pending,target);}
   catch(error){if(!fs.existsSync(target)||!fs.readFileSync(target).equals(data))throw error;}
   finally{if(fs.existsSync(pending))fs.unlinkSync(pending);}
  });
  fs.writeFileSync(marker,'1');
 }
}

export function saveRenderSettings(assets,args,minecraft,project=assets,prepared,options){
 const out=path.join(project,configFile),previous=readRenderConfig(assets,project),catalog=readRenderSettings(assets,minecraft,project,options);
 const keepPacks=args.pack_order===undefined;
 const order=keepPacks?previous.pack_order:args.pack_order;
 const shader=args.shader===undefined?catalog.configured_shader:args.shader;
 const oldRoots=new Map(previous.pack_order.map((name,i)=>[name,previous.roots[i]]));
 if(!keepPacks){
  if(!Array.isArray(order)||order.length>maxRenderSources||new Set(order).size!==order.length||order.some(n=>!catalog.packs.includes(n)&&!oldRoots.has(n)))throw Error('无效的材质包顺序');
  const count=order.filter(name=>name.startsWith('mods/')).length;
  if(count>maxMods||order.length-count>maxPacks)throw Error('可同时启用 '+maxMods+' 个模组资源和 '+maxPacks+' 个材质包');
 }
 if(args.shader!==undefined&&shader!=='off'&&!catalog.shaders.some(s=>s.id===shader&&s.supported))throw Error('请选择工作台支持的光影配置');
 const roots=keepPacks?previous.roots:order.map(name=>{
  if(prepared?.has(name))return prepared.get(name);
  if(!catalog.packs.includes(name)){
   const cached=oldRoots.get(name);
   if(!safeRoot(cached)||previous.roots.length!==previous.pack_order.length)throw Error('缺少资源 '+name+'，请恢复文件或移除已失效的记录');
   return cached;
  }
  const file=packPath(assets,name);
  if(fs.lstatSync(file).isDirectory())return 'resourcepacks/'+name+'/assets';
  return archiveRoot(assets,file);
 });
 if(fs.existsSync(out)&&previous.shader===shader&&isDeepStrictEqual(previous.pack_order,order)&&isDeepStrictEqual(previous.roots,roots))return catalog;
 const config={pack_order:order,roots,shader},pending=out+'.pending-'+randomUUID();
 fs.mkdirSync(project,{recursive:true});
 fs.writeFileSync(pending,JSON.stringify(config),{flag:'wx'});
 fs.renameSync(pending,out);
 return readRenderSettings(assets,minecraft,project,options);
}

export function assetRoots(assets,project=assets){
 const {roots}=readRenderConfig(assets,project);
 if(!fs.existsSync(assets))return [];
 const base=fs.realpathSync(assets);
 return [...roots].reverse().flatMap(root=>{
  const candidate=path.join(base,root);
  if(!fs.statSync(candidate,{throwIfNoEntry:false})?.isDirectory())return [];
  const resolved=fs.realpathSync(candidate);
  return resolved.startsWith(base+path.sep)?[resolved]:[];
 });
}
