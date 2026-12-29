import * as THREE from 'three';

// Full cubes have six axis-aligned planes. Bake just their UV transforms
// (including rotated log ends and the separate grass overlay) into 16x16
// texture layers. Every other model keeps its original list of oriented quads.
function cubeLayers(faces,layers,cache){
 const sides=Array.from({length:6},()=>[]);
 for(const face of faces){
  const u=new THREE.Vector3().fromArray(face,3),v=new THREE.Vector3().fromArray(face,6);
  const n=v.clone().cross(u).toArray();
  const axis=n.findIndex(a=>Math.abs(a)===1);
  if(axis<0||u.lengthSq()!==1||v.lengthSq()!==1||face[axis]!==Number(n[axis]>0))return;
  for(let i=0;i<3;i++)if(![0,1].includes(face[i])||![0,1].includes(face[i]+face[3+i]+face[6+i]))return;
  sides[axis*2+Number(n[axis]>0)].push(face);
 }
 if(sides.some(s=>!s.length))return;
 return sides.map((side,k)=>{
  const key=JSON.stringify(side);
  if(cache.has(key))return cache.get(key);
  const axis=k>>1,data=new Uint8Array(1024);
  for(let j=0;j<16;j++)for(let i=0;i<16;i++){
   const a=(i+.5)/16,b=(j+.5)/16;
   const point=axis===0?[k&1,b,a]:axis===1?[a,k&1,b]:[a,b,k&1];
   for(const q of side){
    const dot=t=>(point[0]-q[0])*q[t]+(point[1]-q[1])*q[t+1]+(point[2]-q[2])*q[t+2];
    const u=dot(3),v=dot(6);
    const uv=n=>Math.max(0,Math.min(15,Math.floor(q[9+n]+u*q[11+n]+v*q[13+n])));
    const index=(uv(1)*16+uv(0))*4;
    const source=layers[q[15]];
    if(source[index+3]>=8)data.set(source.subarray(index,index+4),(j*16+i)*4);
   }
  }
  const id=layers.length;
  cache.set(key,id);layers.push(data);
  return id;
 });
}

export function volumeModels(info){
 const tex=Uint8Array.from(atob(info.rgba16),c=>c.charCodeAt(0));
 const layers=[];
 for(let i=0;i<tex.length;i+=1024)layers.push(tex.subarray(i,i+1024));
 const cache=new Map(),shapes=info.geometry.blocks.map(()=>[0,0,0,0]),faces=[];
 let variantCount=0,cubes=0;
 for(const [id,model] of info.geometry.blocks.entries()){
  const {name,variants}=model;
  const kind=name.endsWith('leaves')?1:name.includes('glass')?2:name.includes('lantern')||name.endsWith('froglight')?3:
   name==='water'||name==='seagrass'?4:name.includes('grass')||name==='fern'||name==='moss_block'?5:0;
  const total=variants.reduce((s,v)=>s+v.weight,0);
  shapes[id]=[shapes.length,variants.length,total,kind];
  for(const {q,weight} of variants){
   variantCount++;
   const ids=cubeLayers(q,layers,cache);
   if(ids){
    const pair=k=>(ids[k]|(ids[k+1]<<16))>>>0;
    shapes.push([pair(0),pair(2),pair(4),(0x80000000|weight)>>>0]);cubes++;
   }else{
    shapes.push([faces.length/16,q.length,0,weight]);
    for(const face of q)faces.push(...face);
   }
  }
 }
 const pixels=new Uint8Array(layers.length*1024);
 for(let i=0;i<layers.length;i++)pixels.set(layers[i],i*1024);
 const records=new Uint32Array(4096*Math.max(1,Math.ceil(shapes.length/1024)));
 for(let i=0;i<shapes.length;i++)records.set(shapes[i],4*i);
 const coords=new Float32Array(4096*Math.max(1,Math.ceil(faces.length/4096)));coords.set(faces);
 return {pixels,records,coords,variantCount,cubes,quads:faces.length/16};
}

const vertexShader=`
 uniform vec3 forwardDir;
 uniform vec3 rightDir;
 uniform vec3 upDir;
 out vec3 beam;
 void main(){
  beam=forwardDir+position.x*rightDir+position.y*upDir;
  gl_Position=vec4(position.xy,1.,1.);
 }`;

// An 8x8 packet stores only a conservative ray start, never a color or a
// replacement hit. Bound the *whole* pixel cone against four adjacent cells,
// refining only where the cone approaches occupied space. Each output sample
// still intersects its own blocks, including cutouts and transparent faces.
const packetShader=`
 precision highp usampler2D;
 precision highp int;
 uniform usampler2D limits;
 uniform vec3 eye;
 uniform ivec3 extent;
 uniform vec3 rightDir;
 uniform vec3 upDir;
 uniform vec2 pixelSpread;
 uniform int topLimit;
 in vec3 beam;
 out vec4 frag;
 float emptyPrefix(){
  vec3 delta=abs(rightDir)*pixelSpread.x+abs(upDir)*pixelSpread.y+vec3(.00001);
  vec3 lower=beam-delta,upper=beam+delta;
  float t=0.;
  if(eye.y>=float(topLimit)){
   if(lower.y>=0.)return 1.e10;
   t=(float(topLimit)-eye.y)/lower.y;
  }
  vec2 positive=1./max(upper.xz,vec2(.0000001));
  vec2 negative=1./min(lower.xz,vec2(-.0000001));
  ivec2 last=(extent.xz>>2)-1;
  int level=3;
  for(int k=0;k<24;k++){
   float pitch=float(4<<(level*2));
   vec2 center=eye.xz+beam.xz*t;
   vec2 low=floor(center/pitch-.5)*pitch;
   vec2 high=low+pitch*2.;
   if(any(lessThan(center-delta.xz*t,low))||any(greaterThan(center+delta.xz*t,high)))break;
   ivec2 a=clamp(ivec2(low)>>2,ivec2(0),last);
   ivec2 b=clamp(ivec2(low+pitch)>>2,ivec2(0),last);
   uvec4 samples=uvec4(texelFetch(limits,a,0).x,texelFetch(limits,ivec2(a.x,b.y),0).x,
                       texelFetch(limits,ivec2(b.x,a.y),0).x,texelFetch(limits,b,0).x);
   samples=(samples>>uint(level*8))&255u;
   uint m=max(max(samples.x,samples.y),max(samples.z,samples.w));
   float ceiling=m==255u?512.:float(m)*2.;
   if(eye.y+t*lower.y<=ceiling+.025){
    if(level==0)break;
    level--;
    continue;
   }
   vec2 t1=mix(vec2(1.e10),(high-eye.xz)*positive,greaterThan(upper.xz,vec2(0.)));
   vec2 t2=mix(vec2(1.e10),(low-eye.xz)*negative,lessThan(lower.xz,vec2(0.)));
   float ty=lower.y<0.?(ceiling-eye.y)/lower.y:1.e10;
   float nextT=min(ty,min(min(t1.x,t1.y),min(t2.x,t2.y)));
   if(nextT<t+.005)break;
   t=nextT;
   if(t>=1.e8)break;
  }
  return t;
 }
 void main(){
  uint n=uint(clamp(floor(emptyPrefix()*16.-2.),0.,16777215.));
  frag=vec4(vec3(uvec3(n,n>>8u,n>>16u)&255u)/255.,1.);
 }
`;

const fragmentShader=`
 precision highp usampler2D;
 precision highp sampler2DArray;
 precision highp int;
 uniform usampler2D columns;
 uniform usampler2D intervals;
 uniform usampler2D limits;
 uniform usampler2D models;
 uniform sampler2D planes;
 uniform sampler2DArray maps;
 uniform sampler2D packets;
 uniform bool skipPackets;
 uniform vec2 viewportSize;
 uniform ivec3 origin;
 uniform ivec3 extent;
 uniform vec3 eye;
 uniform float footprint;
 uniform float day;
 uniform float mist;
 uniform int waterTex;
 uniform int topLimit;
 in vec3 beam;
 out vec4 frag;
 const vec3 pale=vec3(.843,.910,.925);
 const uint mask=0x7fffffu;
 uvec4 model(uint index){
  return texelFetch(models,ivec2(index&1023u,index>>10u),0);
 }
 uvec4 spans(uint index){
  return texelFetch(intervals,ivec2(index&4095u,index>>12u),0);
 }
 uint seed(ivec3 p){
  uint v=(uint(p.x)*3129871u)^(uint(p.z)*116129781u)^uint(p.y);
  v=(v^(v>>16u))*0x45d9f3bu;return v^(v>>16u);
 }
 uvec4 variant(uvec4 record,ivec3 xyz){
  uvec4 q=model(record.x);
  if(record.y>1u){
   uint value=seed(xyz+origin)%record.z;
   for(uint i=1u;i<record.y;i++){
    uint weight=q.w&0x7fffffffu;
    if(value<weight)break;
    value-=weight;q=model(record.x+i);
   }
  }
  return q;
 }
 int highest(ivec2 p){
  if(any(lessThan(p,ivec2(0)))||any(greaterThanEqual(p,extent.xz)))return 0;
  uint a=texelFetch(columns,p,0).r;
  return a==0u?0:int(a>>23u)+1;
 }
 vec3 shade(vec3 rgb,vec3 n,ivec3 cell,uint kind){
  float direct=max(0.,dot(n,vec3(-.48,.81,-.44)));
  float h=float(cell.y+1);
  float dx=float(highest(cell.xz+ivec2(1,0)));
  float dz=float(highest(cell.xz+ivec2(0,1)));
  float nx=float(highest(cell.xz-ivec2(1,0)));
  float nz=float(highest(cell.xz-ivec2(0,1)));
  float ao=dot(clamp(vec4(dx,dz,nx,nz)-h,0.,2.),vec4(1.));
  float shadow=clamp(max(nx,nz)-h,0.,1.);
  vec3 lit=rgb*(vec3(.746,.791,.858)*(.88+.14*n.y)+vec3(.524,.444,.32)*direct*(1.-.94*shadow));
  lit*=1.-ao*(kind==1u?.025:.035);
  if(kind==1u||kind==5u)lit*=vec3(1.045,1.058,.986);
  return kind==3u?rgb*1.32+vec3(.031,.012,0.):lit*day;
 }
 // Intersect the actual model in block-local coordinates. Do not expand a
 // stair, plant, fence or lantern to a cube, even for a subpixel hit.
 bool intersectBlock(uvec4 shape,vec3 p,vec3 d,vec3 inverseDir,float lod,
                     out vec3 color,out vec3 normal){
  if(shape.w>=0x80000000u){
   vec3 nearT=(step(d,vec3(0.))-p)*inverseDir;
   int a=nearT.x>nearT.y?0:1;
   if(nearT.z>nearT[a])a=2;
   if(nearT[a]<-.02)return false;
   bool plus=d[a]<0.;
   normal=vec3(0.);normal[a]=plus?1.:-1.;
   uint slot=(shape[a]>>(plus?16u:0u))&65535u;
   vec3 hit=p+d*nearT[a];
   vec2 tex=a==0?hit.zy:(a==1?hit.xz:hit.xy);
   vec4 v=textureLod(maps,vec3(clamp(tex,.0001,.9999),float(slot)),lod);
   color=v.rgb;return v.a>.07;
  }
  float closest=1.e9;
  for(uint j=0u;j<shape.y;j++){
   uint f=shape.x+j;
   ivec2 at=ivec2((f&255u)*4u,f>>8u);
   vec4 a=texelFetch(planes,at,0);
   vec4 b=texelFetch(planes,at+ivec2(1,0),0);
   vec4 c=texelFetch(planes,at+ivec2(2,0),0);
   vec3 u=vec3(a.w,b.xy),v=vec3(b.zw,c.x),n=cross(v,u);
   float slope=dot(n,d);
   if(slope>=-1.e-8)continue;
   float t=dot(a.xyz-p,n)/slope;
   if(t<-.01||t>closest+.00005)continue;
   vec3 hit=p+d*t-a.xyz;
   vec2 k=vec2(dot(hit,u)/dot(u,u),dot(hit,v)/dot(v,v));
   if(any(lessThan(k,vec2(-.0002)))||any(greaterThan(k,vec2(1.0002))))continue;
   vec4 e=texelFetch(planes,at+ivec2(3,0),0);
   vec2 uv=(c.yz+k.x*vec2(c.w,e.x)+k.y*e.yz)/16.;
   vec4 albedo=textureLod(maps,vec3(clamp(uv,.0001,.9999),e.w),lod);
   if(albedo.a<.032)continue;
   closest=t;normal=normalize(n);color=albedo.rgb;
  }
  return closest<1.e8;
 }
 uint spanAt(uint head,int y){
  uint offset=(head&mask)-1u;
  uvec4 row=spans(offset);
  // The first interval necessarily ends at the exact top of this column.
  if(uint(y)>=(row.x&511u))return (row.x>>18u)&8191u;
  for(int j=0;j<128;j++){
   bvec4 matchRow=greaterThanEqual(uvec4(y),row&511u);
   if(any(matchRow)){
    uint v=matchRow.x?row.x:matchRow.y?row.y:matchRow.z?row.z:row.w;
    return uint(y)<=((v>>9u)&511u)?(v>>18u)&8191u:0u;
   }
   if((row.w>>31u)!=0u)return 0u;
   row=spans(++offset);
  }
  return 0u;
 }
 vec3 trace(vec3 d){
  vec3 sky=mix(pale,vec3(.455,.698,.847),clamp(d.y*1.7,0.,1.))*day;
  d=mix(d,vec3(.0000001),lessThan(abs(d),vec3(.0000001)));
  vec3 inv=1./d;
  vec3 lo=-eye*inv,hi=(vec3(extent.x,float(topLimit),extent.z)-eye)*inv;
  vec3 nearT=min(lo,hi),farT=max(lo,hi);
  float t0=max(0.,max(nearT.x,max(nearT.y,nearT.z)));
  if(skipPackets){
   vec2 group=gl_FragCoord.xy*vec2(textureSize(packets,0))/viewportSize;
   uvec3 v=uvec3(texelFetch(packets,ivec2(group),0).rgb*255.+.5);
   float start=float(v.x|(v.y<<8u)|(v.z<<16u))*(1./16.)*length(beam);
   t0=max(t0,start);
  }
  float end=min(farT.x,min(farT.y,farT.z))-t0;
  if(end<=0.)return sky;
  vec3 org=eye+t0*d;
  ivec3 dir=ivec3(step(vec3(0.),d));
  float t=.002,water=-1.,distanceHit=end;
  float trans=1.;
  vec3 sum=vec3(0.),result=sky;
  // Skip provably empty 3-D boxes. Bounds have no colors, UVs or block IDs.
  // A visible sample is produced only by a hit in the interval dictionary.
  for(int iteration=0;iteration<2*(extent.x+extent.y+extent.z+4);iteration++){
   if(t>=end)break;
   vec3 point=org+t*d;
   ivec3 cell=ivec3(floor(point));
   if(any(lessThan(cell,ivec3(0)))||any(greaterThanEqual(cell,extent)))break;
   uvec2 bounds=texelFetch(limits,cell.xz>>2,0).rg;
   ivec4 heights=ivec4((uvec4(bounds.x)>>uvec4(0,8,16,24))&255u)*2;
   int scale=0;
   float ty=1.e20;
   if(cell.y>=heights.x){
    int level=cell.y>=heights.w?3:cell.y>=heights.z?2:cell.y>=heights.y?1:0;
    int ceiling=heights[level];
    if(ceiling!=510){
     scale=4<<(level*2);
     if(d.y<0.)ty=(float(ceiling)-org.y)*inv.y;
    }
   }else if(bounds.y!=0u){
    // Skip only the verified contiguous liquid interior. The entry,
    // exit, bank, bridge footings and aquatic plants are still intersected.
    int low=int(bounds.y&511u),high=int((bounds.y>>9u)&511u);
    if(cell.y>=low&&cell.y<=high){
     if(water<0.)water=t;
     scale=int(bounds.y>>18u);
     ty=(float(d.y<0.?low:high+1)-org.y)*inv.y;
    }
   }
   if(scale>0){
    ivec2 edge=(cell.xz&ivec2(-scale))+dir.xz*scale;
    vec2 side=(vec2(edge)-org.xz)*inv.xz;
    t=max(t,min(ty,min(side.x,side.y)))+.0015;
    if(water>=0.&&t-water>100.)break;
    continue;
   }
   vec3 b=(vec3(cell+dir)-org)*inv;
   float edge=min(b.x,b.z);
   uint head=texelFetch(columns,cell.xz,0).r;
   int top=int(head>>23u)+1;
   if(head==0u||cell.y>=top){
    float low=head!=0u&&d.y<0.?(float(top)-org.y)*inv.y:1.e20;
    t=max(t,min(edge,low))+.0015;
    continue;
   }
   uint state=spanAt(head,cell.y);
   if(state!=0u){
    uvec4 entry=model(state);
    if(entry.w==4u&&water<0.)water=t;
    if(entry.y!=0u){
     uvec4 shape=variant(entry,cell);
     vec3 color,n;
     float lod=clamp(log2(max(.01,(t0+t)*footprint)),0.,4.);
     if(intersectBlock(shape,point-vec3(cell),d,inv,lod,color,n)){
      color=shade(color,n,cell,entry.w);
      if(entry.w==2u&&trans>.15){sum+=trans*.48*color;trans*=.52;}
      else{result=color;distanceHit=t;break;}
     }
    }
   }
   t=max(t,min(edge,b.y))+.0015;
   if(water>=0.&&t-water>100.)break;
  }
  if(water>=0.){
   float depth=max(0.,t-water);
   vec3 surface=org+water*d;
   float v=textureLod(maps,vec3(fract(surface.xz),float(waterTex)),clamp(log2(max(.01,(t0+water)*footprint)),0.,4.)).r;
   float deep=min(1.,depth*.056);
   vec3 waterColor=mix(mix(vec3(.122,.514,.624)+vec3((v-.65)*.045),vec3(.106,.384,.557),deep),vec3(.082,.224,.388),min(1.,depth/99.));
   result=mix(result,waterColor*day,.39+.60*deep);distanceHit=water;
  }
  if(water<0.&&distanceHit==end&&trans==1.)return sky;
  return mix((sum+result*trans)*vec3(1.03,1.02,1.01),sky,clamp((t0+distanceHit)*mist-.17,0.,.29));
 }
 void main(){frag=vec4(trace(normalize(beam)),1.);}
`;

function table(data,w,h,integer=true){
 const t=new THREE.DataTexture(data,w,h,THREE.RGBAIntegerFormat,THREE.UnsignedIntType);
 if(!integer){t.format=THREE.RGBAFormat;t.type=THREE.FloatType;}
 t.needsUpdate=true;
 return t;
}
function typed(data){
 return new Uint32Array(data instanceof ArrayBuffer?data:new Uint8Array(data).buffer);
}

// The fullscreen triangle is at the far depth. A previously rasterized opaque
// model rejects its covered samples before the traversal shader runs.
export class BlockVolume{
 constructor(g){
  this.host=g;
  this.info=g.job.info;
  this.uniforms={};
  this.resources=[];
  this.words=0;
  this.progress=0;
 }
 texture(key,t){
  this.resources.push(t);this.uniforms[key]={value:t};
  return t;
 }
 async fetch(part=0,y=0,n=0){
  const g=this.host;
  return typed(await g.invoke('whole_geometry',{token:g.job.token,page:[part,y,n]}));
 }
 async upload(key,part,w,h,length,channels=1){
  const g=this.host,gl=g.renderer.getContext();
  if(w>g.renderer.capabilities.maxTextureSize||h>g.renderer.capabilities.maxTextureSize)throw Error('体素表超出设备尺寸限制');
  const format=channels===4?THREE.RGBAIntegerFormat:channels===2?THREE.RGIntegerFormat:THREE.RedIntegerFormat;
  const tex=this.texture(key,new THREE.DataTexture(null,w,h,format,THREE.UnsignedIntType));
  tex.source.dataReady=false;tex.needsUpdate=true;
  g.renderer.initTexture(tex);
  const handle=g.renderer.properties.get(tex).__webglTexture;
  if(!handle)throw Error('全景体素表无法上传');
  const stride=w*channels,step=Math.max(1,Math.floor(1048576/stride));
  let cursor=0;
  const task=async()=>{
   while(!g.dead&&cursor<h){
    const row=cursor,count=Math.min(h-row,step);
    cursor+=count;
    const len=Math.min(length-row*stride,count*stride);
    let a=await this.fetch(part,row*stride,len);
    if(g.dead)return;
    if(a.length!==len)throw Error('全景体素页不完整');
    if(len!==count*stride){const full=new Uint32Array(count*stride);full.set(a);a=full;}
    if(part===1){
     for(let z=0,j=0;z<count;z++){
      const start=((row+z)>>5)*g.nx;
      for(let x=0;x<w;x++,j++){
       const high=a[j]?(a[j]>>>23)+1:0,k=start+(x>>5);
       if(high>g.heights[k])g.heights[k]=high;
       if(high>this.high)this.high=high;
      }
     }
    }
    const old=gl.getParameter(gl.TEXTURE_BINDING_2D);
    const flip=gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
    const alpha=gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
    try{
     gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
     gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
     gl.bindTexture(gl.TEXTURE_2D,handle);
     gl.texSubImage2D(gl.TEXTURE_2D,0,0,row,w,count,channels===4?gl.RGBA_INTEGER:channels===2?gl.RG_INTEGER:gl.RED_INTEGER,gl.UNSIGNED_INT,a);
    }finally{
     gl.bindTexture(gl.TEXTURE_2D,old);
     gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,flip);
     gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,alpha);
    }
    this.progress+=len;g.progress(Math.min(99,Math.floor(100*this.progress/this.words)));
   }
  };
  await Promise.all([task(),task()]);
  if(!g.dead&&(gl.isContextLost()||gl.getError()!==gl.NO_ERROR))throw Error('体素索引上传失败');
 }
 async load(){
  const g=this.host,info=this.info;
  const [w,h,d]=info.dimensions;
  const [columns,runs,limits,a,b]=await this.fetch();
  if(g.dead)return;
  this.nonAir=a+b*4294967296;
  if(columns!==w*d||limits*8!==columns||this.nonAir!==info.non_air||!runs||runs%4)throw Error('方块计数与存档不符');
  this.words=columns+runs+limits;this.high=0;
  const {pixels,records,coords,variantCount,cubes,quads}=volumeModels(info);
  this.variants=variantCount;this.cubes=cubes;this.quads=quads;
  const layers=pixels.length/1024;
  if(layers>g.renderer.getContext().getParameter(g.renderer.getContext().MAX_ARRAY_TEXTURE_LAYERS))throw Error('模型材质数量超出显卡上限');
  const atlas=this.texture('maps',new THREE.DataArrayTexture(pixels,16,16,layers));
  atlas.generateMipmaps=true;atlas.magFilter=THREE.NearestFilter;
  atlas.minFilter=THREE.LinearMipmapLinearFilter;atlas.needsUpdate=true;
  this.texture('models',table(records,1024,records.length/4096));
  this.texture('planes',table(coords,1024,coords.length/4096,false));
  try{
   await this.upload('columns',1,w,d,columns);
   if(g.dead)return;
   await this.upload('intervals',2,4096,Math.ceil(runs/16384),runs,4);
   if(g.dead)return;
   await this.upload('limits',3,w/4,d/4,limits,2);
  }finally{if(!g.dead)await this.fetch(4).catch(()=>{});}
  if(g.dead)return;
  Object.assign(this.uniforms,{extent:{value:info.dimensions},origin:{value:info.origin},
   day:g.uniforms.day,mist:g.uniforms.mist,eye:{value:new THREE.Vector3()},footprint:{value:0},
   forwardDir:{value:new THREE.Vector3()},upDir:{value:new THREE.Vector3()},rightDir:{value:new THREE.Vector3()},
   topLimit:{value:this.high},waterTex:{value:info.geometry.water}});
  const mat=new THREE.ShaderMaterial({uniforms:this.uniforms,glslVersion:THREE.GLSL3,vertexShader,fragmentShader,
   depthTest:true,depthWrite:false,depthFunc:THREE.LessEqualDepth,toneMapped:false});
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
  this.target=new THREE.WebGLRenderTarget(1,1,{depthBuffer:false,minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter});
  Object.assign(this.uniforms,{packets:{value:this.target.texture},skipPackets:{value:false},
     viewportSize:{value:new THREE.Vector2()},pixelSpread:{value:new THREE.Vector2()}});
  const packetMaterial=new THREE.ShaderMaterial({uniforms:this.uniforms,glslVersion:THREE.GLSL3,vertexShader,fragmentShader:packetShader,depthTest:false,depthWrite:false,toneMapped:false});
  this.prepass=new THREE.Scene();
  const pass=new THREE.Mesh(geo,packetMaterial);pass.frustumCulled=false;this.prepass.add(pass);
  this.resources.push(packetMaterial,this.target);
  this.mesh=new THREE.Mesh(geo,mat);this.mesh.frustumCulled=false;
  this.mesh.renderOrder=100;
  g.root.add(this.mesh);
  this.resources.push(mat,geo);
 }
 update(camera){
  if(!this.mesh)return;
  const u=this.uniforms,f=Math.tan(camera.fov*Math.PI/360);
  u.eye.value.copy(this.host.position);
  u.forwardDir.value.set(0,0,-1).applyQuaternion(camera.quaternion);
  u.rightDir.value.set(f*camera.aspect,0,0).applyQuaternion(camera.quaternion);
  u.upDir.value.set(0,f,0).applyQuaternion(camera.quaternion);
  u.footprint.value=32*f/this.host.renderer.domElement.height;
 }
 accelerate(renderer,camera){
  const {width,height}=renderer.domElement;
  const w=Math.ceil(width/8),h=Math.ceil(height/8);
  this.target.setSize(w,h);
  this.uniforms.skipPackets.value=true;
  this.uniforms.viewportSize.value.set(width,height);
  this.uniforms.pixelSpread.value.set(1/w,1/h);
  const previous=renderer.getRenderTarget();
  try{
   renderer.setRenderTarget(this.target);
   renderer.render(this.prepass,camera);
  }finally{renderer.setRenderTarget(previous);}
 }
 dispose(){
  this.mesh?.removeFromParent();
  for(const t of this.resources)t.dispose();
  this.resources=[];
 }
}
