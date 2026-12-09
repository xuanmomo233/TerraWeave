import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {registeredProject} from './workspace-paths.mjs';
import {pluginPackageStore} from './plugin-package-store.mjs';

// Desktop windows and independent MCP processes edit the same installation.
// Keep the write transaction synchronous and release it before running plugin code.
export function sharedPluginLibrary(primary){
 const directory=path.join(primary,'plugins'),file=path.join(directory,'registry.sqlite');
 const packages=pluginPackageStore(directory);
 let transaction;
 function connect(){
  fs.mkdirSync(directory,{recursive:true});
  const db=new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout=10000');
  db.exec('CREATE TABLE IF NOT EXISTS registry (id INTEGER PRIMARY KEY CHECK(id=1), profile TEXT NOT NULL)');
  return db;
 }
 function write(fn){
  const db=connect();
  try{
   db.exec('BEGIN IMMEDIATE');transaction=db;
   const result=fn();
   db.exec('COMMIT');return result;
  }finally{transaction=null;db.close();}
 }
 function save(profile){
  transaction.prepare('INSERT OR REPLACE INTO registry(id,profile) VALUES(1,?)').run(JSON.stringify(profile));
 }
 const profile=db=>db.prepare('SELECT profile FROM registry WHERE id=1').get()?.profile;
 function read(migrate){
  if(transaction){
   const data=profile(transaction);if(data)return JSON.parse(data);
   const first=migrate();save(first);return first;
  }
  const db=connect();let data;
  try{data=profile(db);}finally{db.close();}
  return data?JSON.parse(data):write(()=>read(migrate));
 }
 function roots(){
  const projects=path.join(primary,'projects');
  const names=fs.existsSync(projects)?fs.readdirSync(projects,{withFileTypes:true}):[];
  return [primary,...names.filter(e=>e.isDirectory()).map(e=>registeredProject(primary,e.name)?.root).filter(Boolean).sort()];
 }
 return {file,packages,primary,read,write,save,roots};
}
