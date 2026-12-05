const pane=/^minecraft:(?:glass_pane|[a-z_]+_stained_glass_pane)(?:\[|$)/;
const connects=/^minecraft:(?:glass|tinted_glass|[a-z_]+_stained_glass|iron_bars|[a-z_]+_wall)(?:\[|$)/;
const connectionExceptions=/^minecraft:(?:leaves|[a-z_]+_leaves|barrier|pumpkin|carved_pumpkin|jack_o_lantern|melon|(?:[a-z_]+_)?shulker_box)(?:\[|$)/;
// These indices match faceDirections and the saved-model face mask.
const sides=[['east',0],['north',5],['south',4],['west',1]];

export function isGlassPane(state){return pane.test(state);}

export function paneModelState(state,neighborAt,solidMask){
 const bracket=state.indexOf('[');
 const properties=bracket<0?[]:state.slice(bracket+1,-1).split(',').filter(Boolean);
 const present=new Set(properties.map(property=>property.split('=',1)[0]));
 const inferred=[];
 for(const [direction,face] of sides){
  if(present.has(direction))continue;
  const neighbor=neighborAt(face);
  if(!neighbor)continue;
  if(isGlassPane(neighbor)||connects.test(neighbor)||(solidMask&(1<<face))&&!connectionExceptions.test(neighbor)){
   inferred.push(direction+'=true');
  }
 }
 return inferred.length?`${bracket<0?state:state.slice(0,bracket)}[${[...properties,...inferred].sort().join(',')}]`:state;
}
