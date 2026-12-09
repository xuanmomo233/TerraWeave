import {gzipSync} from 'node:zlib';
import {blockEntityAppearance} from './block-entity-appearance.mjs';

const armorSlots=['feet','legs','chest','head'];
const handSlots=['mainhand','offhand'];
export const poseParts=['Head','Body','LeftArm','RightArm','LeftLeg','RightLeg'];
const vector=(value,n)=>Array.isArray(value)&&value.length===n&&value.every(Number.isFinite);
const namespaced=id=>typeof id==='string'&&(id.includes(':')?id:'minecraft:'+id);
const styleFlags=new Set(['bold','italic','underlined','strikethrough','obfuscated','interpret']);
function signComponent(line){
 if(typeof line==='string'){
  try{const parsed=JSON.parse(line);if(typeof parsed==='string'||parsed&&typeof parsed==='object')return line;}catch{}
  return JSON.stringify({text:line});
 }
 return JSON.stringify(line,(key,value)=>styleFlags.has(key)&&typeof value==='number'?!!value:value);
}

export function templateDetails(compounds,dataVersion){
 const version=Number.isSafeInteger(dataVersion)&&dataVersion>=0?dataVersion:1343;
 function item(stack){
  if(!stack||stack.id===undefined||stack.id==='minecraft:air'||stack.id===0||!(Number(stack.count??stack.Count??1)>0))return undefined;
  const original=compounds.get(stack);
  if(!original)throw Error('模板物品缺少 NBT');
  const header=Buffer.from([10,0,0,3,0,11,...Buffer.from('DataVersion'),0,0,0,0]);
  header.writeInt32BE(version,header.length-4);
  return {item:namespaced(stack.id)||String(stack.id),nbt:gzipSync(Buffer.concat([header,original])).toString('base64')};
 }
 return {
  block(record,state){
   const name=state?.split('[')[0];
   const raw=record.Data??record;
   const id=namespaced(record.Id??raw.id);
   if(id&&name?.includes(':')&&!name.startsWith('minecraft:')&&name.split(':')[0]===id.split(':')[0]){
    const appearance=blockEntityAppearance({...raw,id});
    return appearance?{appearance}:undefined;
   }
   if(/^minecraft:(?:chest|trapped_chest)$/.test(name)&&['minecraft:chest','minecraft:Chest','minecraft:trapped_chest'].includes(id)){
    const items=(raw.Items??[]).flatMap(stack=>{
     const value=item(stack);
     if(!value)return [];
     if(!Number.isInteger(stack.Slot)||stack.Slot<0||stack.Slot>=27)throw Error('模板箱子物品槽无效');
     return [{slot:stack.Slot,...value}];
    });
    if(new Set(items.map(entry=>entry.slot)).size!==items.length)throw Error('模板箱子存在重复物品槽');
    return {appearance:blockEntityAppearance({...raw,id:name}),payload:{template_items:items}};
   }
   if(/^minecraft:[a-z0-9_]+_sign$/.test(name)&&['minecraft:sign','minecraft:Sign','minecraft:hanging_sign'].includes(id)){
    const side=data=>{
     const color=String(data?.color??'black').toUpperCase();
     const lines=Array.from({length:4},(_,i)=>{
      return signComponent(data?.messages?.[i]??'');
     });
     return {lines,color,glowing:!!data?.has_glowing_text};
    };
    const sign={...raw,id:name.includes('hanging_sign')?'minecraft:hanging_sign':'minecraft:sign'};
    return {appearance:blockEntityAppearance(sign),payload:{template_sign:{waxed:!!raw.is_waxed,
     FRONT:side(raw.front_text??{messages:[raw.Text1,raw.Text2,raw.Text3,raw.Text4],color:raw.Color,has_glowing_text:raw.GlowingText}),
     BACK:side(raw.back_text)}}};
   }
   return undefined;
  },
  stand(record,position){
   const raw=record.Data??record;
   if(!['minecraft:armor_stand','minecraft:ArmorStand'].includes(namespaced(record.Id??raw.id)))return undefined;
   if(!vector(position,3))throw Error('模板盔甲架坐标无效');
   const equipment={};
   function equip(stack,slot){const value=item(stack);if(value)equipment[slot]=value;}
   (raw.ArmorItems??[]).forEach((stack,i)=>{if(armorSlots[i])equip(stack,armorSlots[i]);});
   (raw.HandItems??[]).forEach((stack,i)=>{if(handSlots[i])equip(stack,handSlots[i]);});
   (raw.Equipment??[]).forEach((stack,i)=>{const slot=['mainhand',...armorSlots][i];if(slot)equip(stack,slot);});
   for(const [slot,stack] of Object.entries(raw.equipment??{}))if([...armorSlots,...handSlots].includes(slot))equip(stack,slot);
   return {type:'minecraft:armor_stand',position,rotation:vector(raw.Rotation,2)?raw.Rotation:[0,0],
    small:!!raw.Small,arms:!!raw.ShowArms,no_base:!!raw.NoBasePlate,marker:!!raw.Marker,invisible:!!raw.Invisible,
    no_gravity:!!raw.NoGravity,pose:Object.fromEntries(poseParts.filter(key=>vector(raw.Pose?.[key],3)).map(key=>[key,raw.Pose[key]])),equipment};
  }
 };
}

export function standPreview({equipment,...stand}){
 return {...stand,equipment:Object.fromEntries(Object.entries(equipment).map(([slot,stack])=>[slot,stack.item]))};
}
