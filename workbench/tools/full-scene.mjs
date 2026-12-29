import fs from 'node:fs'
import path from 'node:path'
import {variantChoices} from './model-variants.mjs'
import {modelProperties} from './block-state-catalog.mjs'
import {PROJECT,ROOT} from './workspace-paths.mjs'
import {assetRoots} from './render-packs.mjs'
import {worldIndex} from './world-surface.mjs'
import {resourcePath} from './resource-location.mjs'
import {baselineMinecraft} from '../minecraft-version.js'

// Internal desktop worker requests. The renderer receives a catalog from the
// current project, never filenames or executable code supplied by the webview.
export function fullSceneSource(){
 const i=worldIndex()
 if(!i.region_directory||!i.chunk_count||i.terrain||i.source_minecraft)throw Error('该存档使用兼容读取器')
 const {revision,world_uuid,minecraft,bounds,min_y,max_y,chunk_count,regions}=i
 return {revision,world_uuid,minecraft,bounds,min_y,max_y,chunk_count,regions:regions.map(({file,x,z})=>({file,x,z}))}
}

export function fullSceneMaterials({palette,revision}){
 const index=worldIndex()
 if(!index.region_directory||index.revision!==revision)throw Error('存档已变化，请刷新实景')
 const assets=path.join(PROJECT,'assets'),version=index.minecraft
 const roots=assetRoots(assets,ROOT).concat(version===baselineMinecraft?assets:path.join(assets,'vanilla',version))
 return compileMaterials(palette,version,roots)
}

export function compileMaterials(palette,version,roots){
 if(!Array.isArray(palette)||palette.length>8192)throw Error('无效调色板')
 const loaded=new Map()
 function read(name){
  if(loaded.has(name))return loaded.get(name)
  if(!/^minecraft\/(blockstates|models)\/[a-z0-9_./-]+\.json$/.test(name)||name.includes('..'))throw Error('不支持的方块资源路径')
  for(const root of roots){
   const f=path.join(root,name)
   const stat=fs.statSync(f,{throwIfNoEntry:false})
   if(!stat?.isFile()||stat.size>2_000_000)continue
   const target=fs.realpathSync(f)
   if(!target.startsWith(fs.realpathSync(root)+path.sep))throw Error('无效的材质包资源')
   const def=JSON.parse(fs.readFileSync(target,'utf8'))
   loaded.set(name,def)
   return def
  }
  throw Error('缺少模型 '+name)
 }
 const materials=new Map()
 function tex(s,tint){
  const k=s+' '+tint
  if(!materials.has(k)){
   const file=resourcePath('textures',s,'.png')
   if(materials.size>=4096||!file.startsWith('minecraft/textures/'))throw Error('不支持的贴图 '+file)
   materials.set(k,{file,tint,id:materials.size})
  }
  return materials.get(k).id
 }
 function shape(name,depth=0){
  if(depth>24)throw Error('模型继承过深')
  const def=read('minecraft/models/'+name.replace('minecraft:','')+'.json')
  if(!def.parent||def.parent.endsWith('builtin/generated'))return def
  const p=shape(def.parent,depth+1)
  return {...p,...def,textures:{...p.textures,...def.textures}}
 }
 const sides=['west','east','down','up','north','south']
 const sub=(a,b)=>a.map((v,j)=>v-b[j])
 function turn(pt,origin,axis,degrees,expand=false){
  let c=Math.cos(degrees*Math.PI/180),s=Math.sin(degrees*Math.PI/180)
  let j='xyz'.indexOf(axis),a=(j+1)%3,b=(j+2)%3
  let d=pt[a]-origin[a],e=pt[b]-origin[b],scale=expand?1/c:1
  const ret=pt.slice()
  ret[a]=origin[a]+scale*(d*c-e*s);ret[b]=origin[b]+scale*(e*c+d*s)
  return ret.map(k=>Math.round(k*1e6)/1e6)
 }
 const center=[8,8,8]
 function quads(apply,name){
  const m=shape(apply.model),out=[]
  for(let e of m.elements??[]){
   let [x,y,z]=e.from,[X,Y,Z]=e.to
   function tr(p){
    let r=e.rotation
    if(r)p=turn(p,r.origin,r.axis,r.angle,r.rescale)
    if(apply.x)p=turn(p,center,'x',-apply.x)
    if(apply.y)p=turn(p,center,'y',-apply.y)
    return p.map(k=>k/16)
   }
   const vectors=[
    [[x,Y,z],[x,Y,Z],[x,y,z],[z,16-Y,Z,16-y]],
    [[X,Y,Z],[X,Y,z],[X,y,Z],[16-Z,16-Y,16-z,16-y]],
    [[x,y,Z],[X,y,Z],[x,y,z],[x,16-Z,X,16-z]],
    [[x,Y,z],[X,Y,z],[x,Y,Z],[x,z,X,Z]],
    [[X,Y,z],[x,Y,z],[X,y,z],[16-X,16-Y,16-x,16-y]],
    [[x,Y,Z],[X,Y,Z],[x,y,Z],[x,16-Y,X,16-y]]]
   for(let [side,f] of Object.entries(e.faces)){
    let [a,b,c,autouv]=vectors[sides.indexOf(side)]
    const p=tr(a),u=sub(tr(b),p),v=sub(tr(c),p)
    if(!u.some(Boolean)||!v.some(Boolean))continue
    let tx=f.texture
    for(let depth=0;tx?.startsWith('#')&&depth<20;depth++)tx=m.textures[tx.slice(1)]
    if(!tx)throw Error(name+f.texture)
    let tint=[255,255,255]
    if(f.tintindex!==undefined){
     tint=name==='spruce_leaves'?[103,150,122]:name==='birch_leaves'?[137,169,86]:name.includes('leaves')?[101,161,64]:name==='lily_pad'?[87,148,53]:[136,185,86]
    }
    let rot=f.rotation??0
    if(apply.uvlock&&apply.y&&(side==='up'||side==='down'))rot=(rot+(side==='up'?360-apply.y:apply.y))%360
    const [a1,b1,a2,b2]=f.uv??autouv,corners=[[a1,b1],[a2,b1],[a2,b2],[a1,b2]],r=(4-rot/90)%4
    let uv=corners[r],du=sub(corners[(r+1)%4],uv),dv=sub(corners[(r+3)%4],uv)
    out.push([...p,...u,...v,...uv,...du,...dv,tex(tx,tint)])
   }
  }
  return out
 }
 let blocks=[]
 for(const state of palette){
  const [id,v]=state.split('['),name=id.slice(10),props=modelProperties(id,v?Object.fromEntries(v.slice(0,-1).split(',').map(s=>s.split('='))):{},version)
  if(name==='air'||name==='water'){blocks.push({name,variants:[]});continue}
  if(!id.startsWith('minecraft:'))throw Error('需要模组渲染器')
  const def=read('minecraft/blockstates/'+name+'.json')
  let opts=variantChoices(def,props),all=[{q:[],weight:1}]
  for(let part of opts){
   if(part.length*all.length>256)throw Error('模型变体过多')
   all=all.flatMap(({q,weight})=>part.map(t=>({weight:weight*(t.weight||1),q:q.concat(quads(t,name))})))
  }
  if(!all.length||all.some(o=>!o.q.length||o.q.length>4096||o.q.some(q=>!q.every(Number.isFinite))||!Number.isSafeInteger(o.weight)||o.weight<=0)||all.reduce((s,x)=>s+x.weight,0)>4294967295)throw Error('不支持的方块模型 '+name)
  blocks.push({name,variants:all})
 }
 const water=tex('block/water_still',[255,255,255])
 return {blocks,water,materials:[...materials.values()]}
}
