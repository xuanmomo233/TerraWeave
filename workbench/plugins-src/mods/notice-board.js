import * as THREE from 'three';

// Java map colors are six palette bits and two brightness bits.
const mapPalette=[
 0,0x7fb238,0xf7e9a3,0xc7c7c7,0xff0000,0xa0a0ff,0xa7a7a7,0x007c00,
 0xffffff,0xa4a8b8,0x976d4d,0x707070,0x4040ff,0x8f7748,0xfffcf5,0xd87f33,
 0xb24cd8,0x6699d8,0xe5e533,0x7fcc19,0xf27fa5,0x4c4c4c,0x999999,0x4c7f99,
 0x7f3fb2,0x334cb2,0x664c33,0x667f33,0x993333,0x191919,0xfaee4d,0x5cdbd5,
 0x4a80ff,0x00d93a,0x815631,0x700200,0xd1b1a1,0x9f5224,0x95576c,0x706c8a,
 0xba8524,0x677535,0xa04d4e,0x392923,0x876b62,0x575c5c,0x7a4958,0x4c3e5c,
 0x4c3223,0x4c522a,0x8e3c2e,0x251610,0xbd3031,0x943f61,0x5c191d,0x167e86,
 0x3a8e8c,0x562c3e,0x14b485,0x646464,0xd8af93,0x7fa796
];
const brightness=[180,220,255,135];
const materials=new Map();

export function drawSavedMap(context,encoded){
 const bytes=atob(encoded);
 if(bytes.length!==128*128)return false;
 const image=context.createImageData(128,128);
 for(let i=0;i<bytes.length;i++){
  const byte=bytes.charCodeAt(i),id=byte>>2,color=mapPalette[id];
  if(!id||color===undefined)continue;
  const shade=brightness[byte&3],at=i*4;
  image.data[at]=Math.floor((color>>16&255)*shade/255);
  image.data[at+1]=Math.floor((color>>8&255)*shade/255);
  image.data[at+2]=Math.floor((color&255)*shade/255);
  image.data[at+3]=255;
 }
 context.putImageData(image,0,0);
 return true;
}

function wrap(text,context,width){
 const lines=[];
 for(const paragraph of text.split('\n')){
  let line='';
  for(const character of paragraph){
   if(line&&context.measureText(line+character).width>width){lines.push(line.trimEnd());line='';}
   line+=character;
  }
  lines.push(line);
 }
 return lines;
}

function drawPage(context,text,color,glowing){
 let size=20,lines;
 for(;size>5;size--){
  context.font=size+'px "Microsoft YaHei", monospace';
  lines=wrap(text,context,102);
  if(lines.length*size*1.2<=124)break;
 }
 const spacing=Math.min(size*1.2,124/lines.length);
 const top=64-(lines.length-1)*spacing/2;
 context.textBaseline='middle';
 context.textAlign='center';
 context.fillStyle='#'+color.toString(16).padStart(6,'0');
 context.strokeStyle=color===0x1d1d21?'#bdb8a6':'#252121';
 context.lineWidth=1.5;
 for(const [row,line] of lines.entries()){
  if(glowing)context.strokeText(line,53,top+row*spacing,102);
  context.fillText(line,53,top+row*spacing,102);
 }
}

export function noticeBoardPart(appearance){
 const {map_colors:colors,text,glowing,color=0x1d1d21}=appearance;
 if(!colors&&!text)return null;
 const key=JSON.stringify([colors,text,glowing,color]);
 let material=materials.get(key);
 if(!material){
  const canvas=document.createElement('canvas');
  canvas.width=colors?128:106;canvas.height=128;
  const context=canvas.getContext('2d');
  if(colors){if(!drawSavedMap(context,colors))return null;}else drawPage(context,text,color,glowing);
  const map=new THREE.CanvasTexture(canvas);
  map.colorSpace=THREE.SRGBColorSpace;map.magFilter=THREE.NearestFilter;map.minFilter=THREE.NearestFilter;
  const Material=glowing?THREE.MeshBasicMaterial:THREE.MeshLambertMaterial;
  material=new Material({map,alphaTest:.1});
  if(materials.size>=128)materials.delete(materials.keys().next().value);
  materials.set(key,material);
 }
 const geometry=new THREE.PlaneGeometry(colors?1:10/16,colors?1:12/16);
 geometry.rotateY(Math.PI).translate(.5,.5,-.008);
 return {geometry,material};
}
// Supplementaries notice board rendering.
