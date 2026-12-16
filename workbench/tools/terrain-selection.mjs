import {biomeAt} from './terrain-canvas.mjs';
import {terrainBiomes} from './terrain-brushes.mjs';
import {terrainMaterials} from './terrain-generator.mjs';

const ranges={raise:[-362,362],level:[-64,298],water:[-65,319],trees:[0,2]};
const layers={raise:'elevation',level:'elevation',trees:'treeDensity',water:'waterLevels',
 material:'surface',biome:'biomeOverride'};
const listFields={materials:terrainMaterials,exclude_materials:terrainMaterials,
 biomes:terrainBiomes,exclude_biomes:terrainBiomes};
const materialIndex=material=>terrainMaterials.indexOf(material);

export function terrainColumnEditor(field,layer,value){
 if(!Object.hasOwn(layers,layer))throw Error('地形目标图层无效');
 const array=field[layers[layer]];
 let nextValue=value;
 if(layer==='material'||layer==='biome'){
  nextValue=(layer==='material'?terrainMaterials:terrainBiomes).indexOf(value);
  if(nextValue<0)throw Error('地形材质或群系无效');
 }else{
  const [min,max]=ranges[layer];
  if(!Number.isFinite(value)||value<min||value>max||layer==='water'&&!Number.isInteger(value))
   throw Error('地形图层的数值超出范围');
 }
 return (i,weight,apply)=>{
  const before=array[i];
  let after;
  if(layer==='raise')after=Math.fround(Math.max(-64,Math.min(298,before+weight*value)));
  else if(layer==='level'||layer==='trees')after=Math.fround(before+weight*(value-before));
  else after=weight>=.5?nextValue:before;
  if(after===before)return false;
  if(apply)array[i]=after;
  return true;
 };
}

export function terrainColumnFilter(field,filter={}){
 if(!filter||typeof filter!=='object'||Array.isArray(filter))throw Error('地形筛选须为对象');
 const {width,depth}=field;
 const {bounds=[0,0,width-1,depth-1],min_y=-64,max_y=319,min_slope=0,max_slope=90,water='any'}=filter;
 if(!Array.isArray(bounds)||bounds.length!==4||!bounds.every(Number.isSafeInteger)||
    bounds[0]<0||bounds[1]<0||bounds[2]>=width||bounds[3]>=depth||bounds[0]>bounds[2]||bounds[1]>bounds[3])
  throw Error('筛选边界须为画布内的 [最小X, 最小Z, 最大X, 最大Z]');
 if(![min_y,max_y,min_slope,max_slope].every(Number.isFinite)||min_y>max_y||
    min_slope<0||max_slope>90||min_slope>max_slope||!['any','wet','dry'].includes(water))
  throw Error('无效的高程、坡度或干湿筛选');
 const lists={};
 for(const [name,allowed] of Object.entries(listFields)){
  const values=filter[name];
  if(values===undefined)continue;
  if(!Array.isArray(values)||!values.length||values.some(value=>!allowed.includes(value)))throw Error('无效的材质或群系筛选');
  lists[name]=new Set(values);
 }
 const [x0,z0,x1,z1]=bounds;
 const predicate=i=>{
  const y=field.ground[i];
  if(y<min_y||y>max_y||water!=='any'&&!!field.wet[i]!==(water==='wet'))return false;
  if(min_slope>0||max_slope<90){
   const degrees=Math.atan(field.slopes[i])*180/Math.PI;
   if(degrees<min_slope||degrees>max_slope)return false;
  }
  const material=terrainMaterials[field.surface[i]];
  if(lists.materials&&!lists.materials.has(material)||lists.exclude_materials?.has(material))return false;
  if(lists.biomes||lists.exclude_biomes){
   const biome=biomeAt(field,i);
   if(lists.biomes&&!lists.biomes.has(biome)||lists.exclude_biomes?.has(biome))return false;
  }
  return true;
 };
 const includes=(x,z)=>x0<=x&&x<=x1&&z0<=z&&z<=z1;
 return {bounds,predicate,includes};
}

export function terrainSelection(field,selection,{
 start,match_start='filter',
}={},visit){
 const {width,depth}=field,{predicate,includes,bounds:[x0,z0,x1,z1]}=selection;
 if(start===undefined){
  if(match_start!=='filter')throw Error('按起点条件填充需要 start 坐标');
  for(let z=z0;z<=z1;z++)for(let x=x0;x<=x1;x++){
   const i=z*width+x;
   if(predicate(i))visit(i,x,z);
  }
  return;
 }
 if(!Array.isArray(start)||start.length!==2||!start.every(Number.isSafeInteger)||!includes(...start))
  throw Error('填充起点须为筛选范围内的 [x,z] 整数坐标');
 const seed=start[1]*width+start[0];
 if(!predicate(seed))return;
 let match;
 switch(match_start){
  case 'filter':match=()=>true;break;
  case 'material':{
   const material=field.surface[seed];
   match=i=>field.surface[i]===material;break;
  }
  case 'biome':{
   const biome=biomeAt(field,seed);
   match=i=>biomeAt(field,i)===biome;break;
  }
  case 'water':{
   const wet=field.wet[seed];
   match=i=>field.wet[i]===wet;break;
  }
  default:throw Error('未知的填充起点匹配条件');
 }
 const queue=new Int32Array((x1-x0+1)*(z1-z0+1)),seen=new Uint8Array(width*depth);
 let tail=0;
 const enqueue=i=>{
  if(seen[i])return;
  seen[i]=1;
  if(predicate(i)&&match(i))queue[tail++]=i;
 };
 enqueue(seed);
 // Collect from the unchanged raster so a repaint cannot alter connectivity mid-fill.
 for(let head=0;head<tail;head++){
  const i=queue[head],x=i%width,z=Math.floor(i/width);
  if(x>x0)enqueue(i-1);
  if(x<x1)enqueue(i+1);
  if(z>z0)enqueue(i-width);
  if(z<z1)enqueue(i+width);
 }
 for(let i=0;i<tail;i++){
  const cell=queue[i];
  visit(cell,cell%width,Math.floor(cell/width));
 }
}
