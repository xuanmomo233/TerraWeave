export function voxelEditPosition(hit,erase=false,replace=false){
 const point=[...hit.coordinate];
 if(!erase&&!replace&&hit.source!=='construction_grid'){
  const axis=hit.normal.reduce((best,value,i,normal)=>Math.abs(value)>Math.abs(normal[best])?i:best,0);
  point[axis]+=Math.sign(hit.normal[axis]);
 }
 return point;
}

export const voxelBounds=(first,last)=>[
 ...first.map((value,i)=>Math.min(value,last[i])),...first.map((value,i)=>Math.max(value,last[i]))
];

export const inVoxelBounds=(point,bounds)=>!!bounds&&point.every((value,i)=>value>=bounds[i]&&value<=bounds[i+3]);

// Match the maximum size of one edit_draft request and one undo entry.
export const maxVoxelStroke=16384;

export function voxelStrokeNeedsSamples(first,last){
 const screenDistance=Math.hypot(last.clientX-first.clientX,last.clientY-first.clientY);
 return screenDistance>8||screenDistance>1&&!!first.hit&&!!last.hit&&
  first.hit.coordinate.some((value,axis)=>Math.abs(last.hit.coordinate[axis]-value)>1);
}
