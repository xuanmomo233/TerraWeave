import {capturedMob} from './supplementaries-captive.mjs';

const resource=/^[a-z0-9_.-]+:[a-z0-9_.-]+(?:\/[a-z0-9_.-]+)*$/;
const isResource=value=>typeof value==='string'&&value.length<=160&&resource.test(value)&&!value.includes('..');
const bounded=(value,low,high,fallback=0)=>Number.isFinite(value)?Math.min(high,Math.max(low,value)):fallback;
const hourglassTextures={
 'minecraft:sand':'minecraft:block/sand','minecraft:red_sand':'minecraft:block/red_sand',
 'minecraft:soul_sand':'minecraft:block/soul_sand','minecraft:blaze_powder':'supplementaries:block/hourglass_blaze',
 'minecraft:glowstone_dust':'supplementaries:block/hourglass_glowstone','minecraft:gunpowder':'supplementaries:block/hourglass_gunpowder',
 'minecraft:redstone':'supplementaries:block/hourglass_redstone'
};

function storedBlock(value){
 if(!isResource(value?.Name))return undefined;
 const props=Object.entries(value.Properties??{}).filter(pair=>pair.every(v=>typeof v==='string'&&/^[a-z0-9_.-]+$/.test(v))).sort();
 return value.Name+(props.length?'['+props.map(pair=>pair.join('=')).join(',')+']':'');
}

function itemSlots(entity,limit){
 if(!Array.isArray(entity.Items))return [];
 return entity.Items.filter(stack=>isResource(stack?.id)&&stack.id!=='minecraft:air'&&(stack.count??stack.Count??1)>0&&
  Number.isInteger(stack.Slot)&&stack.Slot>=0&&stack.Slot<limit).sort((a,b)=>a.Slot-b.Slot).slice(0,limit);
}

function noticeBoard(entity,signSide,noticePage){
 const stack=itemSlots(entity,1)[0],text=entity.TextHolder;
 if(!stack)return undefined;
 const kind='supplementaries_notice_board',ink=signSide(text);
 const components=stack.components??{},tag=stack.tag??{};
 const map=components['minecraft:map_id']??tag.map;
 if(stack.id==='minecraft:filled_map'&&Number.isSafeInteger(map)&&map>=0&&map<=2147483647)
  return {kind,map_id:map,glowing:ink.glowing};
 const writable=stack.id==='minecraft:writable_book';
 if(writable||stack.id==='minecraft:written_book'){
  const content=components[writable?'minecraft:writable_book_content':'minecraft:written_book_content'];
  const pages=content?.pages??tag.pages;
  if(Array.isArray(pages)&&pages.length){
   const page=Number.isSafeInteger(entity.PageNumber)?Math.max(0,entity.PageNumber)%pages.length:0;
   const value=pages[page]?.raw??pages[page];
   return {kind,page,text:noticePage(value,writable),color:ink.color,glowing:ink.glowing};
  }
 }
 return {kind,item:stack.id};
}

export function supplementariesAppearance(entity,signSide,dyes,noticePage,bannerPatterns,context){
 switch(entity?.id){
  case 'supplementaries:flag':
   return {kind:'supplementaries_flag',patterns:bannerPatterns(entity,true)};
  case 'supplementaries:clock_block':
  case 'supplementaries:clock':
   return Number.isFinite(context?.day_time)?{kind:'supplementaries_clock',day_time:context.day_time}:undefined;
  case 'supplementaries:hourglass':{
   const stack=itemSlots(entity,1)[0],sand=stack&&hourglassTextures[stack.id];
   return sand?{kind:'supplementaries_hourglass',sand,progress:bounded(entity.Progress,0,1)}:undefined;
  }
  case 'supplementaries:doormat':{
   const text=entity.TextHolder;
   return {kind:'supplementaries_doormat',ink:signSide({...text,messages:Array.isArray(text?.message)?text.message:[text?.message]})};
  }
  case 'supplementaries:bellows':
   return {kind:'supplementaries_bellows',offset:bounded(entity.Offset,-1,1)};
  case 'supplementaries:cannon':
   return {kind:'supplementaries_cannon',yaw:bounded(entity.yaw,-360,360),pitch:bounded(entity.pitch,-180,180)};
  case 'supplementaries:spring_launcher_arm':
   return {kind:'supplementaries_spring_arm',offset:bounded(entity.Offset,0,1),short:(entity.Increment>0)===(entity.Age<2)};
  case 'supplementaries:globe':
   return {kind:'supplementaries_globe',yaw:bounded(entity.Yaw,-360,360),sheared:!!entity.Sheared,
    name:signSide({messages:[entity.CustomName]}).lines[0]};
  case 'supplementaries:statue':
   return {kind:'supplementaries_statue',item:itemSlots(entity,1)[0]?.id};
  case 'supplementaries:notice_board':
   return noticeBoard(entity,signSide,noticePage);
  case 'supplementaries:item_shelf':
  case 'supplementaries:pedestal':{
   const stack=itemSlots(entity,1)[0];
   return stack?{kind:'supplementaries_display_item',item:stack.id,display_type:entity.Type??0}:undefined;
  }
  case 'supplementaries:sign_post':
  case 'supplementaries:sign_post_wall':{
   const boards=[entity.SignDown,entity.SignUp].map(sign=>{
    if(!sign?.Active)return null;
    const wood=typeof sign.WoodType==='string'&&sign.WoodType.includes(':')?sign.WoodType:'minecraft:'+(sign.WoodType||'oak');
    const text=sign.TextHolder;
    return {wood:isResource(wood)?wood:'minecraft:oak',left:!!sign.Left,yaw:Number.isFinite(sign.Yaw)?sign.Yaw%360:undefined,
     ink:signSide({...text,messages:Array.isArray(text?.message)?text.message:[text?.message]})};
   });
   return {kind:'supplementaries_sign_post',boards,state:storedBlock(entity.Mimic)};
  }
  case 'supplementaries:rope_buntings':{
   const slots=Array(4).fill(null);
   for(const stack of itemSlots(entity,4)){
    if(stack.id!=='supplementaries:bunting')continue;
    const color=stack.tag?.Color??stack.components?.['minecraft:custom_data']?.Color;
    slots[stack.Slot]=Object.hasOwn(dyes,color)?color:'white';
   }
   return slots.some(Boolean)?{kind:'supplementaries_bunting',slots}:undefined;
  }
  case 'supplementaries:blackboard':{
   if(!Array.isArray(entity.Pixels)||entity.Pixels.length!==16||entity.Pixels.some(word=>typeof word!=='bigint'))return undefined;
   // Each long is a screen column, starting at the top in its least significant nibble.
   const columns=entity.Pixels.map(word=>Array.from({length:16},(_,row)=>
    Number((word>>BigInt(row*4))&15n).toString(16)).join(''));
   return columns.some(column=>/[^0]/.test(column))?{kind:'supplementaries_blackboard',columns}:undefined;
  }
  case 'supplementaries:flower_box':{
   const slots=Array(3).fill(null);
   for(const stack of itemSlots(entity,3))slots[stack.Slot]=stack.id;
   return slots.some(Boolean)?{kind:'supplementaries_flower_box',slots}:undefined;
  }
  case 'supplementaries:book_pile':
  case 'supplementaries:book_pile_horizontal':
   return {kind:'supplementaries_books',books:itemSlots(entity,4).map(stack=>stack.id)};
  case 'supplementaries:cage':{
   const mob=capturedMob(entity);
   return mob?{kind:'supplementaries_cage',mob}:undefined;
  }
  case 'supplementaries:mob_jar':
  case 'supplementaries:jar_tinted':
  case 'supplementaries:jar':
  case 'supplementaries:goblet':{
   const tank=entity.FluidHolder,fluid=tank?.id??tank?.Fluid,count=tank?.count??tank?.Count;
   const tint=(tank?.tag??tank?.NBT)?.CustomPotionColor,mob=capturedMob(entity);
   return {kind:entity.id==='supplementaries:goblet'?'supplementaries_goblet':'supplementaries_jar',items:itemSlots(entity,12).map(stack=>stack.id),
    ...(isResource(fluid)&&Number.isFinite(count)&&count>0?{fluid,amount:Math.min(65536,count)}:
      mob?.fluid?{fluid:mob.fluid,amount:12}:{}),
    ...(mob?{mob}:{}),
    ...(Number.isInteger(tint)?{tint:tint&0xffffff}:{})};
  }
  case 'supplementaries:timber_frame':
  case 'supplementaries:frame_block':{
   const state=storedBlock(entity.Mimic);
   return state?{kind:'supplementaries_frame',state}:undefined;
  }
  case 'supplementaries:moving_slidy_block':{
   const state=storedBlock(entity.blockState??entity.BlockState??entity.Mimic);
   return state?{kind:'supplementaries_moving_block',state}:undefined;
  }
 }
 return undefined;
}
