const el=id=>document.getElementById(id);
function point(text){
 const values=text.trim().split(/[\s,，]+/);
 if(values.length!==3||values.some(n=>!/^[-+]?\d+$/.test(n)))throw Error('坐标需要三个整数 X Y Z');
 return values.map(Number);
}
export function constructionAnalysis({call,getPlans,onSites,locateSite,locateFinding}){
 const dialog=el('construction-analysis'),results=el('analysis-results'),form=el('analysis-form');
 let request=0;
 el('analysis-close').onclick=()=>dialog.close();
 dialog.addEventListener('close',()=>request++);
 function row(label,action){
  const b=document.createElement('button');b.type='button';b.textContent=label;
  b.onclick=()=>{dialog.close();action();};results.append(b);
 }
 return (mode,object)=>{
  const sites=mode==='sites',title=sites?'推荐建筑落点':'草稿验收';
  el('analysis-title').textContent=title+' · '+(sites?object.name:object.label+' · r'+object.revision);
  for(const [id,hide] of [['site-options',!sites],['review-options',sites]])el(id).hidden=el(id).disabled=hide;
  el('site-exclusions').replaceChildren(...getPlans().filter(p=>p.type==='area'&&p.id!==object.id).map(p=>new Option(p.name,p.id)));
  el('walk-start').value='';el('walk-targets').value='';
  results.replaceChildren();el('analysis-submit').disabled=false;
  form.onsubmit=async event=>{
   event.preventDefault();const ticket=++request;
   results.textContent='正在读取存档并分析…';el('analysis-submit').disabled=true;
   try{
    if(sites){
     const r=await call('recommend_build_sites',{plan_id:object.id,width:el('site-width').valueAsNumber,depth:el('site-depth').valueAsNumber,
      rotate:el('site-rotate').checked,allow_water:el('site-water').checked,exclude_plan_ids:[...el('site-exclusions').selectedOptions].map(o=>o.value)});
     if(ticket!==request)return;
     onSites(r);
     results.textContent='检查 '+r.examined+' 个位置和朝向 · 步距 '+r.stride+' 格 · '+r.candidates.length+' 处候选 · 未知地形排除 '+r.rejected.unknown+' 项';
     for(const [i,s] of r.candidates.entries())row((i+1)+'. '+s.bounds.slice(0,2).join(' / ')+' · '+s.rotation+'° · 地坪 Y '+s.pad_y+' · 挖 '+s.cut+' / 填 '+s.fill+' · 涉水 '+s.water_columns+' / 植被 '+s.vegetated_columns,()=>locateSite(s));
    }else{
     const start=el('walk-start').value.trim(),targets=el('walk-targets').value.trim();
     const r=await call('review_draft',{draft_id:object.id,draft_revision:object.revision,lighting:el('review-light').checked,
      ...(start?{walk_start:point(start)}:{}),walk_targets:targets?targets.split(/\n/).map(point):[]});
     if(ticket!==request)return;
     results.textContent=r.changed_blocks+' 个改动 · 错误 '+r.counts.error+' · 待核实 '+r.counts.unknown+' · 提示 '+r.counts.warning+(r.truncated?' · 仅列出前 500 项':'');
     if(r.bridge_axis)results.textContent+=' · 桥轴 '+r.bridge_axis.sections+' 个构件断面，错误 '+r.bridge_axis.errors+'，待核实 '+r.bridge_axis.unknown;
     if(r.components)results.textContent+=' · 构件 '+r.components.instances+' 组，错误 '+r.components.errors+'，待核实 '+r.components.unknown;
     for(const t of r.walk.filter(t=>t.status==='reachable'))row(t.position.join(' / ')+' · 可步行到达',()=>locateFinding(object,t.position));
     for(const f of r.findings)row(f.position.join(' / ')+' · '+f.message,()=>locateFinding(object,f.position));
    }
   }catch(error){if(ticket===request)results.textContent=String(error.message??error);}
   finally{if(ticket===request)el('analysis-submit').disabled=false;}
  };
  dialog.showModal();
 };
}
