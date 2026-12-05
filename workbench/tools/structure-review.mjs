import {fullCubeOccluder} from './world-models.mjs';

const types=new Set(['level','half_step','support']);
const validPoint=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isSafeInteger)&&
 Math.abs(p[0])<=30000000&&Math.abs(p[2])<=30000000&&p[1]>=-64&&p[1]<=319;
const air=/^minecraft:(?:air|cave_air|void_air)$/;

export function reviewPositions(checks){
 if(!Array.isArray(checks)||!checks.length||checks.length>256)throw Error('请提供 1 至 256 处指定接缝');
 for(const c of checks){
  if(!c||!types.has(c.kind)||!validPoint(c.a)||!validPoint(c.b))throw Error('检查类型或坐标无效');
  const [dx,dy,dz]=c.b.map((n,i)=>n-c.a[i]);
  if(c.kind==='support'?dx||dz||dy!==1:Math.abs(dx)+Math.abs(dz)!==1||Math.abs(dy)>1){
   throw Error('承托检查按下、上顺序指定同列相邻格，踏面检查指定相邻水平列');
  }
 }
 return [...new Set(checks.flatMap(({a,b})=>[a.join(','),b.join(',')]))];
}

function shape(state,y,version,kind){
 if(typeof state!=='string')return {state:null,kind:'unknown'};
 if(air.test(state))return {state,kind:'air'};
 const id=state.split('[')[0];
 // The visible centre post reaches both block faces. Keep its collision
 // height out of the walking-surface checks.
 if(kind==='support'&&id.endsWith('_fence'))return {state,kind:'fence_post',bottom:y,top:y+1};
 if(id.endsWith('_slab')){
  const type=/(?:\[|,)type=(bottom|top|double)(?=,|\])/.exec(state)?.[1];
  if(type==='bottom')return {state,kind:'slab',bottom:y,top:y+.5};
  if(type==='top')return {state,kind:'slab',bottom:y+.5,top:y+1};
  if(type==='double')return {state,kind:'slab',bottom:y,top:y+1};
  return {state,kind:'unknown'};
 }
 return fullCubeOccluder(state,version)?{state,kind:'cube',bottom:y,top:y+1}:{state,kind:'unknown'};
}

export function reviewJunctions(checks,read,version){
 const findings=checks.map(({kind,a,b})=>{
  const first=shape(read(a.join(',')),a[1],version,kind),second=shape(read(b.join(',')),b[1],version,kind);
  const result={kind,a:{position:a,...first},b:{position:b,...second}};
  if(first.kind==='unknown'||second.kind==='unknown')return {...result,status:'unknown',message:'区块未知或方块形状未确认'};
  if(first.kind==='air'||second.kind==='air')return {...result,status:'fail',message:'指定构件位置为空气'};
  const actual=kind==='support'?second.bottom-first.top:second.top-first.top;
  const pass=kind==='half_step'?Math.abs(actual)===.5:actual===0;
  const message=pass?'符合指定的接法':kind==='support'?'承托面未接触':kind==='level'?'踏面未齐平':'踏面高差不是半格';
  return {...result,status:pass?'pass':'fail',actual,message};
 });
 return {passed:findings.every(item=>item.status==='pass'),findings};
}
