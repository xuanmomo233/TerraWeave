// The same anchors are used for mouse, keyboard and accessibility context-menu events.
export function bindContextMenu(element,popup,items,{trigger=()=>element}={}){
 function open(event,keyboard){
  if(event.defaultPrevented)return;
  const anchor=trigger(event),entries=items();
  if(!entries?.some(Boolean)||!anchor)return;
  const rect=anchor.getBoundingClientRect();
  event.preventDefault();event.stopPropagation();
  popup(entries,keyboard?rect.left:event.clientX,keyboard?rect.bottom:event.clientY,{trigger:anchor,keyboard});
 }
 element.addEventListener('contextmenu',event=>open(event,!event.clientX&&!event.clientY));
 element.addEventListener('keydown',event=>{
  if(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10')open(event,true);
 });
}
