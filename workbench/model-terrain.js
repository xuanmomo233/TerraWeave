import {invokeProject} from './workbench-api.js';
import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {fluidGeometry} from './fluid-geometry.js';
import {aquaticPlant,faceDirections} from './tools/fluid-shape.mjs';
import {closetModel,roadSignText,signFaceText,specialModel} from './special-models.js';
import {baselineMinecraft,supportedMinecraft} from './minecraft-version.js';
import {dyes} from './tools/block-entity-appearance.mjs';
import {partitionVariants,selectVariants,variantChoices} from './tools/model-variants.mjs';
import {modelProperties} from './tools/block-state-catalog.mjs';
import {setTextureImage} from './texture-animation.js';
import {resourceLocation,resourcePath} from './tools/resource-location.mjs';
import {supplementariesModels} from './supplementaries-models.js';
import {noticeBoardPart} from './notice-board.js';
import {standaloneDecoration} from './supplementaries-decoration.js';
import {orientMotion} from './decoration-motion.js';
import {connectTexture} from './fusion-textures.js';
import {previewFramed} from './framed-preview.js';
import {everyCompatWood,everyCompatTextures,everyCompatChest} from './tools/everycompat-assets.mjs';
import {woodCanvas} from './wood-palette.js';
export {selectVariants} from './tools/model-variants.mjs';
const cache=new Map(),mats=new Map(),maps=new Map(),loader=new THREE.TextureLoader();
const cullDirections=new Map(['east','west','up','down','south','north'].map((face,i)=>[face,faceDirections[i]]));
async function json(url,minecraft=baselineMinecraft){const key=minecraft+'|'+url;if(!cache.has(key))cache.set(key,invokeProject('read_asset',{name:url.replace('/assets/',''),minecraft}).then(JSON.parse));return cache.get(key)}
async function model(id,read=json,seen=new Set()){
 if(seen.has(id)||seen.size>30)throw Error('Model parent cycle '+id);seen.add(id);
 const raw=await read('/assets/'+resourcePath('models',id,'.json'));
 const m=raw.loader==='architects_palette:wrapped'&&raw.wrapped_model?raw.wrapped_model:
  raw.loader==='framework:open_model'&&Array.isArray(raw.components)?{...raw,elements:raw.components}:raw;
 if(m.parent&&!/^(?:minecraft:)?builtin\//.test(m.parent)){
  const p=await model(m.parent,read,seen);
  return {...p,...m,textures:{...p.textures,...m.textures},display:{...p.display,...m.display},elements:m.elements??p.elements};
 }
 return m;
}
function modelTexture(reference,textures){
 let value=reference,forceTranslucent=false,fallback,pattern;
 const visited=new Set();
 for(;;){
  if(value&&typeof value==='object'){
   forceTranslucent||=value.force_translucent===true;
   fallback??=value.fallback;
   pattern??=value.pattern;
   value=value.sprite;
  }
  if(typeof value!=='string'||!value)throw Error('Unresolved texture '+reference);
  // Most references use #. Some vanilla models also name a declared texture directly.
  if(!value.startsWith('#')&&!Object.hasOwn(textures??{},value)){
   return {sprite:value.replace(/^minecraft:/,''),forceTranslucent,fallback,pattern};
  }
  const key=value.replace(/^#/,'');
  if(visited.has(key))throw Error('Texture reference cycle '+value);
  visited.add(key);
  value=textures?.[key];
 }
}

async function woodDonorTextures({namespace,wood,kind},read){
 const types=kind==='leaf'?{leaves:[wood+'_leaves']}:
  {planks:[wood+'_planks'],log:[wood+'_log',wood+'_stem',wood+'_wood'],
   stripped:['stripped_'+wood+'_log','stripped_'+wood+'_stem','stripped_'+wood+'_wood']};
 const textures={};
 await Promise.all(Object.entries(types).map(async ([type,names])=>{
  for(const name of names)try{
   const source=await read('/assets/'+resourcePath('blockstates',namespace+':'+name,'.json'));
   const [variant]=Object.values(source.variants??{}).flat();
   if(!variant?.model)continue;
   const donor=await model(variant.model,read);
   const faces=donor.elements?.map(element=>element.faces)??[];
   const side=faces.find(face=>face?.north)?.north??faces.find(face=>face?.east)?.east;
   const top=faces.find(face=>face?.up)?.up;
   if(side)textures[type]=modelTexture(side.texture,donor.textures).sprite;
   if(top)textures[type+'_top']=modelTexture(top.texture,donor.textures).sprite;
   if(side||top)break;
  }catch{
   // Old packs may only provide the conventionally named PNG.
  }
 }));
 return textures;
}
export function materialSettings(id,tint=false,forceTranslucent=false){
 if(Number.isInteger(tint)&&!forceTranslucent)return {color:tint,alphaTest:.1};
 if(tint&&id==='lily_pad')return {color:0x208030,alphaTest:.1};
 if(id==='water')return {transparent:true,opacity:.72,depthWrite:false,side:THREE.DoubleSide,color:0x3f76e4};
 if(id==='lava')return {color:0xffffff,emissive:0xffffff,emissiveIntensity:.7};
 if(id==='end_portal'||id==='end_gateway')return {color:0xffffff,emissive:0xffffff,emissiveIntensity:.35,side:THREE.DoubleSide};
 if(id==='bubble_column')return {color:0xffffff,alphaTest:.1,side:THREE.DoubleSide};
 if(tint&&/_banner$/.test(id))return {color:dyes[id.replace(/(?:_wall)?_banner$/,'')]??0xf9fffe};
 if(id==='barrier'||id==='structure_void')return {alphaTest:.1,transparent:true,depthWrite:false,side:THREE.DoubleSide,color:0xffffff};
 const blend=forceTranslucent||/^(?:.*_stained_glass(?:_pane)?|tinted_glass|ice|frosted_ice|slime_block|honey_block|nether_portal)$/.test(id);
 const color=Number.isInteger(tint)?tint:tint?(/water_cauldron/.test(id)?0x3f76e4:/birch/.test(id)?0x80a755:/spruce/.test(id)?0x619961:0x91bd59):0xffffff;
 return {alphaTest:blend?.01:.1,transparent:blend,depthWrite:!blend,side:THREE.FrontSide,color};
}
function texture(t,minecraft,fallback,pattern){
 const key=JSON.stringify([minecraft,t,fallback,pattern]);
 if(maps.has(key))return maps.get(key);
 const map=new THREE.Texture();
 map.userData.source=t;
 map.magFilter=THREE.NearestFilter;map.minFilter=THREE.NearestMipmapLinearFilter;map.colorSpace=THREE.SRGBColorSpace;map.generateMipmaps=true;
 const read=name=>invokeProject('read_asset',{name:resourcePath('textures',name,'.png'),minecraft,includeAnimation:true});
 const decode=async name=>{
  const result=await read(name);
  const asset=result.startsWith('data:')?{url:result}:JSON.parse(result);
  const loaded=await loader.loadAsync(asset.url);
  const image=loaded.image;loaded.dispose();
  return {image,animation:asset.animation};
 };
 const selected=decode(t);
 map.userData.ready=(fallback?selected.catch(async ()=>{
  const donor=await decode(fallback);
  if(!pattern)return donor;
  try{
   const base=await decode(typeof pattern==='string'?pattern:pattern.sprite);
   const mask=pattern.mask?await decode(pattern.mask).catch(()=>null):null;
   return {image:woodCanvas(base.image,donor.image,mask?.image)};
  }
  catch{return donor;}
 }):selected).then(({image,animation})=>setTextureImage(map,image,animation))
  .catch(error=>{map.userData.loadError=t+': '+String(error);});
 maps.set(key,map);
 return map;
}
function material(t,id,tint,minecraft=baselineMinecraft,forceTranslucent=false,lightEmission=0,fallback,pattern){
 const key=JSON.stringify([minecraft,t,id,tint,forceTranslucent,lightEmission,fallback,pattern]);
 if(mats.has(key))return mats.get(key);
 const map=texture(t,minecraft,fallback,pattern),invisible=id==='barrier'||id==='structure_void';
 const unlit=lightEmission===15;
 const Material=invisible||unlit?THREE.MeshBasicMaterial:THREE.MeshLambertMaterial;
 const mat=new Material({map,...materialSettings(id,tint,forceTranslucent)});
 if(id==='lava')mat.emissiveMap=map;
 if(lightEmission){
  // Vanilla emissive masks can share a plane with the lit base model.
  mat.polygonOffset=true;
  mat.polygonOffsetFactor=-1;
  mat.polygonOffsetUnits=-1;
  if(!unlit){
   mat.emissive.copy(mat.color);
   mat.emissiveIntensity=lightEmission/15;
   mat.emissiveMap=map;
  }
 }
 if(invisible){mat.customProgramCacheKey=()=> 'invisible-block-billboard';mat.onBeforeCompile=shader=>{shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>','vec4 glyphCenter=vec4(0.5,0.5,0.5,1.0);\n#ifdef USE_INSTANCING\nglyphCenter=instanceMatrix*glyphCenter;\n#endif\nvec4 mvPosition=modelViewMatrix*glyphCenter;mvPosition.xy+=position.xy-vec2(0.5);gl_Position=projectionMatrix*mvPosition;');};}if(id==='water')mat.userData.water=true;mats.set(key,mat);return mat;
}
export async function awaitTextures(materials){const maps=[...new Set(materials.flat().map(m=>m?.map).filter(Boolean))];await Promise.all(maps.map(m=>m.userData.ready));const errors=maps.map(m=>m.userData.loadError).filter(Boolean);if(errors.length)throw Error('材质尚未就绪：'+errors.join('; '));}
export function parseState(s){
 const m=/^([^\[\]]+)(?:\[([^\]]+)\])?$/.exec(s);
 if(!m)throw Error('Invalid state '+s);
 const {namespace,name}=resourceLocation(m[1]);
 return {id:namespace==='minecraft'?name:namespace+':'+name,props:Object.fromEntries((m[2]||'').split(',').filter(Boolean).map(x=>x.split('=')))};
}
function modelState(state,minecraft=baselineMinecraft){
 const {id,props}=parseState(state);
 return {id,props:id.includes(':')?props:modelProperties('minecraft:'+id,props,minecraft)};
}

async function readBlockState(id,props,read){
 const load=name=>read('/assets/'+resourcePath('blockstates',name,'.json'));
 try{return {bs:await load(id)};}
 catch(error){
  const template=everyCompatWood(id);
  if(!template)throw error;
  for(const candidate of template.candidates){
   const bs=await load(candidate).catch(()=>null);
   if(!bs)continue;
   if(bs.variants){
    const selectors=Object.keys(bs.variants).map(selector=>selector.split(',').filter(Boolean).map(pair=>pair.split('=')));
    const matching=selectors.find(entries=>entries.every(([key,choices])=>props[key]===undefined||choices.split('|').includes(props[key])));
    if(!matching)continue;
    for(const [key,choices] of matching)props[key]??=choices.split('|')[0];
   }
   if(bs.multipart)fillMultipartDefaults(bs.multipart,props);
   return {bs,wood:template.choices.get(candidate)};
  }
  throw Error('缺少跨模组木材的基础模型 '+id);
 }
}

function fillMultipartDefaults(parts,props){
 const values=new Map();
 function gather(condition){
  for(const [key,raw] of Object.entries(condition??{})){
   if(key==='AND'||key==='OR'){
    raw.forEach(gather);
    continue;
   }
   if(props[key]!==undefined)continue;
   const list=values.get(key)??new Set();
   String(raw).split('|').forEach(value=>list.add(value));
   values.set(key,list);
  }
 }
 for(const part of parts)gather(part.when);
 for(const [key,options] of values){
  const first=options.values().next().value;
  if(key.startsWith('connect_')&&!options.has('none'))continue;
  props[key]=['single','none','false',key==='facing'?'north':'y'].find(value=>options.has(value))??first;
 }
}

const choiceCache=new Map();
export async function chooseVariantGroups(state,items,position,minecraft=baselineMinecraft){
 if(items.length===0)return [{items}];
 const key=minecraft+'|'+state;
 if(!choiceCache.has(key)){
  const {id,props}=modelState(state,minecraft);
  choiceCache.set(key,readBlockState(id,props,url=>json(url,minecraft))
   .then(({bs})=>variantChoices(bs,props)).catch(()=>[]));
 }
 return partitionVariants(await choiceCache.get(key),items,position);
}
const opaqueCache=new Map();
export function opaqueModel(state,minecraft=baselineMinecraft){const key=minecraft+"|"+state,read=url=>json(url,minecraft);if(!opaqueCache.has(key))opaqueCache.set(key,(async()=>{try{const {id,props}=modelState(state,minecraft);if(id.includes(':')||/glass|leaves|ice|slime|honey|spawner|barrier|light|water|lava|powder_snow/.test(id))return false;const bs=await read('/assets/'+resourcePath('blockstates',id,'.json'));if(bs.multipart)return false;const choices=variantChoices(bs,props)[0];return (await Promise.all(choices.map(v=>model(v.model,read)))).every(m=>m.elements?.some(e=>!e.rotation&&e.from.every(n=>n===0)&&e.to.every(n=>n===16)&&Object.keys(e.faces).length===6));}catch{return false;}})());return opaqueCache.get(key);}
const faceAxes={south:[[1,0,0],[0,1,0]],north:[[-1,0,0],[0,1,0]],east:[[0,0,-1],[0,1,0]],west:[[0,0,1],[0,1,0]],up:[[1,0,0],[0,0,-1]],down:[[1,0,0],[0,0,1]]};
function lockFaceUV(uv,face,variant){
 const [u,v]=faceAxes[face].map(axis=>new THREE.Vector3(...axis));
 const rotate=axis=>axis.applyAxisAngle(new THREE.Vector3(1,0,0),-(variant.x??0)*Math.PI/180)
  .applyAxisAngle(new THREE.Vector3(0,1,0),-(variant.y??0)*Math.PI/180);
 rotate(u);rotate(v);
 const normal=u.clone().cross(v);
 const [worldU,worldV]=Object.values(faceAxes).map(pair=>pair.map(axis=>new THREE.Vector3(...axis)))
  .find(([a,b])=>a.clone().cross(b).dot(normal)>.999);
 const align=(a,b)=>Math.round(a.dot(b));
 return uv.map(([x,y])=>[.5+(x-.5)*align(u,worldU)+(y-.5)*align(v,worldU),.5+(x-.5)*align(u,worldV)+(y-.5)*align(v,worldV)]);
}
export function modelFaceTint(id,props,index){
 if(index===undefined||index<0)return false;
 const packed=(r,g,b)=>((r|0)<<16)|((g|0)<<8)|(b|0);
 if(id==='redstone_wire'){
  const power=Number(props.power??0)/15;
  return packed((power?power*.6+.4:.3)*255,Math.max(0,power*power*.7-.5)*255,Math.max(0,power*power*.6-.7)*255);
 }
 if(/^(?:melon|pumpkin)_stem$/.test(id)){
  const age=Number(props.age??0);return packed(age*32,255-age*8,age*4);
 }
 if(/^attached_(?:melon|pumpkin)_stem$/.test(id))return 0xe0c71c;
 if(id==='leaf_litter')return 0x5c3c32; // Vanilla's dry foliage color without biome context.
 return /^(grass_block|grass|short_grass|tall_grass|fern|large_fern|potted_fern|vine|bamboo|bamboo_sapling|pink_petals|sugar_cane|water_cauldron|lily_pad|.*_leaves)$/.test(id);
}
export const invisibleMarkerMaterial=()=>material('item/barrier','barrier',false);
function applyElementRotation(geometry,rotation){
 const origin=rotation.origin.map(value=>value/16);
 const axes=['x','y','z'];
 let degrees;
 if(rotation.axis!==undefined){
  if(!axes.includes(rotation.axis)||!Number.isFinite(rotation.angle))throw Error('Invalid element rotation axis or angle');
  degrees=axes.map(axis=>axis===rotation.axis?rotation.angle:0);
 }else{
  degrees=axes.map(axis=>rotation[axis]??0);
  if(!axes.some(axis=>Object.hasOwn(rotation,axis))||!degrees.every(Number.isFinite))throw Error('Invalid element Euler rotation');
 }
 const radians=degrees.map(value=>value*Math.PI/180);
 // Vanilla's Euler cuboid codec applies X, then Y, then Z around the supplied origin.
 const matrix=new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...radians,'ZYX'));
 if(rotation.rescale){
  const scale=new THREE.Vector3(...axes.map((_,index)=>{
   const column=matrix.elements.slice(index*4,index*4+3);
   return 1/Math.max(...column.map(Math.abs));
  }));
  matrix.scale(scale);
 }
 geometry.translate(...origin.map(value=>-value)).applyMatrix4(matrix).translate(...origin);
}
function orientVariant(geometry,variant){
 geometry.translate(-.5,-.5,-.5);
 geometry.rotateX(-(variant.x??0)*Math.PI/180);
 geometry.rotateY(-(variant.y??0)*Math.PI/180);
 geometry.translate(.5,.5,.5);
}

export async function buildState(s,options={}){
 const {id,props}=modelState(s,options.minecraft);
 const read=options.readJson??(url=>json(url,options.minecraft));
 const mkmat=options.makeMaterial??((sprite,block,tint,forceTranslucent,lightEmission,fallback,pattern)=>
  material(sprite,block,tint,options.minecraft,forceTranslucent,lightEmission,fallback,pattern));
 if(id.startsWith('framedblocks:framed_')&&!options.framedResource){
  const isolated={...options,blockEntity:undefined,neighbors:undefined,occlusionMask:0,fluidMask:0,variantIndices:undefined};
  const readRaw=async state=>{
   // Dummy Forge material identifies faces which receive the saved camouflage.
   const parts=await buildState(state,{...isolated,framedResource:true,
    makeMaterial:(sprite,...args)=>({sprite,material:sprite==='forge:white'?null:mkmat(sprite,...args)})});
   return parts.map(({geometry,material})=>({geometry,...material}));
  };
  const framed=await previewFramed(id,props,options.blockEntity,donor=>buildState(donor,isolated),readRaw,mkmat);
  if(framed){
   const water=props.waterlogged==='true'?await buildState('minecraft:water[level=0]',{...options,fluidMask:options.fluidMask??0}):[];
   return [...framed,...water];
  }
  throw Error('尚缺 FramedBlocks 独立几何 '+id);
 }
 if(id==='decorative_blocks:thatch'){
  const mask=options.fluidMask??options.occlusionMask??0;
  if(mask===63)return [];
  const level=Number(props.level??0),height=(level>=8?8:8-level)/9;
  return [{geometry:fluidGeometry(options.fluidCorners??[height,height,height,height],mask),
   material:mkmat('decorative_blocks:block/thatch_'+(level?'flowing':'still'),id,false)}];
 }
 if(['barrier','structure_void','light'].includes(id)){if(!options.showInvisible||id==='light')return [];return [{geometry:new THREE.PlaneGeometry(.86,.86).translate(.5,.5,.5),material:mkmat('item/'+id,id,false)}];}
 if(id==='water'||id==='lava'){
  const mask=options.fluidMask??options.occlusionMask??0;
  if(mask===63)return [];
  const level=Number(props.level??0),height=level>=8?8/9:Math.max(1/9,(8-level)/9);
  const geometry=fluidGeometry(options.fluidCorners??[height,height,height,height],mask);
  return [{geometry,material:mkmat('block/'+id+(level>0?'_flow':'_still'),id,false)}];
 }
 if(id==='bubble_column'){
  const water=await buildState('minecraft:water[level=0]',options);
  const bubbles=[[.32,.24,.36],[.58,.68,.63],[.71,.42,.38]].flatMap(([x,y,z])=>[0,Math.PI/2].map(angle=>
   new THREE.PlaneGeometry(.13,.13).rotateY(angle).translate(x,y,z)));
  return [...water,{geometry:mergeGeometries(bubbles),material:mkmat('particle/bubble','bubble_column',false)}];
 }
 if(id==='moving_piston'){
  const appearance=options.blockEntity,moved=appearance?.state;
  const target=moved&&!/^minecraft:moving_piston(?:\[|$)/.test(moved)?moved:
   `minecraft:piston_head[facing=${props.facing},short=false,type=${props.type}]`;
  const motion=(appearance?.extending?-1:1)*(1-(appearance?.progress??1));
  const delta={east:[1,0,0],west:[-1,0,0],up:[0,1,0],down:[0,-1,0],south:[0,0,1],north:[0,0,-1]}[props.facing]??[0,0,0];
  const parts=await buildState(target,{...options,variantIndices:undefined,blockEntity:undefined,occlusionMask:0});
  for(const part of parts)part.geometry.translate(...delta.map(v=>v*motion));
  return parts;
 }
 if(id==='pitcher_crop'&&props.half==='upper'&&Number(props.age)<3)return [];
 const water=aquaticPlant(id)||props.waterlogged==='true'
  ?await buildState('minecraft:water[level=0]',{...options,fluidMask:options.fluidMask??0}):[];
 const entity=id.includes(':')?null:specialModel(id,props,mkmat,options.blockEntity,options.minecraft);if(entity)return [...entity,...water];
 if(/^(?:glow_)?item_frame$/.test(id))props.map??='false';
 const standalone=id.startsWith('supplementaries:')?standaloneDecoration(id,props,options.blockEntity):undefined;
 const {wood,bs}=standalone?{}:await readBlockState(id,props,read);
 const compatWood=wood??(id.startsWith('everycomp:')?everyCompatWood(id)?.choices.values().next().value:undefined);
 let chest=everyCompatChest(compatWood,props.type);
 if(chest&&!wood){
  const variants=selectVariants(bs,props,options.variantIndices);
  const models=await Promise.all(variants.map(variant=>model(variant.model,read).catch(()=>null)));
  if(models.some(input=>input?.elements?.length))chest=null;
 }
 const donorTextures=wood||chest?await woodDonorTextures(compatWood,read):null;
 if(chest){
  const chestMaterial=()=>mkmat(chest.sprite,id,false,false,0,
   donorTextures?.planks??compatWood.namespace+':block/'+compatWood.wood+'_planks',chest.pattern);
  const crate=chest.closet?[{geometry:closetModel(props),material:chestMaterial()}]:
   specialModel(chest.trapped?'trapped_chest':'chest',props,chestMaterial);
  return [...crate,...water];
 }
 const variants=standalone?[{}]:selectVariants(bs,props,options.variantIndices),byTex=new Map();
 const signAppearance=!id.includes(':')&&id.endsWith('_sign')&&options.blockEntity,signParts=[],specialParts=[];
 for(const v of variants){
 if(/^(?:minecraft:)?block\/air$/.test(v.model)||options.framedResource&&v.model==='minecraft:block/block')continue;
 let input=standalone?undefined:await model(v.model,read).catch(error=>{
  if(id==='supplementaries:jar_tinted')return model('supplementaries:block/jar',read);
  if(id==='supplementaries:diode_block')return model('supplementaries:block/relayer'+(props.powered==='true'?'_on':'_off'),read);
  if(v.model==='decorative_blocks:block/oak_seat_post_full')return model('decorative_blocks:block/oak_seat_post',read);
  throw error;
 });
 if(wood)input=everyCompatTextures(input,wood,donorTextures);
 const supplementary=standalone??(id.startsWith('supplementaries:')?
  await supplementariesModels(input,id,props,options.blockEntity,modelId=>model(modelId,read),read):undefined);
 const models=supplementary?.models??[{model:input}];
 const fanBase=/^refurbished_furniture:block\/(.+_ceiling_fan)_base_(?:on|off)$/.exec(v.model??'')?.[1];
 if(fanBase){
  const blade=await model('refurbished_furniture:extra/'+fanBase+'_blade',read);
  const motion=props.powered==='true'?{axis:[0,1,0],pivot:[.5,.5,.5],spin:50*20*Math.PI/180}:undefined;
  models.push({model:wood?everyCompatTextures(blade,wood,donorTextures):blade,motion,unculled:true});
 }
 if(supplementary?.notice){
  const part=noticeBoardPart(supplementary.notice);
  if(part){orientVariant(part.geometry,v);specialParts.push(part);}
 }
 for(const label of supplementary?.signText??[]){
  const part=roadSignText(label.ink,label.transform);
  if(part){orientVariant(part.geometry,v);signParts.push(part);}
 }
 if(supplementary?.held&&supplementary.held!==s&&(options.heldDepth??0)<3){
  const held=await buildState(supplementary.held,{...options,blockEntity:undefined,variantIndices:undefined,heldDepth:(options.heldDepth??0)+1}).catch(()=>[]);
  specialParts.push(...held);
 }
 if((options.heldDepth??0)<3)for(const plant of supplementary?.mounted??[]){
  const parts=await buildState(plant.state,{...options,blockEntity:undefined,variantIndices:undefined,
   occlusionMask:0,fluidMask:0,heldDepth:(options.heldDepth??0)+1}).catch(()=>[]);
  for(const part of parts){
   part.geometry.applyMatrix4(plant.transform);
   orientVariant(part.geometry,v);
   specialParts.push(part);
  }
 }
 for(const {model:m,transform,tintId,unculled,motion} of models){
 if(!m.elements?.length)throw Error('模型需要特殊渲染: '+s);
 const animated=orientMotion(motion,v);
 for(const e of m.elements){const [x,y,z]=e.from.map(n=>n/16),[X,Y,Z]=e.to.map(n=>n/16);
 const lightEmission=Number.isInteger(e.light_emission)?Math.min(15,Math.max(0,e.light_emission)):0;
 const vertices={south:[[x,y,Z],[X,y,Z],[X,Y,Z],[x,Y,Z]],north:[[X,y,z],[x,y,z],[x,Y,z],[X,Y,z]],east:[[X,y,Z],[X,y,z],[X,Y,z],[X,Y,Z]],west:[[x,y,z],[x,y,Z],[x,Y,Z],[x,Y,z]],up:[[x,Y,Z],[X,Y,Z],[X,Y,z],[x,Y,z]],down:[[x,y,z],[X,y,z],[X,y,Z],[x,y,Z]]};
 const defaultUV={up:[x,z,X,Z],down:[x,1-Z,X,1-z],north:[1-X,1-Y,1-x,1-y],south:[x,1-Y,X,1-y],west:[z,1-Y,Z,1-y],east:[1-Z,1-Y,1-z,1-y]};
 for(const [face,f]of Object.entries(e.faces)){
 const a=vertices[face];if(!a)throw Error('Unknown face '+face);
 if(a[0].every((coordinate,i)=>coordinate===a[1][i])||a[0].every((coordinate,i)=>coordinate===a[3][i]))continue;
 // Vanilla treats an unrecognized cullface, including 1.20.1 scaffolding's "bottom", as unculled.
 const direction=cullDirections.get(f.cullface);
 if(direction&&options.occlusionMask&&!unculled){
  const normal=new THREE.Vector3(...direction).applyEuler(new THREE.Euler(-(v.x??0)*Math.PI/180,-(v.y??0)*Math.PI/180,0,'YXZ'));
  const axis=normal.toArray().map(Math.round),index=faceDirections.findIndex(d=>d.every((n,i)=>n===axis[i]));
  if(index>=0&&options.occlusionMask&(1<<index))continue;
 }
 const uv=f.uv||defaultUV[face].map(n=>n*16);
 let u=[[uv[0]/16,1-uv[3]/16],[uv[2]/16,1-uv[3]/16],[uv[2]/16,1-uv[1]/16],[uv[0]/16,1-uv[1]/16]];
 for(let i=0;i<(f.rotation||0)/90;i++)u.unshift(u.pop());
 if(v.uvlock&&(v.x||v.y))u=lockFaceUV(u,face,v);
 let g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(a.flat(),3));g.setAttribute('uv',new THREE.Float32BufferAttribute(u.flat(),2));g.setIndex([0,1,2,0,2,3]);
 if(e.rotation)applyElementRotation(g,e.rotation);
 if(transform)g.applyMatrix4(transform);
 orientVariant(g,v);g.computeVertexNormals();
 if(signAppearance){
  const textPart=signFaceText(id,signAppearance,e,face,g);
  if(textPart)signParts.push(textPart);
 }
 const resolved=modelTexture(f.texture,m.textures),sprite=resolved.sprite,tint=m.workbench_tint??modelFaceTint(tintId??id,props,f.tintindex);
 if(id==='framedblocks:powered_framing_saw'&&sprite==='framedblocks:block/stonecutter_saw_still'){
  resolved.fallback??='block/stonecutter_saw';
 }
 let renderType=m.render_type;
 if(m.loader==='fusion:model'||m.type==='fusion:connecting'||options.neighbors){
  const meta=await read('/assets/'+resourcePath('textures',sprite,'.png.mcmeta')).catch(()=>null);
  if(meta?.fusion){
   g=connectTexture(g,meta,m,face,f.texture,s,options.neighbors);
   renderType=meta.fusion.render_type??renderType;
  }
 }
 const forceTranslucent=resolved.forceTranslucent||/(?:^|:)translucent(?:_moving_block)?$/.test(renderType??'');
 const key=JSON.stringify([sprite,tint,forceTranslucent,lightEmission,resolved.fallback,resolved.pattern,animated]);
 if(!byTex.has(key))byTex.set(key,{sprite,tint,forceTranslucent,lightEmission,fallback:resolved.fallback,pattern:resolved.pattern,motion:animated,geometries:[]});
 byTex.get(key).geometries.push(g);
 }} }}
 const modelParts=[...byTex.values()].map(({sprite,tint,forceTranslucent,lightEmission,fallback,pattern,motion,geometries})=>({
  geometry:mergeGeometries(geometries),material:mkmat(sprite,id,tint,forceTranslucent,lightEmission,fallback,pattern),...(motion?{motion}:{})
 }));
 return [...modelParts,...specialParts,...signParts,...water];
}
export function validate(d){if(d.schema!==1||!supportedMinecraft(d.minecraft)||!Array.isArray(d.bounds)||d.bounds.length!==6)throw Error('需要受支持的 Minecraft Java / schema 1 的地图数据');const b=d.bounds;if(!b.every(Number.isSafeInteger))throw Error('无效边界');const n=(b[3]-b[0]+1)*(b[4]-b[1]+1)*(b[5]-b[2]+1);if(n<1||n>100000||Object.keys(d.blocks||{}).length!==n)throw Error('区域必须完整，且不超过100000个位置');for(const [key,s]of Object.entries(d.blocks)){const xyz=key.split(',').map(Number);if(xyz.length!==3||xyz.some((v,i)=>!Number.isSafeInteger(v)||v<b[i]||v>b[i+3])||xyz.join(',')!==key)throw Error('无效坐标 '+key);parseState(s)}return d;}
