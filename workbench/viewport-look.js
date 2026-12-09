import {invoke} from '@tauri-apps/api/core';

export function installViewportLook(canvas, canStart, move, { allowLeft = () => false, onRightClick } = {}) {
  let pointer = null, button, mask, hadLock = false, restore = false;
  let rightClick = null;
  function centerCursor() {
    if (!document.hasFocus() || !canvas.clientWidth) return;
    const rect = canvas.getBoundingClientRect();
    invoke('center_view_cursor', {
      x: Math.round((rect.left + rect.width / 2) * devicePixelRatio),
      y: Math.round((rect.top + rect.height / 2) * devicePixelRatio)
    }).catch(()=>{});
  }
  function finish(center = false) {
    if (pointer === null) return;
    const id = pointer;
    pointer = null;
    rightClick = null;
    canvas.classList.remove('looking');
    if (document.pointerLockElement === canvas) {
      restore = center;
      document.exitPointerLock();
    } else if (center) centerCursor();
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }
  canvas.addEventListener('pointerdown',event => {
    if (pointer !== null) {event.stopImmediatePropagation();return;}
    const buttons=event.button===2?2:event.button===0&&allowLeft(event)?1:0;
    if (!buttons || event.buttons!==buttons || !canStart()) return;
    event.stopImmediatePropagation();event.preventDefault();
    pointer=event.pointerId;button=event.button;mask=buttons;restore=false;
    if(button===2&&onRightClick)rightClick={x:event.clientX,y:event.clientY,dx:0,dy:0};
    canvas.classList.add('looking');
    canvas.setPointerCapture(pointer);
    try { canvas.requestPointerLock?.()?.catch(()=>{}); } catch {}
  },true);
  canvas.addEventListener('pointermove',event=>{
    if(pointer===null)return;
    event.stopImmediatePropagation();
    if(!(event.buttons & mask) || !canStart()){finish();return;}
    if(rightClick){
      rightClick.dx+=event.movementX;rightClick.dy+=event.movementY;
      if(Math.hypot(rightClick.dx,rightClick.dy)<4)return;
      const {dx,dy}=rightClick;rightClick=null;
      move(dx,dy,event);return;
    }
    move(event.movementX,event.movementY,event);
  },true);
  function release(event) {
    if(pointer===null || event.button!==button)return;
    event.stopImmediatePropagation();
    const click=rightClick;
    finish(button===2&&!click);
    if(click)onRightClick(click.x,click.y);
  }
  window.addEventListener('pointerup',release,true);
  window.addEventListener('mouseup',release,true);
  canvas.addEventListener('pointercancel',()=>finish());
  canvas.addEventListener('contextmenu',event=>event.preventDefault());
  document.addEventListener('pointerlockchange',()=>{
    if(document.pointerLockElement === canvas) {
      hadLock=true;
      if(pointer===null)document.exitPointerLock();
    } else if(hadLock){
      hadLock=false;finish();
      if(restore)centerCursor();
      restore=false;
    }
  });
  window.addEventListener('blur',()=>{restore=false;finish();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)finish();});
  window.addEventListener('keydown',event=>{if(event.key==='Escape')finish();},true);
}

