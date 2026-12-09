const light=(r,g,b)=>r*0.2126+g*0.7152+b*0.0722;
function palette(bytes,mask){
 const unique=new Map();
 for(let i=0;i<bytes.length;i+=4){
  if(!bytes[i+3]||mask&&!mask[i+3])continue;
  const rgb=[bytes[i],bytes[i+1],bytes[i+2]],id=rgb.join(',');
  if(!unique.has(id))unique.set(id,rgb);
 }
 return [...unique.values()].sort((a,b)=>light(...a)-light(...b));
}

export function recolorWoodPixels(pattern,planks,mask){
 const before=palette(pattern,mask),after=palette(planks);
 if(!before.length||!after.length)return;
 const mapped=new Map(before.map((rgb,index)=>[rgb.join(','),after[Math.round(index*(after.length-1)/Math.max(1,before.length-1))]]));
 for(let i=0;i<pattern.length;i+=4){
  if(!pattern[i+3]||mask&&!mask[i+3])continue;
  const rgb=mapped.get([pattern[i],pattern[i+1],pattern[i+2]].join(','));
  pattern.set(rgb,i);
 }
}

export function woodCanvas(pattern,planks,mask){
 if(pattern.width*pattern.height>262144||planks.width*planks.height>262144)throw Error('木材派生贴图超出尺寸限制');
 const pixels=image=>{
  const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
  const context=canvas.getContext('2d',{willReadFrequently:true});
  context.drawImage(image,0,0);
  return {canvas,context,data:context.getImageData(0,0,canvas.width,canvas.height)};
 };
 const base=pixels(pattern),material=pixels(planks);
 const stencil=mask?.width===pattern.width&&mask?.height===pattern.height?pixels(mask).data.data:undefined;
 recolorWoodPixels(base.data.data,material.data.data,stencil);
 base.context.putImageData(base.data,0,0);
 return base.canvas;
}
// Recolor generated wood variants while retaining the template alpha mask.
