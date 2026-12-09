import {openAppearance} from './appearance.js';
import {invoke} from '@tauri-apps/api/core';
import {documentKey,openDocument,closeDocument,editorShortcut} from './editor-state.js';
import {beginWorkbenchView,callWorkbench,invokeProject,readWorkbenchSnapshot,workbenchViewEpoch} from './workbench-api.js';
import {inVoxelBounds,voxelEditPosition} from './voxel-edit.js';
import {installDesktopChrome} from './desktop-chrome.js';
import {panelLayout} from './panel-layout.js';
import {mountInspectorGroups,mountSplitters} from './studio-interactions.js';
import {editorPersistence} from './editor-persistence.js';
import {mountDesignConversion,mountWorldVersionAudit} from './design-conversion-ui.js';
import {bindContextMenu} from './context-menu.js';

const $=id=>document.getElementById(id),call=callWorkbench;
const date=s=>new Date(s).toLocaleString('zh-CN',{hour12:false}),icon=name=>'<svg class="icon" aria-hidden="true"><use href="#i-'+name+'"/></svg>';
function bounds(prefix){return Array.from({length:6},(_,i)=>{const value=$(prefix+i).value;if(value==='')throw Error('坐标不能为空');const n=Number(value);if(!Number.isSafeInteger(n))throw Error('坐标必须是整数');return n;});}
function fields(prefix,b){b.forEach((n,i)=>$(prefix+i).value=String(n));}
function text(tag,value,className){const e=document.createElement(tag);e.textContent=value;if(className)e.className=className;return e;}
const names={north:'北向',south:'南向',east:'东向',west:'西向',top:'俯视',isometric:'透视',map:'地图总览'};
function sessionRegion(region){
 const keys=['id','label','view_id','world_uuid','dimension','draft_id','preview_mode','reveal_changes','panorama','transient','entity_id',
  'focus_position','loaded_bounds','detail_for_plan_id','construction_visibility'];
 return Object.fromEntries(keys.filter(key=>region[key]!==undefined).map(key=>[key,region[key]]));
}

export function mountWorkspaceUI(context){
 const openDesignConversion=mountDesignConversion(()=>openProjectFolder(currentProjectId,'exports'));
 const openWorldVersionAudit=mountWorldVersionAudit(()=>openProjectFolder(currentProjectId,'exports'));
 let drafts=[],history=[],captures=[],documents=[],activeKey='',busy=false,activeTool='select',activeDock=null,selectedHistory='',selectedCapture='',galleryEpoch=0,picked=null,versionsEpoch=0,macro=null,paletteHash;
 let captureMulti=false;
 let openingTab,tabCommit=Promise.resolve(),prefetchTimer,prefetching;
 const prefetchedTabs=new Map();
 let historyScope=null,restoringDocument=null;
 const checkedCaptures=new Set();
 const currentDraft=()=>drafts.find(d=>d.id===context.getRegion()?.draft_id);
 const panelHost=panelLayout({selection:()=>{
  const plan=macro?.getSelected(),draft=macro?.active?undefined:currentDraft();
  return {plan_id:plan?.id,plan_name:plan?.name,plan_type:plan?.type,draft_id:draft?.id,draft_label:draft?.label,
   draft_revision:draft?.revision,view_id:macro?.active?undefined:context.getRegion()?.view_id};
 },openBottom:name=>dock(name??activeDock??'history'),showMenu:popup,dismissMenu:()=>dismissMenu()});
 function draftEditBlock(r=context.getRegion()){
  if(!r?.draft_id)return '';
  if(!(macro?.isDraftVisible(r.draft_id)??r.design_visible!==false))return '请先显示当前方案再编辑方块';
  return r.preview_mode==='base'?'请切换到设计或差异视图再编辑方块':'';
 }
 function usesPlanningHistory(){return macro?.active||historyScope==='plan'||historyScope===null&&activeTool.startsWith('plan-');}
 const say=message=>{$('status').textContent=message;$('status').title=message;};
 let extensions={},templateFormats=[],modelLibrary;
 async function openModels(){
  if(!extensions.model_library)return;
  try{
   const open=await (modelLibrary??=import('./model-library-ui.js').then(({mountModelLibrary})=>
    mountModelLibrary({picked:()=>!macro?.active&&picked?.key===activeKey&&picked.snapshot===context.getRegion()?.snapshot_hash?
     picked.coordinate.map((v,i)=>v+(i===1?1:.5)):undefined,changed:refresh,locate:context.locateModel})));
   if(extensions.model_library)await open();
  }catch(error){modelLibrary=undefined;say(String(error));}
 }
 function setExtensions(flags,formats){
  extensions=flags??{model_library:true,building_templates:true};
  macro?.setBuildDesignEnabled(extensions.build_design);
  templateFormats=formats??(extensions.building_templates?['.schem','.schematic','.litematic']:[]);
  $('template-path').placeholder=templateFormats.join(' / ');
  $('template-open').hidden=!extensions.building_templates;
  $('template-open').disabled=!extensions.building_templates||busy||!currentDraft()||!!draftEditBlock();
  if(!extensions.model_library&&$('model-library').open)$('model-library').close();
  if(!extensions.model_library)context.endModelEdit?.();
  if(!extensions.building_templates&&$('template-dialog').open)$('template-dialog').close();
  return context.extensionsChanged?.(extensions);
 }
 let sessionRestored=false,sessionLoading=false;
 const recovery=editorPersistence(call,say,()=>{
  if(!sessionRestored||sessionLoading)return null;
  rememberView();
  return {tabs:documents.slice(-100).map(d=>({key:d.key,region:sessionRegion(d.region),camera:d.camera,view:d.view})),
   active:macro?.active?null:activeKey};
 });
 function formValues(key,values){
  const pending=recovery.fields(key);
  for(const [id,value] of Object.entries(values)){
   const field=$(id),next=String(pending[id]??value??'');
   if(field.value!==next)field.value=next;
  }
  return Object.keys(pending).length>0;
 }
 function editorFormKey(r=context.getRegion()){return r?'form:'+documentKey(r):null;}
 const detailFields=['label','notes',...Array.from({length:6},(_,i)=>'b'+i)];
 for(const id of detailFields)$(id).addEventListener('input',()=>{
  const key=editorFormKey();
  if(key){recovery.edit(key,id,$(id).value);$('detail-pending-edits').hidden=false;}
 });
 $('discard-detail-edits').onclick=()=>{
  const region=context.getRegion();
  if(!region)return;
  recovery.clear(editorFormKey(region));fillRegionForm(region);
 };
 const windowAction=(action,title)=>invoke('workbench_window_action',{action,title}).catch(e=>say(String(e)));
 $('window-minimize').onclick=()=>windowAction('minimize');$('window-maximize').onclick=()=>windowAction('maximize');
 $('window-close').onclick=async()=>{
  try{await recovery.flush();await windowAction('close');}
  catch(error){say('工程会话保存失败 · '+String(error));}
 };
 $('window-titlebar').addEventListener('mousedown',e=>{if(e.button!==0||e.target.closest('button,input,.menus,.window-controls'))return;windowAction(e.detail===2?'maximize':'drag');});
 const fullscreenButton=$('preview-fullscreen');
 let fullscreen=false, switchingFullscreen=false;
 async function toggleFullscreen(){
  if(switchingFullscreen||(!fullscreen&&context.isCapturing?.()))return;
  switchingFullscreen=true;
   dismissMenu();
  try {
   const state=await invoke('workbench_window_action',{action:fullscreen?'exit-fullscreen':'enter-fullscreen'});
   fullscreen=state.fullscreen;
   document.body.classList.toggle('fullscreen-preview',fullscreen);
   const label=fullscreen?'退出全屏':'全屏预览';
   fullscreenButton.title=label+(fullscreen?'（Esc / F11）':'（F11）');
   fullscreenButton.setAttribute('aria-label',label);
   fullscreenButton.querySelector('use').setAttribute('href',fullscreen?'#i-fullscreen-exit':'#i-fullscreen');
   (fullscreen?$('view'):fullscreenButton).focus({preventScroll:true});
  } catch(error) {
   say(String(error));
  } finally {
   switchingFullscreen=false;
  }
 }
 fullscreenButton.onclick=toggleFullscreen;
 document.addEventListener('keydown',event=>{
  if(event.target===fullscreenButton&&['Enter',' '].includes(event.key)){
   event.stopImmediatePropagation();
   return;
  }
  const shortcut=event.key==='F11'&&!event.altKey&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey;
  const exit=fullscreen&&event.key==='Escape'&&$('menu-popup').hidden;
  if((!shortcut&&!exit)||document.querySelector('dialog[open]'))return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if(exit&&context.cancelActiveSketch?.())return;
  if(!event.repeat)toggleFullscreen();
 },true);
 function setBusy(value){busy=value;document.querySelectorAll('[data-action],#save-workspace,#apply-draft,#save,#save-notes,#draft-fill,#new-draft,#new-region,#refresh,#capture,#undo-context,#redo-context').forEach(e=>e.disabled=value);sync();if(!busy)schedulePrefetch();}
 function versionRegionId() {
  const region = context.getRegion();
  if (macro?.active || !region || region.panorama) return null;
  return region.base_region_id ?? (region.transient ? null : region.id);
 }
 function sync(){
  $('checkpoint').disabled = busy || !versionRegionId();
  const r=openingTab?null:context.getRegion(),d=openingTab?null:currentDraft(),h=history.find(h=>h.id===selectedHistory);
  $('apply-draft').disabled=busy||macro?.active||!d;$('draft-properties').hidden=!d;$('inspector').classList.toggle('no-document',!r);
  for(const id of ['save','save-notes','refresh','capture','detail-object-action','layer','layer-number','single-layer'])$(id).disabled=busy||!r;
  $('new-draft').disabled=busy||(macro?.active?!macro.getSelected():!r||r.panorama||r.source==='design_draft');if(macro?.active){$('refresh').disabled=busy;$('capture').disabled=busy;}
  const blocked=draftEditBlock(r);
  for(const id of ['layer','layer-number','single-layer','grid','outline'])$(id).disabled=busy||!r||r.panorama;
  $('draft-fill').disabled=busy||!d||!!blocked;
  $('draft-fill').title=blocked;
  $('template-open').disabled=!extensions.building_templates||busy||!d||!!blocked;
  if(blocked&&['paint','erase'].includes(activeTool))toolChanged('select');
  document.querySelectorAll('[data-tool="box"],[data-tool="paint"],[data-tool="erase"]').forEach(e=>{
   e.disabled=!r||!!r.panorama||!!blocked&&e.dataset.tool!=='box';
  });
  $('undo-context').disabled=$('undo').disabled=busy||!!blocked||!d?.undo_count;
  $('redo-context').disabled=$('redo').disabled=busy||!!blocked||!d?.redo_count;
  $('history-info').textContent=h?h.label+' · '+h.changed+' 处 · '+(h.undoable?'可由配套写入 MCP 撤销':'含 NBT 或物理变化'):'世界写入回执由配套 MCP 管理';
  if(usesPlanningHistory())planningHistory(macro?.getState()??{undo_count:0,redo_count:0});
  else{
   if($('undo').textContent!=='撤销草稿修改')renderHistory();
   $('undo').textContent='撤销草稿修改';$('redo').textContent='重做草稿修改';
   $('undo-context').title='撤销草稿修改';$('redo-context').title='重做草稿修改';
  }
  if(d)$('draft-info').textContent='第 '+d.revision+' 版 · '+d.changed_positions+' 处改动\n新增 '+d.counts.added+' / 替换 '+d.counts.replaced+' / 删除 '+d.counts.removed+'\n草稿撤销 '+d.undo_count+' / 重做 '+d.redo_count;
  for(const mode of ['target','base','diff'])$('draft-'+mode).classList.toggle('active',r?.preview_mode===mode);
  for (const button of document.querySelectorAll('[data-mode]')) {
   const current = button.dataset.mode === (macro?.active ? 'live' : 'draft');
   button.classList.toggle('active', current);
   button.setAttribute('aria-pressed', String(current));
  }
  syncCaptureActions();
 }
 function outcome(result){if(result?.archived)return '已归档，可从项目大纲的「已归档」恢复';if(result?.edit){const e=result.edit;return '已修改 '+e.changed+' 处'+(e.conflict_count?'，保留 '+e.conflict_count+' 处冲突':'')+(result.preview_error?'；预览刷新失败：'+result.preview_error:'');}if(result?.images)return '已保存 '+result.images.length+' 张预览图片';if(result?.snapshot_hash)return '已打开「'+result.label+'」';if(result?.revision)return '草稿第 '+result.revision+' 版 · '+result.changed_positions+' 处改动'+(result.preview_error?'；已保存，预览未更新：'+result.preview_error:'');if(result?.freed_bytes!==undefined)return '已整理 '+result.removed_files+' 个缓存文件，释放 '+(result.freed_bytes/1048576).toFixed(2)+' MB';return '已完成';}
 async function run(fn,message='正在处理…',refreshAfter=true){
  if(busy||openingTab)return;
  const startedFor=workbenchViewEpoch();
  setBusy(true);say(message);
  try{
   const result=await fn();
   if(startedFor===workbenchViewEpoch()){
    if(result?.cancelled){say('已返回地图');return result;}
    say(result?.message??outcome(result));
   }
   if(refreshAfter)await refresh();
   return result;
  }catch(e){if(startedFor===workbenchViewEpoch())say(String(e));}finally{setBusy(false);}
 }
 const activityButton=text('button','工具回执');
 activityButton.dataset.dock='activity';$('dock-actions').previousElementSibling.append(activityButton);
 const activityPane=text('div','','dock-content');activityPane.dataset.dockPane='activity';activityPane.hidden=true;
 document.querySelector('.bottom-dock').append(activityPane);
 let activityTimer;
 async function showActivity(){
  try{
   if(document.hidden||document.querySelector('.editor-shell').classList.contains('hide-bottom')||
    document.querySelector('.bottom-dock').classList.contains('plugin-active'))return;
   const rows=await call('recent_tool_activity');
   if(activeDock!=='activity')return;
   activityPane.replaceChildren(...rows.map(r=>text('div',[date(r.time),r.client,r.tool,r.ok?'完成':'失败',r.draft_id,r.revision?'r'+r.revision:'',r.error].filter(Boolean).join(' · '),'history-entry')));
   if(!rows.length)activityPane.textContent='暂无工具回执';
  }catch(error){activityPane.textContent=String(error);}
  finally{if(activeDock==='activity'){clearTimeout(activityTimer);activityTimer=setTimeout(showActivity,2500);}}
 }
 function dock(name) {
  clearTimeout(activityTimer);
  activeDock = name;
  panelHost.rememberDock(name);
  document.querySelector('.center-workspace').classList.toggle('drawer-closed', !name);
  for (const button of document.querySelectorAll('[data-dock]')) {
   const expanded = button.dataset.dock === name;
   button.classList.toggle('active', expanded);
   button.setAttribute('aria-expanded', String(expanded));
   button.setAttribute('aria-controls', 'dock-' + button.dataset.dock);
  }
  for (const pane of document.querySelectorAll('[data-dock-pane]')) {
   pane.id = 'dock-' + pane.dataset.dockPane;
   pane.hidden = pane.dataset.dockPane !== name;
  }
  if (name === 'gallery') showGallery();
  if (name === 'versions') showVersions();
  if (name === 'activity') void showActivity();
 }
 for (const button of document.querySelectorAll('[data-dock]')) {
  button.onclick = () => dock(!panelHost.hasBottomPlugin()&&activeDock === button.dataset.dock ? null : button.dataset.dock);
 }
 dock(null);
 let tabInView;
 function renderTabs(){
  const list=$('document-tabs'),focused=document.activeElement,focusRow=focused.closest('.document-tab');
  const existing=new Map([...list.children].map(row=>[row.dataset.key,row]));
  const retained=new Set(documents.map(d=>d.key));
  for(const [key,row] of existing)if(!retained.has(key))row.remove();
  let currentTab;
  for(const [index,d] of documents.entries()){
   const selected=d.key===(openingTab??activeKey)&&!macro?.active;
   let row=existing.get(d.key);
   if(!row){
    row=text('div','','document-tab');
    row.dataset.key=d.key;
    const tab=text('button','','tab-open');
    tab.type='button';tab.setAttribute('role','tab');
    tab.innerHTML=icon(d.region.draft_id?'brush':'cube');
    tab.append(text('span','','name'));
    const close=text('button','','close');
    close.type='button';close.innerHTML=icon('close');
    row.append(tab,close);
    bindContextMenu(row,popup,()=>{
     const current=documents.find(item=>item.key===row.dataset.key);
     if(!current)return [];
     const index=documents.indexOf(current);
     async function closeMatching(keys){for(const key of keys)await closeTab(key);}
     return [
      {label:'打开此标签',action:()=>activate(current)},
      {label:'关闭标签',action:()=>closeTab(current.key)},
      ...(documents.length>1?[{label:'关闭其他标签',action:()=>closeMatching(documents.filter(item=>item!==current).map(item=>item.key))}]:[]),
      ...(index<documents.length-1?[{label:'关闭右侧标签',action:()=>closeMatching(documents.slice(index+1).map(item=>item.key))}]:[]),
     ];
    },{trigger:()=>tab});
   }
   const [tab,close]=row.children;
   row.classList.toggle('active',selected);
   row.classList.toggle('opening',openingTab===d.key);
   if(openingTab===d.key)tab.setAttribute('aria-busy','true');
   else tab.removeAttribute('aria-busy');
   tab.setAttribute('aria-label',d.label);
   tab.setAttribute('aria-selected',String(selected));
   tab.title=d.label;
   if(tab.lastElementChild.textContent!==d.label)tab.lastElementChild.textContent=d.label;
   tab.onclick=()=>activate(d);
   row.onclick=event=>{if(!event.target.closest('button'))void activate(d);};
   close.title='关闭 '+d.label;close.setAttribute('aria-label',close.title);
   close.onclick=()=>closeTab(d.key);
   if(list.children[index]!==row)list.insertBefore(row,list.children[index]??null);
   if(selected)currentTab=row;
  }
  if(currentTab!==tabInView){currentTab?.scrollIntoView({block:'nearest',inline:'nearest'});tabInView=currentTab;}
  if(focusRow&&!focusRow.isConnected)(currentTab?.firstElementChild??$('world-map-tab')).focus({preventScroll:true});
  if(sessionRestored&&!sessionLoading)recovery.schedule();
 }
 $('document-tabs').addEventListener('keydown',event=>{
  const current=event.target.closest('[role="tab"]');
  if(!current||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  event.preventDefault();
  const tabs=[...$('document-tabs').querySelectorAll('[role="tab"]')];
  const index=tabs.indexOf(current),step=event.key==='ArrowLeft'?-1:1;
  const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+step+tabs.length)%tabs.length;
  tabs[next]?.focus();
 });
 function rememberView(){
  const r=context.getRegion();
  if(!r||macro?.active||context.isCapturing?.())return;
  const key=documentKey(r),camera=context.getCamera();
  if(!camera?.position)return;
  const view=context.getView();
  documents=documents.map(d=>d.key===key?{...d,camera,view}:d);
 }
 const storedView=r=>documents.find(d=>d.key===documentKey(r));
 let recoveryTab,reopenAfterRelink;
 function hideTabRecovery(){recoveryTab=undefined;$('tab-recovery').hidden=true;}
 $('world-map-tab').addEventListener('click',hideTabRecovery);
 function showTabRecovery(d,message,{relink=false,rebuild=false}={}){
  recoveryTab=d.key;
  $('tab-recovery-title').textContent='无法打开「'+d.label+'」';
  $('tab-recovery-message').textContent=message;
  const actions=$('tab-recovery-actions');actions.replaceChildren();
  const action=(label,fn)=>{
   const button=text('button',label);button.type='button';
   button.onclick=async()=>{
    button.disabled=true;
    try{await fn();}catch(error){if(recoveryTab===d.key)$('tab-recovery-message').textContent=String(error);}
    finally{button.disabled=false;}
   };
   actions.append(button);
  };
  if(relink)action('重新关联存档',()=>openWorldSource({relocate:true,document:d}));
  else if(rebuild)action('从存档重建工作版本',async()=>{
   await call('refresh_region',{region_id:d.region.entity_id??d.region.id});
   hideTabRecovery();
  });
  else action('重试打开',()=>activate(d));
  if(d.region.draft_id&&!relink)action('打开工程目录',()=>openProjectFolder(currentProjectId,'project'));
  action('关闭标签',async()=>{hideTabRecovery();await closeTab(d.key);});
  $('tab-recovery').hidden=false;
 }
 async function restoreSession(activateLast=true){
  if(sessionRestored||sessionLoading)return;
  sessionLoading=true;
  const startedFor=workbenchViewEpoch();
  try{
   const saved=await recovery.ready;
   const matching=(saved.tabs??[]).filter(d=>d?.region&&d.key===documentKey(d.region)&&typeof d.region.label==='string')
    .map(d=>({...d,label:d.region.label}));
   documents=[...matching.filter(d=>!documents.some(open=>open.key===d.key)),...documents];
   const last=activateLast&&documents.find(d=>d.key===saved.active);
   renderTabs();
   await refresh();
   if(last&&startedFor===workbenchViewEpoch()&&(!last.region.world_uuid||last.region.world_uuid===currentSource?.world_uuid)&&!busy)await activate(last);
   else if(last&&startedFor===workbenchViewEpoch()&&(!currentSource||currentSource.error||last.region.world_uuid!==currentSource.world_uuid))
    showTabRecovery(last,currentSource?.error??'请选择此标签所属的存档。',{relink:true});
   if(recovery.hasEdits()&&!last)say('工程中有暂存的属性修改。选中对应对象后可继续编辑。');
  }finally{sessionLoading=false;sessionRestored=true;}
 }
 let panoramaCount=0;
 function newPanorama(){
  return run(()=>call('open_world_scene',{view_id:crypto.randomUUID(),label:'全景三维 '+(++panoramaCount)}),'正在打开三维视图…');
 }
 async function activate(d){
  if(openingTab===d.key)return;
  if(!openingTab&&activeKey===d.key&&!macro?.active&&(!d.region.draft_id||drafts.some(item=>item.id===d.region.draft_id)))return;
  rememberView();
  hideTabRecovery();
  const epoch=beginWorkbenchView(),current=()=>epoch===workbenchViewEpoch();
  openingTab=d.key;
  restoringDocument=d.key;
  macro?.beginTabView();
  $('tab-loading-name').textContent=d.label;
  $('tab-loading').hidden=false;
  say('正在打开「'+d.label+'」…');
  renderTabs();macro?.followDocument(true);sync();
  try{
   const prefetched=prefetchedTabs.get(d.key);
   prefetchedTabs.delete(d.key);
   for(let attempt=0;attempt<3&&current();attempt++){
    let prepared=attempt===0&&prefetched&&Date.now()-prefetched.at<30000?await prefetched.promise:undefined;
    if(!current())return;
    prepared??=await prepareTab(d);
    if(!current())return;
    if(prepared.stale)continue;
    $('tab-loading').hidden=false;
    const shown=await context.presentTabView(prepared,current);
    if(!current()||shown.cancelled)return;
    $('tab-loading').hidden=true;
    if(prepared.ticket){
     // Publish in view order even when a previous save still owns the project lock.
     const bind=tabCommit.catch(()=>{}).then(()=>current()?call('commit_tab_view',{ticket:prepared.ticket}):{cancelled:true});
     tabCommit=bind;
     const bound=await bind;
     if(!current()||bound.cancelled)return;
     if(bound.stale)continue;
    }
    say('已打开「'+d.label+'」');
    return shown;
   }
   if(current())throw Error('存档或规划仍在变化，请重新打开此页面');
  }catch(error){
   if(!current())return;
   if(d.region.draft_id&&String(error).includes('草稿已删除或不存在')){
    await draftDeleted(d.region.draft_id);
    say('草稿已不存在，已关闭标签');
   }else{
    const source=await call('world_source').catch(()=>currentSource);
    if(!current())return;
    const relink=!source||!!source.error||!!d.region.world_uuid&&d.region.world_uuid!==source.world_uuid;
    const snapshotMissing=String(error).includes('区域快照不可用');
    const rebuild=snapshotMissing&&!d.region.draft_id&&!d.region.panorama&&!d.region.transient;
    showTabRecovery(d,relink?(source?.error??'请选择此标签所属的存档。'):String(error),{relink,rebuild});
   }
  }finally{
   if(current()){
    openingTab=undefined;
    restoringDocument=null;
    $('tab-loading').hidden=true;
    renderTabs();macro?.followDocument(true);sync();schedulePrefetch();
   }
  }
 }
 function cancelTabView(){
  beginWorkbenchView();
  openingTab=undefined;restoringDocument=null;
  $('tab-loading').hidden=true;
  renderTabs();sync();
 }
 function prepareTab(d){
  const r=d.region;
  if(r.panorama)return call('prepare_tab_view',{kind:'panorama',view_id:r.view_id,label:r.label});
  if(r.draft_id)return call('prepare_tab_view',{kind:'draft',draft_id:r.draft_id,mode:r.preview_mode??'target',
   reveal_changes:r.reveal_changes,region_id:r.id});
  if(!r.transient)return call('prepare_tab_view',{kind:'region',region_id:r.entity_id??r.id});
  const [minX,minY,minZ,maxX,maxY,maxZ]=r.loaded_bounds;
  return call('prepare_tab_view',{kind:'detail',region_id:r.id,view_id:r.view_id,label:r.label,plan_id:r.detail_for_plan_id,
   point:r.focus_position??[(minX+maxX)/2,Math.ceil((minY+maxY)/2),(minZ+maxZ)/2]});
 }
 function schedulePrefetch(){
  clearTimeout(prefetchTimer);
  if(openingTab||busy||macro?.active||documents.length<2)return;
  const epoch=workbenchViewEpoch();
  prefetchTimer=setTimeout(()=>{
   if(epoch!==workbenchViewEpoch()||openingTab||busy||macro?.active)return;
   if(!context.tabPrefetchReady()||prefetching){schedulePrefetch();return;}
   const current=documents.findIndex(d=>d.key===activeKey);
   const next=documents[current+1]??documents[current-1];
   if(!next||prefetchedTabs.has(next.key))return;
   prefetchedTabs.clear();
   const entry={at:Date.now()};
   entry.promise=prepareTab(next).catch(()=>undefined).finally(()=>{if(prefetching===entry)prefetching=null;});
   prefetching=entry;
   prefetchedTabs.set(next.key,entry);
  },550);
 }
 async function draftDeleted(id){
  const key='draft:'+id;
  prefetchedTabs.delete(key);
  documents=closeDocument(documents,key);
  drafts=drafts.filter(d=>d.id!==id);
  if(activeKey===key)activeKey='';
  if(openingTab===key)cancelTabView();
  renderTabs();sync();
  if(context.getRegion()?.draft_id===id&&!openingTab){
   picked=null;
   if(!macro?.active)macro?.returnToMap();
   context.clear({keepWorld:true,keepLocal:true});
  }
  macro?.removeDraft(id);
  void refresh(true).catch(error=>say(String(error)));
  return {draft_id:id,tab_closed:true};
 }
 let namedAction=null;
 function openNamedAction({action,name,kind,deleteLabel,description,confirm}){
  if(busy||context.isCapturing?.())return;
  namedAction={action,name,confirm};
  const deleting=action==='delete',input=$('draft-action-name'),submit=$('draft-action-submit');
  $('draft-action-title').textContent=(deleting?'删除':'重命名')+kind;
  $('draft-action-description').hidden=!deleting;
  $('draft-action-description').textContent=description;
  $('draft-action-name-field').hidden=deleting;
  $('draft-action-field-label').textContent=kind+'名称';
  input.disabled=deleting;
  input.value=name;
  submit.textContent=deleting?deleteLabel:'保存名称';
  submit.classList.toggle('danger',deleting);
  $('draft-action-dialog').showModal();
  if(!deleting){input.focus();input.select();}
 }
 $('draft-action-cancel').onclick=()=>$('draft-action-dialog').close();
 $('draft-action-form').onsubmit=e=>{
  e.preventDefault();
  if(!namedAction||busy)return;
  const {action,name:originalName,confirm}=namedAction;
  const name=$('draft-action-name').value.trim();
  if(action==='rename'&&!name)return;
  namedAction=null;
  $('draft-action-dialog').close();
  if(action==='rename'&&name===originalName)return;
  void confirm(name);
 };
 function openDraftAction(action,draft){
  const {id,label}=draft;
  openNamedAction({action,name:label,kind:'设计方案',deleteLabel:'删除方案',description:'从工坊移除「'+label+'」及其所属方块。可在编辑菜单恢复。',confirm:name=>run(async()=>{
   if(action==='delete'){
    const epoch=workbenchViewEpoch();
    await call('delete_draft',{draft_id:id});
    const sameView=epoch===workbenchViewEpoch();
    await draftDeleted(id);
    if(sameView)say('已删除方案「'+label+'」');
    return {message:'已删除方案「'+label+'」'};
   }
   const updated=await call('update_draft',{draft_id:id,label:name});
   const r=context.getRegion();
   if(!macro?.active&&r?.draft_id===id){
    await call('preview_draft',{draft_id:id,mode:r.preview_mode??'target',keep_camera:true,reveal_changes:r.reveal_changes});
   }
   return {message:'已重命名为「'+updated.label+'」'};
  },action==='delete'?'正在删除方案「'+label+'」…':'正在保存名称…',action!=='delete')});
 }
 function restoreDeletedDraft(){
  return run(async()=>{
   const draft=await call('restore_draft');
   return {message:'已恢复方案「'+draft.label+'」'};
  });
 }
 async function closeTab(key){
  if(recoveryTab===key)hideTabRecovery();
  const position=documents.findIndex(d=>d.key===key);
  const wasActive=(openingTab??activeKey)===key;
  if(openingTab===key)cancelTabView();
  prefetchedTabs.delete(key);
  documents=closeDocument(documents,key);
  if(wasActive)activeKey='';
  renderTabs();sync();
  if(wasActive&&!macro?.active){
   const next=documents[position]??documents.at(-1);
   if(next)await activate(next);
   if(!activeKey){
    if(!context.isCapturing?.())context.clear();
    if(macro)await macro.resumeMap().catch(error=>say(String(error)));
    else{
     $('empty-view').hidden=false;
     $('view-badge').textContent='未打开区域';
     $('object-summary').textContent='未选择对象';
     $('source-state').textContent='无文档';
    }
   }
  }
  sync();
 }
 function renderHistory(){
  $('history-list').replaceChildren();history.forEach((h,i)=>{const row=document.createElement('div');row.className='history-row'+(selectedHistory===h.id?' selected':'');row.append(text('span',String(i+1)),text('span',h.label,'title'),text('span',h.changed+' 处'),text('span',date(h.created_at),'time'));row.onclick=()=>{selectedHistory=h.id;renderHistory();sync();};$('history-list').append(row);});
 }
 async function refresh(fresh=false){
  const data=await readWorkbenchSnapshot({fresh}),{drafts:dd,history:hh,captures:cc,status:ss,workspace:ww}=data;
  await setExtensions(data.extensions,data.template_formats);
  panelHost.sync(data.panels,data.project?.id);
  context.modelsChanged?.(data.models,data.planning);
  drafts=dd;history=hh;captures=cc;if(!history.some(h=>h.id===selectedHistory))selectedHistory=history[0]?.id??'';
  const labels=new Map(dd.map(d=>[d.id,d.label]));
  documents=documents.map(d=>labels.has(d.region.draft_id)?{...d,label:labels.get(d.region.draft_id)}:d);
  currentSource=ss.source;
  currentProjectId=data.project?.id??'primary';
  const name=data.project?.name??ww.label;
  if($('project-name-label').textContent!==name){
   $('project-name-label').textContent=name;
   $('project-name').title='切换工程 · '+name;
   windowAction('title','织境工坊 — '+name);
  }
  const bytes=Object.values(ww.files).reduce((n,x)=>n+x.bytes,0);$('storage-summary').dataset.bytes=String(bytes);$('storage-summary').textContent=ww.region_items+' 个区域 · '+(bytes/1048576).toFixed(1)+' MB';$('storage-summary').title='实际工程数据及有限地形缓存；相同方块内容按哈希复用';
  renderTabs();renderHistory();sync();if(macro)macro.refresh(data).catch(e=>say(String(e)));if(activeDock==='gallery')showGallery();if(activeDock==='versions')showVersions();
 }
 function setRegion(r){
  macro?.showDetail();
  if(activeKey!==documentKey(r))historyScope=null;
  activeKey=documentKey(r);documents=openDocument(documents,r);$('empty-view').hidden=true;
  macro?.followDocument(true);
  if(picked&&(picked.key!==activeKey||picked.snapshot!==r.snapshot_hash)){
   picked=null;
   $('picked-block').textContent='在视口中选择方块';
   $('coordinate-status').textContent='—';
  }
  fillRegionForm(r);
  const draft=r.source==='design_draft',saved=r.source==='saved_anvil_detail';
  $('source-state').textContent=draft?'草稿 r'+r.draft_revision:Number.isInteger(r.construction_y)?'虚空世界':saved?'存档三维':r.is_current_revision===false?'历史版本':r.transient?'实机三维':'实机区域';$('object-kind').textContent=draft?'设计草稿':r.transient?'场景':'区域';
  $('view-badge').textContent=r.label+(draft?' / '+({target:'设计',base:'原始',diff:'差异'}[r.preview_mode]):'');$('source-status').textContent=draft?'设计预览 · 尚未写入实机':saved?'存档数据 · F5 读取实机':'实机数据';
  $('object-summary').textContent=r.transient?(draft?'地图级设计 · 编辑时更新预览':saved?'从配置的存档读取方块，按 F5 重新读取。':'局部存档 · 视角移动不重建地图')+(r.unknown_chunks?.length?'\n周边 '+r.unknown_chunks.length+' 个未知区域未当作空气':''):(r.bounds[3]-r.bounds[0]+1)+' × '+(r.bounds[4]-r.bounds[1]+1)+' × '+(r.bounds[5]-r.bounds[2]+1)+' 方块'+(draft?'\n版本 r'+r.draft_revision:'\n最近核对 '+date(r.last_verified_at??r.captured_at));$('detail-object-action').textContent=r.draft_id?'删除方案':'返回地图';$('b0').closest('.property-section').hidden=!!r.transient;$('notes').closest('.property-section').hidden=!!r.transient&&!draft;$('label').readOnly=!!r.transient&&!draft;
  $('selection').textContent='区域 '+r.id+'\n世界 '+r.world_uuid+'\n内容 '+r.snapshot_hash;
  $('save-notes').hidden=$('label').readOnly;
  if(Number.isInteger(r.construction_y)&&!draft){
   $('source-status').textContent='虚空世界 · 建造网格 Y '+r.construction_y;
   $('object-summary').textContent='选择画笔，在 Y '+r.construction_y+' 的网格上放置第一块方块。';
  }
  if(draft)fields('d',r.bounds);$('layer').min=r.loaded_bounds[1];$('layer').max=r.loaded_bounds[4];$('layer').value=r.loaded_bounds[4];$('layer-number').value=r.loaded_bounds[4];$('single-layer').checked=false;
  if(!r.snapshot_hash||paletteHash!==r.snapshot_hash){
   paletteHash=r.snapshot_hash;
   const counts={};
   for(const state of Object.values(context.getSnapshot()?.blocks??{}))if(!/^minecraft:(air|cave_air|void_air)$/.test(state))counts[state]=(counts[state]??0)+1;
   $('material-palette').replaceChildren();
   for(const [state,count]of Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0,8)){
    const button=text('button',state.replace('minecraft:','').split('[')[0]);
    button.title=state+' · '+count+' 处';
    button.onclick=()=>{$('block-state').value=state;chooseTool('paint');};
    $('material-palette').append(button);
   }
  }
  renderTabs();sync();if(!busy&&!openingTab)say('已打开「'+r.label+'」');
  schedulePrefetch();
 }
 function fillRegionForm(r){
  const values={label:r.label,notes:r.notes??'',...Object.fromEntries(r.bounds.map((value,i)=>['b'+i,value]))};
  const editable=!r.transient||r.source==='design_draft';
  $('detail-pending-edits').hidden=!formValues(editable?editorFormKey(r):null,values);
 }
 async function save(){
  const r=context.getRegion();
  if(!r||r.transient&&!r.draft_id)return call('save_workspace');
  const label=$('label').value,notes=$('notes').value;
  let saved;
  if(r.draft_id){
   saved=await call('update_draft',{draft_id:r.draft_id,label,notes});
   recovery.clear(editorFormKey(r));
   await call('preview_draft',{draft_id:r.draft_id,mode:r.preview_mode??'target',keep_camera:true,reveal_changes:r.reveal_changes});
  }else{
   saved=await call('set_selection',{region_id:r.id,bounds:bounds('b'),label});
   saved=await call('update_region',{region_id:saved.id,label,notes});
   recovery.clear(editorFormKey(r));
  }
  $('detail-pending-edits').hidden=true;
  await call('save_workspace');
  return saved;
 }
 async function draftFromView(r,label,{show=true,focus=r.bounds.slice(0,3).map((n,i)=>(n+r.bounds[i+3])/2)}={}){
  const args={region_id:r.id,label:label.slice(0,120),focus};
  if(r.detail_for_plan_id)Object.assign(args,{plan_id:r.detail_for_plan_id,focus});
  const draft=await call('create_draft',args);
  if(show)await call('preview_draft',{draft_id:draft.id,focus,keep_camera:true});
  return draft;
 }
 async function newDraft(){return run(async()=>{if(macro?.active){const p=macro.getSelected();if(!p)throw Error('请先在地图上选择规划区域');const d=await call('create_draft',{plan_id:p.id,label:p.name+' · 设计'});await call('preview_draft',{draft_id:d.id});return d;}const r=context.getRegion();if(!r)throw Error('请先进入三维场景');return draftFromView(r,r.label+' · 方案 '+(drafts.length+1));});}
 function editedPreviewMode(){return context.getRegion()?.preview_mode==='diff'?'diff':'target';}
 function chooseTool(name){
  if(['box','paint','erase'].includes(name)&&(!context.getRegion()||macro?.active)){say('请先进入局部三维场景');return;}
  if(context.getRegion()?.panorama&&['box','paint','erase'].includes(name)){say('请双击三维表面进入实机细化，再编辑方块');return;}
  if(['paint','erase'].includes(name)){
   const blocked=draftEditBlock();
   if(blocked){say(blocked);return;}
  }
  toolChanged(name);
  if(name==='box')say('范围 · 点击第一个角点');
  if(name==='paint')say('画笔 · 左键点击或拖动添加方块，按住 Shift 起笔可替换原方块');
  if(name==='erase')say('橡皮 · 左键点击或拖动擦除方块');
 }
 function choosePlanningTool(name){return macro?.active?macro.chooseTool(name):chooseTool('plan-'+name);}
 function toolChanged(name){if(context.setTool(name)===false)return;activeTool=name;document.querySelectorAll('[data-tool]').forEach(e=>{e.classList.toggle('active',e.dataset.tool===name);e.setAttribute('aria-pressed',String(e.dataset.tool===name));});$('control-hint').textContent={select:'左键选择 · 右键旋转 · 中键平移 · Alt+左键旋转','plan-area':'拖动或点击两个角点 · Enter 保存','plan-polygon':'逐点圈出边界 · Enter 保存','plan-route':'逐点绘制路线 · Enter 保存','plan-marker':'点击定位标记 · Enter 保存',box:'左键选择两个角点 · 右键旋转 · Esc 退出',paint:'左键点击或拖动 · Shift 替换 · Ctrl+Z 撤销一笔',erase:'左键点击或拖动擦除 · Ctrl+Z 撤销一笔',orbit:'左键或右键旋转 · 中键平移 · 滚轮缩放'}[name];}
 document.querySelectorAll('[data-tool]').forEach(e=>e.onclick=()=>chooseTool(e.dataset.tool));
 const saveBounds=b=>run(async()=>{
  const epoch=workbenchViewEpoch(),result=await call('set_selection',{region_id:context.getRegion().id,bounds:b,label:$('label').value||'区域'});
  if(result?.cancelled||epoch!==workbenchViewEpoch())return result;
  await context.setView({show_selection:true});
  return {message:'已标记范围 '+b.slice(0,3).map((value,i)=>b[i+3]-value+1).join(' × ')+' 格'};
 },'正在保存范围…');
 function assertDraftEditable(){const reason=draftEditBlock();if(reason)throw Error(reason);}
 async function editDraft(args,tool='edit_draft',focus){
  assertDraftEditable();
  const previous=currentDraft()?.revision??context.getRegion()?.draft_revision;
  const result=await call(tool,{...args,preview:{mode:editedPreviewMode(),keep_camera:true,reveal_changes:context.getRegion()?.reveal_changes,focus}});
  if(previous===undefined||result.revision>previous)historyScope='draft';
  return result;
 }
 let brushSession;
 function brushOptions(erase){
  const region=context.getRegion();
  if(!region||macro?.active||openingTab){say('请先进入局部三维场景');return;}
  const blocked=draftEditBlock(region);
  if(blocked){say(blocked);return;}
  const epoch=workbenchViewEpoch();
  if(busy&&brushSession?.epoch!==epoch){say('请等当前操作完成');return;}
  const state=erase?'minecraft:air':$('block-state').value.trim();
  if(!state){say('请先选择画笔材质');return;}
  const freeBounds=region.draft_id?region.sparse_draft:region.transient||region.detail_for_plan_id;
  return {epoch,erase,state,bounds:freeBounds?null:(currentDraft()?.bounds??region.bounds)};
 }
 function paintAt(hit,erase,replace){
  const brush=brushOptions(erase);
  if(!brush)return;
  if(erase&&hit.source==='construction_grid'){say('请点一个要擦除的方块');return;}
  const point=voxelEditPosition(hit,erase,replace);
  if(brush.bounds&&!inVoxelBounds(point,brush.bounds)){say('目标方块超出当前范围');return;}
  return paintStroke(brush,[point]);
 }
 function paintStroke(brush,points){
  const {epoch,state,erase}=brush,region=context.getRegion();
  if(!points.length||!region||epoch!==workbenchViewEpoch())return;
  if(busy&&brushSession?.epoch!==epoch){say('请等当前操作完成');return;}
  const item={points,state,erase},existing=brushSession;
  const session=existing??{epoch,queue:[],draftId:region.draft_id,revision:currentDraft()?.revision??region.draft_revision??0};
  const last=session.queue.at(-1);
  if(points.length===1&&last?.points.length===1&&last.state===state&&last.points[0].every((value,i)=>value===points[0][i]))return;
  brushSession=session;session.queue.push(item);
  const feedback=()=>context.showVoxelEdits?.(session.queue.flatMap(({points,erase})=>points.map(point=>({point,erase}))),epoch);
  feedback();
  if(existing)return;
  return run(async()=>{
   let result,count=0,previewError;
   try{
    while(session.queue.length&&epoch===workbenchViewEpoch()){
     const next=session.queue[0],r=context.getRegion();
     const focus=next.points.findLast(point=>!inVoxelBounds(point,r.loaded_bounds));
     if(!session.draftId){
      const draft=await draftFromView(r,r.label+' · 编辑方案',{show:false,focus:next.points[0]});
      session.draftId=draft.id;
      session.revision=draft.revision;
     }
     if(epoch!==workbenchViewEpoch())break;
     const blocks=next.points.map(([x,y,z])=>({x,y,z,state:next.state}));
     result=await editDraft({draft_id:session.draftId,expected_revision:session.revision,blocks},'edit_draft',focus);
     if(result.revision>session.revision)count+=result.edited_positions??next.points.length;
     session.revision=result.revision;
     previewError=result.preview_error;
     session.queue.shift();feedback();
    }
    if(result)return {...result,message:(count?'已修改 '+count+' 处方块':'目标方块无需修改')+
     (previewError?' · 草稿已保存，预览刷新失败：'+previewError:'')};
    return {cancelled:true};
   }catch(error){
    if(session.queue.length>1)throw Error(String(error)+' · 还有 '+session.queue.length+' 笔修改未完成');
    throw error;
   }finally{
    brushSession=undefined;session.queue.length=0;feedback();
    await refresh(true).catch(error=>say(String(error)));
   }
  },erase?'正在擦除方块…':'正在保存方块修改…',false);
 }
 async function undoContext(redo=false){
  if(context.undoSketch?.(redo))return;
  if(usesPlanningHistory())return macro.undo(redo);
  return run(()=>{
   assertDraftEditable();
   const d=currentDraft(),r=context.getRegion();
   if(d)return call(redo?'redo_draft':'undo_draft',{draft_id:d.id,preview:{mode:r?.preview_mode??'target',keep_camera:true,reveal_changes:r?.reveal_changes}});
   return {message:'当前没有可撤销的草稿改动'};
  });
 }
 $('new-region').onclick=()=>{
  const rect=$('new-region').getBoundingClientRect();
  popup([{label:'新建三维视图',action:newPanorama},{label:'新建区域规划',key:'Ctrl+N',action:()=>choosePlanningTool('area')}],rect.left,rect.bottom);
 };
 $('new-draft').onclick=newDraft;$('save-workspace').onclick=()=>macro?.active?macro.save():run(save);$('save-notes').onclick=()=>run(save);$('save').onclick=()=>run(()=>call('set_selection',{region_id:context.getRegion().id,bounds:bounds('b'),label:$('label').value}));$('refresh').onclick=()=>macro?.active?run(()=>call('open_map',{refresh:true})):context.getRegion()?.panorama?run(()=>call('open_world_scene',{refresh:true,view_id:context.getRegion().view_id,label:context.getRegion().label})):run(()=>call('refresh_region',{region_id:context.getRegion().id}));
 $('undo-context').onclick=()=>undoContext(false);$('redo-context').onclick=()=>undoContext(true);
 $('apply-draft').onclick=()=>{
  if(macro?.active||!context.getRegion()?.draft_id){say('请先打开设计方案');return;}
  return run(async()=>{
   const result=await call('export_draft',{draft_id:context.getRegion().draft_id});
   await invoke('workbench_clipboard',{text:result.path}).catch(()=>{});
   return {message:'已导出方案 · '+result.path};
  },'正在导出方案…');
 };
 for(const mode of ['target','base','diff'])$('draft-'+mode).onclick=()=>run(()=>call('preview_draft',{draft_id:context.getRegion().draft_id,mode,keep_camera:true}));
 $('draft-fill').onclick=()=>run(()=>{const d=currentDraft();if(!d)throw Error('请先创建草稿');return editDraft({draft_id:d.id,fill:{bounds:bounds('d'),state:$('block-state').value}});});
 const templateDialog=$('template-dialog'),templateAxes=['x','y','z'];
 let templateDraft;
 function openTemplate(){
  const region=context.getRegion();
  if(!extensions.building_templates||!region?.draft_id||draftEditBlock(region))return;
  templateDraft=region.draft_id;
  const origin=picked?.key===activeKey&&picked.snapshot===region.snapshot_hash?picked.coordinate:
   region.focus_position??region.loaded_bounds.slice(0,3).map((n,i)=>(n+region.loaded_bounds[i+3])/2);
  templateAxes.forEach((axis,i)=>$('template-'+axis).value=Math.floor(origin[i]));
  $('template-air').checked=false;
  templateDialog.showModal();
 }
 $('template-open').onclick=openTemplate;
 $('template-cancel').onclick=()=>templateDialog.close();
 $('template-browse').onclick=async()=>{
  if(!templateFormats.length)return;
  try{const file=await invoke('pick_design_export',{template:true,formats:templateFormats});if(file&&templateDialog.open)$('template-path').value=file;}
  catch(error){say(String(error));}
 };
 $('template-form').onsubmit=event=>{
  event.preventDefault();
  const args={draft_id:templateDraft,path:$('template-path').value.trim(),
   origin:templateAxes.map(axis=>$('template-'+axis).valueAsNumber),include_air:$('template-air').checked};
  templateDialog.close();
  return run(async()=>{
   if(currentDraft()?.id!==args.draft_id)throw Error('当前草稿已切换，请重新选择模板放置位置');
   const result=await editDraft(args,'import_building_template');
   const info=result.template;
   const skipped=info.skipped_entities+info.skipped_block_entities;
   return {...result,message:'模板导入草稿第 '+result.revision+' 版 · '+info.placed_cells+' 个方块坐标 · '+info.armor_stands+' 个盔甲架 · '+info.block_entities+' 处方块附加数据'+(skipped?' · 跳过 '+skipped+' 个其它实体或方块实体':'')+(result.preview_error?'。预览刷新失败：'+result.preview_error:'')};
  },'正在导入建筑模板…');
 };
 $('detail-object-action').onclick=()=>{const r=context.getRegion();if(!r?.draft_id)return call('open_map');openDraftAction('delete',currentDraft()??{id:r.draft_id,label:r.label});};
 $('undo').onclick=()=>undoContext(false);$('redo').onclick=()=>undoContext(true);
 $('compact').onclick=()=>run(()=>call('compact_storage'));
 $('checkpoint').onclick = () => run(() => call('save_checkpoint', {region_id: versionRegionId()}));
 async function showVersions(){const id = versionRegionId(), ticket = ++versionsEpoch;
  $('version-list').replaceChildren();
  if (!id) { $('version-list').textContent = '打开已保存的区域后可查看版本。'; return; }
  try{const list=await call('list_region_versions',{region_id:id});if(ticket!==versionsEpoch)return;for(const [index,item]of list.entries()){const row=document.createElement('div');row.className='history-row'+(item.id===id?' selected':'');row.append(text('span',String(index+1)),text('span',item.label,'title'),text('span',item.pinned?'检查点':'工作版本'),text('span',date(item.captured_at),'time'));row.onclick=()=>run(()=>call('open_region',{region_id:item.id}));$('version-list').append(row);}}catch(e){say(String(e));}}
 let shownCapture;
 function syncCaptureActions(){
  const toggle=$('capture-multi'),remove=$('capture-delete');
  toggle.disabled=busy||!captures.length;
  toggle.setAttribute('aria-pressed',String(captureMulti));
  toggle.textContent=captureMulti?'退出多选':'多选';
  remove.disabled=busy||(captureMulti?!checkedCaptures.size:!selectedCapture);
  remove.textContent=captureMulti?'删除所选（'+checkedCaptures.size+'）':'删除本组';
  for(const checkbox of $('capture-strip').querySelectorAll('input'))checkbox.disabled=busy;
 }
 function renderCaptureStrip(){
  const strip=$('capture-strip'),focused=document.activeElement;
  const focusId=strip.contains(focused)?focused.dataset.captureId:null;
  const visibleIds=new Set(captures.map(c=>c.capture_id));
  if(!visibleIds.has(selectedCapture))selectedCapture=captures[0]?.capture_id??'';
  for(const id of checkedCaptures)if(!visibleIds.has(id))checkedCaptures.delete(id);
  if(!captures.length)captureMulti=false;
  strip.replaceChildren();
  for(const c of captures){
   const b=document.createElement('button');
   b.append(text('b',c.document_title??'区域预览','capture-name'),text('i',' · ','part-separator'),
    text('small',c.created_at?new Date(c.created_at).toLocaleTimeString('zh-CN'):c.images.length+' 张','capture-time'));
   b.type='button';b.dataset.captureId=c.capture_id;b.title=b.textContent;
   b.classList.toggle('active',selectedCapture===c.capture_id);
   b.setAttribute('aria-pressed',String(selectedCapture===c.capture_id));
   b.onclick=()=>{selectedCapture=c.capture_id;showGallery();};
   const row=text('div','','capture-item');
   if(captureMulti){
    const checkbox=document.createElement('input');
    checkbox.type='checkbox';
    checkbox.dataset.captureId=c.capture_id;
    checkbox.checked=checkedCaptures.has(c.capture_id);
    checkbox.setAttribute('aria-label','选择 '+b.textContent);
    checkbox.onchange=()=>{
     if(checkbox.checked)checkedCaptures.add(c.capture_id);else checkedCaptures.delete(c.capture_id);
     syncCaptureActions();
    };
    row.append(checkbox);
   }
   row.append(b);
   strip.append(row);
   if(focusId===c.capture_id)(row.querySelector(focused.localName)??b).focus({preventScroll:true});
  }
  syncCaptureActions();
 }
 $('capture-multi').onclick=()=>{
  captureMulti=!captureMulti;
  checkedCaptures.clear();
  renderCaptureStrip();
 };
 $('capture-folder').onclick=()=>openProjectFolder(currentProjectId,'captures',selectedCapture||undefined);
 $('capture-retry').onclick=()=>{shownCapture=undefined;void showGallery();};
 $('capture-delete').onclick=()=>{
  const ids=captureMulti?[...checkedCaptures]:[selectedCapture];
  const selected=captures.filter(c=>ids.includes(c.capture_id));
  if(!selected.length)return;
  const groups=selected.length;
  const pictures=selected.reduce((count,c)=>count+c.images.length,0);
  const subject=groups===1?'「'+(selected[0].document_title??'区域预览')+'」这组预览图片':groups+' 组预览图片';
  openNamedAction({action:'delete',name:'',kind:'预览图片',deleteLabel:'删除',
   description:'将删除'+subject+'，共 '+pictures+' 张。',
   confirm:async()=>{
    const result=await run(async()=>{
     const deleted=await call('delete_captures',{capture_ids:selected.map(c=>c.capture_id)});
     let message='已删除 '+deleted.deleted_ids.length+' 组预览图片';
     if(deleted.failures.length)message+='，'+deleted.failures.length+' 组删除失败：'+deleted.failures[0].error;
     if(deleted.storage_warning)message+='，清理存储失败：'+deleted.storage_warning;
     return {message};
    },'正在删除预览图片…');
    if(result)($('capture-multi').disabled?document.querySelector('[data-dock="gallery"]'):$('capture-multi')).focus();
   }});
 };
 async function showGallery(){
  renderCaptureStrip();
  if(shownCapture===selectedCapture)return;
  shownCapture=selectedCapture;
  const ticket=++galleryEpoch,c=captures.find(c=>c.capture_id===selectedCapture),gallery=$('gallery'),meta=$('gallery-meta');
  gallery.replaceChildren();
  $('capture-retry').hidden=true;
  if(!c){meta.textContent='使用相机工具保存预览图片';return;}
  const desc=(c.document_title??'场景')+' · '+c.images.length+' 张'+(c.view?.rotation!==undefined?' · 旋转 '+c.view.rotation+'°':c.view?.min_y!==undefined?' · Y '+c.view.min_y+'–'+c.view.max_y:'');
  meta.textContent=desc+' · 正在载入';
  let failed=0;
  for(const [index,img]of c.images.entries()){
   try{
    const url=await invokeProject('workbench_read_image',{captureId:c.capture_id,index});
    if(ticket!==galleryEpoch)return;
    const b=document.createElement('button'),image=document.createElement('img');
    b.type='button';image.src=url;image.alt=names[img.name]??img.name;
    await image.decode();
    if(ticket!==galleryEpoch)return;
    const caption=image.alt+' · '+img.width+'×'+img.height;
    const label=text('span','','capture-caption');
    label.append(text('b',image.alt,'capture-name'),text('i',' · ','part-separator'),text('small',img.width+'×'+img.height,'capture-size'));
    b.setAttribute('aria-label',caption);b.title=caption;b.append(image,label);
    b.onclick=()=>{
     $('large-image').src=url;$('large-image').alt=image.alt;
     $('image-dialog').showModal();
    };
    gallery.append(b);
   }catch{failed++;}
  }
  if(ticket!==galleryEpoch)return;
  meta.textContent=failed?desc+' · '+failed+' 张读取失败':desc;
  $('capture-retry').hidden=!failed;
 }
 async function capture({preview=false}={}){
  return run(async()=>{
   const view=$('view'),scale=Math.min(devicePixelRatio,1920/view.clientWidth,1920/view.clientHeight);
   const width=Math.max(256,Math.round(view.clientWidth*scale)),height=Math.max(256,Math.round(view.clientHeight*scale));
   const result = macro?.active
    ? await call('capture_map', {view: macro.getView(), width, height})
    : await call('capture_current_view', {width, height});
   await refresh();selectedCapture=result.capture_id ?? result.request_id;dock('gallery');
   if(preview){
    $('large-image').src=await invokeProject('workbench_read_image',{captureId:selectedCapture,index:0});
    $('large-image').alt='完整全景';
    $('image-dialog').showModal();
   }
   return result;
  },preview?'正在绘制完整全景…':undefined);
 }
 const captureVisible = capture;
 $('capture').onclick=()=>captureVisible();$('close-image').onclick=()=>$('image-dialog').close();
 const focusCurrent=()=>macro?.active?macro.fit():context.focus(picked?.key===activeKey&&picked.snapshot===context.getRegion()?.snapshot_hash?picked.coordinate:undefined);
 for(const name of ['isometric','north','south','east','west','top'])$(name).onclick=()=>context.frame(name);$('focus-tool').onclick=focusCurrent;$('axis-x').onclick=()=>context.frame('east');$('axis-y').onclick=()=>context.frame('top');$('axis-z').onclick=()=>context.frame('south');
 let sliceTimer;const cut=()=>{const r=context.getRegion();if(!r)return;const max_y=Number($('layer').value);$('layer-number').value=max_y;context.setView({min_y:$('single-layer').checked?max_y:r.loaded_bounds[1],max_y,show_selection:$('outline').checked,show_grid:$('grid').checked,show_plans:$('planning-overlay').checked,show_invisible:$('invisible-blocks').checked}).catch(e=>say(String(e)));};
 $('layer').oninput=()=>{$('layer-number').value=$('layer').value;clearTimeout(sliceTimer);sliceTimer=setTimeout(cut,90);};$('layer-number').onchange=()=>{$('layer').value=$('layer-number').value;cut();};for(const id of ['single-layer','outline','grid','planning-overlay','invisible-blocks'])$(id).onchange=cut;
 for(const id of ['label','notes',...Array.from({length:6},(_,i)=>'b'+i)])$(id).oninput=()=>say('属性已修改 · Ctrl+S 保存');
 const menu=$('menu-popup');
 let menuTrigger=null;
 function dismissMenu(restore=false){
  menu.hidden=true;
  menuTrigger?.setAttribute('aria-expanded','false');
  if(restore&&menuTrigger?.isConnected)menuTrigger.focus({preventScroll:true});
  menuTrigger=null;
 }
 function popup(items,x,y,{trigger=document.activeElement,keyboard=false}={}){
  dismissMenu();
  items=items.filter((item,index)=>item||index>0&&items[index-1]&&items.slice(index+1).some(Boolean));
  if(!items.some(Boolean))return;
  menuTrigger=trigger;
  if(trigger?.hasAttribute('aria-haspopup'))trigger.setAttribute('aria-expanded','true');
  const dialogs=[...document.querySelectorAll('dialog:modal')];
  (trigger?.closest('dialog:modal')??dialogs.at(-1)??document.body).append(menu);
  menu.replaceChildren();
  menu.setAttribute('role','menu');
  for(const item of items){
   if(!item){const line=document.createElement('hr');line.setAttribute('role','separator');menu.append(line);continue;}
   const b=document.createElement('button');b.type='button';
   b.setAttribute('role','menuitem');b.disabled=!!item.disabled;
   b.append(text('span',item.label));
   if(item.key)b.append(text('kbd',item.key));
   b.onclick=()=>{dismissMenu(true);Promise.resolve().then(item.action).catch(error=>say(String(error)));};
   menu.append(b);
  }
  menu.hidden=false;
  menu.scrollTop=0;
  menu.style.left=Math.max(6,Math.min(x,window.innerWidth-menu.offsetWidth-6))+'px';
  menu.style.top=Math.max(6,Math.min(y,window.innerHeight-menu.offsetHeight-6))+'px';
  const first=menu.querySelector('button:not(:disabled)');
  if(first)first.focus({preventScroll:true});else if(keyboard){menu.tabIndex=-1;menu.focus({preventScroll:true});}
 }
 menu.addEventListener('keydown',event=>{
  if(event.key==='Escape'){
   event.preventDefault();event.stopPropagation();dismissMenu(true);return;
  }
  if(event.key==='Tab'){dismissMenu(true);return;}
  if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
  event.preventDefault();event.stopPropagation();
  const buttons=[...menu.querySelectorAll('button:not(:disabled)')],index=buttons.indexOf(document.activeElement);
  const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:
   (index+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;
  buttons[next]?.focus();
 });
 installDesktopChrome(popup,say);
 function help(){$('shortcut-help').textContent='地图规划\nV 选择与移动　B 框选　O 多边形　P 路线　M 标记　H 平移\n右键拖动旋转，滚轮缩放；双击位置进入三维\n先在光标处核对坐标，拖动控制点调整，Enter 保存，Esc 取消\n选中规划后拖动控制点调整边界；眼睛按钮隐藏／显示\nDelete 删除规划；Ctrl+Z / Ctrl+Y 撤销／重做规划\n\n三维细化\nB 框选规划　O 逐点圈定区域　M 地点标记\n拖动控制点调整，Enter 保存，Esc 取消\nR 旋转工具，左键或右键拖动；中键平移，滚轮缩放\n漫游：WASD 移动，空格上升，C 下降，Shift 加速，右键转向\nP 画笔　E 橡皮；按住左键拖动，松手保存整笔。画笔按住 Shift 起笔可替换\nCtrl+Z / Ctrl+Y 撤销／重做草稿，Ctrl+Enter 导出方案\nF 聚焦当前摆件、方块或选区　7 俯视　1 北向　3 东向　G 网格\n\nCtrl+S 保存　F5 刷新实机　Ctrl+Shift+P 保存预览图片';$('help-dialog').showModal();}
 $('close-help').onclick=()=>$('help-dialog').close();
 const commands={save:()=>macro?.active?macro.save():run(save),checkpoint:()=>$('checkpoint').click(),undo:()=>undoContext(),redo:()=>undoContext(true),'new-region':()=>choosePlanningTool('area'),close:()=>{const key=openingTab??activeKey;if(!macro?.active&&key)return closeTab(key);},apply:()=>$('apply-draft').onclick(),capture:captureVisible,select:()=>chooseTool('select'),'plan-area':()=>choosePlanningTool('area'),'plan-polygon':()=>choosePlanningTool('polygon'),'plan-route':()=>choosePlanningTool('route'),'plan-marker':()=>choosePlanningTool('marker'),paint:()=>chooseTool('paint'),erase:()=>chooseTool('erase'),orbit:()=>chooseTool('orbit'),focus:focusCurrent,grid:()=>{if(macro?.active)return;$('grid').checked=!$('grid').checked;cut();},top:()=>macro?.active?macro.north():context.frame('top'),north:()=>macro?.active?macro.north():context.frame('north'),east:()=>context.frame('east'),refresh:()=>$('refresh').onclick(),help,'delete-block':()=>{if(picked?.key===activeKey&&picked.snapshot===context.getRegion()?.snapshot_hash)paintAt({coordinate:picked.coordinate,normal:[0,1,0]},true,true);}};
 let currentSource=null,currentProjectId='primary',projectBusy=false;
 for(const button of document.querySelectorAll('[data-world-folder-for]')){
  button.onclick=async()=>{
   const input=$(button.dataset.worldFolderFor),dialog=button.closest('dialog');
   const errorField=dialog.querySelector('[role="alert"]');
   button.disabled=true;
   try{
    const directory=await invoke('pick_world_directory',{initialPath:input.value});
    if(directory&&dialog.open){
     input.value=directory;
     errorField.textContent='';
    }
   }catch(error){if(dialog.open)errorField.textContent='无法打开文件夹选择器。'+String(error);}
   finally{button.disabled=false;}
  };
 }
 const projectsDialog=$('projects-dialog'),projectForm=$('create-project-dialog');
 let showHiddenProjects=false,projectsRequest=0;
 async function openProjectFolder(id,kind,captureId){
  try{await invokeProject('open_project_folder',{id,kind,captureId});}
  catch(error){
   if(kind==='captures'&&captureId){
    try{await invokeProject('open_project_folder',{id,kind});say('该组图片目录不可用，已打开工程截图目录。');return;}
    catch{}
   }
   if(projectsDialog.open)$('projects-error').textContent=String(error);
   else say(String(error));
  }
 }
 function askProjectRename(project){
  openNamedAction({action:'rename',name:project.name,kind:'工程',confirm:async name=>{
   try{
    await call('rename_project',{id:project.id,name});
    await refresh();
    if(projectsDialog.open)await openProjects();
    say('工程已重命名为「'+name+'」');
   }catch(error){
    if(projectsDialog.open)$('projects-error').textContent=String(error);
    else say(String(error));
   }
  }});
 }
 async function focusProject(id){
  const result=await call('open_project',{id});
  if(!result?.shown)throw Error('工程窗口未就绪');
  return result;
 }
 function projectAction(label,handler,primary=false){
  const button=text('button',label,primary?'accent':'');
  button.type='button';button.onclick=handler;return button;
 }
 async function modifyProject(tool,args){
  if(projectBusy)return;
  projectBusy=true;
  $('projects-error').textContent='';
  try{
   await call(tool,args);
  }catch(error){
   $('projects-error').textContent=String(error);
   return;
  }finally{projectBusy=false;}
  if(projectsDialog.open)await openProjects();
 }
 function askProjectDelete(project){
  openNamedAction({action:'delete',name:project.name,kind:'工程',deleteLabel:'永久删除',
   description:'永久删除「'+project.name+'」的工程文件夹及其中的存档。工程目录外的关联存档会保留。路径：'+project.project_directory,
   confirm:()=>modifyProject('delete_project',{id:project.id,confirmed:true})});
 }
 async function openProjects(){
  if(projectBusy)return;
  const list=$('project-list'),request=++projectsRequest;
  $('projects-error').textContent='';
  list.replaceChildren(text('li','正在读取工程…','project-list-message'));
  if(!projectsDialog.open)projectsDialog.showModal();
  try{
   const projects=await call('list_projects',{include_hidden:true});
   if(request!==projectsRequest||!projectsDialog.open)return;
   $('projects-visible').setAttribute('aria-pressed',String(!showHiddenProjects));
   const hiddenButton=$('projects-hidden');
   hiddenButton.setAttribute('aria-pressed',String(showHiddenProjects));
   hiddenButton.textContent='已隐藏 '+projects.filter(p=>p.hidden).length;
   list.replaceChildren();
   const filtered=projects.filter(project=>!!project.hidden===showHiddenProjects);
   if(!filtered.length)list.append(text('li',showHiddenProjects?'没有已隐藏的工程':'没有显示中的工程','project-list-message'));
   for(const project of filtered){
    const row=text('li','','project-entry');
    const detail=text('div','','project-entry-detail');
    const name=text('strong',project.name);
    const dimension={'minecraft:the_nether':'下界','minecraft:the_end':'末地'}[project.dimension];
    const label=dimension?project.world+' · '+dimension:project.world;
    const source=text('span',project.error?'存档不可读取':project.source_kind==='project-world'?'工程内存档 · '+label:
     label?'关联存档 · '+label:'空白规划');
    if(project.directory)source.title=project.directory;
    detail.append(name,source);row.append(detail);
    const actions=text('div','','project-entry-actions');
    if(project.current){
     row.classList.add('current-project');
     detail.append(text('span','当前工程','project-indicator'));
    }else{
     const activate=action=>async()=>{
      if(projectBusy)return;
      projectBusy=true;
      const enabled=[...list.querySelectorAll('button:not(:disabled)')];
      for(const button of enabled)button.disabled=true;
      $('projects-error').textContent='';
      try{await action(project.id);projectsDialog.close();}
      catch(error){$('projects-error').textContent=String(error);}
      finally{projectBusy=false;for(const button of enabled)button.disabled=false;}
     };
     if(!showHiddenProjects)actions.append(project.running?projectAction('显示窗口',activate(focusProject),true):
      projectAction('切换到此工程',activate(context.switchProject),true));
    }
    const visibility=projectAction(project.hidden?'恢复显示':'从列表隐藏',
     ()=>modifyProject('set_project_hidden',{id:project.id,hidden:!project.hidden}),project.hidden);
    if(project.hidden)actions.append(visibility);
    const more=text('details','','project-entry-more'),summary=text('summary','更多');
    const menu=text('div','','project-entry-menu');
    summary.setAttribute('aria-label',project.name+'的更多操作');
    more.append(summary,menu);
    more.addEventListener('toggle',()=>{
     if(more.open)for(const other of list.querySelectorAll('details[open]'))if(other!==more)other.open=false;
    });
    if(!project.current&&!project.running&&!showHiddenProjects)menu.append(projectAction('新窗口打开',async()=>{
     if(projectBusy)return;
     projectBusy=true;
     try{await focusProject(project.id);projectsDialog.close();}
     catch(error){$('projects-error').textContent=String(error);}
     finally{projectBusy=false;}
    }));
    menu.append(projectAction('重命名',()=>askProjectRename(project)),
     projectAction('打开工程目录',()=>openProjectFolder(project.id,'project')));
    if(project.directory&&!project.error)menu.append(projectAction('打开存档目录',()=>openProjectFolder(project.id,'save')));
    if(!project.hidden)menu.append(visibility);
    if(project.id!=='primary'){
     const remove=projectAction('永久删除工程…',()=>askProjectDelete(project));
     remove.classList.add('project-delete-action');
     remove.disabled=project.current||project.running;
     if(remove.disabled)remove.title='关闭该工程的窗口后再删除';
     menu.append(remove);
    }
    actions.append(more);
    row.append(actions);list.append(row);
   }
  }catch(error){if(request===projectsRequest){list.replaceChildren();$('projects-error').textContent=String(error);}}
 }
 function projectSourceChanged(){
  const saved=$('create-project-type').value==='save';
  $('create-project-path-field').hidden=!saved;
  $('create-project-path').required=saved;
 }
 function openProjectForm(type='blank',directory='',dimension=''){
  if(projectBusy)return;
  if(projectsDialog.open)projectsDialog.close();
  $('create-project-name').value=type==='void'?'虚空世界':type==='save'&&directory?directory.split(/[\\/]/).filter(Boolean).at(-1)?.slice(0,64)??'':'';
  $('create-project-type').value=type;
  $('create-project-path').value=directory;
  $('create-project-dimension').value=dimension;
  $('create-project-error').textContent='';
  projectSourceChanged();
  projectForm.showModal();
  $('create-project-name').select();
 }
 $('project-name').onclick=()=>{showHiddenProjects=false;return openProjects();};
 $('projects-visible').onclick=()=>{if(!projectBusy){showHiddenProjects=false;return openProjects();}};
 $('projects-hidden').onclick=()=>{if(!projectBusy){showHiddenProjects=true;return openProjects();}};
 $('projects-close').onclick=()=>projectsDialog.close();
 $('start-project-form').onclick=()=>openProjectForm();
 $('create-project-cancel').onclick=()=>{if(!projectBusy)projectForm.close();};
 projectForm.addEventListener('cancel',event=>{if(projectBusy)event.preventDefault();});
 $('create-project-type').onchange=projectSourceChanged;
 $('create-project-form').onsubmit=async event=>{
  event.preventDefault();
  if(projectBusy)return;
  const type=$('create-project-type').value;
  const args={name:$('create-project-name').value,type};
  if(type==='save')Object.assign(args,{directory:$('create-project-path').value,dimension:$('create-project-dimension').value||undefined});
  const submit=$('create-project-submit');
  const errorField=$('create-project-error');
  let created,openError;
  projectBusy=true;submit.disabled=true;errorField.textContent='';
  try{
   created=await call('create_project',args);
   await focusProject(created.id);
   projectForm.close();
  }catch(error){
   if(created){openError=error;projectForm.close();}
   else errorField.textContent=String(error);
  }finally{projectBusy=false;submit.disabled=false;}
  if(openError){
   await openProjects();
   $('projects-error').textContent='工程已保存，可从列表重试打开。'+String(openError);
  }
 };
 async function openWorldSource({relocate=false,document:openDocument}={}){
  const source=await call('world_source');
  reopenAfterRelink=openDocument;
  $('world-source-path').value=source?.directory??'';
  $('world-source-dimension').value=source?.dimension??'';
  $('world-source-error').textContent=source?.error??'';
  $('world-source-relocate').checked=relocate&&!!source?.directory;
  $('world-source-relocate-label').hidden=!source?.directory;
  $('world-source-dialog').showModal();
 }
 function openNewWorld(){
  if(currentSource&&!currentSource.error){openProjectForm('void');return;}
  $('new-world-name').value='虚空世界';
  $('new-world-error').textContent='';
  $('new-world-dialog').showModal();
  $('new-world-name').select();
 }
 $('new-world-start').onclick=openNewWorld;
 $('open-world-start').onclick=()=>openWorldSource().catch(error=>say(String(error)));
 $('cancel-new-world').onclick=()=>$('new-world-dialog').close();
 $('new-world-form').onsubmit=async event=>{
  event.preventDefault();
  if(busy)return;
  $('new-world-error').textContent='';
  $('create-new-world').disabled=true;
  try {
   await run(async()=>{
    let world;
    try{world=await call('create_void_world',{name:$('new-world-name').value});}
    catch(error){$('new-world-error').textContent=String(error);throw error;}
    $('new-world-dialog').close();
    await macro.open();
    const [x,y,z]=world.void_world.spawn;
    await call('browse_world',{x,y,z,view_id:crypto.randomUUID(),label:world.world,plan_id:world.plan_id});
    return {message:'已创建「'+world.world+'」 · 选择画笔，在网格上放置方块'};
   },'正在创建虚空世界…');
  }finally{$('create-new-world').disabled=false;}
 };
 $('world-source-cancel').onclick=()=>$('world-source-dialog').close();
 $('world-source-new-project').onclick=()=>{
  const directory=$('world-source-path').value;
  const dimension=$('world-source-dimension').value;
  $('world-source-dialog').close();
  openProjectForm('save',directory,dimension);
 };
 $('world-source-form').onsubmit=async event=>{
  event.preventDefault();
  if(busy)return;
  setBusy(true);
  try{
   const directory=$('world-source-path').value;
   const dimension=$('world-source-dimension').value||undefined;
   if($('world-source-relocate').checked)await call('relocate_world_source',{directory,dimension,confirm_legacy:true});
   else await call('save_world_source',{directory,dimension});
   $('world-source-dialog').close();
   await macro.open();
   await refresh();
   if(reopenAfterRelink&&documents.some(d=>d.key===reopenAfterRelink.key))await activate(reopenAfterRelink);
   reopenAfterRelink=undefined;
  }catch(error){$('world-source-error').textContent=String(error);say(String(error));}
  finally{setBusy(false);}
 };
 async function backupCurrentProject(){
  const directory=await invoke('pick_world_directory',{initialPath:'',title:'选择工程备份的保存位置'});
  if(directory)await run(async()=>{
   await recovery.flush();
   const backup=await call('backup_project',{directory});
   return {message:'工程备份已校验 · '+backup.directory};
  },'正在备份工程…');
 }
 async function restoreBackup(){
  const directory=await invoke('pick_world_directory',{initialPath:'',title:'选择织境工程备份文件夹'});
  if(directory)await run(async()=>{
   const project=await call('restore_project_backup',{directory});
   try{await focusProject(project.id,false);}
   catch(error){return {message:'恢复完成，可从工程列表打开「'+project.name+'」 · '+String(error)};}
   return {message:'已恢复为新工程「'+project.name+'」'};
  },'正在校验并恢复工程…');
 }
 const menus={file:[['世界存档来源',openWorldSource],['建立区域规划','new-region','Ctrl+N'],['保存工作区','save','Ctrl+S'],['保存检查点','checkpoint','Ctrl+Shift+S'],null,['刷新存档','refresh','F5'],['关闭当前标签页','close','Ctrl+W']],edit:[['撤销当前编辑','undo','Ctrl+Z'],['重做当前编辑','redo','Ctrl+Y'],['恢复最近删除的方案',restoreDeletedDraft],null,['导出方案','apply','Ctrl+Enter']],view:[['聚焦','focus','F'],['俯视','top','7'],['北向','north','1'],['东向','east','3'],null,['网格开关','grid','G'],['重置布局',()=>{localStorage.removeItem('terraweave-layout');location.reload();}]],tools:[['选择',()=>macro?.active?macro.chooseTool('select'):chooseTool('select'),'V'],['框选规划','plan-area','B'],['多边形规划','plan-polygon','O'],['绘制路线','plan-route'],['地点标记','plan-marker','M'],null,['方块画笔','paint','P'],['方块橡皮','erase','E'],['保存预览图片','capture','Ctrl+Shift+P'],['整理未引用缓存',()=>run(()=>call('compact_storage'))]],help:[['快捷键与操作','help','F1']]};
 menus.file.unshift(['切换工程',openProjects],['新建工程',()=>openProjectForm()],
  ['在新工程打开存档',()=>openProjectForm('save')],['转换地图建筑版本',openDesignConversion],
  ['检查世界存档版本差异',openWorldVersionAudit],
  ['重命名当前工程',()=>askProjectRename({id:currentProjectId,name:$('project-name-label').textContent})],
  ['打开工程目录',()=>openProjectFolder(currentProjectId,'project')],
  ['打开导出目录',()=>openProjectFolder(currentProjectId,'exports')],
  ['打开存档目录',()=>openProjectFolder(currentProjectId,'save')],
  ['打开预览图片目录',()=>openProjectFolder(currentProjectId,'captures')],
  ['备份当前工程',backupCurrentProject],['恢复工程备份',restoreBackup],null,['模型库',openModels],['新建世界',openNewWorld]);
 let pluginWorkspace;
 const openPlugins=async()=>{
  try{
    const open=await (pluginWorkspace??=import('./plugin-workspace.js').then(({mountPluginWorkspace})=>
    mountPluginWorkspace({selectedPlan:()=>macro?.getSelected(),currentDraft,showMenu:popup,
     copyText:value=>invoke('workbench_clipboard',{text:value}),extensionsChanged:async(flags,formats,panels,renderChanged)=>{
     panelHost.sync(panels,currentProjectId);await setExtensions(flags,formats);
     if(renderChanged)await context.renderPluginsChanged?.();
    },openPanel:(plugin,intent)=>panelHost.open(plugin,intent),
     openFeature:id=>({model_library:openModels,building_templates:openTemplate,mod_render:context.openRenderSettings})[id]?.(),
     locateIssue:async([x,y,z])=>{
      try{
       if(!macro.active)await macro.resumeMap();
       macro.locate({x,z,height:y??null,blockY:y??null},true);
       say('已定位阻挡点 · X '+x+' / Z '+z);
      }catch(error){say(String(error));}
     },
     openDraft:result=>run(async()=>{
     historyScope='draft';
     await call('preview_draft',{draft_id:result.draft_id,focus:result.focus,mode:'diff',reveal_changes:true});
     return {message:'已保存生成草稿 r'+result.draft_revision+' · 保留手改 '+result.manual_conflicts.count+' 格'};
    },'正在打开生成草稿…')})));
   await open();
  }catch(error){pluginWorkspace=undefined;say(String(error));}
 };
 menus.tools.unshift(['插件',openPlugins],null);
 menus.view.unshift(['全屏预览',toggleFullscreen,'F11'],['新建三维视图',newPanorama]);
 menus.view.push(['外观与主题',openAppearance],['渲染设置',context.openRenderSettings]);
 function menuItems(group){
  const buttons={undo:'undo-context',redo:'redo-context',apply:'apply-draft',checkpoint:'checkpoint',capture:'capture',refresh:'refresh'};
  return menus[group].filter(item=>item?.[1]!==openModels||extensions.model_library).map(item=>item?{
   label:item[0],key:item[2],disabled:item[1]==='close'&&(macro?.active||!activeKey)||
    !!$(buttons[item[1]])?.disabled||macro?.active&&['paint','erase','east','grid'].includes(item[1]),
   action:typeof item[1]==='function'?item[1]:commands[item[1]]
  }:null);
 }


 mountInspectorGroups();
 document.querySelectorAll('[data-menu]').forEach(button=>{
  button.setAttribute('aria-haspopup','menu');
  button.setAttribute('aria-expanded','false');
  function open(event,keyboard){
   event.stopPropagation();
   const rect=button.getBoundingClientRect();
   popup(menuItems(button.dataset.menu),rect.left,rect.bottom,{trigger:button,keyboard});
  }
  button.onpointerdown=event=>{
   if(event.button!==0)return;
   event.preventDefault();
   if(menuTrigger===button&&!menu.hidden)dismissMenu(true);
   else open(event,false);
  };
  button.onkeydown=event=>{
   if(!['Enter',' ','ArrowDown'].includes(event.key))return;
   event.preventDefault();open(event,true);
  };
 });
 document.addEventListener('pointerdown',e=>{if(!e.target.closest('#menu-popup')&&!e.target.closest('[data-menu]'))dismissMenu();});
 window.addEventListener('resize',()=>dismissMenu());
 document.addEventListener('wheel',e=>{if(!menu.hidden&&!menu.contains(e.target))dismissMenu();},{capture:true,passive:true});
 document.addEventListener('keydown',e=>{if(e.defaultPrevented)return;if(e.key==='Escape'){if(!menu.hidden){e.preventDefault();dismissMenu(true);}return;}if(!menu.hidden)return;if(document.querySelector('dialog[open]'))return;if(openingTab&&!(e.key.toLowerCase()==='w'&&(e.ctrlKey||e.metaKey)))return;const editing=!!e.target.closest('input,textarea,select,[contenteditable=true]');if(macro?.active&&!editing&&!e.ctrlKey&&!e.metaKey){const keys={v:'select',b:'area',o:'polygon',p:'route',m:'marker',h:'pan'};if(keys[e.key.toLowerCase()]){e.preventDefault();macro.chooseTool(keys[e.key.toLowerCase()]);return;}if(e.key==='Delete'){e.preventDefault();macro.deleteSelected();return;}if(e.key.toLowerCase()==='f'){macro.fit();return;}if(e.key==='7'||e.key==='1'){macro.north();return;}}const key=editorShortcut(e,editing);if(key&&commands[key]){e.preventDefault();if(macro?.active&&key==='new-region')macro.chooseTool('area');else if(key==='capture')captureVisible();else if(macro?.active&&key==='save')macro.save();else commands[key]();}});
 $('enter-3d').onclick = () => {
  if (!macro?.active) return;
  if (macro.getSelected()) macro.enterDetail();
  else macro.panorama();
 };
 document.querySelector('[data-mode="live"]').onclick = () => {
  if (macro && !macro.active) macro.resumeMap().catch(e => say(String(e)));
 };
 mountSplitters();
 function planningHistory(state){$('history-list').replaceChildren();for(const entry of [...(state.history??[])].reverse()){const row=document.createElement('div');row.className='history-row';row.append(text('span',String(entry.id+1)),text('span',entry.label,'title'),text('span','规划'),text('span',entry.at?date(entry.at):'','time'));$('history-list').append(row);}$('history-info').textContent='地图规划 · 可撤销 '+state.undo_count+' / 可重做 '+state.redo_count;$('undo').disabled=busy||!state.undo_count;$('redo').disabled=busy||!state.redo_count;$('undo-context').disabled=busy||!state.undo_count;$('redo-context').disabled=busy||!state.redo_count;$('undo').textContent='撤销规划';$('redo').textContent='重做规划';$('undo-context').title='撤销规划';$('redo-context').title='重做规划';}
 refresh().then(()=>{if(!context.getRegion())say('准备就绪 · 在地图总览中选区规划');}).catch(e=>say(String(e)));
 return {capture,get painting(){return !!brushSession;},get modelEditingEnabled(){return !!extensions.model_library;},get busy(){return busy||sessionLoading||!!openingTab;},get loadingDocument(){return !!openingTab;},cancelTabView,requestedRegion:()=>documents.find(d=>d.key===openingTab)?.region,recovery,restoreSession,formValues,setRegion,draftDeleted,openDraftAction,openNamedAction,rememberView,storedView,restoringView(r){return restoringDocument===documentKey(r)?storedView(r):null;},refresh:()=>refresh().catch(e=>say(String(e))),showMenu:popup,copyText:value=>invoke('workbench_clipboard',{text:value}),say,saveBounds,brushOptions,paintStroke,toolChanged,run,planningHistory,usePlanningHistory(){historyScope='plan';},bindMap(map){macro=map;},updateDraftSummary(draft){drafts=drafts.map(d=>d.id===draft.id&&d.revision<=draft.revision?draft:d);sync();},mapActive(active){if(active){context.endModelEdit?.();context.cancelVoxelStroke?.();}renderTabs();sync();},markDone(){},picked(p,state,appearance){picked={coordinate:p,key:activeKey,snapshot:context.getRegion()?.snapshot_hash};fields('d',[...p,...p]);const details=appearance?.kind==='container'
  ?[appearance.name,...(appearance.loot_pending?['战利品尚未生成']:[]),...appearance.slots.map(s=>'格 '+(s.slot+1)+' · '+s.item+' × '+s.count)].filter(Boolean):[];
  $('picked-block').textContent=[p.join(', '),state,...details].join('\n');$('coordinate-status').textContent=p.join(' / ');},stats(n){$('render-stats').textContent=n.toLocaleString()+' 方块';},setViewFields(view){$('layer').value=view.max_y;$('layer-number').value=view.max_y;$('single-layer').checked=view.min_y===view.max_y;$('outline').checked=view.show_selection;$('grid').checked=view.show_grid??false;$('planning-overlay').checked=view.show_plans??false;$('invisible-blocks').checked=view.show_invisible??false;document.querySelectorAll('[data-display-mode]').forEach(e=>e.classList.toggle('active',e.dataset.displayMode===(view.display_mode??'scene')));if(sessionRestored&&!sessionLoading)recovery.schedule();},setLimits(value){$('limits').textContent=value;}};
}
