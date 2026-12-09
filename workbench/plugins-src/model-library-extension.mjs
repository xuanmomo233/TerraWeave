import {MODEL_TOOLS,projectModels} from './project-models.mjs';

export function activate(api){
 for(const tool of MODEL_TOOLS){
  api.registerTool(tool,(args,{root,planning,world_uuid,paper_world_uuid})=>
   projectModels(root,{read:()=>planning},()=>world_uuid,()=>paper_world_uuid).execute(tool.name,args));
 }
}
