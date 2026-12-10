import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {SERVER,serverStatus} from './test-server.mjs';
import {readLevelNbt} from './nbt.mjs';
import {readAnvilChunk,decodeSurfaceChunk} from './world-surface.mjs';
import {bridgeTransport,worldWriter} from './world-writer.mjs';

const [jar,java,brand]=process.argv.slice(2);
if(!jar||!java||!brand)throw Error('Usage: test-legacy-server-live.mjs <server jar> <java 8> <brand fragment>');
const bridge=path.join(SERVER,'plugins','TerraWeaveLegacy');
assert.equal(serverStatus(bridge).running,false);
assert.equal(serverStatus().running,false);
const worldName='bridge-qa-1.12.2',world=path.join(SERVER,worldName);
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'tw-legacy-server-'));
const files=['server.properties','bukkit.yml','spigot.yml','commands.yml','help.yml'];
const settings=new Map();
for(const name of files){
 const file=path.join(SERVER,name);
 if(!fs.existsSync(file))continue;
 const bytes=fs.readFileSync(file);
 settings.set(file,bytes);
 fs.writeFileSync(path.join(scratch,name+'.before'),bytes);
}
const log=path.join(scratch,'server.log'),fd=fs.openSync(log,'a');
const child=spawn(java,['-Dfile.encoding=UTF-8','-Djava.awt.headless=true','-Dlog4j.skipJansi=true','-Xms256M','-Xmx1500M',
 '-jar',path.resolve(jar),'--world',worldName],{cwd:SERVER,stdio:['pipe',fd,fd],windowsHide:true});
fs.closeSync(fd);
const exited=new Promise((resolve,reject)=>{child.once('exit',resolve);child.once('error',reject);});
child.stdin.on('error',()=>{});
console.log(JSON.stringify({version:'1.12.2',brand,log}));
async function until(read){
 for(const end=Date.now()+95000;Date.now()<end;){
  if(child.exitCode!==null||child.signalCode)throw Error('Legacy server stopped. See '+log);
  const found=read();
  if(found)return found;
  await wait(400);
 }
 throw Error('Legacy server did not start or save. See '+log);
}
const submit=bridgeTransport(bridge,{timeout:20000});
const writer=worldWriter({directory:path.join(scratch,'ledger'),send:submit});
let restore;
try{
 const identity=await until(()=>{
  const status=serverStatus(bridge);
  return status.running&&status.identity.world===worldName?status.identity:null;
 });
 assert.equal(identity.minecraft,'1.12.2');
 const banner=fs.readFileSync(log,'utf8').split('\n').find(line=>line.includes('This server is running'));
 assert.ok(banner?.includes(brand),banner);
 const level=await until(()=>readLevelNbt(path.join(world,'level.dat'))?.Data);
 child.stdin.write('save-all flush\n');
 const x=level.SpawnX,z=level.SpawnZ;
 const chunk=()=>readAnvilChunk(path.join(world,'region'),x>>4,z>>4);
 const saved=decodeSurfaceChunk(await until(chunk));
 const y=[245,246,247,248,249,250].find(height=>saved.block(x&15,height,z&15)==='minecraft:air');
 assert.ok(y,'The QA world needs a free fixture cell');
 const before='minecraft:air',key=[x,y,z].join(',');
 const disk=()=>decodeSurfaceChunk(chunk()).block(x&15,y,z&15);
 const apply=async(before,state)=>submit(randomUUID(),{action:'apply_blocks',minecraft:'1.20.1',
  world_uuid:identity.world_uuid,durable:true,physics:false,blocks:[{x,y,z,before,state}]});
 restore=async()=>{
  const actual=disk();
  if(actual!==before)assert.equal((await apply(actual,before)).changed,1);
 };
 const blueprint={schema:1,minecraft:'1.20.1',world_uuid:identity.world_uuid,draft_id:randomUUID(),
  draft_revision:1,base:{[key]:before},changes:{[key]:'minecraft:granite'},previously_applied:{}};
 const expect=(result,changed,conflicts=0)=>{
  assert.equal(result.complete,true,result.error);
  assert.deepEqual([result.changed,result.conflict_count],[changed,conflicts]);
 };
 const applied=await writer.apply(blueprint);
 expect(applied,1);
 assert.equal(disk(),'minecraft:granite');
 expect(await writer.reverse(applied.operation_id,'undo'),1);
 assert.equal(disk(),before);
 expect(await writer.reverse(applied.operation_id,'redo'),1);
 assert.equal(disk(),'minecraft:granite');
 assert.equal((await apply('minecraft:granite','minecraft:diorite')).changed,1);
 expect(await writer.reverse(applied.operation_id,'undo'),0,1);
 assert.equal(disk(),'minecraft:diorite');
 console.log(JSON.stringify({passed:true,version:'1.12.2',server:banner.trim(),conflicts:1,log}));
}finally{
 try{if(restore&&serverStatus(bridge).running)await restore();}
 finally{
  if(child.exitCode===null&&!child.signalCode)child.stdin.end('stop\n');
  const timeout=setTimeout(()=>{if(child.exitCode===null&&!child.signalCode)child.kill();},30000);
  try{await exited;}finally{
   clearTimeout(timeout);
   for(const [file,bytes] of settings)fs.writeFileSync(file,bytes);
  }
 }
}
