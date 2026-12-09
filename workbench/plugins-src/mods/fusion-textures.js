import * as THREE from 'three';

const directions=['top','top_right','right','bottom_right','bottom','bottom_left','left','top_left'];
const steps=[[0,1],[1,1],[1,0],[1,-1],[0,-1],[-1,-1],[-1,0],[-1,1]];
const layoutSizes={full:[8,6],simple:[4,4],pieced:[5,1],horizontal:[4,1],vertical:[1,4]};
const simpleTiles=[0,7,6,14,2,5,10,8,3,15,4,12,11,13,9,1];
const cornerTiles=[0,3,2,4,0,3,2,1];
const fullStraight={0:0,1:24,2:1,4:8,5:16,8:3,10:2};
const fullCorners={3:[12,25],6:[4,9],9:[13,27],12:[5,11]};
const fullEdges={7:[6,20,22,17],11:[14,28,30,26],13:[15,31,29,19],14:[7,23,21,10]};
const fullCenter=[33,45,44,42,36,40,34,39,37,43,32,38,35,46,47,18];
const namespace=value=>value?.includes(':')?value:'minecraft:'+value;

function parse(value){
 if(typeof value!=='string')return {id:null,properties:{}};
 const [id,tail]=value.split('[');
 return {id:namespace(id),properties:Object.fromEntries((tail?.slice(0,-1)??'').split(',').filter(Boolean).map(s=>s.split('=')))};
}

function predicate(rule,own,target,direction,depth=0){
 if(depth>16)return false;
 if(Array.isArray(rule))return rule.some(value=>predicate(value,own,target,direction,depth+1));
 if(!rule)return own.id===target.id;
 switch(rule.type?.replace(/^fusion:/,'')){
  case 'true':return true;
  case 'false':return false;
  case 'or':return (rule.predicates??[]).some(p=>predicate(p,own,target,direction,depth+1));
  case 'and':return (rule.predicates??[]).every(p=>predicate(p,own,target,direction,depth+1));
  case 'not':return !predicate(rule.predicate,own,target,direction,depth+1);
  case 'is_direction':return (rule.directions??[]).includes(direction);
  case 'is_same_block':return own.id===target.id;
  case 'is_same_state':return own.state===target.state;
  case 'match_block':
  case 'match_state':{
   const blocks=Array.isArray(rule.block)?rule.block:[rule.block];
   return blocks.some(block=>target.id===namespace(block))&&Object.entries(rule.properties??{}).every(([k,v])=>
    (Array.isArray(v)?v:[v]).map(String).includes(target.properties[k]));
  }
  default:return false;
 }
}

function ruleFor(connections,face,ref){
 if(!connections||Array.isArray(connections)||typeof connections.type==='string')return connections;
 let definition=connections[ref.replace(/^#/,'')]??connections[face]??connections.default;
 const visited=new Set();
 while(typeof definition==='string'&&definition.startsWith('#')&&!visited.has(definition)){
  visited.add(definition);definition=connections[definition.slice(1)];
 }
 return typeof definition==='string'?undefined:definition;
}

function cardinal(vector){
 const lengths=vector.map(Math.abs),index=lengths.indexOf(Math.max(...lengths));
 return vector.map((v,i)=>index===i?Math.sign(v):0);
}
function textureAxes(vertices){
 const a=vertices[0],b=vertices[1],d=vertices[3];
 const edges=[b,d];
 const byUv=index=>{
  const edge=Math.abs(edges[0].uv[index]-a.uv[index])>Math.abs(edges[1].uv[index]-a.uv[index])?edges[0]:edges[1];
  const sign=Math.sign(edge.uv[index]-a.uv[index]);
  return cardinal(edge.p.map((n,i)=>(n-a.p[i])*sign));
 };
 return [byUv(0),byUv(1)];
}

function connectionsFor(vertices,state,neighbors,rule){
 const [right,up]=textureAxes(vertices),own={...parse(state),state};
 const result=steps.map(([u,v],i)=>{
  const [x,y,z]=right.map((n,axis)=>u*n+v*up[axis]);
  const state=neighbors?.[(y+1)*9+(z+1)*3+x+1];
  if(!state)return false;
  return predicate(rule,own,{...parse(state),state},directions[i]);
 });
 for(let i=1;i<8;i+=2)result[i]&&=result[i-1]&&result[(i+1)%8];
 return result;
}

function tileNumber(layout,connected){
 const [t,tr,r,br,b,bl,l,tl]=connected.map(Number);
 const mask=t|r<<1|b<<2|l<<3;
 if(layout==='horizontal')return [0,3,1,2][l|r<<1];
 if(layout==='vertical')return [0,3,1,2][t|b<<1];
 if(layout==='simple')return simpleTiles[mask];
 if(layout==='full'){
  if(mask===15)return fullCenter[tl|tr<<1|br<<2|bl<<3];
  const corner={3:tr,6:br,9:tl,12:bl}[mask];
  if(corner!==undefined)return fullCorners[mask][corner];
  const edge={7:tr|br<<1,11:tl|tr<<1,13:tl|bl<<1,14:bl|br<<1}[mask];
  return edge===undefined?fullStraight[mask]:fullEdges[mask][edge];
 }
 return null;
}

function clip(vertices,axis,high){
 const result=[];
 let previous=vertices.at(-1);
 for(const current of vertices){
  const inside=(current.uv[axis]>=.5)===high,before=(previous.uv[axis]>=.5)===high;
  if(inside!==before){
   const factor=(.5-previous.uv[axis])/(current.uv[axis]-previous.uv[axis]);
   const lerp=(a,b)=>a.map((n,i)=>n+(b[i]-n)*factor);
   result.push({p:lerp(previous.p,current.p),uv:lerp(previous.uv,current.uv)});
  }
  if(inside)result.push(current);
  previous=current;
 }
 return result;
}

function sliced(vertices,layout,connected){
 const tile=tileNumber(layout,connected);
 if(tile!==null)return [{vertices,tile}];
 const [t,tr,r,br,b,bl,l,tl]=connected;
 const whole=!t&&!r&&!b&&!l?0:connected.every(Boolean)?1:t&&b&&!r&&!l?2:
  r&&l&&!t&&!b?3:t&&r&&b&&l&&!tr&&!br&&!bl&&!tl?4:null;
 if(whole!==null)return [{vertices,tile:whole}];
 return [[false,true],[true,true],[false,false],[true,false]].flatMap(([right,top])=>{
  const polygon=clip(clip(vertices,0,right),1,top);
  if(polygon.length<3)return [];
  const side=connected[right?2:6],vertical=connected[top?0:4],corner=connected[top?right?1:7:right?3:5];
  return [{vertices:polygon,tile:cornerTiles[Number(side)|Number(vertical)<<1|Number(corner)<<2]}];
 });
}

export function connectTexture(geometry,metadata,model,face,ref,state,neighbors){
 const settings=metadata?.fusion,layout=settings?.layout??'full',grid=layoutSizes[layout];
 if(settings?.type?.replace(/^fusion:/,'')!=='connecting'||!grid)return geometry;
 const p=geometry.getAttribute('position'),uv=geometry.getAttribute('uv'),vertices=[];
 for(let i=0;i<4;i++)vertices.push({p:[p.getX(i),p.getY(i),p.getZ(i)],uv:[uv.getX(i),uv.getY(i)]});
 const rule=ruleFor(model.connections,face,ref)??settings.connections;
 const connected=connectionsFor(vertices,state,neighbors,rule);
 const result=new THREE.BufferGeometry(),positions=[],uvs=[],indices=[];
 const [cols,standardRows]=grid;
 const [width,height]=metadata.texture_size??[];
 const rows=layout==='full'&&width>0&&width===height?8:standardRows;
 for(const {vertices:polygon,tile} of sliced(vertices,layout,connected)){
  const start=positions.length/3,column=tile%cols,row=Math.floor(tile/cols);
  for(const vertex of polygon){
   positions.push(...vertex.p);
   uvs.push((column+vertex.uv[0])/cols,(rows-1-row+vertex.uv[1])/rows);
  }
  for(let i=1;i<polygon.length-1;i++)indices.push(start,start+i,start+i+1);
 }
 result.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
 result.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
 result.setIndex(indices);result.computeVertexNormals();
 geometry.dispose();
 return result;
}
// Fusion connected texture rendering.
