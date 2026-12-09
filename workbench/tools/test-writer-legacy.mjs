import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {bridgeTransport,worldWriter} from './world-writer.mjs';

const root=fs.mkdtempSync(path.join(os.tmpdir(),'tw-legacy-bridge-'));
const api=path.resolve(process.argv[2]??fileURLToPath(new URL('../native-build/server-plugin-legacy/spigot-api-1.12.2-shaded.jar',import.meta.url)));
const plugin=fileURLToPath(new URL('../packages/TerraWeave-1.12.2.jar',import.meta.url));
const fixture=fileURLToPath(new URL('../server-plugin-legacy/test/LegacyBridgeFixture.java',import.meta.url));
const bridge=path.join(root,'bridge');
let java,exited;
try{
 const compile=spawnSync('javac',['--release','8','-cp',[api,plugin].join(path.delimiter),'-d',root,fixture],{encoding:'utf8'});
 assert.equal(compile.status,0,compile.stderr);
 java=spawn('java',['-cp',[api,plugin,root].join(path.delimiter),'terraweave.legacy.LegacyBridgeFixture',bridge],{stdio:['ignore','inherit','inherit']});
 exited=once(java,'exit');
 const heartbeat=path.join(bridge,'heartbeat.json');
 for(let i=0;i<80&&!fs.existsSync(heartbeat)&&java.exitCode===null;i++)await delay(50);
 const {world_uuid,minecraft,state_profile}=JSON.parse(fs.readFileSync(heartbeat));
 assert.equal(minecraft,'1.12.2');assert.equal(state_profile,'1.20.1');
 const send=bridgeTransport(bridge,{timeout:5000}),writer=worldWriter({directory:path.join(root,'writer'),send});
 const design={schema:1,world_uuid,minecraft:'1.20.1',draft_id:'400bdbc7-66fb-4b13-83fb-77a03127e43a',draft_revision:1,
  base:{'1,64,0':'minecraft:water[level=0]','2,64,0':'minecraft:air','3,64,0':'minecraft:air','16,64,0':'minecraft:air'},
  changes:{'1,64,0':'minecraft:granite','2,64,0':'minecraft:stone','3,64,0':'minecraft:stone','16,64,0':'minecraft:stone'},previously_applied:{}};
 const cells=()=>JSON.parse(fs.readFileSync(path.join(bridge,'current.json')));
 const applied=await writer.apply(design);
 assert.equal(applied.complete,true,applied.error);assert.equal(applied.changed,1);assert.equal(applied.conflict_count,3);
 assert.equal(applied.undoable,true);assert.ok(fs.existsSync(path.join(bridge,'save-failed')));
 assert.deepEqual(cells(),{1:17,2:866,3:80});
 assert.deepEqual(await writer.apply(design),applied);
 const undone=await writer.reverse(applied.operation_id,'undo');
 assert.equal(undone.complete,true,undone.error);assert.equal(undone.changed,1);
 assert.deepEqual(cells(),{1:144,2:866,3:80});
 const redone=await writer.reverse(applied.operation_id,'redo');
 assert.equal(redone.complete,true,redone.error);assert.equal(redone.changed,1);
 assert.deepEqual(cells(),{1:17,2:866,3:80});
 await assert.rejects(send('21f4f3d9-ae3c-4c69-b348-0ef063efdb51',{action:'apply_blocks',minecraft:'1.21.1',world_uuid,durable:true,blocks:[]}),/不一致/);
 await assert.rejects(send('31f4f3d9-ae3c-4c69-b348-0ef063efdb51',{action:'apply_blocks',minecraft:'1.20.1',world_uuid,durable:true,
  blocks:[{x:1,y:64,z:0,before:'minecraft:granite',state:'minecraft:cherry_planks'}]}),/cannot be written/);
 assert.deepEqual(cells(),{1:17,2:866,3:80});
 console.log('1.12.2 bridge verified: apply, undo, redo, numeric metadata, save retry, conflicts and version checks.');
}finally{
 if(java&&java.exitCode===null){fs.mkdirSync(bridge,{recursive:true});fs.writeFileSync(path.join(bridge,'stop'),'');await exited;}
 fs.rmSync(root,{recursive:true});
}
