import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {modelSession,connection} from '../plugins-src/chat-providers.mjs';
import {sharedChatSettings} from '../plugins-src/chat-settings.mjs';
import {chatSessions} from '../plugins-src/chat-sessions.mjs';
import {imageUploads,imageBlockBytes} from '../plugins-src/chat-uploads.mjs';
import {projectAgentRules} from '../plugins-src/agent-project-rules.mjs';
import {codexEditPoint,codexHistoryScopes,findCodexHistoryThread,listCodexHistory,listIncludedCodexHistory} from '../plugins-src/codex-workbench-history.mjs';

test('shared Codex history respects the account and exact project or workspace paths',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'tw-codex-history-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const project=path.join(directory,'workbench'),root=path.join(project,'project-state','a');
 const other=path.join(project,'project-state','ab');
 fs.mkdirSync(root,{recursive:true});fs.mkdirSync(path.join(directory,'.git'));
 const scopes=codexHistoryScopes({root,project});
 assert.ok(scopes.workspace.includes(directory));
 assert.ok(!scopes.workspace.includes(root));
 const local={id:'a',cwd:root,preview:'内置历史',source:'appServer',updatedAt:123};
 const desktop={id:'b',cwd:directory,name:'工作区旧会话',source:'vscode',createdAt:88};
 const unrelated={id:'x',cwd:other,name:'其他工程'};
 const calls=[];
 const rpc={async request(method,params){
  assert.equal(method,'thread/list');assert.equal(params.currentAccountOnly,true);
  calls.push(params);
  // Keep the client-side exact path check covered even if the native server returns additional rows.
  return {data:[local,desktop,unrelated],nextCursor:'opaque'};
 }};
 const current=await listCodexHistory(rpc,scopes.project,{titles:new Map([['a','旧草稿']])});
 assert.deepEqual(current,{threads:[{id:'a',title:'旧草稿',source:'appServer',updated:123000}],cursor:'opaque'});
 const shared=await listCodexHistory(rpc,scopes.workspace,{query:'旧会话',cursor:'opaque'});
 assert.deepEqual(shared.threads,[{id:'b',title:'工作区旧会话',source:'vscode',updated:88000}]);
 assert.equal(calls[1].searchTerm,'旧会话');
 assert.equal(calls[1].cursor,'opaque');
 assert.equal(await findCodexHistoryThread(rpc,scopes.project,'b'),null);
 assert.deepEqual(await findCodexHistoryThread(rpc,scopes.workspace,'b'),desktop);
 assert.deepEqual(calls.at(-1).includedThreadIds,['b']);
 assert.equal(calls.at(-1).archived,false);
 await listCodexHistory(rpc,scopes.workspace,{archived:true});
 assert.equal(calls.at(-1).archived,true);
 await findCodexHistoryThread(rpc,scopes.workspace,'b',true);
 assert.equal(calls.at(-1).archived,true);
});

test('editing a Codex prompt finds its preceding turn across pages and rejects steering messages',async()=>{
 const item={id:'original',type:'userMessage'},steer={id:'steer',type:'userMessage'},calls=[];
 const rpc={async request(method,params){
  assert.equal(method,'thread/turns/list');calls.push(params);
  return params.cursor?{data:[{id:'first',items:[],status:'completed'}]}:
   {data:[{id:'next',items:[],status:'completed'},{id:'edit',items:[item,steer],status:'completed'}],nextCursor:'previous'};
 }};
 assert.deepEqual(await codexEditPoint(rpc,'thread','edit','original'),{item,lastTurnId:'first'});
 assert.equal(calls.at(-1).cursor,'previous');
 await assert.rejects(codexEditPoint(rpc,'thread','edit','steer'),/暂时无法编辑/);
});

test('pinned Codex history is ordered across pages and keeps native scope and archive filters',async()=>{
 const root=path.resolve('pinned-fixture'),outside=path.resolve('other-fixture');
 const ids=Array.from({length:28},(_,index)=>'thread-'+index),calls=[];
 const rpc={async request(method,args){
  assert.equal(method,'thread/list');assert.equal(args.currentAccountOnly,true);assert.equal(args.archived,true);
  calls.push(args);
  const data=args.includedThreadIds.slice().reverse().map(id=>({
   id,cwd:id===ids[4]?outside:root,name:id===ids[3]?'桥墩':'河道 '+id,status:{type:id===ids[0]?'active':'idle'},
  }));
  return {data};
 }};
 const matches=await listIncludedCodexHistory(rpc,[root],ids,{query:'河道',titles:new Map(),archived:true});
 assert.deepEqual(matches.map(item=>item.id),ids.filter((_,index)=>index!==3&&index!==4));
 assert.equal(matches[0].status,'running');
 assert.deepEqual(calls.map(call=>call.includedThreadIds.length),[25,3]);
});

test('Agent discovers and reads only the current project rules and skill files',t=>{
 const primary=fs.mkdtempSync(path.join(os.tmpdir(),'tw-agent-rules-'));
 t.after(()=>fs.rmSync(primary,{recursive:true,force:true}));
 const first=path.join(primary,'projects','first'),second=path.join(primary,'projects','second');
 const skillDir=root=>path.join(root,'.agents','skills','build');
 for(const [root,marker] of [[primary,'shared'],[first,'山谷'],[second,'港口']]){
  const skill=skillDir(root);
  fs.mkdirSync(path.join(skill,'references'),{recursive:true});
  fs.writeFileSync(path.join(root,'AGENTS.md'),'\uFEFF工程规则 '+marker);
  fs.writeFileSync(path.join(skill,'SKILL.md'),'---\r\nname: build\r\ndescription: >-\r\n  建造 '+marker+'\r\n  时使用。\r\n---\r\n# '+marker);
  fs.writeFileSync(path.join(skill,'references','long.md'),'a'.repeat(11999)+'🏗️'+marker);
 }
 fs.symlinkSync(skillDir(second),path.join(first,'.agents','skills','linked'),'junction');
 fs.symlinkSync(path.join(skillDir(second),'references'),path.join(skillDir(first),'linked'),'junction');
 const valley=projectAgentRules(first),harbor=projectAgentRules(second);
 assert.equal(valley.rules,'工程规则 山谷');
 assert.deepEqual(valley.catalog,[{id:'build',description:'建造 山谷 时使用。'}]);
 assert.match(valley.readSkill({skill:'build'}).content,/# 山谷/);
 assert.match(harbor.readSkill({skill:'build'}).content,/# 港口/);
 const page=valley.readSkill({skill:'build',path:'references/long.md'});
 assert.equal(page.next_offset,11999);
 assert.deepEqual(valley.readSkill({skill:'build',path:'references/long.md',offset:page.next_offset}),
  {skill:'build',path:'references/long.md',content:'🏗️山谷',next_offset:null});
 assert.throws(()=>valley.readSkill({skill:'linked'}),/没有该技能/);
 assert.throws(()=>valley.readSkill({skill:'build',path:'linked/long.md'}),/没有该文件/);
 assert.throws(()=>valley.readSkill({skill:'build',path:'../../AGENTS.md'}),/相对文件路径/);
 assert.throws(()=>valley.readSkill({skill:'build',path:path.join(skillDir(second),'SKILL.md')}),/相对文件路径/);
 fs.writeFileSync(path.join(first,'AGENTS.md'),'更新后的工程规则');
 assert.equal(projectAgentRules(first).rules,'更新后的工程规则');
 fs.rmSync(path.join(second,'AGENTS.md'));
 assert.equal(projectAgentRules(second).rules,'');
 const empty=path.join(primary,'projects','empty');
 fs.mkdirSync(empty);
 assert.deepEqual(projectAgentRules(empty).catalog,[]);
 assert.equal(projectAgentRules(empty).rules,'');
});

test('image upload batches preserve original bytes, ordering and conversation ownership',t=>{
 const uploads=imageUploads();t.after(()=>uploads.close());
 const batch=uploads.begin('first'),large=Buffer.alloc(imageBlockBytes*12+37,71);
 for(let index=0;index<6;index++){
  const bytes=index===0?large:Buffer.from('gif-'+index);
  for(let offset=0;offset<bytes.length;offset+=imageBlockBytes){
   uploads.append({batch,chat:'first',index,offset,size:bytes.length,name:index+'.gif',mime:'image/gif',
    data:bytes.subarray(offset,offset+imageBlockBytes).toString('base64')});
  }
 }
 assert.throws(()=>uploads.take(batch,'second'),/传输已结束/);
 const images=uploads.take(batch,'first');assert.equal(images.length,6);
 assert.deepEqual(images[0].bytes,large);assert.equal(images[5].name,'5.gif');
 assert.throws(()=>uploads.take(batch,'first'),/传输已结束/);
 const partial=uploads.begin('first');
 uploads.append({batch:partial,chat:'first',index:0,offset:0,size:5,name:'图.webp',mime:'image/webp',data:'YQ=='});
 assert.throws(()=>uploads.append({batch:partial,chat:'first',index:0,offset:0,data:'YQ=='}),/位置不符/);
 assert.throws(()=>uploads.take(partial,'first'),/尚未传完/);
});

test('global chats migrate each project once, page older messages and retain replies in their originating conversation',t=>{
 const primary=fs.mkdtempSync(path.join(os.tmpdir(),'tw-sessions-'));
 t.after(()=>fs.rmSync(primary,{recursive:true,force:true}));
 for(const name of ['港口','山谷']){
  const dir=path.join(primary,'projects',name);fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'project.json'),JSON.stringify({name}));
  fs.writeFileSync(path.join(dir,'ai-chat.json'),JSON.stringify({profile:{key:'fixture-secret'},
   history:[{id:'same-legacy-id',role:'user',text:'规划'+name},{role:'assistant',text:'已查看',receipts:[{name:'inspect_plan'}]}]}));
 }
 const first=chatSessions(primary),peer=chatSessions(primary);
 try{
  assert.equal(peer.list().length,2);
  const harbor=peer.list().find(c=>c.title==='规划港口').id;
  assert.equal(peer.page(harbor).messages[1].receipts[0].name,'inspect_plan');
  assert.equal(peer.page(harbor).messages[0].project,'港口');
  const picture={name:'草图.png',mime:'image/png',bytes:Buffer.from('image fixture'),thumb:'thumbnail'};
  const a=first.create(),turn=first.start(a,'城墙试段','港口','harbor','agent',[picture]),b=peer.create();
  const attachment=peer.page(a).messages[0].attachments[0];
  assert.equal(peer.image(a,attachment.id).data,picture.bytes.toString('base64'));
  assert.throws(()=>peer.image(b,attachment.id),/没有这张图片/);
  assert.equal(first.snapshot().chat.id,b);
  assert.throws(()=>peer.start(a,'重复请求','山谷','valley'),/正在回复/);
  peer.stop(a);assert.equal(first.shouldStop(a,turn.reply.id),true);
  first.update(a,{...turn.reply,text:'试段草稿',receipts:[{name:'create_draft'}]},true);
  assert.equal(peer.page(b).messages.length,0);
  const continued=peer.start(a,'接着设计','山谷','valley');
  assert.equal(continued.history.at(-2).projectId,'harbor');
  assert.equal(continued.history.at(-1).projectId,'valley');
  peer.update(a,continued.reply,true);
  for(let i=0;i<25;i++){const {reply}=first.start(a,String(i),'港口','harbor');first.update(a,reply,true);}
  const recent=peer.page(a),older=peer.page(a,recent.before);
  assert.equal(recent.messages.length,40);assert.equal(older.messages.length,14);
  assert.equal(older.messages[0].text,'城墙试段');
  peer.rename(a,'城墙');assert.equal(first.select(a),a);
  assert.equal(peer.snapshot().chat.title,'城墙');
  first.remove(harbor);assert.ok(!peer.list().some(c=>c.id===harbor));
 }finally{first.close();peer.close();}
 const reopened=chatSessions(primary);
 try{assert.ok(!reopened.list().some(c=>c.title==='规划港口'));assert.equal(reopened.snapshot().chat.title,'城墙');}
 finally{reopened.close();}
});

test('chat connections migrate once and share an editable key across projects only for its endpoint',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'tw-chat-config-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const old=path.join(root,'projects','old'),current=path.join(root,'projects','current');
 for(const dir of [old,current]){
  fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'project.json'),'{}');
 }
 const profile={provider:'custom',model:'local-test',base:'http://localhost:9933/v1',protocol:'chat',tools:true};
 const history=JSON.stringify({profile,history:[{role:'user',text:'only in old'}]});
 fs.writeFileSync(path.join(old,'ai-chat.json'),history);
 const a=sharedChatSettings(root,current),b=sharedChatSettings(root,old);
 assert.deepEqual(a.status(),{profile,hasKey:false});a.configure({...profile,key:'fixture-key'});
 const file=path.join(root,'plugins','ai-chat-settings','connection.json');
 assert.equal(JSON.parse(fs.readFileSync(file)).key,'fixture-key');
 assert.deepEqual(b.status(),{profile,hasKey:true});assert.equal(b.resolve(profile).key,'fixture-key');
 assert.equal(b.resolve({...profile,base:'http://localhost:9934/v1'}).key,'');
 assert.equal(b.resolve({...profile,protocol:'responses'}).key,'');
 fs.writeFileSync(file,JSON.stringify({...profile,key:'edited-fixture-key'}));
 b.configure({...profile,key:'',model:'another'});assert.equal(a.resolve(profile).key,'edited-fixture-key');
 a.forget(profile);assert.equal(b.status().hasKey,false);
 assert.equal(fs.readFileSync(path.join(old,'ai-chat.json'),'utf8'),history);
 assert.equal(fs.existsSync(path.join(current,'ai-chat.json')),false);
});

const tool={name:'inspect_plan',description:'Inspect plan',inputSchema:{type:'object',properties:{}}};
const fn={name:tool.name,arguments:'{}'};
const samples={
 responses:[
  [{type:'response.completed',response:{output:[{type:'function_call',call_id:'a',...fn}]}}],
  [{type:'response.output_text.delta',delta:'完成'},{type:'response.completed',response:{output:[]}}],
 ],
 chat:[
  [{choices:[{delta:{tool_calls:[{index:0,id:'a',function:fn}]},finish_reason:'tool_calls'}]}],
  [{choices:[{delta:{content:'完成'},finish_reason:'stop'}]}],
 ],
 gemini:[
  [{candidates:[{content:{parts:[{functionCall:{id:'a',name:tool.name,args:{}}}]},finishReason:'STOP'}]}],
  [{candidates:[{content:{parts:[{text:'完成'}]},finishReason:'STOP'}]}],
 ],
 anthropic:[
  [{type:'content_block_start',index:0,content_block:{type:'tool_use',id:'a',name:tool.name,input:{}}},{type:'message_stop'}],
  [{type:'content_block_start',index:0,content_block:{type:'text',text:''}},{type:'content_block_delta',index:0,delta:{type:'text_delta',text:'完成'}},{type:'message_stop'}],
 ],
 ollama:[
  [{message:{tool_calls:[{function:{name:tool.name,arguments:{}}}]},done:true}],
  [{message:{content:'完成'},done:true}],
 ],
};
for(const [protocol,rounds] of Object.entries(samples))test(protocol+' streams a tool call and returns its result',async t=>{
 const requests=[];
 const server=http.createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;
  const events=rounds[Math.min(requests.length,rounds.length-1)];requests.push(JSON.parse(raw));
  res.setHeader('content-type',protocol==='ollama'?'application/x-ndjson':'text/event-stream');
  for(const event of events){
   const data=JSON.stringify(event);
   res.write(protocol==='ollama'?data+'\n':'data: '+data+'\n\n');
  }
  res.end();
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>{server.closeAllConnections();server.close();});
 const config=connection({provider:'custom',protocol,base:'http://127.0.0.1:'+server.address().port,model:'fixture'});
 const images=[{mime:'image/jpeg',data:'anBn'},{mime:'image/png',data:'cG5n'}];
 const session=modelSession(config,'工坊',[{role:'user',text:'查看规划'}],images);
 const calls=await session.turn([tool],AbortSignal.timeout(3000),()=>{});
 const request=requests[0];
 if(protocol==='ollama')assert.deepEqual(request.messages.at(-1).images,images.map(i=>i.data));
 if(protocol==='gemini')assert.deepEqual(request.contents[0].parts.slice(1).map(p=>p.inlineData),images.map(i=>({mimeType:i.mime,data:i.data})));
 if(protocol==='anthropic')assert.deepEqual(request.messages[0].content.slice(1).map(p=>p.source),images.map(i=>({type:'base64',media_type:i.mime,data:i.data})));
 if(protocol==='responses')assert.deepEqual(request.input[0].content.slice(1).map(p=>p.image_url),images.map(i=>'data:'+i.mime+';base64,'+i.data));
 if(protocol==='chat')assert.deepEqual(request.messages.at(-1).content.slice(1).map(p=>p.image_url.url),images.map(i=>'data:'+i.mime+';base64,'+i.data));
 assert.equal(calls[0].name,tool.name);assert.deepEqual(calls[0].args,{});
 session.results([{...calls[0],result:'scope-verified'}]);
 session.toolImages([{mime:'image/png',data:'dmlzdWFsLXRvb2w=',label:'河岸截图'}]);
 let answer='';
 assert.deepEqual(await session.turn([],AbortSignal.timeout(3000),delta=>answer+=delta,{finalize:true}),[]);
 assert.equal(answer,'完成');assert.match(JSON.stringify(requests[1]),/scope-verified/);
 assert.match(JSON.stringify(requests[1]),/已结束工具调用/);
 assert.match(JSON.stringify(requests[1]),/dmlzdWFsLXRvb2w=/);
 assert.equal(requests[1].tools?.length??0,0);
 await session.turn([],AbortSignal.timeout(3000),()=>{});
 assert.doesNotMatch(JSON.stringify(requests[2]),/dmlzdWFsLXRvb2w=/);
 assert.match(JSON.stringify(requests[2]),/河岸截图/);
});
