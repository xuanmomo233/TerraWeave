import fs from 'node:fs';
import {draftContext,projectConstructionSnapshot} from './render-context.mjs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {diffChanges,editOverlay,keyOf,draftPatch,replayDraftPatch,inside} from './design-core.mjs';
import {constructionWindowKey,planBounds} from './planning-core.mjs';
import {reviewPositions,reviewJunctions} from './structure-review.mjs';
import {reviewDraft} from './draft-review.mjs';
import {standPreview} from './template-details.mjs';
import {bridgeAxisSchema,resolveBridgeAxis} from './bridge-axis.mjs';
import {componentSchema,validateComponents} from './component-review.mjs';
import {deletedDraftIds,deletedDraftSuffix} from './project-store.mjs';

const integer={type:'integer'},id={type:'string'},state={type:'string'},bounds={type:'array',items:integer,minItems:6,maxItems:6};
const schema=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const block=schema({x:integer,y:integer,z:integer,state},['x','y','z','state']);
const point={type:'array',items:integer,minItems:3,maxItems:3};
const previewOptions=schema({mode:{type:'string',enum:['target','base','diff']},focus:{type:'array',items:{type:'number'},minItems:3,maxItems:3},keep_camera:{type:'boolean'},reveal_changes:{type:'boolean'}},[]);
export const DESIGN_TOOLS=[
 {name:'import_building_template',agent:true,description:'Place WorldEdit or Litematica templates into a draft as one undoable edit, including armor stands, chest inventories and sign text. Air is skipped by default.',inputSchema:schema({draft_id:id,expected_revision:integer,path:id,origin:point,include_air:{type:'boolean'},preview:previewOptions},['draft_id','path','origin'])},
 {name:'create_draft',agent:true,description:'Create a sparse world-scale draft for a planning object or continuous scene.',inputSchema:schema({region_id:id,plan_id:id,label:{type:'string'},bridge_axis:bridgeAxisSchema,component_checks:componentSchema,focus:{type:'array',items:{type:'number'},minItems:3,maxItems:3}},[])},
 {name:'list_drafts',description:'List saved design drafts and their current revisions.',inputSchema:schema({include_archived:{type:'boolean'}}),annotations:{readOnlyHint:true}},
 {name:'archive_draft',description:'Archive or restore a design without deleting its authored data.',inputSchema:schema({draft_id:id,archived:{type:'boolean'}},['draft_id'])},
 {name:'delete_draft',description:'Remove a design and its owned blocks from the workbench view. The design can be restored.',inputSchema:schema({draft_id:id},['draft_id'])},
 {name:'restore_draft',description:'Restore a deleted design and its owned blocks to the workbench view. Defaults to the most recent deletion.',inputSchema:schema({draft_id:id})},
 {name:'update_draft',description:'Save draft metadata.',inputSchema:schema({draft_id:id,label:{type:'string'},notes:{type:'string'},visible:{type:'boolean'},component_checks:componentSchema,bridge_axis:{anyOf:[bridgeAxisSchema,{type:'null'}]}},['draft_id'])},
 {name:'undo_draft',description:'Undo a draft edit and optionally display its saved revision. No world writes.',inputSchema:schema({draft_id:id,preview:previewOptions},['draft_id'])},
 {name:'redo_draft',description:'Redo a draft edit and optionally display its saved revision. No world writes.',inputSchema:schema({draft_id:id,preview:previewOptions},['draft_id'])},
 {name:'edit_draft',agent:true,description:'Edit a draft using its saved world version. Pass expected_revision from inspect_draft to detect concurrent edits. Optionally preview the result. reset clears the draft overlay.',inputSchema:schema({draft_id:id,expected_revision:integer,blocks:{type:'array',items:block,maxItems:16384},fill:schema({bounds,state},['bounds','state']),reset:{type:'boolean'},preview:previewOptions},['draft_id'])},
 {name:'inspect_draft',agent:true,description:'Read draft revision, changed coordinates, before/after block states and added/replaced/removed counts.',inputSchema:schema({draft_id:id,offset:integer,limit:integer},['draft_id']),annotations:{readOnlyHint:true}},
 {name:'preview_draft',agent:true,description:'Display a design at a world-coordinate focus. With reveal_changes in diff mode, a hidden design can show its comparison markers while its target blocks stay hidden.',inputSchema:schema({draft_id:id,mode:{type:'string',enum:['target','base','diff']},focus:{type:'array',items:{type:'number'},minItems:3,maxItems:3},keep_camera:{type:'boolean'},reveal_changes:{type:'boolean'},expected_region_id:id,reuse_preview_id:id},['draft_id'])},
 {name:'export_draft',agent:true,description:'Freeze a draft revision and its before-states as a JSON file for the independent world-writer MCP.',inputSchema:schema({draft_id:id},['draft_id'])},
 {name:'list_history',description:'List persisted world edit history with undo/redo availability.',inputSchema:schema({}),annotations:{readOnlyHint:true}},
];

export function designService(ctx){
 const {folder,atomic,read,readRegion,readRegionMetadata,currentRegion,currentWorldRevision,currentConstruction,exportWorldUuid,snapshotPins,saveSnapshot,savePreview,displayRegion,readSavedPositions,normalizeState,prepareBlockAssets,validateBounds,validateEdits,planning,captureDetail}=ctx;
 const valid=id=>typeof id==='string'&&/^[a-zA-Z0-9-]{1,99}$/.test(id);
 function file(group,id){if(!valid(id))throw Error('Invalid '+group+' identity');return path.join(folder(group),id+'.json');}
 function deletedFile(id){if(!valid(id))throw Error('Invalid draft identity');return path.join(folder('drafts'),id+deletedDraftSuffix);}
 function draft(id){
  try{return read(file('drafts',id));}
  catch(error){
   if(error.code==='ENOENT')throw Error('草稿已删除或不存在');
   throw error;
  }
 }
 const all=group=>fs.readdirSync(folder(group)).filter(n=>n.endsWith('.json')).map(n=>read(path.join(folder(group),n))).sort((a,b)=>(b.updated_at??b.created_at).localeCompare(a.updated_at??a.created_at));
 const baseFor=d=>d.schema===2?{blocks:d.base_cells??{}}:readRegion(d.base_region_id).snapshot;
 function visibility(d,state=planning.read(),base){
  if(d.visible===false||d.archived)return false;
  const entityId=d.plan_id?undefined:(base??readRegionMetadata(d.base_region_id)).entity_id;
  const parent=state.objects.find(p=>d.plan_id?p.id===d.plan_id:entityId&&p.detail_entity_id===entityId);
  return parent?parent.visible!==false&&state.layers.find(l=>l.id===parent.layer_id)?.visible!==false:!d.plan_id;
 }
 const describe=(d,base=baseFor(d),plans,region=readRegionMetadata(d.base_region_id))=>{
  const focus=d.focus??region.bounds.slice(0,3).map((value,i)=>(value+region.bounds[i+3])/2);
  const {counts,total,focus:change_focus}=diffChanges(base,d.changes,{rows:false,focus});
  return {...d,base_cells:undefined,changes:undefined,generator:d.generator?{plugin_id:d.generator.plugin_id,settings:d.generator.settings}:undefined,template_blocks:undefined,template_stands:undefined,applied_states:undefined,undo_stack:undefined,redo_stack:undefined,base_entity_id:region.entity_id,visible:d.visible??true,design_visible:visibility(d,plans,region),undo_count:d.undo_stack?.length??0,redo_count:d.redo_stack?.length??0,counts,changed_positions:total,change_focus,
   template_block_entities:Object.keys(d.template_blocks??{}).length,template_armor_stands:Object.keys(d.template_stands??{}).length};
 };
 const draftSummaries=new Map();
 function listDrafts(includeArchived){
  const plans=planning.read(),dir=folder('drafts'),names=fs.readdirSync(dir).filter(n=>n.endsWith('.json'));
  const present=new Set(names),result=[];
  for(const name of draftSummaries.keys())if(!present.has(name))draftSummaries.delete(name);
  for(const name of names){
   const filename=path.join(dir,name),stat=fs.statSync(filename,{bigint:true,throwIfNoEntry:false});
   if(!stat)continue;
   const stamp=[stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join('/');
   let cached=draftSummaries.get(name),draft;
   if(cached?.stamp!==stamp){draft=read(filename);cached=undefined;}
   const record=draft??cached.summary;
   if(!includeArchived&&record.archived)continue;
   const region=readRegionMetadata(record.base_region_id);
   const baseStamp=JSON.stringify([region.snapshot_hash,region.snapshot_id,region.bounds,region.entity_id]);
   if(!cached||cached.baseStamp!==baseStamp){
    const summary=describe(draft??read(filename),undefined,plans,region);
    cached={stamp,baseStamp,summary};draftSummaries.set(name,cached);
   }
   const summary=structuredClone(cached.summary);
   summary.design_visible=visibility(summary,plans,region);result.push(summary);
  }
  return result.sort((a,b)=>(b.updated_at??b.created_at).localeCompare(a.updated_at??a.created_at));
 }
 const summary=r=>({id:r.id,label:r.label,kind:r.kind,world_uuid:r.world_uuid,created_at:r.created_at,state:r.state,changed:r.changes.length,undoable:r.undoable,undo_count:r.undoable?r.changes.length-(r.undone_keys?.length??0):0,redo_count:r.undoable?r.undone_keys?.length??0:0});
 function coversFocus(b,[x,y,z]){
  return x>=b[0]+8&&x<=b[3]-8&&z>=b[2]+8&&z<=b[5]-8&&(y===undefined||y>=b[1]&&y<=b[4]);
 }
 function requestedPreview(value){
  if(value===undefined)return null;
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!(key in previewOptions.properties)))throw Error('Invalid draft preview options');
  const {mode='target',focus,keep_camera=true,reveal_changes=false}=value;
  if(!['target','base','diff'].includes(mode))throw Error('Unknown draft view');
  if(typeof keep_camera!=='boolean')throw Error('keep_camera must be a boolean');
  if(typeof reveal_changes!=='boolean')throw Error('reveal_changes must be a boolean');
  if(focus!==undefined&&(!Array.isArray(focus)||focus.length!==3||!focus.every(Number.isFinite)))throw Error('Invalid design focus');
  return {mode,focus,keep_camera,reveal_changes};
 }
 async function afterEdit(d,options,base){
  const result=describe(d,base);
  if(!options)return result;
  try{return {...result,preview:await preview(d,options,base)};}
  catch(error){return {...result,preview_error:error.message};}
 }
 function visibleOverlaps(d,snapshot,plans){
  const patches={},overlapping_drafts=[];
  const edited=Object.keys(d.changes).filter(key=>Object.hasOwn(snapshot.blocks,key)||Object.hasOwn(snapshot.context_blocks??{},key));
  if(!edited.length)return {patches,overlapping_drafts};
  const peers=all('drafts').filter(peer=>peer.id!==d.id&&!peer.archived&&peer.world_uuid===d.world_uuid)
   .sort((a,b)=>(a.created_at??'').localeCompare(b.created_at??'')||a.id.localeCompare(b.id));
  for(const peer of peers){
   const shared=edited.filter(key=>Object.hasOwn(peer.changes,key));
   if(!shared.length)continue;
   const visible=visibility(peer,plans);
   overlapping_drafts.push({id:peer.id,revision:peer.revision,visible});
   if(visible)for(const key of shared)patches[key]=peer.changes[key];
  }
  return {patches,overlapping_drafts,overlap_candidates:peers.map(({id,revision})=>({id,revision}))};
 }
 async function preview(d,{mode='target',focus,keep_camera=false,reveal_changes=false,expected_region_id,reuse_preview_id,prepare=false},baseStates){
  if(expected_region_id&&currentRegion()?.id!==expected_region_id)return {cancelled:true};
  const baseId=d.preview_region_id??d.base_region_id;
  const reveal=mode==='diff'&&reveal_changes;
  const plans=planning.read(),designVisible=visibility(d,plans);
  const construction=mode==='base'?null:currentConstruction?.(d.world_uuid);
  if(reuse_preview_id&&!focus&&!keep_camera&&designVisible){
   let cached;
   try{cached=readRegionMetadata(reuse_preview_id);}catch(error){if(error.code!=='ENOENT')throw error;}
   if(cached?.draft_id===d.id&&cached.draft_revision===d.revision&&cached.world_uuid===d.world_uuid&&
      cached.preview_source_region_id===baseId&&cached.preview_mode===mode&&!!cached.reveal_changes===!!reveal&&
      cached.design_visible&&(cached.construction_visibility??'')===(construction?.visibility_revision??'')&&
      (!cached.world_revision||cached.world_revision===currentWorldRevision?.(d.world_uuid))){
    if(prepare){
     try{return {kind:'display',...readRegion(cached.id),saved:true};}
     catch(error){if(!['ENOENT','SNAPSHOT_UNAVAILABLE'].includes(error.code))throw error;}
    }else{
    const shown=await displayRegion(cached,'display',undefined,undefined,expected_region_id,true);
    return {...shown,diff:undefined,preview_context_reused:true,preview_reused:true};
    }
   }
  }
  let base=readRegion(baseId);
  const diff=diffChanges(baseStates??(d.schema!==2&&baseId===d.base_region_id?base.snapshot:baseFor(d)),d.changes);
  let contextReused=true;
  if(d.schema===2){
   const target=focus??d.focus??[(d.bounds[0]+d.bounds[3])/2,64,(d.bounds[2]+d.bounds[5])/2];
   if(target.length!==3||!target.every(Number.isFinite))throw Error('Invalid design focus');
   const worldRevision=mode!=='base'&&base.region.source==='saved_anvil_detail'?currentWorldRevision?.(d.world_uuid):undefined;
   if(!base.snapshot.context_blocks||!coversFocus(base.snapshot.bounds,target)||worldRevision&&base.region.world_revision!==worldRevision){
    const captured=await captureDetail({x:Math.floor(target[0]),z:Math.floor(target[2]),y:target[1],plan_id:d.plan_id,capture_only:true,prepare});
    if(prepare)base={snapshot:captured.snapshot,region:{...captured.region,id:baseId}};
    else{
     d={...d,preview_region_id:captured.id,focus:target};
     atomic(file('drafts',d.id),d);
     base=readRegion(captured.id);
    }
    contextReused=false;
   }
  }
  const visible=key=>{const p=key.split(',').map(Number),b=base.snapshot.bounds;return p.every((n,i)=>n>=b[i]&&n<=b[i+3]);};
  const physical=base.snapshot;
  if(construction)base={...base,snapshot:projectConstructionSnapshot(physical,construction)};
  let overlappingDrafts=[],overlapCandidates;
  let patches=mode==='base'?(d.schema===2?d.base_cells:{}):d.changes;
  if(mode!=='base'&&!designVisible){
   const fallback=visibleOverlaps(d,base.snapshot,plans);
   patches=fallback.patches;
   overlappingDrafts=fallback.overlapping_drafts;
   overlapCandidates=fallback.overlap_candidates;
  }
  let blocks=base.snapshot.blocks;
  for(const [key,state] of Object.entries(patches)){
   if(!visible(key)||blocks[key]===state)continue;
   if(blocks===base.snapshot.blocks)blocks={...blocks};
   blocks[key]=state;
  }
  const context_blocks=draftContext(base.snapshot.context_blocks,undefined,patches,true);
  let block_entities=base.snapshot.block_entities&&Object.fromEntries(Object.entries(base.snapshot.block_entities)
   .filter(([position])=>blocks[position]===base.snapshot.blocks[position]));
  const showDetails=mode!=='base'&&designVisible;
  const armor_stands=showDetails?Object.entries(d.template_stands??{}).map(([template_id,stand])=>({...standPreview(stand),template_id})):[];
  const importedDetails=showDetails?Object.entries(d.template_blocks??{}).filter(([key])=>visible(key)):[];
  if(importedDetails.length)block_entities={...block_entities,...Object.fromEntries(importedDetails.map(([key,value])=>[key,value.appearance]))};
  const snapshot={...base.snapshot,blocks,context_blocks,block_entities,armor_stands,source:'design_draft',block_entity_count:null,block_entity_positions:undefined,draft_id:d.id,draft_revision:d.revision};
 const pins=prepare?snapshotPins(snapshot):blocks===physical.blocks&&context_blocks===physical.context_blocks&&!armor_stands.length&&!importedDetails.length
   ?{snapshot_id:base.region.snapshot_id,snapshot_hash:base.region.snapshot_hash}
   :saveSnapshot(snapshot);
  const r={...base.region,id:'preview-'+d.id+'-'+d.revision+'-'+mode+(reveal?'-located':'')+'-'+pins.snapshot_hash.slice(0,20),entity_id:undefined,view_id:undefined,label:d.label,notes:d.notes??base.region.notes??'',source:'design_draft',draft_id:d.id,draft_revision:d.revision,design_visible:designVisible,construction_visibility:construction?.visibility_revision??'',overlapping_drafts:overlappingDrafts,overlap_candidates:overlapCandidates,sparse_draft:d.schema===2,detail_for_plan_id:d.plan_id,keep_camera,base_region_id:d.base_region_id,preview_source_region_id:base.region.id,preview_mode:mode,reveal_changes:reveal,diff:designVisible||reveal?diff.rows.filter(c=>visible(c.coordinate.join(','))):[],counts:diff.counts,...pins};
  r.construction_window_key=constructionWindowKey(snapshot.bounds,construction?.visibility_tiles);
  if(prepare)return {kind:'display',region:r,snapshot};
  savePreview(r);
  const shown=await displayRegion(r,'display',undefined,snapshot,expected_region_id);
  return {...shown,diff:undefined,changed_positions:diff.total,preview_context_reused:contextReused};
 }
 function writeGenerated(d,{changes,base_cells,generator,focus},initial=false){
  const blocks=draftPatch({blocks:base_cells},d.changes,changes);
  if(!blocks.length&&JSON.stringify(d.generator)===JSON.stringify(generator))return describe(d);
  const before={generator:d.generator??null,focus:d.focus},after={generator,focus};
  const next={...d,...after,base_cells,changes,revision:initial?d.revision:d.revision+1,
   undo_stack:[...(d.undo_stack??[]),{blocks,before,after}].slice(-20),redo_stack:[],updated_at:new Date().toISOString()};
  atomic(file('drafts',d.id),next);
  return describe(next);
 }
 async function saveGenerated(proposal){
  if(proposal.previous)return writeGenerated(proposal.previous,proposal);
  return execute('create_draft',{plan_id:proposal.plan.id,label:proposal.label.slice(0,120),focus:proposal.focus},proposal);
 }
 async function execute(name,args,generated){
  if(name==='review_draft'){
   const d=draft(args.draft_id);
   if(d.revision!==args.draft_revision)throw Error('草稿修订已变化，请重新打开验收');
   const extra=args.component_checks;
   if(extra!==undefined&&!Array.isArray(extra))throw Error('构件验收规格需要模板列表');
   const components=extra?.length?[...(d.component_checks??[]),...extra]:d.component_checks;
   const world=ctx.reviewWorld(d.world_uuid),version=readRegionMetadata(d.base_region_id).minecraft;
   return {draft_id:d.id,draft_revision:d.revision,world_revision:world.revision,minecraft:version,
    ...reviewDraft(d.changes,world.block,version,{...args,components,bridgeAxis:d.bridge_axis&&resolveBridgeAxis(d.bridge_axis,planning)})};
  }
  if(name==='create_draft'){
   if(args.component_checks!==undefined)validateComponents(args.component_checks);
   if(args.bridge_axis!==undefined)resolveBridgeAxis(args.bridge_axis,planning);
   let base,plan,baseReused=false;
   if(args.focus&&(!Array.isArray(args.focus)||args.focus.length!==3||!args.focus.every(Number.isFinite)))throw Error('Invalid design focus');
   if(args.plan_id){
    const selected=planning.object(args.plan_id);
    plan=selected.plan;
    const b=planBounds(plan);
    const [x,y,z]=args.focus??[(b[0]+b[2])/2,plan.min_y===undefined?undefined:(plan.min_y+(plan.max_y??plan.min_y))/2,(b[1]+b[3])/2];
    const current=args.region_id?readRegionMetadata(args.region_id):currentRegion();
    if(current?.detail_for_plan_id===plan.id&&!current.construction_visibility&&current.world_uuid===selected.state.world_uuid&&
       current.source==='saved_anvil_detail'&&coversFocus(current.loaded_bounds,[x,y,z])){
     const candidate=readRegion(current.id);
     if(candidate.snapshot.context_blocks){base=candidate;baseReused=true;}
    }
    if(!base){
     const r=await captureDetail({x:Math.floor(x),z:Math.floor(z),y,plan_id:plan.id,capture_only:true});
     base=readRegion(r.id);
    }
   }else{
    base=readRegion(args.region_id);
    if(base.region.construction_visibility&&base.region.focus_position){
     const [x,y,z]=base.region.focus_position;
     const captured=await captureDetail({x:Math.floor(x),z:Math.floor(z),y,capture_only:true});
     base=readRegion(captured.id);
    }
    baseReused=true;
   }
   if(base.region.source==='design_draft')throw Error('Create the draft from a real-world region');
   const label=args.label??(plan?plan.name:base.region.label)+' · 设计';if(typeof label!=='string'||!label.trim()||label.length>120)throw Error('Draft label must contain 1..120 characters');
   const p=plan?planBounds(plan):null,sparse=!!plan||base.region.transient,d={id:randomUUID(),label,base_region_id:base.region.id,world_uuid:base.region.world_uuid,bounds:sparse?[-30000000,-64,-30000000,30000000,319,30000000]:base.region.bounds,revision:1,changes:{},applied_states:{},created_at:new Date().toISOString(),updated_at:new Date().toISOString(),...(args.component_checks?.length?{component_checks:args.component_checks}:{}),...(args.bridge_axis?{bridge_axis:args.bridge_axis}:{}),...(sparse?{schema:2,plan_id:plan?.id,plan_bounds:p,base_cells:{},focus:args.focus??[(base.region.bounds[0]+base.region.bounds[3])/2,(base.region.bounds[1]+base.region.bounds[4])/2,(base.region.bounds[2]+base.region.bounds[5])/2]}:{})};
   if(generated)return writeGenerated(d,generated,true);
   atomic(file('drafts',d.id),d);return {...describe(d),base_reused:baseReused};
  }
  if(name==='list_drafts')return listDrafts(args.include_archived);
  if(name==='update_draft'){
   const d=draft(args.draft_id),label=args.label??d.label,notes=args.notes??d.notes??'',visible=args.visible??d.visible??true;
   if(typeof label!=='string'||!label.trim()||label.length>120||typeof notes!=='string'||notes.length>10000)throw Error('Invalid draft name or notes');
   const axis=args.bridge_axis===undefined?d.bridge_axis:args.bridge_axis;
   if(args.component_checks!==undefined)validateComponents(args.component_checks);
   const components=args.component_checks??d.component_checks??[];
   const sameComponents=JSON.stringify(components)===JSON.stringify(d.component_checks??[]);
   if(args.bridge_axis!=null)resolveBridgeAxis(axis,planning);
   if(sameComponents&&label===d.label&&notes===(d.notes??'')&&visible===(d.visible??true)&&JSON.stringify(axis??null)===JSON.stringify(d.bridge_axis??null))return describe(d);
   const next={...d,label,notes,visible,revision:d.revision+1,updated_at:new Date().toISOString()};
   if(axis)next.bridge_axis=axis;else delete next.bridge_axis;
   if(components.length)next.component_checks=components;else delete next.component_checks;
   atomic(file('drafts',d.id),next);return describe(next);
  }
  if(name==='archive_draft'){const d={...draft(args.draft_id),archived:args.archived??true,updated_at:new Date().toISOString()};atomic(file('drafts',d.id),d);return describe(d);}
  if(name==='delete_draft'){
   const d=draft(args.draft_id);
   const removed=deletedFile(d.id);
   if(fs.existsSync(removed))throw Error('已存在同名的删除记录');
   fs.renameSync(file('drafts',d.id),removed);
   const now=new Date();
   fs.utimesSync(removed,now,now);
   if(currentRegion()?.draft_id===d.id)atomic(path.join(path.dirname(folder('drafts')),'current-region.json'),{id:d.base_region_id});
   return {deleted:true,id:d.id};
  }
  if(name==='restore_draft'){
   const root=path.dirname(folder('drafts'));
   const id=args.draft_id??deletedDraftIds(root).map(id=>({id,at:fs.statSync(deletedFile(id),{throwIfNoEntry:false})?.mtimeMs??0}))
    .sort((a,b)=>b.at-a.at)[0]?.id;
   if(!id)throw Error('没有可恢复的方案');
   const active=file('drafts',id),removed=deletedFile(id);
   if(fs.existsSync(active)||!fs.existsSync(removed))throw Error('没有可恢复的方案');
   const d=read(removed),result=describe(d);
   fs.renameSync(removed,active);
   return {...result,restored:true};
  }
  if(name==='undo_draft'||name==='redo_draft'){
   const options=requestedPreview(args.preview);
   const d=draft(args.draft_id),undo=name==='undo_draft',from=undo?(d.undo_stack??[]):(d.redo_stack??[]),patch=from.at(-1);if(!patch)throw Error(undo?'No draft edit to undo':'No draft edit to redo');
   const base=baseFor(d),changes=replayDraftPatch(base,d.changes,patch.blocks??patch,undo?'undo':'redo');
   const next={...d,changes,...(Array.isArray(patch)?{}:undo?patch.before:patch.after),revision:d.revision+1,updated_at:new Date().toISOString(),undo_stack:undo?from.slice(0,-1):[...(d.undo_stack??[]),patch].slice(-20),redo_stack:undo?[...(d.redo_stack??[]),patch].slice(-20):from.slice(0,-1)};
   atomic(file('drafts',d.id),next);return afterEdit(next,options,base);
  }
  if(name==='inspect_draft'){
   const d=draft(args.draft_id),diff=diffChanges(baseFor(d),d.changes),offset=args.offset??0,limit=args.limit??128;
   if(!Number.isSafeInteger(offset)||offset<0||offset>diff.total||!Number.isSafeInteger(limit)||limit<1||limit>512)throw Error('Invalid draft page');
   return {draft:describe(d),offset,total:diff.total,next_offset:offset+limit<diff.total?offset+limit:null,changes:diff.rows.slice(offset,offset+limit)};
  }
  if(name==='edit_draft'||name==='import_building_template'){
   const options=requestedPreview(args.preview);
   let d=draft(args.draft_id),base=baseFor(d),blocks=args.blocks??[];
   if(args.expected_revision!==undefined&&args.expected_revision!==d.revision)throw Error('草稿已变更，请重新读取当前修订');
   if(args.reset!==undefined&&typeof args.reset!=='boolean')throw Error('reset must be true or false');
   let imported;
   if(name==='import_building_template'){
    imported=await ctx.importTemplate({...args,minecraft:readRegionMetadata(d.base_region_id).minecraft});
    if(!imported||!Array.isArray(imported.blocks)||!Array.isArray(imported.stands)||
       !imported.blockDetails||!imported.summary)throw Error('模板插件返回了无效的草稿内容');
    blocks=imported.blocks;
    const standCells=new Set();
    for(const stand of imported.stands){
     const p=stand.position.map(Math.floor);
     if(!inside(d.bounds,p))throw Error('模板盔甲架超出草稿范围');
     standCells.add(p.join(','));
    }
    if(d.schema===2&&standCells.size)readSavedPositions(d.world_uuid,[...standCells]);
   }else if(!Array.isArray(blocks)||blocks.length>16384)throw Error('At most 16384 individual edits');
   if(args.fill){validateBounds(args.fill.bounds);if(typeof args.fill.state!=='string')throw Error('Fill state required');blocks=[...blocks];const b=args.fill.bounds;for(let y=b[1];y<=b[4];y++)for(let z=b[2];z<=b[5];z++)for(let x=b[0];x<=b[3];x++)blocks.push({x,y,z,state:args.fill.state});}
   validateEdits(blocks,147456);
   for(const b of blocks){
    if(!inside(d.bounds,[b.x,b.y,b.z])||d.schema!==2&&base.blocks[keyOf(b)]===undefined)throw Error('Draft edit is outside its marked region');
   }
   if(d.schema===2&&d.plan_id){
    const current=planning.read().objects.find(p=>p.id===d.plan_id);
    if(current)d={...d,plan_bounds:planBounds(current)};
   }
   const states=[...new Set(blocks.map(b=>b.state))];
   if(!imported&&states.length>512)throw Error('At most 512 unique block states');
   if(states.length){
    const missing=d.schema===2?blocks.map(keyOf).filter(key=>d.base_cells[key]===undefined):[];
    const minecraft=readRegionMetadata(d.base_region_id).minecraft;
    if(minecraft&&minecraft!=='1.20.1')await prepareBlockAssets?.(minecraft);
    const normalized=states.map(state=>normalizeState(state,minecraft));
    const cells=missing.length?readSavedPositions(d.world_uuid,missing):{};
    if(missing.length){d={...d,base_cells:{...d.base_cells,...cells}};base=baseFor(d);}
    const mapping=new Map(states.map((s,i)=>[s,normalized[i]]));
    blocks=blocks.map(b=>({...b,state:mapping.get(b.state)}));
   }
   const changes=editOverlay(base,d.bounds,d.changes,blocks,args.reset),blockPatch=draftPatch(base,d.changes,changes);
   const template_blocks=args.reset?{}:{...d.template_blocks},template_stands=args.reset?{}:{...d.template_stands};
   for(const block of blocks){
    const key=keyOf(block),detail=imported?.blockDetails[key];
    if(detail)template_blocks[key]={...detail,state:block.state};
    else if(imported||template_blocks[key]?.state!==block.state)delete template_blocks[key];
   }
   const positionCounts=new Map();
   for(const stand of imported?.stands??[]){
    const position=stand.position.join(','),index=positionCounts.get(position)??0;
    positionCounts.set(position,index+1);
    template_stands[createHash('sha256').update(d.id+'/'+position+'/'+index).digest('hex').slice(0,32)]=stand;
   }
   const before={template_blocks:d.template_blocks??{},template_stands:d.template_stands??{}},after={template_blocks,template_stands};
   const detailChanged=JSON.stringify(before)!==JSON.stringify(after);
   const patch=detailChanged?{blocks:blockPatch,before,after}:blockPatch;
   const finish=async record=>{
    const result=await afterEdit(record,options,base);
    return imported?{...result,template:imported.summary}:{...result,edited_positions:blockPatch.length};
   };
   if(!blockPatch.length&&!detailChanged)return finish(d);
   const target=imported?.stands[0]?.position??(blocks.length?[blocks.at(-1).x,blocks.at(-1).y,blocks.at(-1).z]:d.focus);
   const next={...d,changes,...after,focus:d.schema===2?target:d.focus,revision:d.revision+1,undo_stack:[...(d.undo_stack??[]),patch].slice(-20),redo_stack:[],updated_at:new Date().toISOString()};
   atomic(file('drafts',d.id),next);
   return finish(next);
  }
  if(name==='review_draft_junctions'){
   const d=draft(args.draft_id);
   if(d.revision!==args.draft_revision)throw Error('草稿修订已变化，请按当前修订重新检查');
   const keys=reviewPositions(args.checks),saved=readSavedPositions(d.world_uuid,keys,{allowUnknown:true});
   const version=readRegionMetadata(d.base_region_id).minecraft;
   return {draft_id:d.id,draft_revision:d.revision,world_uuid:d.world_uuid,minecraft:version,
    ...reviewJunctions(args.checks,k=>saved[k]===undefined?undefined:(d.changes[k]??saved[k]),version)};
  }
  if(name==='preview_draft')return preview(draft(args.draft_id),{...requestedPreview({mode:args.mode,focus:args.focus,keep_camera:args.keep_camera??false}),reveal_changes:args.reveal_changes,expected_region_id:args.expected_region_id,reuse_preview_id:args.reuse_preview_id,prepare:args.prepare});
  if(name==='export_draft'){
   const d=draft(args.draft_id);
   const base=baseFor(d);
   const packet={schema:1,world_uuid:exportWorldUuid?.(d.world_uuid)??d.world_uuid,draft_id:d.id,draft_revision:d.revision,plan_id:d.plan_id,
    minecraft:readRegionMetadata(d.base_region_id).minecraft??base.minecraft,label:d.label,base:base.blocks,changes:d.changes,previously_applied:d.applied_states??{}};
   const payloads=Object.entries(d.template_blocks??{}).filter(([,detail])=>detail.payload);
   if(payloads.length)packet.block_entities=Object.fromEntries(payloads.map(([key,detail])=>[key,detail.payload]));
   if(Object.keys(d.template_stands??{}).length)packet.armor_stands=d.template_stands;
   const digest=createHash('sha256').update(JSON.stringify(packet)).digest('hex');
   const filename=path.join(folder('exports'),'design-'+d.id+'-'+d.revision+'-'+digest.slice(0,12)+'.json');
   if(!fs.existsSync(filename))atomic(filename,packet);
   return {draft_id:d.id,draft_revision:d.revision,world_uuid:packet.world_uuid,path:filename,sha256:digest,changed_positions:Object.keys(d.changes).length};
  }
  if(name==='list_history')return all('history').map(summary).slice(0,100);
  throw Error('Unknown design operation');
 }
 return {execute,readDraft:draft,saveGenerated};
}
