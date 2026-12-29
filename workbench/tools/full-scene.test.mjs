import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import {useWholeScene,WholePanorama} from '../whole-panorama.js';
import {backMask,frontFaces,templates,WholeGPU} from '../whole-gpu.js';
import {volumeModels} from '../whole-volume.js';
import {compileMaterials} from './full-scene.mjs';
import {PROJECT} from './workspace-paths.mjs';

const source={source:'saved_anvil_volume',revision:'example',world_uuid:'world',chunk_count:262144,bounds:[-4096,-64,-4096,4095,319,4095]};
const info={revision:source.revision,world_uuid:source.world_uuid,origin:[-4096,-64,-4096],chunks:262144,tiles:65536,palette:['minecraft:air','minecraft:stone']};
const settings={display_mode:'scene'};
const wait=()=>new Promise(resolve=>setImmediate(resolve));

test('large panoramas keep the existing path for unsupported sources and overlays',()=>{
 assert.equal(useWholeScene(source,settings),true);
 for(const changed of [{chunk_count:25},{terrain:{}},{visibility_revision:'hidden'},{source:'design_draft'}])
  assert.equal(useWholeScene({...source,...changed},settings),false);
 assert.equal(useWholeScene(source,{...settings,show_invisible:true}),false);
 assert.equal(useWholeScene(source,{...settings,show_plans:true}),false);
 assert.equal(useWholeScene(source,settings,{shaded:true}),false);
 assert.equal(useWholeScene(source,settings,{models:true}),false);
});

test('block models preserve stair orientation, slab height, layers and water',t=>{
 const assets=path.join(PROJECT,'assets');
 if(!fs.existsSync(path.join(assets,'minecraft','blockstates','stone.json')))return t.skip('vanilla assets not installed');
 const result=compileMaterials(['minecraft:air','minecraft:stone','minecraft:grass_block[snowy=false]','minecraft:oak_slab[type=top,waterlogged=false]','minecraft:oak_stairs[facing=north,half=bottom,shape=straight,waterlogged=false]','minecraft:water[level=0]'],'1.20.1',[assets]);
 const q=i=>result.blocks[i].variants[0].q;
 assert.equal(q(1).length,6);
 assert.ok(q(2).length>=10);
 assert.ok(q(3).every(a=>a[1]>=0.5));
 assert.ok(q(4).length>6);
 assert.equal(result.materials[result.water].file,'minecraft/textures/block/water_still.png');
 // Far rays share the GPU model and UV tables. Only true six-sided cubes
 // may use the closed-form intersection. Empty halves stay empty.
 const info={geometry:result,rgba16:btoa('\xff'.repeat(result.materials.length*1024))};
 const {records,coords,quads}=volumeModels(info);
 const firstEntry=k=>records[4*k]*4;
 const cube=k=>(records[firstEntry(k)+3]>>>31)===1;
 assert.equal(cube(1),true);
 assert.equal(cube(2),true);
 assert.equal(cube(3),false);
 assert.equal(cube(4),false);
 assert.equal(records[firstEntry(4)+1],q(4).length);
 assert.equal(records[4*5+3],4);
 assert.ok(quads>=q(3).length+q(4).length);
 for(let i of [3,4]){
  const start=records[firstEntry(i)]*16;
  assert.deepEqual([...coords.slice(start,start+16)],q(i)[0].map(Math.fround));
 }
 assert.throws(()=>compileMaterials(['minecraft:../invalid'],'1.20.1',[assets]));
});

test('real viewport coordinates drive rendered pixels and picks, with no reloading on camera motion',async()=>{
 let prepared=0,frames=0,pose;
 const invoke=async(name,params)=>{
  if(name==='whole_prepare'){prepared++;return info;}
  if(name==='whole_frame'){
   pose=params.camera;frames++;
   const n=params.width*params.height;
   const data=new ArrayBuffer(n*12);
   const pixels=new Uint16Array(data,n*4);
   for(let k=0;k<n;k++)pixels.set([4816,134|3<<10,3584,1],k*4);
   return data;
  }
 };
 const p=new WholePanorama({draw(){},progress(){},fail:assert.fail,invoke});
 const c=new THREE.PerspectiveCamera(50,2,0.1,20000),r={domElement:{width:40,height:20}};
 await p.open(source);c.position.set(4096,130,4096);
 p.update(c,new THREE.Vector3(),r,{},true);await wait();
 assert.deepEqual(pose.position,[0,66,0]);
 assert.deepEqual(p.hit([7,3,40,20]).coordinate,[720,70,-512]);
 assert.equal(p.hit([7,3,40,20]).state,'minecraft:stone');
 assert.deepEqual(p.hit([7,3,40,20]).normal,[0,1,0]);
 p.update(c,new THREE.Vector3(),r,{},true);await wait();
 c.position.x++;
 p.update(c,new THREE.Vector3(),r,{},true);await wait();
 assert.equal(prepared,1);assert.equal(frames,2);assert.equal(p.stats.tiles,65536);
 p.close();assert.equal(p.stats,null);
});

test('a switched document drops its pending frame and native resources',async()=>{
 let finish,closed=false,drawn=0;
 const invoke=async (cmd,q)=>{
  if(cmd==='whole_prepare')return info;
  if(cmd==='whole_cancel'){closed=q.release;return;}
  return new Promise(r=>{finish=r;});
 };
 const p=new WholePanorama({invoke,draw(){drawn++},progress(){},fail:assert.fail});
 await p.open(source);
 p.update(new THREE.PerspectiveCamera(),new THREE.Vector3(),{domElement:{width:80,height:50}},{},false);
 p.close();finish(new ArrayBuffer(0));await wait();
 assert.equal(closed,true);assert.equal(drawn,1);
});

test('motion always keeps full canvas pixels and a 2 by 2 sample grid on the native path',async()=>{
 const requests=[];let finish;
 const invoke=async(cmd,params)=>{
  if(cmd==='whole_prepare')return info;
  if(cmd==='whole_frame'){
   requests.push(params);
   return new Promise(r=>{finish=()=>r(new ArrayBuffer(params.width*params.height*12));});
  }
 };
 const p=new WholePanorama({invoke,draw(){},progress(){},fail:assert.fail});
 const c=new THREE.PerspectiveCamera(50,2,0.1,20000),r={domElement:{width:1350,height:1056}};
 await p.open(source);
 const tick=moving=>p.update(c,new THREE.Vector3(),r,{},!moving);
 tick(false);
 for(let x=1;x<=70;x++){c.position.x=x;tick(true);}
 assert.equal(requests.length,1);
 finish();await wait();tick(true);
 assert.equal(requests[1].camera.position[0],-4096+70);
 finish();await wait();tick(false);
 assert.equal(requests.length,2,'stopping never schedules a different quality');
 assert.deepEqual(requests.map(v=>[v.width,v.height,v.samples]),[[1350,1056,2],[1350,1056,2]]);
 r.domElement.width=2160;r.domElement.height=1200;tick(true);
 assert.equal(requests.at(-1).width,2160);
 p.close();finish();await wait();
});

test('GPU face culling keeps the camera side and retains oblique faces',()=>{
 const q=templates({face_count:6,palette:['minecraft:water[level=0]'],geometry:{water:0,blocks:[]}});
 assert.deepEqual([...q.sides],[1,2,4,8,16,32]);
 const raw=new Uint32Array(Array.from({length:7},(_,i)=>[i,i<<16,0xffffffff]).flat());
 const v=new THREE.Vector3(78,25,54);
 const faces=frontFaces(raw,backMask(v,32,64,19),q.sides);
 assert.deepEqual([...faces].filter((_,i)=>i%3===0),[1,3,4,6]);
 assert.equal(backMask(new THREE.Vector3(34,19,65),32,64,19),0);
 assert.equal(raw[0],0);assert.equal(raw.length,21);
});

test('a saturated GPU defers redundant views and still requests the final pose',()=>{
 let busy=true,freed=0,requests=0;
 const gl={TIMEOUT_EXPIRED:1,clientWaitSync(){return busy?1:2;},deleteSync(){freed++;}};
 const g=Object.assign(Object.create(WholeGPU.prototype),{
  renderer:{getContext:()=>gl},samples:4,changed(){requests++;},
  fences:[1,2].map(sync=>({sync,submitted:performance.now()-110})),key:'latest'
 });
 assert.equal(g.present(),4);
 assert.equal(g.deferred,true);
 g.update(null,null,'latest');
 assert.equal(requests,0);
 busy=false;g.update(null,null,'latest');
 assert.equal(freed,2);assert.equal(g.deferred,false);assert.equal(requests,1);
});

test('incomplete cubes cannot use the six-plane optimization',()=>{
 const roof=[0,0.5,0,1,0,0,0,0,1,0,0,16,0,0,16,0];
 const info={rgba16:btoa('\xff'.repeat(1024)),geometry:{blocks:[
  {name:'air',variants:[]},{name:'slab',variants:[{weight:1,q:[roof]}]}]}};
 const v=volumeModels(info);
 assert.equal(v.cubes,0);assert.equal(v.quads,1);assert.equal(v.coords[1],.5);
});
