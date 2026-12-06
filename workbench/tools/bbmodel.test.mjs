import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import * as THREE from 'three';
import {parseBBModel} from './bbmodel.mjs';
import {sampleAnimation} from './bbmodel-animation.mjs';
import {projectModels} from './project-models.mjs';
import {createBBModel,disposeBBModel,modelInstance,poseModel,visibleModels} from '../bbmodel-view.js';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR6kAAAAASUVORK5CYII=','base64');
const source='data:image/png;base64,'+png.toString('base64');
const point=(time,x,interpolation='linear')=>({channel:'position',time,interpolation,data_points:[{x,y:'0',z:0}]});
const fixture=()=>({
 meta:{format_version:'5.0',model_format:'free'},resolution:{width:16,height:16},
 textures:[{id:'0',uv_width:32,uv_height:32,source}],
 outliner:[{uuid:'h',children:['cube','mesh']}],
 groups:[{uuid:'h',origin:[16,0,0],rotation:[0,0,0]}],
 elements:[
  {uuid:'cube',type:'cube',from:[16,0,0],to:[32,16,16],origin:[16,0,0],
   faces:{north:{texture:0,uv:[0,0,16,16]},south:{texture:null,uv:[0,0,16,16]}}},
  {uuid:'mesh',type:'mesh',origin:[16,0,0],vertices:{a:[0,0,0],b:[1,0,0],c:[0,1,0]},
   faces:{tri:{vertices:['a','b','c'],uv:{a:[0,0],b:[16,0],c:[0,16]},texture:0}}},
 ],
 animations:[{name:'平移',length:1,loop:'loop',animators:{h:{keyframes:[point(0,0),point(1,'16')]}}}]
});

test('a Blockbench 5 scene preserves group pivots, texture UV size, mesh and looping animation',async()=>{
 const model=parseBBModel(fixture(),t=>({source:t.source}));
 const built=await createBBModel(model,async()=>new THREE.Texture());
 try{
  const placements={position:[20,64,30],yaw:90,scale:2,clip_id:'0'};
  const placed=modelInstance(built,placements,[16,63,16],1000);
  const node=placed.targets.get('h'),cube=placed.targets.get('cube'),mesh=placed.targets.get('mesh');
  assert.deepEqual(placed.group.position.toArray(),[4,1,14]);
  assert.equal(placed.group.rotation.y,-Math.PI/2);
  assert.deepEqual(cube.position.toArray(),[0,0,0]);
  assert.equal(mesh.children[0].geometry.getAttribute('position').count,3);
  assert.equal(cube.children[0].geometry.getAttribute('uv').getX(1),.5);
  assert.equal(cube.children[0].geometry.getAttribute('position').count,6);
  poseModel(placed,1500);
  assert.equal(node.position.x,1.5);
  poseModel(placed,2100);
  assert.ok(Math.abs(node.position.x-1.1)<1e-8);
 }finally{disposeBBModel(built);}
});

test('legacy animation signs, stepped frames and unsupported expressions are handled explicitly',()=>{
 const raw=fixture();
 raw.meta.format_version='4.10';
 raw.outliner=[{...raw.outliner[0],origin:[16,0,0],rotation:[0,0,0]}];
 delete raw.groups;
 raw.animations[0].animators.h.keyframes=[point(0,8,'step'),point(.5,'query.day'),point(1,16)];
 const model=parseBBModel(raw,t=>({source:t.source}));
 const keys=model.animations[0].tracks[0].keys;
 assert.equal(sampleAnimation(keys,.9)[0],-8);
 assert.equal(sampleAnimation(keys,1)[0],-16);
 assert.ok(model.warnings.some(w=>w.includes('MoLang')));
});

test('Blockbench expressions animate a pose using degree math, time and temporary variables',async()=>{
 const raw=fixture();
 const expr='temp.wave = math.sin(query.anim_time * 360); return temp.wave * 16;';
 raw.animations[0].animators.h.keyframes=[point(0,expr),point(1,expr)];
 const model=parseBBModel(raw,t=>({source:t.source}));
 assert.deepEqual(model.warnings,[]);
 const built=await createBBModel(model,async()=>new THREE.Texture());
 try{
  const instance=modelInstance(built,{position:[0,0,0],yaw:0,scale:1,clip_id:'0'},[0,0,0],1000);
  const group=instance.targets.get('h');
  poseModel(instance,1250);
  assert.equal(group.position.x,2);
  poseModel(instance,1750);
  assert.equal(group.position.x,0);
 }finally{disposeBBModel(built);}
});

test('project model import preserves the source and reloads placements with planning visibility',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'terraweave-bbmodel-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const raw=fixture();
 raw.animations[0].animators.h.keyframes=[point(0,'q.anim_time * 16'),point(1,'q.anim_time * 16')];
 delete raw.textures[0].source;
 raw.textures[0].relative_path='pixels.png';
 const file=path.join(root,'亭子.bbmodel'),bytes=Buffer.from(JSON.stringify(raw));
 fs.writeFileSync(file,bytes);fs.writeFileSync(path.join(root,'pixels.png'),png);
 const plan={id:'plan',visible:true,layer_id:'l'},layer={id:'l',visible:true};
 const planning={read:()=>({objects:[plan],layers:[layer]})};
 let uuid='world-a';
 const store=()=>projectModels(path.join(root,'project'),planning,()=>uuid);
 const call=(name,args={})=>store().execute(name,args);
 const model=call('import_bbmodel',{path:file});
 const models=path.join(root,'project','models');
 assert.equal(call('import_bbmodel',{path:file}).id,model.id);
 assert.deepEqual(fs.readFileSync(path.join(models,model.id+'.bbmodel')),bytes);
 const legacy='工坊播放数值关键帧，已跳过包含 MoLang 表达式的关键帧';
 const old={...call('read_bbmodel',{model_id:model.id}),animations:[],warnings:[legacy]};
 fs.writeFileSync(path.join(models,model.id+'.json'),JSON.stringify(old));
 const index=path.join(models,'library.json'),saved=JSON.parse(fs.readFileSync(index,'utf8'));
 saved.assets[0]={...saved.assets[0],clips:[],warnings:[legacy]};
 fs.writeFileSync(index,JSON.stringify(saved));
 fs.rmSync(path.join(root,'pixels.png'));
 assert.equal(call('read_bbmodel',{model_id:model.id}).textures[0].source,source);
 assert.equal(call('model_library').assets[0].clips[0].id,'0');
 const placement=call('save_model_placement',{model_id:model.id,position:[-1,64,20],plan_id:'plan',clip_id:'0'});
 const recovered=call('read_bbmodel',{model_id:model.id}).animations[0].tracks[0].keys;
 assert.equal(sampleAnimation(recovered,.25)[0],4);
 assert.equal(call('model_library').assets[0].clips[0].id,'0');
 assert.equal(visibleModels(call('model_library'),planning.read(),uuid).length,1);
 layer.visible=false;
 assert.equal(visibleModels(call('model_library'),planning.read(),uuid).length,0);
 layer.visible=true;
 assert.equal(visibleModels(call('model_library'),planning.read(),'world-b').length,0);
 assert.throws(()=>call('delete_bbmodel',{model_id:model.id}),/先移除/);
 assert.throws(()=>call('save_model_placement',{model_id:model.id,position:[0,1,2],clip_id:'12'}),/没有这个动画/);
 uuid='world-b';
 assert.throws(()=>call('delete_model_placement',{placement_id:placement.id}),/没有这个模型摆件/);
 uuid='world-a';
 call('delete_model_placement',{placement_id:placement.id});call('delete_bbmodel',{model_id:model.id});
 assert.equal(call('model_library').assets.length,0);
});
