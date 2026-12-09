



export function mountInspectorGroups(){
 for(const heading of document.querySelectorAll('#inspector > .property-section > h3')){
  const button=document.createElement('button'),section=heading.parentElement;
  button.type='button';button.textContent=heading.textContent;heading.replaceChildren(button);
  button.setAttribute('aria-expanded','true');
  button.onclick=()=>button.setAttribute('aria-expanded',String(!section.classList.toggle('section-folded')));
 }
}

export function mountSplitters(){
 const root=document.documentElement,key='terraweave-layout';
 let saved;
 try{saved=JSON.parse(localStorage.getItem(key));}catch{}
 for(const grip of document.querySelectorAll('[data-resize]')){
  const name=grip.dataset.resize,vertical=name!=='bottom',min=vertical?170:100,max=vertical?420:360;
  const prop='--'+name,position=e=>vertical?e.clientX:e.clientY;
  const value=()=>parseFloat(getComputedStyle(root).getPropertyValue(prop));
  function resize(size){
   const next=Math.min(max,Math.max(min,Math.round(size)));
   root.style.setProperty(prop,next+'px');grip.setAttribute('aria-valuenow',String(next));
  }
  function persist(){
   saved={...saved,[name]:value()};localStorage.setItem(key,JSON.stringify(saved));
  }
  if(Number.isFinite(saved?.[name]))resize(saved[name]);
  grip.tabIndex=0;grip.setAttribute('aria-orientation',vertical?'vertical':'horizontal');
  grip.setAttribute('aria-valuemin',String(min));grip.setAttribute('aria-valuemax',String(max));
  grip.setAttribute('aria-valuenow',String(value()));grip.title='拖动或使用方向键调整大小';
  grip.onkeydown=e=>{
   const minus=vertical?'ArrowLeft':'ArrowUp',plus=vertical?'ArrowRight':'ArrowDown';
   if(![minus,plus,'Home','End'].includes(e.key))return;
   e.preventDefault();e.stopPropagation();
   const delta=(e.key===minus?-1:1)*(name==='left'?1:-1)*(e.shiftKey?32:8);
   resize(e.key==='Home'?min:e.key==='End'?max:value()+delta);persist();
  };
  let drag=null;
  grip.onpointerdown=e=>{
   if(e.button!==0||drag)return;
   e.preventDefault();grip.focus({preventScroll:true});
   const panel=name==='left'?'.project-panel':name==='right'?'.properties-panel':'.bottom-dock';
   const rect=document.querySelector(panel).getBoundingClientRect();
   drag={id:e.pointerId,start:position(e),size:vertical?rect.width:rect.height};
   grip.setPointerCapture(e.pointerId);document.body.classList.add('resizing');
  };
  grip.onpointermove=e=>{
   if(drag?.id===e.pointerId)resize(drag.size+(position(e)-drag.start)*(name==='left'?1:-1));
  };
  grip.onlostpointercapture=e=>{
   if(drag?.id!==e.pointerId)return;
   drag=null;document.body.classList.remove('resizing');persist();
  };
 }
}
