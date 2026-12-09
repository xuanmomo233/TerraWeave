import {planBounds} from './planning-core.mjs';

// Rasterize each polygon at block-column centres, including concave outlines.
function coverage(plan){
 const rows=new Map();
 return (x,z)=>{
  if(!rows.has(z)){
   const cuts=[],points=plan.points;
   for(let i=0,j=points.length-1;i<points.length;j=i++){
    const [ax,az]=points[j],[bx,bz]=points[i],y=z+.5;
    if((az>y)!==(bz>y))cuts.push(ax+(y-az)*(bx-ax)/(bz-az));
   }
   rows.set(z,cuts.sort((a,b)=>a-b));
  }
  const cuts=rows.get(z);
  for(let i=0;i<cuts.length;i+=2)if(x+.5>=cuts[i]&&x+.5<cuts[i+1])return true;
  return false;
 };
}

// A diagonal or fractional boundary can cut a footprint without crossing
// the centre of any occupied block. Test it against the open rectangle.
function boundaryCrossing(points){
 const edges=points.map((p,i)=>[p,points[(i+1)%points.length]]).filter(([[x,z],[X,Z]])=>
  !(x===X&&Number.isInteger(x)||z===Z&&Number.isInteger(z)));
 return (x,z,w,d)=>edges.some(([[a,b],[c,e]])=>{
  let lo=0,hi=1;
  for(const [start,delta,min,max] of [[a,c-a,x,x+w],[b,e-b,z,z+d]]){
   if(delta===0){if(start<=min||start>=max)return false;continue;}
   const u=(min-start)/delta,v=(max-start)/delta;
   lo=Math.max(lo,Math.min(u,v));hi=Math.min(hi,Math.max(u,v));
  }
  return lo<hi;
 });
}

export function terrainColumn(chunk,x,z){
 if(!chunk)return null;
 const top=chunk.surface(x,z);
 if(!top||top.empty)return top;
 let tree=false,water=false;
 for(let y=top.y;y>=-64;y--){
  const state=chunk.block(x,y,z);
  if(!state)return null;
  const id=state.split('[')[0].slice(10);
  if(/^(water|bubble_column|seagrass|tall_seagrass|kelp|kelp_plant)$/.test(id)){water=true;continue;}
  if(/(_leaves|_log|_wood)$/.test(id)||/^(vine|bamboo)$/.test(id)){tree=true;continue;}
  if(/^(air|cave_air|void_air|snow|short_grass|grass|tall_grass|fern|large_fern|dead_bush|dandelion|poppy|blue_orchid|allium|azure_bluet|oxeye_daisy|cornflower|lily_of_the_valley|wither_rose|pink_petals|sunflower|lilac|rose_bush|peony|[a-z]+_tulip)$/.test(id))continue;
  if(/^(lava|powder_snow)$/.test(id)||/(_planks|_stairs|_slab|_bricks|_glass|_concrete|_wool|_door|_fence|_wall|_bed)$/.test(id)||/^(bricks|glass|chest|barrel)$/.test(id))return {blocked:true};
  return {y,water,tree};
 }
 return {empty:true};
}

export function recommendSites(plan,options,column,exclusions=[]){
 const {width,depth,rotate=true,allow_water=false}=options;
 if(plan.type!=='area'||![width,depth].every(v=>Number.isInteger(v)&&v>=1&&v<=128))throw Error('请选择区域规划，占地宽深均需为 1–128 格');
 const footprint=width*depth,inside=coverage(plan),protectedAreas=exclusions.map(coverage);
 const crossesBoundary=boundaryCrossing(plan.points),protectedEdges=exclusions.map(p=>boundaryCrossing(p.points));
 const [x0,z0,x1,z1]=planBounds(plan).map((v,i)=>i<2?Math.ceil(v-.5):Math.floor(v-.5));
 const directions=[[width,depth,0]];
 if(rotate&&width!==depth)directions.push([depth,width,90]);
 const spanX=x1-x0+1,spanZ=z1-z0+1,budget=Math.min(32768,Math.floor(2500000/footprint));
 const stride=Math.max(1,Math.ceil(Math.sqrt(spanX*spanZ*directions.length/budget)),Math.ceil(Math.max(spanX,spanZ)*directions.length/budget));
 const cache=new Map(),ranked=[],rejected={outside:0,protected:0,unknown:0,empty:0,blocked:0,water:0,height:0};
 function assess(x,z,w,d,rotation){
  if(crossesBoundary(x,z,w,d))return 'outside';
  if(protectedEdges.some(test=>test(x,z,w,d)))return 'protected';
  const heights=[];let water=0,trees=0;
  for(let dz=0;dz<d;dz++)for(let dx=0;dx<w;dx++){
   const xx=x+dx,zz=z+dz;
   if(!inside(xx,zz))return 'outside';
   if(protectedAreas.some(test=>test(xx,zz)))return 'protected';
   const key=xx+','+zz;
   if(!cache.has(key))cache.set(key,column(xx,zz));
   const c=cache.get(key);
   if(!c)return 'unknown';
   if(c.empty)return 'empty';
   if(c.blocked)return 'blocked';
   if(c.water&&!allow_water)return 'water';
   water+=Number(!!c.water);trees+=Number(!!c.tree);heights.push(c.y);
  }
  heights.sort((a,b)=>a-b);
  const y=heights[Math.floor(heights.length/2)];
  if(plan.min_y!=null&&y<plan.min_y||plan.max_y!=null&&y>plan.max_y)return 'height';
  let cut=0,fill=0;
  for(const h of heights){cut+=Math.max(0,h-y);fill+=Math.max(0,y-h);}
  ranked.push({bounds:[x,z,x+w-1,z+d-1],rotation,pad_y:y,cut,fill,water_columns:water,vegetated_columns:trees,score:cut+fill+4*water+trees,
   ground_y_range:[heights[0],heights.at(-1)],surveyed_columns:heights.length});
 }
 for(const [w,d,rotation] of directions){
  const endX=x1-w+1,endZ=z1-d+1;
  for(let z=z0;z<=endZ;z=Math.min(z+stride,endZ)) {
   for(let x=x0;x<=endX;x=Math.min(x+stride,endX)){
    const reason=assess(x,z,w,d,rotation);
    if(reason)rejected[reason]++;
    if(x===endX)break;
   }
   if(z===endZ)break;
  }
 }
 ranked.sort((a,b)=>a.score-b.score);
 const candidates=[];
 for(const site of ranked){
  const [x,z,X,Z]=site.bounds;
  if(candidates.some(({bounds:b})=>x<=b[2]&&X>=b[0]&&z<=b[3]&&Z>=b[1]))continue;
  candidates.push(site);
  if(candidates.length===5)break;
 }
 return {candidates,rejected,stride,examined:ranked.length+Object.values(rejected).reduce((a,b)=>a+b,0)};
}
