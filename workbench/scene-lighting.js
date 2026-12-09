import {Color,Vector3} from 'three';

export const noon=6000;
const lightKey='terraweave-preview-lighting';
const hours=24000;
const dawn=new Color('#e0a680'),day=new Color('#b8d4ed'),night=new Color('#101a35'),edit=new Color('#14171c');
const twilightLight=new Color('#ffb186'),white=new Color('#ffffff'),moon=new Color('#a1beff');
const groundNight=new Color('#455577'),groundDay=new Color('#7a8390');
const dimensions={
 'minecraft:the_nether':{sky:0x240f12,light:0xffd0b2,ground:0x795651,fill:.86},
 'minecraft:the_end':{sky:0x17121e,light:0xe0d9f2,ground:0x777080,fill:1.05}
};

export function validDayTime(time){return Number.isInteger(time)&&time>=0&&time<hours;}
export function effectiveDayTime(saved,manual){return validDayTime(manual)?manual:validDayTime(saved)?saved:noon;}
export function previewLightingMode({low_power,pack}){
 return low_power?'baked':pack?'pack':'workbench';
}
export function changePreviewLighting(previous,changes){
 return {...previous,...changes,low_power:changes.low_power??(Object.hasOwn(changes,'pack')?false:previous.low_power)};
}
export function readPreviewLighting(storage,projectKey){
 try{
  const scoped=projectKey?storage.getItem(lightKey+'.'+projectKey):null;
  const pref=JSON.parse(scoped??storage.getItem(lightKey));
  return {manual:validDayTime(pref?.manual)?pref.manual:null,pack:pref?.pack!==false,night_vision:pref?.night_vision===true,low_power:pref?.low_power===true};
 }catch{return {manual:null,pack:true,night_vision:false,low_power:false};}
}
export function savePreviewLighting(storage,preview,projectKey){
 try{storage.setItem(projectKey?lightKey+'.'+projectKey:lightKey,JSON.stringify(preview));}catch{}
}
export function clockLabel(ticks){
 const minutes=(Math.floor(ticks*1440/hours)+360)%1440;
 return `${String(Math.floor(minutes/60)).padStart(2,'0')}:${String(minutes%60).padStart(2,'0')}`;
}
export function celestial(dayTime,tilt=0){
 const phase=((dayTime/hours-.25)%1+1)%1;
 const smooth=.5-.5*Math.cos(phase*Math.PI);
 const angle=(phase*2+smooth)/3*Math.PI*2;
 return new Vector3(-Math.sin(angle),Math.cos(angle),0).applyAxisAngle(new Vector3(1,0,0),tilt*Math.PI/180);
}
function smoothRange(min,max,value){
 const t=Math.min(1,Math.max(0,(value-min)/(max-min)));
 return t*t*(3-2*t);
}
export function nightVisionFill(rgb,strength,minecraft='1.20.1'){
 const peak=Math.max(...rgb),modern=Number(minecraft.split('.')[0])>=26;
 // The workbench's hemispheric light uses a neutral floor for the modern ambient response.
 if(modern)return rgb.map(channel=>channel+(Math.max(channel,.9)-channel)*strength);
 if(peak<=0||peak>=1)return rgb.slice();
 const gain=1+(1/peak-1)*strength;
 return rgb.map(channel=>channel*gain);
}
function applyVision(hemisphere,strength,minecraft){
 const sample=color=>nightVisionFill([color.r,color.g,color.b].map(channel=>channel*hemisphere.intensity),strength,minecraft);
 const sky=sample(hemisphere.color),ground=sample(hemisphere.groundColor);
 hemisphere.intensity=Math.max(hemisphere.intensity,...sky,...ground);
 const intensity=hemisphere.intensity||1;
 hemisphere.color.setRGB(...sky.map(channel=>channel/intensity));
 hemisphere.groundColor.setRGB(...ground.map(channel=>channel/intensity));
}

export function applySceneLighting(scene,hemisphere,direct,time,displayMode,nightVision=false,dimension,minecraft){
 const fixed=dimensions[dimension];
 if(fixed){
  if(displayMode==='editor')scene.background.copy(edit);
  else scene.background.setHex(fixed.sky);
  hemisphere.color.setHex(fixed.light);
  hemisphere.groundColor.setHex(fixed.ground);
  hemisphere.intensity=fixed.fill;
  if(nightVision)applyVision(hemisphere,1,minecraft);
  direct.intensity=0;
  return;
 }
 const direction=celestial(time,12),height=direction.y;
 const daylight=smoothRange(-.17,.35,height),twilight=1-smoothRange(.02,.3,Math.abs(height));
 scene.background.copy(night).lerp(day,daylight).lerp(dawn,twilight*.65);
 if(displayMode==='editor')scene.background.copy(edit);
 hemisphere.color.copy(moon).lerp(white,daylight);
 hemisphere.groundColor.copy(groundNight).lerp(groundDay,daylight);
 hemisphere.intensity=(displayMode==='editor'?.58:.28)+daylight*1.55;
 // Apply the version's night-vision response to ambient light before shading materials.
 if(nightVision&&daylight<1)applyVision(hemisphere,1-daylight,minecraft);
 direct.color.copy(height<0?moon:twilightLight).lerp(white,daylight);
 direct.intensity=height<0?.14:1.6*smoothRange(0,.38,height);
 direct.position.copy(direction).multiplyScalar(height<0?-1:1);
}
