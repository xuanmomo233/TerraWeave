const radians=Math.PI/180;
const clamp=(x,min,max)=>Math.min(Math.max(x,min),max);
const lerp=(a,b,t)=>a+(b-a)*t;
const math=Object.freeze({
 abs:Math.abs,ceil:Math.ceil,floor:Math.floor,round:Math.round,trunc:Math.trunc,
 min:Math.min,max:Math.max,sqrt:Math.sqrt,pow:Math.pow,exp:Math.exp,ln:Math.log,mod:(a,b)=>a%b,
 sin:x=>Math.sin(x*radians),cos:x=>Math.cos(x*radians),tan:x=>Math.tan(x*radians),
 asin:x=>Math.asin(x)/radians,acos:x=>Math.acos(x)/radians,
 atan:x=>Math.atan(x)/radians,atan2:(y,x)=>Math.atan2(y,x)/radians,
 clamp,lerp,lerprotate:(a,b,t)=>a+(((b-a+180)%360+360)%360-180)*t
});
const queries=new Set(['anim_time','life_time','delta_time']);
const binary={
 '||':[1,(a,b)=>Number(!!(a||b))],'&&':[2,(a,b)=>Number(!!(a&&b))],
 '==':[3,(a,b)=>Number(a===b)],'!=':[3,(a,b)=>Number(a!==b)],
 '<':[4,(a,b)=>Number(a<b)],'<=':[4,(a,b)=>Number(a<=b)],
 '>':[4,(a,b)=>Number(a>b)],'>=':[4,(a,b)=>Number(a>=b)],
 '+':[5,(a,b)=>a+b],'-':[5,(a,b)=>a-b],
 '*':[6,(a,b)=>a*b],'/':[6,(a,b)=>b?a/b:0],'%':[6,(a,b)=>b?a%b:0]
};
const safe=value=>Number.isFinite(value)?value:0;
const variable=/^(variable|v|temp|t)\.([a-z_][\w.]*)$/;
const storage=scope=>scope==='temp'||scope==='t'?'temps':'variables';
const maxPrograms=2048,programs=new Map();

function parse(source){
 if(typeof source!=='string'||!source.trim()||source.length>2048)throw Error('MoLang 表达式过长或为空');
 const token=/\s*(?:(\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[a-z_][\w.]*|==|!=|<=|>=|&&|\|\||[()+*/%!<>=?,:;-])/giy,tokens=[];
 source=source.trim().toLowerCase();
 let position=0;
 while(position<source.length){
  const match=token.exec(source);
  if(!match||tokens.length>=512)throw Error('MoLang 表达式含不支持的语法');
  tokens.push(match[0].trim());position=token.lastIndex;
 }
 let cursor=0;
 const peek=()=>tokens[cursor];
 const take=()=>tokens[cursor++];
 const accept=value=>peek()===value&&(take(),true);
 const expect=value=>{if(!accept(value))throw Error('MoLang 表达式缺少 '+value);};
 function atom(){
  const name=take();
  if(!name)throw Error('MoLang 表达式不完整');
  if(name==='('){const inner=expression();expect(')');return inner;}
  if(name==='!'||name==='-'||name==='+'){
   const inner=atom();
   return name==='!'?c=>Number(!inner(c)):name==='-'?c=>-inner(c):inner;
  }
  if(/^\d|^\.\d/.test(name)){const value=safe(Number(name));return ()=>value;}
  if(name==='true'||name==='false')return ()=>Number(name==='true');
  if(name==='math.pi'){if(accept('('))expect(')');return ()=>Math.PI;}
  if(name.startsWith('math.')&&Object.hasOwn(math,name.slice(5))){
   const fn=math[name.slice(5)],args=[];
   expect('(');
   if(!accept(')')){do{args.push(expression());}while(accept(','));expect(')');}
   return c=>safe(fn(...args.map(arg=>arg(c))));
  }
  const query=/^(?:query|q)\.(\w+)$/.exec(name);
  if(query&&queries.has(query[1]))return c=>c.queries[query[1]]??0;
  const value=variable.exec(name);
  if(value)return c=>c[storage(value[1])].get(value[2])??0;
  throw Error('不支持的 MoLang 标识 '+name);
 }
 function expression(minimum=0){
  let left=atom();
  while(Object.hasOwn(binary,peek())&&binary[peek()][0]>=minimum){
   const operator=take(),[precedence,op]=binary[operator],before=left,right=expression(precedence+1);
   if(operator==='&&')left=c=>Number(!!before(c)&&!!right(c));
   else if(operator==='||')left=c=>Number(!!before(c)||!!right(c));
   else left=c=>safe(op(before(c),right(c)));
  }
  if(minimum===0&&accept('?')){
   const condition=left,yes=expression(),no=accept(':')?expression():()=>0;
   left=c=>condition(c)?yes(c):no(c);
  }
  return left;
 }
 const statements=[];
 do{
  const returns=accept('return');
  const assignment=!returns&&variable.exec(peek()??'')&&tokens[cursor+1]==='=';
  if(assignment){
   const [,scope,name]=variable.exec(take());take();
   const rhs=expression();
   statements.push({evaluate:c=>{const value=rhs(c);c[storage(scope)].set(name,value);return value;}});
  }else statements.push({returns,evaluate:expression()});
  if(cursor===tokens.length)break;
  expect(';');
 }while(cursor<tokens.length);
 return c=>{
  for(const statement of statements){
   const value=statement.evaluate(c);
   if(statement.returns||statements.length===1)return safe(value);
  }
  return 0;
 };
}

export function compileMolang(source){
 if(!programs.has(source)){
  if(programs.size>=maxPrograms)programs.delete(programs.keys().next().value);
  programs.set(source,parse(source));
 }
 return programs.get(source);
}

export function animationContext(time,elapsed=time,delta=0,variables=new Map()){
 return {queries:{anim_time:time,life_time:elapsed,delta_time:delta},variables};
}

export function evaluateMolang(source,context){
 return compileMolang(source)({...context,temps:new Map()});
}
