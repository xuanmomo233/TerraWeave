import {modAdapter} from '../mod-render-adapters.js';

export function usesConnectingNeighbors(state){
 return modAdapter(state)?.connectingNeighbors?.(state)??false;
}

// Layout is x-fastest, then z, then y. Include the center for predicates with offsets.
export function connectingNeighbors(get,x,y,z){
 const states=[];
 for(let dy=-1;dy<=1;dy++)for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++)
  states.push(get(x+dx,y+dy,z+dz)??null);
 return states;
}
