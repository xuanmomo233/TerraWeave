import fs from 'node:fs';

export function activate(api){
 api.registerTool({
  name:'layout_example_formats',
  title:'查看布局导入格式',
  description:'Return the file format registered by the example extension.',
  inputSchema:{type:'object'},
 },()=>({formats:['.twlayout'],api_version:api.version}));

 api.registerImporter(['.twlayout'],({path,origin})=>{
  const size=fs.statSync(path);
  if(!size.isFile()||size.size>64*1024)throw Error('请选择不超过 64 KiB 的布局文件');
  const {blocks:layout}=JSON.parse(fs.readFileSync(path,'utf8'));
  if(!Array.isArray(layout)||!layout.length||layout.length>1024)throw Error('布局必须包含 1–1024 个方块');
  const blocks=layout.map(cell=>{
   if(!cell||![cell.x,cell.y,cell.z].every(Number.isSafeInteger)||typeof cell.state!=='string')
    throw Error('布局方块需要整数坐标和方块状态');
   return {x:origin[0]+cell.x,y:origin[1]+cell.y,z:origin[2]+cell.z,state:cell.state};
  });
  return {blocks,blockDetails:{},stands:[],summary:{
   format:'twlayout',placed_cells:blocks.length,block_entities:0,armor_stands:0,skipped_entities:0,skipped_block_entities:0,
  }};
 });
}
