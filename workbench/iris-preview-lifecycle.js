export function createIrisPreviewLifecycle(view,{draw,changed,report}){
 let enabled=false,releasing,selected=null;

 function restore(){
  const shader=enabled?selected:null;
  if(!releasing&&view.shader!==shader)view.configure(shader);
  draw();
 }

 function setEnabled(value){
  if(enabled===value)return;
  enabled=value;
  if(!enabled&&!releasing){
   releasing=view.deactivate().catch(error=>report(String(error))).finally(()=>{
    releasing=undefined;
    restore();
   });
  }
  changed(enabled);
  draw();
 }

 function select(shader){
  selected=typeof shader==='string'&&shader.toLowerCase().endsWith('.zip')?shader:null;
  restore();
 }

 return {
  get enabled(){return enabled;},
  get ready(){return enabled&&!releasing;},
  get releasing(){return releasing;},
  setEnabled,select,restore,
 };
}
