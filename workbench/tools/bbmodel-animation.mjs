import {animationContext,compileMolang,evaluateMolang} from './molang.mjs';

const axes=['x','y','z'];
const channels=new Set(['position','rotation','scale']);
const curves=new Set(['linear','step','catmullrom','bezier']);
const zero=[0,0,0];
const finite=value=>{
 if(typeof value==='string'&&value.trim())value=Number(value);
 return Number.isFinite(value)&&Math.abs(value)<=65536?value:null;
};

export function parseAnimations(raw,nodeIds,legacy,warnings){
 if(raw===undefined)return [];
 if(!Array.isArray(raw)||raw.length>256)throw Error('模型的动画列表无效或过大');
 let total=0;
 const clips=[];
 for(const [index,clip] of raw.entries()){
  const tracks=[];
  if(!clip||typeof clip!=='object')throw Error('模型的动画定义无效');
  if(clip.anim_time_update||clip.blend_weight||clip.loop_delay||clip.start_delay){
   warnings.add('动画时间表达式与延时只保存在原文件中');
  }
  for(const [id,animator] of Object.entries(clip.animators??{})){
   if(!Array.isArray(animator?.keyframes)||!animator.keyframes.length)continue;
   if(!nodeIds.has(id)||animator.rotation_global||animator.quaternion_interpolation){
    warnings.add('部分动画轨道需要 Blockbench 的效果或骨骼求值，已跳过');
    continue;
   }
   total+=animator.keyframes.length;
   if(total>100000)throw Error('单个模型最多支持 100000 个动画关键帧');
   const selected=new Map();
   for(const frame of animator.keyframes){
    const channel=frame?.channel,time=finite(frame?.time);
    if(!channels.has(channel)||time===null||time<0||!Array.isArray(frame.data_points)||!frame.data_points.length){
     warnings.add('已跳过无效关键帧或非变换动画效果');
     continue;
    }
    const sign=axes.map((_,axis)=>legacy&&(axis===0&&channel!=='scale'||axis===1&&channel==='rotation')?-1:1);
    const point=value=>axes.map((axis,i)=>{
     const raw=value?.[axis]??(channel==='scale'?1:0),n=finite(raw);
     if(n!==null)return n*sign[i];
     try{compileMolang(raw);return {expression:raw,sign:sign[i]};}catch{return null;}
    });
    const before=point(frame.data_points[0]),after=point(frame.data_points[1]??frame.data_points[0]);
    if([...before,...after].includes(null)){
     warnings.add('已跳过包含未知 MoLang 查询、函数或语法的关键帧');
     continue;
    }
    const interpolation=curves.has(frame.interpolation)?frame.interpolation:'linear';
    const key={time,before,after,interpolation};
    if(interpolation==='bezier'){
     for(const field of ['left_time','right_time','left_value','right_value']){
      const source=frame['bezier_'+field]??zero;
      key[field]=axes.map((_,i)=>(finite(source[i])??0)*(field.endsWith('_value')?sign[i]:1));
     }
    }
    if(!selected.has(channel))selected.set(channel,new Map());
    selected.get(channel).set(time,key);
   }
   for(const [channel,keys] of selected)tracks.push({id,channel,keys:[...keys.values()].sort((a,b)=>a.time-b.time)});
  }
  if(!tracks.length)continue;
  const length=Math.max(finite(clip.length)??0,...tracks.map(track=>track.keys.at(-1).time));
  clips.push({id:String(index),name:String(clip.name||'动画 '+(index+1)).slice(0,120),
   length,loop:['loop','hold'].includes(clip.loop)?clip.loop:'once',tracks});
 }
 return clips;
}

const lerp=(a,b,t)=>a+(b-a)*t;
const cubic=(a,b,c,d,t)=>lerp(lerp(lerp(a,b,t),lerp(b,c,t),t),lerp(lerp(b,c,t),lerp(c,d,t),t),t);
const clamp=(v,min,max)=>Math.min(max,Math.max(min,v));

const component=(value,context)=>typeof value==='number'?value:(value.sign??1)*evaluateMolang(value.expression,context);
const vector=(values,context)=>values.map(value=>component(value,context));

export function sampleAnimation(keys,time,context=animationContext(time)){
 let low=0,high=keys.length;
 while(low<high){
  const mid=(low+high)>>1;
  if(keys[mid].time<=time)low=mid+1;else high=mid;
 }
 if(low===0)return vector(keys[0].before,context);
 if(low===keys.length)return vector(keys.at(-1).after,context);
 const left=keys[low-1],right=keys[low],gap=right.time-left.time,alpha=(time-left.time)/gap;
 if(left.interpolation==='step')return vector(left.after,context);
 return left.after.map((value,i)=>{
  const a=component(value,context),b=component(right.before[i],context);
  if(left.interpolation==='bezier'||right.interpolation==='bezier'){
   const t1=clamp(left.right_time?.[i]??0,0,gap),t2=clamp(gap+(right.left_time?.[i]??0),0,gap);
   let min=0,max=1;
   for(let pass=0;pass<14;pass++){
    const mid=(min+max)/2;
    if(cubic(0,t1,t2,gap,mid)<time-left.time)min=mid;else max=mid;
   }
   return cubic(a,a+(left.right_value?.[i]??0),b+(right.left_value?.[i]??0),b,(min+max)/2);
  }
  if(left.interpolation==='catmullrom'||right.interpolation==='catmullrom'){
   const previous=keys[low-2]?component(keys[low-2].after[i],context):2*a-b;
   const next=keys[low+1]?component(keys[low+1].before[i],context):2*b-a;
   return cubic(a,a+(b-previous)/6,b-(next-a)/6,b,alpha);
  }
  return lerp(a,b,alpha);
 });
}
