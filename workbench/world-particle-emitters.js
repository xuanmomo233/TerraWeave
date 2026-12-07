export function emitterKind(state){
 const campfire=/^everycomp:bc\/[^/]+\/[^[]+?_(soul_campfire|campfire)(?:\[|$)/.exec(state??'')?.[1];
 if(campfire)return /(?:\[|,)lit=true(?:,|\])/.test(state)?campfire:null;
 const torch=/^everycomp:mbt\/[^/]+\/[^[]+?_(?:log|planks)_(redstone_|soul_)?(?:wall_)?torch(?:\[|$)/.exec(state??'');
 if(torch)return torch[1]==='redstone_'?(!state.includes('lit=false')?'redstone_torch':null):torch[1]==='soul_'?'soul_torch':'torch';
 const name=/^minecraft:([a-z_]+)(?:\[|$)/.exec(state??'')?.[1];
 if(name==='torch'||name==='wall_torch')return 'torch';
 if(name==='soul_torch'||name==='soul_wall_torch')return 'soul_torch';
 if((name==='redstone_torch'||name==='redstone_wall_torch')&&!state.includes('lit=false'))return 'redstone_torch';
 if((name==='campfire'||name==='soul_campfire')&&state.includes('lit=true'))return name;
 if(name==='bubble_column'||name==='fire'||name==='soul_fire')return name;
 return null;
}
