import {supplementariesAppearance} from './supplementaries-appearance.mjs';

export const dyes={
 white:0xf9fffe,orange:0xf9801d,magenta:0xc74ebd,light_blue:0x3ab3da,yellow:0xfed83d,lime:0x80c71f,
 pink:0xf38baa,gray:0x474f52,light_gray:0x9d9d97,cyan:0x169c9c,purple:0x8932b8,blue:0x3c44aa,
 brown:0x835432,green:0x5e7c16,red:0xb02e26,black:0x1d1d21
};
const patternIds={
 b:'base',bl:'square_bottom_left',br:'square_bottom_right',tl:'square_top_left',tr:'square_top_right',
 bs:'stripe_bottom',ts:'stripe_top',ls:'stripe_left',rs:'stripe_right',cs:'stripe_center',ms:'stripe_middle',
 drs:'stripe_downright',dls:'stripe_downleft',ss:'small_stripes',cr:'cross',sc:'straight_cross',
 bt:'triangle_bottom',tt:'triangle_top',bts:'triangles_bottom',tts:'triangles_top',
 ld:'diagonal_left',rd:'diagonal_up_right',lud:'diagonal_up_left',rud:'diagonal_right',mc:'circle',mr:'rhombus',
 vh:'half_vertical',hh:'half_horizontal',vhr:'half_vertical_right',hhb:'half_horizontal_bottom',
 bo:'border',cbo:'curly_border',cre:'creeper',gra:'gradient',gru:'gradient_up',bri:'bricks',sku:'skull',
 flo:'flower',moj:'mojang',glb:'globe',pig:'piglin'
};
const dyeNames=Object.keys(dyes);

function componentText(value,depth=0,limit=256){
 if(depth>8||value===null||value===undefined)return '';
 if(typeof value==='string')return value.slice(0,limit);
 if(Array.isArray(value))return value.slice(0,24).map(t=>componentText(t,depth+1,limit)).join('').slice(0,limit);
 if(typeof value!=='object')return '';
 return (componentText(value.text??value.fallback??value.translate,depth+1,limit)+componentText(value.extra,depth+1,limit)).slice(0,limit);
}

function displayText(value,limit,parseJson=true){
 if(parseJson&&typeof value==='string'&&value.length<=8192&&/^[\s]*[{["]/.test(value)){
  try{value=JSON.parse(value);}catch{}
 }
 return componentText(value,0,limit);
}
const signLine=value=>displayText(value,128).replace(/[\r\n\u0000-\u001f]/g,' ');
const noticePage=(value,writable)=>displayText(value,2048,!writable).replace(/\r\n?/g,'\n')
 .replace(/[\u0000-\u0008\u000b-\u001f]/g,' ');

function signSide(data){
 const messages=Array.isArray(data?.messages)?data.messages:[];
 return {lines:Array.from({length:4},(_,i)=>signLine(messages[i])),color:Object.hasOwn(dyes,data?.color)?dyes[data.color]:dyes.black,glowing:!!data?.has_glowing_text};
}

function bannerPatterns(entity,allowNamespace=false){
 const layers=entity.patterns??entity.Patterns;
 return (Array.isArray(layers)?layers:[]).slice(0,16).flatMap(layer=>{
  const id=layer?.pattern??layer?.Pattern;
  const vanilla=/^minecraft:([a-z0-9_]+)$/.exec(id)?.[1];
  const mod=allowNamespace&&/^([a-z0-9_.-]+):([a-z0-9_-]+)$/.exec(id);
  const name=vanilla??(mod?mod[1]+'/'+mod[2]:Object.hasOwn(patternIds,id)?patternIds[id]:undefined);
  const dye=layer?.color??dyeNames[layer?.Color];
  return name&&Object.hasOwn(dyes,dye)?[{name,color:dyes[dye]}]:[];
 });
}

export function blockEntityAppearance(entity,context){
 if(typeof entity?.id==='string'&&entity.id.startsWith('supplementaries:'))return supplementariesAppearance(entity,signSide,dyes,noticePage,bannerPatterns,context);
 if(typeof entity?.id==='string'&&entity.id.startsWith('framedblocks:')){
  const camouflage=value=>{
   const state=value?.state??value?.blockState??value;
   const fluid=value?.fluid?.Name;
   if(fluid==='minecraft:water'||fluid==='minecraft:lava')return fluid+'[level=0]';
   if(!/^[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(state?.Name??''))return undefined;
   const fields=Object.entries(state.Properties??{}).filter(([key,value])=>/^[a-z0-9_.-]+$/.test(key)&&/^[a-z0-9_.-]+$/.test(value)).sort();
   return state.Name+(fields.length?'['+fields.map(e=>e.join('=')).join(',')+']':'');
  };
  const primary=camouflage(entity.camo??entity.camo_state),secondary=camouflage(entity.camo_two??entity.camo_state_two);
  const firstHeight=Number.isInteger(entity.first_height)&&entity.first_height>=1&&entity.first_height<=15?entity.first_height:undefined;
  const offsets=Number.isInteger(entity.offsets)&&entity.offsets>=0&&entity.offsets<=0xffffff?entity.offsets:undefined;
  const face=Number.isInteger(entity.face)&&entity.face>=0&&entity.face<6?entity.face:undefined;
  const text=entity.front_text||entity.back_text?{front:signSide(entity.front_text),back:signSide(entity.back_text)}:{};
  if(primary||secondary||firstHeight!==undefined||offsets!==undefined||face!==undefined||text.front){
   return {kind:'framed_camo',primary,secondary,...(firstHeight!==undefined?{firstHeight}:{}),
    ...(offsets!==undefined?{offsets}:{}),...(face!==undefined?{face}:{}),...text};
  }
  return undefined;
 }
 if(entity?.id==='minecraft:piston'){
  const moved=entity.blockState??entity.BlockState;
  if(!/^minecraft:[a-z0-9_]+$/.test(moved?.Name))return undefined;
  const fields=Object.entries(moved.Properties??{}).filter(([name,value])=>/^[a-z0-9_]+$/.test(name)&&/^[a-z0-9_-]+$/.test(value)).sort();
  const state=moved.Name+(fields.length?'['+fields.map(pair=>pair.join('=')).join(',')+']':'');
  return {kind:'moving_piston',state,progress:Number.isFinite(entity.progress)?Math.max(0,Math.min(1,entity.progress)):1,extending:!!entity.extending};
 }
 if(entity?.id==='minecraft:decorated_pot'){
  const sherds=entity.sherds??entity.shards??[];
  return {kind:'decorated_pot',sherds:Array.isArray(sherds)?sherds.slice(0,4).map(item=>/^minecraft:([a-z0-9_]+)_pottery_sherd$/.exec(item)?.[1]??null):[]};
 }
 if(entity?.id==='minecraft:banner'){
  return {kind:'banner',patterns:bannerPatterns(entity)};
 }
 if(/^minecraft:(?:chest|trapped_chest|barrel|shulker_box|hopper|dispenser|dropper|furnace|blast_furnace|smoker|brewing_stand)$/.test(entity?.id)){
  const slots=(Array.isArray(entity.Items)?entity.Items:[]).slice(0,54).flatMap(stack=>{
   const count=stack?.count??stack?.Count;
   return Number.isSafeInteger(stack?.Slot)&&stack.Slot>=0&&stack.Slot<54&&Number.isSafeInteger(count)&&count>0&&typeof stack.id==='string'
    &&/^[a-z0-9_.-]+:[a-z0-9_/.-]+$/.test(stack.id)?[{slot:stack.Slot,item:stack.id,count}]:[];
  });
  return {kind:'container',name:signLine(entity.CustomName??entity.custom_name),slots,
   loot_pending:typeof (entity.LootTable??entity.loot_table)==='string'};
 }
 if(!/^minecraft:(?:sign|hanging_sign)$/.test(entity?.id))return undefined;
 const front=signSide(entity.front_text??{
  messages:[entity.Text1,entity.Text2,entity.Text3,entity.Text4],color:entity.Color,has_glowing_text:entity.GlowingText
 });
 const back=signSide(entity.back_text);
 return {front,back};
}
