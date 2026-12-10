import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {SERVER,serverRequest,serverStatus,startServer,stopServer} from './test-server.mjs';
import {templateDetails} from './template-details.mjs';
import {readAnvilChunk} from './world-surface.mjs';
import {bridgeTransport,worldWriter} from './world-writer.mjs';

const folia=!process.argv.includes('--paper');
assert.ok(process.env.TERRAWEAVE_TEST_SERVER_JAR,'Set TERRAWEAVE_TEST_SERVER_JAR to the server JAR under test');
assert.equal(serverStatus().running,false,'Stop the dedicated test server before running acceptance');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'tw-folia-template-'));
const bridge=path.join(SERVER,'plugins','TerraWeave');
const send=bridgeTransport(bridge);
const writer=worldWriter({directory,send});
const chest=[-240,316,10],sign=[40,316,10],anchor=[240,316,10];
const positions=[chest,sign];
const air='minecraft:air',chestState='minecraft:chest[facing=north,type=single,waterlogged=false]';
const signState='minecraft:oak_sign[rotation=3,waterlogged=false]';
const id=randomUUID().replaceAll('-','');
const number=(n,bytes)=>{const b=Buffer.alloc(bytes);b.writeIntBE(n,0,bytes);return b;};
const string=value=>{const b=Buffer.from(value);return Buffer.concat([number(b.length,2),b]);};
const tag=(type,name,value)=>Buffer.concat([Buffer.from([type]),string(name),value]);
const compounds=new Map();
function fixtureItem(id,count,damage=0){
 const item={id,Count:count};
 compounds.set(item,Buffer.concat([tag(8,'id',string(id)),tag(1,'Count',number(count,1)),
  ...(damage?[tag(10,'tag',Buffer.concat([tag(3,'Damage',number(damage,4)),Buffer.from([0])]))]:[]),
  Buffer.from([0])]));
 return item;
}
const diamonds=fixtureItem('minecraft:diamond',5),sword=fixtureItem('minecraft:diamond_sword',1,21);
const helmet=fixtureItem('minecraft:iron_helmet',1),gold=fixtureItem('minecraft:gold_ingot',2);
const details=templateDetails(compounds,3465);
// The template reader associates its raw item compound with the decoded item object.
function chestTemplate(item){
 item.Slot=8;
 return details.block({id:'minecraft:chest',Items:[item]},chestState).payload;
}
function signTemplate(front){
 return details.block({id:'minecraft:sign',is_waxed:1,
  front_text:{color:'red',has_glowing_text:1,messages:[{text:front,bold:1,color:'gold'}]},
  back_text:{color:'blue',messages:['back text']}},signState).payload;
}
const stand=details.stand({id:'minecraft:armor_stand',Rotation:[90,0],NoGravity:1,ShowArms:1,Small:1,
 Pose:{Head:[20,-15,5],RightArm:[-40,25,11]},HandItems:[sword],ArmorItems:[null,null,null,helmet]},[240.5,316,10.5]);
const edited={...stand,pose:{...stand.pose,Head:[5,9,13]},equipment:{...stand.equipment,mainhand:details.stand(
 {id:'minecraft:armor_stand',HandItems:[gold]},stand.position).equipment.mainhand}};
const entries=values=>Object.fromEntries(positions.map((p,i)=>[p.join(),values[i]]));
function editBlock(p,before,state,before_entity,after_entity){const [x,y,z]=p;return {x,y,z,before,state,before_entity,after_entity};}
const editStand=(before_stand,after_stand)=>({stand_id:id,before_stand,after_stand});
const readBlocks=async()=>(await serverRequest('read_block_entities',{positions})).entities;
let world,prepared=false;
function persistedStand(){
 const chunk=readAnvilChunk(path.join(SERVER,world.world,'entities'),anchor[0]>>4,anchor[2]>>4);
 return chunk?.Entities?.find(e=>e.BukkitValues?.['terraweave:template_stand']===id);
}
function checkStand(expected){
 const stored=persistedStand();
 assert.ok(stored,'Armor stand must be persisted when the receipt is returned');
 assert.deepEqual(stored.Pose.Head,expected.pose.Head);
 assert.deepEqual(stored.Pose.RightArm,expected.pose.RightArm);
 assert.equal(stored.HandItems[0].id,expected.equipment.mainhand.item);
 if(expected===stand)assert.equal(stored.HandItems[0].tag.Damage,21);
 assert.equal(stored.ArmorItems[3].id,'minecraft:iron_helmet');
 assert.equal(stored.NoGravity,1);
}
const batch=(blocks,armor_stands)=>send(randomUUID(),{action:'apply_blocks',durable:true,physics:false,
 world_uuid:world.world_uuid,minecraft:world.minecraft,template_details:true,blocks,armor_stands});
try{
 ({identity:world}=await startServer());
 assert.equal(world.region_threaded,folia);
 assert.equal(world.template_details,1);
 const {blocks}=await serverRequest('read_blocks',{positions:[...positions,anchor]});
 for(const p of [...positions,anchor])assert.equal(blocks[p.join()],air,'Fixture coordinates must be empty');
 assert.equal(persistedStand(),undefined);
 prepared=true;
 const design={schema:1,world_uuid:world.world_uuid,minecraft:world.minecraft,draft_id:randomUUID(),draft_revision:1,
  base:entries([air,air]),changes:entries([chestState,signState]),previously_applied:{},
  block_entities:entries([chestTemplate(diamonds),signTemplate('front text')]),armor_stands:{[id]:stand}};
 const applied=await writer.apply(design);
 assert.equal(applied.complete,true,applied.error);
 assert.deepEqual([applied.changed,applied.armor_stands_changed,applied.conflict_count],[2,1,0]);
 const baseline=await readBlocks();
 assert.match(baseline[chest.join()].payload.snbt,/minecraft:diamond/);
 assert.match(baseline[chest.join()].payload.snbt,/Slot:8b/);
 assert.match(baseline[chest.join()].payload.snbt,/Count:5b/);
 const board=baseline[sign.join()].payload;
 assert.equal(JSON.parse(board.FRONT.lines[0]).text,'front text');
 assert.equal(JSON.parse(board.FRONT.lines[0]).bold,true);
 assert.equal(JSON.parse(board.BACK.lines[0]).text,'back text');
 assert.deepEqual([board.FRONT.color,board.FRONT.glowing,board.BACK.color,board.waxed],['RED',true,'BLUE',true]);
 checkStand(stand);
 await stopServer();
 await startServer();
 const undo=await writer.reverse(applied.operation_id,'undo');
 assert.equal(undo.complete,true,undo.error);
 assert.deepEqual([undo.changed,undo.armor_stands_changed,undo.conflict_count],[2,1,0]);
 assert.ok(Object.values(await readBlocks()).every(entry=>entry.state===air));
 assert.equal(persistedStand(),undefined);
 const redo=await writer.reverse(applied.operation_id,'redo');
 assert.equal(redo.complete,true,redo.error);
 assert.deepEqual([redo.changed,redo.armor_stands_changed,redo.conflict_count],[2,1,0]);
 assert.deepEqual(await readBlocks(),baseline);
 checkStand(stand);

 const external=await batch([
  editBlock(chest,chestState,chestState,baseline[chest.join()].payload,chestTemplate(gold)),
  editBlock(sign,signState,signState,baseline[sign.join()].payload,signTemplate('changed text')),
 ],[editStand(stand,edited)]);
 assert.equal(external.conflicts.length,0);
 const editedBlocks=await readBlocks();
 checkStand(edited);
 const conflict=await writer.reverse(applied.operation_id,'undo');
 assert.equal(conflict.complete,true,conflict.error);
 assert.deepEqual([conflict.changed,conflict.armor_stands_changed,conflict.conflict_count],[0,0,3]);
 assert.deepEqual(await readBlocks(),editedBlocks);
 checkStand(edited);
 const cleanup=await batch(positions.map(p=>editBlock(p,editedBlocks[p.join()].state,air,editedBlocks[p.join()].payload,null)),
  [editStand(edited,null)]);
 assert.equal(cleanup.conflicts.length,0);
 assert.ok(Object.values(await readBlocks()).every(entry=>entry.state===air));
 assert.equal(persistedStand(),undefined);
 prepared=false;
 console.log(JSON.stringify({passed:true,platform:world.server_build,positions:[...positions,anchor],conflicts:3,fixture_restored:true}));
}finally{
 if(serverStatus().running){
  try{
   if(prepared){
    const current=await readBlocks();
    const stored=persistedStand();
    const removal=stored?[editStand(stored.HandItems[0]?.id===gold.id?edited:stand,null)]:[];
    const blocks=positions.filter(p=>current[p.join()]?.state!==air).map(p=>{
     const entry=current[p.join()];
     return editBlock(p,entry.state,air,entry.payload,null);
    });
    const result=await batch(blocks,removal);
    assert.equal(result.conflicts.length,0,'Fixture cleanup conflict');
   }
  }finally{await stopServer();}
 }
}
