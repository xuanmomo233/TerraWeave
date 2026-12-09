import {readBuildingTemplate,templateStateForTarget} from './building-template.mjs';
import {activateModAdapters} from '../tools/mod-render-runtime.mjs';

export function activate(api){
 api.registerImporter(['.schem','.schematic','.litematic'],async({path,origin,include_air,minecraft},render=[])=>{
  await activateModAdapters(render);
  const result=readBuildingTemplate(path,origin,include_air);
  result.blocks=result.blocks.map(block=>({...block,state:templateStateForTarget(block.state,minecraft)}));
  return result;
 });
}
