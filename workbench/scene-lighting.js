import {Color,Vector3} from 'three';

export const noon=6000;
const lightKey='terraweave-preview-lighting';
const hours=24000;
const dawn=new Color('#e0a680'),day=new Color('#b8d4ed'),night=new Color('#101a35'),edit=new Color('#14171c');
const twilightLight=new Color('#ffb186'),white=new Color('#ffffff'),moon=new Color('#a1beff');
const groundNight=new Color('#455577'),groundDay=new Color('#7a8390');

export function validDayTime(time){return Number.isInteger(time)&&time>=0&&time<hours;}
export function effectiveDayTime(saved,manual){return validDayTime(manual)?manual:validDayTime(saved)?saved:noon;}
export function readPreviewLighting(storage){
 try{
  const pref=JSON.parse(storage.getItem(lightKey));
  return {manual:validDayTime(pref?.manual)?pref.manual:null,pack:pref?.pack!==false,night_vision:pref?.night_vision===true};
 }catch{return {manual:null,pack:true,night_vision:false};}
}
export function savePreviewLighting(storage,preview){
 try{storage.setItem(lightKey,JSON.stringify(preview));}catch{}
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

export function applySceneLighting(scene,hemisphere,direct,time,displayMode,nightVision=false){
 const direction=celestial(time,12),height=direction.y;
 const daylight=smoothRange(-.17,.35,height),twilight=1-smoothRange(.02,.3,Math.abs(height));
 scene.background.copy(night).lerp(day,daylight).lerp(dawn,twilight*.65);
 if(displayMode==='editor')scene.background.copy(edit);
 hemisphere.color.copy(moon).lerp(white,daylight);
 hemisphere.groundColor.copy(groundNight).lerp(groundDay,daylight);
 hemisphere.intensity=(displayMode==='editor'?.58:.28)+daylight*1.55;
 if(nightVision){
  // This renderer uses hemisphere lighting for terrain. Lift its fill light before shading materials.
  const night=1-daylight;
  hemisphere.color.lerp(white,night);
  hemisphere.groundColor.lerp(white,night*.65);
  hemisphere.intensity+=night*1.25;
 }
 direct.color.copy(height<0?moon:twilightLight).lerp(white,daylight);
 direct.intensity=height<0?.14:1.6*smoothRange(0,.38,height);
 direct.position.copy(direction).multiplyScalar(height<0?-1:1);
}
