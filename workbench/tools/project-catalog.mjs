import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {PRIMARY_ROOT,ROOT,projectDescriptor,registeredProject} from './workspace-paths.mjs';
import {identifyWorld,saveWorldSource,worldSource} from './world-source.mjs';
import {writeVoidWorld} from './void-world.mjs';
import {worldIndex} from './world-surface.mjs';


export const primaryRoot = PRIMARY_ROOT;
export const primaryWorld = process.env.TERRAWEAVE_PRIMARY_WORLD??(ROOT===primaryRoot?process.env.TERRAWEAVE_WORLD:undefined);
const projects = path.join(primaryRoot,'projects');
const descriptor = id => path.join(id==='primary'?primaryRoot:path.join(projects,id),'project.json');

function readDescriptor(id){
 return projectDescriptor(path.dirname(descriptor(id)),id);
}
function registered(id){
 return registeredProject(primaryRoot,id);
}
function primary(){
 const metadata=readDescriptor('primary');
 if(metadata)return {id:'primary',name:metadata.name,root:primaryRoot,hidden:metadata.hidden===true};
 let label;
 try{label=JSON.parse(fs.readFileSync(path.join(primaryRoot,'workspace.json'),'utf8')).label;}
 catch(error){if(error.code!=='ENOENT'&&!(error instanceof SyntaxError))throw error;}
 return {id:'primary',name:label&&label!=='织境工坊'&&label!=='TerraWeave 世界工程'?label:'原工程',root:primaryRoot};
}

export function projectFor(id){
 const project=id==='primary'?primary():registered(id);
 if(!project)throw Error('工程不存在或不可读取');
 return project;
}
export function currentProject(){
 if(ROOT!==primaryRoot){
  const project=registered(path.basename(ROOT));
  if(project?.root===ROOT)return project;
 }
 return primary();
}
export function listProjects(status,{includeHidden=false}={}){
 const entries=fs.existsSync(projects)?fs.readdirSync(projects,{withFileTypes:true}):[];
 const records=entries.filter(entry=>entry.isDirectory()).map(entry=>registered(entry.name)).filter(Boolean)
  .sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));
 return [primary(),...records].filter(project=>includeHidden||!project.hidden).map(project=>{
  return {...projectDetails(project),current:project.root===ROOT,running:status(project.root).running};
 });
}

function projectDetails(project){
 const source=worldSource(project.root,project.id==='primary'?primaryWorld:undefined);
 const worlds=path.join(project.root,'worlds');
 const owned=source?.directory&&fs.existsSync(worlds)&&
  path.dirname(source.directory)===fs.realpathSync(worlds);
 const source_kind=source?.error?'unavailable':source?.terrain?'terrain-design':owned?'project-world':source?'linked':'blank';
 return {id:project.id,name:project.name,hidden:project.hidden===true,project_directory:project.root,world:source?.world??null,
  directory:source?.directory??null,dimension:source?.dimension,error:source?.error??null,source_kind};
}

export function projectLocations(id){
 return projectDetails(projectFor(id));
}

function projectName(name){
 const label=typeof name==='string'?name.trim():'';
 if(!label||label.length>64||/[\u0000-\u001f\u007f]/u.test(label))throw Error('工程名称须为 1 至 64 个字，且不能含控制符');
 return label;
}

function updateDescriptor(project,fields){
 if(project.id==='primary')fs.mkdirSync(project.root,{recursive:true});
 const file=descriptor(project.id),pending=file+'.pending-'+randomUUID();
 const data=readDescriptor(project.id)??{schema:1,id:project.id,name:project.name};
 fs.writeFileSync(pending,JSON.stringify({...data,...fields}),{flag:'wx'});
 try{fs.renameSync(pending,file);}
 catch(error){fs.unlinkSync(pending);throw error;}
}

export function renameProject(id,name){
 const project=projectFor(id),label=projectName(name);
 if(project.name!==label)updateDescriptor(project,{name:label});
 return {id,name:label};
}

export function setProjectHidden(id,hidden){
 if(typeof hidden!=='boolean')throw Error('工程隐藏状态无效');
 const project=projectFor(id);
 if(!!project.hidden!==hidden)updateDescriptor(project,{hidden});
 return {id,hidden};
}

export function deleteProject(id,confirmed,status){
 if(confirmed!==true)throw Error('永久删除工程需要明确确认');
 if(id==='primary')throw Error('原工程目录包含工坊总目录，只能从列表隐藏');
 const project=projectFor(id),parent=fs.realpathSync(projects),target=fs.realpathSync(project.root);
 if(fs.lstatSync(projects).isSymbolicLink()||fs.lstatSync(project.root).isSymbolicLink()||
    path.dirname(target)!==parent||path.basename(target)!==id||path.dirname(parent)!==fs.realpathSync(primaryRoot)){
  throw Error('工程目录不在工坊的工程列表内');
 }
 if(target===fs.realpathSync(ROOT)||status(target).running)throw Error('关闭该工程的窗口后再删除');
 const lock=path.join(target,'desktop.instance.lock');
 if(process.platform==='win32'&&fs.existsSync(lock)){
  try{fs.closeSync(fs.openSync(lock,'r+'));}
  catch{throw Error('工程目录仍在使用，请关闭工程窗口后再删除');}
 }
 const operation=path.join(target,'operation.lock');
 if(fs.existsSync(operation))throw Error('工程仍有进行中的操作，请稍后再删除');
 for(const other of listProjects(()=>({running:false}),{includeHidden:true})){
  if(other.id===id||!other.directory)continue;
  const relative=path.relative(target,other.directory);
  if(!relative||!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep)){
   throw Error('此工程文件夹内有其他工程关联的存档：'+other.name);
  }
 }
 const pending=path.join(parent,'.deleting-'+id+'-'+randomUUID());
 fs.renameSync(target,pending);
 const resolved=fs.realpathSync(pending);
 if(path.dirname(resolved)!==parent||resolved!==pending)throw Error('无法核对待删除的工程目录');
 try{fs.rmSync(resolved,{recursive:true});}
 catch(error){throw new Error('工程已从列表移除，仍有文件待删除：'+resolved,{cause:error});}
 return {id,deleted:true};
}

export function createProject({name,type,directory,dimension}){
 const label=projectName(name);
 if(!['blank','void','save'].includes(type))throw Error('请选择工程的存档类型');
 if(type==='save'&&(typeof directory!=='string'||!directory.trim()))throw Error('请填写世界存档目录');
 const source=type==='save'?identifyWorld(directory.trim(),ROOT,dimension):null;
 if(source)worldIndex(source);
 const id=randomUUID(),root=path.join(projects,id);
 fs.mkdirSync(projects,{recursive:true});
 fs.mkdirSync(root);
 try {
  if(source)saveWorldSource(source.directory,undefined,root,source.dimension);
  if(type==='void')saveWorldSource(writeVoidWorld(root,label,[0,64,0]),undefined,root);

  fs.writeFileSync(descriptor(id),JSON.stringify({schema:1,id,name:label,created_at:new Date().toISOString()}),{flag:'wx'});
  return {id,name:label};
 }catch(error){
  fs.rmSync(root,{recursive:true,force:true});
  throw error;
 }
}

// Publish only complete projects. A second worker importing the same frozen revision
// either wins the directory rename or reads the first worker's completed project.
export function importTerrainProject(sourceRoot,designId,revision){
 if(!/^[a-f0-9-]{36}$/.test(designId)||!Number.isSafeInteger(revision)||revision<1)throw Error('无效的地形修订');
 const recipeDir=path.join(sourceRoot,'authoring','terrain-designs',designId);
 const recipeFile=revision+'.json';
 const recipe=JSON.parse(fs.readFileSync(path.join(recipeDir,recipeFile),'utf8'));
 if(recipe.design_id!==designId||recipe.revision!==revision||!recipe.canvas)throw Error('地形方案修订不匹配或缺少画布');
 const active=worldSource(sourceRoot);
 if(active?.terrain?.design_id===designId&&active.terrain.revision===revision&&registered(path.basename(sourceRoot))?.root===sourceRoot)
  return {...projectLocations(path.basename(sourceRoot)),chunks:worldIndex(active).chunk_count,reused:true};
 const name=projectName(recipe.name.replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,64).replace(/[\uD800-\uDBFF]$/,''));
 const hex=createHash('sha256').update(JSON.stringify(['terrain-design',designId,revision])).digest('hex');
 const id=[hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20,32)].join('-');
 const existing=()=>{
  const project=readDescriptor(id);
  if(!project)return null;
  if(project.terrain_import?.world_uuid!==id||project.terrain_import?.design_id!==designId||
     project.terrain_import?.revision!==revision)throw Error('目标工程标识已被占用');
  const saved=path.join(projects,id,'authoring','terrain-designs',designId,recipeFile);
  if(JSON.stringify(JSON.parse(fs.readFileSync(saved,'utf8')))!==JSON.stringify(recipe))
   throw Error('已有工程的同名地形修订与此次导入的内容不同');
  return {...projectLocations(id),chunks:worldIndex(worldSource(projectFor(id).root)).chunk_count};
 };
 let found=existing();
 if(found)return {...found,reused:true};
 fs.mkdirSync(projects,{recursive:true});
 const stage=fs.mkdtempSync(path.join(projects,'.terrain-import-'));
 try{
  const copy=path.join(stage,'authoring','terrain-designs',designId);
  fs.mkdirSync(copy,{recursive:true});
  fs.copyFileSync(path.join(recipeDir,recipeFile),path.join(copy,recipeFile));
  for(const hash of new Set([...(recipe.canvas?.tiles??[]),...(recipe.base_canvas?.tiles??[])])){
   if(!/^[a-f0-9]{64}$/.test(hash))throw Error('无效的地形图块标识');
   fs.mkdirSync(path.join(copy,'tiles'),{recursive:true});
   fs.copyFileSync(path.join(recipeDir,'tiles',hash+'.bin'),path.join(copy,'tiles',hash+'.bin'));
  }
  fs.writeFileSync(path.join(copy,'current.json'),JSON.stringify({revision}));
  fs.writeFileSync(path.join(stage,'world-source.json'),JSON.stringify({type:'terrain_design',design_id:designId,world_uuid:id}));
  const index=worldIndex(worldSource(stage));
  if(!index.terrain||!index.chunk_count)throw Error('导入的地形画布无法读取');
  fs.writeFileSync(path.join(stage,'project.json'),JSON.stringify({schema:1,id,name,created_at:new Date().toISOString(),
   terrain_import:{design_id:designId,revision,world_uuid:id}}));
  try{fs.renameSync(stage,path.join(projects,id));}
  catch(error){found=existing();if(!found)throw error;return {...found,reused:true};}
  return {...projectLocations(id),chunks:index.chunk_count,reused:false};
 }finally{fs.rmSync(stage,{recursive:true,force:true});}
}

export async function createRestoredProject(name,install){
 const label=projectName(name),id=randomUUID(),root=path.join(projects,id);
 fs.mkdirSync(projects,{recursive:true});
 fs.mkdirSync(root);
 try{
  await install(root);
  fs.writeFileSync(descriptor(id),JSON.stringify({schema:1,id,name:label,created_at:new Date().toISOString()}),{flag:'wx'});
  return {id,name:label,project_directory:root};
 }catch(error){
  fs.rmSync(root,{recursive:true,force:true});
  throw error;
 }
}
