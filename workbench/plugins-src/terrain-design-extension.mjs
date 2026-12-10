import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {crc32,deflateSync} from 'node:zlib';
import {generateTerrain,terrainBlocks,terrainKinds,terrainMaterials,terrainPreviewPpm} from '../tools/terrain-generator.mjs';
import {terrainStrokes} from '../tools/terrain-brushes.mjs';
import {climates,rocks} from '../tools/terrain-composition.mjs';

const schema=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const id={type:'string',pattern:'^[a-f0-9-]{36}$'},integer={type:'integer'},number={type:'number'};
const box={type:'array',minItems:4,maxItems:4,items:integer,description:'Inclusive local [minX,minZ,maxX,maxZ].'};
const point={type:'array',minItems:2,maxItems:2,items:number};
const brushes={type:'array',maxItems:128,items:schema({
 kind:{type:'string',enum:['raise','level','smooth','material','trees']},
 points:{type:'array',items:point,minItems:1,maxItems:48,description:'Local [x,z] points in blocks. Use a single point, a polyline, or a polygon.'},
 shape:{type:'string',enum:['stroke','polygon']},radius:number,feather:number,
 amount:{type:'number',description:'Raise: change in height. A negative amount cuts terrain.'},
 height:{type:'number',description:'Level: absolute Minecraft Y.'},
 strength:{type:'number',description:'Smooth: interpolation between 0 and 1.'},
 material:{type:'string',enum:terrainMaterials},
 density:{type:'number',description:'Tree density. 0 removes trees, 1 uses the default, 2 increases density.'},
 min_y:number,max_y:number,
},['kind','points'])};
const fraction={type:'number',minimum:0,maximum:1};
const normalized={type:'array',items:fraction,minItems:2,maxItems:2};
const climate={type:'string',enum:climates};
const layout=schema({
 baseHeight:{type:'number',minimum:-22,maximum:30,description:'Base elevation relative to water_y.'},climate,
 landforms:{type:'array',maxItems:24,items:schema({
  type:{type:'string',enum:['ridge','tower','island','dunes','plateau','volcano']},
  center:normalized,radius:normalized,relief:{type:'number',minimum:1,maximum:135},bearing:number,
  climate,rock:{type:'string',enum:rocks},
 },['type','center','radius','relief'])},
 water:schema({
  ocean:{type:'array',items:{type:'string',enum:['north','east','south','west']}},
  channels:{type:'array',maxItems:8,items:schema({
   points:{type:'array',items:normalized,minItems:2,maxItems:10},
   width:{anyOf:[number,{type:'array',items:number}],description:'Relative half-width, or one half-width per control point.'},
   depth:number,source:{type:'boolean'},
  },['points'])},
  lakes:{type:'array',maxItems:8,items:schema({center:normalized,radius:normalized,depth:number,bearing:number},['center','radius'])},
 }),
});
const versionArgs={design_id:id,revision:integer};
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const recipes=root=>path.join(root,'authoring','terrain-designs');
const validId=value=>typeof value==='string'&&/^[a-f0-9-]{36}$/.test(value);
const activeFields=new Map();

function readJSON(file){
 const stat=fs.statSync(file,{throwIfNoEntry:false});
 if(!stat?.isFile()||stat.size>1024*1024)throw Error('无法读取地形文件或文件过大');
 return JSON.parse(fs.readFileSync(file,'utf8'));
}
function atomic(file,value){
 fs.mkdirSync(path.dirname(file),{recursive:true});
 const temporary=file+'.'+randomUUID()+'.tmp';
 try{fs.writeFileSync(temporary,JSON.stringify(value)+'\n',{flag:'wx'});fs.renameSync(temporary,file);}
 finally{fs.rmSync(temporary,{force:true});}
}
function fieldFor(options){
 const key=digest(JSON.stringify(options));
 if(activeFields.has(key)){
  const field=activeFields.get(key);activeFields.delete(key);activeFields.set(key,field);return field;
 }
 const field=generateTerrain(options);
 activeFields.set(key,field);
 if(activeFields.size>2)activeFields.delete(activeFields.keys().next().value);
 return field;
}
function loadRecipe(root,id,revision){
 if(!validId(id)||revision!==undefined&&(!Number.isSafeInteger(revision)||revision<1))throw Error('无效的地形方案或修订');
 const folder=path.join(recipes(root),id);
 const current=revision??readJSON(path.join(folder,'current.json')).revision;
 const value=readJSON(path.join(folder,current+'.json'));
 if(value.design_id!==id||value.revision!==current||value.schema!==1)throw Error('地形方案修订不匹配');
 return value;
}
function saveRecipe(root,record){
 const folder=path.join(recipes(root),record.design_id);
 atomic(path.join(folder,record.revision+'.json'),record);
 atomic(path.join(folder,'current.json'),{revision:record.revision});
}
function describe(record,field){
 return {...record,statistics:{...field.counts,trees:field.trees.length},layout:field.layout};
}
function createRecipe(args,root){
 const name=typeof args.name==='string'?args.name.trim():'';
 if(!name||name.length>100)throw Error('地形方案需要一个名称');
 if(args.origin!==undefined&&(!Array.isArray(args.origin)||args.origin.length!==2||
  !args.origin.every((value,axis)=>Number.isSafeInteger(value)&&value>=-30000000&&
   value+(axis===0?args.width:args.depth)-1<=30000000)))throw Error('地形范围超出世界坐标边界');
 const options={kind:args.kind??'custom',width:args.width,depth:args.depth,seed:args.seed??randomBytes(4).readUInt32LE(),waterY:args.water_y,
  flat_base:args.flat_base??(args.kind??'custom')==='custom',layout:args.layout,strokes:[]};
 if(typeof options.flat_base!=='boolean')throw Error('平坦底图参数无效');
 const field=fieldFor(options);
 options.seed=field.seed;options.kind=field.kind;options.waterY=field.waterY;options.layout=field.layout;
 const record={schema:1,design_id:randomUUID(),revision:1,name,origin:args.origin??[0,0],options};
 saveRecipe(root,record);
 return describe(record,field);
}
function revise(args,root){
 const before=loadRecipe(root,args.design_id);
 if(before.revision!==args.expected_revision)throw Error('地形方案已变更，请重新读取修订');
 if(args.strokes===undefined&&args.append_strokes===undefined&&args.layout===undefined)throw Error('请提供地貌布局或笔划');
 if(args.append_strokes!==undefined&&!Array.isArray(args.append_strokes))throw Error('追加笔划必须是数组');
 const options={...before.options};
 if(args.layout!==undefined){
  if(!args.layout||typeof args.layout!=='object'||Array.isArray(args.layout))throw Error('地貌布局必须为对象');
  const prior=options.layout??{};
  options.layout={...prior,...args.layout};
  if(args.layout.water!==undefined)options.layout.water={...prior.water,...args.layout.water};
 }
 if(args.strokes!==undefined&&!Array.isArray(args.strokes))throw Error('替换笔划必须是数组');
 options.strokes=terrainStrokes(args.append_strokes?[...(args.strokes??options.strokes),...args.append_strokes]:args.strokes??options.strokes,
  options.width,options.depth,terrainMaterials);
 const field=fieldFor(options);
 options.layout=field.layout;
 const record={...before,revision:before.revision+1,options};
 saveRecipe(root,record);
 return describe(record,field);
}
function pngChunk(type,data){
 const payload=Buffer.concat([Buffer.from(type),data]),prefix=Buffer.alloc(4),suffix=Buffer.alloc(4);
 prefix.writeUInt32BE(data.length);suffix.writeUInt32BE(crc32(payload));
 return Buffer.concat([prefix,payload,suffix]);
}
function previewPng(field){
 const {width,depth}=field,ppm=terrainPreviewPpm(field),body=ppm.subarray(ppm.length-width*depth*3);
 const stride=width*3,scanlines=Buffer.alloc((stride+1)*depth),header=Buffer.alloc(13);
 header.writeUInt32BE(width);header.writeUInt32BE(depth,4);header[8]=8;header[9]=2;
 for(let row=0;row<depth;row++)body.copy(scanlines,row*(stride+1)+1,row*stride,(row+1)*stride);
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),pngChunk('IHDR',header),
  pngChunk('IDAT',deflateSync(scanlines)),pngChunk('IEND',Buffer.alloc(0))]);
}
function preview(args,root){
 const recipe=loadRecipe(root,args.design_id,args.revision),field=fieldFor(recipe.options);
 const bytes=previewPng(field),sha256=digest(bytes),folder=path.join(root,'authoring','terrain-previews');
 const file=path.join(folder,recipe.design_id+'-'+recipe.revision+'-'+sha256.slice(0,12)+'.png');
 fs.mkdirSync(folder,{recursive:true});
 try{fs.writeFileSync(file,bytes,{flag:'wx'});}catch(error){if(error.code!=='EEXIST')throw error;}
 return {design_id:recipe.design_id,revision:recipe.revision,source:'terrain_recipe_surface',
  statistics:describe(recipe,field).statistics,images:[{path:file,sha256,width:field.width,height:field.depth}]};
}
function tileBounds(bounds,width,depth){
 if(!Array.isArray(bounds)||bounds.length!==4||!bounds.every(Number.isSafeInteger))throw Error('需要地形窗口 [minX,minZ,maxX,maxZ]');
 const [x0,z0,x1,z1]=bounds;
 if(x0<0||z0<0||x1>=width||z1>=depth||x1<x0||z1<z0)throw Error('地形窗口须在设计内');
 return {minX:x0,minZ:z0,maxX:x1,maxZ:z1};
}
function* tileBlocks(field,options,origin){
 const {minX,minZ,maxX,maxZ,bottomY,vegetation}=options;
 const window=tileBounds([minX,minZ,maxX,maxZ],field.width,field.depth);
 let count=0;
 for(const {x,y,z,state} of terrainBlocks(field,{...window,bottomY,vegetation,originX:origin[0],originZ:origin[2]})){
  if(++count>147456)throw Error('该地形窗口超过一次草稿导入的方块容量，请缩小窗口');
  yield {x,y:y+origin[1],z,state};
 }
}
function prepareTile(args,root){
 const recipe=loadRecipe(root,args.design_id,args.revision),field=fieldFor(recipe.options);
 const window=tileBounds(args.bounds,field.width,field.depth);
 const bottomY=args.bottom_y??Math.min(field.waterY-25,field.counts.lo);
 if(!Number.isSafeInteger(bottomY)||bottomY<-64||bottomY>field.counts.lo)throw Error('底部高度须位于生成地形最低点或以下');
 if(args.vegetation!==undefined&&typeof args.vegetation!=='boolean')throw Error('植被参数无效');
 const options={...window,bottomY,vegetation:args.vegetation??true};
 const [originX,originZ]=recipe.origin,origin=[originX,0,originZ];
 let count=0,top=bottomY;
 for(const block of tileBlocks(field,options,origin)){count++;top=Math.max(top,block.y);}
 const tile={format:'terraweave-terrain-tile',schema:1,recipe,options};
 const file=path.join(root,'authoring','terrain-tiles',digest(JSON.stringify(tile))+'.twterrain');
 if(!fs.existsSync(file))atomic(file,tile);
 return {path:file,revision:recipe.revision,origin,blocks:count,local_bounds:args.bounds,
  world_bounds:[window.minX+originX,bottomY,window.minZ+originZ,window.maxX+originX,top,window.maxZ+originZ]};
}
function importTile({path:file,origin}){
 const tile=readJSON(file),recipe=tile.recipe;
 if(tile.format!=='terraweave-terrain-tile'||tile.schema!==1||recipe?.schema!==1)throw Error('无效的地形块文件');
 if(!Array.isArray(origin)||origin.length!==3||!origin.every(Number.isSafeInteger))throw Error('需要地形摆放的世界原点');
 const blocks=[...tileBlocks(fieldFor(recipe.options),tile.options,origin)];
 return {blocks,stands:[],blockDetails:{},summary:{format:'.twterrain',design_id:recipe.design_id,revision:recipe.revision,blocks:blocks.length}};
}

export function activate(api){
 const tool=(name,description,inputSchema,run,readOnlyHint=false)=>
  api.registerTool({name,description,inputSchema,annotations:{readOnlyHint}},(args,{root})=>run(args,root));
 tool('create_terrain_design','Create a project-local terrain recipe from a flat canvas or a seeded landform. No Minecraft save is required.',
  schema({name:{type:'string'},width:integer,depth:integer,kind:{type:'string',enum:['custom','auto',...terrainKinds]},
   seed:integer,water_y:integer,flat_base:{type:'boolean'},origin:{type:'array',items:integer,minItems:2,maxItems:2},layout},
  ['name','width','depth']),createRecipe);
 tool('read_terrain_design','Read the terrain recipe or sample the predicted heights, slopes and materials by local [x,z]. Omit ID to list recipes.',
  schema({...versionArgs,samples:{type:'array',items:point,maxItems:128}}),(args,root)=>{
   if(args.design_id){
    const recipe=loadRecipe(root,args.design_id,args.revision),field=fieldFor(recipe.options),result=describe(recipe,field);
    if(args.samples!==undefined){
     if(!Array.isArray(args.samples)||args.samples.length>128)throw Error('每次最多读取 128 个地形样点');
     result.samples=args.samples.map(sample=>{
      if(!Array.isArray(sample)||sample.length!==2||!sample.every(Number.isSafeInteger)||
       sample[0]<0||sample[0]>=field.width||sample[1]<0||sample[1]>=field.depth)throw Error('地形样点超出范围');
      const [x,z]=sample,i=z*field.width+x;
      return {local:sample,position:[x+recipe.origin[0],field.ground[i],z+recipe.origin[1]],slope:field.slopes[i],
       water_y:field.wet[i]?field.waterY:null,material:terrainMaterials[field.surface[i]]};
     });
    }
    return result;
   }
   const folder=recipes(root);
   if(!fs.existsSync(folder))return [];
   return fs.readdirSync(folder,{withFileTypes:true}).filter(entry=>entry.isDirectory()&&validId(entry.name)).map(entry=>{
    const {name,design_id,revision,origin}=loadRecipe(root,entry.name);return {name,design_id,revision,origin};
   });
  },true);
 tool('paint_terrain_design','Revise the terrain recipe. Append brush strokes or replace the stack. Layout edits define mountains, rivers and lakes. Use the current revision.',
  schema({design_id:id,expected_revision:integer,layout,strokes:brushes,append_strokes:brushes},['design_id','expected_revision']),revise);
 tool('preview_terrain_design','Save a top-down PNG of the terrain recipe. Set include_image:true to return the image with the path. This is a terrain preview.',
  schema({...versionArgs,include_image:{type:'boolean'}},['design_id']),preview,true);
 tool('prepare_terrain_tile','Freeze a terrain window as a .twterrain file. Use the returned path and origin with import_building_template in a planning-bound draft.',
  schema({...versionArgs,bounds:box,bottom_y:integer,vegetation:{type:'boolean'}},['design_id','bounds']),prepareTile);
 api.registerImporter(['.twterrain'],importTile);
}
