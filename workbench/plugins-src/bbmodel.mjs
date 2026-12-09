import {parseAnimations} from '../tools/bbmodel-animation.mjs';

const sides=['north','south','west','east','up','down'];
const zero=[0,0,0];
const textureLimit=32;
const dimensions=(value,fallback)=>Number.isFinite(value)&&value>0&&value<=8192?value:fallback;
const vector=(value,size,label,fallback)=>{
 if(value==null&&fallback!==undefined)return [...fallback];
 if(!Array.isArray(value)||value.length!==size||value.some(n=>!Number.isFinite(n)||Math.abs(n)>65536)){
  throw Error('模型的'+label+'无效');
 }
 return value;
};
const plain=value=>value&&typeof value==='object'&&!Array.isArray(value);

function boxUV([w,h,d],[u,v],mirror){
 const rects={east:[0,d,d,d+h],west:[d+w,d,d+w+d,d+h],
  up:[d+w,d,d,0],down:[d+2*w,0,d+w,d],
  south:[2*d+w,d,2*d+2*w,d+h],north:[d,d,d+w,d+h]};
 if(mirror){
  [rects.east,rects.west]=[rects.west,rects.east];
  for(const rect of Object.values(rects))[rect[0],rect[2]]=[rect[2],rect[0]];
 }
 return Object.fromEntries(Object.entries(rects).map(([key,r])=>[key,r.map((n,i)=>n+(i%2?v:u))]));
}

export function parseBBModel(input,loadTexture){
 if(!plain(input)||!plain(input.meta)||!Array.isArray(input.elements))throw Error('请选择 Blockbench 保存的 .bbmodel 工程');
 const version=String(input.meta.format_version??'');
 if(!/^[45](?:\.\d+){0,2}$/.test(version))throw Error('支持 Blockbench 4.x 和 5.x 工程，当前格式 '+(version||'未知'));
 if(input.elements.length>4096)throw Error('单个模型最多支持 4096 个元素');
 const rawTextures=input.textures??[];
 if(!Array.isArray(rawTextures)||rawTextures.length>textureLimit)throw Error('单个模型最多支持 32 张贴图');
 const resolution=[dimensions(input.resolution?.width,16),dimensions(input.resolution?.height,16)];
 const textures=[],textureMap=new Map();
 function textureIndex(ref){
  if(ref===null)return null;
  if(ref===undefined||ref===false)return rawTextures.length===1?0:-1;
  if(Number.isInteger(ref)&&ref>=-1&&ref<rawTextures.length)return ref;
  const id=String(ref).replace(/^#/,'');
  const byId=rawTextures.findIndex(t=>t?.uuid===id||String(t?.id)===id);
  if(byId>=0)return byId;
  if(/^\d+$/.test(id)&&Number(id)<rawTextures.length)return Number(id);
  throw Error('模型引用了一张不存在的贴图');
 }
 function faceTexture(ref){
  const index=textureIndex(ref);
  if(index===null||index===-1)return index;
  if(!textureMap.has(index)){
   const raw=rawTextures[index];
   if(!plain(raw))throw Error('贴图定义无效');
   const {source}=loadTexture(raw);
   textureMap.set(index,textures.length);
   textures.push({source,width:dimensions(raw.uv_width,resolution[0]),height:dimensions(raw.uv_height,resolution[1])});
  }
  return textureMap.get(index);
 }
 const rawElements=new Map(),rawGroups=new Map(),used=new Set(),warnings=new Set();
 for(const node of input.elements){
  if(!plain(node)||typeof node.uuid!=='string'||rawElements.has(node.uuid))throw Error('模型元素标识缺失或重复');
  rawElements.set(node.uuid,node);
 }
 if(input.groups!==undefined&&!Array.isArray(input.groups))throw Error('模型分组无效');
 if((input.groups?.length??0)>4096)throw Error('模型分组过多');
 for(const group of input.groups??[]){
  if(!plain(group)||typeof group.uuid!=='string'||rawGroups.has(group.uuid))throw Error('模型分组标识无效');
  rawGroups.set(group.uuid,group);
 }
 let vertices=0;
 function element(e,hidden){
  if(used.has(e.uuid))throw Error('模型元素在分组中重复');
  used.add(e.uuid);
  if(hidden||e.visibility===false||e.export===false)return null;
  const origin=vector(e.origin,3,'元素枢轴',zero),rotation=vector(e.rotation,3,'元素旋转',zero);
  const type=e.type??'cube';
  if(type==='cube'){
   const from=vector(e.from,3,'立方体坐标'),to=vector(e.to,3,'立方体坐标');
   const inflate=vector([e.inflate??0],1,'立方体膨胀')[0];
   const stretch=vector(e.stretch,3,'立方体拉伸',[1,1,1]);
   const isBox=e.box_uv??input.meta.box_uv??false;
   const layout=isBox?boxUV(to.map((n,i)=>n-from[i]),vector(e.uv_offset,2,'贴图偏移',[0,0]),!!e.mirror_uv):null;
   const faces={};
   for(const dir of sides){
    const face=e.faces?.[dir];
    if(!plain(face)&&!isBox)continue;
    if(face?.enabled===false||face?.texture===null)continue;
    const uv=isBox?layout[dir]:vector(face.uv,4,'面 UV');
    const turn=Number(face?.rotation??0)/90;
    if(!Number.isInteger(turn))throw Error('立方体面的 UV 旋转必须为 90° 的倍数');
    faces[dir]={texture:faceTexture(face?.texture),uv,turn:(turn%4+4)%4};
   }
   if(!Object.keys(faces).length)return null;
   vertices+=6*Object.keys(faces).length;
   return {id:e.uuid,type,origin,rotation,from,to,inflate,stretch,faces};
  }
  if(type==='mesh'){
   if(!plain(e.vertices)||!plain(e.faces))throw Error('多边形网格定义无效');
   const faces=[];
   for(const face of Object.values(e.faces)){
    if(!plain(face)||!Array.isArray(face.vertices))throw Error('多边形网格面无效');
    if(face.vertices.length<3||face.texture===null)continue;
    if(face.vertices.length>64)throw Error('单个多边形最多支持 64 个顶点');
    const points=face.vertices.map(key=>vector(Object.hasOwn(e.vertices,key)?e.vertices[key]:null,3,'网格顶点'));
    const uv=face.vertices.map(key=>vector(face.uv?.[key],2,'网格 UV',[0,0]));
    faces.push({texture:faceTexture(face.texture),points,uv});
    vertices+=(points.length-2)*3;
    if(vertices>200000)throw Error('单个模型最多支持 200000 个三角形顶点');
   }
   return faces.length?{id:e.uuid,type,origin,rotation,faces}:null;
  }
  if(!['locator','null_object'].includes(type))warnings.add('已跳过不支持的元素类型：'+type);
  return null;
 }
 const groupIds=new Set();
 function parseNode(node,hidden,depth){
  if(depth>48)throw Error('模型分组嵌套过深');
  if(typeof node==='string'){
   const entry=rawElements.get(node);
   return entry?element(entry,hidden):null;
  }
  if(!plain(node)||!Array.isArray(node.children)||typeof node.uuid!=='string'||groupIds.has(node.uuid)||groupIds.size>=4096){
   throw Error('模型的分组层次无效');
  }
  groupIds.add(node.uuid);
  const group=rawGroups.get(node.uuid)??node;
  const children=node.children.map(child=>parseNode(child,hidden||group.visibility===false||group.export===false,depth+1)).filter(Boolean);
  return children.length?{id:node.uuid,type:'group',origin:vector(group.origin,3,'分组枢轴',zero),
   rotation:vector(group.rotation,3,'分组旋转',zero),children}:null;
 }
 const outliner=input.outliner??[];
 if(!Array.isArray(outliner))throw Error('模型的分组层次无效');
 const nodes=outliner.map(node=>parseNode(node,false,0)).filter(Boolean);
 for(const e of rawElements.values())if(!used.has(e.uuid)){
  const part=element(e,false);
  if(part)nodes.push(part);
 }
 if(!nodes.length)throw Error('此工程没有可摆放的立方体或多边形网格');
 if(vertices>200000)throw Error('单个模型最多支持 200000 个三角形顶点');
 const animations=modelAnimations(input,nodes,version,warnings);
 return {format:version,nodes,textures,resolution,animations,warnings:[...warnings],vertex_count:vertices};
}

export function modelAnimations(input,nodes,version,warnings){
 const ids=new Set();
 function register(items){
  for(const item of items){
   if(ids.has(item.id))throw Error('可见元素和分组标识重复');
   ids.add(item.id);
   if(item.children)register(item.children);
  }
 }
 register(nodes);
 return parseAnimations(input.animations,ids,version.startsWith('4'),warnings);
}
