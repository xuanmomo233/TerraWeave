import {celestial} from './scene-lighting.js';

const kernel=[0,1,4,6,4,1,0];
const indexedChunks=new WeakMap();
const decodedEffects=new WeakMap();
const clamp=value=>Math.max(0,Math.min(1,value));
const mix=(a,b,t)=>a+(b-a)*t;
const rgb=packed=>[packed>>16&255,packed>>8&255,packed&255].map(channel=>channel/255);

function sourceFor(world){
 if(!indexedChunks.has(world))indexedChunks.set(world,new Map(world.chunks.map(chunk=>[
  `${chunk.x},${chunk.z}`,new Map(chunk.sections.map(section=>[section.y,section.biomes]))
 ])));
 return indexedChunks.get(world);
}
function effectsAt(chunks,registry,x,y,z){
 const section=chunks.get(`${Math.floor(x/4)},${Math.floor(z/4)}`)?.get(Math.floor(y/4));
 return registry[section?.[((y&3)*4+(z&3))*4+(x&3)]]??registry['minecraft:plains'];
}
const scramble=(seed,salt)=>BigInt.asIntN(64,seed*(seed*6364136223846793005n+1442695040888963407n)+salt);
const jitter=seed=>(Number((seed>>24n)&1023n)/1024-.5)*.9;
export function legacyBiomeEffect(world,eye){
 const registry=world.biome_effects;
 if(!registry?.['minecraft:plains'])return null;
 const chunks=sourceFor(world),blocks=eye.map(Math.floor);
 if(!world.biome_zoom_seed)return effectsAt(chunks,registry,...blocks.map(n=>Math.floor(n/4)));
 const seed=BigInt(world.biome_zoom_seed),base=blocks.map(n=>Math.floor((n-2)/4)),part=blocks.map(n=>((n-2)&3)/4);
 let winner=base,distance=Infinity;
 for(let i=0;i<8;i++){
  const offsets=[i>>2&1,i>>1&1,i&1],node=base.map((n,axis)=>n+offsets[axis]);
  let s=seed;
  for(const n of [...node,...node])s=scramble(s,BigInt(n));
  const dx=part[0]-offsets[0]+jitter(s);
  s=scramble(s,seed);
  const dy=part[1]-offsets[1]+jitter(s);
  s=scramble(s,seed);
  const dz=part[2]-offsets[2]+jitter(s),candidate=dx*dx+dy*dy+dz*dz;
  if(candidate<distance){distance=candidate;winner=node;}
 }
 return effectsAt(chunks,registry,...winner);
}

export class LegacyFluidFog{
 clone(){return Object.assign(new LegacyFluidFog(),this);}
 color(world,medium,y,minY,color,now){
  if(medium!==1||this.world!==world){this.water=null;this.world=world;}
  if(medium===2)return [.6,.1,0];
  if(medium===3)return [.623,.734,.785];
  if(medium!==1)return null;
  const target=rgb(color??0x050533);
  if(!this.water)this.water={from:target,to:target,start:now,entered:now,color};
  const state=this.water,t=clamp((now-state.start)/5000);
  const blended=state.from.map((channel,index)=>mix(channel,state.to[index],t));
  if(state.color!==color)this.water={from:blended.map(channel=>Math.floor(channel*255)/255),to:target,start:now,entered:state.entered,color};
  const depth=clamp((y-(minY??-64))/32)**2;
  const ticks=Math.max(0,(now-state.entered)/50),vision=clamp(ticks/100)*.6+clamp((ticks-100)/500)*.4;
  const peak=Math.max(...blended)*depth;
  const gain=peak>0?mix(1,1/peak,vision):1;
  return blended.map(channel=>channel*depth*gain);
 }
}
function sampleColors(world,eye){
 const registry=world.biome_effects,chunks=sourceFor(world);
 const coords=eye.map(coordinate=>(coordinate-2)*.25),bases=coords.map(Math.floor);
 const weights=coords.map((coordinate,axis)=>kernel.slice(0,6).map((value,index)=>mix(kernel[index+1],value,coordinate-bases[axis])));
 const fog=[0,0,0],sky=[0,0,0];
 let total=0;
 for(let x=0;x<6;x++)for(let y=0;y<6;y++)for(let z=0;z<6;z++){
  const weight=weights[0][x]*weights[1][y]*weights[2][z];
  if(!weight)continue;
  const effects=effectsAt(chunks,registry,bases[0]+x-2,bases[1]+y-2,bases[2]+z-2);
  if(!decodedEffects.has(effects))decodedEffects.set(effects,{fog:rgb(effects.fog),sky:rgb(effects.sky)});
  const {fog:fogRgb,sky:skyRgb}=decodedEffects.get(effects);
  for(let channel=0;channel<3;channel++){
   fog[channel]+=fogRgb[channel]*weight;sky[channel]+=skyRgb[channel]*weight;
  }
  total+=weight;
 }
 return {fog:fog.map(value=>value/total),sky:sky.map(value=>value/total)};
}
function desaturateSky(color,level,brightness){
 const gray=(color[0]*.3+color[1]*.59+color[2]*.11)*brightness;
 return color.map(channel=>mix(channel,gray,level*.75));
}

// Java 1.20.1 Overworld: sample the saved biome palette in quart coordinates,
// then evaluate the air fog and sky color for the requested camera and clock.
export function legacyOverworldAtmosphere(world,eye,forwardX,dayTime,nightVision,renderDistance=12){
 if(!world.biome_effects?.['minecraft:plains'])return null;
 const sun=celestial(dayTime),daylight=clamp(2*sun.y+.5);
 const {fog,sky}=sampleColors(world,eye);
 const rain=world.raining?1:0,thunder=rain&&world.thundering?1:0;
 let skyColor=sky.map(channel=>channel*daylight);
 if(rain)skyColor=desaturateSky(skyColor,rain,.6);
 if(thunder)skyColor=desaturateSky(skyColor,thunder,.2);
 let fogColor=fog.map((channel,i)=>channel*mix(i===2?.09:.06,1,daylight));
 if(renderDistance>=4&&Math.abs(sun.y)<=.4){
  const looking=Math.max(0,forwardX*Math.sign(sun.x));
  const phase=sun.y/.8+.5,alpha=(.01+Math.sin(phase*Math.PI)*.99)**2*looking;
  const sunrise=[.7+phase*.3,.2+phase*phase*.7,.2];
  fogColor=fogColor.map((channel,i)=>mix(channel,sunrise[i],alpha));
 }
 const skyMix=1-(.25+.75*renderDistance/32)**.25;
 const altitude=clamp((eye[1]-(world.min_y??-64))/32)**2;
 fogColor=fogColor.map((channel,i)=>mix(channel,skyColor[i],skyMix)*(1-rain*(i===2?.4:.5))*(1-thunder*.5)*altitude);
 const peak=Math.max(...fogColor);
 if(nightVision&&peak>0&&peak<1)fogColor=fogColor.map(channel=>channel/peak);
 const effects=effectsAt(sourceFor(world),world.biome_effects,...eye.map(coordinate=>Math.floor(coordinate/4)));
 return {sky:skyColor,fog:fogColor,temperature:effects.temperature};
}
