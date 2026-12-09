const defaultPalette={foundation:'minecraft:cobblestone',wall:'minecraft:stone_bricks',pier:'minecraft:polished_andesite',coping:'minecraft:stone_bricks'};
export const wallFields={
 height:{type:'integer',label:'墙身高度',min:5,max:16,default:7},
 tower_spacing:{type:'integer',label:'塔墩间距',min:10,max:64,default:18},
 trial_length:{type:'integer',label:'试段长度（0 为全线）',min:0,max:192,default:0},
 gate_at:{type:'integer',label:'门洞距起点（-1 自动）',min:-1,max:511,default:-1},
};

function routeCells(points,limit){
 const cells=[];
 const append=(x,z)=>{
  if(cells.length>=limit)throw Error('路线太长，请拆成独立规划');
  cells.push({x,z});
 };
 let [x,z]=points[0].map(Math.floor);
 append(x,z);
 for(const point of points.slice(1)){
  const [endX,endZ]=point.map(Math.floor);
  const dx=Math.abs(endX-x),dz=Math.abs(endZ-z),sx=Math.sign(endX-x),sz=Math.sign(endZ-z);
  let ix=0,iz=0;
  while(ix<dx||iz<dz){
   if(iz>=dz||ix<dx&&(ix+.5)*dz<=(iz+.5)*dx){x+=sx;ix++;}
   else{z+=sz;iz++;}
   append(x,z);
  }
 }
 return cells;
}

export function generateWall({plan,plans,settings,surface,palette=defaultPalette}){
 if(plan.type!=='route')throw Error('请先建立并选中城墙路线规划');
 const route=routeCells(plan.points,512);
 if(route.length<7||new Set(route.map(({x,z})=>x+','+z)).size!==route.length)
  throw Error('墙线至少需要 7 格，且不得回穿自身');
 const cells=settings.trial_length?route.slice(0,Math.max(7,settings.trial_length)):route;
 const key=({x,z})=>x+','+z;
 const positions=new Map(cells.map((cell,i)=>[key(cell),i]));
 const blocked=[];
 const roadHits=new Set();
 for(const road of plans.filter(p=>p.id!==plan.id&&p.type==='route')){
  for(const [i,end] of road.points.slice(1).entries()){
   const [x,z]=road.points[i],dx=end[0]-x,dz=end[1]-z,distance=dx*dx+dz*dz;
   if(!distance)continue;
   const radius=Math.max(.7,(road.width??1)/2);
   for(const [index,cell] of cells.entries()){
    const t=((cell.x-x)*dx+(cell.z-z)*dz)/distance;
    if(t>=0&&t<=1&&Math.hypot(cell.x-x-t*dx,cell.z-z-t*dz)<=radius)roadHits.add(index);
   }
  }
 }
 const crosses=[...roadHits].sort((a,b)=>a-b);
 const middle=crosses.length?Math.round((crosses[0]+crosses.at(-1))/2):Math.floor(cells.length/2);
 const halfGate=crosses.length?Math.min(3,Math.max(1,middle-crosses[0],crosses.at(-1)-middle)):1;
 const margin=halfGate+2;
 const straight=i=>i>=margin&&i+margin<cells.length&&(
  cells[i+margin].x===cells[i-margin].x&&Math.abs(cells[i+margin].z-cells[i-margin].z)===2*margin||
  cells[i+margin].z===cells[i-margin].z&&Math.abs(cells[i+margin].x-cells[i-margin].x)===2*margin);
 function gateSurface(i){
  const before=cells[i-1],after=cells[i+1];
  const dx=(after.x-before.x)/2,dz=(after.z-before.z)/2;
  return cells.slice(i-halfGate,i+halfGate+1).flatMap(({x,z})=>
   [-1,0,1].map(side=>surface(x-dz*side,z+dx*side)?.y));
 }
 const possible=cells.map((_,i)=>i).filter(straight).sort((a,b)=>Math.abs(a-middle)-Math.abs(b-middle));
 const auto=possible.find(i=>{
  if(crosses.some(c=>Math.abs(c-i)>halfGate))return false;
  const levels=gateSurface(i);
  return levels.every(Number.isInteger)&&Math.max(...levels)-Math.min(...levels)<=1;
 })??(crosses.length?possible[0]:undefined);
 const gate=settings.gate_at<0?auto:settings.gate_at;
 if(gate!==undefined&&!straight(gate))throw Error('门洞中心需要位于至少 '+(2*margin+1)+' 格长的直墙段上');
 const inGate=i=>gate!==undefined&&Math.abs(i-gate)<=halfGate;
 for(const i of crosses)if(!inGate(i))blocked.push({coordinate:[cells[i].x,null,cells[i].z],reason:'road_crossing'});

 const grounds=new Map();
 function ground(x,z){
  const id=x+','+z;
  if(!grounds.has(id)){
   const value=surface(x,z);
   if(!Number.isInteger(value?.y)||/^(?:minecraft:(?:water|lava|powder_snow)|.*(?:leaves|planks|stairs|slab|bricks|tiles|fence))(?:\[|$)/.test(value.state)){
    blocked.push({coordinate:[x,value?.y??null,z],reason:'unsupported_ground',state:value?.state,wall_side:!positions.has(id)});
    grounds.set(id,null);
   }else grounds.set(id,value.y);
  }
  return grounds.get(id);
 }
 const heights=cells.map(({x,z})=>ground(x,z));
 const width=new Map();
 const placeColumn=(x,z,y,role,gateSill,merlon)=>{
  const id=x+','+z,old=width.get(id);
  if(!old||role>old.role)width.set(id,{x,z,y,role,gateSill,merlon});
 };
 const step=(i)=>({
  dx:cells[Math.min(i+1,cells.length-1)].x-cells[Math.max(0,i-1)].x,
  dz:cells[Math.min(i+1,cells.length-1)].z-cells[Math.max(0,i-1)].z,
 });
 const gateLevels=gate===undefined?[]:gateSurface(gate);
 const gateGround=gateLevels.length&&gateLevels.every(Number.isInteger)?Math.max(...gateLevels):null;
 for(const [i,{x,z}] of cells.entries()){
  const y=heights[i];
  if(y===null)continue;
  const previous=heights[i-1],next=heights[i+1];
  if(previous!==undefined&&previous!==null&&Math.abs(previous-y)>3)
   blocked.push({coordinate:[x,y,z],reason:'steep_step'});
  const pier=!inGate(i)&&(i===0||i===cells.length-1||i%settings.tower_spacing===0||Math.abs(i-gate)===halfGate+1);
  const {dx,dz}=step(i);
  const topGround=Math.max(y,previous??y,next??y);
  placeColumn(x,z,topGround,inGate(i)?3:pier?2:1,gateGround);
  for(const [ox,oz] of [[-Math.sign(dz),Math.sign(dx)],[Math.sign(dz),-Math.sign(dx)]]){
   const xx=x+ox,zz=z+oz;
   if(dx&&dz||positions.has(xx+','+zz))continue;
   placeColumn(xx,zz,topGround,inGate(i)?3:pier?2:1,gateGround,!inGate(i)&&!pier&&i%4<2);
   if(pier){
    const xx2=xx+ox,zz2=zz+oz;
    if(!positions.has(xx2+','+zz2))placeColumn(xx2,zz2,topGround,2,null,i%4<2);
   }
  }
 }
 const blocks=[];
 for(const {x,z,y,role,gateSill,merlon} of width.values()){
  const soil=ground(x,z);
  if(soil===null)continue;
  if(Math.abs(soil-y)>5){blocked.push({coordinate:[x,soil,z],reason:'unsupported_foundation'});continue;}
  if(role===3&&(gateSill===null||soil>gateSill||gateSill-soil>1)){
   blocked.push({coordinate:[x,soil,z],reason:'gate_needs_level_approach'});
   continue;
  }
  const crown=y+settings.height+(role===2?2:0);
  for(let level=soil+1;level<=crown;level++){
   const state=role===3&&level<=gateSill+4?'minecraft:air':
    level<=y+1?palette.foundation:level===crown?palette.coping:role===2?palette.pier:palette.wall;
   blocks.push({x,y:level,z,state});
  }
  if(merlon)blocks.push({x,y:crown+1,z,state:palette.coping});
 }
 const anchor=cells[gate??Math.floor(cells.length/2)];
 return {blocks,blocked,focus:[anchor.x,Math.min(319,Math.max(-64,(ground(anchor.x,anchor.z)??64)+2)),anchor.z],
  summary:{route_cells:cells.length,full_route_cells:route.length,gate:gate===undefined?null:[anchor.x,gateGround,anchor.z],
   gate_width:gate===undefined?0:2*halfGate+1,gate_height:gate===undefined?0:4,road_cells:crosses.length}};
}
