import {Euler,MathUtils,Object3D,Scene,Vector3} from 'three';
import {TransformControls} from 'three/addons/controls/TransformControls.js';

const $=id=>document.getElementById(id);

export function mountModelTransform({camera,canvas,preview,save,remove,confirmRemove,draw,dragChanged,finished}){
 const panel=$('model-transform-panel'),status=$('model-transform-state'),message=$('model-transform-error');
 const saveButton=$('model-transform-save'),cancelButton=$('model-transform-cancel');
 const deleteButton=$('model-transform-delete');
 const modes=[...panel.querySelectorAll('[data-model-transform]')];
 const overlay=new Scene(),pivot=new Object3D(),angles=new Euler(0,0,0,'YXZ');
 const gizmo=new TransformControls(camera,canvas);
 gizmo.enabled=false;gizmo.size=1.1;
 overlay.add(pivot,gizmo.getHelper());
 let session,operation;

 function syncControls(){
  const dragging=gizmo.dragging;
  for(const button of modes){
   button.disabled=!!operation||dragging;
   button.setAttribute('aria-pressed',String(button.dataset.modelTransform===gizmo.mode));
  }
  saveButton.disabled=!!operation||dragging||!session?.changed;
  cancelButton.disabled=!!operation;
  deleteButton.disabled=!!operation||dragging;
  status.textContent=operation==='deleted'?'正在删除…':operation?'正在保存…':session?.changed?'未保存':'';
 }
 function mode(value){
  gizmo.axis=null;
  gizmo.showX=gizmo.showZ=value!=='rotate';
  gizmo.showXY=gizmo.showXZ=gizmo.showYZ=value==='translate';
  gizmo.showXYZE=value==='translate';
  gizmo.setMode(value);
  syncControls();
  draw();
 }
 for(const button of modes)button.onclick=()=>mode(button.dataset.modelTransform);

 gizmo.addEventListener('change',draw);
 gizmo.addEventListener('dragging-changed',()=>{dragChanged(gizmo.dragging);syncControls();});
 gizmo.addEventListener('objectChange',()=>{
  if(!session||operation)return;
  if(gizmo.mode==='scale'){
   const axis=gizmo.axis==='Y'?'y':gizmo.axis==='Z'?'z':'x';
   const scale=pivot.scale[axis];
   pivot.scale.setScalar(Number.isFinite(scale)?MathUtils.clamp(scale,.01,256):session.draft.scale);
  }
  const scale=pivot.scale.x;
  const yaw=MathUtils.euclideanModulo(-MathUtils.radToDeg(angles.setFromQuaternion(pivot.quaternion).y),360);
  const offset=session.localCenter.clone().multiplyScalar(scale).applyQuaternion(pivot.quaternion);
  const position=pivot.position.clone().add(session.origin).sub(offset).toArray();
  if(!position.every(Number.isFinite))return;
  const initial=session.placement;
  session.draft={...initial,position,yaw,scale};
  const rotation=MathUtils.euclideanModulo(yaw-initial.yaw+180,360)-180;
  session.changed=Math.abs(rotation)>1e-8||Math.abs(scale-initial.scale)>1e-8||position.some((n,i)=>Math.abs(n-initial.position[i])>1e-8);
  preview(session.changed?session.draft:null);
  message.hidden=true;
  syncControls();
 });

 function close(reason){
  if(!session)return;
  const old=session;session=undefined;
  if(gizmo.dragging)gizmo.pointerUp(null);
  gizmo.enabled=false;gizmo.detach();panel.hidden=true;
  preview(null);
  if(reason==='saved')finished('已保存摆件');
  else if(reason==='deleted')finished('已删除摆件');
  else if(old.changed)finished('已取消未保存的摆件调整');
  draw();
 }
 async function apply(edit,reason,mutation){
  if(session!==edit||operation||gizmo.dragging)return;
  operation=reason;gizmo.enabled=false;message.hidden=true;syncControls();
  try{
   await mutation();
   if(session===edit)close(reason);
  }catch(error){
   if(session===edit){message.textContent=String(error.message??error);message.hidden=false;}
  }finally{
   operation=undefined;gizmo.enabled=!!session;syncControls();
  }
 }
 function commit(){
  const edit=session;
  if(edit?.changed)return apply(edit,'saved',()=>save(edit.draft,edit.placement));
 }
 saveButton.onclick=()=>void commit();
 cancelButton.onclick=()=>{if(!operation)close();};
 deleteButton.onclick=()=>{
  const edit=session;
  if(edit&&!operation&&!gizmo.dragging)confirmRemove(edit.label,()=>apply(edit,'deleted',()=>remove(edit.placement)));
 };

 function cancelDrag(event){
  if(!gizmo.dragging)return;
  if(canvas.hasPointerCapture(event.pointerId))canvas.releasePointerCapture(event.pointerId);
  gizmo.pointerUp(null);
 }
 canvas.addEventListener('pointercancel',cancelDrag);
 canvas.addEventListener('lostpointercapture',cancelDrag);
 document.addEventListener('keydown',event=>{
  if(!session||event.defaultPrevented||document.querySelector('dialog[open]'))return;
  const esc=event.key==='Escape',saveKey=(event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s';
  if(!esc&&!saveKey)return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if(esc&&!operation)close();
  if(saveKey)void commit();
 },true);

 return {
  get active(){return !!session;},
  get dragging(){return gizmo.dragging;},
  get saving(){return !!operation;},
  get focusSphere(){return session&&{center:pivot.position.clone().add(session.origin),radius:session.radius*pivot.scale.x};},
  begin(placement,label,sphere,origin,key){
   close();
   const sceneOrigin=new Vector3(...origin),worldCenter=sphere.center.clone();
   pivot.position.copy(worldCenter).sub(sceneOrigin);
   pivot.rotation.set(0,-MathUtils.degToRad(placement.yaw),0);
   pivot.scale.setScalar(placement.scale);
   const localCenter=worldCenter.sub(new Vector3(...placement.position)).applyQuaternion(pivot.quaternion.clone().invert()).divideScalar(placement.scale);
   session={key,label,origin:sceneOrigin,localCenter,radius:sphere.radius/placement.scale,placement,draft:placement,changed:false};
   $('model-transform-name').textContent=label;
   message.hidden=true;panel.hidden=false;
   gizmo.attach(pivot);gizmo.enabled=true;mode('translate');
  },
  syncView(key,origin){
   if(!session)return;
   if(session.key!==key){close();return;}
   if(!origin.every((value,i)=>value===session.origin.getComponent(i))){
    if(gizmo.dragging)gizmo.pointerUp(null);
    pivot.position.add(session.origin).sub(new Vector3(...origin));
    session.origin.fromArray(origin);
   }
  },
  close,
  render(renderer,overShader){
   if(!session)return;
   const autoClear=renderer.autoClear,alpha=renderer.getClearAlpha();
   try{
    renderer.autoClear=overShader;
    if(overShader)renderer.setClearAlpha(0);
    else renderer.clearDepth();
    renderer.render(overlay,camera);
   }finally{
    renderer.autoClear=autoClear;
    renderer.setClearAlpha(alpha);
   }
  },
 };
}
