const cell={type:'array',minItems:3,maxItems:3,items:{type:'integer'}};
const directions=['east','south','west','north'];
const relative=['forward','right','back','left'];
const axes=[[1,0],[0,1],[-1,0],[0,-1]];
const object=properties=>({type:'object',properties,additionalProperties:false});
const instance={...object({origin:cell,facing:{enum:directions}}),required:['origin','facing']};
const check={...object({role:{type:'string'},from:cell,to:cell,allow:{type:'array',items:{type:'string'}},facing:{enum:relative},properties:{type:'object',additionalProperties:{type:'string'}}}),required:['role','from','to','allow']};
const template={...object({name:{type:'string'},instances:{type:'array',items:instance},checks:{type:'array',items:check}}),required:['name','instances','checks']};
export const componentSchema={type:'array',items:template};

function point(origin,axis,u,y,v){
 const [dx,dz]=axis;
 return [origin[0]+dx*u-dz*v,origin[1]+y,origin[2]+dz*u+dx*v];
}
const triple=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isSafeInteger);
const label=s=>typeof s==='string'&&s.trim().length>0&&s.length<=120;
export function validateComponents(spec){
 if(!Array.isArray(spec)||spec.length>128)throw Error('构件验收规格需要模板列表');
 let probes=0;
 for(const t of spec){
  if(!t||!label(t.name)||!Array.isArray(t.instances)||!t.instances.length||!Array.isArray(t.checks)||!t.checks.length)throw Error('构件模板缺少名称、实例或检查项');
  for(const q of t.checks){
   if(!q||!label(q.role)||!triple(q.from)||!triple(q.to)||q.from.some((n,i)=>n>q.to[i])||!Array.isArray(q.allow)||!q.allow.length||
      !q.allow.every(s=>typeof s==='string'&&/^minecraft:[a-z0-9_]+$/.test(s))||q.facing!==undefined&&!relative.includes(q.facing))throw Error('构件的用途、局部范围、材料或朝向无效');
   probes+=t.instances.length*q.to.reduce((size,n,i)=>size*(n-q.from[i]+1),1);
   if(q.properties!==undefined&&(!q.properties||typeof q.properties!=='object'||Array.isArray(q.properties)||
      Object.entries(q.properties).some(([k,v])=>!/^\w+$/.test(k)||k==='facing'||typeof v!=='string'||!/^\w+$/.test(v))))throw Error('方块属性无效，水平朝向请使用 facing');
   if(probes>100000)throw Error('构件验收超过十万个采样格');
  }
  for(const a of t.instances){
   if(!a||!triple(a.origin)||!directions.includes(a.facing))throw Error('构件实例缺少整数原点或水平朝向');
   for(const q of t.checks)for(const corner of [q.from,q.to]){
    const [x,y,z]=point(a.origin,axes[directions.indexOf(a.facing)],...corner);
    if(Math.abs(x)>30000000||Math.abs(z)>30000000||y< -64||y>319)throw Error('构件验收范围越出世界边界');
   }
  }
 }
}

export function reviewComponents(spec,read,report){
 validateComponents(spec);
 const summary={instances:0,cells:0,errors:0,unknown:0};
 for(const t of spec)for(const [index,a] of t.instances.entries()){
  summary.instances++;
  const dir=directions.indexOf(a.facing);
  for(const q of t.checks){
   const facing=q.facing&&directions[(dir+relative.indexOf(q.facing))%4];
   const expected=Object.entries({...q.properties,...(facing?{facing}:{})});
   for(let u=q.from[0];u<=q.to[0];u++)for(let y=q.from[1];y<=q.to[1];y++)for(let v=q.from[2];v<=q.to[2];v++){
    const p=point(a.origin,axes[dir],u,y,v),state=read(...p);
    summary.cells++;
    const prefix=t.name+' '+(index+1)+' · '+q.role;
    if(!state){
     summary.unknown++;report('unknown','component',p,prefix+' · 存档方块未知');continue;
    }
    const [id,fields]=state.split('[');
    const props=Object.fromEntries((fields??'').replace(']','').split(',').filter(Boolean).map(p=>p.split('=')));
    if(q.allow.includes(id)&&expected.every(([k,v])=>props[k]===v))continue;
    summary.errors++;
    const suffix=expected.length?'['+expected.map(([k,v])=>k+'='+v).join(',')+']':'';
    report('error','component',p,prefix+' · 预期 '+q.allow.join(' / ')+suffix+'，实测 '+state);
   }
  }
 }
 return summary;
}
