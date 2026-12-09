import {callWorkbench} from './workbench-api.js';
import {convertFileSrc,invoke} from '@tauri-apps/api/core';
import {bindContextMenu} from './context-menu.js';
import './docked-views.css';
const regions={left:['左栏','规划','.project-panel'],right:['右栏','属性','.properties-panel'],bottom:['底栏','记录','.bottom-dock']};
const el=(tag,label)=>{const node=document.createElement(tag);if(label)node.textContent=label;return node;};

export function panelLayout({selection,openBottom,showMenu,dismissMenu}){
 const shell=document.querySelector('.editor-shell');
 const controls=el('div');controls.className='layout-controls';controls.setAttribute('role','group');controls.setAttribute('aria-label','工作区布局');
 const layout=el('button','布局');layout.type='button';layout.id='layout-menu-button';
 layout.setAttribute('popovertarget','layout-menu');layout.title='调整工作区布局';
 controls.id='layout-menu';controls.setAttribute('popover','auto');document.body.append(controls);
 document.querySelector('.window-controls').before(layout);
 controls.addEventListener('beforetoggle',event=>{
  if(event.newState!=='open')return;
  const rect=layout.getBoundingClientRect();
  controls.style.right=Math.max(6,innerWidth-rect.right)+'px';controls.style.top=(rect.bottom+4)+'px';
 });
 const slots={},frames=new Map();
 const placements=el('section');placements.className='panel-placements';controls.append(placements);
 let project='',state={hidden:{},tabs:{},positions:{}},catalog=[];

 const position=key=>Object.hasOwn(regions,state.positions[key])?state.positions[key]:'right';
 function placementMenu(){
  const signature=JSON.stringify(catalog.map(p=>[p.key,p.title,position(p.key)]));
  if(placements.dataset.options===signature)return;
  placements.dataset.options=signature;placements.hidden=!catalog.length;placements.replaceChildren();
  if(!catalog.length)return;
  placements.append(el('strong','插件面板位置'));
  for(const p of catalog){
   const label=el('label',p.title),select=el('select');
   select.setAttribute('aria-label',p.title+'位置');
   for(const [id,[title]] of Object.entries(regions))select.add(new Option(title,id));
   select.value=position(p.key);
   select.onchange=()=>{state.positions[p.key]=select.value;choose(select.value,p.key);controls.hidePopover();};
   label.append(select);placements.append(label);
  }
 }
 function sendTheme(frame){
  const style=getComputedStyle(document.documentElement),colors={};
  for(const key of ['background','chrome','panel','field','text','muted','heading','accent','selected','line','on-accent']){
   colors[key]=style.getPropertyValue('--'+key).trim();
  }
  frame.contentWindow?.postMessage({type:'tw-theme',colors,fontSize:style.fontSize,colorScheme:style.colorScheme},'*');
 }
 window.addEventListener('workbench-appearance',()=>{for(const frame of frames.values())sendTheme(frame);});
 function save(){if(project)localStorage.setItem('tw-panels-'+project,JSON.stringify(state));}
 function apply(){
  placementMenu();

  for(const [id,slot] of Object.entries(slots)){
   const key=state.tabs[id],panel=catalog.find(p=>p.key===key&&position(key)===id);
   shell.classList.toggle('hide-'+id,!!state.hidden[id]);
   slot.toggle.setAttribute('aria-pressed',String(!state.hidden[id]));
   slot.host.classList.toggle('plugin-active',!!panel);
   if(id==='bottom')for(const button of slot.host.querySelectorAll('[data-dock]')){
    button.setAttribute('aria-expanded',String(!panel&&button.classList.contains('active')));
   }
   const assigned=catalog.filter(p=>position(p.key)===id);
   const options=id==='bottom'?assigned:[{key:'',title:regions[id][1]},...assigned];
   const signature=JSON.stringify(options.map(p=>[p.key,p.title]));
   if(slot.tabs.dataset.options!==signature){
    slot.tabs.dataset.options=signature;
    slot.tabs.replaceChildren(...options.map(p=>{
     const tab=el('button',p.title);tab.type='button';tab.dataset.key=p.key;tab.title=p.title;
     tab.onclick=()=>choose(id,id==='bottom'&&state.tabs.bottom===p.key?'':p.key);
     if(p.key&&showMenu)bindContextMenu(tab,showMenu,()=>[
      {label:'显示面板',action:()=>choose(id,p.key)},
      ...(p.settings?[{label:'插件设置',action:()=>openPanel(p,'settings')}]:[]),
      null,
      ...Object.entries(regions).filter(([destination])=>destination!==id).map(([destination,[label]])=>({
       label:'移动到'+label,action:()=>choose(destination,p.key)
      })),
      ...(state.tabs[id]===p.key?[null,{label:'关闭面板',action:()=>{choose(id,'');if(id==='bottom')openBottom(state.bottomTab??'history');}}]:[]),
     ]);
     return tab;
    }));
   }
   slot.tabs.hidden=!assigned.length;
   for(const tab of slot.tabs.children)tab.setAttribute('aria-pressed',String(tab.dataset.key===(panel?.key??'')));
   if(panel){
    let frame=frames.get(key);
    if(!frame){
     frame=el('iframe');frame.className='plugin-view';frame.title=panel.title;frame.dataset.revision=panel.revision;frame.setAttribute('sandbox','allow-scripts');
     frames.set(key,frame);
     frame.addEventListener('load',()=>{
      frame.dataset.loaded='true';sendTheme(frame);
      frame.contentWindow.postMessage({type:'tw-panel-context-ready'},'*');
      if(frame.dataset.settings){delete frame.dataset.settings;frame.contentWindow.postMessage({type:'tw-open-settings'},'*');}
     });
     const url=new URL(convertFileSrc('view','twpanel'));
     url.pathname='/'+[Number(new URL(location.href).searchParams.get('project_epoch')??0),panel.plugin,panel.id,panel.revision].join('/');
     frame.src=url.href;
    }
    if(frame.parentElement!==slot.host){
     if(frame.isConnected&&slot.host.moveBefore)slot.host.moveBefore(frame,null);else slot.host.append(frame);
    }
   }
  }
  for(const [key,frame] of frames){
   const region=Object.keys(slots).find(id=>state.tabs[id]===key);
   frame.hidden=!region;
   const visible=!!region&&!state.hidden[region];
   frame.contentWindow?.postMessage({type:'tw-visible',visible},'*');
  }
 }
 const request=(p,event)=>callWorkbench('workbench_panel_event',{plugin:p.plugin,panel:p.id,revision:p.revision,event,selection:selection()});
 const contextLabels={copy:'复制',cut:'剪切',paste:'粘贴',select_all:'全选',copy_message:'复制消息',
  copy_section:'复制章节',copy_link:'复制链接',copy_file:'复制文件位置',open_link:'打开网页'};
 window.addEventListener('message',async message=>{
  const panel=catalog.find(p=>frames.get(p.key)?.contentWindow===message.source);
  if(!panel)return;
  if(message.data?.type==='tw-panel-context-dismiss'){dismissMenu?.();return;}
  if(message.data?.type==='tw-panel-context-menu'){
   const {id,items,x,y}=message.data,frame=frames.get(panel.key);
   if(!showMenu||!frame||frame.hidden||getComputedStyle(frame).visibility==='hidden'||!Number.isSafeInteger(id)||
      !Array.isArray(items)||items.length>10||!Number.isFinite(x)||!Number.isFinite(y))return;
   const box=frame.getBoundingClientRect();
   showMenu(items.map(item=>{
    if(!item||!Object.hasOwn(contextLabels,item.type))return null;
    if(item.type==='open_link'&&(typeof item.href!=='string'||!/^https?:\/\//i.test(item.href)))return null;
    if((item.type.startsWith('copy')||item.type==='cut')&&(typeof item.text!=='string'||item.text.length>512000))return null;
    return {label:contextLabels[item.type],disabled:!!item.disabled,action:async()=>{
     let text;
     if(item.type==='paste')text=await invoke('workbench_clipboard');
     else if(item.type.startsWith('copy')||item.type==='cut')await invoke('workbench_clipboard',{text:item.text});
     else if(item.type==='open_link')await invoke('open_reference_link',{url:item.href});
     frame.contentWindow?.postMessage({type:'tw-panel-context-choice',id,choice:item.type,text},'*');
    }};
   }),box.left+Math.max(0,Math.min(x,box.width)),box.top+Math.max(0,Math.min(y,box.height)),{trigger:frame});
   return;
  }
  if(message.data?.type!=='tw-panel'||!Number.isSafeInteger(message.data.id))return;
  const reply={type:'tw-result',id:message.data.id};
  try{reply.value=await request(panel,message.data.event);}catch(error){reply.error=String(error);}
  message.source.postMessage(reply,'*');
 });
 for(const [id,[label,,selector]] of Object.entries(regions)){
  const host=document.querySelector(selector),toggle=el('button',label),tabs=el('nav');
  toggle.title='显示或隐藏'+label;toggle.dataset.region=id;toggle.setAttribute('aria-label',label);controls.append(toggle);
  tabs.className=id==='bottom'?'dock-plugin-tabs':'panel-view-tabs';tabs.setAttribute('aria-label',label+'视图');
  if(id==='bottom')host.querySelector('.dock-bar > div').append(tabs);else host.prepend(tabs);
  slots[id]={host,toggle,tabs};
  toggle.onclick=()=>{
   if(previousVisibility){previousVisibility=null;focus.setAttribute('aria-pressed','false');}
   state.hidden[id]=!state.hidden[id];
   if(id==='bottom'&&!state.hidden[id]&&!catalog.some(p=>p.key===state.tabs.bottom))openBottom();
   save();apply();
  };
 }
 function choose(id,key){
  if(previousVisibility){state.hidden=previousVisibility;previousVisibility=null;focus.setAttribute('aria-pressed','false');}
  if(key)for(const k of Object.keys(state.tabs))if(state.tabs[k]===key)delete state.tabs[k];
  state.tabs[id]=key;state.hidden[id]=false;
  if(key)state.positions[key]=id;

  save();apply();
 }
 function openPanel(panel,intent){
  choose(position(panel.key),panel.key);
  if(intent!=='settings')return;
  const frame=frames.get(panel.key);
  if(frame.dataset.loaded)frame.contentWindow.postMessage({type:'tw-open-settings'},'*');
  else frame.dataset.settings='true';
 }
 let previousVisibility;
 const focus=el('button','专注');focus.title='隐藏三栏或恢复布局';focus.setAttribute('aria-label','专注');focus.dataset.region='focus';controls.append(focus);
 focus.onclick=()=>{
  if(previousVisibility){state.hidden=previousVisibility;previousVisibility=null;}
  else{previousVisibility={...state.hidden};state.hidden={left:true,right:true,bottom:true};}
  focus.setAttribute('aria-pressed',String(!!previousVisibility));apply();
 };
 controls.append(placements);apply();
 return {hasBottomPlugin:()=>!!slots.bottom.host.classList.contains('plugin-active'),
 rememberDock(name){if(project){if(state.tabs.bottom){state.tabs.bottom='';apply();}state.bottomTab=name;save();}},sync(items,projectId){
  if(projectId&&project!==projectId){
   previousVisibility=null;
   project=projectId;try{
    const v=JSON.parse(localStorage.getItem('tw-panels-'+project))??{};
    const positions={...v.positions};for(const [id,key] of Object.entries(v.tabs??{}))if(key&&regions[id])positions[key]=id;
    state={hidden:v.hidden??{},tabs:v.tabs??{},positions,bottomTab:v.bottomTab};
   }catch{state={hidden:{},tabs:{},positions:{}};}
   if(!state.tabs.bottom&&['history','gallery','versions','activity'].includes(state.bottomTab))openBottom(state.bottomTab);
  }
  catalog=(items??[]).map(p=>({...p,key:p.plugin+'/'+p.id}));
  for(const [key,frame] of frames){
   const p=catalog.find(p=>p.key===key);
   if(!p||frame.dataset.revision!==p.revision){frame.remove();frames.delete(key);}
  }
  apply();
  for(const p of catalog)if(frames.has(p.key))frames.get(p.key).dataset.revision=p.revision;
 },open(plugin,intent){
  const panel=catalog.find(p=>p.plugin===plugin&&(intent!=='settings'||p.settings));if(!panel)return;
  openPanel(panel,intent);
 }};
}
