import {replaceModAdapters,modAdapterRevision} from '../mod-render-adapters.js';

let pending;
let failures=[];
export async function activateModAdapters(packages){
 const key=packages.map(item=>item.revision).join(':');
 if(modAdapterRevision()===key&&!pending)return failures;
 if(pending?.key===key)return pending.ready;
 const request={key};
 request.ready=Promise.allSettled(packages.map(async({namespaces,server})=>{
  if(!server)return {namespaces};
  const {hooks}=await import('data:text/javascript;base64,'+Buffer.from(server).toString('base64'));
  if(!hooks||typeof hooks!=='object')throw Error('适配入口未提供 hooks');
  return {namespaces,hooks};
 }))
  .then(results=>{
   if(pending!==request)return pending?.ready??failures;
   replaceModAdapters(results.flatMap(result=>result.status==='fulfilled'?[result.value]:[]),key);
   failures=results.flatMap((result,i)=>result.status==='rejected'?[{id:packages[i].id,error:result.reason.message}]:[]);
   return failures;
  })
  .finally(()=>{if(pending===request)pending=undefined;});
 pending=request;
 return request.ready;
}
