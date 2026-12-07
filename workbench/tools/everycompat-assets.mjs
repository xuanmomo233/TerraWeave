import {everyCompatModules} from './everycompat-modules.mjs';

const woodSpecies=/(?:^|_)(dark_oak|oak|acacia|birch|spruce|jungle|mangrove|cherry|bamboo|crimson|warped)(?=_|$)/;
const moduleEntries=new Map();
for(const [module,base,entries] of everyCompatModules){
 const list=moduleEntries.get(module)??[];
 for(const entry of entries.trim().split(/\s+/)){
  const [name,template,kind]=entry.split('|');
  const [prefix,family]=name.includes('^')?name.split('^'):['',name];
  list.push({base,prefix,family,template,kind});
 }
 moduleEntries.set(module,list);
}
for(const entries of moduleEntries.values()){
 entries.sort((a,b)=>b.prefix.length+b.family.length-a.prefix.length-a.family.length);
}

export function everyCompatWood(id){
 const match=/^everycomp:([a-z0-9_]+)\/([a-z0-9_.-]+)\/([a-z0-9_./-]+)$/.exec(id);
 if(!match)return null;
 const [,module,namespace,entry]=match;
 const choices=new Map();
 for(const {base,prefix,family,template,kind} of moduleEntries.get(module==='mcfs'?'mcf':module)??[]){
  const start=prefix?prefix+'_':'',end=family?'_'+family:'';
  if(!entry.startsWith(start)||!entry.endsWith(end))continue;
  const wood=entry.slice(start.length,entry.length-end.length);
  if(!wood||wood.split('/').some(part=>!part||part==='.'||part==='..'))continue;
  const standard=[prefix,'oak',family].filter(Boolean).join('_');
  const names=[template,standard,[prefix,family,'oak'].filter(Boolean).join('_')].filter(Boolean);
  for(const name of names){
   const candidate=name.includes(':')?name:base+':'+name;
   const modelName=name.split(':').at(-1);
   const standardSpecies=modelName.startsWith(start)&&modelName.endsWith(end)?modelName.slice(start.length,modelName.length-end.length):'';
   const species=woodSpecies.exec(modelName)?.[1]??(/^[a-z0-9_]+$/.test(standardSpecies)?standardSpecies:'oak');
   if(!choices.has(candidate))choices.set(candidate,{module,namespace,wood,family,base,prefix,kind,species});
  }
 }
 return choices.size?{candidates:[...choices.keys()],choices}:null;
}

export function everyCompatTextures(model,{module,namespace,wood,family,base,prefix,kind,species},donorTextures={}){
 const tokens=new RegExp('(^|_)('+[...new Set([species,'oak'])].join('|')+')(?=_|$)');
 function adapt(value){
  if(typeof value!=='string'||value.startsWith('#'))return value;
  const [space,file]=value.includes(':')?value.split(':'):['minecraft',value];
  const basename=file.split('/').at(-1);
  if(!['minecraft',base].includes(space)||!tokens.test(basename))return value;
  const mapped=basename.replace(tokens,(_,separator)=>separator+wood);
  const material=kind==='leaf'||/leaves|foliage/.test(basename)?'leaves':
   /stripped.*(?:log|stem)|(?:log|stem).*stripped/.test(basename)||prefix.startsWith('stripped')?'stripped':
   /(?:log|stem|wood|beam|palisade)/.test(basename)||['beam','palisade','campfire','soul_campfire'].includes(family)?'log':'planks';
  const cap=/(?:_top|_end)$/.test(basename)&&['log','stripped'].includes(material)?'_top':'';
  const donor=(material==='stripped'?'stripped_':'')+wood+'_'+(material==='stripped'?'log':material)+cap;
  const suffix='_'+family;
  const special='everycomp:block/'+module+'/'+namespace+'/'+(family||prefix)+'/'+(mapped.endsWith(suffix)?mapped.slice(0,-suffix.length):mapped);
  const original=space+':'+file;
  const pattern=base==='refurbished_furniture'&&family.endsWith('_ceiling_fan')?
   {sprite:original,mask:'everycomp:block/rfm/oak_ceiling_fan_m'}:original;
  return {sprite:special,fallback:donorTextures[material+cap]??namespace+':block/'+donor,pattern};
 }
 const textures=Object.fromEntries(Object.entries(model.textures??{}).map(([key,value])=>[key,adapt(value)]));
 let count=0;
 const repairBooks=base==='clutter'&&family==='wall_bookshelf';
 const opposites={east:'west',west:'east',down:'up'};
 const elements=model.elements?.map(element=>({...element,faces:Object.fromEntries(Object.entries(element.faces??{}).map(([key,face])=>{
  if(repairBooks&&face.texture==='#missing'&&!Object.hasOwn(textures,'missing')){
   const opposite=element.faces[opposites[key]];
   const replacement=opposite&&opposite.texture!=='#missing'?opposite:element.faces.north;
   if(replacement?.texture&&replacement.texture!=='#missing')face={...face,texture:replacement.texture,uv:replacement.uv};
  }
  const value=adapt(face.texture);
  if(value===face.texture)return [key,face];
  let ref;
  do{ref='everycomp_face_'+count++;}while(Object.hasOwn(textures,ref));
  textures[ref]=value;
  return [key,{...face,texture:'#'+ref}];
 }))}));
 return {...model,textures,elements};
}

export function everyCompatChest(wood,type){
 if(!wood||!['q','mcv','abnww','vvb','bp'].includes(wood.module))return null;
 const closet=wood.module==='abnww'&&wood.family==='closet';
 if(!closet&&!['chest','trapped_chest'].includes(wood.family))return null;
 const half=type==='left'||type==='right'?type:'normal';
 const suffix=half==='normal'?'':'_'+half;
 const trapped=wood.family==='trapped_chest'||wood.prefix==='trapped';
 const name=trapped?'trapped_chest':'chest';
 const variant=(trapped?'trapped':'normal')+suffix;
 const root='everycomp:entity/chest/'+wood.module+'/'+wood.namespace+'/'+wood.wood;
 if(wood.module==='bp'){
  const species=trapped?'acacia_trapped':'acacia';
  return {sprite:root+'_'+name+suffix,trapped,pattern:{
   sprite:'blocksplus:entity/chest/'+species+'/'+(half==='normal'?species:half),
   mask:'everycomp:entity/bp/chest_'+half+'_m'}};
 }
 if(wood.module==='vvb'){
  return {sprite:root+'_'+name+suffix,trapped,pattern:{
   sprite:'variantvanillablocks:entity/chest/acacia_chest'+suffix,
   mask:'everycomp:quark_variant_chests/oak_chest_'+half+'_m'}};
 }
 if(wood.module==='abnww'){
  const species=closet?'bamboo':'oak',maskName=closet?'normal'+suffix:half;
  return {sprite:closet?root+'/'+variant:root+'_'+name+suffix,trapped,closet,pattern:{
   sprite:'woodworks:entity/chest/'+species+'/'+variant,
   mask:'everycomp:block/abnww/chest/'+species+'/'+maskName+'_m'}};
 }
 const quark=wood.module==='q';
 const atlas=quark?'quark:quark_variant_chests/oak/'+(trapped?'trap'+suffix:half):
  'lolmcv:entity/chest/'+(trapped?'trapped/':'')+'oak'+suffix;
 const mask=quark?'everycomp:quark_variant_chests/oak_chest_'+half+'_m':'everycomp:entity/mcv_chest_'+half+'_m';
 return {sprite:root+'_'+name+suffix,trapped,pattern:{sprite:atlas,mask}};
}
