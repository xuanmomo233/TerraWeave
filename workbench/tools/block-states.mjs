import fs from 'node:fs';
import path from 'node:path';
import {PROJECT,ROOT} from './workspace-paths.mjs';
import {assetRoots} from './render-packs.mjs';
import {resourcePath} from './resource-location.mjs';
import {baselineMinecraft,supportedMinecraft} from '../minecraft-version.js';
import {blockRules26_3} from './anvil-block-palette.mjs';
import {blockRule,versionIndex} from './block-state-catalog.mjs';
import {modAdapter} from '../mod-render-adapters.js';

const assets=path.join(PROJECT,'assets');
let registry;
const versions=new Map();
function modelStateRules(version,name,older){
 const key=version+':'+name;
 if(versions.has(key))return versions.get(key);
 const file=path.join(assets,'vanilla',version,'minecraft','blockstates',name+'.json');
 if(!fs.existsSync(file)){
  if(['air','cave_air','void_air'].includes(name))return [{},{}];
  throw Error(version+' 方块不存在 '+name);
 }
 const model=JSON.parse(fs.readFileSync(file,'utf8')),values={...older?.[0]},defaults={...older?.[1]};
 const declared=new Map();
 function collect(condition){
  for(const [property,value] of Object.entries(condition??{})){
   if((property==='AND'||property==='OR')&&Array.isArray(value)){
    value.forEach(collect);
   }else if(typeof value==='string'){
    if(!declared.has(property))declared.set(property,new Set());
    for(const option of value.split('|'))declared.get(property).add(option);
   }
  }
 }
 for(const variant of Object.keys(model.variants??{}))if(variant)
  collect(Object.fromEntries(variant.split(',').map(pair=>pair.split('='))));
 for(const part of model.multipart??[])collect(part.when);
 for(const [property,options] of declared){
  values[property]=[...options];
  if(options.size===1)defaults[property]=values[property][0];
  else if(!options.has(defaults[property]))delete defaults[property];
 }
 const rules=[values,defaults,[...declared.keys()]];
 versions.set(key,rules);
 return rules;
}
export function normalizeBlockState(value,version=baselineMinecraft){
 const mod=/^([a-z0-9_.-]+):([a-z0-9_./-]+)(?:\[([a-z0-9_.,=-]+)\])?$/.exec(value);
 if(mod&&mod[1]!=='minecraft'){
  const id=mod[1]+':'+mod[2],adapter=modAdapter(id);
  if(!adapter)throw Error('未启用模组适配：'+mod[1]);
  const relative=resourcePath('blockstates',id,'.json');
  const roots=assetRoots(assets,ROOT);
  const exists=relative=>roots.some(root=>fs.statSync(path.join(root,relative),{throwIfNoEntry:false})?.isFile());
  const template=adapter.stateAlternatives?.(id)?.some(candidate=>exists(resourcePath('blockstates',candidate,'.json')));
  if(!exists(relative)&&!template)throw Error('当前工程未启用模组方块资源 '+mod[1]+':'+mod[2]);
  const properties=new Map();
  for(const entry of mod[3]?.split(',')??[]){
   const [key,setting,...rest]=entry.split('=');
   if(!key||!setting||rest.length||properties.has(key))throw Error('无效的模组方块属性 '+entry);
   properties.set(key,setting);
  }
  const fields=[...properties].sort(([a],[b])=>a.localeCompare(b)).map(pair=>pair.join('='));
  return mod[1]+':'+mod[2]+(fields.length?'['+fields.join(',')+']':'');
 }
 const match=/^(?:minecraft:)?([a-z0-9_]+)(?:\[([a-z0-9_=,]+)\])?$/.exec(value);
 if(!match)throw Error('无效的 Minecraft 方块状态 '+String(value));
 if(!supportedMinecraft(version))throw Error('不支持的方块版本 '+version);
 const [,name,properties]=match;
 let rules;
 if(version==='26.3'||version==='26.4'){
  rules=version==='26.3'?blockRules26_3('minecraft:'+name):blockRule('minecraft:'+name,versionIndex(version));
  if(!rules)throw Error(version+' 方块不存在 '+name);
 }else{
  registry??=JSON.parse(fs.readFileSync(path.join(assets,'block-states-1.20.1.json'),'utf8'));
  const stateful=Object.hasOwn(registry,name)?registry[name]:undefined;
  if(version===baselineMinecraft&&!stateful&&!['air','cave_air','void_air'].includes(name)&&!fs.existsSync(path.join(assets,'minecraft','blockstates',name+'.json')))throw Error('1.20.1 方块不存在 '+name);
  rules=version===baselineMinecraft?stateful??[{},{}]:modelStateRules(version,name,stateful);
 }
 const [values,defaults,required=[]]=rules;
 const result={...defaults},seen=new Set();
 for(const entry of properties?.split(',')??[]){
  const [key,setting,...tail]=entry.split('=');
  if(tail.length||seen.has(key)||!Object.hasOwn(values,key)||!values[key].includes(setting))throw Error('无效的方块属性 '+name+' '+entry);
  seen.add(key);
  result[key]=setting;
 }
 const missing=required.filter(key=>!Object.hasOwn(result,key));
 if(missing.length)throw Error(version+' 的 '+name+' 需要明确指定方块属性 '+missing.join(', '));
 const fields=Object.keys(result).sort().map(key=>key+'='+result[key]);
 return 'minecraft:'+name+(fields.length?'['+fields.join(',')+']':'');
}
