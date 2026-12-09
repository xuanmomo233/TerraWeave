import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {createBBModel,disposeBBModel,modelInstance,poseModel} from './bbmodel-view.js';
import {callWorkbench,invokeProject} from './workbench-api.js';

const $=name=>document.getElementById(name);
const option=(value,label)=>new Option(label,value);

function createPreview(panel,report){
 const renderer=new THREE.WebGLRenderer({antialias:true});
 renderer.setPixelRatio(Math.min(2,devicePixelRatio));
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(42,1,.01,1000);
 scene.background=new THREE.Color('#171e29');
 scene.add(new THREE.HemisphereLight(0xffffff,0x8391a5,2));
 const sun=new THREE.DirectionalLight(0xffffff,1.4);
 sun.position.set(-4,8,6);scene.add(sun);
 panel.replaceChildren(renderer.domElement);
 const controls=new OrbitControls(camera,renderer.domElement);
 let asset,instance,ticket=0,selected;
 const resize=new ResizeObserver(()=>{
  const {clientWidth:w,clientHeight:h}=panel;
  if(!w||!h)return;
  renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();
 });
 resize.observe(panel);
 renderer.setAnimationLoop(time=>{
  if(instance)poseModel(instance,time);
  renderer.render(scene,camera);
 });
 function show(clipId,fit){
  instance?.group.removeFromParent();instance=null;
  if(!asset)return;
  instance=modelInstance(asset,{position:[0,0,0],yaw:0,scale:1,clip_id:clipId},[0,0,0],performance.now());
  scene.add(instance.group);
  if(fit){
   const bounds=new THREE.Box3().setFromObject(instance.group),center=bounds.getCenter(new THREE.Vector3());
   const span=Math.max(.25,bounds.getSize(new THREE.Vector3()).length());
   controls.target.copy(center);
   camera.position.copy(center).add(new THREE.Vector3(.9,.65,1.2).multiplyScalar(span));
   camera.far=Math.max(1000,span*8);camera.updateProjectionMatrix();controls.update();
  }
 }
 return {
  async select(id,clip){
   if(id===selected&&asset){show(clip,false);return;}
   selected=id;const now=++ticket;
   instance?.group.removeFromParent();instance=null;
   if(asset){disposeBBModel(asset);asset=null;}
   if(!id)return;
   try{
    const current=await createBBModel(await callWorkbench('read_bbmodel',{model_id:id}));
    if(now!==ticket){disposeBBModel(current);return;}
    asset=current;show(clip,true);
   }catch(error){if(now===ticket)report(String(error));}
  },
  dispose(){
   ticket++;resize.disconnect();controls.dispose();
   renderer.setAnimationLoop(null);renderer.dispose();renderer.forceContextLoss();
   if(asset)disposeBBModel(asset);
   panel.replaceChildren();
  }
 };
}

export function mountModelLibrary({picked,changed,locate}){
 const dialog=$('model-library'),model=$('model-asset'),placement=$('model-placement');
 const plan=$('model-plan'),clip=$('model-clip'),message=$('model-message');
 const xyz=['model-x','model-y','model-z'].map($),angle=$('model-yaw'),scale=$('model-scale');
 const place=$('model-save'),remove=$('model-delete-placement'),removeAsset=$('model-delete-asset');
 let library={assets:[],placements:[]},planning,preview,busy=false;
 const report=value=>{message.textContent=value;};
 const currentAsset=()=>library.assets.find(item=>item.id===model.value);
 const currentPlacement=()=>library.placements.find(item=>item.id===placement.value);
 function states(){
  const asset=currentAsset(),item=currentPlacement();
  const using=library.placements.some(p=>p.model_id===asset?.id);
  place.disabled=busy||!asset||!planning?.world_uuid;
  place.textContent=item?'保存摆件':'添加摆件';
  remove.disabled=busy||!item;
  $('model-locate').disabled=busy||!item;
  $('model-replay').disabled=busy||!clip.value;
  removeAsset.disabled=busy||!asset||using;
  removeAsset.title=using?'先移除使用此模型的摆件':'';
  $('model-import').disabled=busy;
  $('model-export-arcartx').disabled=busy||!planning?.world_uuid||
   !library.placements.some(p=>p.world_uuid===planning.world_uuid&&!p.clip_id);
 }
 function updateAsset(selectedClip){
  const asset=currentAsset();
  clip.replaceChildren(option('','静态姿态'),...(asset?.clips??[]).map(c=>option(c.id,c.name+' · '+c.length.toFixed(2)+' 秒')));
  clip.value=selectedClip??asset?.clips[0]?.id??'';
  $('model-format').textContent=asset?('Blockbench '+asset.format+' · '+asset.texture_count+' 张贴图'):'';
  report((asset?.warnings??[]).join('。'));
  preview?.select(model.value,clip.value);
  states();
 }
 function fill(item){
  if(item){
   model.value=item.model_id;
   item.position.forEach((v,i)=>{xyz[i].value=String(v);});
   angle.value=String(item.yaw);scale.value=String(item.scale);plan.value=item.plan_id??'';
  }else{
   const initial=picked();
   xyz.forEach((input,i)=>{input.value=String(initial?.[i]??[0,64,0][i]);});
   angle.value='0';scale.value='1';plan.value=planning?.selected_id??'';
  }
  updateAsset(item?item.clip_id??'':undefined);
 }
 async function refresh({asset=model.value,item=placement.value}={}){
  [library,planning]=await Promise.all([callWorkbench('model_library'),callWorkbench('planning_state')]);
  if(!dialog.open)return;
  model.replaceChildren(...library.assets.map(a=>option(a.id,a.name)));
  if(library.assets.some(a=>a.id===asset))model.value=asset;
  const records=library.placements.filter(p=>p.world_uuid===planning.world_uuid);
  placement.replaceChildren(option('','新摆件'),...records.map(p=>option(p.id,
   (library.assets.find(a=>a.id===p.model_id)?.name??'模型')+' · '+p.position.join(', '))));
  placement.value=records.some(p=>p.id===item)?item:'';
  plan.replaceChildren(option('','不关联规划'),...planning.objects.map(p=>option(p.id,p.name)));
  fill(currentPlacement());
  if(!planning.world_uuid)report('关联存档后可以在三维场景摆放模型。');
 }
 async function action(run){
  if(busy)return;
  busy=true;states();
  try{await run();}
  catch(error){report(String(error));}
  finally{busy=false;states();}
 }
 model.onchange=()=>updateAsset();
 placement.onchange=()=>fill(currentPlacement());
 clip.onchange=()=>{preview?.select(model.value,clip.value);states();};
 $('model-replay').onclick=()=>preview?.select(model.value,clip.value);
 $('model-pick-position').onclick=()=>{
  const point=picked();
  if(!point){report('请先在三维中选择一个方块');return;}
  xyz.forEach((input,i)=>{input.value=String(point[i]);});
 };
 $('model-import').onclick=()=>action(async()=>{
  const path=await invokeProject('pick_bbmodel');
  if(!path)return;
  const asset=await callWorkbench('import_bbmodel',{path});
  await refresh({asset:asset.id,item:''});await changed();
 });
 $('model-export-arcartx').onclick=()=>action(async()=>{
  const result=await callWorkbench('export_arcartx_decorations',{});
  const notes=[result.adjusted?result.adjusted+' 个摆件已对齐头颅锚点':null,
   result.skipped_animated?'跳过 '+result.skipped_animated+' 个动画摆件':null].filter(Boolean);
  report(['已导出 '+result.placements+' 个静态摆件','工程导出目录 · '+result.path.split(/[\\/]/).at(-1),...notes].join(' · '));
 });
 $('model-form').onsubmit=event=>{
  event.preventDefault();
  action(async()=>{
   const item=await callWorkbench('save_model_placement',{model_id:model.value,position:xyz.map(input=>input.valueAsNumber),
    yaw:angle.valueAsNumber,scale:scale.valueAsNumber,plan_id:plan.value||null,clip_id:clip.value||null,
    ...(placement.value?{placement_id:placement.value}:{})});
   await refresh({item:item.id});await changed();
  });
 };
 remove.onclick=()=>action(async()=>{
  await callWorkbench('delete_model_placement',{placement_id:placement.value});
  await refresh({item:''});await changed();
 });
 $('model-locate').onclick=()=>action(async()=>{
  if(await locate(currentPlacement()))dialog.close();
 });
 removeAsset.onclick=()=>action(async()=>{
  await callWorkbench('delete_bbmodel',{model_id:model.value});
  await refresh({asset:'',item:''});await changed();
 });
 $('model-close').onclick=()=>dialog.close();
 dialog.addEventListener('close',()=>{preview?.dispose();preview=null;});
 return ()=>{
  if(dialog.open)return;
  dialog.showModal();
  try{preview=createPreview($('model-preview'),report);}
  catch(error){report(String(error));}
  action(refresh);
 };
}
