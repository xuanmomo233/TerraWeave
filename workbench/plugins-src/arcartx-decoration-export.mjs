import {zipSync,strToU8} from 'three/addons/libs/fflate.module.js';
import {createHash} from 'node:crypto';
import {parseBBModel} from './bbmodel.mjs';

const digest=value=>createHash('sha256').update(value).digest('hex');
const maxResourceBytes=64*1024*1024;
const zip=files=>zipSync(files,{level:1,mtime:new Date(2000,0,1)});
const png=/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/i;

function portableModel(source,prepared){
 const raw=JSON.parse(source.toString('utf8').replace(/^\uFEFF/,''));
 const textures=raw.textures??[];
 const sources=new Map();
 let index=0;
 // Match the prepared images using the same encounter order as import,
 // including projects whose original loose PNG files are no longer available.
 parseBBModel(raw,texture=>{
  const image=prepared.textures[index++]?.source;
  if(!png.test(image??''))throw Error('工坊项目中缺少模型贴图');
  sources.set(texture,image);
  return {source:image};
 });
 if(index!==prepared.textures.length)throw Error('模型和贴图索引不一致，请重新导入该模型');
 raw.textures=textures.map(texture=>{
  const {path,relative_path,...fields}=texture;
  const image=sources.get(texture)??texture.source;
  if(!png.test(image??''))throw Error('模型贴图「'+String(texture.name??texture.id??'').slice(0,80)+'」未保存在工程中，请将贴图嵌入 .bbmodel 后重新导入');
  return {...fields,source:image,mode:'bitmap',internal:true};
 });
 raw.animations=[];
 return strToU8(JSON.stringify(raw));
}

export function arcartxDecorationArchive({placements,projectWorld,paperWorld,readAsset}){
 const ids=new Set(),cells=new Set(),variants=new Map(),assets=new Map(),models={};
 const entries=[];
 let bytes=0,adjusted=0,skippedAnimated=0;
 for(const item of placements){
  if(item.clip_id){skippedAnimated++;continue;}
  if(!Array.isArray(item.position)||item.position.length!==3||!item.position.every(Number.isFinite)||
     !Number.isFinite(item.yaw)||!Number.isFinite(item.scale)||item.scale<.01||item.scale>256)
   throw Error('摆件的坐标或变换无效');
  const [x,y,z]=item.position,position=[Math.floor(x),Math.round(y),Math.floor(z)];
  const cell=position.join(',');
  if(ids.has(item.id)||cells.has(cell))throw Error('静态摆件占用同一个头颅锚点 '+cell+'，请先错开放置');
  ids.add(item.id);cells.add(cell);
  if(entries.length>=2048)throw Error('单次最多导出 2048 个静态摆件，请分批导出');
  const rotation=Math.round(item.yaw/22.5)%16,kind=item.model_id+'/'+item.scale;
  if(!variants.has(kind)){
   const modelId='tw_'+digest(kind).slice(0,32);
   if(!assets.has(item.model_id)){
    const {source,prepared}=readAsset(item.model_id);
    assets.set(item.model_id,portableModel(source,prepared));
   }
   const model=assets.get(item.model_id);
   const meta=strToU8(JSON.stringify({item_scale:item.scale}));
   bytes+=model.length+meta.length;
   if(bytes>maxResourceBytes)throw Error('本批模型资源超过 64 MiB，请分批导出');
   models['model/'+modelId+'.bbmodel']=model;
   models['model/'+modelId+'.axmeta.json']=meta;
   variants.set(kind,modelId);
  }
  const yawDeviation=Math.abs((item.yaw-rotation*22.5+540)%360-180);
  if(Math.abs(x-position[0]-.5)>1e-6||Math.abs(y-position[1])>1e-6||
     Math.abs(z-position[2]-.5)>1e-6||yawDeviation>1e-6)adjusted++;
  entries.push({id:item.id,model:variants.get(kind),position,rotation});
 }
 if(!entries.length)throw Error('没有可导出的静态摆件，请先把摆件切到静态姿态');
 const resources=zip(models),resourceSha256=digest(resources);
 const manifest={schema:1,projectWorld,paperWorld:paperWorld??null,resourceSha256,placements:entries};
 const archive=zip({'placements.json':strToU8(JSON.stringify(manifest,null,2)),'arcartx-resources.zip':resources});
 return {archive,sha256:digest(archive),placements:entries.length,models:variants.size,adjusted,skipped_animated:skippedAnimated};
}
