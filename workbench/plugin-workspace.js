import {callWorkbench} from './workbench-api.js';
import {bindContextMenu} from './context-menu.js';
import './plugin-workspace.css';

const reasons={
 road_crossing:'道路需要门洞或调整路线',unsupported_ground:'地面未知或不适合落脚',
 steep_step:'墙线相邻地面高差过大',unsupported_foundation:'基础落差过大',
 gate_needs_level_approach:'门洞入口需要较平坦的地面',unknown_or_outside_world:'未知区块或超出世界高度',
 existing_block:'已有方块',
};

function issueReason(issue){
 if(issue.reason!=='unsupported_ground')return reasons[issue.reason]??issue.reason;
 const block=issue.state?.split('[')[0];
 const text=block==='minecraft:water'?'水面，墙基无法落脚':!block?'没有读到地表数据':'地表不适合落脚 · '+block.replace(/^minecraft:/,'');
 return issue.wall_side?text+'（墙脚或塔墩外沿）':text;
}

function element(tag,text){
 const node=document.createElement(tag);
 if(text!==undefined)node.textContent=text;
 return node;
}

export function mountPluginWorkspace({selectedPlan,currentDraft,openDraft,openFeature,extensionsChanged,openPanel,locateIssue,showMenu,copyText}){
 const dialog=element('dialog');
 dialog.id='workbench-plugins';
 dialog.setAttribute('aria-labelledby','workbench-plugins-heading');
 const heading=element('h2','插件');
 heading.id='workbench-plugins-heading';
 const list=element('div'),editor=element('form'),status=element('p'),details=element('ul');
 status.setAttribute('role','status');
 list.className='plugin-list';
 editor.className='plugin-editor';
 details.className='plugin-results';
 const header=element('header'),content=element('div'),footer=element('footer'),footerActions=element('div');
 header.className='plugin-header';content.className='plugin-scroll';footer.className='plugin-footer';
 status.className='plugin-status';footerActions.className='plugin-actions plugin-footer-actions';
 const filters=element('div'),selection=element('div'),search=element('input'),filter=element('select');
 filters.className='plugin-filters';selection.className='plugin-selection';
 search.type='search';search.placeholder='搜索插件名称或 ID';search.setAttribute('aria-label','搜索插件');
 filter.setAttribute('aria-label','筛选插件');
 for(const [value,title] of [['all','所有插件'],['mod_render','模组适配'],['enabled','已启用'],['disabled','已停用'],['error','有错误']])filter.add(new Option(title,value));
 const selectVisible=element('input'),selectionLabel=element('label'),batchActions=element('div');
 const selectedCount=element('span'),enableSelected=element('button','启用所选'),disableSelected=element('button','停用所选');
 selectVisible.type='checkbox';selectionLabel.className='plugin-select-all';
 selectionLabel.append(selectVisible,element('span','选择当前结果'));
 batchActions.className='plugin-actions plugin-batch';batchActions.hidden=true;
 selectedCount.setAttribute('aria-live','polite');
 filters.append(search,filter);
 batchActions.append(selectedCount,enableSelected,disableSelected);
 selection.append(selectionLabel,batchActions);
 const picker=element('input');
 picker.type='file';
 picker.accept='.twplugin.json,.json';
 picker.multiple=true;
 picker.hidden=true;
 const install=element('button','从文件安装或更新…'),close=element('button','关闭');
 install.className='plugin-install';close.className='plugin-close';
 install.onclick=()=>picker.click();
 close.onclick=()=>dialog.close();
 header.append(heading,filters,selection);
 content.append(list,editor,details);
 footerActions.append(install,close);
 footer.append(status,footerActions);
 dialog.append(header,content,picker,footer);
 document.body.append(dialog);
 let selected,working=false,refreshPending=false,catalog=[];
 const checked=new Set(),locked=new Set();
 const matches=plugin=>{
  const query=search.value.trim().toLocaleLowerCase();
  const wanted=filter.value;
  return (!query||[plugin.title,plugin.id,plugin.description].some(value=>value?.toLocaleLowerCase().includes(query)))&&
   (wanted==='all'||wanted===plugin.kind||wanted==='enabled'&&plugin.enabled||wanted==='disabled'&&!plugin.enabled||wanted==='error'&&!!plugin.error);
 };
 function updateBatch(){
  const canCheck=catalog.filter(plugin=>!plugin.error&&matches(plugin));
  const visibleChecked=canCheck.filter(plugin=>checked.has(plugin.id)).length;
  selectVisible.disabled=working||!canCheck.length;
  selectVisible.checked=visibleChecked>0&&visibleChecked===canCheck.length;
  selectVisible.indeterminate=visibleChecked>0&&visibleChecked<canCheck.length;
  selectedCount.textContent=checked.size?'已选 '+checked.size+' 项':'';
  batchActions.hidden=!checked.size;
  enableSelected.disabled=working||!catalog.some(plugin=>checked.has(plugin.id)&&!plugin.enabled);
  disableSelected.disabled=working||!catalog.some(plugin=>checked.has(plugin.id)&&plugin.enabled);
 }
 search.oninput=filter.onchange=()=>display(catalog);
 selectVisible.onchange=()=>{
  const visible=catalog.filter(plugin=>!plugin.error&&matches(plugin));
  for(const plugin of visible)selectVisible.checked?checked.add(plugin.id):checked.delete(plugin.id);
  display(catalog);
 };
 async function setSelection(enabled){
  return run(async()=>{
   const ids=catalog.filter(plugin=>checked.has(plugin.id)&&plugin.enabled!==enabled).map(plugin=>plugin.id);
   const updated=await callWorkbench('set_workbench_plugins_enabled',{plugin_ids:ids,enabled});
   checked.clear();
   if(selected&&!enabled&&ids.includes(selected.id))edit(null);
   display(updated.plugins);
   await extensionsChanged(updated.extensions,updated.template_formats,updated.panels,updated.render_changed);
   status.textContent=(enabled?'已启用 ':'已停用 ')+ids.length+' 个插件';
  });
 }
 enableSelected.onclick=()=>void setSelection(true);
 disableSelected.onclick=()=>void setSelection(false);
 function refreshCatalog(){
  if(!dialog.open)return;
  if(working){refreshPending=true;return;}
  void run(async()=>{
   const {plugins}=await callWorkbench('list_workbench_plugins');
   if(selected&&!plugins.some(p=>p.id===selected.id&&p.enabled&&p.version===selected.version))edit(null);
   display(plugins);status.textContent='';
  });
 }
 window.addEventListener('workbench-plugins-changed',refreshCatalog);
 const disabled=value=>{
  working=value;
  dialog.toggleAttribute('aria-busy',value);
  if(value){
   for(const control of dialog.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled)')){
    control.disabled=true;locked.add(control);
   }
  }else{
   for(const control of locked)control.disabled=false;
   locked.clear();
  }
  updateBatch();
 };
 async function run(fn){
  if(working)return;
  details.replaceChildren();
  status.textContent='正在处理…';
  disabled(true);
  try{await fn();}catch(error){status.textContent=String(error.message??error);}
  finally{disabled(false);if(refreshPending){refreshPending=false;refreshCatalog();}}
 }
 function edit(plugin){
  selected=plugin;
  editor.replaceChildren();
  status.textContent='';
  details.replaceChildren();
  if(!plugin)return;
  const draft=currentDraft();
  const existing=draft?.generator?.plugin_id===plugin.id?draft:null;
  const plan=selectedPlan(),planId=existing?.plan_id??plan?.id,wall=plugin.kind==='wall';
  editor.append(element('h3',existing?'调整「'+existing.label+'」':plugin.title));
  if(!planId||(wall&&!existing&&plan?.type!=='route')){
   editor.append(element('p',wall?'在地图总览用「路线」画出墙的走向，按 Enter 保存，再选中这条路线。':'请在地图上选择一个规划。'));
   return;
  }
  const defaults=wall?element('details'):null,fieldGroup=wall?element('div'):editor;
  const scope=wall?element('select'):null;
  let customScope;
  if(wall){
   const label=element('label','生成范围');label.className='wall-scope';label.append(scope);
   customScope=new Option('自定义试段','custom');
   scope.add(new Option('24 格试段','24'));scope.add(new Option('全线','0'));scope.add(customScope);
   editor.append(label);
   defaults.className='wall-parameters';fieldGroup.className='wall-parameter-grid';
   defaults.append(element('summary','调整参数'),fieldGroup);
  }
  const inputs={};
  const keys=wall?['height','tower_spacing','gate_at','trial_length']:Object.keys(plugin.fields);
  for(const key of keys){
   const field=plugin.fields[key];
   const label=element('label',field.label),input=element('input');
   input.type='number';
   input.min=field.min;
   input.max=field.max;
   input.step=1;
   input.value=existing?.generator.settings[key]??(key==='trial_length'?24:field.default);
   input.required=true;
   if(defaults)input.addEventListener('invalid',()=>{defaults.open=true;});
   inputs[key]=input;
   label.append(input);
   fieldGroup.append(label);
  }
  let preview;
  const actions=element('div'),check=element('button','检查生成范围'),apply=element('button','保存为草稿');
  actions.className='plugin-actions';
  check.type='submit';
  apply.type='button';
  function syncScope(){
   if(!wall)return;
   const length=inputs.trial_length.valueAsNumber;
   customScope.hidden=length===24||length===0;
   customScope.text=Number.isFinite(length)?length+' 格试段':'自定义试段';
   scope.value=customScope.hidden?String(length):'custom';
   check.textContent=length===0?'检查全线':'检查试段';
  }
  function resetResult(){
   preview=undefined;apply.hidden=!wall;apply.disabled=true;
   status.textContent='';details.replaceChildren();
  }
  syncScope();resetResult();
  if(scope)scope.onchange=()=>{
   if(scope.value==='custom')return;
   inputs.trial_length.value=scope.value;
   syncScope();resetResult();
  };
  editor.oninput=event=>{if(event.target!==scope){syncScope();resetResult();}};
  const args=()=>({plan_id:planId,...(existing?{draft_id:existing.id}:{}),
   settings:Object.fromEntries(Object.entries(inputs).map(([key,input])=>[key,input.valueAsNumber]))});
  editor.onsubmit=event=>{
   event.preventDefault();
   resetResult();
   void run(async()=>{
    preview=await callWorkbench(plugin.tool,args());
    const {blocked,manual_conflicts:manual,layout}=preview;
    const route=layout?.route_cells?(' · 路线 '+layout.route_cells+'/'+layout.full_route_cells+' 格'):'';
    status.textContent=wall?(blocked.count?'有 '+blocked.count+' 处阻挡。定位后调整墙线，再检查一次。':
     preview.apply_token?'检查通过 · '+preview.proposed_positions+' 格可保存'+route:'该段没有需要保存的方块'):
     '本次变动 '+preview.proposed_positions+' 格'+route+' · 阻挡 '+blocked.count+' · 保留手改 '+manual.count;
    if(wall&&manual.count)status.textContent+=' · 保留手改 '+manual.count+' 处';
    for(const issue of blocked.examples){
     const [x,y,z]=issue.coordinate,location=Number.isInteger(y)?[x,y,z].join(', '):'X '+x+' · Z '+z;
     const row=element('li');row.className='plugin-result-row';
     row.append(element('span',location+' · '+issueReason(issue)));
     if(locateIssue){
      const locate=element('button','定位');locate.type='button';
      locate.setAttribute('aria-label','定位 '+location);
      locate.onclick=()=>{dialog.close();void locateIssue(issue.coordinate);};
      row.append(locate);
     }
     details.append(row);
    }
    for(const issue of manual.examples)details.append(element('li',issue.coordinate.join(', ')+' · 保留 '+issue.current));
    apply.hidden=!wall&&!preview.apply_token;
    apply.disabled=!preview.apply_token;
   });
  };
  apply.onclick=()=>void run(async()=>{
   if(!preview?.apply_token)return;
   const result=await callWorkbench(plugin.tool,{...args(),apply_token:preview.apply_token});
   dialog.close();
   await openDraft(result);
  });
  actions.append(check,apply);
  editor.append(actions);
  if(defaults)editor.append(defaults);
 }
 function codeTools(plugin){
  selected=plugin;
  editor.replaceChildren(element('h3',plugin.title));
  details.replaceChildren();
  status.textContent=plugin.error??'';
  for(const command of plugin.commands??[]){
   const button=element('button',command.title??command.name);
   button.type='button';
   button.onclick=()=>{
    const form=element('form'),inputs=[];
    for(const [name,spec] of Object.entries(command.inputSchema.properties)){
     const label=element('label',spec.title??name),input=element('input');
     const datatype=spec.type;
     input.type=datatype==='boolean'?'checkbox':['integer','number'].includes(datatype)?'number':'text';
     input.required=datatype!=='boolean'&&(command.inputSchema.required??[]).includes(name);
     if(datatype==='array'||datatype==='object')input.placeholder='JSON';
     label.append(input);
     form.append(label);
     inputs.push({name,datatype,input});
    }
    const submit=element('button','运行');
    submit.type='submit';
    form.append(submit);
    form.onsubmit=event=>{
     event.preventDefault();
     void run(async()=>{
      const params=Object.fromEntries(inputs.filter(({datatype,input})=>datatype==='boolean'||input.value!=='').map(({name,datatype,input})=>[
       name,datatype==='boolean'?input.checked:['integer','number'].includes(datatype)?input.valueAsNumber:
        ['array','object'].includes(datatype)?JSON.parse(input.value):input.value,
      ]));
      const result=await callWorkbench(command.name,params);
      status.textContent='运行完成';
      details.append(element('li',typeof result==='string'?result:JSON.stringify(result,null,2)));
     });
    };
    editor.replaceChildren(element('h3',command.title??command.name),form);
   };
   editor.append(button);
  }
 }
 function display(plugins){
  catalog=plugins;
  for(const id of checked)if(!plugins.some(plugin=>plugin.id===id&&!plugin.error))checked.delete(id);
  list.replaceChildren();
  const results=plugins.filter(matches);
  if(!results.length){
   const empty=element('p',plugins.length?'没有符合条件的插件。':'工坊还没有安装插件。选择 .twplugin.json 文件即可安装。');
   empty.className='plugin-empty';list.append(empty);
  }
  for(const plugin of results){
   const row=element('section'),body=element('div'),identity=element('div'),actions=element('div');
   row.className='plugin-row';
   body.className='plugin-info';
   identity.className='plugin-identity';
   actions.className='plugin-actions plugin-row-actions';
   const checkbox=element('input'),version=element('span','v'+plugin.version),title=element('strong',plugin.title);
   checkbox.type='checkbox';checkbox.className='plugin-pick';checkbox.disabled=!!plugin.error;checkbox.checked=checked.has(plugin.id);
   checkbox.setAttribute('aria-label','选择 '+plugin.title);
   checkbox.onchange=()=>{checkbox.checked?checked.add(plugin.id):checked.delete(plugin.id);updateBatch();};
   title.className='plugin-title';version.className='plugin-version';
   identity.append(title,version);
   body.append(identity,element('p',plugin.error??plugin.description));
   const toggle=element('button',plugin.enabled?'停用':'启用');
   toggle.className='plugin-toggle';
   toggle.onclick=()=>void run(async()=>{
    const updated=await callWorkbench('set_workbench_plugin_enabled',{plugin_id:plugin.id,enabled:!plugin.enabled});
    if(selected?.id===plugin.id&&plugin.enabled)edit(null);
    display(updated.plugins);
    await extensionsChanged(updated.extensions,updated.template_formats,updated.panels,updated.render_changed);
    status.textContent=plugin.enabled?'插件已在所有工程停用，工程中的草稿仍可编辑。':'插件已在所有工程启用。';
   });
   const uninstall=element('button','卸载');
   uninstall.className='plugin-remove';
   uninstall.onclick=()=>void run(async()=>{
    const updated=await callWorkbench('uninstall_workbench_plugin',{plugin_id:plugin.id});
    if(selected?.id===plugin.id)edit(null);
    display(updated.plugins);
    await extensionsChanged(updated.extensions,updated.template_formats,updated.panels,updated.render_changed);
    status.textContent='已卸载 '+plugin.title+'，工程数据已保留。';
   });
   if(plugin.enabled&&!plugin.error){
    if(plugin.panels?.some(panel=>panel.settings)){
     const settings=element('button','设置');
     settings.className='plugin-settings';
     settings.onclick=()=>{dialog.close();openPanel(plugin.id,'settings');};
     actions.append(settings);
    }
    const use=element('button',plugin.kind==='mod_render'?'渲染设置':currentDraft()?.generator?.plugin_id===plugin.id?'调整草稿':'使用');
    use.className='plugin-open';
    use.onclick=()=>{
     if(plugin.kind==='mod_render'){dialog.close();void openFeature('mod_render');return;}
     if(plugin.panels?.length){dialog.close();openPanel(plugin.id);return;}
     if(plugin.kind==='code'&&!plugin.capability){codeTools(plugin);editor.scrollIntoView({block:'nearest'});return;}
     if(!plugin.capability){edit(plugin);editor.scrollIntoView({block:'nearest'});return;}
     if(plugin.error){status.textContent=plugin.error;return;}
     if(plugin.capability==='building_templates'&&!currentDraft()){
      status.textContent='请打开要接收模板的草稿。';
      return;
     }
     dialog.close();
     void openFeature(plugin.capability);
    };
    actions.append(use);
   }
   actions.append(toggle,uninstall);
   if(showMenu)bindContextMenu(row,showMenu,()=>{
    const action=button=>({label:button.textContent,disabled:button.disabled||working,action:()=>button.click()});
    const primary=[actions.querySelector('.plugin-open'),actions.querySelector('.plugin-settings')].filter(Boolean).map(action);
    return [...primary,...(primary.length?[null]:[]),action(toggle),
     ...(copyText?[{label:'复制插件 ID',action:()=>copyText(plugin.id)}]:[]),null,action(uninstall)];
   },{trigger:event=>event.target.closest('button,input')??checkbox});
   row.append(checkbox,body,actions);
   list.append(row);
  }
  updateBatch();
 }
 picker.onchange=()=>void run(async()=>{
  const files=[...picker.files];
  picker.value='';
  if(!files.length)return;
  if(files.reduce((bytes,file)=>bytes+file.size,0)>3*1024*1024)throw Error('单次安装的插件包总大小须在 3 MiB 以内');
  const manifests=await Promise.all(files.map(async file=>{
   if(file.size>1048576)throw Error(file.name+' 超过 1 MiB');
   try{return JSON.parse(await file.text());}
   catch{throw Error(file.name+' 不是可读取的插件清单');}
  }));
  const result=await callWorkbench('install_workbench_plugins',{manifests});
  if(manifests.some(manifest=>selected?.id===manifest.id))edit(null);
  for(const item of result.results)if(item.installed)checked.add(item.installed);
  display(result.plugins);
  await extensionsChanged(result.extensions,result.template_formats,result.panels,result.render_changed);
  status.textContent=[['installed','安装'],['updated','更新'],['reused','已是此版本']]
   .map(([key,label])=>({label,count:result.results.filter(item=>item[key]).length}))
   .filter(({count})=>count).map(({label,count})=>label+' '+count+' 项').join(' · ');
 });
 return async()=>{
  if(dialog.open)return;
  edit(null);
  status.textContent='';
  list.replaceChildren();
  content.scrollTop=0;
  dialog.showModal();
  await run(async()=>{
   const {plugins,extensions,template_formats,panels}=await callWorkbench('list_workbench_plugins');
   await extensionsChanged(extensions,template_formats,panels);
   display(plugins);
   status.textContent='';
  });
 };
}
