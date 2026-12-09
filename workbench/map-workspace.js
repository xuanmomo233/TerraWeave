import {callWorkbench} from './workbench-api.js';
import {MapViewport} from './map-viewport.js';
import {constructionAnalysis} from './construction-analysis.js';
import {bindContextMenu} from './context-menu.js';
import {constructionWindowKey,planBounds,planningFocusY,planningHeight} from './tools/planning-core.mjs';

const $=id=>document.getElementById(id),call=callWorkbench;
const label={area:'区域',route:'路线',marker:'标记'},icon=name=>'<svg class="icon"><use href="#i-'+name+'"/></svg>';
function node(tag,value,className){const e=document.createElement(tag);e.textContent=value;if(className)e.className=className;return e;}
export function mountMapWorkspace(context){
 let buildDesignEnabled=false;
 let active=true,info=null,state=null,displayedState=null,drafts=[],selectedLayer='buildings',busy=false,operations=0,selectionEpoch=0,pendingSelection;
 const visibility=new Map();
 let visibilityPreview,constructionRequest;
 let detailNavigation=null,cancelDetail=null;
 let welcomeDismissed=false;
 $('continue-map-planning').onclick=()=>{welcomeDismissed=true;$('map-welcome').hidden=true;};
 function completeDetail(id){
  if(!id||detailNavigation!==id)return false;
  detailNavigation=null;
  cancelDetail=null;
  $('detail-loading').hidden=true;
  document.body.classList.remove('loading-detail');
  return true;
 }
 function returnToMap(){
  context.editor.rememberView();
  context.editor.cancelTabView();
  const cancel=cancelDetail;
  completeDetail(detailNavigation);
  visible(true);
  cancel?.();
 }
 $('cancel-detail').onclick=()=>{returnToMap();say('已返回地图');};
 const pendingKey=planId=>'plan:'+planId;
 for(const id of ['plan-name','plan-notes','plan-color','plan-width','plan-layer','plan-min-y','plan-max-y']){
  $(id).addEventListener('input',()=>{
   if(!state?.selected_id)return;
   context.editor.recovery.edit(pendingKey(state.selected_id),id,$(id).value);
   $('plan-pending-edits').hidden=false;
  });
 }
 $('discard-plan-edits').onclick=()=>{
  if(!state?.selected_id)return;
  context.editor.recovery.clear(pendingKey(state.selected_id));
  properties();
 };
 function formBusy(value){$('plan-fields').querySelectorAll('input,textarea,select,button').forEach(e=>e.disabled=value);}
 const say=context.editor.say;
 const viewport=new MapViewport($('map-canvas'),call,{
  update:geometry=>run(()=>call('save_plan',geometry)),
  snap:context.getPlanSnap,
  sketchChanged:context.sketchChanged,
  select:plan_id=>selectPlan(plan_id),
  detail:point=>enterDetail(point),
  contextMenu:(point,p,x,y)=>{
   if(!state)return;
   context.editor.showMenu([
    ...(p?[{label:'选中 '+p.name,action:()=>selectPlan(p.id)},
     {label:'聚焦规划',action:async()=>{await selectPlan(p.id);viewport.focus(p);}},null]:[]),
    {label:'在此进入三维',disabled:!info?.world_uuid,action:()=>enterDetail(point)},
    {label:'复制 X / Z 坐标',action:()=>context.editor.copyText(point.join(', '))},
   ],x,y,{trigger:$('map-canvas')});
  },
  hover:p=>{$('coordinate-status').textContent='X '+p[0]+(viewport.view.slice_y==null?'':' / Y '+viewport.view.slice_y)+' / Z '+p[1];},
  view:updateHeightLabel,
  saveView:view=>call('save_map_view',{view}),
  progress:remaining=>{$('map-loading').hidden=!remaining;$('map-loading').textContent='正在读取实际地形 · '+remaining+' 个图块';},
  error:say,
 });
 function updateHeightLabel(v){
  const sliced=v.slice_y!=null;
  $('map-angle').value=String(Math.round(v.rotation*10)/10);
  $('map-height').textContent=sliced?'Y · '+v.slice_y:'Y · 地表';
  $('map-height').classList.toggle('chosen',sliced);
  if(active){
   $('source-status').textContent=!info?.world_uuid?'二维规划 · 未关联存档':info.void_world?'虚空世界 · '+info.world:sliced?'存档切片 Y '+v.slice_y+' + 规划':'已保存世界地表 + 规划';
   $('render-stats').textContent='1 px ≈ '+v.scale.toFixed(2)+' m';
  }
  context.sketchChanged?.();
 }
 function visible(value){active=value;$('map-host').hidden=!value;context.canvas.hidden=value;$('map-controls').hidden=!value;$('detail-controls').hidden=value;$('detail-switches').hidden=value;$('detail-axis').hidden=value;$('map-tools').hidden=!value;$('detail-tools').hidden=value;$('map-inspector').hidden=!value;$('inspector').hidden=value;$('world-map-tab').classList.toggle('active',value);context.editor.mapActive(value);context.sketchChanged?.();if(value){$('empty-view').hidden=true;$('source-state').textContent='地图规划';$('source-status').textContent='已保存世界地表 + 规划';$('view-badge').textContent='地图总览';$('control-hint').textContent='拖动平移 · 右键旋转 · 滚轮缩放 · 双击进入三维';} viewport.setActive(value); }
 function adopt(next){if(state&&next.revision<state.revision)return;state=next;if(pendingSelection!==undefined&&(!pendingSelection||state.objects.some(p=>p.id===pendingSelection)))state.selected_id=pendingSelection;}
 function isVisible(kind,item){return visibility.get(kind+':'+item.id)?.value??item.visible!==false;}
 function shownPlanning(){
  const items=(kind,list)=>list.map(item=>isVisible(kind,item)!==(item.visible!==false)?{...item,visible:isVisible(kind,item)}:item);
  return {...state,layers:items('layer',state.layers),objects:items('plan',state.objects)};
 }
 function parentOf(d){return state.objects.find(p=>p.id===d.plan_id||!d.plan_id&&d.base_entity_id&&p.detail_entity_id===d.base_entity_id);}
 function draftVisible(d){const p=parentOf(d),layer=p&&state.layers.find(l=>l.id===p.layer_id);return isVisible('draft',d)&&(p?isVisible('plan',p):!d.plan_id)&&(!layer||isVisible('layer',layer));}
 function navigation(){
  if(active)return {plan:state?.selected_id};
  const opened=context.editor.requestedRegion()??context.getRegion?.(),draft=opened?.draft_id;
  const plan=opened?.detail_for_plan_id??(draft&&state?parentOf(drafts.find(item=>item.id===draft)??{})?.id:state?.selected_id);
  return {plan,draft};
 }
 function followDocument(reveal=false){
  if(!state)return;
  const {plan,draft}=navigation(),root=$('planning-tree');
  if(displayedState)displayedState={...displayedState,selected_id:plan??null};
  let page;
  for(const row of root.querySelectorAll('[data-plan-id],[data-draft-id]')){
   const selected=row.dataset.planId===plan&&!!plan||row.dataset.draftId===draft&&!!draft;
   const current=draft?row.dataset.draftId===draft:row.dataset.planId===plan&&!!plan;
   row.classList.toggle('selected',selected);
   if(current){row.setAttribute('aria-current','true');page=row;}
   else row.removeAttribute('aria-current');
  }
  if(reveal&&page)page.scrollIntoView({block:'nearest',inline:'nearest'});
 }
 function adoptDrafts(items){
  const previous=new Map(drafts.map(d=>[d.id,d]));
  drafts=items.filter(d=>!d.archived).map(d=>previous.get(d.id)?.revision>d.revision?previous.get(d.id):d);
 }
 function paint(){
  if(!state)return;
  $('map-welcome').hidden=welcomeDismissed||!info||!!info.world_uuid;
  displayedState=shownPlanning();
  context.planningChanged?.(displayedState);
  tree();
  viewport.setPlanning(displayedState,active);
  properties();
  context.editor.mapActive(active);
  if(active)context.editor.planningHistory(state);
  const d=drafts.find(d=>d.id===context.getRegion?.()?.draft_id);
  if(d)context.paintDraftVisibility?.(d.id,draftVisible(d));
  syncConstruction();
 }
 function syncConstruction(){
  if(!info||!state)return;
  const hidden=state.objects.filter(p=>p.visible===false||state.layers.find(l=>l.id===p.layer_id)?.visible===false).map(p=>p.id).sort();
  const key=JSON.stringify([state.world_uuid,hidden,state.objects.map(p=>p.id).sort(),drafts.map(d=>d.id).sort()]);
  if(constructionRequest?.key===key)return;
  const request={key};
  constructionRequest=request;
  call('world_map_info').then(next=>{
   if(constructionRequest!==request)return;
   const changed=(next.visibility_revision??'')!==(info.visibility_revision??'');
   info=next;
   viewport.setTerrain(next,active);
   if(changed&&!active)context.syncConstruction?.(next.visibility_revision??'');
   syncDraftPreview();
  }).catch(error=>{if(constructionRequest===request){constructionRequest=undefined;say(String(error));}});
 }
 async function selectPlan(id){const ticket=++selectionEpoch;pendingSelection=id??null;state.selected_id=pendingSelection;displayedState=shownPlanning();viewport.setPlanning(displayedState,active);$('planning-tree').querySelectorAll('[data-plan-id]').forEach(row=>row.classList.toggle('selected',row.dataset.planId===state.selected_id));properties();context.editor.mapActive(active);try{const next=await call('select_plan',id?{plan_id:id}:{});if(ticket===selectionEpoch){pendingSelection=undefined;adopt(next);paint();}}catch(error){if(ticket===selectionEpoch){pendingSelection=undefined;await refresh();say(String(error));}}}
 function syncDraftPreview(){
  const r=context.getRegion?.(),d=drafts.find(d=>d.id===r?.draft_id);
  if(active||context.editor.loadingDocument||!d||r.preview_mode==='base'||visibilityPreview)return;
  const rendered=[{id:d.id,revision:r.draft_revision,visible:r.design_visible},...(r.overlapping_drafts??[])];
  const affected=rendered.map(layer=>({layer,draft:drafts.find(item=>item.id===layer.id)}));
  const layerChanged=affected.some(({layer,draft})=>{
   const visible=!!draft&&draftVisible(draft);
   return layer.visible!==visible||visible&&layer.revision!==undefined&&layer.revision!==draft.revision;
  });
  const candidates=r.overlap_candidates;
  let candidatesChanged=false;
  if(candidates){
   const renderedRevisions=new Map(candidates.map(layer=>[layer.id,layer.revision]));
   const current=drafts.filter(peer=>peer.id!==d.id&&peer.world_uuid===d.world_uuid);
   candidatesChanged=current.length!==candidates.length||current.some(peer=>renderedRevisions.get(peer.id)!==peer.revision);
  }
  const constructionChanged=!matchesConstruction(r);
  if(!layerChanged&&!candidatesChanged&&!constructionChanged)return;
  if(affected.some(({draft})=>{
   if(!draft)return false;
   const p=parentOf(draft);
   return visibility.has('draft:'+draft.id)||p&&(visibility.has('plan:'+p.id)||visibility.has('layer:'+p.layer_id));
  }))return;
  const request=call('preview_draft',{draft_id:d.id,mode:r.preview_mode??'target',keep_camera:true,reveal_changes:r.reveal_changes??false,expected_region_id:r.id});
  visibilityPreview=request;
  request.then(result=>{
   visibilityPreview=null;
   if(!result.cancelled||context.getRegion?.()?.id!==r.id)syncDraftPreview();
  },error=>{visibilityPreview=null;say('三维预览更新失败 · '+String(error));});
 }
 function matchesConstruction(r){
  if(!info||info.world_uuid!==r.world_uuid)return true;
  return r.construction_window_key!==undefined&&info.visibility_tiles
   ?r.construction_window_key===constructionWindowKey(r.bounds,info.visibility_tiles)
   :(r.construction_visibility??'')===(info.visibility_revision??'');
 }
 async function toggleVisibility(kind,item,value=!isVisible(kind,item)){
  const key=kind+':'+item.id,pending={value};
  visibility.set(key,pending);
  paint();
  const name=kind==='layer'?item.name:kind==='plan'?item.name:item.label;
  const noun=kind==='draft'?'方案预览':kind==='plan'?'规划':'图层';
  const action=(value?'显示':'隐藏')+noun+'「'+name+'」';
  say('正在'+action);
  const [tool,idKey]=kind==='layer'?['update_layer','layer_id']:kind==='plan'?['save_plan','plan_id']:['update_draft','draft_id'];
  try{
   const result=await call(tool,{[idKey]:item.id,visible:value,...(kind==='plan'?{preserve_selection:true}:{})});
   if(kind==='draft'){
    drafts=drafts.map(d=>d.id===result.id&&d.revision<=result.revision?result:d);
    context.editor.updateDraftSummary?.(result);
   }else{
    if(result.revision>state.revision)context.editor.usePlanningHistory();
    adopt(result);
   }
   if(visibility.get(key)===pending){visibility.delete(key);say('已'+action);}
  }catch(error){
   if(visibility.get(key)===pending){visibility.delete(key);say('保存显示状态失败 · '+String(error));}
  }
  paint();
  syncDraftPreview();
 }
 async function refresh(data){if(!info)info=await call('world_map_info');const snapshot=data??await call('ui_snapshot');loadTreeFolds(snapshot.project?.id);adopt(snapshot.planning);adoptDrafts(snapshot.drafts);if(!state.layers.some(l=>l.id===selectedLayer))selectedLayer=state.layers[0]?.id;paint();syncDraftPreview();}
 async function open(viewOverride,fromTab=false){
  const previous=viewport.info;
  returnToMap();
  const [nextInfo,data]=await Promise.all([call('world_map_info'),call('ui_snapshot')]);
  info=nextInfo;loadTreeFolds(data.project?.id);adopt(data.planning);adoptDrafts(data.drafts);displayedState=shownPlanning();
  const view=fromTab&&previous&&previous.world_uuid===info.world_uuid?viewport.view:info.view;
  await viewport.open(info,displayedState,viewOverride??view);updateHeightLabel(viewport.view);paint();
  say('地图总览已就绪 · 在整张地图上划区、连接道路和添加标记');
  return {world_uuid:info.world_uuid,planning_revision:state.revision,map_bounds:info.bounds};
 }
 async function run(fn,{refreshDrafts=true,message='规划已保存 · Ctrl+Z 可撤销'}={}){
  operations++;busy=true;formBusy(true);
  try{
   const result=await fn();
   if(result?.layers&&result?.objects){
    if(result.revision>state.revision)context.editor.usePlanningHistory();
    adopt(result);paint();
    if(refreshDrafts&&drafts.length)await refresh();else syncDraftPreview();
   }else await refresh();
   say(message);return result;
  }catch(error){
   try{await refresh();}finally{say(String(error));}
  }finally{operations--;busy=operations>0;formBusy(busy);}
 }
 function deletePlan(plan){
  if(!plan||busy)return;
  say('正在删除规划「'+plan.name+'」…');
  return run(()=>call('delete_plan',{plan_id:plan.id}),{refreshDrafts:false,message:'已删除规划「'+plan.name+'」 · Ctrl+Z 可撤销'});
 }
 function removeDraft(id){
  drafts=drafts.filter(draft=>draft.id!==id);
  visibility.delete('draft:'+id);
  paint();
  syncDraftPreview();
 }
 let foldStorageKey,folded=new Set();
 function loadTreeFolds(projectId){
  if(!projectId)return;
  const key='tw-tree-folds-'+projectId;
  if(key===foldStorageKey)return;
  foldStorageKey=key;folded=new Set();
  try{
   const saved=JSON.parse(localStorage.getItem(key));
   if(Array.isArray(saved))folded=new Set(saved.filter(id=>typeof id==='string'));
  }catch{/* An unreadable layout preference starts with expanded branches. */}
 }
 function branch(row,kind,item,query){
  const key=kind+':'+item.id,expanded=!!query||!folded.has(key);
  const group=kind==='layer'?'图层':'规划';
  const fold=node('button',expanded?'▾':'▸','tree-fold');
  fold.type='button';fold.disabled=!!query;
  fold.title=(expanded?'折叠':'展开')+group+'「'+item.name+'」';
  fold.setAttribute('aria-label',fold.title);
  row.setAttribute('aria-expanded',String(expanded));
  fold.onclick=()=>{
   if(expanded)folded.add(key);else folded.delete(key);
   if(foldStorageKey){
    try{localStorage.setItem(foldStorageKey,JSON.stringify([...folded]));}catch{/* Keep the in-memory preference. */}
   }
   tree();
  };
  row.append(fold);return expanded;
 }
 function tree(){
  if(!state)return;const root=$('planning-tree'),query=$('tree-search').value.toLowerCase().trim();
  const previousFocus=root.contains(document.activeElement)?document.activeElement:null;
  const previousRow=previousFocus?.closest('[data-layer-id],[data-plan-id],[data-draft-id]');
  const scrollTop=root.scrollTop,display=displayedState??shownPlanning();
  root.replaceChildren();const bytes=Number($('storage-summary').dataset.bytes);$('storage-summary').textContent=state.objects.length+' 项规划 · '+drafts.length+' 个方案'+(Number.isFinite(bytes)?' · '+(bytes/1048576).toFixed(1)+' MB':'');
  const byPlan=new Map(),independent=[];
  const plansById=new Map(display.objects.map(plan=>[plan.id,plan]));
  const plansByEntity=new Map();
  for(const plan of display.objects)if(plan.detail_entity_id&&!plansByEntity.has(plan.detail_entity_id))plansByEntity.set(plan.detail_entity_id,plan);
  for(const draft of drafts){
   const parent=draft.plan_id?plansById.get(draft.plan_id):plansByEntity.get(draft.base_entity_id);
   if(!parent){independent.push(draft);continue;}
   if(!byPlan.has(parent.id))byPlan.set(parent.id,[]);
   byPlan.get(parent.id).push(draft);
  }
  const matches=name=>(name??'').toLowerCase().includes(query);
  for(const layer of display.layers){
   const showAll=matches(layer.name);
   const plans=display.objects.filter(p=>p.layer_id===layer.id&&(showAll||matches(p.name)||byPlan.get(p.id)?.some(d=>matches(d.label))));
   if(query&&!showAll&&!plans.length)continue;
   const title=document.createElement('div');
   title.className='planning-layer'+(selectedLayer===layer.id?' selected':'');
   title.dataset.layerId=layer.id;
   title.setAttribute('role','treeitem');
   title.tabIndex=0;
   title.setAttribute('aria-level','1');
   const expanded=plans.length>0&&branch(title,'layer',layer,query);
   title.insertAdjacentHTML('beforeend',icon('folder'));
   const name=node('span',layer.name,'name');
   name.onclick = async () => {
    if (!active) await open();
    selectedLayer = layer.id;
    if (state.selected_id) await selectPlan(null);
    else paint();
   };
   const eye=document.createElement('button'),visibility=layer.visible?'隐藏图层':'显示图层';
   eye.innerHTML=icon('eye');eye.style.opacity=layer.visible?1:.35;
   eye.title=visibility;eye.setAttribute('aria-label',visibility);
   eye.className='eye';eye.onclick=()=>toggleVisibility('layer',layer);
   bindContextMenu(title,context.editor.showMenu,()=>[
    {label:'重命名图层',action:()=>layerAction('rename',layer)},
    {label:visibility,action:eye.onclick},
    null,
    {label:'删除图层',action:()=>layerAction('delete',layer)}
   ]);
   title.onkeydown=e=>{
    if(e.target!==title)return;
    if(e.key==='Enter'){e.preventDefault();name.click();}
   };
   title.append(name,eye);root.append(title);
   if(!expanded)continue;
   for(const p of plans){
    const children=byPlan.get(p.id)??[];
    const row=document.createElement('div');row.dataset.planId=p.id;row.tabIndex=0;row.setAttribute('role','treeitem');row.setAttribute('aria-level','2');row.className='planning-object'+(p.id===state.selected_id?' selected':'')+(!p.visible||!layer.visible?' hidden-object':'');
    const planExpanded=children.length>0&&branch(row,'plan',p,query);
    const swatch=node('span','','swatch');swatch.style.background=p.color;
    const text=node('span',p.name,'name');text.title=label[p.type]+' · '+p.name;
    const focus=()=>{
     const choose=()=>{selectPlan(p.id);viewport.focus(p);};
     if(!active)open().then(choose);else choose();
    };
    text.onclick=focus;
    const pe=document.createElement('button');pe.className='eye';pe.innerHTML=icon('eye');pe.style.opacity=p.visible?1:.3;
    pe.title=p.visible?'隐藏规划':'显示规划';pe.setAttribute('aria-label',pe.title);pe.onclick=()=>toggleVisibility('plan',p);
    row.append(swatch,text,pe);root.append(row);
    bindContextMenu(row,context.editor.showMenu,()=>[
     {label:'聚焦规划',action:focus},
     {label:'进入三维细化',disabled:!info?.world_uuid,action:async()=>{await selectPlan(p.id);await enterDetail();}},null,
     {label:pe.title,action:pe.onclick},
     {label:'重命名',action:async()=>{await selectPlan(p.id);$('plan-name').focus();$('plan-name').select();}},
     {label:'删除规划',key:'Delete',action:()=>deletePlan(p)}
    ]);
    if(planExpanded)for(const d of children)if(showAll||matches(p.name)||matches(d.label))draftRow(d,root,3);
   }
  }
  const loose=independent.filter(d=>matches(d.label));
  if(loose.length){root.append(node('div','独立设计方案','planning-layer'));for(const d of loose)draftRow(d,root,2);}
  if(query&&!root.children.length)root.append(node('p','没有匹配的图层、规划或草稿','tree-empty'));
  followDocument();
  root.scrollTop=scrollTop;
  if(previousRow){
   const attr=['data-layer-id','data-plan-id','data-draft-id'].find(key=>previousRow.hasAttribute(key));
   const row=root.querySelector('['+attr+'="'+CSS.escape(previousRow.getAttribute(attr))+'"]');
   const button=previousFocus.classList.contains('tree-fold')?'.tree-fold':previousFocus.classList.contains('draft-locate')?'.draft-locate':'.eye';
   (previousFocus===previousRow?row:row?.querySelector(button))?.focus({preventScroll:true});
  }
 }
 function draftRow(d,root,level){
  const child=document.createElement('div');
  child.className='planning-object draft'+(!draftVisible(d)?' hidden-object':'');
  child.dataset.draftId=d.id;
  child.setAttribute('role','treeitem');
  child.tabIndex=0;child.setAttribute('aria-level',String(level));
  const open=()=>context.editor.run(()=>call('preview_draft',{draft_id:d.id}));
  const toggle=()=>toggleVisibility('draft',d);
  const ownVisible=isVisible('draft',d),visibility=ownVisible?'隐藏方案':'显示方案';
  const locate=()=>context.editor.run(()=>call('preview_draft',{draft_id:d.id,mode:'diff',focus:d.change_focus,reveal_changes:true}),'正在定位改动…');
  const name=node('span','','name');
  name.append(node('b',d.label,'draft-label'),node('i',' · ','part-separator'),node('small','r'+d.revision,'draft-version'));
  name.title=name.textContent;
  name.onclick=open;
  const eye=document.createElement('button');
  eye.className='eye';eye.innerHTML=icon('eye');eye.title=visibility+(!draftVisible(d)&&ownVisible?' · 上级规划或图层已隐藏':' · 控制方案预览');eye.setAttribute('aria-label',visibility);
  eye.style.opacity=ownVisible?1:.3;eye.onclick=toggle;
  const locator=document.createElement('button');
  locator.className='draft-locate';locator.innerHTML=icon('pin');locator.title='定位改动'+(d.change_focus?' · '+d.change_focus.join(' / '):'');locator.setAttribute('aria-label','定位改动');locator.onclick=locate;
  bindContextMenu(child,context.editor.showMenu,()=>[
   {label:'打开方案',action:open},
   ...(buildDesignEnabled?[{label:'草稿验收',action:()=>analysis('review',d)}]:[]),
   ...(d.changed_positions?[{label:'定位改动',action:locate}]:[]),
   {label:'重命名',action:()=>context.editor.openDraftAction('rename',d)},
   {label:visibility,action:toggle},
   null,
   {label:'删除方案',action:()=>context.editor.openDraftAction('delete',d)}
  ]);
  child.onkeydown=event=>{
   if(event.target!==child)return;
   if(event.key==='Enter'){event.preventDefault();open();}
  };
  child.append(name);
  if(d.changed_positions)child.append(locator);
  child.append(eye);root.append(child);
 }
 function layerAction(action,layer){
  if(!layer)return;
  const count=state.objects.filter(p=>p.layer_id===layer.id).length;
  context.editor.openNamedAction({action,name:layer.name,kind:'图层',deleteLabel:'删除图层',
   description:'删除「'+layer.name+'」'+(count?'及图层内的 '+count+' 项规划':'')+'。此操作可撤销。',
   confirm:name=>run(()=>call(action==='delete'?'delete_layer':'update_layer',{layer_id:layer.id,...(action==='rename'?{name}:{})}),{message:action==='delete'?'图层已删除 · Ctrl+Z 可撤销':'图层已重命名 · Ctrl+Z 可撤销'})});
 }
 function properties(){
  $('plan-sites').hidden=!buildDesignEnabled||state?.objects.find(p=>p.id===state.selected_id)?.type!=='area';
  if(!state)return;const selected=state.objects.find(p=>p.id===state.selected_id);$('plan-fields').hidden=!selected;$('map-property-title').textContent=selected?label[selected.type]+'规划':'世界地图';
  $('map-world-info').textContent=info?.bounds?'已保存范围 X '+info.bounds[0]+'–'+info.bounds[2]+'\nZ '+info.bounds[1]+'–'+info.bounds[3]+'\n未知地形以斜线显示，已生成空域保持空白。':'';
  $('layer-settings').hidden = Boolean(selected);
  $('map-world-info').hidden = Boolean(selected);
  if(!selected){
   const input=$('layer-name'),layer=state.layers.find(l=>l.id===selectedLayer);
   if(input.dataset.layer!==selectedLayer||document.activeElement!==input)input.value=layer?.name??'';
   input.dataset.layer=selectedLayer??'';
  }
  if(!selected)return;
  selectedLayer=selected.layer_id;
  const layerSelect=$('plan-layer');
  if(layerSelect.length!==state.layers.length||state.layers.some((l,i)=>layerSelect[i].value!==l.id||layerSelect[i].text!==l.name)){
   layerSelect.replaceChildren(...state.layers.map(layer=>new Option(layer.name,layer.id)));
  }
  $('plan-pending-edits').hidden=!context.editor.formValues(pendingKey(selected.id),{
   'plan-name':selected.name,'plan-notes':selected.notes,'plan-color':selected.color,'plan-width':selected.width,
   'plan-min-y':selected.min_y??'','plan-max-y':selected.max_y??'','plan-layer':selected.layer_id
  });
  $('plan-visible').checked=isVisible('plan',selected);
  $('plan-width-label').hidden=selected.type!=='route';
  const b=planBounds(selected),format=n=>Math.round(n*100)/100;
  $('plan-geometry').textContent=selected.points.length+' 个控制点\n范围 X '+format(b[0])+'–'+format(b[2])+' / Z '+format(b[1])+'–'+format(b[3])+'\n跨度 '+format(b[2]-b[0])+' × '+format(b[3]-b[1])+' m'+
   (selected.min_y==null?'':'\n规划高度 Y '+selected.min_y+(selected.max_y===selected.min_y?'':'–'+(selected.max_y??selected.min_y)));
  $('layer-name').value=state.layers.find(l=>l.id===selectedLayer)?.name??'';
 }
 const analysis=constructionAnalysis({call,getPlans:()=>state.objects,onSites:result=>{
  viewport.siteReport=result;viewport.draw();
 },locateSite:site=>{
  const [x,z,X,Z]=site.bounds;
  viewport.focus({points:[[x-4,z-4],[X+5,Z+5]]});
 },locateFinding:(draft,position)=>context.editor.run(async()=>{
  await call('preview_draft',{draft_id:draft.id,mode:'diff',focus:position,reveal_changes:true});
  if(context.getRegion()?.draft_id===draft.id)context.locateFinding(position);
 })});
 $('plan-sites').onclick=()=>{if(buildDesignEnabled)analysis('sites',state.objects.find(p=>p.id===state.selected_id));};
 function setBuildDesignEnabled(enabled){
  if(buildDesignEnabled===!!enabled)return;
  buildDesignEnabled=!!enabled;
  if(!buildDesignEnabled){
   if($('construction-analysis').open)$('construction-analysis').close();
   viewport.siteReport=null;
   viewport.draw();
  }
  properties();
 }
 function chooseLayer(name){
  if(['buildings','roads','markers'].includes(selectedLayer))selectedLayer=name==='route'?'roads':name==='marker'?'markers':'buildings';
  if(!state.layers.some(l=>l.id===selectedLayer))selectedLayer=state.layers[0]?.id;
 }
 function createPlan(geometry){
  selectionEpoch++;
  pendingSelection=undefined;
  return run(()=>call('save_plan',{...geometry,layer_id:selectedLayer}),{refreshDrafts:false,message:'规划已创建 · Ctrl+Z 可撤销'});
 }
 async function createPlanning(geometry){
  if(!state)await refresh();
  chooseLayer(geometry.type);
  return createPlan(geometry);
 }
 function chooseTool(name){if(viewport.sketch.saving)return;if(!active){open().then(()=>chooseTool(name)).catch(e=>say(String(e)));return;}chooseLayer(name);viewport.setTool(name);for (const button of document.querySelectorAll('[data-map-tool]')) {
   const current = button.dataset.mapTool === name;
   button.classList.toggle('active', current);
   button.setAttribute('aria-pressed', String(current));
  }$('control-hint').textContent={select:'左键选择规划 · 拖动空白平移 · 右键旋转',area:'拖动或点击两个角点 · Enter 保存',polygon:'逐点绘制多边形 · 拖动顶点调整 · Enter 保存',route:'逐点绘制路线 · Enter 保存',marker:'点击定位标记 · Enter 保存',pan:'拖动平移 · 右键旋转 · 滚轮缩放'}[name];}
 async function enterDetail(point){
  const selected=state?.objects.find(p=>p.id===state.selected_id),bounds=selected?planBounds(selected):null;
  const belongs=point&&bounds&&point[0]>=bounds[0]&&point[0]<=bounds[2]&&point[1]>=bounds[1]&&point[1]<=bounds[3];
  await context.editor.run(async()=>{
   const navigation_id=active?crypto.randomUUID():undefined;
   let cancelled;
   if(navigation_id){
    detailNavigation=navigation_id;
    cancelled=new Promise(resolve=>{cancelDetail=()=>resolve({cancelled:true});});
    $('detail-loading-name').textContent=selected&&(!point||belongs)?selected.name:'三维细化';
    $('detail-loading').hidden=false;
    document.body.classList.add('loading-detail');
    visible(false);
    $('source-state').textContent='正在打开三维';
   }
   try{
    const y=viewport.view.slice_y??(belongs?planningFocusY(selected):undefined);
    const options={allow_saved:true,navigation_id,view_id:crypto.randomUUID(),y};
    const request=selected&&!point
     ?call('open_plan_detail',{...options,plan_id:selected.id})
     :call('browse_world',{...options,x:point?.[0]??Math.round(viewport.view.x),z:point?.[1]??Math.round(viewport.view.z),plan_id:belongs?selected.id:undefined});
    return await (cancelled?Promise.race([request,cancelled]):request);
   }finally{
    if(completeDetail(navigation_id))visible(true);
   }
  },'正在打开三维细化…');
 }
 const panorama=()=>context.resumePanorama?.()?Promise.resolve():context.editor.run(()=>call('open_world_scene'),'正在读取完整模型与贴图…');
 const resumeMap=()=>open(undefined,true);
 $('world-map-tab').onclick=()=>resumeMap().catch(e=>say(String(e)));
 document.querySelectorAll('[data-map-tool]').forEach(e=>e.onclick=()=>chooseTool(e.dataset.mapTool));
 $('map-fit').onclick=()=>viewport.fit(info?.bounds);$('map-focus').onclick=()=>{const p=state?.objects.find(p=>p.id===state.selected_id);if(p)viewport.focus(p);else viewport.fit(info?.bounds);};$('map-north').onclick=()=>{viewport.view.rotation=0;viewport.request();viewport.draw();viewport.notify();};$('map-angle').onchange=()=>{const n=Number($('map-angle').value);if(!Number.isFinite(n))return;viewport.view.rotation=(n%360+360)%360;viewport.request();viewport.draw();viewport.notify();};$('map-refresh').onclick=()=>context.editor.run(()=>call('open_map',{refresh:true}));
 const readHeight=id=>$(id).value===''?null:$(id).valueAsNumber;
 function draftHeight(){
  const min=readHeight('sketch-min-y'),max=readHeight('sketch-max-y');
  return min===null&&max===null?planningHeight(viewport.view.slice_y,null):planningHeight(min,max);
 }
 $('save-plan').onclick=()=>{
  const p=state.objects.find(p=>p.id===state.selected_id);
  if(!p)return;
  return run(async()=>{
   const height=planningHeight(readHeight('plan-min-y'),readHeight('plan-max-y'));
   const args={plan_id:p.id,name:$('plan-name').value,notes:$('plan-notes').value,color:$('plan-color').value,width:Number($('plan-width').value),layer_id:$('plan-layer').value,visible:$('plan-visible').checked,...height};
   const result=await call('save_plan',args);
   context.editor.recovery.clear(pendingKey(p.id));
   return result;
  });
 };
 const heightDialog=$('map-height-dialog');
 $('map-height').onclick=()=>{
  const y=$('map-slice-y');
  y.min=info?.min_y??-64;y.max=info?.max_y??319;
  const height=viewport.view.slice_y??planningFocusY(state?.objects.find(p=>p.id===state.selected_id));
  y.value=height==null?'':Math.min(Number(y.max),Math.max(Number(y.min),height));
  heightDialog.showModal();
 };
 $('map-height-cancel').onclick=()=>heightDialog.close();
 $('map-surface-mode').onclick=()=>{viewport.setSlice(null);heightDialog.close();};
 $('map-height-form').onsubmit=e=>{
  e.preventDefault();
  viewport.setSlice($('map-slice-y').valueAsNumber);
  heightDialog.close();
 };
 $('plan-visible').onchange=()=>{const selected=state?.objects.find(p=>p.id===state.selected_id);if(selected)toggleVisibility('plan',selected,$('plan-visible').checked);};$('delete-plan').onclick=()=>deletePlan(state?.objects.find(plan=>plan.id===state.selected_id));$('plan-detail').onclick=()=>enterDetail();
 $('add-layer').onclick=()=>run(()=>call('create_layer',{name:'规划图层 '+(state?.layers.length+1)}),{message:'图层已创建 · Ctrl+Z 可撤销'});$('rename-layer').onclick=()=>run(()=>call('update_layer',{layer_id:selectedLayer,name:$('layer-name').value}),{message:'图层已重命名 · Ctrl+Z 可撤销'});$('delete-layer').onclick=()=>layerAction('delete',state.layers.find(l=>l.id===selectedLayer));
 $('tree-search').addEventListener('input',tree);
 $('tree-search').onkeydown=e=>{
  if(e.isComposing)return;
  if(e.key==='Escape'&&e.target.value){e.preventDefault();e.target.value='';tree();}
  if(e.key==='ArrowDown'){e.preventDefault();$('planning-tree').querySelector('[role=treeitem]')?.focus();}
 };
 $('planning-tree').addEventListener('keydown',e=>{
  if(e.key==='Delete'&&e.target.closest('[data-plan-id]')?.dataset.planId!==state?.selected_id){
   e.preventDefault();e.stopPropagation();say('先选中要删除的规划');return;
  }
  const row=e.target.closest('[role=treeitem]');if(!row||e.target!==row||e.defaultPrevented)return;
  const rows=[...$('planning-tree').querySelectorAll('[role=treeitem]')],index=rows.indexOf(row);
  if(['Home','End','ArrowUp','ArrowDown'].includes(e.key)){
   e.preventDefault();const next=e.key==='Home'?0:e.key==='End'?rows.length-1:index+(e.key==='ArrowUp'?-1:1);
   rows[Math.max(0,Math.min(next,rows.length-1))].focus();
  }else if(e.key==='Enter'&&row.dataset.planId){e.preventDefault();row.querySelector('.name').click();}
  else if(e.key==='ArrowRight'||e.key==='ArrowLeft'){
   e.preventDefault();const forward=e.key==='ArrowRight',fold=row.querySelector('.tree-fold');
   if(fold&&!fold.disabled&&(row.getAttribute('aria-expanded')==='false')===forward){fold.click();return;}
   const level=Number(row.getAttribute('aria-level'));
   if(forward&&Number(rows[index+1]?.getAttribute('aria-level'))>level)rows[index+1].focus();
   if(!forward)rows.slice(0,index).reverse().find(r=>Number(r.getAttribute('aria-level'))<level)?.focus();
  }
 });
 async function capture(request){
  const [map,plans]=await Promise.all([call('world_map_info'),call('planning_state')]);
  if(plans.revision!==request.planning_revision)throw Error('规划版本已变化，请重新请求截图');
  if(request.world_revision!==undefined&&map.revision!==request.world_revision)throw Error('存档地表已变化，请重新请求截图');
  return viewport.capture(request,map,plans);
 }
 return {get active(){return active;},matchesConstruction,followDocument,open,resumeMap,returnToMap,refresh,removeDraft,setBuildDesignEnabled,flushView:()=>viewport.saveView(),panorama,showDetail(){visible(false);},beginTabView(){const cancel=cancelDetail;completeDetail(detailNavigation);if(active)visible(false);cancel?.();},acceptsDetail:id=>!id||detailNavigation===id,completeDetail,chooseTool,createPlanning,draftHeight,sketch:viewport.sketch,redrawSketch:()=>viewport.drawSketch(),locate:(point,focus)=>viewport.locate(point,focus),enterDetail,fit(){const p=state?.objects.find(p=>p.id===state.selected_id);viewport.fit(p?planBounds(p):info?.bounds);},north(){viewport.view.rotation=0;viewport.request();viewport.draw();viewport.notify();},undo:redo=>run(()=>call(redo?'redo_plan':'undo_plan'),{message:redo?'已重做规划操作':'已撤销规划操作'}),deleteSelected:()=>$('delete-plan').onclick(),save:()=>state?.selected_id?$('save-plan').onclick():context.editor.run(()=>call('save_workspace')),capture,getView:()=>({...viewport.view}),getState:()=>displayedState,getSelected:()=>state?.objects.find(p=>p.id===state.selected_id),getVisibilityRevision:()=>info?.visibility_revision??'',isDraftVisible(id){const d=drafts.find(item=>item.id===id);return d&&draftVisible(d);},selectLocal:chooseTool};
}
