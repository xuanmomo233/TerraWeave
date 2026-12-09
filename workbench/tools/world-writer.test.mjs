import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {createHash,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {bridgeTransport,worldWriter} from './world-writer.mjs';
import {arcartxWriter} from './arcartx-writer.mjs';
import {normalizeBlockState} from './block-states.mjs';

test('offline block registry fills defaults and rejects invalid properties',()=>{
 assert.equal(normalizeBlockState('oak_log'),'minecraft:oak_log[axis=y]');
 assert.equal(normalizeBlockState('minecraft:oak_log[axis=z]'),'minecraft:oak_log[axis=z]');
 assert.throws(()=>normalizeBlockState('oak_log[axis=up]'),/属性/);
});
test('sign undo and redo carry entity payloads and the original target version',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'terraweave-sign-undo-'));
 t.after(()=>fs.rmSync(root,{recursive:true}));
 const world_uuid='d371b040-fab1-477b-ba1d-0183fdc9950e',draft_id='ade4300c-8654-41cd-aaaa-de4cf56ccbce';
 const sign='minecraft:oak_sign[rotation=0,waterlogged=false]',air='minecraft:air';
 const original={front:['入口','','',''],back:['','请关门','',''],waxed:true};
 const requests=[];
 const writer=worldWriter({directory:root,send:async(_id,request)=>{
  requests.push(request);
  const cell=request.blocks[0];
  const before_sign=requests.length===1?original:cell.before_sign;
  const after_sign=requests.length===1?null:cell.after_sign;
  return {world_uuid,minecraft:'26.2',changed:1,already:0,conflicts:[],undoable:true,
   changes:[{...cell,after:cell.state,before_sign,after_sign}]};
 }});
 const applied=await writer.apply({schema:1,world_uuid,draft_id,draft_revision:1,minecraft:'26.2',
  base:{'0,64,0':sign},changes:{'0,64,0':air},previously_applied:{}});
 assert.equal((await writer.reverse(applied.operation_id,'undo')).complete,true);
 assert.equal((await writer.reverse(applied.operation_id,'redo')).complete,true);
 assert.ok(requests.every(request=>request.minecraft==='26.2'));
 assert.deepEqual(requests[1].blocks[0],{x:0,y:64,z:0,before:air,state:sign,before_sign:null,after_sign:original});
 assert.deepEqual(requests[2].blocks[0],{x:0,y:64,z:0,before:sign,state:air,before_sign:original,after_sign:null});
});
test('an old bridge cannot silently discard sign undo data',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'terraweave-old-bridge-'));
 t.after(()=>fs.rmSync(root,{recursive:true}));
 const world_uuid='d371b040-fab1-477b-ba1d-0183fdc9950e';
 fs.writeFileSync(path.join(root,'heartbeat.json'),JSON.stringify({world_uuid,minecraft:'1.20.1',at_ms:Date.now()}));
 const send=bridgeTransport(root);
 await assert.rejects(send('x',{world_uuid,minecraft:'1.20.1',blocks:[
  {x:0,y:60,z:0,before:'minecraft:air',state:'minecraft:oak_sign',after_sign:{waxed:true}}
 ]}),/需要升级/);
 assert.equal(fs.existsSync(path.join(root,'requests')),false);
});
test('ArcartX bridge binds world, archive and retries to a durable operation receipt',async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'tw-arcartx-mcp-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const world=randomUUID(),id=randomUUID(),other=randomUUID(),heartbeat=path.join(directory,'heartbeat.json');
 const archive=path.join(directory,'fixture.twax.zip'),payload=Buffer.from('fixture transport bytes');
 fs.writeFileSync(archive,payload);
 fs.writeFileSync(heartbeat,JSON.stringify({schema:1,bridge:'terraweave_arcartx',at_ms:Date.now(),worlds:[{name:'world',world_uuid:world}]}));
 const writer=arcartxWriter(directory,{timeout:350});
 assert.equal((await writer.worlds()).worlds[0].world_uuid,world);
 await assert.rejects(writer.deploy(archive,other,id),/指定世界未加载/);
 assert.equal(fs.existsSync(path.join(directory,'requests')),false);
 await assert.rejects(writer.deploy(archive,world,id),new RegExp(id));
 const queued=await writer.status(id);
 assert.equal(queued.status,'queued');
 const request=path.join(directory,'requests',id+'.json'),bytes=fs.readFileSync(request);
 const hash=createHash('sha256').update(payload).digest('hex');
 assert.deepEqual(JSON.parse(bytes),{schema:1,action:'import',world_uuid:world,package_sha256:hash});
 assert.deepEqual(fs.readFileSync(path.join(directory,'imports',hash+'.twax.zip')),payload);
 const resumed=writer.deploy(archive,world,id);
 await delay(35);
 fs.mkdirSync(path.join(directory,'receipts'));
 const receipt={operation_id:id,request_hash:createHash('sha256').update(bytes).digest('hex'),
  complete:false,status:'rejected',conflicts:[{position:[4,60,11],actual:'minecraft:stone'}]};
 fs.writeFileSync(path.join(directory,'receipts',id+'.json'),JSON.stringify(receipt));
 assert.deepEqual(await resumed,receipt);
 assert.deepEqual(await arcartxWriter(directory).status(id),receipt);
 await assert.rejects(writer.undo(world,other,id),/操作 ID 已用于其他 ArcartX 请求/);
});
test('committed batches survive failure and a new writer process can undo the whole write',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'terraweave-writer-'));
 const air='minecraft:air',stone='minecraft:stone';
 const uuid='d371b040-fab1-477b-ba1d-0183fdc9950e';
 const base=Object.fromEntries(Array.from({length:16385},(_,x)=>[x+',59,10',air]));
 const changes=Object.fromEntries(Object.keys(base).map(key=>[key,stone]));
 const world=new Map(Object.entries(base)),receipts=new Map();
 let responses=0;
 const send=async(id,request)=>{
  const existing=receipts.get(id);
  if(existing)return existing;
  const applied=[],conflicts=[];
  let already=0;
  for(const cell of request.blocks){
   const key=[cell.x,cell.y,cell.z].join(',');
   const current=world.get(key);
   if(current===cell.state){already++;continue;}
   if(current!==cell.before){conflicts.push({coordinate:key});continue;}
   world.set(key,cell.state);
   applied.push({...cell,after:cell.state});
  }
  const receipt={changed:applied.length,changes:applied,already,conflicts,world_uuid:uuid,undoable:true};
  receipts.set(id,receipt);
  if(++responses===2)throw Error('第二批回执丢失');
  return receipt;
 };
 try{
  const design={schema:1,world_uuid:uuid,draft_id:'ade4300c-8654-41cd-aaaa-de4cf56ccbce',draft_revision:1,base,changes,previously_applied:{}};
  const writer=worldWriter({directory:root,send}),partial=await writer.apply(design);
  assert.equal(partial.complete,false);assert.equal(partial.changed,16384);
  const restarted=worldWriter({directory:root,send});
  assert.equal(restarted.status(partial.operation_id).batches_committed,1);
  const done=await restarted.apply(design,partial.operation_id);
  assert.equal(done.complete,true);assert.equal(done.changed,16385);assert.equal(responses,2);
  const undo=await restarted.reverse(done.operation_id,'undo');
  assert.equal(undo.changed,16385);
  assert.equal([...world.values()].every(state=>state===air),true);
  const redo=await restarted.reverse(done.operation_id,'redo');
  assert.equal(redo.changed,16385);
 }finally{
  const resolved=fs.realpathSync(root);
  assert.equal(path.dirname(resolved),fs.realpathSync(os.tmpdir()));
  assert.ok(path.basename(resolved).startsWith('terraweave-writer-'));
  for(const file of fs.readdirSync(resolved))fs.unlinkSync(path.join(resolved,file));
  fs.rmdirSync(resolved);
 }
});
