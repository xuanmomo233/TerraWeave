// Runs in docked plugin documents. Native clipboard operations only happen
// after the corresponding, host-labelled menu item is selected.
const script=String.raw`<script>
(()=>{
 let serial=0,pending,ready=false;
 const post=value=>parent.postMessage(value,'*');
 function open(event,items,callback){
  if(!ready||!items.length)return;
  const anchor=event.target.getBoundingClientRect();
  const keyboard=event.type==='keydown'||!event.clientX&&!event.clientY;
  const id=++serial;
  pending={id,callback};
  event.preventDefault();
  post({type:'tw-panel-context-menu',id,items,x:keyboard?anchor.left:event.clientX,y:keyboard?anchor.bottom:event.clientY});
 }
 function linkMenu(event,link){
  const href=link.dataset.contextLink;
  const web=/^https?:\/\//i.test(href);
  open(event,[...(web?[{type:'open_link',href}]:[]),{type:web?'copy_link':'copy_file',text:href}],()=>{});
 }
 function menu(event){
  if(!ready||event.defaultPrevented||!(event.target instanceof Element))return;
  const link=event.target.closest('a[data-context-link]');
  if(link){linkMenu(event,link);return;}
  const field=event.target.closest('textarea,input:not([type]),input[type=text],input[type=search],input[type=password],input[type=url],input[type=email]');
  if(field){
   const snapshot=field.value,start=field.selectionStart??0,end=field.selectionEnd??snapshot.length;
   const selected=field.type==='password'?'':snapshot.slice(start,end);
   const editable=!field.readOnly&&!field.disabled;
   const items=[{type:'cut',text:selected,disabled:!editable||!selected},{type:'copy',text:selected,disabled:!selected},
    {type:'paste',disabled:!editable},null,{type:'select_all'}];
   open(event,items,({type,text})=>{
    if(!field.isConnected)return;
    field.focus();
    if(type==='select_all'){field.select();return;}
    if(!editable||snapshot!==field.value||type!=='cut'&&type!=='paste')return;
    if(type==='paste'&&!text)return;
    const insert=type==='cut'?'':text;
    try{field.setRangeText(insert,start,end,'end');}catch{field.value=snapshot.slice(0,start)+insert+snapshot.slice(end);}
    field.dispatchEvent(new Event('input',{bubbles:true}));
    field.dispatchEvent(new Event('change',{bubbles:true}));
   });
   return;
  }
  const selected=window.getSelection()?.toString();
  if(selected){open(event,[{type:'copy',text:selected}],()=>{});return;}
  const article=event.target.closest('[data-context-copy]');
  if(article?.innerText.trim()){
   open(event,[{type:article.dataset.contextCopy==='section'?'copy_section':'copy_message',text:article.innerText.trim()}],()=>{});
   return;
  }
  event.preventDefault();
 }
 document.addEventListener('contextmenu',menu);
 document.addEventListener('keydown',event=>{if(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10')menu(event);});
 document.addEventListener('pointerdown',()=>{if(ready)post({type:'tw-panel-context-dismiss'});},true);
 document.addEventListener('click',event=>{
  if(event.defaultPrevented||!(event.target instanceof Element))return;
  const link=event.target.closest('a[data-context-link]');
  if(link)linkMenu(event,link);
 });
 window.addEventListener('message',({source,data})=>{
  if(source!==parent)return;
  if(data?.type==='tw-panel-context-ready'){ready=true;return;}
  if(data?.type!=='tw-panel-context-choice'||pending?.id!==data.id)return;
  const {callback}=pending;pending=null;callback(data);
 });
})();
</script>`;

export function withPanelContext(html){
 const end=html.toLowerCase().lastIndexOf('</body>');
 return end<0?html+script:html.slice(0,end)+script+html.slice(end);
}
