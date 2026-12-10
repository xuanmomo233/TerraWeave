import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {SERVER,serverStatus,serverRequest} from './test-server.mjs';
import {bridgeTransport,worldWriter} from './world-writer.mjs';
import {templateDetails} from './template-details.mjs';
import {javaReleases} from '../minecraft-version.js';
import {identifyWorld} from './world-source.mjs';
import {readAnvilChunk,decodeSurfaceChunk} from './world-surface.mjs';
import {readLevelNbt} from './nbt.mjs';
import {savedArmorStands} from './world-visuals.mjs';

const [version,jar,java=process.platform==='win32'?'java.exe':'java',expectedBrand,expectedProfile,saveGroup='']=process.argv.slice(2);
const dataVersion=javaReleases[version];
if(!dataVersion||!jar)throw Error('Usage: test-bridge-versions-live.mjs <Minecraft version> <server jar> [java] [brand fragment]');
assert.equal(serverStatus().running,false,'Stop the dedicated test server before running acceptance');
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'tw-bridge-version-'));
if(saveGroup&&!/^[a-z0-9-]+$/.test(saveGroup))throw Error('Invalid QA save group');
const worlds='bridge-qa-'+version+(saveGroup?'-'+saveGroup:'');
// The cores for each data version share a QA save in the existing test server.
// Separate it from the original 1.20.1 save to avoid upgrading that world.
const log=path.join(scratch,'server.log');
const settings=['server.properties','bukkit.yml','spigot.yml','commands.yml','help.yml','purpur.yml','pufferfish.yml',
 'config/paper-global.yml','config/paper-world-defaults.yml'];
const savedSettings=new Map();
for(const name of settings){
 const file=path.join(SERVER,name);
 if(!fs.existsSync(file))continue;
 const bytes=fs.readFileSync(file);
 savedSettings.set(file,bytes);
 fs.writeFileSync(path.join(scratch,name.replaceAll('/','-')+'.before'),bytes);
}
const paperFamily=/^(paper|purpur|folia)$/i.test(expectedBrand??'');
const paperSettings=path.join(SERVER,'config','bridge-qa',version);
if(paperFamily)fs.mkdirSync(paperSettings,{recursive:true});
const fd=fs.openSync(log,'a');
const child=spawn(java,['-Dfile.encoding=UTF-8','-Xms256M','-Xmx1500M','-XX:ActiveProcessorCount=4',
 '-jar',path.resolve(jar),'--world',worlds,'--nogui',...(paperFamily?['--paper-dir',paperSettings]:[])],
 {cwd:SERVER,stdio:['pipe',fd,fd],windowsHide:true});
fs.closeSync(fd);
const exited=new Promise((resolve,reject)=>{child.once('exit',resolve);child.once('error',reject);});
child.stdin.on('error',()=>{});
console.log(JSON.stringify({version,log}));
async function until(read,timeout=90000){
 for(const end=Date.now()+timeout;Date.now()<end;){
  if(child.exitCode!==null||child.signalCode)throw Error('Server exited. See '+log);
  if(/Error occurred while enabling TerraWeave/.test(fs.readFileSync(log,'utf8')))
   throw Error('Bridge failed to load. See '+log);
  const found=await read();
  if(found)return found;
  await wait(400);
 }
 throw Error('Server readiness check timed out. See '+log);
}
const bridge=path.join(SERVER,'plugins','TerraWeave');
const transport=bridgeTransport(bridge,{timeout:20000});
const writer=worldWriter({directory:path.join(scratch,'ledger'),send:transport});
const blocks=[[0,316,0],[2,316,0],[4,316,0]];
const [anchor,chest,sign]=blocks;
const air='minecraft:air',chestState='minecraft:chest[facing=north,type=single,waterlogged=false]';
const signState='minecraft:oak_sign[rotation=3,waterlogged=false]';
const target=version==='26.4'?'minecraft:calcite_pillar[axis=x]':'minecraft:stone';
const table=values=>Object.fromEntries(blocks.map((p,i)=>[p.join(),values[i]]));
function n(n,bytes){const b=Buffer.alloc(bytes);b.writeIntBE(n,0,bytes);return b;}
const str=value=>Buffer.concat([n(Buffer.byteLength(value),2),Buffer.from(value)]);
const tag=(type,key,bytes)=>Buffer.concat([Buffer.from([type]),str(key),bytes]);
const stacks=new Map();
const details=templateDetails(stacks,dataVersion);
function fixtureItem(id,count){
 const item={id,Count:count};
 const size=dataVersion>=3837?tag(3,'count',n(count,4)):tag(1,'Count',n(count,1));
 stacks.set(item,Buffer.concat([tag(8,'id',str(id)),size,Buffer.from([0])]));
 return item;
}
function chestTemplate(id,count){
 const item=fixtureItem(id,count);
 item.Slot=8;
 return details.block({id:'minecraft:chest',Items:[item]},chestState).payload;
}
const signTemplate=word=>details.block({id:'minecraft:sign',is_waxed:1,
 front_text:{color:'red',messages:[{text:word,bold:1}]},back_text:{color:'blue',messages:['back']}},signState).payload;
const read=async()=>(await serverRequest('read_block_entities',{positions:blocks})).entities;
let dirty=false,identity;
let stand,readStand;
const standId=randomUUID().replaceAll('-','');
try{
 identity=await until(()=>{const s=serverStatus();return s.running&&s.identity.pid===child.pid?s.identity:null;},180000);
 assert.equal(identity.minecraft,version);
 assert.equal(identity.world,worlds,'Refusing to edit a different world');
 if(expectedBrand)assert.ok((identity.server_platform+' '+identity.server_build).toLowerCase().includes(expectedBrand.toLowerCase()),identity.server_build);
 const level=readLevelNbt(path.join(SERVER,identity.world,'level.dat'))?.Data;
 if(Number.isInteger(level?.SpawnX)&&Number.isInteger(level?.SpawnZ)){
  for(const [i,p] of blocks.entries()){
   p[0]=(level.SpawnX>>4)*16+2*i;
   p[2]=(level.SpawnZ>>4)*16;
  }
 }
 child.stdin.write('forceload add '+anchor[0]+' '+anchor[2]+'\n');
 const before=await until(async()=>{
  if(!serverStatus().running)return null;
  const {blocks:states}=await serverRequest('read_blocks',{positions:blocks});
  return Object.keys(states).length===blocks.length?states:null;
 });
 assert.ok(Object.values(before).every(state=>state===air),'QA positions must be empty');
 const withTemplates=identity.template_details===1;
 if(expectedProfile?.endsWith('templates'))assert.equal(withTemplates,true,'Target did not advertise template data support');
 if(expectedProfile==='full-templates'){
  const [x,y,z]=sign;
  stand=details.stand({id:'minecraft:armor_stand',ShowArms:1,NoGravity:1,Pose:{Head:[12,-18,24]},
   HandItems:[fixtureItem('minecraft:diamond_sword',1)]},[x+0.5,y,z+1.5]);
  const source=identifyWorld(path.join(SERVER,identity.world));
  const entityDirectory=path.join(path.dirname(source.region_directory),'entities');
  readStand=()=>savedArmorStands(readAnvilChunk(entityDirectory,x>>4,(z+1)>>4)?.Entities)
   .find(entity=>entity.template_id===standId);
 }
 dirty=true;
 const blueprint={schema:1,minecraft:version,world_uuid:identity.world_uuid,draft_id:randomUUID(),draft_revision:1,
  base:before,changes:table(withTemplates?[target,chestState,signState]:[target,'minecraft:andesite','minecraft:granite']),
  previously_applied:{},...(withTemplates?{block_entities:{[chest.join()]:chestTemplate('minecraft:diamond',5),[sign.join()]:signTemplate('front')}}:{}),
  ...(stand?{armor_stands:{[standId]:stand}}:{})};
 const expect=(result,changed,conflicts=0)=>{
  assert.equal(result.complete,true,result.error);
  assert.deepEqual([result.changed,result.conflict_count],[changed,conflicts],JSON.stringify(result.conflicts));
 };
 const applied=await writer.apply(blueprint);
 expect(applied,3);
 if(stand){
  assert.equal(applied.armor_stands_changed,1);
  assert.equal(readStand()?.equipment.mainhand,'minecraft:diamond_sword');
  assert.deepEqual(readStand()?.pose.Head,stand.pose.Head);
 }
 const first=await read();
 assert.equal(first[anchor.join()].state,target);
 const disk=identifyWorld(path.join(SERVER,identity.world));
 for(const [x,y,z] of blocks){
  const chunk=readAnvilChunk(disk.region_directory,x>>4,z>>4);
  assert.equal(decodeSurfaceChunk(chunk).block(x&15,y,z&15),blueprint.changes[[x,y,z].join()],
   'A successful receipt must reflect the saved chunk');
 }
 if(withTemplates){
  assert.match(first[chest.join()].payload.snbt,/minecraft:diamond/);
  assert.match(first[chest.join()].payload.snbt,/Slot:8b/);
  assert.match(first[chest.join()].payload.snbt,/(?:Count:5b|count:5)/);
  const board=first[sign.join()].payload;
  if(board.FRONT){
   assert.equal(JSON.parse(board.FRONT.lines[0]).text,'front');
   const back=JSON.parse(board.BACK.lines[0]);
   assert.equal(typeof back==='string'?back:back.text,'back');
  }else{
   assert.match(board.snbt,/front/);
   assert.match(board.snbt,/back/);
  }
 }
 const undone=await writer.reverse(applied.operation_id,'undo');
 expect(undone,3);
 if(stand)assert.equal(readStand(),undefined);
 assert.ok(Object.values(await read()).every(e=>e.state===air));
 expect(await writer.reverse(applied.operation_id,'redo'),3);
 if(stand)assert.equal(readStand()?.equipment.mainhand,'minecraft:diamond_sword');
 assert.deepEqual(await read(),first);
 const [x,y,z]=anchor;
 await serverRequest('apply_blocks',{blocks:[{x,y,z,before:target,state:'minecraft:diorite'}]});
 expect(await writer.reverse(applied.operation_id,'undo'),2,1);
 if(stand)assert.equal(readStand(),undefined);
 assert.equal((await read())[anchor.join()].state,'minecraft:diorite');
 console.log(JSON.stringify({passed:true,version,server:identity.server_build,regional:identity.region_threaded,
  verifiedTemplates:withTemplates,verifiedArmorStand:!!stand,conflicts:1,log}));
}finally{
 try{
  if(dirty&&serverStatus().identity?.pid===child.pid){
   const current=await read();
   const edits=blocks.filter(p=>current[p.join()]?.state!==air).map(p=>{
    const [x,y,z]=p,entry=current[p.join()];
    return {x,y,z,before:entry.state,state:air,before_entity:entry.payload,after_entity:null};
   });
   if(edits.length)assert.equal((await serverRequest('apply_blocks',{blocks:edits})).conflicts.length,0);
   if(readStand?.()){
    const cleanup=await transport(randomUUID(),{action:'apply_blocks',minecraft:version,world_uuid:identity.world_uuid,
     durable:true,physics:false,blocks:[],armor_stands:[{stand_id:standId,before_stand:stand,after_stand:null}]});
    assert.equal(cleanup.conflicts.length,0);
   }
   assert.ok(Object.values(await read()).every(e=>e.state===air));
  }
 }finally{
  if(child.exitCode===null&&!child.signalCode)child.stdin.end('stop\n');
  const timeout=setTimeout(()=>{if(child.exitCode===null&&!child.signalCode)child.kill();},30000);
  try{await exited;}finally{
   clearTimeout(timeout);
   for(const [file,bytes] of savedSettings)fs.writeFileSync(file,bytes);
  }
 }
}
