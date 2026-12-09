export const fields = {
 background:'工作区底色', chrome:'标题与工具栏', panel:'面板底色', field:'输入框',
 text:'正文', muted:'辅助文字', heading:'标题', accent:'强调色', selected:'选中背景', line:'分隔线'
};
const keys=Object.keys(fields);
export const presets={
 atlas:['岩墨','#16181d','#1b1e24','#23262d','#2b2f38','#e2e4ea','#b0b5c2','#f4f5f8','#aab9fa','#363e56','#424751'],
 graphite:['暖灰','#1c1917','#201e1b','#292623','#33302b','#ece7df','#bcb6ac','#faf6ef','#e8bd8c','#484034','#4c463e'],
 midnight:['深海','#101723','#141d2b','#1b2738','#233147','#e1e9f5','#afc0d5','#f0f6ff','#88bafa','#2d435e','#384c65'],
 paper:['浅砂','#e6d9c2','#e9ddc4','#f0e5d0','#fbf3e5','#403427','#65533d','#302316','#825139','#e2c8a4','#bca88c'],
 drafting:['石墨','#161d21','#20292e','#242f34','#182126','#d6e1e2','#a4b6bb','#f2f6f6','#78ced1','#314c52','#415259'],
 folio:['霜蓝','#dce7f2','#d4e0ee','#eaf2fa','#f7fbff','#22354a','#4b6278','#16283b','#245784','#cbdff3','#9db3c9'],
 screening:['铜棕','#181719','#242123','#2c292b','#201d1f','#e6dfda','#baafa9','#faf4eb','#e0ae78','#514136','#4b4443'],
 plum:['暮紫','#201923','#281e2e','#322638','#3e3045','#f2e5f0','#c6b2c5','#fbf2fa','#ecabd6','#563950','#604963']
};
export const panelLayouts={
 planning:{standard:'标准',drafting:'紧凑树',folio:'分段索引',screening:'双行条目'},
 inspector:{standard:'标准',drafting:'横排参数',folio:'纵向参数',screening:'分组表单'},
 dock:{standard:'标准',drafting:'紧凑缩略图',folio:'图文列表',screening:'大图网格'}
};
const panelKeys=Object.keys(panelLayouts);
const uniformLayout=mode=>Object.fromEntries(panelKeys.map(panel=>[panel,mode]));
const legacyAtlas=['#102028','#12232a','#1a2c33','#21363c','#e5f1f0','#adc3c4','#7bd4c5','#25504e','#35494e'];
const previousLightColors={
 paper:['#eceeea','#f5f6f2','#fcfcf9','#f1f2ed','#30382f','#536052','#18271c','#286748','#dceade','#c6cec3'],
 folio:['#e1e7ea','#e8eef1','#f8fafb','#ffffff','#23323f','#4e6270','#152633','#285882','#dce9f3','#bccbd5']
};
export function presetTheme(preset='atlas',fontSize=14){
 return {version:3,preset,fontSize,colors:Object.fromEntries(keys.map((k,i)=>[k,presets[preset][i+1]])),layout:uniformLayout('standard')};
}
export function parseTheme(value){
 if(![1,2,3].includes(value?.version)||!Object.hasOwn(presets,value.preset))throw Error('外观格式或版本不受支持');
 const size=value.version===1?14:value.fontSize;
 if(!Number.isInteger(size)||size<12||size>18)throw Error('界面字号应为 12 至 18');
 const theme=presetTheme(value.preset,size);
 if(value.version<3){
  if(Object.hasOwn(panelLayouts.planning,value.preset))theme.layout=uniformLayout(value.preset);
 }else{
  for(const panel of panelKeys){
   const mode=value.layout?.[panel];
   if(!Object.hasOwn(panelLayouts[panel],mode))throw Error('无效的编辑器排版');
   theme.layout[panel]=mode;
  }
 }
 const legacyKeys=keys.filter(k=>k!=='heading');
 if(value.version===1&&value.preset==='atlas'&&legacyKeys.every((k,i)=>value.colors?.[k]?.toLowerCase?.()===legacyAtlas[i]))return theme;
 const oldLight=previousLightColors[value.preset];
 if(oldLight&&keys.every((k,i)=>(value.version===1&&k==='heading')||value.colors?.[k]?.toLowerCase?.()===oldLight[i]))return theme;
 for(const key of keys){
  const color=value.version===1&&key==='heading'?value.colors?.text:value.colors?.[key];
  if(typeof color!=='string'||!/^#[0-9a-f]{6}$/i.test(color))throw Error('无效颜色 · '+fields[key]);
  theme.colors[key]=color.toLowerCase();
 }
 return theme;
}
export function inkFor(background){
 const rgb=background.slice(1).match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
 return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722>.179?'#000000':'#ffffff';
}
