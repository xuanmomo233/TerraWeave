const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
export const terrainBiomes=['auto','plains','forest','birch_forest','taiga','jungle','desert','savanna','meadow','swamp','mangrove_swamp','river','beach','ocean','deep_ocean','snowy_plains','stony_peaks'];
const valueTypes={raise:'amount',level:'height',smooth:'strength',material:'material',trees:'density',water:'height',biome:'biome'};
const surfaceBrushes=new Set(['material','trees']);
const inside=(value,low,high)=>Number.isFinite(value)&&value>=low&&value<=high;

export function terrainStrokes(strokes,width,depth,materials,localWater=false){
 if(!Array.isArray(strokes)||strokes.length>128)throw Error('地形配方最多保存 128 个笔划');
 return strokes.map(stroke=>{
  if(!stroke||!Object.hasOwn(valueTypes,stroke.kind)||['water','biome'].includes(stroke.kind)&&!localWater)throw Error('未知地形笔刷');
  const {kind,points,shape='stroke',radius=shape==='polygon'?0:4,
   feather=shape==='polygon'?0:Math.min(radius,4),min_y,max_y}=stroke;
  const parameter=valueTypes[kind],value=stroke[parameter];
  if(!['stroke','polygon'].includes(shape)||!Array.isArray(points)||points.length<(shape==='polygon'?3:1)||points.length>48||
    points.some(point=>!Array.isArray(point)||point.length!==2||!inside(point[0],0,width-1)||!inside(point[1],0,depth-1))||
    !inside(radius,shape==='polygon'?0:1,256)||!inside(feather,0,shape==='polygon'?128:radius))
   throw Error('地形笔划需要有效的地图本地坐标、半径和羽化距离');
  const allowed={raise:()=>inside(value,-96,96),level:()=>inside(value,-64,298),smooth:()=>inside(value,0,1),
   material:()=>materials.includes(value),trees:()=>inside(value,0,2),water:()=>Number.isInteger(value)&&inside(value,-65,319),
   biome:()=>terrainBiomes.includes(value)};
  if(!allowed[kind]()||!surfaceBrushes.has(kind)&&(min_y!==undefined||max_y!==undefined)||
   min_y!==undefined&&!inside(min_y,-64,298)||max_y!==undefined&&!inside(max_y,-64,298)||
   (min_y??-64)>(max_y??298))throw Error('地形笔刷参数无效');
  return {kind,shape,points,radius,feather,[parameter]:value,min_y,max_y};
 });
}

function segmentDistance(x,z,[ax,az],[bx,bz]){
 const dx=bx-ax,dz=bz-az,len=dx*dx+dz*dz;
 const t=len?clamp(((x-ax)*dx+(z-az)*dz)/len,0,1):0;
 return Math.hypot(x-ax-t*dx,z-az-t*dz);
}

export function brushCells(field,brush,apply){
 const {width,depth}=field,{points,shape,radius,feather}=brush;
 const polygon=shape==='polygon',ends=polygon?[...points,points[0]]:points;
 const reach=polygon?feather:radius;
 const xs=points.map(point=>point[0]),zs=points.map(point=>point[1]);
 const minX=Math.max(0,Math.floor(Math.min(...xs)-reach)),maxX=Math.min(width-1,Math.ceil(Math.max(...xs)+reach));
 const minZ=Math.max(0,Math.floor(Math.min(...zs)-reach)),maxZ=Math.min(depth-1,Math.ceil(Math.max(...zs)+reach));
 for(let z=minZ;z<=maxZ;z++)for(let x=minX;x<=maxX;x++){
  let distance=ends.length===1?Math.hypot(x-xs[0],z-zs[0]):Infinity,contained=false;
  for(let n=1;n<ends.length;n++){
   const a=ends[n-1],b=ends[n];
   if(polygon&&(a[1]>z)!==(b[1]>z)&&x<(b[0]-a[0])*(z-a[1])/(b[1]-a[1])+a[0])contained=!contained;
   distance=Math.min(distance,segmentDistance(x,z,a,b));
  }
  const weight=polygon&&contained?1:distance>reach?0:feather?clamp((reach-distance)/feather,0,1):1;
  if(weight)apply(z*width+x,weight*weight*(3-2*weight),x,z);
 }
}

export function sculptTerrain(field,brushes){
 const {elevation,width,depth}=field;
 for(const brush of brushes){
  if(brush.kind==='raise'||brush.kind==='level'){
   brushCells(field,brush,(i,weight)=>{
    const height=brush.kind==='raise'?elevation[i]+brush.amount:brush.height;
    elevation[i]=clamp(elevation[i]+(height-elevation[i])*weight,-64,298);
   });
  }else if(brush.kind==='smooth'){
   const base=elevation.slice();
   brushCells(field,brush,(i,weight,x,z)=>{
    const around=[base[i],base[z*width+Math.max(0,x-1)],base[z*width+Math.min(width-1,x+1)],
     base[Math.max(0,z-1)*width+x],base[Math.min(depth-1,z+1)*width+x]];
    elevation[i]+=(around.reduce((total,value)=>total+value,0)/around.length-base[i])*weight*brush.strength;
   });
  }
 }
}

export function paintTerrain(field,brushes,materials){
 for(const brush of brushes){
  if(!surfaceBrushes.has(brush.kind))continue;
  if(brush.kind==='trees'&&!field.treeDensity)field.treeDensity=new Float32Array(field.surface.length).fill(1);
  const material=materials.indexOf(brush.material);
  brushCells(field,brush,(i,weight)=>{
   if(field.ground[i]<(brush.min_y??-64)||field.ground[i]>(brush.max_y??298))return;
   if(brush.kind==='material'){
    if(weight>=0.5)field.surface[i]=material;
   }else field.treeDensity[i]+=(brush.density-field.treeDensity[i])*weight;
  });
 }
}
