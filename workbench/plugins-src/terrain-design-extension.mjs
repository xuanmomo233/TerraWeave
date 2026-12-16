import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {crc32,deflateSync,inflateSync} from 'node:zlib';
import {initializeCanvas,loadCanvas,saveCanvas,finishCanvas,editCanvas,dirtyTiles,importHeightmap,biomeAt} from '../tools/terrain-canvas.mjs';
import {exportTerrainWorld} from '../tools/terrain-world-export.mjs';
import {terrainColumnEditor,terrainColumnFilter,terrainSelection} from '../tools/terrain-selection.mjs';
import {generateTerrain,terrainBlocks,terrainKinds,terrainMaterials,terrainPreviewPpm} from '../tools/terrain-generator.mjs';
import {terrainStrokes,terrainBiomes} from '../tools/terrain-brushes.mjs';
import {climates,rocks} from '../tools/terrain-composition.mjs';

const schema=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const id={type:'string',pattern:'^[a-f0-9-]{36}$'},integer={type:'integer'},number={type:'number'};
const box={type:'array',minItems:4,maxItems:4,items:integer,description:'Inclusive local [minX,minZ,maxX,maxZ].'};
const point={type:'array',minItems:2,maxItems:2,items:number};
const brushes={type:'array',maxItems:128,items:schema({
 kind:{type:'string',enum:['raise','level','smooth','material','trees','water','biome']},
 points:{type:'array',items:point,minItems:1,maxItems:48,description:'Local [x,z] points in blocks. Use a single point, a polyline, or a polygon.'},
 shape:{type:'string',enum:['stroke','polygon']},radius:number,feather:number,
 amount:{type:'number',description:'Raise: change in height. A negative amount cuts terrain.'},
 height:{type:'number',description:'Absolute Y for level or local water surface. Water height -65 drains the painted columns.'},
 strength:{type:'number',description:'Smooth: interpolation between 0 and 1.'},
 material:{type:'string',enum:terrainMaterials},
 biome:{type:'string',enum:terrainBiomes},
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
const layerSchema={type:'string',enum:['raise','level','water','trees','material','biome']};
const layerValue={anyOf:[number,{type:'string',enum:[...new Set([...terrainMaterials,...terrainBiomes])]}]};
const elevationFilter={min_y:number,max_y:number,min_slope:{type:'number',description:'Minimum slope in degrees.'},
 max_slope:{type:'number',description:'Maximum slope in degrees.'}};
const list=values=>({type:'array',items:{type:'string',enum:values},minItems:1});
const selectionSchema=schema({...elevationFilter,bounds:box,water:{type:'string',enum:['any','dry','wet']},
 materials:list(terrainMaterials),exclude_materials:list(terrainMaterials),biomes:list(terrainBiomes),exclude_biomes:list(terrainBiomes)});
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
 const field=generateTerrain({terrainProfile:1,...options});
 activeFields.set(key,field);
 if(activeFields.size>2)activeFields.delete(activeFields.keys().next().value);
 return field;
}
function loadRecipe(root,id,revision){
 if(!validId(id)||revision!==undefined&&(!Number.isSafeInteger(revision)||revision<1))throw Error('无效的地形方案或修订');
 const folder=path.join(recipes(root),id);
 const current=revision??readJSON(path.join(folder,'current.json')).revision;
 const value=readJSON(path.join(folder,current+'.json'));
 if(value.design_id!==id||value.revision!==current||![1,2].includes(value.schema))throw Error('地形方案修订不匹配');
 return value;
}
function saveRecipe(root,record){
 const folder=path.join(recipes(root),record.design_id);
 if(Buffer.byteLength(JSON.stringify(record))>=1024*1024)throw Error('地形修订超过当前元数据容量');
 atomic(path.join(folder,record.revision+'.json'),record);
 atomic(path.join(folder,'current.json'),{revision:record.revision});
}
const canvasFolder=(root,id)=>path.join(recipes(root),id,'tiles');
function designField(root,record){
 return record.canvas?loadCanvas(canvasFolder(root,record.design_id),record):fieldFor(record.options);
}
function describe(record,field){
 const {canvas,base_canvas,...info}=record;
 return {...info,tile_count:canvas?.tiles.length,statistics:{...field.counts,trees:field.trees.length},layout:field.layout};
}
function createRecipe(args,root){
 const name=typeof args.name==='string'?args.name.trim():'';
 if(!name||name.length>100)throw Error('地形方案需要一个名称');
 if(args.origin!==undefined&&(!Array.isArray(args.origin)||args.origin.length!==2||
  !args.origin.every((value,axis)=>Number.isSafeInteger(value)&&value>=-30000000&&
   value+(axis===0?args.width:args.depth)-1<=30000000)))throw Error('地形范围超出世界坐标边界');
 const options={kind:args.kind??'custom',width:args.width,depth:args.depth,seed:args.seed??randomBytes(4).readUInt32LE(),waterY:args.water_y,
  flat_base:args.flat_base??(args.kind??'custom')==='custom',layout:args.layout,strokes:[],terrainProfile:2};
 if(typeof options.flat_base!=='boolean')throw Error('平坦底图参数无效');
 const width=args.width,depth=args.depth;
 if(![width,depth].every(n=>Number.isSafeInteger(n)&&n>=1&&n<=4096)||width*depth>4194304)
  throw Error('画布每边最多 4096 格，总面积最多 4194304 列');
 const flatCanvas=options.kind==='custom'&&!options.layout&&options.flat_base;
 const raster=!!args.heightmap_path||flatCanvas;
 if(raster&&(options.layout||options.kind!=='custom'))throw Error('高度图和空白画布使用 custom 底图');
 if(raster&&(!Number.isInteger(options.seed)||options.seed<0||options.seed>0xffffffff||
    !Number.isInteger(options.waterY??63)||(options.waterY??63)<-64||(options.waterY??63)>298))throw Error('无效的种子或基准水位');
 const size=width*depth;
 const field=raster?initializeCanvas({width,depth,kind:'custom',seed:options.seed,waterY:options.waterY??63,
  elevation:new Float32Array(size).fill(Math.min(298,(options.waterY??63)+5)),surface:new Uint8Array(size).fill(terrainMaterials.indexOf('grass_block')),
  wet:new Uint8Array(size),highWet:new Uint8Array(size)}):initializeCanvas(generateTerrain(options));
 if(raster)field.treeDensity.fill(0);
 if(args.heightmap_path){
  field.elevation=importHeightmap(args.heightmap_path,field.width,field.depth,args.min_y??0,args.max_y??255);
  field.waterLevels.fill(field.waterY);
  field.arch=null;
 }
 finishCanvas(field);
 options.seed=field.seed;options.kind=field.kind;options.waterY=field.waterY;options.layout=field.layout;
 const design_id=randomUUID(),canvas=saveCanvas(canvasFolder(root,design_id),field);
 const record={schema:2,design_id,revision:1,name,origin:args.origin??[0,0],options,canvas,base_canvas:canvas,
  raster_base:raster&&(!!args.heightmap_path||width>1024||depth>1024||width<96||depth<96),
  manual_tree_layer:raster,heightmap:args.heightmap_path?path.basename(args.heightmap_path):undefined};
 saveRecipe(root,record);
 return describe(record,field);
}
function revise(args,root){
 const before=loadRecipe(root,args.design_id);
 if(before.revision!==args.expected_revision)throw Error('地形方案已变更，请重新读取修订');
 if(args.strokes===undefined&&args.append_strokes===undefined&&args.layout===undefined)throw Error('请提供地貌布局或笔划');
 if(args.append_strokes!==undefined&&!Array.isArray(args.append_strokes))throw Error('追加笔划必须是数组');
 const options={terrainProfile:1,...before.options};
 if(args.layout!==undefined){
  if(!args.layout||typeof args.layout!=='object'||Array.isArray(args.layout))throw Error('地貌布局必须为对象');
  const prior=options.layout??{};
  options.layout={...prior,...args.layout};
  if(args.layout.water!==undefined)options.layout.water={...prior.water,...args.layout.water};
 }
 if(args.strokes!==undefined&&!Array.isArray(args.strokes))throw Error('替换笔划必须是数组');
 const folder=canvasFolder(root,before.design_id);
 const append=terrainStrokes(args.append_strokes??[],options.width,options.depth,terrainMaterials,true);
 const stack=args.strokes===undefined?options.strokes:terrainStrokes(args.strokes,options.width,options.depth,terrainMaterials,true);
 options.strokes=[...stack,...append];
 let base=before.base_canvas,field,dirty;
 if(args.layout!==undefined&&before.raster_base)throw Error('栅格底图使用笔刷或蒙版修改地貌和水面');
 if(before.canvas&&args.strokes===undefined&&args.layout===undefined){
  field=editCanvas(designField(root,before),append);
  dirty=dirtyTiles(field,append);
 }else{
  if(!base||args.layout!==undefined){
   field=initializeCanvas(generateTerrain({...options,strokes:[]}));
    if(before.manual_tree_layer)field.treeDensity.fill(0);
   base=saveCanvas(folder,field);
  }else field=loadCanvas(folder,{options,canvas:base});
  // The legacy pipeline grouped material strokes after sculpting. Preserve its visible state on append.
  if(!before.canvas&&args.strokes===undefined&&args.layout===undefined){
   field=initializeCanvas(generateTerrain({terrainProfile:1,...before.options}));
   field=editCanvas(field,append);
  }else field=editCanvas(field,options.strokes);
 }
 options.layout=field.layout;
 const record={...before,schema:2,revision:before.revision+1,options,canvas:saveCanvas(folder,field,before.canvas,dirty),base_canvas:base};
 saveRecipe(root,record);
 return describe(record,field);
}
function pngChunk(type,data){
 const payload=Buffer.concat([Buffer.from(type),data]),prefix=Buffer.alloc(4),suffix=Buffer.alloc(4);
 prefix.writeUInt32BE(data.length);suffix.writeUInt32BE(crc32(payload));
 return Buffer.concat([prefix,payload,suffix]);
}
function previewPng(field,layer,maxSide){
 const {width,depth}=field,ppm=terrainPreviewPpm(field),body=ppm.subarray(ppm.length-width*depth*3);
 if(layer!=='surface'){
  const {lo,hi}=field.counts;
  for(let i=0;i<field.ground.length;i++){
   let value;
   if(layer==='height')value=(field.elevation[i]-lo)/Math.max(1,hi-lo);
   else if(layer==='trees')value=(field.treeDensity?.[i]??1)/2;
   else value=field.wet[i]?Math.min(1,.22+((field.waterLevels?.[i]??field.waterY)-field.ground[i])/24):0;
   body.fill(Math.min(255,Math.max(0,Math.round(value*255))),3*i,3*i+3);
  }
 }
 const scale=maxSide?Math.min(1,maxSide/Math.max(width,depth)):1;
 const imageWidth=Math.max(1,Math.floor(width*scale)),imageHeight=Math.max(1,Math.floor(depth*scale));
 const stride=imageWidth*3,scanlines=Buffer.alloc((stride+1)*imageHeight),header=Buffer.alloc(13);
 header.writeUInt32BE(imageWidth);header.writeUInt32BE(imageHeight,4);header[8]=8;header[9]=2;
 for(let row=0;row<imageHeight;row++){
  const dst=row*(stride+1)+1;
  if(scale===1){body.copy(scanlines,dst,row*stride,(row+1)*stride);continue;}
  const z=Math.floor((row+.5)*depth/imageHeight);
  for(let col=0;col<imageWidth;col++){
   const offset=(z*width+Math.floor((col+.5)*width/imageWidth))*3;
   body.copy(scanlines,dst+col*3,offset,offset+3);
  }
 }
 return {bytes:Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),pngChunk('IHDR',header),
  pngChunk('IDAT',deflateSync(scanlines)),pngChunk('IEND',Buffer.alloc(0))]),width:imageWidth,height:imageHeight};
}
function preview(args,root){
 const recipe=loadRecipe(root,args.design_id,args.revision),field=designField(root,recipe);
 const layer=args.layer??'surface';
 if(!['surface','height','water','trees'].includes(layer))throw Error('未知预览图层');
 const maxSide=args.max_side;
 if(maxSide!==undefined&&(!Number.isSafeInteger(maxSide)||maxSide<64||maxSide>4096))throw Error('预览最长边须在 64 至 4096 像素内');
 const {bytes,width,height}=previewPng(field,layer,maxSide),sha256=digest(bytes),folder=path.join(root,'authoring','terrain-previews');
 const file=path.join(folder,recipe.design_id+'-'+recipe.revision+'-'+sha256.slice(0,12)+'.png');
 fs.mkdirSync(folder,{recursive:true});
 try{fs.writeFileSync(file,bytes,{flag:'wx'});}catch(error){if(error.code!=='EEXIST')throw error;}
 return {design_id:recipe.design_id,revision:recipe.revision,source:'terrain_recipe_surface',layer,
  statistics:describe(recipe,field).statistics,images:[{path:file,sha256,width,height}]};
}
function tileBounds(bounds,width,depth){
 if(!Array.isArray(bounds)||bounds.length!==4||!bounds.every(Number.isSafeInteger))throw Error('需要地形窗口 [minX,minZ,maxX,maxZ]');
 const [x0,z0,x1,z1]=bounds;
 if(x0<0||z0<0||x1>=width||z1>=depth||x1<x0||z1<z0)throw Error('地形窗口须在设计内');
 return {minX:x0,minZ:z0,maxX:x1,maxZ:z1};
}
function exportHeightmap(args,root){
 const {design_id,revision}=args;
 const recipe=loadRecipe(root,design_id,revision),field=designField(root,recipe);
 const min_y=args.min_y??-64,max_y=args.max_y??298;
 if(![min_y,max_y].every(Number.isFinite)||min_y< -64||max_y>298||min_y>=max_y)throw Error('16 位高度图的标高范围无效');
 const bounds=args.bounds??[0,0,field.width-1,field.depth-1];
 const {minX,minZ,maxX,maxZ}=tileBounds(bounds,field.width,field.depth);
 const width=maxX-minX+1,height=maxZ-minZ+1,stride=width*2+1;
 const scanlines=Buffer.alloc(stride*height),header=Buffer.alloc(13);
 header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=16;
 let clipped_columns=0;
 for(let row=0;row<height;row++){
  for(let col=0;col<width;col++){
   const y=field.elevation[(minZ+row)*field.width+minX+col];
   if(y<min_y||y>max_y)clipped_columns++;
   const scaled=Math.round(Math.max(0,Math.min(1,(y-min_y)/(max_y-min_y)))*65535);
   scanlines.writeUInt16BE(scaled,row*stride+1+2*col);
  }
 }
 const bytes=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),pngChunk('IHDR',header),
  pngChunk('IDAT',deflateSync(scanlines)),pngChunk('IEND',Buffer.alloc(0))]);
 const sha256=digest(bytes),folder=path.join(root,'exports','terrain-heightmaps');
 const filename=path.join(folder,design_id+'-r'+recipe.revision+'-'+sha256.slice(0,12)+'.png');
 fs.mkdirSync(folder,{recursive:true});
 try{fs.writeFileSync(filename,bytes,{flag:'wx'});}catch(error){if(error.code!=='EEXIST')throw error;}
 return {design_id,revision:recipe.revision,path:filename,sha256,bounds,width,height,min_y,max_y,bit_depth:16,clipped_columns,
  origin:[recipe.origin[0]+minX,recipe.origin[1]+minZ]};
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
 const recipe=loadRecipe(root,args.design_id,args.revision),field=designField(root,recipe);
 const window=tileBounds(args.bounds,field.width,field.depth);
 const bottomY=args.bottom_y??Math.min(field.waterY-25,field.counts.lo);
 if(!Number.isSafeInteger(bottomY)||bottomY<-64||bottomY>field.counts.lo)throw Error('底部高度须位于生成地形最低点或以下');
 if(args.vegetation!==undefined&&typeof args.vegetation!=='boolean')throw Error('植被参数无效');
 const options={...window,bottomY,vegetation:args.vegetation??true};
 const [originX,originZ]=recipe.origin,origin=[originX,0,originZ];
 const states=[],indices=new Map(),cells=[];
 let count=0,top=bottomY;
 for(const {x,y,z,state} of tileBlocks(field,options,[0,0,0])){
  if(!indices.has(state)){indices.set(state,states.length);states.push(state);}
  cells.push(x,y,z,indices.get(state));count++;top=Math.max(top,y);
 }
 const tile={format:'terraweave-terrain-tile',schema:2,design_id:recipe.design_id,revision:recipe.revision,states,count,
  cells:deflateSync(Buffer.from(new Int16Array(cells).buffer)).toString('base64')};
 const file=path.join(root,'authoring','terrain-tiles',digest(JSON.stringify(tile))+'.twterrain');
 if(!fs.existsSync(file))atomic(file,tile);
 return {path:file,revision:recipe.revision,origin,blocks:count,local_bounds:args.bounds,
  world_bounds:[window.minX+originX,bottomY,window.minZ+originZ,window.maxX+originX,top,window.maxZ+originZ]};
}
function importTile({path:file,origin}){
 const tile=readJSON(file),recipe=tile.recipe;
 if(tile.format!=='terraweave-terrain-tile')throw Error('无效的地形块文件');
 if(!Array.isArray(origin)||origin.length!==3||!origin.every(Number.isSafeInteger))throw Error('需要地形摆放的世界原点');
 if(tile.schema===2){
  if(!Number.isInteger(tile.count)||tile.count<1||tile.count>147456||!Array.isArray(tile.states)||
   !tile.states.every(s=>typeof s==='string'))throw Error('无效的片段调色板或容量');
  const raw=inflateSync(Buffer.from(tile.cells,'base64'),{maxOutputLength:tile.count*8});
  if(raw.length!==tile.count*8)throw Error('地形片段长度无效');
  const blocks=[];
  for(let i=0;i<raw.length;i+=8){
   const state=tile.states[raw.readUInt16LE(i+6)];
   if(!state)throw Error('未知片段材质');
   blocks.push({x:origin[0]+raw.readInt16LE(i),y:origin[1]+raw.readInt16LE(i+2),z:origin[2]+raw.readInt16LE(i+4),state});
  }
  return {blocks,stands:[],blockDetails:{},summary:{format:'.twterrain',design_id:tile.design_id,revision:tile.revision,blocks:blocks.length}};
 }
 if(tile.schema!==1||recipe?.schema!==1)throw Error('不支持的地形块文件');
 const blocks=[...tileBlocks(fieldFor(recipe.options),tile.options,origin)];
 return {blocks,stands:[],blockDetails:{},summary:{format:'.twterrain',design_id:recipe.design_id,revision:recipe.revision,blocks:blocks.length}};
}

function editableCanvas(args,root){
 const before=loadRecipe(root,args.design_id);
 if(before.revision!==args.expected_revision)throw Error('地形方案已变更，请重新读取修订');
 const field=before.canvas?designField(root,before):initializeCanvas(generateTerrain({terrainProfile:1,...before.options}));
 return {before,field};
}

function commitRaster(root,before,field,edit){
 finishCanvas(field);
 const canvas=saveCanvas(canvasFolder(root,before.design_id),field);
 const record={...before,schema:2,revision:before.revision+1,canvas,base_canvas:canvas,raster_base:true,
  ...edit,options:{...before.options,strokes:[]}};
 saveRecipe(root,record);return describe(record,field);
}

function applyMask(args,root){
 const {before,field}=editableCanvas(args,root);
 const weight=importHeightmap(args.mask_path,field.width,field.depth,0,1);
 const editor=terrainColumnEditor(field,args.layer,args.value);
 const selection=terrainColumnFilter(field,args.filter);
 const {min_y,max_y,min_slope,max_slope}=args;
 const legacy=terrainColumnFilter(field,{min_y,max_y,min_slope,max_slope});
 let changed_columns=0;
 terrainSelection(field,selection,{},i=>{
  if(weight[i]&&legacy.predicate(i)&&editor(i,weight[i],true))changed_columns++;
 });
 return {...commitRaster(root,before,field,{last_mask:{name:path.basename(args.mask_path),layer:args.layer,value:args.value}}),changed_columns};
}

function fillTerrainSelection(args,root){
 const {before,field}=editableCanvas(args,root);
 const {layer,value,start,match_start,dry_run=false}=args;
 if(typeof dry_run!=='boolean')throw Error('dry_run 须为布尔值');
 const edit=terrainColumnEditor(field,layer,value),selection=terrainColumnFilter(field,args.filter);
 let matched_columns=0,changed_columns=0,x0=Infinity,z0=Infinity,x1=-Infinity,z1=-Infinity;
 terrainSelection(field,selection,{start,match_start},(i,x,z)=>{
  matched_columns++;
  if(!edit(i,1,!dry_run))return;
  changed_columns++;
  x0=Math.min(x0,x);z0=Math.min(z0,z);x1=Math.max(x1,x);z1=Math.max(z1,z);
 });
 const summary={design_id:before.design_id,revision:before.revision,matched_columns,changed_columns,
  changed_bounds:changed_columns?[x0,z0,x1,z1]:null,dry_run};
 if(dry_run||!changed_columns)return summary;
 const design=commitRaster(root,before,field,{last_fill:{layer,value,start,match_start,filter:args.filter}});
 return {...summary,revision:design.revision,statistics:design.statistics};
}

function terrainRevisions(args,root){
 const current=loadRecipe(root,args.design_id);
 const limit=args.limit??20,before=args.before_revision??current.revision+1;
 if(!Number.isSafeInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(before)||before<1)throw Error('地形修订分页参数无效');
 const folder=path.join(recipes(root),current.design_id);
 const index=fs.readdirSync(folder).filter(name=>/^\d+\.json$/.test(name)).map(name=>Number(name.slice(0,-5)))
  .filter(revision=>revision<before&&revision<=current.revision).sort((a,b)=>b-a);
 const revisions=index.slice(0,limit).map(revision=>{
  const {restored_from_revision,last_fill,last_mask}=loadRecipe(root,current.design_id,revision);
  return {revision,restored_from_revision,last_fill,last_mask};
 });
 return {design_id:current.design_id,current_revision:current.revision,revisions,
  next_before_revision:index.length>limit?index[limit-1]:null};
}

function restoreTerrainRevision(args,root){
 const current=loadRecipe(root,args.design_id);
 if(current.revision!==args.expected_revision)throw Error('地形方案已变更，请重新读取修订');
 if(!Number.isSafeInteger(args.restore_revision)||args.restore_revision<1||args.restore_revision>current.revision)
  throw Error('要恢复的地形修订无效');
 if(args.restore_revision===current.revision)return {design_id:current.design_id,revision:current.revision,changed:false};
 const previous=loadRecipe(root,current.design_id,args.restore_revision),field=designField(root,previous);
 const canvas=previous.canvas??saveCanvas(canvasFolder(root,current.design_id),initializeCanvas(field));
 const record={...previous,schema:2,name:current.name,revision:current.revision+1,canvas,
  base_canvas:previous.base_canvas??canvas,restored_from_revision:previous.revision};
 saveRecipe(root,record);
 return {...describe(record,field),changed:true};
}

export function activate(api){
 const tool=(name,description,inputSchema,run,readOnlyHint=false)=>
  api.registerTool({name,description,inputSchema,annotations:{readOnlyHint}},(args,{root})=>run(args,root));
 tool('create_terrain_design','Create a project-local terrain recipe from a flat canvas or a seeded landform. No Minecraft save is required.',
  schema({name:{type:'string'},width:integer,depth:integer,kind:{type:'string',enum:['custom','auto',...terrainKinds]},
   seed:integer,water_y:integer,flat_base:{type:'boolean'},origin:{type:'array',items:integer,minItems:2,maxItems:2},layout,
   heightmap_path:{type:'string',description:'Local absolute path to a matching 8/16-bit grayscale PNG; copied into the initial canvas.'},min_y:number,max_y:number},
  ['name','width','depth']),createRecipe);
 tool('read_terrain_design','Read the terrain recipe or sample the predicted heights, slopes and materials by local [x,z]. Omit ID to list recipes.',
  schema({...versionArgs,samples:{type:'array',items:point,maxItems:128}}),(args,root)=>{
   if(args.design_id){
    const recipe=loadRecipe(root,args.design_id,args.revision),field=designField(root,recipe),result=describe(recipe,field);
    if(args.samples!==undefined){
     if(!Array.isArray(args.samples)||args.samples.length>128)throw Error('每次最多读取 128 个地形样点');
     result.samples=args.samples.map(sample=>{
      if(!Array.isArray(sample)||sample.length!==2||!sample.every(Number.isSafeInteger)||
       sample[0]<0||sample[0]>=field.width||sample[1]<0||sample[1]>=field.depth)throw Error('地形样点超出范围');
      const [x,z]=sample,i=z*field.width+x;
      return {local:sample,position:[x+recipe.origin[0],field.ground[i],z+recipe.origin[1]],slope:field.slopes[i],
       water_y:field.wet[i]?(field.waterLevels?.[i]??field.waterY):null,material:terrainMaterials[field.surface[i]],biome:biomeAt(field,i)};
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
  schema({...versionArgs,layer:{type:'string',enum:['surface','height','water','trees']},max_side:integer,include_image:{type:'boolean'}},['design_id']),preview,true);
 tool('prepare_terrain_tile','Freeze a terrain window as a .twterrain file. Use the returned path and origin with import_building_template in a planning-bound draft.',
  schema({...versionArgs,bounds:box,bottom_y:integer,vegetation:{type:'boolean'}},['design_id','bounds']),prepareTile);
 tool('apply_terrain_mask','Paint a full-resolution grayscale PNG mask into a canvas layer. Black preserves, white applies; categorical water/material use the 50% contour. Commits a new raster baseline.',
  schema({design_id:id,expected_revision:integer,mask_path:{type:'string'},layer:layerSchema,
   ...elevationFilter,filter:selectionSchema,value:layerValue},['design_id','expected_revision','mask_path','layer','value']),applyMask);
 tool('fill_terrain_selection','Edit all columns matching a terrain filter or flood-fill a connected region from a local start coordinate. Set dry_run:true first to count affected columns and verify bounds.',
  schema({design_id:id,expected_revision:integer,layer:layerSchema,value:layerValue,filter:selectionSchema,start:point,
   match_start:{type:'string',enum:['filter','material','biome','water']},dry_run:{type:'boolean'}},
  ['design_id','expected_revision','layer','value']),fillTerrainSelection);
 tool('list_terrain_revisions','List saved revisions of one terrain design, newest first. Use next_before_revision to continue.',
  schema({design_id:id,limit:integer,before_revision:integer},['design_id']),terrainRevisions,true);
 tool('restore_terrain_revision','Restore the contents of a saved terrain revision as a new revision in the same design. Keeps its history.',
  schema({design_id:id,expected_revision:integer,restore_revision:integer},['design_id','expected_revision','restore_revision']),restoreTerrainRevision);
 tool('generate_terrain_project','Open a terrain revision as a workbench project using its editable terrain tiles. Returns the project ID.',
  schema(versionArgs,['design_id','revision']),(args,root)=>{
   const record=loadRecipe(root,args.design_id,args.revision);
   if(!record.canvas){
    const field=initializeCanvas(generateTerrain({terrainProfile:1,...record.options}));
    record.canvas=saveCanvas(canvasFolder(root,record.design_id),field);
    record.schema=2;
    atomic(path.join(recipes(root),record.design_id,record.revision+'.json'),record);
   }
   return {complete:true,revision:record.revision};
  });
 tool('export_terrain_world','Export this fixed terrain revision to a standalone Java 1.20.1 Anvil world. Repeat until complete.',
  schema(versionArgs,['design_id','revision']),(args,root)=>{
   const record=loadRecipe(root,args.design_id,args.revision);
   return exportTerrainWorld(root,record,designField(root,record));
  });
 tool('export_terrain_heightmap','Export the ground elevation of a terrain revision as a 16-bit grayscale PNG for WorldPainter or another terrain editor. Returns the height mapping and clipped count.',
  schema({...versionArgs,bounds:box,min_y:number,max_y:number},['design_id']),exportHeightmap);
 api.registerImporter(['.twterrain'],importTile);
}
