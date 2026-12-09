import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {modelAnimations,parseBBModel} from './bbmodel.mjs';
import {arcartxDecorationArchive} from './arcartx-decoration-export.mjs';

const id={type:'string'},number={type:'number'};
const schema=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const readOnlyHint=true;
export const MODEL_TOOLS=[
 {name:'model_library',description:'List imported Blockbench models, available clips and world placements.',inputSchema:schema({}),annotations:{readOnlyHint}},
 {name:'import_bbmodel',description:'Import a local .bbmodel with embedded or adjacent PNG textures into the current workbench project.',inputSchema:schema({path:id},['path'])},
 {name:'read_bbmodel',description:'Read prepared model geometry, textures and animation tracks, including supported MoLang transforms.',inputSchema:schema({model_id:id},['model_id']),annotations:{readOnlyHint}},
 {name:'save_model_placement',description:'Place or update a Blockbench model by world X/Y/Z, yaw in degrees and scale. Set plan_id to follow planning visibility. A clip_id plays that model animation.',inputSchema:schema({
  placement_id:id,model_id:id,position:{type:'array',minItems:3,maxItems:3,items:number},
  yaw:number,scale:number,plan_id:{type:['string','null']},clip_id:{type:['string','null']}
 },['model_id','position'])},
 {name:'delete_model_placement',description:'Remove a specific model placement from the current project.',inputSchema:schema({placement_id:id},['placement_id'])},
 {name:'delete_bbmodel',description:'Remove a model with no placements from the project library.',inputSchema:schema({model_id:id},['model_id'])},
 {name:'export_arcartx_decorations',description:'导出当前世界的静态摆件及 ArcartX 模型、贴图资源。可按规划或指定的摆件 ID 过滤。',
  inputSchema:schema({plan_id:id,placement_ids:{type:'array',items:id,minItems:1,maxItems:2048}})},
];

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const uuidPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const maxSource=24*1024*1024,maxTexture=8*1024*1024,maxTextures=20*1024*1024;
const pngSignature='89504e470d0a1a0a';
function readLimited(file,limit){
 const stat=fs.statSync(file);
 if(!stat.isFile()||stat.size>limit)throw Error('文件太大或无法读取：'+path.basename(file));
 return fs.readFileSync(file);
}
function png(texture,folder){
 const embedded=/^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/i.exec(texture.source??'');
 let data;
 if(embedded){
  if(embedded[1].length>Math.ceil(maxTexture/3)*4)throw Error('嵌入的 PNG 贴图超过 8 MB');
  data=Buffer.from(embedded[1],'base64');
 }else{
  const candidates=[texture.relative_path,texture.path,texture.name].filter(p=>typeof p==='string'&&p&&!p.includes('\0'));
  for(const candidate of candidates){
   try{
    const file=fs.realpathSync(path.resolve(folder,candidate)),relative=path.relative(folder,file);
    if(!relative||path.isAbsolute(relative)||relative==='..'||relative.startsWith('..'+path.sep)||path.extname(file).toLowerCase()!=='.png')continue;
    data=readLimited(file,maxTexture);
    break;
   }catch(error){if(!['ENOENT','ENOTDIR'].includes(error.code))throw error;}
  }
  if(!data)throw Error('找不到 PNG 贴图「'+String(texture.name??texture.id??'').slice(0,80)+'」。请将它嵌入模型，或放到同一目录。');
 }
 if(data.length<33||data.length>maxTexture||data.toString('hex',0,8)!==pngSignature||data.toString('ascii',12,16)!=='IHDR'){
  throw Error('模型贴图须为可读取的 PNG');
 }
 if(![data.readUInt32BE(16),data.readUInt32BE(20)].every(d=>d>=1&&d<=4096))throw Error('模型贴图的最大尺寸为 4096 × 4096');
 return data;
}
function numberIn(value,min,max,label){
 if(!Number.isFinite(value)||value<min||value>max)throw Error(label+'超出允许范围');
 return value;
}
function atomic(file,data){
 const pending=file+'.pending-'+randomUUID();
 try{
  fs.writeFileSync(pending,data,{flag:'wx'});
  fs.renameSync(pending,file);
 }finally{fs.rmSync(pending,{force:true});}
}

export function projectModels(root,planning,worldIdentity,paperWorldIdentity=()=>null){
 const dir=path.join(root,'models'),index=path.join(dir,'library.json');
 const empty={revision:0,assets:[],placements:[]};
 const itemPath=(id,extension)=>path.join(dir,id+extension);
 const legacyWarning='工坊播放数值关键帧，已跳过包含 MoLang 表达式的关键帧';
 const clips=animations=>animations.map(({id,name,length,loop})=>({id,name,length,loop}));
 function readModel(asset){
  const model=JSON.parse(fs.readFileSync(itemPath(asset.id,'.json'),'utf8'));
  if(!model.warnings?.includes(legacyWarning))return model;
  let original;
  try{original=JSON.parse(readLimited(itemPath(asset.id,'.bbmodel'),maxSource).toString('utf8').replace(/^\uFEFF/,''));}
  catch(error){if(error.code==='ENOENT'||error instanceof SyntaxError)return model;throw error;}
  // Keep the already imported textures and rebuild only the old transform tracks.
  const warnings=new Set(model.warnings.filter(value=>value!==legacyWarning));
  const animations=modelAnimations(original,model.nodes,model.format,warnings);
  return {...model,animations,warnings:[...warnings]};
 }
 function readIndex(){
  try{return JSON.parse(fs.readFileSync(index,'utf8'));}
  catch(error){if(error.code==='ENOENT')return empty;throw error;}
 }
 function currentAsset(asset){
  if(!asset.warnings?.includes(legacyWarning))return asset;
  try{
   const model=readModel(asset);
   return {...asset,clips:clips(model.animations),warnings:model.warnings};
  }catch(error){if(error.code==='ENOENT')return asset;throw error;}
 }
 function summary(){
  const data=readIndex();
  return {...data,assets:data.assets.map(currentAsset)};
 }
 function assetIn(data,id){
  const asset=data.assets.find(item=>item.id===id);
  if(!asset)throw Error('找不到这个工程模型');
  return asset;
 }
 function save(data){atomic(index,JSON.stringify({...data,revision:data.revision+1}));}
 function execute(name,args){
  if(name==='model_library')return summary();
  if(name==='export_arcartx_decorations'){
   const world=worldIdentity();
   if(!world)throw Error('请先关联世界存档');
   const data=readIndex();
   if(args.plan_id!==undefined&&!planning.read().objects.some(plan=>plan.id===args.plan_id))throw Error('找不到所选规划');
   const wanted=args.placement_ids;
   if(wanted!==undefined&&(!Array.isArray(wanted)||!wanted.length||wanted.length>2048||
      !wanted.every(value=>typeof value==='string')||new Set(wanted).size!==wanted.length))throw Error('请指定有效的摆件 ID');
   const placements=data.placements.filter(item=>item.world_uuid===world&&
    (args.plan_id===undefined||item.plan_id===args.plan_id)&&(wanted===undefined||wanted.includes(item.id)));
   if(wanted&&placements.length!==wanted.length)throw Error('部分摆件不属于当前世界或规划');
   const paperWorld=paperWorldIdentity()??(uuidPattern.test(world)?world:null);
   const {archive,...summary}=arcartxDecorationArchive({placements,projectWorld:world,paperWorld,
    readAsset(id){const asset=assetIn(data,id);return {source:readLimited(itemPath(asset.id,'.bbmodel'),maxSource),prepared:readModel(asset)};}});
   const folder=path.join(root,'exports');
   fs.mkdirSync(folder,{recursive:true});
   const file=path.join(folder,'arcartx-decorations-'+summary.sha256.slice(0,16)+'.twax.zip');
   if(!fs.existsSync(file))atomic(file,archive);
   return {...summary,path:file};
  }
  if(name==='read_bbmodel'){
   const asset=assetIn(readIndex(),args.model_id);
   return readModel(asset);
  }
  const data=structuredClone(readIndex());
  if(name==='import_bbmodel'){
   if(typeof args.path!=='string'||path.extname(args.path).toLowerCase()!=='.bbmodel')throw Error('请选择 .bbmodel 文件');
   const file=fs.realpathSync(path.resolve(args.path)),raw=readLimited(file,maxSource);
   let parsed;
   try{parsed=JSON.parse(raw.toString('utf8').replace(/^\uFEFF/,''));}
   catch{throw Error('无法读取 .bbmodel 的 JSON 数据');}
   const textureHashes=[];
   let bytes=0;
   const model=parseBBModel(parsed,texture=>{
    const tex=png(texture,path.dirname(file));
    bytes+=tex.length;
    if(bytes>maxTextures)throw Error('单个模型的贴图总量最多为 20 MB');
    textureHashes.push(sha(tex));
    return {source:'data:image/png;base64,'+tex.toString('base64')};
   });
   const sourceHash=sha(raw),id=sha(JSON.stringify([sourceHash,textureHashes]));
   const existing=data.assets.find(item=>item.id===id);
   if(existing)return currentAsset(existing);
   const label=path.basename(args.path,path.extname(args.path)).slice(0,120);
   const asset={id,name:label,format:model.format,source_sha256:sourceHash,texture_count:model.textures.length,
    vertex_count:model.vertex_count,clips:clips(model.animations),warnings:model.warnings};
   fs.mkdirSync(dir,{recursive:true});
   const source=itemPath(id,'.bbmodel'),render=itemPath(id,'.json');
   try{
    atomic(source,raw);atomic(render,JSON.stringify(model));
    data.assets.push(asset);save(data);
   }catch(error){
    fs.rmSync(source,{force:true});fs.rmSync(render,{force:true});throw error;
   }
   return asset;
  }
  if(name==='save_model_placement'){
   const asset=currentAsset(assetIn(data,args.model_id)),uuid=worldIdentity();
   if(!uuid)throw Error('请先为工程关联一个存档');
   const previous=args.placement_id===undefined?null:data.placements.find(p=>p.id===args.placement_id&&p.world_uuid===uuid);
   if(args.placement_id!==undefined&&!previous)throw Error('当前存档里没有这个模型摆件');
   if(!Array.isArray(args.position)||args.position.length!==3)throw Error('请输入模型原点的 X、Y、Z 坐标');
   const position=args.position.map((n,i)=>numberIn(n,-30000000,30000000,'XYZ'[i]+' 坐标'));
   const plan_id=Object.hasOwn(args,'plan_id')?args.plan_id:previous?.plan_id??null;
   if(plan_id!==null&&!planning.read().objects.some(plan=>plan.id===plan_id))throw Error('找不到所选规划');
   const clip_id=Object.hasOwn(args,'clip_id')?args.clip_id:previous?.model_id===asset.id?previous.clip_id:null;
   if(clip_id!==null&&!asset.clips.some(clip=>clip.id===clip_id))throw Error('模型没有这个动画片段');
   const yaw=numberIn(args.yaw??previous?.yaw??0,-36000,36000,'旋转角');
   const placement={id:previous?.id??randomUUID(),world_uuid:uuid,model_id:asset.id,position,
    yaw:(yaw%360+360)%360,scale:numberIn(args.scale??previous?.scale??1,.01,256,'缩放'),plan_id,clip_id};
   if(previous)data.placements[data.placements.indexOf(previous)]=placement;
   else data.placements.push(placement);
   save(data);
   return placement;
  }
  if(name==='delete_model_placement'){
   const uuid=worldIdentity();
   const i=data.placements.findIndex(p=>p.id===args.placement_id&&p.world_uuid===uuid);
   if(i<0)throw Error('当前存档里没有这个模型摆件');
   data.placements.splice(i,1);save(data);
   return {removed:true};
  }
  if(name==='delete_bbmodel'){
   const asset=assetIn(data,args.model_id);
   if(data.placements.some(item=>item.model_id===asset.id))throw Error('请先移除使用这个模型的摆件');
   data.assets=data.assets.filter(item=>item!==asset);
   save(data);
   for(const extension of ['.bbmodel','.json'])fs.rmSync(itemPath(asset.id,extension),{force:true});
   return {removed:true};
  }
  throw Error('Unknown model tool');
 }
 return {summary,execute};
}
