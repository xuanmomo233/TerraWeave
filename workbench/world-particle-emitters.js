import {modAdapter} from './mod-render-adapters.js';

export function emitterKind(state){
 if(state&&!state.startsWith('minecraft:'))return modAdapter(state)?.emitterKind?.(state)??null;
 const name=/^minecraft:([a-z_]+)(?:\[|$)/.exec(state??'')?.[1];
 if(name==='torch'||name==='wall_torch')return 'torch';
 if(name==='soul_torch'||name==='soul_wall_torch')return 'soul_torch';
 if((name==='redstone_torch'||name==='redstone_wall_torch')&&!state.includes('lit=false'))return 'redstone_torch';
 if((name==='campfire'||name==='soul_campfire')&&state.includes('lit=true'))return name;
 if(name==='bubble_column'||name==='fire'||name==='soul_fire')return name;
 return null;
}
