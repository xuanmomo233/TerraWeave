import {invoke} from '@tauri-apps/api/core';
const writes=new Set(['create_layer','update_layer','delete_layer','save_plan','delete_plan','select_plan','undo_plan','redo_plan','save_map_view','save_workspace','update_draft','delete_draft','restore_draft',
 'import_bbmodel','save_model_placement','delete_model_placement','delete_bbmodel','load_mod_assets',
 'save_navigation_preference','install_workbench_plugin','install_workbench_plugins','set_workbench_plugin_enabled','set_workbench_plugins_enabled','uninstall_workbench_plugin']);
let mutation=Promise.resolve(),snapshot=null;
let viewEpoch='initial';
export function beginWorkbenchView(){viewEpoch=crypto.randomUUID();return viewEpoch;}
export function workbenchViewEpoch(){return viewEpoch;}
// Retain the project generation of this document, even in callbacks that outlive a switch.
const projectEpoch=Number(new URLSearchParams(globalThis.location?.search).get('project_epoch')??0);
export function invokeProject(command,args={}){
 return invoke(command,{...args,projectEpoch});
}
export function finishWorkbenchWrites(){return mutation;}
export function readWorkbenchSnapshot({fresh=false}={}){
 if(snapshot&&!fresh)return snapshot.promise;
 const previous=snapshot,request={};
 request.promise=new Promise((resolve,reject)=>{
  request.forward=resolve;
  invokeProject('workbench_call',{tool:'ui_snapshot',args:{}}).then(resolve,reject);
 });
 snapshot=request;
 // A committed external mutation supersedes reads that started before its notification.
 // Existing readers follow the replacement even when the old transport finishes last.
 previous?.forward(request.promise);
 request.promise.finally(()=>{if(snapshot===request)snapshot=null;}).catch(()=>{});
 return request.promise;
}
export function callWorkbench(tool,args={}){
 if(tool==='ui_snapshot')return readWorkbenchSnapshot();
 const issuedFor=viewEpoch;
 const run=()=>invokeProject('workbench_call',{tool,args,viewEpoch:issuedFor});
 if(writes.has(tool)||tool.startsWith('plugin_generate_')&&args.apply_token){
  const next=mutation.then(run);mutation=next.catch(()=>{});return next;
 }
 return run();
}
