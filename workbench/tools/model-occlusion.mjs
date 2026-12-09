export function canOccludeBlock(id){
 return !id.includes(':')&&!/glass|leaves|ice|slime|honey|spawner|barrier|light|water|lava|powder_snow/.test(id);
}

export function hasFullCube(model){
 return !!model.elements?.some(element=>!element.rotation&&element.from.every(n=>n===0)&&
  element.to.every(n=>n===16)&&Object.keys(element.faces).length===6);
}
