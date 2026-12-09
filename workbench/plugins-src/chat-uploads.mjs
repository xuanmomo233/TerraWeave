import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';

// Blocks stay below the JSON transport's per-request ceiling. The original
// file and the number of files in a message are independent of that ceiling.
export const imageBlockBytes=384*1024;
export function imageUploads(){
 const batches=new Map();
 function discard(id){
  const batch=batches.get(id);if(!batch)return;
  clearTimeout(batch.timer);batch.db.close();batches.delete(id);
 }
 function access(id,chat){
  const batch=batches.get(id);
  if(!batch||batch.chat!==chat)throw Error('图片传输已结束，请重新发送');
  clearTimeout(batch.timer);batch.timer=setTimeout(()=>discard(id),15*60*1000).unref();
  return batch;
 }
 return {
  begin(chat){
   const id=randomUUID(),db=new DatabaseSync('');
   db.exec('CREATE TABLE blocks(image INTEGER,offset INTEGER,bytes BLOB,PRIMARY KEY(image,offset)) WITHOUT ROWID');
   batches.set(id,{chat,db,items:[]});access(id,chat);return id;
  },
  append(event){
   const {items,db}=access(event.batch,event.chat),{index,offset,data}=event;
   if(!Number.isSafeInteger(index)||index<0||index>items.length||typeof data!=='string'||data.length>imageBlockBytes*4/3)
    throw Error('图片分块无效');
   const bytes=Buffer.from(data,'base64');if(!bytes.length)throw Error('图片分块为空');
   if(index===items.length){
    const {name,mime,size,thumb}=event;
    if(offset!==0||typeof name!=='string'||!/^image\/[a-z0-9.+-]+$/i.test(mime)||!Number.isSafeInteger(size)||size<=0||
       thumb&&!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(thumb))throw Error('图片信息无效');
    items.push({name,mime,size,thumb,received:0});
   }
   const file=items[index];
   if(offset!==file.received||offset+bytes.length>file.size)throw Error('图片分块位置不符');
   db.prepare('INSERT INTO blocks VALUES(?,?,?)').run(index,offset,bytes);file.received+=bytes.length;
  },
  take(id,chat){
   if(!id)return [];
   const {items,db}=access(id,chat);
   try{
    return items.map(({name,mime,thumb,size,received},index)=>{
     if(received!==size)throw Error('图片尚未传完');
     const bytes=Buffer.allocUnsafe(size);
     for(const row of db.prepare('SELECT offset,bytes FROM blocks WHERE image=? ORDER BY offset').iterate(index))bytes.set(row.bytes,row.offset);
     return {name,mime,thumb,bytes};
    });
   }finally{discard(id);}
  },
  cancel(id,chat){if(batches.get(id)?.chat===chat)discard(id);},
  close(){for(const id of batches.keys())discard(id);},
 };
}
