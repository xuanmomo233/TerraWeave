export const providers={
 openai:['GPT','responses','https://api.openai.com/v1','gpt-4.1','OPENAI_API_KEY'],
 gemini:['Gemini','gemini','https://generativelanguage.googleapis.com/v1beta','gemini-2.5-flash','GEMINI_API_KEY'],
 claude:['Claude','anthropic','https://api.anthropic.com/v1','','ANTHROPIC_API_KEY'],
 deepseek:['DeepSeek','chat','https://api.deepseek.com','deepseek-chat','DEEPSEEK_API_KEY'],
 qwen:['通义千问','chat','https://dashscope.aliyuncs.com/compatible-mode/v1','qwen-plus','DASHSCOPE_API_KEY'],
 glm:['智谱','chat','https://open.bigmodel.cn/api/paas/v4','glm-4-plus','ZHIPU_API_KEY'],
 kimi:['Kimi','chat','https://api.moonshot.cn/v1','','MOONSHOT_API_KEY'],
 openrouter:['OpenRouter','chat','https://openrouter.ai/api/v1','','OPENROUTER_API_KEY'],
 ollama:['Ollama','ollama','http://localhost:11434','qwen2.5:7b',''],
 custom:['自定义接口','chat','','',''],
};

async function* events(response,ndjson){
 const decoder=new TextDecoder();
 let buffer='',data=[];
 const parse=line=>line==='[DONE]'?null:JSON.parse(line);
 for await(const bytes of response.body){
  buffer+=decoder.decode(bytes,{stream:true});
  let end;
  while((end=buffer.indexOf('\n'))>=0){
   const line=buffer.slice(0,end).trimEnd();buffer=buffer.slice(end+1);
   if(ndjson){if(line)yield parse(line);}
   else if(line.startsWith('data:'))data.push(line.slice(5).trimStart());
   else if(!line&&data.length){yield parse(data.join('\n'));data=[];}
  }
 }
 buffer+=decoder.decode();
 if(ndjson&&buffer.trim())yield parse(buffer.trim());
 if(!ndjson&&buffer.startsWith('data:'))data.push(buffer.slice(5).trim());
 if(data.length)yield parse(data.join('\n'));
}

export function connection(input){
 const preset=providers[input.provider];
 if(!Array.isArray(preset))throw Error('请选择服务商');
 const custom=input.provider==='custom',protocol=custom?input.protocol:preset[1];
 if(!['responses','anthropic','gemini','chat','ollama'].includes(protocol))throw Error('请选择支持的接口协议');
 const url=new URL(custom||input.provider==='ollama'?input.base:preset[2]);
 if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw Error('接口地址需为 HTTP 或 HTTPS 服务根地址');
 const key=String(input.key||(!custom&&preset[4]?process.env[preset[4]]:'')||'');
 if(!custom&&input.provider!=='ollama'&&!key)throw Error('请输入 API Key 或设置 '+preset[4]);
 const model=String(input.model||preset[3]).trim();
 if(!model)throw Error('请输入服务商提供的模型 ID');
 return {protocol,base:url.href.replace(/\/$/,''),key,model};
}

export function modelSession(config,system,history,images=[]){
 const {protocol,base,key,model}=config;
 const messages=history.map(({role,text})=>({role,content:text}));
 if(typeof images==='string')images=[{mime:'image/png',data:images}];
 if(images.length){
  const current=messages.at(-1),text=current.content;
  if(protocol==='ollama')current.images=images.map(i=>i.data);
  else if(protocol==='anthropic')current.content=[{type:'text',text},...images.map(i=>({type:'image',source:{type:'base64',media_type:i.mime,data:i.data}}))];
  else if(protocol==='responses')current.content=[{type:'input_text',text},...images.map(i=>({type:'input_image',image_url:'data:'+i.mime+';base64,'+i.data}))];
  else if(protocol==='chat')current.content=[{type:'text',text},...images.map(i=>({type:'image_url',image_url:{url:'data:'+i.mime+';base64,'+i.data}}))];
 }
 const contents=protocol==='gemini'?history.map(({role,text})=>({role:role==='assistant'?'model':'user',parts:[{text}]})):[];
 if(protocol==='gemini'&&images.length)contents.at(-1).parts.push(...images.map(i=>({inlineData:{mimeType:i.mime,data:i.data}})));
 const functions=tools=>tools.map(t=>({name:t.name,description:t.description,parameters:t.inputSchema}));
 let expireToolImages;
 return {async turn(tools,signal,onText,{finalize=false}={}){
  const instructions=finalize?system+'\n本轮已结束工具调用。现在根据已有回执交付最终答复，清楚标记未完成事项和缺少证据的结论。':system;
  const headers={'content-type':'application/json'};
  let url,body;
  if(protocol==='responses'){
   url=base+'/responses';body={model,instructions,input:messages,stream:true,store:false,include:['reasoning.encrypted_content'],
    tools:functions(tools).map(t=>({...t,type:'function',strict:false}))};
  }else if(protocol==='anthropic'){
   url=base+'/messages';headers['anthropic-version']='2023-06-01';headers['x-api-key']=key;
   body={model,system:instructions,messages,max_tokens:4096,stream:true,tools:tools.map(t=>({name:t.name,description:t.description,input_schema:t.inputSchema}))};
  }else if(protocol==='gemini'){
   url=base+'/models/'+encodeURIComponent(model)+':streamGenerateContent?alt=sse';headers['x-goog-api-key']=key;
   body={systemInstruction:{parts:[{text:instructions}]},contents,...(tools.length?{tools:[{functionDeclarations:functions(tools).map(({parameters,...t})=>({...t,parametersJsonSchema:parameters}))}]}:{})};
  }else{
   url=base+(protocol==='ollama'?'/api/chat':'/chat/completions');
   body={model,messages:[{role:'system',content:instructions},...messages],stream:true,
    ...(tools.length?{tools:functions(tools).map(t=>({type:'function',function:t}))}:{})};
  }
  if(key&&!['gemini','anthropic'].includes(protocol))headers.authorization='Bearer '+key;
  const payload=JSON.stringify(body);
  expireToolImages?.();
  expireToolImages=undefined;
  const response=await fetch(url,{method:'POST',headers,body:payload,signal,redirect:'error'});
  if(!response.ok)throw Error('模型接口返回 HTTP '+response.status+' · '+(await response.text()).slice(0,350).replaceAll(key||'\u0000','***'));
  let text='',reasoning='',output,ended=false;
  const calls=[],parts=[],fragments=new Map();
  function append(value){if(value){text+=value;onText(value);}}
  for await(const e of events(response,protocol==='ollama')){
   if(!e){ended=true;continue;}
   if(e.error||['response.failed','response.incomplete'].includes(e.type))throw Error(e.error?.message||e.response?.error?.message||'模型返回不完整');
   if(protocol==='responses'){
    if(e.type==='response.output_text.delta')append(e.delta);
    if(e.type==='response.completed'){ended=true;output=e.response.output;}
   }else if(protocol==='anthropic'){
    if(e.type==='content_block_start')parts[e.index]={...e.content_block};
    if(e.type==='content_block_delta'){
     const block=parts[e.index],d=e.delta;
     if(d.type==='text_delta'){block.text+=d.text;append(d.text);}
     if(d.type==='input_json_delta')block.partial=(block.partial??'')+d.partial_json;
     if(d.type==='thinking_delta')block.thinking+=d.thinking;
     if(d.type==='signature_delta')block.signature=d.signature;
    }
    if(e.type==='message_stop')ended=true;
   }else if(protocol==='gemini'){
    const candidate=e.candidates?.[0];
    for(const part of candidate?.content?.parts??[]){parts.push(part);if(!part.thought)append(part.text);}
    if(candidate?.finishReason)ended=candidate.finishReason==='STOP';
   }else if(protocol==='ollama'){
    append(e.message?.content);
    reasoning+=e.message?.thinking??'';
    for(const call of e.message?.tool_calls??[])calls.push({name:call.function.name,args:call.function.arguments});
    if(e.done)ended=true;
   }else{
    const choice=e.choices?.[0],d=choice?.delta;
    append(d?.content);reasoning+=d?.reasoning_content??'';
    for(const item of d?.tool_calls??[]){
     const f=fragments.get(item.index)??{id:'',name:'',args:''};
     f.id+=item.id??'';f.name+=item.function?.name??'';f.args+=item.function?.arguments??'';
     fragments.set(item.index,f);
    }
    if(choice?.finish_reason==='stop'||choice?.finish_reason==='tool_calls')ended=true;
   }
  }
  if(!ended)throw Error('模型响应中断，请检查连接后重试');
  if(protocol==='responses'){
   messages.push(...output);
   for(const item of output)if(item.type==='function_call')calls.push({name:item.name,id:item.call_id,args:JSON.parse(item.arguments)});
  }else if(protocol==='anthropic'){
   for(const part of parts)if(part.type==='tool_use'){
    if(part.partial){part.input=JSON.parse(part.partial);delete part.partial;}
    calls.push({name:part.name,id:part.id,args:part.input});
   }
   messages.push({role:'assistant',content:parts});
  }else if(protocol==='gemini'){
   contents.push({role:'model',parts});
   for(const part of parts)if(part.functionCall)calls.push({name:part.functionCall.name,id:part.functionCall.id,args:part.functionCall.args??{}});
  }else{
   for(const f of fragments.values())calls.push({...f,args:JSON.parse(f.args||'{}')});
   messages.push({role:'assistant',content:text,...(reasoning?{[protocol==='ollama'?'thinking':'reasoning_content']:reasoning}:{}),
    ...(calls.length?{tool_calls:calls.map(c=>({id:c.id,type:'function',function:{name:c.name,arguments:protocol==='ollama'?c.args:JSON.stringify(c.args)}}))}:{})});
  }
  return calls;
 },results(rows){
  if(protocol==='anthropic')messages.push({role:'user',content:rows.map(c=>({type:'tool_result',tool_use_id:c.id,content:c.result}))});
  else if(protocol==='gemini')contents.push({role:'user',parts:rows.map(c=>({functionResponse:{name:c.name,...(c.id?{id:c.id}:{}),response:{output:c.result}}}))});
  else for(const c of rows)messages.push(protocol==='responses'?{type:'function_call_output',call_id:c.id,output:c.result}:
   {role:'tool',...(protocol==='ollama'?{tool_name:c.name}:{tool_call_id:c.id}),content:c.result});
 },toolImages(images){
  if(!images.length)return;
  const text='以下是本轮工具生成的实际图片，按对应文件名查看。';
  const evidence='已通过本轮工具查看图片：'+images.map(i=>i.label).join('、');
  const labeled=render=>images.flatMap(image=>[render.label(image.label),render.image(image)]);
  const url=i=>'data:'+i.mime+';base64,'+i.data;
  if(protocol==='gemini'){
   const current={role:'user',parts:[{text},...labeled({label:text=>({text}),image:i=>({inlineData:{mimeType:i.mime,data:i.data}})})]};
   contents.push(current);expireToolImages=()=>{current.parts=[{text:evidence}];};
  }else if(protocol==='anthropic'){
   const parts=messages.at(-1).content,start=parts.length;
   parts.push({type:'text',text},...labeled({
    label:text=>({type:'text',text}),image:i=>({type:'image',source:{type:'base64',media_type:i.mime,data:i.data}}),
   }));
   expireToolImages=()=>parts.splice(start,Infinity,{type:'text',text:evidence});
  }else if(protocol==='responses'){
   const current={role:'user',content:[{type:'input_text',text},...labeled({
    label:text=>({type:'input_text',text}),image:i=>({type:'input_image',image_url:url(i)}),
   })]};
   messages.push(current);expireToolImages=()=>{current.content=evidence;};
  }else if(protocol==='ollama'){
   const current={role:'user',content:text+'\n'+images.map(i=>i.label).join('\n'),images:images.map(i=>i.data)};
   messages.push(current);expireToolImages=()=>{current.content=evidence;delete current.images;};
  }else{
   const current={role:'user',content:[{type:'text',text},...labeled({
    label:text=>({type:'text',text}),image:i=>({type:'image_url',image_url:{url:url(i)}}),
   })]};
   messages.push(current);expireToolImages=()=>{current.content=evidence;};
  }
 }};
}
