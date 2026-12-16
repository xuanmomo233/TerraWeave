import rules from './build-design/AGENTS.md';
import skill from './build-design/SKILL.md';
import reference from './build-design/reference.md';
import html from './build-design-guide.html';
import {componentSchema} from '../tools/component-review.mjs';

const integer={type:'integer'},id={type:'string'},toggle={type:'boolean'};
const point={type:'array',items:integer,minItems:3,maxItems:3};
const schema=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const draftRevision={draft_id:id,draft_revision:integer};
const tools=[
 {name:'recommend_build_sites',description:'在区域规划内扫描完整占地，报告候选位置、地面高程范围、已查列数及估算土方。',
  inputSchema:schema({plan_id:id,width:integer,depth:integer,rotate:toggle,allow_water:toggle,exclude_plan_ids:{type:'array',items:id}},['plan_id','width','depth'])},
 {name:'sample_world_surface',description:'批量读取自选 [X,Z] 的地面高程和表层覆盖。只代表各个样点。',
  inputSchema:schema({points:{type:'array',items:{type:'array',items:integer,minItems:2,maxItems:2},minItems:1,maxItems:24},world_revision:id},['points'])},
 {name:'review_draft',description:'按草稿修订验收结构和相邻存档方块。可附加构件与净空规格、步行路线和光照估算。',
  inputSchema:schema({...draftRevision,component_checks:componentSchema,walk_start:point,walk_targets:{type:'array',items:point,maxItems:32},lighting:toggle},['draft_id','draft_revision'])},
 {name:'review_draft_junctions',description:'按草稿修订验收指定接缝。level 查齐平，half_step 查半格高差，support 查上下承托面。',
  inputSchema:schema({...draftRevision,checks:{type:'array',minItems:1,maxItems:256,items:schema({
   kind:{type:'string',enum:['level','half_step','support']},a:point,b:point,
  },['kind','a','b'])}},['draft_id','draft_revision','checks'])},
];
const guides={'AGENTS.md':rules,'SKILL.md':skill,'reference.md':reference};

export function activate(api){
 for(const tool of tools)api.registerHostRead(tool,tool.name);
 api.registerTool({
  name:'read_build_design_guide',
  description:'按用户要求读取建造设计插件的可选规则、Skill 或验收参考。',
  annotations:{readOnlyHint:true},
  inputSchema:schema({file:{type:'string',enum:Object.keys(guides)}},['file']),
 },({file})=>{
  if(!Object.hasOwn(guides,file))throw Error('请选择已有指南文件');
  return {file,content:guides[file]};
 });
 api.registerPanel({id:'guide',title:'建造设计指南',html},()=>null);
 const workflows=[
  {id:'site',title:'选址分析',requires:'area',readOnly:true,tools:['recommend_build_sites','sample_world_surface'],
   task:'从当前区域规划选址，比较完整占地与周边样点。报告候选范围、高程、土方和待核实事项。'},
  {id:'trial',title:'建筑试段',requires:'plan',readOnly:false,tools:tools.map(tool=>tool.name),
   task:'按用户要求在当前规划制作或验收代表性试段。扩建前从玩家视角验收选材，墙柱合并后复查受影响的通行净空。'},
  {id:'review',title:'草稿验收',requires:'draft',readOnly:true,tools:['review_draft','review_draft_junctions','sample_world_surface'],
   task:'核对当前草稿及其修订。按用户目标用方块和现场资料解释构造、通行及衔接。需要判断用料与配色时引用当前修订的画面。逐项记录通过、问题与未知。'},
 ];
 for(const {task,...workflow} of workflows)api.registerAgentWorkflow({...workflow,
  tools:[...workflow.tools,'read_build_design_guide'],instructions:[task,rules,skill,reference].join('\n\n')});
}
