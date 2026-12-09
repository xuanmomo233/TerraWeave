import {invoke} from '@tauri-apps/api/core';
import {callWorkbench} from './workbench-api.js';

export function mountRenderSettings({selected,apply,releaseGpuCache}){
 const $=id=>document.getElementById(id),dialog=$('render-settings-dialog'),list=$('render-pack-list');
 const shader=$('render-shader'),save=$('render-settings-save'),close=$('render-settings-close'),status=$('render-settings-error');
 let catalog,order,request=0,saving=false;
 function row(name){
  const entry=document.createElement('li'), label=document.createElement('span'),actions=document.createElement('div');
  const missing=!catalog.packs.includes(name);
  label.textContent=name.replace(/^mods\//,'')+(missing?'（文件缺失）':'');label.className='render-pack-name';
  entry.dataset.pack=name;
  actions.className='render-pack-actions';entry.append(label,actions);
  const index=order.indexOf(name);
  function button(text,action,disabled=false){
   const b=document.createElement('button');
   b.type='button';b.textContent=text;b.disabled=disabled||saving;
   b.setAttribute('aria-label',text+' '+name);
   b.onclick=()=>{
    action();draw();
    const updated=[...list.querySelectorAll('li')].find(item=>item.dataset.pack===name);
    (updated?.querySelector('button[aria-label="'+CSS.escape(b.getAttribute('aria-label'))+'"]:not(:disabled)')??
      updated?.querySelector('button:not(:disabled)'))?.focus();
   };
   actions.append(b);
  }
  button(index<0?'启用':missing?'移除记录':'停用',()=>index<0?order.push(name):order.splice(index,1));
  if(index>=0){
   button('上移',()=>[order[index],order[index-1]]=[order[index-1],order[index]],index===0);
   button('下移',()=>[order[index],order[index+1]]=[order[index+1],order[index]],index===order.length-1);
  }
  return entry;
 }
 function draw(){list.replaceChildren(...[...order,...catalog.packs.filter(n=>!order.includes(n))]
  .map(row));}
 async function refresh(reset){
  const id=++request;
  try{
   const next=await callWorkbench('render_settings');
   if(id!==request||!dialog.open||saving)return;
   const selectedShader=reset?next.shader:shader.value;
   order=[...(reset?next.pack_order:order)];
   catalog=next;
   for(const control of dialog.querySelectorAll('[data-mod-settings]'))control.hidden=!catalog.render_plugins?.length&&!catalog.mods?.length&&!order.some(name=>name.startsWith('mods/'));
   for(const control of dialog.querySelectorAll('[data-shader-settings]'))control.hidden=false;
   draw();
   shader.replaceChildren(new Option('关闭光影','off'),...catalog.shaders.map(s=>{
    const option=new Option(s.name+(s.supported?'':'（不兼容）'),s.id);
    option.disabled=!s.supported;
    return option;
   }));
   const unsupported=catalog.shaders.filter(s=>!s.supported);
   $('shader-compatibility').hidden=!unsupported.length;
   $('shader-compatibility-list').replaceChildren(...unsupported.map(s=>{
    const row=document.createElement('li'),name=document.createElement('strong'),reason=document.createElement('span');
    name.textContent=s.name;reason.textContent=s.issues.join('；');
    row.append(name,reason);
    return row;
   }));
   shader.value=selectedShader;
   if(!shader.value)shader.value='off';
   status.textContent=catalog.shader_error??'';
   save.disabled=false;
  }catch(error){if(id===request&&dialog.open)status.textContent=String(error);}
 }
 async function open(){
  if(dialog.open)return;
  catalog=null;
  list.replaceChildren();
  shader.replaceChildren(new Option('关闭光影','off'));
  status.textContent='';
  for(const control of dialog.querySelectorAll('[data-shader-settings]'))control.hidden=true;
  for(const control of dialog.querySelectorAll('[data-mod-settings]'))control.hidden=true;
  $('shader-compatibility').hidden=true;
  $('shader-compatibility').open=false;
  $('mod-scan-report').hidden=true;
  save.disabled=true;
  dialog.showModal();
  await refresh(true);
 }
 for(const [id,kind] of [['open-resourcepacks','resourcepacks'],['open-mods','mods'],['open-shaderpacks','shaderpacks']]){
  $(id).onclick=async()=>{
   try{await invoke('open_pack_folder',{kind});}
   catch(error){status.textContent=String(error);}
  };
 }
 window.addEventListener('focus',()=>{if(dialog.open&&catalog&&!saving)void refresh(false);});
 $('load-mod-assets').onclick=async()=>{
  if(saving||!catalog)return;
  saving=true;
  const controls=[...dialog.querySelectorAll('button,select')].filter(control=>!control.disabled);
  for(const control of controls)control.disabled=true;
  let result;
  try{
   status.textContent='正在扫描模组文件…';
   result=await callWorkbench('load_mod_assets',{scan_only:true});
  }catch(error){status.textContent=String(error);}
  finally{saving=false;for(const control of controls)control.disabled=false;}
  if(result){
   await refresh(false);
   showModScan(result);
  }
 };
 function showModScan(result){
  const {mod_inventory:files,mod_adapters:adapters}=result,byNamespace=new Map(adapters.map(adapter=>[adapter.namespace,adapter]));
  const available=new Set(files.flatMap(file=>[...file.ids,...file.namespaces]));
  const dependencies=new Set(files.flatMap(file=>file.dependencies));
  const issues=result.skipped_mods.map(mod=>mod.name+' · '+mod.reason);
  for(const name of result.missing_packs)issues.push(name+' · 已启用的文件找不到');
  for(const adapter of adapters)if(adapter.enabled&&!available.has(adapter.namespace))issues.push(adapter.title+' · 缺少模组 JAR');
  for(const file of files){
   const name=file.name.replace(/^mods\//,'');
   if(file.missing_dependencies.length)issues.push(name+' · 同目录缺少依赖 '+file.missing_dependencies.join('、'));
   for(const id of new Set(file.ids.length?file.ids:file.namespaces)){
    if(id==='minecraft'||!file.namespaces.includes(id))continue;
    const adapter=byNamespace.get(id);
    if(adapter&&!adapter.enabled)issues.push(id+' · 适配插件已停用或未能加载');
    else if(!adapter&&!dependencies.has(id))issues.push(id+' · 未安装适配插件');
   }
  }
  const report=$('mod-scan-report');
  report.hidden=false;
  report.open=issues.length>0;
  $('mod-scan-summary').textContent='扫描到 '+files.length+' 个 JAR'+(issues.length?' · '+issues.length+' 项待检查':'');
  $('mod-scan-issues').replaceChildren(...issues.map(message=>{const row=document.createElement('li');row.textContent=message;return row;}));
  status.textContent='';
 }
 close.onclick=()=>{if(!saving)dialog.close();};
 dialog.addEventListener('cancel',event=>{if(saving)event.preventDefault();});
 $('release-gpu-cache').onclick=async()=>{
  if(saving)return;
  saving=true;
  const controls=[...dialog.querySelectorAll('button,select')].filter(control=>!control.disabled);
  for(const control of controls)control.disabled=true;
  status.textContent='正在释放显卡缓存…';
  try{await releaseGpuCache();}
  catch(error){status.textContent=String(error);}
  finally{saving=false;for(const control of controls)control.disabled=false;}
 };
 save.onclick=async()=>{
  if(saving)return;
  saving=true;
  const controls=[...dialog.querySelectorAll('button,select')].filter(button=>!button.disabled);
  const nextShader=shader.value,nextOrder=[...order];
  for(const control of controls)control.disabled=true;
  status.textContent='正在应用渲染设置…';
  try{
   const before=selected();
   if(nextShader!=='off'){
    status.textContent='正在校验原版光影…';
    const pack=await callWorkbench('iris_pack_source',{shader:nextShader});
    await invoke('iris_check_pack',{pack});
   }
   const settings=await callWorkbench('save_render_settings',{pack_order:nextOrder,shader:nextShader});
   dialog.close();
   await apply(settings,before);
  }catch(error){status.textContent=String(error);}
  finally{saving=false;for(const control of controls)control.disabled=false;}
 };
 return open;
}
