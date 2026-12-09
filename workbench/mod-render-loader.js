import {convertFileSrc} from '@tauri-apps/api/core';
import {replaceModAdapters} from './mod-render-adapters.js';

export async function loadModRenderers(plugins){
 const epoch=Number(new URLSearchParams(location.search).get('project_epoch')??0);
 const errors=[];
 const adapters=await Promise.all(plugins.map(async({id,namespaces,revision,renderer})=>{
  if(!renderer)return {namespaces};
  const url=new URL(convertFileSrc('renderer','twrender'));
  url.pathname='/'+[epoch,id,revision].join('/');
  try{
   const {hooks}=await import(/* @vite-ignore */ url.href);
   if(!hooks||typeof hooks!=='object')throw Error('适配入口未提供 hooks');
   return {namespaces,hooks};
  }catch(error){errors.push(id+' · '+error.message);return null;}
 }));
 replaceModAdapters(adapters.filter(Boolean),plugins.map(item=>item.revision).join(':'));
 if(errors.length)throw Error('模组适配加载失败：'+errors.join('；'));
}
