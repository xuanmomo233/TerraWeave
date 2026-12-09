import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';

const pageSize=40;
const titleFrom=text=>Array.from(String(text??'').trim().split(/\r?\n/)[0]).slice(0,48).join('')||'新会话';

export function chatSessions(primary){
 const directory=path.join(primary,'plugins','ai-chat-settings');
 fs.mkdirSync(directory,{recursive:true});
 const db=new DatabaseSync(path.join(directory,'sessions.sqlite'));
 db.exec(`PRAGMA busy_timeout=10000; PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY,title TEXT NOT NULL,updated INTEGER NOT NULL,version INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS messages(seq INTEGER PRIMARY KEY,id TEXT NOT NULL UNIQUE,chat TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    role TEXT NOT NULL,body TEXT NOT NULL,version INTEGER NOT NULL,lease INTEGER,stop INTEGER NOT NULL DEFAULT 0);
 CREATE INDEX IF NOT EXISTS messages_chat ON messages(chat,seq);
 CREATE TABLE IF NOT EXISTS images(id TEXT PRIMARY KEY,message TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,mime TEXT NOT NULL,bytes BLOB NOT NULL);
 CREATE UNIQUE INDEX IF NOT EXISTS one_reply ON messages(chat) WHERE lease IS NOT NULL;
 CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);`);
 const get=(query,...args)=>db.prepare(query).get(...args);
 const all=(query,...args)=>db.prepare(query).all(...args);
 const exec=(query,...args)=>db.prepare(query).run(...args);
 function transaction(fn){
  db.exec('BEGIN IMMEDIATE');
  try{const result=fn();db.exec('COMMIT');return result;}
  catch(error){db.exec('ROLLBACK');throw error;}
 }
 function insertChat(title='新会话',time=Date.now()){
  const id=randomUUID();exec('INSERT INTO chats(id,title,updated) VALUES(?,?,?)',id,title,time);return id;
 }
 const last=()=>get("SELECT value FROM meta WHERE key='last'")?.value;
 function select(id){
  if(!get('SELECT id FROM chats WHERE id=?',id))throw Error('会话已删除');
  exec("INSERT OR REPLACE INTO meta VALUES('last',?)",id);return id;
 }
 function bump(id){
  const row=get('UPDATE chats SET version=version+1,updated=? WHERE id=? RETURNING version',Date.now(),id);
  if(!row)throw Error('会话已删除');
  return row.version;
 }
 function add(chat,row,version,lease=null){
  exec('INSERT INTO messages(id,chat,role,body,version,lease) VALUES(?,?,?,?,?,?)',
   row.id,chat,row.role,JSON.stringify(row),version,lease);
 }
 function attach(chat,message,images){
  if(!images.length)return;
  const row=JSON.parse(get('SELECT body FROM messages WHERE chat=? AND id=?',chat,message).body);
  row.attachments??=[];
  for(const image of images){
   const id=randomUUID();exec('INSERT INTO images VALUES(?,?,?,?)',id,message,image.mime,image.bytes);
   row.attachments.push({id,name:image.name,mime:image.mime,thumb:image.thumb});
  }
  exec('UPDATE messages SET body=?,version=? WHERE id=?',JSON.stringify(row),bump(chat),message);
 }
 function recover(chat){
  const rows=all('SELECT id,body FROM messages WHERE chat=? AND lease<?',chat,Date.now());
  for(const row of rows){
   const body={...JSON.parse(row.body),error:'上次回复已中断'};
   for(const receipt of body.receipts??[])if(receipt.status==='执行中')receipt.status='已中断';
   exec('UPDATE messages SET body=?,version=?,lease=NULL WHERE id=?',JSON.stringify(body),bump(chat),row.id);
  }
 }
 const importWarnings=[];
 function migrate(){
  if(!all('PRAGMA table_info(chats)').some(column=>column.name==='mode'))db.exec("ALTER TABLE chats ADD COLUMN mode TEXT");
  const folder=path.join(primary,'projects'),roots=[primary];
  if(fs.existsSync(folder))for(const e of fs.readdirSync(folder,{withFileTypes:true})){
   const dir=path.join(folder,e.name);
   if(e.isDirectory()&&fs.existsSync(path.join(dir,'project.json')))roots.push(dir);
  }
  for(const root of roots){
   const key='legacy/'+path.relative(primary,root),file=path.join(root,'ai-chat.json');
   if(get('SELECT key FROM meta WHERE key=?',key)||!fs.existsSync(file))continue;
   let history;
   try{history=JSON.parse(fs.readFileSync(file,'utf8')).history;}
   catch{importWarnings.push('未能读取旧聊天记录：'+file);continue;}
   if(!Array.isArray(history)||history.some(row=>!row||!['user','assistant'].includes(row.role))){
    importWarnings.push('旧聊天记录格式无效：'+file);continue;
   }
   if(history.length){
    const project=projectName(root),title=titleFrom(history.find(r=>r.role==='user')?.text??history[0].text);
    const id=insertChat(title,Math.trunc(fs.statSync(file).mtimeMs));
    for(const row of history)add(id,{...row,id:randomUUID(),project,projectId:root===primary?'primary':path.basename(root)},0);
   }
   exec('INSERT INTO meta VALUES(?,?)',key,'1');
  }
  if(!last())select(get('SELECT id FROM chats ORDER BY updated DESC LIMIT 1')?.id??insertChat());
 }
 try{transaction(migrate);}catch(error){db.close();throw error;}
 function summary(id){return get('SELECT * FROM chats WHERE id=?',id??last());}
 function page(chat,before=Number.MAX_SAFE_INTEGER,limit=pageSize){
  const rows=all('SELECT seq,body FROM messages WHERE chat=? AND seq<? ORDER BY seq DESC LIMIT ?',chat,before,limit+1);
  const more=rows.length>limit;if(more)rows.pop();
  rows.reverse();return {messages:rows.map(r=>JSON.parse(r.body)),before:more?rows[0].seq:null};
 }
 return {
  close:()=>db.close(),select:id=>transaction(()=>select(id)),page,importWarnings,
  attach:(chat,message,images)=>transaction(()=>attach(chat,message,images)),
  imagePart(chat,id,offset,length){
   if(!Number.isSafeInteger(offset)||offset<0)throw Error('无效的图片读取位置');
   const row=get('SELECT images.mime,length(bytes) AS size,substr(bytes,?,?) AS part FROM images JOIN messages ON messages.id=images.message WHERE messages.chat=? AND images.id=?',offset+1,length,chat,id);
   if(!row||offset>=row.size)throw Error('会话图片或读取位置无效');
   return {mime:row.mime,size:row.size,data:Buffer.from(row.part).toString('base64')};
  },
  image(chat,id){
   const row=get('SELECT images.mime,images.bytes FROM images JOIN messages ON messages.id=images.message WHERE messages.chat=? AND images.id=?',chat,id);
   if(!row)throw Error('会话中没有这张图片');
   return {mime:row.mime,data:Buffer.from(row.bytes).toString('base64')};
  },
  list:()=>all('SELECT id,title,updated FROM chats ORDER BY updated DESC,rowid DESC'),
  create:()=>transaction(()=>select(insertChat())),
  setMode(id,mode){
   if(!['agent','chat'].includes(mode))throw Error('工作模式无效');
   transaction(()=>{bump(id);exec('UPDATE chats SET mode=? WHERE id=?',mode,id);});
  },
  rename(id,title){
   if(typeof title!=='string'||!title.trim()||title.trim().length>100)throw Error('请输入 1 至 100 字的会话名称');
   transaction(()=>{bump(id);exec('UPDATE chats SET title=? WHERE id=?',title.trim(),id);});
  },
  remove:id=>transaction(()=>{
   recover(id);
   if(get('SELECT id FROM messages WHERE chat=? AND lease IS NOT NULL',id))throw Error('请先停止该会话的回复');
   exec('DELETE FROM chats WHERE id=?',id);
   if(id===last())select(get('SELECT id FROM chats ORDER BY updated DESC LIMIT 1')?.id??insertChat());
   return last();
  }),
  snapshot(id,knownVersion){
   return transaction(()=>{
    const chat=summary(id)??summary(last());
    recover(chat.id);const current=summary(chat.id);
    const running=!!get('SELECT id FROM messages WHERE chat=? AND lease IS NOT NULL',chat.id);
    if(id===chat.id&&Number.isSafeInteger(knownVersion)&&knownVersion>=0&&knownVersion<=current.version){
     return {chat:current,running,history:all('SELECT body FROM messages WHERE chat=? AND version>? ORDER BY seq',chat.id,knownVersion).map(r=>JSON.parse(r.body))};
    }
    const result=page(chat.id);
    return {chat:current,running,history:result.messages,before:result.before,reset:true};
   });
  },
  start(id,text,project,projectId,mode='chat',images=[],workflowTitle){
   return transaction(()=>{
    const chat=id&&summary(id);if(!chat)throw Error('请重新打开会话');
    recover(id);
    if(get('SELECT id FROM messages WHERE chat=? AND lease IS NOT NULL',id))throw Error('此会话正在回复');
    const empty=!get('SELECT seq FROM messages WHERE chat=? LIMIT 1',id),v=bump(id);
    if(empty&&chat.title==='新会话')exec('UPDATE chats SET title=? WHERE id=?',titleFrom(text||images[0]?.name||'三维截图'),id);
    const userId=randomUUID();
    add(id,{id:userId,role:'user',text,project,projectId,mode},v);attach(id,userId,images);
    const history=page(id,Number.MAX_SAFE_INTEGER,16).messages;
    const reply={id:randomUUID(),role:'assistant',text:'',receipts:[],project,projectId,mode,workflowTitle};
    add(id,reply,bump(id),Date.now()+60000);
    return {reply,history,userId};
   });
  },
  update(chat,reply,finished=false){
   return transaction(()=>{
    const row=get('SELECT stop FROM messages WHERE chat=? AND id=? AND lease IS NOT NULL',chat,reply.id);
    if(!row)return false;
    exec('UPDATE messages SET body=?,version=?,lease=? WHERE id=?',JSON.stringify(reply),bump(chat),finished?null:Date.now()+60000,reply.id);
    return !row.stop;
   });
  },
  stop:id=>exec('UPDATE messages SET stop=1 WHERE chat=? AND lease IS NOT NULL',id),
  shouldStop:(chat,id)=>get('SELECT stop FROM messages WHERE chat=? AND id=? AND lease IS NOT NULL',chat,id)?.stop!==0,
 };
}

export function projectName(root){
 try{return JSON.parse(fs.readFileSync(path.join(root,'project.json'),'utf8')).name||path.basename(root);}
 catch(error){if(error.code==='ENOENT')return '主工程';throw error;}
}
