import {inVoxelBounds,maxVoxelStroke,voxelEditPosition,voxelStrokeNeedsSamples} from './voxel-edit.js';

export function createVoxelStroke({canvas,hit,canContinue,options,commit,draw,report}){
 let current,frame=0;

 function addPoint(stroke,hit){
  if(!hit||stroke.brush.erase&&hit.source==='construction_grid')return;
  const point=voxelEditPosition(hit,stroke.brush.erase,stroke.replace);
  if(stroke.brush.bounds&&!inVoxelBounds(point,stroke.brush.bounds)){
   stroke.outside=true;
   return;
  }
  stroke.points.set(point.join(','),point);
 }

 function updateFeedback(stroke){
  const count=stroke.points.size;
  if(stroke.shownCount===count)return;
  stroke.shownCount=count;
  draw();
  const action=stroke.brush.erase?'擦除':'绘制';
  if(count===maxVoxelStroke)report('一笔已选中 '+count+' 格 · 松手保存后继续');
  else report(action+' · '+count+' 格 · 松手保存');
 }

 function takeStroke(){
  const stroke=current;
  current=null;
  if(frame){cancelAnimationFrame(frame);frame=0;}
  if(stroke&&canvas.hasPointerCapture(stroke.pointerId))canvas.releasePointerCapture(stroke.pointerId);
  draw();
  return stroke;
 }

 function finish(){
  const stroke=takeStroke();
  if(stroke.points.size)commit(stroke.brush,[...stroke.points.values()]);
  else report(stroke.outside?'目标方块超出当前范围':'没有选中可编辑的方块');
 }

 function sample(stroke){
  if(!stroke.segments.length){
   const end=stroke.inputs.shift();
   end.hit=hit(end);
   stroke.segments.push([stroke.anchor,end]);
   stroke.anchor=end;
  }
  const [first,last]=stroke.segments.pop();
  if(voxelStrokeNeedsSamples(first,last)){
   const midpoint={clientX:(first.clientX+last.clientX)/2,clientY:(first.clientY+last.clientY)/2};
   midpoint.hit=hit(midpoint);
   stroke.segments.push([midpoint,last],[first,midpoint]);
  }else addPoint(stroke,last.hit);
 }

 function hasSamples(stroke){
  return stroke.points.size<maxVoxelStroke&&(stroke.inputs.length>0||stroke.segments.length>0);
 }

 function advance(){
  frame=0;
  const stroke=current;
  if(!stroke)return;
  if(!canContinue(stroke.brush)){takeStroke();return;}
  const deadline=performance.now()+7;
  while(hasSamples(stroke)&&performance.now()<deadline)sample(stroke);
  if(stroke.points.size===maxVoxelStroke){stroke.inputs.length=0;stroke.segments.length=0;}
  updateFeedback(stroke);
  if(hasSamples(stroke))schedule();
  else if(stroke.released)finish();
 }

 function schedule(){if(!frame)frame=requestAnimationFrame(advance);}

 function append(stroke,event){
  if(stroke.points.size===maxVoxelStroke)return;
  const inputs=event.getCoalescedEvents?.()??[];
  for(const {clientX,clientY} of [...inputs,event]){
   if(stroke.latest.clientX===clientX&&stroke.latest.clientY===clientY)continue;
   stroke.latest={clientX,clientY};stroke.inputs.push(stroke.latest);
  }
 }

 return {
  get active(){return !!current;},
  get preview(){return current;},
  begin(event,firstHit,erase){
   if(current)return;
   const brush=options(erase);
   if(!brush)return;
   const first={clientX:event.clientX,clientY:event.clientY,hit:firstHit};
   const stroke={brush,pointerId:event.pointerId,replace:event.shiftKey,points:new Map(),inputs:[],segments:[],anchor:first,latest:first};
   addPoint(stroke,firstHit);
   current=stroke;
   canvas.setPointerCapture(event.pointerId);
   updateFeedback(stroke);
  },
  move(event){
   const stroke=current;
   if(!stroke)return false;
   if(!stroke.released&&stroke.pointerId===event.pointerId){
    if(event.buttons&1){append(stroke,event);if(hasSamples(stroke))schedule();}
    else takeStroke();
   }
   return true;
  },
  release(event){
   const stroke=current;
   if(!stroke||stroke.pointerId!==event.pointerId||event.button!==0)return false;
   append(stroke,event);
   stroke.released=true;
   if(canvas.hasPointerCapture(event.pointerId))canvas.releasePointerCapture(event.pointerId);
   if(!canContinue(stroke.brush))takeStroke();
   else if(hasSamples(stroke))schedule();
   else finish();
   return true;
  },
  interrupt(event){
   if(current&&!current.released&&current.pointerId===event.pointerId)takeStroke();
  },
  cancel(announce=false){
   if(!current)return false;
   takeStroke();
   if(announce)report('已取消这一笔');
   return true;
  },
 };
}
