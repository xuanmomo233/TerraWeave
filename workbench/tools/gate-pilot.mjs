// 独立的西式城门样本。承重墙、券洞和折返交通均以局部坐标放样。
const air=/^minecraft:(air|cave_air|void_air)$/;
const walkable=new Set(['minecraft:stone_bricks','minecraft:polished_andesite','minecraft:smooth_stone']);
const dirs=['north','east','south','west'];
const key=p=>p.join(',');

export function gateFrame([ox,oy,oz],turn=0){
 if(!Number.isInteger(turn)||turn<0||turn>3)throw Error('方向必须为 0 至 3 个顺时针直角');
 return {
  point([x,y,z]){
   const [u,w]=[[x,z],[-z,x],[-x,-z],[z,-x]][turn];
   return [ox+u,oy+y,oz+w];
  },
  facing:dir=>dirs[(dirs.indexOf(dir)+turn)%4]
 };
}

const doorway=Array.from({length:7},(_,i)=>[0,0,i-3]);
const circulation=[
 [1,0,3],[2,0,3],[3,0,3],[3,1,2,'north'],[3,2,1,'north'],[3,3,0,'north'],
 [3,3,-1],[4,3,-1],[4,4,0,'south'],[4,5,1,'south'],[4,6,2,'south'],
 [4,6,3],[3,6,3],[2,6,3],[2,6,2],[1,6,2],[0,6,2],
];

export function generateGate(design,ground){
 const frame=gateFrame(design.origin,design.turn);
 const blocks=new Map();
 const put=(p,state)=>{
  const [x,y,z]=frame.point(p);
  blocks.set(key([x,y,z]),{x,y,z,state:`minecraft:${state}`});
 };
 const stair=dir=>`stone_brick_stairs[facing=${frame.facing(dir)},half=bottom,shape=straight,waterlogged=false]`;
 for(let z=-3;z<=3;z++)for(let x=-5;x<=5;x++){
  const [wx,oy,wz]=frame.point([x,0,z]);
  const surface=ground(wx,wz);
  if(!Number.isInteger(surface)||surface>=oy||oy-surface>8)throw Error(`台基标高不适合 ${wx},${wz}`);
  for(let y=surface+1-oy;y<0;y++)put([x,y,z],'andesite');
  put([x,0,z],Math.abs(x)<=1?'polished_andesite':'stone_bricks');
 }
 const reserved=new Set(circulation.flatMap(([x,y,z])=>[[x,y,z],[x,y+1,z],[x,y+2,z]].map(key)));
 for(let z=-3;z<=3;z++)for(let x=-5;x<=5;x++)for(let y=1;y<=6;y++){
  if(reserved.has(key([x,y,z])))continue;
  if(Math.abs(x)<=1&&y<=4){
   if(y===4&&x)put([x,y,z],stair(x<0?'west':'east').replace('half=bottom','half=top'));
   continue;
  }
  if(x===-4&&Math.abs(z)>=2&&(y===3||y===4)){
   const connectsTo=design.turn%2?'east=false,north=true,south=true,west=false':'east=true,north=false,south=false,west=true';
   if(Math.abs(z)===3)put([x,y,z],`iron_bars[${connectsTo},waterlogged=false]`);
   continue;
  }
  const outer=Math.abs(x)===5||Math.abs(z)===3;
  const wall=x<=-2||x===2||x===5||(Math.abs(z)===3&&x>=3);
  if(y!==6&&y<5&&!wall&&!outer)continue;
  // 损伤绕过同一个外墙角，两侧保持连续的砌缝。
  const chippedCorner=x===-5&&y===2&&(z===-3||z===-2);
  const material=y===1&&outer?'polished_andesite':y===5&&x===0&&outer?'smooth_stone':
   chippedCorner?'cracked_stone_bricks':'stone_bricks';
  put([x,y,z],material);
 }
 for(const [x,y,z,dir] of circulation)put([x,y,z],dir?stair(dir):'stone_bricks');
 // 外露的上层折返平台有压边，不在踏步的出口上放栏杆。
 for(let x=-5;x<=5;x++)for(const z of [-3,3]){
  if(Math.abs(x)<=4)put([x,5,Math.sign(z)*4],'polished_andesite_slab[type=top,waterlogged=false]');
  if(z===3&&x>=2&&x<=4){put([x,6,4],'stone_bricks');put([x,7,4],'stone_bricks');continue;}
  put([x,7,z],'stone_bricks');
  if(x%2!==0)put([x,8,z],'stone_bricks');
 }
 for(const x of [-5,5])for(let z=-2;z<=2;z++){
  put([x,7,z],'stone_bricks');
  if(z%2!==0)put([x,8,z],'stone_bricks');
 }
 return blocks;
}

export function inspectGate(design,read){
 const {point,facing}=gateFrame(design.origin,design.turn);
 const findings=[];
 const check=(kind,local,expected,pass)=>{
  const coordinate=point(local),state=read(coordinate);
  findings.push({kind,coordinate,expected,state,status:state===undefined?'unknown':pass(state)?'pass':'fail'});
 };
 for(const [_,y,z] of doorway)for(let x=-1;x<=1;x++){
  check('gate_floor',[x,y,z],'连续坚实的门洞踏面',s=>walkable.has(s));
  for(let dy=1;dy<=3;dy++)check('gate_clearance',[x,y+dy,z],'三格门洞净高',s=>air.test(s));
 }
 for(const [x,y,z,dir] of circulation){
  check(dir?'stair_state':'walkway',[x,y,z],dir?`${facing(dir)} 向上直跑`:'连续的登临平台',s=>{
   if(!dir)return walkable.has(s);
   const properties=s.match(/^minecraft:stone_brick_stairs\[(.+)\]$/)?.[1].split(',')??[];
   return [`facing=${facing(dir)}`,'half=bottom','shape=straight','waterlogged=false'].every(p=>properties.includes(p));
  });
  for(let dy=1;dy<=2;dy++)check('walkway_clearance',[x,y+dy,z],'楼梯及上层通道两格净空',s=>air.test(s));
 }
 return findings;
}
