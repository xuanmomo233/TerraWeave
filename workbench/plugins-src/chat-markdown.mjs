import {Lexer} from 'marked';

const tags={paragraph:'p',blockquote:'blockquote',em:'em',strong:'strong',del:'del',list_item:'li'};
const entityDecoder=document.createElement('textarea');

function plainText(text){
 return text.replace(/&(?:#[0-9]+|#x[0-9a-f]+|[a-z][a-z0-9]+);/gi,entity=>{
  entityDecoder.innerHTML=entity;
  return entityDecoder.value;
 });
}

function appendTokens(parent,tokens){
 for(const token of tokens){
  let node;
  switch(token.type){
   case 'space':case 'def':continue;
   case 'br':case 'hr':node=document.createElement(token.type);break;
   case 'text':
    if(token.tokens)appendTokens(parent,token.tokens);
    else parent.append(plainText(token.text));
    continue;
   case 'escape':case 'html':parent.append(token.text);continue;
   case 'heading':node=document.createElement('h'+token.depth);appendTokens(node,token.tokens);break;
   case 'list':
    node=document.createElement(token.ordered?'ol':'ul');
    if(token.ordered&&token.start!==1)node.start=token.start;
    appendTokens(node,token.items);break;
   case 'checkbox':parent.append(token.checked?'☑ ':'☐ ');continue;
   case 'code':case 'codespan':{
    const code=document.createElement('code');code.textContent=token.text;
    if(token.type==='codespan')node=code;
    else{node=document.createElement('pre');node.append(code);}
    break;
   }
   case 'image':parent.append(token.text||token.href);continue;
   case 'link':{
    const target=plainText(token.href??'');
    let url;
    try{const parsed=new URL(target);if(['http:','https:'].includes(parsed.protocol))url=parsed;}catch{}
    const file=/^(?:[a-z]:[\\/]|\/[a-z]:[\\/]|\/(?!\/)|\.\.?\/)/i.test(target);
    if(!url&&!file){appendTokens(parent,token.tokens);continue;}
    node=document.createElement('a');node.href='#';node.dataset.contextLink=target;node.title=target;
    if(token.text===token.href&&url)node.textContent=url.hostname+(url.pathname==='/'?'':'/…');
    else appendTokens(node,token.tokens);
    break;
   }
   case 'table':{
    node=document.createElement('div');node.className='markdown-table';
    const table=document.createElement('table');node.append(table);
    const labels=token.header.map(cell=>plainText(cell.text));
    for(const [section,rows] of [['thead',[token.header]],['tbody',token.rows]]){
     const group=document.createElement(section);table.append(group);
     for(const cells of rows){
      const row=document.createElement('tr');group.append(row);
      for(const [index,cell] of cells.entries()){
       const td=document.createElement(cell.header?'th':'td');
       if(cell.header)td.scope='col';
       else if(labels[index])td.dataset.column=labels[index];
       if(cell.align)td.style.textAlign=cell.align;
       appendTokens(td,cell.tokens);row.append(td);
      }
     }
    }
    break;
   }
   default:
    if(!tags[token.type]){parent.append(token.raw??'');continue;}
    node=document.createElement(tags[token.type]);appendTokens(node,token.tokens);
  }
  parent.append(node);
 }
}

export function renderMarkdown(body,source){
 const fragment=document.createDocumentFragment();
 appendTokens(fragment,Lexer.lex(source));
 // Retain completed blocks while the last paragraph or list is streaming.
 let index=0;
 for(const block of [...fragment.childNodes]){
  const current=body.childNodes[index++];
  if(!current)body.append(block);
  else if(!current.isEqualNode(block)){
   if(current.nodeName===block.nodeName&&current.childNodes.length===1&&block.childNodes.length===1&&
      current.firstChild.nodeType===Node.TEXT_NODE&&block.firstChild.nodeType===Node.TEXT_NODE&&
      block.textContent.startsWith(current.textContent)){
    current.firstChild.appendData(block.textContent.slice(current.textContent.length));
   }else current.replaceWith(block);
  }
 }
 while(body.childNodes.length>index)body.lastChild.remove();
}
