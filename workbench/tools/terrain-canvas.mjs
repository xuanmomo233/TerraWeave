import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {deflateSync,inflateSync,crc32} from 'node:zlib';
import {brushCells,sculptTerrain,paintTerrain,terrainBiomes} from './terrain-brushes.mjs';
import {plant,terrainMaterials} from './terrain-generator.mjs';

const tileSize=128;
const channels=[['elevation',Float32Array],['waterLevels',Int16Array],['surface',Uint8Array],
 ['treeDensity',Float32Array],['geology',Uint8Array],['biome',Uint8Array],['dunes',Uint8Array],['lakeMargin',Uint8Array],['biomeOverride',Uint8Array]];
const bytesPerColumn=channels.reduce((sum,[,type])=>sum+type.BYTES_PER_ELEMENT,0);
const rock=new Set(['stone','andesite','tuff','terracotta','red_sandstone','sandstone','calcite','basalt','blackstone']);

export function initializeCanvas(field){
 const length=field.width*field.depth;
 field.waterLevels=Int16Array.from(field.wet,(wet,i)=>wet||field.highWet[i]?field.waterY:-65);
 field.treeDensity??=new Float32Array(length).fill(1);
 for(const [key,type] of channels)field[key]??=new type(length);
 return field;
}

function refreshHeights(field){
 const {width,depth,elevation}=field;
 field.ground=Int16Array.from(elevation,Math.floor);
 field.slopes=new Float32Array(elevation.length);
 for(let z=0;z<depth;z++)for(let x=0;x<width;x++){
  const i=z*width+x;
  const dx=elevation[i+Number(x+1<width)]-elevation[i-Number(x>0)];
  const dz=elevation[i+(z+1<depth?width:0)]-elevation[i-(z?width:0)];
  field.slopes[i]=Math.hypot(dx,dz)*.5;
 }
}

export function finishCanvas(field){
 refreshHeights(field);
 const {ground,waterLevels,surface}=field;
 field.wet=new Uint8Array(ground.length);
 field.highWet=new Uint8Array(ground.length);
 const counts={land:0,wet:0,shallow:0,tidal:0,snow:0,rock:0,lo:Infinity,hi:-Infinity};
 for(let i=0;i<ground.length;i++){
  const y=ground[i],depth=waterLevels[i]-y,material=terrainMaterials[surface[i]];
  if(waterLevels[i]>-65){
   field.highWet[i]=Number(depth> -2);
   if(depth> -2&&depth<=2)counts.tidal++;
  }
  if(depth>0){field.wet[i]=1;counts.wet++;if(depth<=3)counts.shallow++;}
  else counts.land++;
  counts.lo=Math.min(counts.lo,y);counts.hi=Math.max(counts.hi,y);
  if(material==='snow_block')counts.snow++;
  if(rock.has(material))counts.rock++;
 }
 field.counts=counts;
 field.trees=plant(field,Math.max(.63,Math.min(field.width,field.depth)/192));
 return field;
}

export function editCanvas(field,brushes){
 for(const brush of brushes){
  if(brush.kind==='water'){
   brushCells(field,brush,(i,weight)=>{if(weight>=.5)field.waterLevels[i]=brush.height;});
  }else if(brush.kind==='biome'){
   const biome=terrainBiomes.indexOf(brush.biome);
   brushCells(field,brush,(i,weight)=>{if(weight>=.5)field.biomeOverride[i]=biome;});
  }else if(brush.kind==='material'||brush.kind==='trees'){
   field.ground=Int16Array.from(field.elevation,Math.floor);
   paintTerrain(field,[brush],terrainMaterials);
  }else sculptTerrain(field,[brush]);
 }
 return finishCanvas(field);
}

function visitTiles(width,depth,visit){
 for(let z=0;z<depth;z+=tileSize)for(let x=0;x<width;x+=tileSize)
  visit(x,z,Math.min(tileSize,width-x),Math.min(tileSize,depth-z));
}
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
export function dirtyTiles(field,brushes){
 const result=new Set(),columns=Math.ceil(field.width/tileSize);
 for(const brush of brushes){
  const reach=brush.shape==='polygon'?brush.feather:brush.radius;
  const xs=brush.points.map(point=>point[0]),zs=brush.points.map(point=>point[1]);
  const left=Math.max(0,Math.floor((Math.min(...xs)-reach)/tileSize));
  const top=Math.max(0,Math.floor((Math.min(...zs)-reach)/tileSize));
  const right=Math.floor(Math.min(field.width-1,Math.max(...xs)+reach)/tileSize);
  const bottom=Math.floor(Math.min(field.depth-1,Math.max(...zs)+reach)/tileSize);
  for(let z=top;z<=bottom;z++)for(let x=left;x<=right;x++)result.add(z*columns+x);
 }
 return result;
}

export function saveCanvas(folder,field,previous,dirty){
 fs.mkdirSync(folder,{recursive:true});
 const tiles=[];
 visitTiles(field.width,field.depth,(x,z,w,h)=>{
  if(previous?.format===2&&dirty&&!dirty.has(tiles.length)){tiles.push(previous.tiles[tiles.length]);return;}
  const raw=Buffer.allocUnsafe(w*h*bytesPerColumn);
  let offset=0;
  for(const [key,type] of channels){
   const data=field[key],size=type.BYTES_PER_ELEMENT;
   for(let row=0;row<h;row++){
    const start=(z+row)*field.width+x;
    Buffer.from(data.buffer,data.byteOffset+start*size,w*size).copy(raw,offset);
    offset+=w*size;
   }
  }
  const id=hash(raw),target=path.join(folder,id+'.bin');
  if(!fs.existsSync(target)){
   const temp=target+'.'+randomUUID();
   try{fs.writeFileSync(temp,deflateSync(raw));fs.renameSync(temp,target);}
   finally{fs.rmSync(temp,{force:true});}
  }
  tiles.push(id);
 });
 return {format:2,tile_size:tileSize,tiles,arch:field.arch??null};
}

export function loadCanvas(folder,record){
 const {width,depth,seed,kind,waterY,layout,terrainProfile=1}=record.options;
 const {tiles,arch,tile_size}=record.canvas;
 if(tile_size!==tileSize||![width,depth].every(n=>Number.isSafeInteger(n)&&n>=1&&n<=4096)||
    tiles.length!==Math.ceil(width/tileSize)*Math.ceil(depth/tileSize))throw Error('地形图块索引无效');
 const field={width,depth,seed,kind,waterY,layout,arch,terrainProfile};
 for(const [key,type] of channels)field[key]=new type(width*depth);
 let index=0;
 visitTiles(width,depth,(x,z,w,h)=>{
  const id=tiles[index++];
  if(!/^[a-f0-9]{64}$/.test(id))throw Error('地形图块标识无效');
  const withBiomes=record.canvas.format===2;
  const length=w*h*(withBiomes?bytesPerColumn:bytesPerColumn-1),raw=inflateSync(fs.readFileSync(path.join(folder,id+'.bin')),{maxOutputLength:length});
  if(raw.length!==length||hash(raw)!==id)throw Error('地形图块内容校验失败');
  let offset=0;
  for(const [key,type] of withBiomes?channels:channels.slice(0,-1)){
   const data=field[key],size=type.BYTES_PER_ELEMENT;
   for(let row=0;row<h;row++){
    const start=(z+row)*width+x;
    raw.copy(Buffer.from(data.buffer,data.byteOffset+start*size,w*size),0,offset,offset+w*size);
    offset+=w*size;
   }
  }
 });
 return finishCanvas(field);
}

export function biomeAt(field,i){
 const painted=field.biomeOverride?.[i];
 return painted?terrainBiomes[painted]:field.wet[i]?'river':['plains','taiga','desert','jungle'][field.biome?.[i]??0];
}

// Grayscale PNG scanlines retain the full unsigned sample before scaling to world Y.
export function importHeightmap(file,width,depth,minY,maxY){
 if(!Number.isFinite(minY)||!Number.isFinite(maxY)||minY< -64||maxY>298||minY>=maxY)throw Error('高度图标高范围无效');
 if(typeof file!=='string'||!path.isAbsolute(file)||fs.statSync(file).size>64*1024*1024)throw Error('请提供本地灰度 PNG 的绝对路径');
 const bytes=fs.readFileSync(file);
 if(!bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))throw Error('需要灰度 PNG 高度图');
 let offset=8,step=0,ended=false;
 const parts=[];
 while(offset+12<=bytes.length){
  const len=bytes.readUInt32BE(offset),end=offset+8+len;
  if(end+4>bytes.length||crc32(bytes.subarray(offset+4,end))!==bytes.readUInt32BE(end))throw Error('PNG 数据损坏');
  const type=bytes.toString('ascii',offset+4,offset+8),data=bytes.subarray(offset+8,end);
  if(type==='IHDR'){
   if(offset!==8||len!==13||data.readUInt32BE()!==width||data.readUInt32BE(4)!==depth||
    ![8,16].includes(data[8])||data.subarray(9).some(value=>value!==0))throw Error('需要与画布同尺寸的 8/16 位非交错灰度 PNG');
   step=data[8]/8;
  }else if(type==='IDAT')parts.push(data);
  else if(type==='IEND'){ended=true;break;}
  offset=end+4;
 }
 if(!ended||!step||!parts.length)throw Error('PNG 缺少图像数据');
 const stride=width*step,expected=(stride+1)*depth,rows=inflateSync(Buffer.concat(parts),{maxOutputLength:expected});
 if(rows.length!==expected)throw Error('PNG 行长度不匹配');
 const values=new Float32Array(width*depth);
 for(let z=0;z<depth;z++){
  const at=z*(stride+1)+1,filter=rows[at-1];
  if(filter>4)throw Error('无效的 PNG 滤波器');
  for(let n=0;n<stride;n++){
   const a=n>=step?rows[at+n-step]:0,b=z?rows[at+n-stride-1]:0,c=z&&n>=step?rows[at+n-step-stride-1]:0;
   const da=Math.abs(b-c),db=Math.abs(a-c),dc=Math.abs(a+b-2*c);
   const paeth=da<=db&&da<=dc?a:db<=dc?b:c;
   rows[at+n]+=[0,a,b,Math.floor((a+b)/2),paeth][filter];
  }
  for(let x=0;x<width;x++){
   const sample=step===2?rows.readUInt16BE(at+2*x):rows[at+x];
   values[z*width+x]=minY+(maxY-minY)*sample/(step===2?65535:255);
  }
 }
 return values;
}
