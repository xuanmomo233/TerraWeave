import * as THREE from 'three';
import {framedSolidRegions,isFramedAscendingRail} from './framed-shapes.js';
import {signInk} from '../../special-models.js';

const facing={north:0,east:-Math.PI/2,south:Math.PI,west:Math.PI/2};
const normals=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const cubeNames=new Set(['framed_cube','framed_bouncy_cube','framed_glowing_cube','framed_redstone_block','framed_secret_storage','framed_target']);
const uniformBoxes={
 framed_centered_slab:[[0,.25,0,1,.75,1]],framed_floor_board:[[0,0,0,1,1/16,1]],
 framed_mini_cube:[[.25,.25,.25,.75,.75,.75]],framed_centered_panel:[[0,0,.25,1,1,.75]],
 framed_post:[[.375,0,.375,.625,1,.625]],framed_pillar:[[.25,0,.25,.75,1,.75]],
 framed_corner_strip:[[0,0,.75,.25,1,1]],
 framed_ladder:[[0,0,7/8,1,1,1]],framed_wall_board:[[0,0,15/16,1,1,1]]
};
const unit=[0,0,0,1,1,1];
const region=(bounds,side=0,planes=[])=>({bounds,side,planes});
const upper=[0,.5,0,1,1,1],lower=[0,0,0,1,.5,1],near=[0,0,.5,1,1,1],far=[0,0,0,1,1,.5];
const vanillaShapes={
 framed_door:'oak_door',framed_iron_door:'iron_door',framed_trapdoor:'oak_trapdoor',framed_iron_trapdoor:'iron_trapdoor',
 framed_fence_gate:'oak_fence_gate',framed_gate:'oak_fence_gate',framed_iron_gate:'oak_fence_gate',
 framed_wall:'cobblestone_wall',framed_button:'oak_button',framed_stone_button:'stone_button',framed_lever:'lever',
 framed_torch:'torch',framed_wall_torch:'wall_torch',framed_soul_torch:'soul_torch',framed_soul_wall_torch:'soul_wall_torch',
 framed_redstone_torch:'redstone_torch',framed_redstone_wall_torch:'redstone_wall_torch',framed_flower_pot:'flower_pot',
 framed_fancy_rail:'rail',framed_fancy_activator_rail:'activator_rail',framed_fancy_detector_rail:'detector_rail',
 framed_fancy_powered_rail:'powered_rail'
};

function shape(name,props,appearance){
 const solids=framedSolidRegions(name.slice('framed_'.length),props,appearance);
 if(solids)return solids;
 const top=props.top==='true'||props.half==='top';
 const shape=props.shape??'straight';
 if(cubeNames.has(name))return [region(unit)];
 if(Object.hasOwn(uniformBoxes,name))return uniformBoxes[name].map(b=>region(b));
 switch(name){
  case 'framed_slab':return [region(top?upper:lower)];
  case 'framed_double_slab':
  case 'framed_divided_slab':return [region(lower),region(upper,1)];
  case 'framed_panel':return [region(far)];
  case 'framed_double_panel':return [region(far),region(near,1)];
  case 'framed_divided_panel_horizontal':return [region([0,0,0,1,.5,.5]),region([0,.5,0,1,1,.5],1)];
  case 'framed_divided_panel_vertical':return [region([0,0,0,.5,1,.5]),region([.5,0,0,1,1,.5],1)];
  case 'framed_half_pillar':return [region([.25,top?.5:0,.25,.75,top?1:.5,.75])];
  case 'framed_stairs':{
   const left=shape.endsWith('_left'),outer=shape.startsWith('outer_'),inner=shape.startsWith('inner_');
   const y0=top?0:.5,y1=top?.5:1;
   const steps=[region(top?upper:lower),region([outer&&!left?.5:0,y0,0,outer&&left?.5:1,y1,.5])];
   if(inner)steps.push(region([left?0:.5,y0,.5,left?.5:1,y1,1]));
   return steps;
  }
  case 'framed_pyramid':return [region(unit,0,[[1,1,0,1],[-1,1,0,0],[0,1,1,1],[0,1,-1,0]])];
  case 'framed_pyramid_slab':return [region(lower,0,[[.5,1,0,.5],[-.5,1,0,0],[0,1,.5,.5],[0,1,-.5,0]])];
  case 'framed_fence':
  case 'framed_pane':
  case 'framed_bars':{
   const pane=name!=='framed_fence',a=pane?.4375:.3125,b=1-a;
   const parts=[region([a,0,a,b,1,b])];
   const extent=pane?[a,0,0,b,1,a]:[.4375,6/16,0,.5625,9/16,a];
   const second=[...extent];second[1]=12/16;second[4]=15/16;
   const arms=[];
   for(const [direction,connected] of Object.entries(facing))if(props[direction]==='true'){
    arms.push({...region(extent),turn:connected});
    if(!pane)arms.push({...region(second),turn:connected});
   }
   return [...parts,...arms];
  }
 }
 return undefined;
}

const rawDecorations=new Set(['framed_bookshelf','framed_chiseled_bookshelf','framed_hanging_sign','framed_wall_hanging_sign',
 'framed_item_frame','framed_glowing_item_frame','framed_chest']);
const frames=new Set(['framed_item_frame','framed_glowing_item_frame']);
const signBoards={
 framed_sign:[0,9.75/16,7/16,1,17.75/16,9/16],
 framed_wall_sign:[0,4.5/16,14/16,1,12.5/16,1],
 framed_hanging_sign:[1/16,0,7/16,15/16,10/16,9/16],
 framed_wall_hanging_sign:[1/16,0,7/16,15/16,10/16,9/16],
};

function signRegions(name){
 const parts=[region(signBoards[name])];
 if(name==='framed_sign')parts.push(region([7/16,0,7/16,9/16,9.75/16,9/16]));
 return parts;
}

function signLabels(name,appearance,yaw){
 const [x,y,z,X,Y,Z]=signBoards[name],wall=name.includes('_wall');
 const parts=[];
 for(const [side,front] of [['front',true],['back',false]]){
  const material=signInk(appearance?.[side],name.endsWith('_hanging_sign'));
  if(!material)continue;
  const positive=wall?!front:front;
  const geometry=new THREE.PlaneGeometry((X-x)*.9,(Y-y)*.88)
   .rotateY(positive?0:Math.PI)
   .translate((x+X)/2-.5,(y+Y)/2,(positive?Z+.001:z-.001)-.5)
   .rotateY(yaw).translate(.5,0,.5);
  parts.push({geometry,material});
 }
 return parts;
}

function stateString(id,props){
 const fields=Object.entries(props).map(pair=>pair.join('='));
 return id+(fields.length?'['+fields.join(',')+']':'');
}

function fromBox([x,y,z,X,Y,Z]){
 return [
  [[X,y,Z],[X,y,z],[X,Y,z],[X,Y,Z]],[[x,y,z],[x,y,Z],[x,Y,Z],[x,Y,z]],
  [[x,Y,Z],[X,Y,Z],[X,Y,z],[x,Y,z]],[[x,y,z],[X,y,z],[X,y,Z],[x,y,Z]],
  [[x,y,Z],[X,y,Z],[X,Y,Z],[x,Y,Z]],[[X,y,z],[x,y,z],[x,Y,z],[X,Y,z]]
 ].map(points=>points.map(p=>new THREE.Vector3(...p)));
}

const collapseFaces={
 down:[3,[[0,0,1],[0,0,0],[1,0,0],[1,0,1]]],
 up:[2,[[0,1,0],[0,1,1],[1,1,1],[1,1,0]]],
 north:[5,[[1,1,0],[1,0,0],[0,0,0],[0,1,0]]],
 south:[4,[[0,1,1],[0,0,1],[1,0,1],[1,1,1]]],
 west:[1,[[0,1,0],[0,0,0],[0,0,1],[0,1,1]]],
 east:[0,[[1,1,1],[1,0,1],[1,0,0],[1,1,0]]],
};
const nbtFace=['down','up','north','south','west','east'];

function collapsibleSurfaces(props,appearance){
 const face=props.face??nbtFace[appearance?.face];
 const faces=fromBox(unit).map((points,textureFace)=>({points,textureFace,side:0}));
 const faceData=Object.hasOwn(collapseFaces,face)?collapseFaces[face]:null;
 const packed=appearance?.offsets??0;
 if(!faceData||!packed)return faces;
 const [textureFace,vertices]=faceData;
 const normal=new THREE.Vector3(...normals[textureFace]);
 const offsets=vertices.map((_,i)=>Math.min(16,packed>>>(i*5)&31));
 const minDepth=offsets.every(value=>value===offsets[0])?.001:0;
 const depths=offsets.map(value=>Math.max(1-value/16,minDepth));
 const displaced=new Map(vertices.map((vertex,i)=>[vertex.join(','),new THREE.Vector3(...vertex).addScaledVector(normal,depths[i]-1)]));
 const moved=point=>displaced.get(point.toArray().join(','))??point;
 const cap=vertices.map(vertex=>displaced.get(vertex.join(',')));
 const flip=(Math.abs(depths[1]-depths[3])>Math.abs(depths[0]-depths[2]))!==(props.rot_split_line==='true');
 return faces.flatMap(surface=>{
  if(surface.textureFace!==textureFace)return [{...surface,points:surface.points.map(moved)}];
  const triangles=flip?[[0,1,3],[1,2,3]]:[[0,1,2],[0,2,3]];
  return triangles.map(triangle=>({...surface,points:triangle.map(i=>cap[i])}));
 });
}

function localRotation(name,props){
 if(name==='framed_tube'){
  return props.axis==='x'?new THREE.Matrix4().makeRotationZ(Math.PI/2):
   props.axis==='z'?new THREE.Matrix4().makeRotationX(Math.PI/2):null;
 }
 if(name==='framed_large_button'||name==='framed_large_stone_button'){
  return new THREE.Matrix4().makeRotationX(props.face==='ceiling'?Math.PI:props.face==='wall'?-Math.PI/2:0);
 }
 return null;
}
function cutFace(points,normal,offset,onIntersection){
 const next=[];
 let previous=points.at(-1),a=previous.dot(normal)-offset;
 for(const point of points){
  const b=point.dot(normal)-offset;
  if((a<=1e-7)!==(b<=1e-7)){
   const crossing=previous.clone().lerp(point,clamp(a/(a-b),0,1));
   next.push(crossing);
   onIntersection?.(crossing);
  }
  if(b<=1e-7)next.push(point);
  previous=point;a=b;
 }
 return next.filter((point,index)=>point.distanceToSquared(next[(index+next.length-1)%next.length])>1e-12);
}

function cut(polygons,[x,y,z,offset]){
 const normal=new THREE.Vector3(x,y,z),intersections=[];
 const result=polygons.flatMap(points=>{
  const cleaned=cutFace(points,normal,offset,crossing=>{
   if(!intersections.some(p=>p.distanceToSquared(crossing)<1e-12))intersections.push(crossing);
  });
  return cleaned.length>=3?[cleaned]:[];
 });
 if(intersections.length>2){
  const center=intersections.reduce((v,p)=>v.add(p),new THREE.Vector3()).multiplyScalar(1/intersections.length);
  const u=intersections[0].clone().sub(center).normalize(),v=normal.clone().cross(u).normalize();
  const angle=p=>Math.atan2(p.clone().sub(center).dot(v),p.clone().sub(center).dot(u));
  result.push(intersections.sort((a,b)=>angle(a)-angle(b)));
 }
 return result;
}

function polygonNormal(points){
 const normal=new THREE.Vector3(),origin=points[0];
 for(let i=1;i<points.length-1;i++){
  normal.add(points[i].clone().sub(origin).cross(points[i+1].clone().sub(origin)));
 }
 return normal;
}

function visiblePolygons(surface,coplanar){
 let fragments=[surface.points];
 for(const other of coplanar){
  if(surface.normal.dot(other.normal)>-.999999)continue;
  fragments=fragments.flatMap(points=>{
   let inside=points;
   const outside=[];
   for(const [i,point] of other.points.entries()){
    const edge=other.points[(i+1)%other.points.length].clone().sub(point);
    const outward=edge.cross(other.normal).normalize(),offset=point.dot(outward);
    const remainder=cutFace(inside,outward.clone().negate(),-offset);
    if(remainder.length>=3&&polygonNormal(remainder).lengthSq()>1e-12)outside.push(remainder);
    inside=cutFace(inside,outward,offset);
    if(inside.length<3||polygonNormal(inside).lengthSq()<1e-12)return [points];
   }
   return outside;
  });
 }
 return fragments;
}

function surfacePlane({points,normal}){
 const axis=axisIndex(normal),sign=axis%2?-1:1;
 return [...normal.toArray(),points[0].dot(normal)].map(value=>Math.round(value*sign*1e6)).join(',');
}

function remapAxes(point,basis){
 const source=point.toArray(),target=[0,0,0];
 for(const [index,signedAxis] of basis.entries()){
  target[Math.abs(signedAxis)-1]=source[index]*Math.sign(signedAxis);
 }
 return point.fromArray(target);
}

function mirroredBasis(basis){
 const [a,b,c]=basis;
 const inversions=Number(Math.abs(a)>Math.abs(b))+Number(Math.abs(a)>Math.abs(c))+Number(Math.abs(b)>Math.abs(c));
 return Math.sign(a*b*c)*(inversions%2?-1:1)<0;
}

function axisIndex(normal){
 let index=0;
 for(let i=1;i<normals.length;i++)if(normal.dot(new THREE.Vector3(...normals[i]))>normal.dot(new THREE.Vector3(...normals[index])))index=i;
 return index;
}
function camoUvs(point,face){
 const {x,y,z}=point;
 return [[1-z,y],[z,y],[x,1-z],[x,z],[x,y],[1-x,y]][face];
}
function donorMaterials(parts){
 const materials=[];
 for(const {geometry,material} of parts){
  const normals=geometry.getAttribute('normal');
  if(!normals||material.wireframe)continue;
  for(let i=0;i<normals.count;i++){
   const axis=axisIndex(new THREE.Vector3().fromBufferAttribute(normals,i));
   materials[axis]??=material;
  }
 }
 return materials;
}

export async function previewFramed(id,props,appearance,buildDonor,readRaw,makeMaterial){
 const name=id.slice('framedblocks:'.length);
 const sign=Object.hasOwn(signBoards,name),rail=isFramedAscendingRail(name.slice('framed_'.length));
 const parts=sign?signRegions(name):shape(name,props,appearance);
 const collapsible=name==='framed_collapsible_block';
 const vanilla=vanillaShapes[name];
 if(!parts&&!vanilla&&!collapsible&&!rawDecorations.has(name))return undefined;
 const sources=await Promise.all([appearance?.primary,appearance?.secondary].map(async state=>{
  if(!state||state.startsWith('framedblocks:'))return [];
  const parts=await buildDonor(state).catch(()=>[]);
  const materials=donorMaterials(parts);
  for(const part of parts)part.geometry.dispose();
  return materials;
 }));
 const base=makeMaterial('framedblocks:block/framed_block',id,false),buckets=new Map(),detail=[];
 const glassFace=name==='framed_one_way_window'?nbtFace.indexOf(props.face):-1;
 const glassAxis=glassFace>=0?[3,2,5,4,1,0][glassFace]:-1;
 const glass=glassFace>=0?makeMaterial('block/tinted_glass','tinted_glass',false,true):null;
 const put=(points,face,side)=>{
  const materials=sources[side];
  const material=face===glassAxis?glass:materials[face]??materials.find(Boolean)??base;
  if(!buckets.has(material))buckets.set(material,{positions:[],uvs:[],indices:[]});
  const {positions,uvs,indices}=buckets.get(material),start=positions.length/3;
  for(const point of points){positions.push(...point.toArray());uvs.push(...camoUvs(point,face));}
  for(let i=1;i<points.length-1;i++)indices.push(start,start+i,start+i+1);
 };
 const turn=sign&&!name.includes('_wall')?-(Number(props.rotation)||0)*Math.PI/8:
  facing[props.facing]??(props.axis==='x'&&name!=='framed_tube'?-Math.PI/2:0);
 const axis=new THREE.Vector3(0,1,0);
 const rotation=localRotation(name,props);
 const center=new THREE.Vector3(.5,.5,.5),surfaces=new Map();
 for(const {bounds,side,planes,turn:arm=0,basis} of parts??[]){
  for(const polygon of planes.reduce(cut,fromBox(bounds))){
   const points=polygon.map(p=>{
    let point=p.clone().sub(center).applyAxisAngle(axis,arm);
    if(basis)point=remapAxes(point,basis);
    if(rotation)point.applyMatrix4(rotation);
    return point.applyAxisAngle(axis,turn).add(center);
   });
   if(basis&&mirroredBasis(basis))points.reverse();
   const normal=polygonNormal(points);
   if(normal.lengthSq()<1e-12)continue;
   const key=points.map(p=>p.toArray().map(n=>Math.round(n*1e6)).join(',')).sort().join(';');
   const previous=surfaces.get(key);
   if(previous&&previous.normal.dot(normal)<0)surfaces.delete(key);
   else surfaces.set(key,{points,normal:normal.normalize(),side});
  }
 }
 const planes=new Map();
 for(const surface of surfaces.values()){
  const key=surfacePlane(surface);
  if(!planes.has(key))planes.set(key,[]);
  planes.get(key).push(surface);
 }
 for(const coplanar of planes.values())for(const surface of coplanar){
  const {normal,side}=surface;
  const slanted=normal.y!==0&&Math.hypot(normal.x,normal.z)>1e-6&&Math.abs(normal.y)>1e-6;
  const projection=slanted&&!name.startsWith('framed_pyramid')?
   (props.yslope==='true'||props.y_slope==='true'?new THREE.Vector3(0,normal.y,0):new THREE.Vector3(normal.x,0,normal.z)):normal;
  for(const points of visiblePolygons(surface,coplanar))put(points,axisIndex(projection),side);
 }
 if(collapsible)for(const {points,textureFace,side} of collapsibleSurfaces(props,appearance)){
  if(polygonNormal(points).lengthSq()>1e-12)put(points,textureFace,side);
 }
 const reskinGeometry=(geometry,side)=>{
   const p=geometry.getAttribute('position'),n=geometry.getAttribute('normal'),index=geometry.index?.array;
   for(let i=0;i<(index?.length??p.count);i+=3){
    const a=index?.[i]??i,b=index?.[i+1]??i+1,c=index?.[i+2]??i+2;
    const points=[a,b,c].map(j=>new THREE.Vector3().fromBufferAttribute(p,j));
    put(points,axisIndex(new THREE.Vector3().fromBufferAttribute(n,a)),side);
   }
   geometry.dispose();
 };
 if(vanilla||rail){
  const type=vanilla??name.replace(/^framed_(?:fancy_)?/,'').replace(/_slope$/,'');
  const fields=rail?{...props,powered:props.powered??'false',shape:props.shape??'ascending_north'}:props;
  const template=await buildDonor(stateString('minecraft:'+type,fields));
  for(const part of template){
   if(rail&&!name.startsWith('framed_fancy_'))detail.push(part);
   else reskinGeometry(part.geometry,rail?1:0);
  }
 }
 if(rawDecorations.has(name)){
  const needsRaw=name!=='framed_chest'||(props.state??'closed')==='closed'&&(props.latch??'default')==='default';
  if(needsRaw){
   const rawProps={facing:'north',attached:'false',rotation:'0',state:'closed',map_frame:'false',...props,waterlogged:'false'};
   if(name==='framed_chiseled_bookshelf')for(let slot=0;slot<6;slot++)rawProps[`slot_${slot}_occupied`]??='false';
   for(const {geometry,material,sprite} of await readRaw(stateString(id,rawProps))){
    const dummy=sprite==='forge:white'||sprite==='framedblocks:block/framed_block';
    if(frames.has(name)&&(dummy||props.leather==='false'))reskinGeometry(geometry,0);
    else if(dummy)geometry.dispose();
    else{
     if(name.endsWith('bookshelf')){
      const p=geometry.getAttribute('position'),n=geometry.getAttribute('normal');
      for(let i=0;i<p.count;i++)p.setXYZ(i,p.getX(i)+n.getX(i)*.0002,p.getY(i)+n.getY(i)*.0002,p.getZ(i)+n.getZ(i)*.0002);
     }
     if(name==='framed_hanging_sign')geometry.translate(-.5,0,-.5).rotateY(-(Number(props.rotation)||0)%4*Math.PI/8).translate(.5,0,.5);
     detail.push({geometry,material});
    }
   }
  }
 }
 if(sign)detail.push(...signLabels(name,appearance,turn));
 const solids=[...buckets].map(([material,{positions,uvs,indices}])=>{
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
  geometry.setIndex(indices);geometry.computeVertexNormals();
  return {geometry,material};
 });
 return [...solids,...detail];
}
