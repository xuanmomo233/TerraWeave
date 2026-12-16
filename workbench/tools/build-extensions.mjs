import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {Marked} from 'marked';
import {extensionApiVersion} from './plugin-package-store.mjs';

const sources=new URL('../plugins-src/',import.meta.url);
const output=new URL('../plugins/',import.meta.url);
const packages=[
 {file:'ai-chat',entry:'chat-extension.mjs',id:'ai_chat',title:'AI 聊天 · Agent',description:'多轮地图创作 Agent，支持图片附件、工程工具、任务工作流和全局会话。',version:'1.14.0'},
 {file:'codex-workbench',entry:'codex-workbench-extension.mjs',id:'codex_workbench',title:'Codex',description:'使用本机 Codex 调用工坊插件，管理共享会话并查看工具、进度和文件变更。',version:'1.5.1'},
 {file:'build-design',entry:'build-design-extension.mjs',id:'build_design',title:'建造设计',description:'按需选址、采样与验收草稿。包含任务工作流、工程规则和建造 Skill。',version:'1.1.4'},
 {file:'terrain-design',entry:'terrain-design-extension.mjs',id:'terrain_design',title:'地形设计',description:'在工程中编辑地形图块，支持条件填充、蒙版和 16 位高度图导出。',version:'2.4.0'},
 {file:'building-templates',entry:'template-extension.mjs',id:'building_templates',title:'建筑模板导入',
  description:'注册 WorldEdit 和 Litematica 模板解析器。',version:'1.2.1'},
 {file:'model-library',entry:'model-library-extension.mjs',id:'model_library',title:'Blockbench 模型库',
  description:'导入模型、处理动画、管理模型摆放和导出 ArcartX 静态摆件。',version:'1.2.1'},
 {file:'layout-example',entry:'layout-example.mjs',id:'layout_example',title:'布局导入示例插件',
  description:'注册 .twlayout 格式及一个可从 MCP 调用的示例命令。',version:'1.0.0'},
];

const chatPanelLoader={name:'chat-panel',setup(builder){
 builder.onLoad({filter:/(?:chat|codex-workbench)-panel\.html$/},async({path})=>{
  const license=await fs.readFile(new URL('../node_modules/marked/LICENSE',import.meta.url),'utf8');
  const renderer=await build({entryPoints:[fileURLToPath(new URL('chat-markdown.mjs',sources))],
   bundle:true,write:false,format:'iife',platform:'browser',globalName:'chatMarkdown',minify:true,
   banner:{js:'/*! '+license.replaceAll('*/','* /')+' */'}});
  const html=await fs.readFile(path,'utf8');
  const styles=await fs.readFile(new URL('chat-markdown.css',sources),'utf8');
  return {loader:'text',contents:html.replace('<script data-markdown></script>',()=>'<style>'+styles+'</style><script>'+renderer.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')+'</script>')};
 });
}};
const escapeText=text=>text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const guideMarkdown=new Marked({renderer:{
 html:({text})=>escapeText(text),
 image:({text})=>escapeText(text),
 link({href,tokens}){
  const label=this.parser.parseInline(tokens);
  return href==='reference.md'?'<a href="#reference">'+label+'</a>':label;
 },
}});
const buildGuideLoader={name:'build-design-guide',setup(builder){
 builder.onLoad({filter:/build-design-guide\.html$/},async({path})=>{
  const documents=[['RULES','AGENTS.md'],['SKILL','SKILL.md'],['REFERENCE','reference.md']];
  const files=documents.map(([,name])=>fileURLToPath(new URL('build-design/'+name,sources)));
  const [template,...markdown]=await Promise.all([path,...files].map(file=>fs.readFile(file,'utf8')));
  const contents=documents.reduce((html,[key],index)=>{
   let body=markdown[index].replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n\s*/,'');
   if(key==='RULES')body=body.replace(/^(\d+\.\s+)([^。\r\n]+)。/gm,'$1**$2**。');
   return html.replace('<!-- GUIDE_'+key+' -->',()=>guideMarkdown.parse(body));
  },template);
  return {loader:'text',contents,watchFiles:files};
 });
}};
const panelLoaders={ai_chat:[chatPanelLoader],codex_workbench:[chatPanelLoader],build_design:[buildGuideLoader]};
for(const {file,entry,id,title,description,version='1.1.0'} of packages){
 const result=await build({entryPoints:[fileURLToPath(new URL(entry,sources))],platform:'node',
  format:'esm',target:'node22',plugins:panelLoaders[id]??[],bundle:true,write:false,legalComments:'inline',loader:{'.html':'text','.md':'text'}});
 const manifest={schema:1,api_version:extensionApiVersion,id,title,description,version,kind:'code',
  ...(['model_library','building_templates'].includes(id)?{capability:id}:{}),source:result.outputFiles[0].text};
 await fs.mkdir(output,{recursive:true});
 await fs.writeFile(new URL(file+'.twplugin.json',output),JSON.stringify(manifest,null,2)+'\n');
}

const mods=[
 ['doday','Doday'],['doomsday_decoration','Doomsday Decoration'],
 ['supplementaries','Supplementaries','supplementaries','supplementaries-server'],
 ['framedblocks','FramedBlocks','framedblocks','framedblocks-server'],
 ['everycomp','Every Compat','every-compat','every-compat-server'],
 ['rechiseled','Rechiseled','rechiseled','rechiseled-server'],
 ['rechiseledcreate','Rechiseled: Create','rechiseled','rechiseled-server'],
 ['beautify','Beautify!'],
 ['decorative_blocks','Decorative Blocks','decorative-blocks','decorative-blocks-server'],
 ['twigs','Twigs'],['handcrafted','Handcrafted'],
 ['architects_palette','Architects Palette','architects-palette'],
 ['create','Create'],['createdeco','Create Deco'],
 ['farmersdelight','Farmer’s Delight'],
 ['refurbished_furniture','Refurbished Furniture','refurbished-furniture'],
 ['mcwwindows','Macaw’s Windows'],['mcwroofs','Macaw’s Roofs'],['mcwfurnitures','Macaw’s Furniture'],
 ['mcwdoors','Macaw’s Doors'],['mcwtrpdoors','Macaw’s Trapdoors'],['mcwbridges','Macaw’s Bridges'],
 ['mcwfences','Macaw’s Fences and Walls'],['mcwlights','Macaw’s Lights and Lamps'],
 ['mcwpaths','Macaw’s Paths and Pavings'],['mcwstairs','Macaw’s Stairs']
];
const modOutput=new URL('mods/',output);
const modVersions={everycomp:'1.0.1',framedblocks:'1.0.1',supplementaries:'1.0.1'};
await fs.mkdir(modOutput,{recursive:true});
const compileMod=async(entry,extension,platform)=>entry&&(await build({
 entryPoints:[fileURLToPath(new URL('mods/'+entry+extension,sources))],bundle:true,
 write:false,format:'esm',target:platform==='node'?'node22':'es2022',platform,minify:true,legalComments:'inline'
})).outputFiles[0].text;
for(const [namespace,name,rendererEntry,serverEntry] of mods){
 const [renderer,server]=await Promise.all([compileMod(rendererEntry,'.js','browser'),compileMod(serverEntry,'.mjs','node')]);
 const manifest={schema:1,api_version:extensionApiVersion,id:'mod_'+namespace,title:name+' · 模组适配',
  description:'从用户提供的 JAR 读取 '+name+' 的方块资源。',version:modVersions[namespace]??'1.0.0',kind:'mod_render',namespaces:[namespace],renderer,server};
 await fs.writeFile(new URL(namespace+'.twplugin.json',modOutput),JSON.stringify(manifest,null,2)+'\n');
}
