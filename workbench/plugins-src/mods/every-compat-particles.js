export function emitterKind(state){
 const campfire=/^everycomp:bc\/[^/]+\/[^[]+?_(soul_campfire|campfire)(?:\[|$)/.exec(state??'')?.[1];
 if(campfire)return /(?:\[|,)lit=true(?:,|\])/.test(state)?campfire:null;
 const torch=/^everycomp:mbt\/[^/]+\/[^[]+?_(?:log|planks)_(redstone_|soul_)?(?:wall_)?torch(?:\[|$)/.exec(state??'');
 if(torch)return torch[1]==='redstone_'?(!state.includes('lit=false')?'redstone_torch':null):torch[1]==='soul_'?'soul_torch':'torch';

 return null;
}
