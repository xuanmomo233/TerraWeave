import {air} from './design-core.mjs';
import {fullCubeOccluder} from './world-models.mjs';
import {reviewBridgeAxis} from './bridge-axis.mjs';
import {reviewComponents} from './component-review.mjs';

const directions={north:[0,0,-1],east:[1,0,0],south:[0,0,1],west:[-1,0,0]};
const names=Object.keys(directions),opposite=d=>names[(names.indexOf(d)+2)%4];
const move=(p,v)=>p.map((n,i)=>n+v[i]);
const up=[0,1,0],down=[0,-1,0],neighbors=[...Object.values(directions),up,down];
function parse(state){
 const [name,props]=state.replace(/^minecraft:/,'').split('[');
 return {name,props:Object.fromEntries((props??'').replace(']','').split(',').filter(Boolean).map(s=>s.split('=')))};
}
function lightLevel(s){
 if(!s)return 0;
 const {name,props}=s;
 if(props.lit==='false')return 0;
 if(name==='light')return Number(props.level);
 if(/^(torch|wall_torch|end_rod)$/.test(name))return 14;
 if(/^(lantern|glowstone|sea_lantern|shroomlight|lava|jack_o_lantern|campfire|redstone_lamp|.*_froglight)$/.test(name))return 15;
 if(/^soul_(lantern|torch|wall_torch|campfire)$/.test(name))return 10;
 if(/^redstone_(torch|wall_torch)$/.test(name))return 7;
 if(name.endsWith('candle')&&props.lit==='true')return 3*Number(props.candles??1);
 return 0;
}

// Test model contact, not whether Minecraft permits the fence to survive.
// A bottom slab below (or a top slab above) leaves half a block of daylight.
function fenceEndHasGap(block,slabType){
 if(!block)return false;
 return block.air||['water','lava','light','structure_void'].includes(block.name)||
  (block.name.endsWith('_slab')&&block.props.type===slabType);
}

export function reviewDraft(changes,block,version,{walk_start,walk_targets=[],lighting=true,bridgeAxis,components}={}){
 const byState=new Map();
 function read(p){
  const key=p.join(','),state=changes[key]??block(...p);
  if(!state)return null;
  if(!byState.has(state))byState.set(state,{...parse(state),state,air:air(state),cube:fullCubeOccluder(state,version)});
  return byState.get(state);
 }
 const groups={error:[],unknown:[],warning:[]},counts={error:0,unknown:0,warning:0};
 function report(status,rule,position,message){
  counts[status]++;
  if(groups[status].length<500)groups[status].push({status,rule,position,message});
 }
 const readState=(x,y,z)=>changes[[x,y,z].join(',')]??block(x,y,z);
 const bridge=bridgeAxis&&reviewBridgeAxis(bridgeAxis,readState,report);
 const componentResult=components?.length?reviewComponents(components,readState,report):undefined;
 const affected=new Set(),floors=new Map();
 for(const key of Object.keys(changes)){
  const p=key.split(',').map(Number);
  affected.add(key);
  for(const v of neighbors)affected.add(move(p,v).join(','));
 }
 for(const key of affected){
  const p=key.split(',').map(Number);
  if(p[1]<-64||p[1]>319)continue;
  const s=read(p);
  if(!s){report('unknown','terrain',p,'邻域存档数据未知');continue;}
  const {name,props}=s;
  const neighbor=v=>read(move(p,v));
  function check(v,valid,rule,msg){
   const other=neighbor(v);
   if(!other)report('unknown',rule,p,'相邻方块未知');
   else if(!valid(other))report('error',rule,p,msg);
  }
  if(name.endsWith('_door'))check(props.half==='upper'?down:up,o=>o.name===name&&o.props.half!==props.half&&['facing','hinge','open','powered'].every(k=>props[k]===o.props[k]),'door','门的上下半部缺失或状态不一致');
  if(name.endsWith('_bed')&&directions[props.facing])check(directions[props.part==='foot'?props.facing:opposite(props.facing)],o=>o.name===name&&o.props.part!==props.part&&o.props.facing===props.facing,'bed','床头和床尾未正确配对');
  if(/^(soul_)?lantern$/.test(name)){
   const hanging=props.hanging==='true',other=neighbor(hanging?up:down);
   if(!other)report('unknown','support',p,'灯笼承托位置未知');
   else if(other.air||other.name.endsWith('_slab')&&other.props.type===(hanging?'top':'bottom'))
    report('error','support',p,'灯笼与承托面未接触');
   else if(!other.cube&&!other.name.endsWith('_slab')&&!(hanging&&/^(chain|iron_chain)$/.test(other.name)))
    report('unknown','support',p,'请复核该构件的灯笼承托面');
  }
  if(name.endsWith('_pane')||name==='iron_bars'||name.endsWith('_fence')){
   const fence=name.endsWith('_fence');
   for(const d of names){
    const other=neighbor(directions[d]);
    if(!other){report('unknown','connection',p,d+' 侧数据未知');continue;}
    const compatible=fence?other.name.endsWith('_fence')&&((name==='nether_brick_fence')===(other.name==='nether_brick_fence')):other.name.endsWith('_pane')||other.name==='iron_bars';
    const solidSide=other.cube&&!/(_leaves|shulker_box|pumpkin|melon|barrier)$/.test(other.name);
    if(((compatible||solidSide)&&props[d]==='false')||(other.air&&props[d]==='true'))report('error','connection',p,d+' 侧连接与邻块不符');
   }
   if(fence&&!names.some(dir=>props[dir]==='true')){
    const below=neighbor(down),above=neighbor(up);
    if(fenceEndHasGap(below,'bottom')&&fenceEndHasGap(above,'top')){
     const gap=below.name.endsWith('_slab')?'，柱脚与下半砖相隔半格':'';
     report('error','support',p,'独立栏柱上下均无接触面'+gap);
    }else if((!below||fenceEndHasGap(below,'bottom'))&&(!above||fenceEndHasGap(above,'top'))){
     report('unknown','support',p,'独立栏柱上下接点数据不全');
    }
   }
  }
  if(name.endsWith('_stairs')&&directions[props.facing]){
   const facing=props.facing;
   const side=names[(names.indexOf(facing)+3)%4];
   let expected='straight',known=true;
   for(const [dir,kind] of [[facing,'outer'],[opposite(facing),'inner']]){
    const other=neighbor(directions[dir]);
    if(!other){known=false;break;}
    const turn=other.props.facing;
    if(!other.name.endsWith('_stairs')||other.props.half!==props.half||!directions[turn]||turn===facing||turn===opposite(facing))continue;
    const guard=neighbor(directions[kind==='outer'?opposite(turn):turn]);
    if(!guard){known=false;break;}
    if(guard.name.endsWith('_stairs')&&guard.props.half===props.half&&guard.props.facing===facing)continue;
    expected=kind+'_'+(turn===side?'left':'right');break;
   }
   if(!known)report('unknown','stairs',p,'楼梯转角邻域未知');
   else if(props.shape!==expected)report('error','stairs',p,'楼梯转角应为 '+expected);
  }
  if(lighting&&s.cube&&neighbor(up)?.air&&neighbor([0,2,0])?.air){
   const pos=move(p,up),tile=pos.map(n=>Math.floor(n/16)).join(',');
   if(!floors.has(tile))floors.set(tile,[]);
   floors.get(tile).push(pos);
  }
 }
 // A source outside this 14-block margin cannot contribute positive block light.
 for(const [key,positions] of floors){
  const origin=key.split(',').map(n=>n*16-14),side=44,size=side**3;
  const levels=new Uint8Array(size),opaque=new Uint8Array(size),queue=[];
  const idx=(x,y,z)=>x+side*(z+y*side);
  let unknown=false;
  for(let y=0;y<side;y++)for(let z=0;z<side;z++)for(let x=0;x<side;x++){
   const wy=origin[1]+y,i=idx(x,y,z);
   if(wy< -64||wy>319){opaque[i]=1;continue;}
   const s=read([origin[0]+x,wy,origin[2]+z]);
   if(!s){unknown=true;continue;}
   opaque[i]=Number(s.cube);levels[i]=lightLevel(s);
   if(levels[i]>1)queue.push(i);
  }
  for(let n=0;n<queue.length;n++){
   const i=queue[n],level=levels[i]-1;
   if(level<1)continue;
   const x=i%side,z=Math.floor(i/side)%side,y=Math.floor(i/(side*side));
   for(const [dx,dy,dz] of neighbors){
    const xx=x+dx,yy=y+dy,zz=z+dz;
    if(xx<0||xx>=side||yy<0||yy>=side||zz<0||zz>=side)continue;
    const j=idx(xx,yy,zz);
    if(!opaque[j]&&levels[j]<level){levels[j]=level;queue.push(j);}
   }
  }
  for(const p of positions)if(!levels[idx(...p.map((n,i)=>n-origin[i]))])
   report(unknown?'unknown':'warning','night_light',p,unknown?'周边光源数据不完整':'常见光源估算为零，复核夜间刷怪条件');
 }
 const walk=walkReview(read,walk_start,walk_targets);
 for(const t of walk)if(t.status!=='reachable')report(t.status==='unknown'?'unknown':'error','walk',t.position,t.message);
 const findings=[...groups.error,...groups.unknown,...groups.warning].slice(0,500);
 return {passed:counts.error===0&&counts.unknown===0,counts,findings,truncated:Object.values(counts).reduce((a,b)=>a+b,0)>findings.length,walk,changed_blocks:Object.keys(changes).length,...(bridge?{bridge_axis:bridge}:{}),...(componentResult?{components:componentResult}:{})};
}

// Nodes use the block supporting the player's feet. Compare heights at the
// shared edge so rotating a straight staircase changes its traversability.
function walkReview(read,start,targets){
 if(!start&&!targets.length)return [];
 if(!Array.isArray(targets)||!targets.length||targets.length>32||![start,...targets].every(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isSafeInteger)&&Math.abs(p[0])<=30000000&&Math.abs(p[2])<=30000000&&p[1]>=-63&&p[1]<=318))throw Error('请提供入口和 1–32 个目标的脚部格坐标');
 const points=[start,...targets],lo=start.map((_,i)=>Math.min(...points.map(p=>p[i]))-8),hi=start.map((_,i)=>Math.max(...points.map(p=>p[i]))+8);
 let incomplete=false;
 function surface(p,d){
  const s=read(p);
  if(!s){incomplete=true;return null;}
  if(s.air)return null;
  let h=1;
  if(s.name.endsWith('_slab'))h=s.props.type==='bottom'?.5:1;
  else if(s.name.endsWith('_stairs')){
   if(s.props.half==='bottom'){
    if(s.props.shape!=='straight'){incomplete=true;return null;}
    h=d===s.props.facing?1:d===opposite(s.props.facing)?.5:.75;
   }
  }else if(!s.cube){incomplete=true;return null;}
  for(const offset of [1,2]){
   const head=read(move(p,[0,offset,0]));
   if(!head){incomplete=true;return null;}
   const openable=head.name.endsWith('_door')&&(head.name!=='iron_door'||head.props.open==='true')||head.name.endsWith('_fence_gate');
   if(!head.air&&!openable&&!/^(torch|wall_torch|short_grass|grass|fern)$/.test(head.name)){
    if(!head.cube)incomplete=true;
    return null;
   }
  }
  return p[1]+h;
 }
 const first=move(start,down),queue=[],seen=new Set();
 if(surface(first,'north')!==null){queue.push(first);seen.add(first.join(','));}
 for(let n=0;n<queue.length&&n<65536;n++){
  const p=queue[n];
  for(const d of names){
   const from=surface(p,d);
   for(const dy of [0,-1,1]){
    const next=move(move(p,directions[d]),[0,dy,0]),key=next.join(',');
    if(seen.has(key)||next[1]<-64||next[1]>317)continue;
    if(next.some((v,i)=>v<lo[i]||v>hi[i]))continue;
    const to=surface(next,opposite(d));
    if(to===null||to-from>.6||from-to>1)continue;
    seen.add(key);queue.push(next);
   }
  }
 }
 return targets.map(position=>{
  const reachable=seen.has(move(position,down).join(','));
  const status=reachable?'reachable':incomplete||queue.length>65536?'unknown':'blocked';
  return {position,status,message:reachable?'可步行到达':status==='unknown'?'未找到通路，含未知数据或未建模形状':'指定范围内未找到步行通路'};
 });
}
