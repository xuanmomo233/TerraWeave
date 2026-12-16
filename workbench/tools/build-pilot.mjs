// 小型中式重檐试段。用相对坐标构造，每个构件保留独立的改动归属。
const slab = (name, type = 'bottom') => `${name}[type=${type},waterlogged=false]`;
const log = (name, axis) => `stripped_${name}_log[axis=${axis}]`;
const key = (x,y,z) => `${x},${y},${z}`;
const air = 'minecraft:air';
const groups = ['base','frame','lower','upper','approach'];

export function generateSection({origin, lowerEaveLift = 0}, ground, previous) {
 const [ox,oy,oz] = origin;
 if (!Number.isInteger(lowerEaveLift) || lowerEaveLift < 0 || lowerEaveLift > 1) throw Error('下檐调高范围是 0 至 1 格');
 const parts = {};
 const checks = [];
 const at = (x,y,z) => [ox+x,oy+y,oz+z];
 const put = (part,x,y,z,state) => {
  const [a,b,c] = at(x,y,z);
  parts[part].set(key(a,b,c),{x:a,y:b,z:c,state:`minecraft:${state}`});
 };
 const support = (x,y,z) => checks.push({kind:'support',a:at(x,y-1,z),b:at(x,y,z)});
 const wall = (part,x,y,z,axis,wood = 'spruce') => put(part,x,y,z,log(wood,axis));
 const build = (part,generate) => {
  if (previous && part !== 'lower') {parts[part] = previous.parts[part];return;}
  parts[part] = new Map();
  generate();
 };
 build('base',()=>{
  for(let z=-4;z<=4;z++)for(let x=-5;x<=5;x++){
   const bottom = ground(ox+x,oz+z)-oy;
   if (!Number.isInteger(bottom)||bottom>=0||bottom < -8) throw Error(`台基接地无效 ${ox+x},${oz+z}`);
   for(let y=bottom+1;y<0;y++) put('base',x,y,z,y===-1?'stone_bricks':'andesite');
   put('base',x,0,z,Math.abs(x)===5||Math.abs(z)===4?'stone_bricks':'polished_andesite');
  }
 });
 build('frame',()=>{
  for(const x of [-4,4,-2,2])for(const z of (Math.abs(x)===4?[-3,3]:[-2,2])){
   put('frame',x,1,z,'smooth_stone');
   const top=Math.abs(x)===4?5:12;
   for(let y=2;y<=top;y++)wall('frame',x,y,z,'y','mangrove');
  }
  for(let x=-4;x<=4;x++)for(const z of [-3,3])wall('frame',x,6,z,'x');
  for(let z=-2;z<=2;z++)for(const x of [-4,4])wall('frame',x,6,z,'z');
  for(let z=-2;z<=2;z++)for(let x=-2;x<=2;x++){
   if(Math.abs(x)===2&&Math.abs(z)===2)continue;
   put('frame',x,10,z,'spruce_planks');
   if(Math.abs(x)===2||Math.abs(z)===2){
    put('frame',x,11,z,'brown_terracotta');
    put('frame',x,12,z,'brown_stained_glass');
   }
  }
  for(let x=-2;x<=2;x++)for(const z of [-2,2])wall('frame',x,13,z,'x');
  for(let z=-1;z<=1;z++)for(const x of [-2,2])wall('frame',x,13,z,'z');
 });

 function roof(part,rx,rz,base,slope,closed) {
  const occupied = (x,z) => Math.abs(x)<=rx&&Math.abs(z)<=rz&&(closed||Math.abs(x)>2||Math.abs(z)>2);
  const surface = (x,z) => {
   const dx=rx-Math.abs(x),dz=rz-Math.abs(z);
   return base*2+slope[Math.min(dx,dz)]+(dx===0&&dz===0?1:0);
  };
  for(let z=-rz;z<=rz;z++)for(let x=-rx;x<=rx;x++){
   if(!occupied(x,z))continue;
   const top=surface(x,z);
   const neighbors=[[x-1,z],[x+1,z],[x,z-1],[x,z+1]].filter(([nx,nz])=>occupied(nx,nz));
   const bottom=Math.floor(Math.min(top-1,...neighbors.map(([nx,nz])=>surface(nx,nz)-1))/2);
   const hip=rx-Math.abs(x)===rz-Math.abs(z);
   for(let y=bottom;2*y<top;y++){
    put(part,x,y,z,slab(hip?'polished_deepslate_slab':'deepslate_tile_slab',2*y+1===top?'bottom':'double'));
   }
   const rafter = closed ? (Math.abs(x)===2 || Math.abs(z)===2) : (Math.abs(x)===4 || Math.abs(z)===3);
   if(rafter){
    const beamY=closed?14:7;
    wall(part,x,beamY,z,Math.abs(x)*rz>Math.abs(z)*rx?'x':'z');
    const onPost=closed?Math.abs(x)===2&&Math.abs(z)===2:Math.abs(x)===4&&Math.abs(z)===3;
    if(onPost)for(let y=beamY+1;y<bottom;y++)put(part,x,y,z,'dark_oak_planks');
   }
  }
  const axis=closed?2:4,depth=closed?2:3,beamY=closed?14:7;
  for(const sx of [-1,1])for(const sz of [-1,1]){
   for(let dx=1;dx<=rx-axis;dx++){
    const dz=Math.min(dx,rz-depth);
    wall(part,sx*(axis+dx),beamY,sz*(depth+dz-1),'x');
    if(dx===rx-axis)put(part,sx*(axis+dx),beamY,sz*(depth+dz),slab('spruce_slab','top'));
    else wall(part,sx*(axis+dx),beamY,sz*(depth+dz),'z');
   }
  }
 }
 build('lower',()=>roof('lower',7,6,9+lowerEaveLift,[0,1,2,4,6],false));
 build('upper',()=>{
  roof('upper',5,4,16,[0,1,2,4,6],true);
  for(let x=-1;x<=1;x++) put('upper',x,19,0,slab('polished_deepslate_slab'));
 });
 build('approach',()=>{
  for(let z=5;z<=7;z++)for(let x=-1;x<=1;x++){
   const grade=ground(ox+x,oz+z)-oy;
   const topCell=z===5?0:-1;
   if(!Number.isInteger(grade)||grade>=topCell||grade<topCell-7)throw Error('入口天然标高与试段不匹配');
   for(let y=grade+1;y<topCell;y++) put('approach',x,y,z,'andesite');
   if(z===5) put('approach',x,0,z,slab('stone_brick_slab'));
   if(z===6) put('approach',x,-1,z,'stone_bricks');
   if(z===7) put('approach',x,-1,z,'stone_brick_stairs[facing=north,half=bottom,shape=straight,waterlogged=false]');
  }
  for(let z=8;z<=12;z++){
   const grade=ground(ox,oz+z)-oy, stepY=6-z;
   if(!Number.isInteger(grade)||grade>=stepY)break;
   for(let y=grade+1;y<stepY;y++)put('approach',0,y,z,'andesite');
   put('approach',0,stepY,z,'stone_brick_stairs[facing=north,half=bottom,shape=straight,waterlogged=false]');
  }
 });
 support(4,1,3);support(4,6,3);support(4,7,3);support(2,13,2);support(2,14,2);
 checks.push({kind:'half_step',a:at(0,0,5),b:at(0,0,4)},{kind:'half_step',a:at(0,-1,6),b:at(0,0,5)});
 const cells=new Map();
 for(const part of groups)for(const [cell,block] of parts[part]){
  if(cells.has(cell))throw Error(`构件占用冲突 ${cell}`);
  cells.set(cell,block);
 }
 return {origin,parts,cells,checks,rebuilt:previous?['lower']:groups};
}

export function sectionPatch(before,after) {
 const updates=[];
 for(const [k,b] of after.cells)if(before.cells.get(k)?.state!==b.state)updates.push(b);
 for(const [k,b] of before.cells)if(!after.cells.has(k))updates.push({...b,state:air});
 return updates;
}

// 针对试段的设计约束读取目标状态。未知值单独上报。
export function reviewSection({origin},read) {
 const [ox,oy,oz]=origin;
 const report=[];
 const check=(kind,x,y,z,expected,matches)=>{
  const coordinate=[ox+x,oy+y,oz+z];
  const state=read(coordinate);
  report.push({kind,coordinate,state,expected,status:state===undefined?'unknown':matches(state)?'pass':'fail'});
 };
 for(let x=-1;x<=1;x++){
  check('stairs',x,-1,7,'朝北、下半部、直跑',s=>s.startsWith('minecraft:stone_brick_stairs[')&&['facing=north','half=bottom','shape=straight'].every(property=>s.slice(s.indexOf('[')+1,-1).split(',').includes(property)));
  for(let z=3;z<=7;z++)for(let y=1;y<=2;y++)check('headroom',x,y,z,'空气',s=>/^minecraft:(?:air|cave_air|void_air)$/.test(s));
 }
 for(let x=-1;x<=1;x++)for(let z=-1;z<=1;z++)check('roof_clearance',x,11,z,'上层窗间净空',s=>/^minecraft:(?:air|cave_air|void_air)$/.test(s));
 return report;
}
