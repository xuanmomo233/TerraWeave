import * as THREE from 'three';
import {resourceLocation,resourcePath} from '../../tools/resource-location.mjs';
import {decorationDetails,decorationFacing} from './supplementaries-decoration.js';

const turn=Math.PI/180;
const move=(x,y,z)=>new THREE.Matrix4().makeTranslation(x,y,z);
const rotate=(axis,angle)=>new THREE.Matrix4().makeRotationAxis(axis,angle*turn);
const xAxis=new THREE.Vector3(1,0,0),yAxis=new THREE.Vector3(0,1,0),zAxis=new THREE.Vector3(0,0,1);
const facing={south:0,west:90,north:180,east:270};
const bookColors=['brown','green','red','blue'];
const bookTypes={
 'minecraft:enchanted_book':'enchanted','minecraft:writable_book':'and_quill','minecraft:written_book':'written',
 'supplementaries:tattered_book':'tattered','quark:ancient_tome':'tome','geneticsresequenced:gene_book':'gene'
};
const faces=['north','east','south','west','up','down'];
const box=(from,to,texture)=>({from,to,faces:Object.fromEntries(faces.map(face=>[face,{texture,uv:[0,0,16,16]}]))});
const source=(model,transform)=>({model,transform});
const chalkColors=[
 0,0xffffff,0xb24cd8,0x6699d8,0xe5e533,0x7fcc19,0xf27fa5,0x4c4c4c,
 0x999999,0x4c7f99,0x7f3fb2,0x334cb2,0x664c33,0x667f33,0x993333,0xd87f33
];
const flowerScale=.625;
const simpleFlowers=new Set(['rose_bush','sunflower','lilac','weeping_vines','vine','glow_berries','sweet_berries',
 'sugar_cane','twisting_vines','peony','large_fern','pitcher_plant','tall_grass']);
const specialFlowers=new Set(['cactus','flowering_azalea','azalea','sugar_cane','beetroot_seeds','carrot','chorus_flower',
 'potato','grass','cocoa_beans','wheat_seeds','vine','large_fern','sweet_berries','weeping_vines','nether_sprouts',
 'melon_seeds','pumpkin_seeds','tall_grass','sea_pickle','nether_wart']);
const compatibilityFlowers=new Set(['supplementaries:flax_seeds','snowyspirit:ginger_flower','hauntedharvest:kernels',
 'quark:chorus_weeds','quark:chorus_twist','quark:root']);
const cropBlocks={
 'minecraft:wheat_seeds':'minecraft:wheat','minecraft:beetroot_seeds':'minecraft:beetroots',
 'minecraft:carrot':'minecraft:carrots','minecraft:potato':'minecraft:potatoes',
 'minecraft:melon_seeds':'minecraft:melon_stem','minecraft:pumpkin_seeds':'minecraft:pumpkin_stem',
 'minecraft:sweet_berries':'minecraft:sweet_berry_bush','farmersdelight:tomato_seeds':'farmersdelight:tomatoes',
 'farmersdelight:cabbage_seeds':'farmersdelight:cabbages'
};

async function roadSignModels(id,props,appearance,readModel){
 const models=[],signText=[];
 const wall=id.endsWith('_wall'),held=wall?undefined:appearance?.state;
 const pole=held&&!/^minecraft:(?:air|cave_air|void_air)(\[|$)/.test(held);
 const offset=pole?(/(?:^|[:/])[a-z0-9_]*stick(?:\[|$)/.test(held)?9:10)/16:0;
 for(const [height,board] of (appearance?.boards??[]).entries()){
  if(!board)continue;
  const {namespace,name}=resourceLocation(board.wood);
  const target=(namespace==='minecraft'?'':namespace+'/')+'sign_post_'+name;
  let mesh=await readModel('supplementaries:block/sign_posts/'+target).catch(()=>null);
  if(!mesh?.elements?.length){
   const template=await readModel('supplementaries:block/sign_posts/template');
   mesh={...template,textures:{...template.textures,sign:{sprite:'supplementaries:block/sign_posts/'+target,
    fallback:namespace+':block/'+name+'_planks'}}};
  }
  const yaw=board.yaw??(wall?90-(facing[props.facing]??180):90);
  const anchor=move(.5,height/2,.5).multiply(rotate(yAxis,yaw-90));
  const placement=anchor.clone().multiply(move(0,0,offset-10/16));
  if(!board.left)placement.multiply(rotate(yAxis,180)).multiply(move(0,0,-5/16));
  placement.multiply(move(-.5,0,-.25));
  models.push({...source(mesh,placement),unculled:true});
  if(board.ink?.lines?.[0])signText.push({ink:board.ink,transform:anchor.multiply(
   move(board.left?-1/32:1/32,4.5/16,offset+1/16+.001))});
 }
 return {models,signText,held:pole?held:undefined};
}

function buntingModels(slots,flipped){
 const angles=[180,90,0,-90]; // Inventory slots follow the Java horizontal order S, W, N, E.
 const models=[];
 for(const [slot,color] of slots.entries()){
  if(!color)continue;
  const texture='supplementaries:block/buntings/bunting_'+color;
  // The sprite is 32 by 16. Model UV coordinates are normalized against 16 by 16.
  const uv=(u0,v0,u1,v1)=>({texture,uv:[u0/2,v0,u1/2,v1]});
  const flag={from:[8,-1,.5],to:[8,10,7.5],faces:{east:uv(0,0,7,11),west:uv(0,0,7,11)}};
  const sleeve={from:[6.9,9.9,0],to:[9.1,12.1,8],faces:{
   north:uv(0,14,2,16),south:uv(10,14,12,16),east:uv(2,14,10,16),west:uv(12,14,20,16),
   up:uv(2,12,10,14),down:uv(10,12,18,14)
  }};
  const angle=angles[(slot+(flipped?2:0))%4];
  const placement=move(.5,0,.5).multiply(rotate(yAxis,angle)).multiply(move(-.5,0,-.5));
  models.push(source({elements:[sleeve]},placement),{...source({elements:[flag]},placement),motion:{
   pivot:new THREE.Vector3(.5,10/16,.25).applyMatrix4(placement).toArray(),
   axis:new THREE.Vector3(0,0,1).transformDirection(placement).toArray(),amplitude:.11,frequency:4.1
  }});
 }
 return models;
}

function chalkModels(columns,glowing){
 const layers=new Map();
 for(const [column,pixels] of columns.entries()){
  for(let row=0;row<16;){
   const color=Number.parseInt(pixels[row],16);
   let end=row+1;
   while(end<16&&pixels[end]===pixels[row])end++;
   if(color){
    if(!layers.has(color))layers.set(color,[]);
    // The board's north face sees larger model X on the left.
    layers.get(color).push({from:[15-column,16-end,11],to:[16-column,16-row,11],
     faces:{north:{texture:'supplementaries:block/blackboard_white',uv:[column,row,column+1,end]}},
     light_emission:glowing?15:0});
   }
   row=end;
  }
 }
 return [...layers].map(([color,elements])=>source({elements,workbench_tint:chalkColors[color]}));
}

function plantTransform(slot,wall,scale,special,height=0){
 const x=(3+5*slot)/16,z=wall?13/16:.5;
 const soil=.5+height+(special?flowerScale*3/16:0)-scale/2;
 return move(x,soil,z).multiply(new THREE.Matrix4().makeScale(scale,scale,scale)).multiply(move(-.5,0,-.5));
}

async function flowerBoxContents(slots,props,readModel,readJson){
 const models=[],mounted=[],wall=props.face==='wall'||props.face===undefined;
 const centerOnly=slots[1]&&!slots[0]&&!slots[2];
 for(const [slot,item] of slots.entries()){
  if(!item)continue;
  const {namespace,name}=resourceLocation(item);
  const useSimple=centerOnly&&namespace==='minecraft'&&simpleFlowers.has(name);
  const registered=namespace==='minecraft'&&specialFlowers.has(name)||compatibilityFlowers.has(item);
  let custom;
  if(useSimple)custom=await readModel('supplementaries:block/plants/simple/'+name).catch(()=>null);
  const simple=!!custom;
  if(!custom&&registered)custom=await readModel('supplementaries:block/plants/'+name).catch(()=>null);
  if(custom?.elements?.length){
   models.push({...source(custom,plantTransform(slot,wall,simple?1:flowerScale,true)),tintId:name});
   continue;
  }
  const block=Object.hasOwn(cropBlocks,item)?cropBlocks[item]:item;
  const states=await readJson('/assets/'+resourcePath('blockstates',block,'.json')).catch(()=>null);
  if(!states)continue;
  const selectors=Object.keys(states.variants??{});
  const first=selectors.find(s=>/(^|,)half=lower(,|$)/.test(s))??selectors[0];
  const upper=first&&/(^|,)half=lower(,|$)/.test(first)&&selectors.some(s=>/(^|,)half=upper(,|$)/.test(s));
  // Variant keys describe the block's available model states even for a mod with no Java registry here.
  const selector=first?.split(',').map(pair=>pair.split('|')[0]).join(',')??'';
  const scale=flowerScale*.6249;
  mounted.push({state:block+(selector?'['+selector+']':''),transform:plantTransform(slot,wall,scale,false)});
  if(upper)mounted.push({state:block+'['+selector.replace(/\bhalf=lower\b/,'half=upper')+']',
   transform:plantTransform(slot,wall,scale,false,flowerScale*flowerScale)});
 }
 return {models,mounted};
}

function bookModels(id,props,appearance,readModel){
 const count=Math.max(1,Math.min(4,Number.parseInt(props.books,10)||appearance?.books?.length||1));
 const standing=id==='supplementaries:book_pile_horizontal';
 const positions=[[0],[-3,2],[-5,-1,4],[-6,-2,2,6]][count-1];
 return Promise.all(positions.map(async (x,i)=>{
  const type=bookTypes[appearance?.books?.[i]]??bookColors[i];
  const model=await readModel('supplementaries:block/books/book_'+type);
  let transform;
  if(standing){
   transform=move(.5,.5,.5).multiply(rotate(yAxis,-(facing[props.facing]??0))).multiply(move(x/16,-.5,(i%2?-1:0)/16-.5));
  }else{
   transform=move(.5,.125+i/4,.5).multiply(rotate(zAxis,-90))
    .multiply(rotate(xAxis,[0,11.25,-11.25,22.5][i])).multiply(move(-.5,-.3125,-.5));
  }
  return source(model,transform);
 }));
}

const builtinFluids={
 water:{still_texture:'minecraft:block/water_still',color:'#3f76e4'},
 lava:{still_texture:'minecraft:block/lava_still',emissivity:15}
};

async function fluidStyle(appearance,readJson){
 if(!appearance?.fluid||!appearance.amount)return null;
 const {namespace,name}=resourceLocation(appearance.fluid);
 let config;
 try{config=await readJson('/assets/'+resourcePath('soft_fluids',appearance.fluid,'.json'));}catch{
  if(namespace==='minecraft'||namespace==='moonlight')config=builtinFluids[name];
  if(!config)throw Error('缺少罐内流体资源 '+appearance.fluid);
 }
 if(typeof config?.still_texture!=='string')throw Error('缺少罐内流体贴图 '+appearance.fluid);
 const color=typeof config.color==='string'&&/^#[a-f0-9]{6}([a-f0-9]{2})?$/i.test(config.color)?
  Number.parseInt(config.color.slice(-6),16):undefined;
 return {texture:config.still_texture,tint:appearance.tint??color,emission:config.emissivity};
}

async function fluidModel(loader,appearance,readJson){
 const fluid=await fluidStyle(appearance,readJson);
 if(!fluid)return null;
 const width=Math.max(1,Math.min(14,Number(loader.liquid_width)||8))/2;
 const bottom=Math.max(0,Math.min(13,Number(loader.liquid_y_offset)||1));
 const height=Math.max(1,Math.min(14-bottom,Number(loader.liquid_max_height)||12))*Math.min(1,appearance.amount/12);
 const element=box([8-width,bottom,8-width],[8+width,bottom+height,8+width],fluid.texture);
 element.light_emission=fluid.emission;
 return source({elements:[element],render_type:'translucent',workbench_tint:fluid.tint});
}

async function jarItem(item,i,readModel,readJson){
 const {namespace,name}=resourceLocation(item);
 const json=await readJson('/assets/'+resourcePath('models',namespace+':item/'+name,'.json'));
 if(json.textures?.layer0){
  const face={texture:json.textures.layer0,uv:[0,0,16,16]};
  const model={elements:[{from:[4,0,4],to:[12,0,12],faces:{up:face,down:face}}]};
  return source(model,move(.5,(1.4+i*.9)/16,.5).multiply(rotate(yAxis,(i%7)*31)).multiply(move(-.5,0,-.5)));
 }
 const model=await readModel(namespace+':item/'+name);
 if(!model.elements?.length)return null;
 const transform=move(.5,(1.4+i*.9)/16,.5).multiply(new THREE.Matrix4().makeScale(.38,.38,.38)).multiply(move(-.5,0,-.5));
 return source(model,transform);
}

function displayPose(model,leftHanded){
 const fixed=model.display?.fixed??{},hand=leftHanded?-1:1;
 const numeric=(value,fallback)=>Array.isArray(value)&&value.length===3&&value.every(Number.isFinite)?value:fallback;
 const [x,y,z]=numeric(fixed.translation,[0,0,0]).map(v=>v/16);
 const [rx,ry,rz]=numeric(fixed.rotation,[0,0,0]);
 const scale=numeric(fixed.scale,[1,1,1]);
 return move(x*hand,y,z).multiply(rotate(xAxis,rx)).multiply(rotate(yAxis,ry*hand))
  .multiply(rotate(zAxis,rz*hand)).multiply(new THREE.Matrix4().makeScale(...scale)).multiply(move(-.5,-.5,-.5));
}

async function displayItem(id,item,props,appearance,readModel){
 if(!item)return [];
 const {namespace,name}=resourceLocation(item);
 const model=await readModel(namespace+':item/'+name).catch(()=>null);
 if(!model)return [];
 const shelf=id==='supplementaries:item_shelf',floor=id==='supplementaries:pedestal',statue=id==='supplementaries:statue';
 const y=floor?1.25:shelf?(model.gui_light==='front'?.5:.375):statue ? .85 : .5;
 const z=shelf?29/32:floor ? .5 : statue ? .25 : -.016;
 const anchor=move(statue ? .32 : .5,y,z);
 if(floor&&props.axis==='x')anchor.multiply(rotate(yAxis,90));
 anchor.multiply(new THREE.Matrix4().makeScale(.5,.5,.5));
 if(floor&&(appearance.display_type===2||appearance.display_type===3)){
  const sword=appearance.display_type===2;
  anchor.multiply(move(0,sword?-1/32:1/32,0)).multiply(new THREE.Matrix4().makeScale(1.5,1.5,1.5))
   .multiply(rotate(zAxis,sword?135:-45));
 }
 const transform=anchor.multiply(displayPose(model,!floor));
 if(model.elements?.length)return [{...source(model,transform),unculled:true}];
 const layers=Object.keys(model.textures??{}).filter(key=>/^layer[0-4]$/.test(key)).sort();
 if(!layers.length)return [];
 const elements=layers.map((layer,index)=>{
  const face={texture:'#'+layer,uv:[0,0,16,16]},z=8+index/128;
  return {from:[0,0,z],to:[16,16,z],faces:{south:face,north:face}};
 });
 return [source({...model,elements},transform)];
}

export async function supplementariesModels(model,id,props,appearance,readModel,readJson){
 if(id==='supplementaries:spring_launcher_arm'){
  const head=await readModel('supplementaries:block/spring_launcher_head'+(appearance?.short?'_small':''));
  const transform=decorationFacing(props.facing).multiply(move(0,0,-(appearance?.offset??0)));
  return {models:[{...source(head,transform),unculled:true}]};
 }
 if(id==='supplementaries:jar_boat'){
  return {models:[source(model),{...source(await readModel('supplementaries:block/jar_boat_ship'),move(0,5/16,0)),motion:{
   pivot:[.5,.40,.5],axis:[1,0,0],amplitude:.032,frequency:2.6
  }}]};
 }
 if(id==='supplementaries:notice_board'){
  const items=await displayItem(id,appearance?.item,props,appearance,readModel);
  return {models:[source(model),...items],notice:appearance};
 }
 if(id==='supplementaries:item_shelf'||id==='supplementaries:pedestal'){
  return {models:[source(model),...await displayItem(id,appearance?.item,props,appearance,readModel)]};
 }
 switch(model.loader){
  case 'supplementaries:sign_post':
   return roadSignModels(id,props,appearance,readModel);
  case 'supplementaries:bunting':
   return {models:buntingModels(appearance?.slots??[],props.flip_tile==='true')};
  case 'supplementaries:book_pile':
   return {models:await bookModels(id,props,appearance,readModel)};
  case 'supplementaries:jar':{
   const shell=await readModel(model.model);
   const textures=Object.fromEntries(Object.entries(shell.textures??{}).map(([key,sprite])=>[key,
    /:(?:block\/)?jar_(?:side|top|bottom)$/.test(sprite)?{sprite,force_translucent:true}:sprite]));
   const liquid=await fluidModel(model,appearance,readJson).catch(()=>null);
   const items=await Promise.all((appearance?.items??[]).map((item,i)=>jarItem(item,i,readModel,readJson).catch(()=>null)));
   return {models:[source({...shell,textures}),liquid,...items].filter(Boolean)};
  }
  case 'supplementaries:frame_block':{
   const overlay=await readModel(model.overlay);
   const transform=move(.5,.5,.5).multiply(new THREE.Matrix4().makeScale(1.0005,1.0005,1.0005)).multiply(move(-.5,-.5,-.5));
   return {models:[source(overlay,transform)],held:appearance?.state};
  }
  case 'supplementaries:flower_box':{
   const base=await readModel(model.box);
   const {models,mounted}=await flowerBoxContents(appearance?.slots??[],props,readModel,readJson);
   return {models:[source(base),...models],mounted};
  }
  case 'supplementaries:blackboard':{
   const models=chalkModels(appearance?.columns??[],props.glowing==='true');
   return {models:[source(await readModel(model.frame)),...models]};
  }
  case 'supplementaries:rope_knot':
   return {models:[source(typeof model.knot==='string'?await readModel(model.knot):model.knot)]};
  case 'supplementaries:goblet':{
   const models=[source(await readModel(model.model))];
   const fluid=await fluidStyle(appearance,readJson).catch(()=>null);
   if(fluid&&model.liquid){
    const liquid=await readModel(model.liquid);
    models.push(source({...liquid,textures:{...liquid.textures,liquid:fluid.texture},render_type:'translucent',workbench_tint:fluid.tint}));
   }
   return {models};
  }
  case 'supplementaries:faucet':{
   const models=[source(await readModel(model.model))];
   if(model.liquid&&props.has_water==='true'){
    const liquid=await readModel(model.liquid);
    const textures=Object.fromEntries(Object.keys(liquid.textures??{}).map(key=>[key,'minecraft:block/water_flow']));
    models.push(source({...liquid,textures,render_type:'translucent',workbench_tint:0x3f76e4}));
   }
   return {models};
  }
 }
 if(id==='supplementaries:moving_slidy_block')return {models:[],held:appearance?.state??'supplementaries:slidy_block'};
 const extra=decorationDetails(model,id,props,appearance);
 if(id==='supplementaries:statue'&&extra)extra.models.push(...await displayItem(id,appearance?.item,props,appearance,readModel));
 return extra;
}
