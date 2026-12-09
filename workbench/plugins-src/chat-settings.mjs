import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {connection,providers} from './chat-providers.mjs';

function publicProfile(input){
 const {protocol,base,model}=connection({...input,key:'validate-profile'});
 return {provider:input.provider,protocol,base,model,tools:input.tools??true};
}

function writeFile(file,bytes,createOnly=false){
 fs.mkdirSync(path.dirname(file),{recursive:true});
 const pending=file+'.pending-'+randomUUID();
 try{
  fs.writeFileSync(pending,bytes,{flag:'wx',mode:0o600});
  if(createOnly){
   try{fs.linkSync(pending,file);}catch(error){if(error.code!=='EEXIST')throw error;}
  }else fs.renameSync(pending,file);
 }finally{fs.rmSync(pending,{force:true});}
}

export function sharedChatSettings(primary,current){
 const directory=path.join(primary,'plugins','ai-chat-settings'),file=path.join(directory,'connection.json');

 let initialized=false;
 function migrate(){
  if(initialized)return;
  if(!fs.existsSync(file)){
   const projects=path.join(primary,'projects'),roots=new Set([current,primary]);
   if(fs.existsSync(projects))for(const item of fs.readdirSync(projects,{withFileTypes:true})){
    if(item.isDirectory()&&fs.existsSync(path.join(projects,item.name,'project.json')))roots.add(path.join(projects,item.name));
   }
   const old=[...roots].map(root=>{
    const source=path.join(root,'ai-chat.json');
    return {root,source,time:fs.statSync(source,{throwIfNoEntry:false})?.mtimeMs};
   }).filter(p=>p.time!==undefined).sort((a,b)=>Number(b.root===current)-Number(a.root===current)||b.time-a.time);
   for(const {source} of old){
    let profile;
    try{
     const saved=JSON.parse(fs.readFileSync(source,'utf8')).profile;
     if(!saved?.model||!Object.hasOwn(providers,saved.provider))continue;
     profile={...publicProfile(saved),key:typeof saved.key==='string'?saved.key:''};
    }catch{continue;}
    writeFile(file,JSON.stringify(profile,null,2)+'\n',true);break;
   }
  }
  initialized=true;
 }
 function read(){
  migrate();
  try{
   const record=JSON.parse(fs.readFileSync(file,'utf8'));
   return {...publicProfile(record),key:typeof record.key==='string'?record.key:''};
  }catch(error){if(error.code==='ENOENT')return {};throw error;}
 }
 function matches(a,b){return a.provider===b.provider&&a.protocol===b.protocol&&a.base===b.base;}
 function write(record){writeFile(file,JSON.stringify(record,null,2)+'\n');}
 function resolve(input,previous=read()){
  const scope=publicProfile(input);
  return connection({...input,key:input.key||(matches(scope,previous)?previous.key:'')});
 }
 return {
  status(){
   const {key,...profile}=read();
   return {profile,hasKey:!!key};
  },
  resolve,
  configure(input){
   const previous=read(),profile=publicProfile(input);
   resolve(input,previous);
   const key=input.key||(matches(profile,previous)?previous.key:'')||'';
   write({...profile,key});
  },
  forget(input){
   const previous=read();
   if(matches(publicProfile({...input,model:'credential-scope'}),previous))write({...previous,key:''});
  },
 };
}
