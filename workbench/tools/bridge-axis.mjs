// Coordinates refer to block centres in X/Z. The material measurement always
// comes from the saved world overlaid with the requested draft revision.
const pair={type:'array',items:{type:'number'},minItems:2,maxItems:2};
const layerSchema={type:'object',additionalProperties:false,required:['name','y','materials','radius'],properties:{
 name:{type:'string'},y:{type:'array',items:{type:'integer'},minItems:2,maxItems:2},
 materials:{type:'array',items:{type:'string'},minItems:1,maxItems:64},
 radius:{type:'integer',minimum:1,maximum:64},width:{type:'integer',minimum:1,maximum:63}
}};
export const bridgeAxisSchema={type:'object',additionalProperties:false,properties:{
 points:{type:'array',items:pair,minItems:2,maxItems:4096},route_plan_id:{type:'string'},
 layers:{type:'array',items:layerSchema,minItems:1,maxItems:8}
},required:['layers']};

function between(n,lo,hi){return Number.isSafeInteger(n)&&n>=lo&&n<=hi;}

export function resolveBridgeAxis(spec,planning){
 if(!spec||typeof spec!=='object'||(spec.points!==undefined)===(spec.route_plan_id!==undefined))
  throw Error('桥轴需指定规划路线 ID 或一组有序 X/Z 控点');
 let points=spec.points;
 if(spec.route_plan_id!==undefined){
  if(typeof spec.route_plan_id!=='string'||!spec.route_plan_id.trim())throw Error('缺少桥轴路线规划 ID');
  const route=planning.object(spec.route_plan_id).plan;
  if(route.type!=='route')throw Error('桥轴引用的规划必须是路线');
  points=route.points;
 }
 if(!Array.isArray(points)||!between(points.length,2,4096)||!points.every(p=>Array.isArray(p)&&p.length===2&&p.every(v=>Number.isFinite(v)&&Math.abs(v)<=30000000)))
  throw Error('桥轴需要 2–4096 个有效的规划 X/Z 控点');
 const segments=[];
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i],major=Math.abs(b[0]-a[0])>=Math.abs(b[1]-a[1])?0:1;
  const minor=1-major,delta=b[major]-a[major];
  if(delta===0)throw Error('相邻桥轴控点重合，缺少分段方向');
  segments.push({a,b,major,minor,delta,first:Math.round(Math.min(a[major],b[major])),last:Math.round(Math.max(a[major],b[major]))});
 }
 const layers=spec.layers;
 if(!Array.isArray(layers)||!between(layers.length,1,8))throw Error('桥轴需指定 1–8 个实测构件');
 let cost=0;
 for(const layer of layers){
  if(!layer||typeof layer.name!=='string'||!layer.name.trim()||!Array.isArray(layer.y)||layer.y.length!==2||
     !between(layer.y[0],-64,319)||!between(layer.y[1],layer.y[0],319)||!between(layer.radius,1,64)||
     !Array.isArray(layer.materials)||!between(layer.materials.length,1,64)||!layer.materials.every(s=>typeof s==='string'&&/^minecraft:[a-z0-9_]+$/.test(s)))
   throw Error('桥轴构件需要名称、合法的 Y 范围、原版方块 ID 和横向检查半径');
  if((segments.length>1||layer.width!==undefined)&&!between(layer.width,1,Math.min(63,2*layer.radius-1)))throw Error('折点处需要小于检查带宽的构件宽度');
  cost+=segments.reduce((n,s)=>n+s.last-s.first+1,0)*(2*layer.radius+1)*(layer.y[1]-layer.y[0]+1);
  if(segments.length>1)cost+=(segments.length-1)*layer.width**2;
 }
 if(cost>2000000)throw Error('桥轴检查超过 200 万个采样格，请缩小高度或横向范围');
 return {points,segments,layers};
}

const transverse=(s,k)=>s.a[s.minor]+Math.max(0,Math.min(1,(k-s.a[s.major])/s.delta))*(s.b[s.minor]-s.a[s.minor]);
const coords=(s,k,t)=>s.major===0?[k,t]:[t,k];

// At a bend a transverse cut can run along the next span. Compare that
// part to the union of planned strips and the square landing at the vertex.
function bendFootprint(segments,points,width){
 const cells=new Set();
 for(const s of segments)for(let k=s.first;k<=s.last;k++){
  const lo=Math.round(transverse(s,k)-(width-1)/2);
  for(let t=lo;t<lo+width;t++)cells.add(coords(s,k,t).join(','));
 }
 for(const [x,z] of points.slice(1,-1)){
  const left=Math.round(x-(width-1)/2),top=Math.round(z-(width-1)/2);
  for(let i=0;i<width;i++)for(let j=0;j<width;j++)cells.add([left+i,top+j].join(','));
 }
 return cells;
}

export function reviewBridgeAxis(axis,readState,report){
 const summary={points:axis.points,sections:0,errors:0,unknown:0};
 for(const layer of axis.layers){
  const materials=new Set(layer.materials),[bottom,top]=layer.y,r=layer.radius;
  const footprint=axis.segments.length>1?bendFootprint(axis.segments,axis.points,layer.width):null;
  for(const [i,s] of axis.segments.entries())for(let k=s.first;k<=s.last;k++){
   summary.sections++;
   const center=transverse(s,k),mid=Math.round(center),[cx,cz]=coords(s,k,mid);
   const position=[cx,bottom,cz],prefix=layer.name+' 第 '+(i+1)+' 段';
   let highest=bottom-1,missing=false,hits=[];
   const occupied=new Set();
   for(let t=mid-r;t<=mid+r;t++){
    const [x,z]=coords(s,k,t);
    for(let y=top;y>=bottom;y--){
     const state=readState(x,y,z);
     if(!state){missing=true;break;}
     if(!materials.has(state.split('[')[0]))continue;
     occupied.add(t);
     if(y>highest){highest=y;hits=[];}
     if(y===highest)hits.push(t);
     break;
    }
   }
   const fail=message=>{summary.errors++;report('error','bridge_axis',position,prefix+' · '+message);};
   if(missing){summary.unknown++;report('unknown','bridge_axis',position,prefix+' · 断面方块未知');continue;}
   if(!hits.length){fail('未找到指定构件');continue;}
   position[1]=highest;
   if(footprint){
    const expected=[];
    for(let t=mid-r;t<=mid+r;t++)if(footprint.has(coords(s,k,t).join(',')))expected.push(t);
    const lo=Math.round(center-(layer.width-1)/2);
    const compound=expected.length!==layer.width||expected.some((v,j)=>v!==lo+j);
    if(compound){
     if(expected.length!==hits.length||expected.some((v,j)=>v!==hits[j]))fail('实测断面与规划分段及折点轮廓不符');
     continue;
    }
   }
   const first=hits[0],last=hits.at(-1),measured=(first+last)/2,dimension=s.minor===0?'X':'Z';
   if(first===mid-r||last===mid+r){summary.unknown++;report('unknown','bridge_axis',position,prefix+' · 构件触及采样边缘，请扩大半径');continue;}
   if(last-first+1!==hits.length){
    // Upturned eaves can share the high point while the middle of the
    // same roof sits lower. Require a symmetric crest over a covered centre.
    const symmetric=hits.every((v,j)=>v+hits[hits.length-1-j]===first+last);
    if(!symmetric||!occupied.has(Math.floor(measured))||!occupied.has(Math.ceil(measured))){
     fail('断面中心缺少构件或高点未成对');continue;
    }
   }
   // Horizontal/vertical axes are exact, inclined axes are rasterised to the nearest block.
   const tolerance=s.a[s.minor]===s.b[s.minor]?Math.abs(center-Math.round(center*2)/2):0.5;
   if(Math.abs(measured-center)>tolerance+1e-8)fail(dimension+' 规划中心 '+Number(center.toFixed(3))+'，实测 '+measured+'，偏移 '+Number((measured-center).toFixed(3))+' 格');
  }
 }
 return summary;
}
