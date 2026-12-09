import fs from 'node:fs';
import path from 'node:path';

// Read persisted scene artifacts so a project can still display existing placements.
export function sceneModelAssets(root){
 const folder=path.join(root,'models');
 function summary(){
  try{return JSON.parse(fs.readFileSync(path.join(folder,'library.json'),'utf8'));}
  catch(error){if(error.code==='ENOENT')return {revision:0,assets:[],placements:[]};throw error;}
 }
 function read(id){
  if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id)||!summary().assets.some(asset=>asset.id===id))
   throw Error('找不到此场景模型');
  return JSON.parse(fs.readFileSync(path.join(folder,id+'.json'),'utf8'));
 }
 return {summary,read};
}
