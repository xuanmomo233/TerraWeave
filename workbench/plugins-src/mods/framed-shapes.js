const unit=[0,0,0,1,1,1];
const halfTurn=Math.PI;
const quarterTurn=-Math.PI/2;
const region=(bounds,side=0,planes=[],turn=0)=>({bounds,side,planes,turn});
const inverse=plane=>plane.map(value=>-value);
const slab=(top,side)=>region([0,top?.5:0,0,1,top?1:.5,1],side);
const edge=(top,side,turn=0)=>region([0,top?.5:0,0,1,top?1:.5,.5],side,[],turn);
const panel=(side,turn=0)=>region([0,0,0,1,1,.5],side,[],turn);
const pillar=(side,turn=0)=>region([0,0,0,.5,1,.5],side,[],turn);
const corner=(top,side,turn=0)=>region([0,top?.5:0,0,.5,top?1:.5,.5],side,[],turn);

// A facing-north template in block coordinates. Rotate all parts together at placement.
function stairs(top,side,turn=0){
 return [slab(top,side),edge(!top,side,turn+(top?halfTurn:0))];
}

function halfStairs(top,right,side){
 const x=right?.5:0;
 return [region([x,top?.5:0,0,x+.5,top?1:.5,1],side),
  region([x,top?0:.5,0,x+.5,top?.5:1,.5],side)];
}

function verticalStairs(type,side){
 if(type==='top_corner'||type==='bottom_corner'){
  const top=type==='bottom_corner';
  return [pillar(side),region([.5,top?.5:0,0,1,top?1:.5,.5],side),
   region([0,top?.5:0,.5,.5,top?1:.5,1],side)];
 }
 return [panel(side),region([0,0,.5,.5,1,1],side)];
}

function verticalHalfStairs(top,side){
 return [edge(top,side),region([0,top?.5:0,.5,.5,top?1:.5,1],side)];
}

function checker(kind,top,second){
 const parts=[];
 for(let x=0;x<2;x++)for(let y=0;y<2;y++)for(let z=0;z<2;z++){
  if(kind==='slab'&&y!==Number(top)||kind==='panel'&&z!==0)continue;
  const side=(x+z+(kind==='slab'?1-Number(top):y))%2;
  if(second!==undefined&&side!==second)continue;
  parts.push(region([x/2,y/2,z/2,(x+1)/2,(y+1)/2,(z+1)/2],second===undefined?side:0));
 }
 return parts;
}

function lattice(props,thick){
 const a=thick?.25:.375,b=1-a;
 const parts=[region([a,a,a,b,b,b])];
 const axes=[props.x_axis,props.y_asix??props.y_axis,props.z_axis];
 for(const [axis,enabled] of axes.entries()){
  if(enabled!=='true')continue;
  for(const upper of [false,true]){
   const box=[a,a,a,b,b,b];
   box[axis]=upper?b:0;
   box[axis+3]=upper?1:a;
   parts.push(region(box));
  }
 }
 return parts;
}

function slopeSlab(top,topHalf,side=0,turn=0,elevated=false){
 const offset=elevated?(top?0:.5):topHalf?.5:0;
 const plane=top?[0,-1,.5,-offset]:[0,1,.5,offset+.5];
 const start=topHalf&&!elevated?.5:0,end=topHalf||elevated?1:.5;
 return region([0,start,0,1,end,1],side,[plane],turn);
}

function slopePanel(props,side=0,turn=0,mode='single'){
 const front=props.front==='true';
 const [x,y]=({up:[0,1],down:[0,-1],left:[-1,0],right:[1,0]})[props.rotation]??[0,1];
 const t=x<0||y<0?-.5:0;
 const plane=[x*.5,y*.5,1,.5+t];
 const bounds=mode==='extended'?unit:[0,0,front?.5:0,1,1,front?1:.5];
 if(mode==='extended')plane[3]+=.5;
 else if(front)plane[3]+=.5;
 if(mode==='compound')return region(unit,side,[plane,[-plane[0],-plane[1],-1,-plane[3]+.5]],turn);
 return region(bounds,side,[plane],turn);
}

const oppositeRotation={up:'down',down:'up',left:'left',right:'right'};
const rearPanel=props=>({...props,rotation:oppositeRotation[props.rotation??'up']});
const adjustable=new Set(['adj_double_slab','adj_double_copycat_slab','adj_double_panel','adj_double_copycat_panel']);
const clockwise={up:'right',right:'down',down:'left',left:'up'};
const counterclockwise={up:'left',left:'down',down:'right',right:'up'};
const opposite={...oppositeRotation,left:'right',right:'left'};
const rearCorner=(rotation,reverse=false)=>{
 const vertical=rotation==='up'||rotation==='down';
 return (vertical===reverse?clockwise:counterclockwise)[rotation];
};

// Partition a union or complement into convex regions without overlapping volume.
function clipUnion(bounds,planes,side,turn){
 return planes.map((plane,i)=>region(bounds,side,[...planes.slice(0,i).map(inverse),plane],turn));
}

function heightCorner(top,topHalf,depth,inner,elevated,side=0,turn=0){
 const height=elevated?1:depth,base=topHalf&&!elevated&&depth<1?.5:0;
 const end=topHalf||elevated||depth===1?1:depth;
 const ceiling=top?end-height:base+height;
 const bounds=[0,base,0,1,end,1];
 const planes=[[depth,top?-1:1,0,top?-ceiling:ceiling],[0,top?-1:1,depth,top?-ceiling:ceiling]];
 return inner?clipUnion(bounds,planes,side,turn):[region(bounds,side,planes,turn)];
}

function flatSlabCorner(name,top,topHalf){
 const make=(isTop,isTopHalf,inner,elevated=false,side=0,turn=0)=>
  heightCorner(isTop,isTopHalf,.5,inner,elevated,side,turn);
 switch(name){
  case 'flat_slope_slab_corner':return make(top,topHalf,false);
  case 'flat_inner_slope_slab_corner':return make(top,topHalf,true);
  case 'flat_elev_slope_slab_corner':return make(top,top,false,true);
  case 'flat_elev_inner_slope_slab_corner':return make(top,top,true,true);
  case 'flat_double_slope_slab_corner':
   return [...make(top,topHalf,true),...make(!top,topHalf,false,false,1,halfTurn)];
  case 'flat_inv_double_slope_slab_corner':
   return [...make(!top,top,true,false,0,halfTurn),...make(top,!top,false,false,1)];
  case 'flat_elev_double_slope_slab_corner':
  case 'flat_elev_inner_double_slope_slab_corner':{
   const inner=name.includes('_inner_');
   return [...make(top,top,inner,true),...make(!top,!top,!inner,false,1,halfTurn)];
  }
  case 'flat_stacked_slope_slab_corner':
  case 'flat_stacked_inner_slope_slab_corner':
   return [slab(top),...make(top,!top,name.includes('_inner_'),false,1)];
 }
}

function flatPanelCorner(name,props){
 const rotation=props.rotation??'up',front=props.front==='true';
 function make(rot,inFront,inner,extended=false,side=0,turn=0){
  const mode=extended?'extended':'single';
  const first=slopePanel({...props,front:String(inFront),rotation:rot},side,turn,mode);
  const second=slopePanel({...props,front:String(inFront),rotation:counterclockwise[rot]},side,turn,mode);
  const planes=[...first.planes,...second.planes];
  return inner?clipUnion(first.bounds,planes,side,turn):[region(first.bounds,side,planes,turn)];
 }
 switch(name){
  case 'flat_slope_panel_corner':return make(rotation,front,false);
  case 'flat_inner_slope_panel_corner':return make(rotation,front,true);
  case 'flat_ext_slope_panel_corner':return make(rotation,front,false,true);
  case 'flat_ext_inner_slope_panel_corner':return make(rotation,front,true,true);
  case 'flat_double_slope_panel_corner':
   return [...make(rotation,front,true),...make(rearCorner(rotation),!front,false,false,1,halfTurn)];
  case 'flat_inv_double_slope_panel_corner':
   return [...make(rearCorner(rotation,true),true,true,false,0,halfTurn),
    ...make(opposite[rotation],true,false,false,1)];
  case 'flat_ext_double_slope_panel_corner':
  case 'flat_ext_inner_double_slope_panel_corner':{
   const inner=name.includes('_inner_');
   return [...make(rotation,false,inner,true),...make(rearCorner(rotation),false,!inner,false,1,halfTurn)];
  }
  case 'flat_stacked_slope_panel_corner':
  case 'flat_stacked_inner_slope_panel_corner':
   return [panel(0),...make(rotation,true,name.includes('_inner_'),false,1)];
 }
}

// A corner panel thickens along either of the two perpendicular walls.
function uprightCornerPanel(size,top,inner,side,turn){
 const limit=size==='small'?.5:1;
 const slopeTop=inner?!top:top;
 const planes=[[1,slopeTop?-.5:.5,0,limit-(slopeTop?.5:0)],
  [0,slopeTop?-.5:.5,1,limit-(slopeTop?.5:0)]];
 const boxes=size==='small'?[[0,0,0,.5,1,.5]]:
  size==='large'?[[.5,0,0,1,1,1],[0,0,.5,.5,1,1]]:[unit];
 if(size==='ext'&&inner){
  const open=clipUnion([0,0,0,.5,1,.5],
   [[-1,top?.5:-.5,0,top?0:-.5],[0,top?.5:-.5,-1,top?0:-.5]],side,turn);
  return [...open,region([.5,0,0,1,1,1],side,[],turn),region([0,0,.5,.5,1,1],side,[],turn)];
 }
 return boxes.flatMap(bounds=>inner?clipUnion(bounds,planes.map(inverse),side,turn):[region(bounds,side,planes,turn)]);
}

function cornerPanel(name,props,top){
 const wall=name.endsWith('_w'),base=wall?name.slice(0,-2):name;
 const rotation=props.rotation??'up';
 const make=(size,isTop,inner,side=0,turn=0,rot=rotation)=>{
  const parts=uprightCornerPanel(size,wall?false:isTop,inner,side,turn);
  if(!wall)return parts;
  // Move the taper axis to the facing direction and select the wall corner.
  const east=rot==='right'||rot==='down',up=rot==='right'||rot==='up';
  return parts.map(part=>({...part,basis:[east?-1:1,up?-3:3,2]}));
 };
 const single=/^(small|large|ext)_(inner_)?corner_slope_panel$/.exec(base);
 if(single)return make(single[1],top,Boolean(single[2]));
 const back=rearCorner(rotation,true),turn=wall?halfTurn:0;
 switch(base){
  case 'small_double_corner_slope_panel':
  case 'large_double_corner_slope_panel':{
   const size=base.startsWith('small')?'small':'large';
   return [...make(size,top,true),...make(size,!top,false,1,turn,back)];
  }
  case 'ext_double_corner_slope_panel':
   return [...make('ext',top,false),...make('large',!top,true,1,turn,back)];
  case 'ext_inner_double_corner_slope_panel':
   return [...make('ext',top,true),...make('small',!top,false,1,turn,back)];
  case 'inv_double_corner_slope_panel':
   return [...make('large',top,false),...make('small',!top,true,1,turn,back)];
  case 'stacked_corner_slope_panel':
  case 'stacked_inner_corner_slope_panel':{
   const inner=base.includes('_inner_');
   const east=rotation==='right'||rotation==='down',upper=rotation==='up'||rotation==='right';
   const other=east?quarterTurn:-quarterTurn;
   const straight=wall?(inner?stairs(!upper,0,other+halfTurn):[edge(upper,0,other)]):
    (inner?verticalStairs('vertical',0).map(part=>({...part,turn:halfTurn})):[pillar(0)]);
   return [...straight,...make(inner?'small':'large',top,inner,1)];
  }
 }
}

function threeway(top,side,turn,inner){
 const planes=top?[[1,-1,0,0],[0,-1,1,0],[1,0,1,1]]:[[1,1,0,1],[0,1,1,1],[1,0,1,1]];
 if(!inner)return [region(unit,side,planes,turn)];
 // The mating part is rotated half a turn and mirrored vertically.
 const flipped=planes.map(([x,y,z,w])=>[-x,-y,-z,w-x-y-z]);
 return clipUnion(unit,flipped.map(inverse),side,turn);
}

const prismPlanes=[[1,1,0,1],[-1,1,0,0]];
const directionVectors={up:2,down:-2,north:-3,south:3,west:-1,east:1};
function prismParts(state,inner,side=0){
 const [direction='up',axis='z']=state.split('_');
 const peak=directionVectors[direction]??2,axisIndex={x:1,y:2,z:3}[axis]??3;
 const cross=6-Math.abs(peak)-axisIndex;
 if(cross<1||cross>3)return [];
 const planes=inner?prismPlanes.map(([x,y,z,w])=>[x,-y,z,w-y]):prismPlanes;
 const parts=inner?clipUnion(unit,planes.map(inverse),side,0):[region(unit,side,planes)];
 return parts.map(part=>({...part,basis:[cross,peak,axisIndex]}));
}

function slopedPrismParts(state,inner,side=0){
 const [direction='up',orientation='north']=state.split('_');
 const peak=directionVectors[direction]??2,along=-(directionVectors[orientation]??-3);
 const cross=6-Math.abs(peak)-Math.abs(along);
 if(cross<1||cross>3)return [];
 const lower=[...prismPlanes,[0,1,1,1]];
 const flipped=lower.map(([x,y,z,w])=>[x,-y,z,w-y]);
 const parts=inner?clipUnion(unit,flipped.map(inverse),side,0):[region(unit,side,lower)];
 return parts.map(part=>({...part,basis:[cross,peak,along]}));
}

function prismCorner(top,inner,side,turn){
 // The saved offset splits the diagonal into two UV faces on the same plane.
 const outer=[[1,top?-1:1,1,top?0:1]];
 if(!inner)return [region(unit,side,outer,turn)];
 const complement=outer.map(([x,y,z,w])=>[x,y,z,x+y+z-w]);
 return clipUnion(unit,complement,side,turn);
}

function slopeEdge(type,alternate,elevated,side=0,turn=0){
 const edge=[region(unit,side,[[0,1,1,alternate||elevated?1.5:.5]],turn)];
 if(alternate)edge[0].bounds=[0,.5,.5,1,1,1];
 const basis=type==='top'?[1,-2,3]:type==='horizontal'?[2,1,3]:undefined;
 return edge.map(part=>({...part,basis}));
}

export const isFramedAscendingRail=name=>/^(?:fancy_)?(?:(?:powered|detector|activator)_)?rail_slope$/.test(name);

export function framedSolidRegions(name,props,appearance){
 const top=props.top==='true'||props.half==='top';
 const right=props.right==='true';
 const topHalf=props.top_half==='true';
 if(name.startsWith('flat_')&&name.endsWith('_slope_slab_corner'))return flatSlabCorner(name,top,topHalf);
 if(name.startsWith('flat_')&&name.endsWith('_slope_panel_corner'))return flatPanelCorner(name,props);
 if(name.includes('corner_slope_panel'))return cornerPanel(name,props,top);
 if(isFramedAscendingRail(name)){
  const direction=props.shape?.slice('ascending_'.length)??'north';
  const turns={north:0,east:quarterTurn,south:halfTurn,west:-quarterTurn};
  return [region(unit,0,[[0,1,1,1]],turns[direction]??0)];
 }
 if(adjustable.has(name)){
  const height=(appearance?.firstHeight??8)/16;
  return name.endsWith('slab')?[region([0,0,0,1,height,1]),region([0,height,0,1,1,1],1)]:
   [region([0,0,1-height,1,1,1]),region([0,0,0,1,1,1-height],1)];
 }
 if(name==='collapsible_copycat_block'){
  const offsets=Array.from({length:6},(_,i)=>((appearance?.offsets??0)>>>(4*i)&15)/16);
  const [down,up,north,south,west,east]=offsets;
  const bounds=[west,down,north,1-east,1-up,1-south];
  if(bounds.slice(0,3).some((min,i)=>min>=bounds[i+3]))return [];
  return [region(bounds)];
 }
 if(/^(?:waterloggable_)?(?:(?:iron|stone|obsidian|gold)_)?pressure_plate$/.test(name)){
  const pressed=props.powered==='true'||Number(props.power)>0;
  return [region([1/16,0,1/16,15/16,(pressed?.5:1)/16,15/16])];
 }
 if(name.startsWith('checkered_')){
  const [,kind,segment]=name.split('_');
  return checker(kind,top,segment?Number(props.second==='true'):undefined);
 }
 switch(name){
  case 'slab_edge':return [edge(top,0)];
  case 'slab_corner':return [corner(top,0)];
  case 'corner_pillar':return [pillar(0)];
  case 'double_stairs':{
   const base=[slab(top,0),edge(!top,0)];
   return [...base,edge(!top,1,halfTurn)];
  }
  case 'half_stairs':return halfStairs(top,right,0);
  case 'divided_stairs':return [...halfStairs(top,false,0),...halfStairs(top,true,1)];
  case 'double_half_stairs':
   return [...halfStairs(top,right,0),corner(!top,1,right?halfTurn:-quarterTurn)];
  case 'sliced_stairs_slab':return [slab(top,0),edge(!top,1)];
  case 'sliced_stairs_panel':return [panel(0),edge(top,1,halfTurn)];
  case 'vertical_stairs':return verticalStairs(props.type,0);
  case 'vertical_double_stairs':return [...verticalStairs('vertical',0),pillar(1,halfTurn)];
  case 'vertical_half_stairs':return verticalHalfStairs(top,0);
  case 'vertical_divided_stairs':return [...verticalHalfStairs(false,0),...verticalHalfStairs(true,1)];
  case 'vertical_double_half_stairs':return [...verticalHalfStairs(top,0),corner(top,1,halfTurn)];
  case 'vertical_sliced_stairs':
   return [panel(0,right?quarterTurn:-quarterTurn),pillar(1,right?0:quarterTurn)];
  case 'threeway_corner_pillar':return verticalStairs(top?'bottom_corner':'top_corner',0);
  case 'double_threeway_corner_pillar':
   return [...verticalStairs(top?'bottom_corner':'top_corner',0),
    ...verticalStairs(top?'top_corner':'bottom_corner',1).map(part=>({...part,turn:halfTurn}))];
  case 'masonry_corner_segment':
   return [edge(top,0,halfTurn),edge(!top,0,quarterTurn)];
  case 'masonry_corner':
   return [edge(top,0,halfTurn),edge(!top,0,quarterTurn),edge(top,1),edge(!top,1,-quarterTurn)];
  case 'lattice_block':
  case 'thick_lattice':return lattice(props,name==='thick_lattice');
  case 'horizontal_pane':return [region([0,7/16,0,1,9/16,1])];
  case 'tube':{
   const a=2/16,b=14/16;
   return [region([0,0,0,a,1,1]),region([b,0,0,1,1,1]),
    region([a,0,0,b,1,a]),region([a,0,b,b,1,1])];
  }
  case 'bookshelf':
  case 'chiseled_bookshelf':
  case 'one_way_window':return [region(unit)];
  case 'chest':{
   const closed=!props.state||props.state==='closed';
   const parts=[region([1/16,0,1/16,15/16,(closed?14:10)/16,15/16])];
   if(closed&&props.latch==='camo')parts.push(region([7/16,7/16,0,9/16,11/16,1/16]));
   if(!closed)parts.push(region([1/16,9/16,12/16,15/16,22/16,15/16]));
   return parts;
  }
  case 'large_button':
  case 'large_stone_button':
   return [region([1/16,0,1/16,15/16,(props.powered==='true'?1:2)/16,15/16])];
  case 'slope':
  case 'double_slope':
  case 'divided_slope':{
   const type=props.type??props.slope_type??(top?'top':'bottom');
   const plane=type==='horizontal'?[1,0,1,1]:type==='top'?[0,-1,1,0]:[0,1,1,1];
   if(name==='divided_slope'){
    if(type!=='horizontal')return [region([0,0,0,.5,1,1],0,[plane]),region([.5,0,0,1,1,1],1,[plane])];
    return [slab(false),slab(true)].map((part,side)=>({...part,side,planes:[plane]}));
   }
   return name==='double_slope'?[region(unit,0,[plane]),region(unit,1,[inverse(plane)])]:[region(unit,0,[plane])];
  }
  case 'half_slope':
  case 'double_half_slope':{
   const a=right?.5:0,b=a+.5,plane=top?[0,-1,1,0]:[0,1,1,1];
   const part=region([a,0,0,b,1,1],0,[plane]);
   if(name==='half_slope')return [part];
   const split=[0,1,1,1];
   return [region(part.bounds,0,[split]),region(part.bounds,1,[inverse(split)])];
  }
  case 'vertical_half_slope':
  case 'vertical_double_half_slope':{
   const bounds=slab(top).bounds,plane=[1,0,1,1];
   return name==='vertical_half_slope'?[region(bounds,0,[plane])]:
    [region(bounds,0,[plane]),region(bounds,1,[inverse(plane)])];
  }
  case 'slope_slab':return [slopeSlab(top,topHalf)];
  case 'elevated_slope_slab':return [slopeSlab(top,top,0,0,true)];
  case 'compound_slope_slab':
   return [region(unit,0,[[0,1,.5,1],[0,-1,-.5,-.5]])];
  case 'double_slope_slab':
   return [slopeSlab(false,topHalf),slopeSlab(true,topHalf,1,halfTurn)];
  case 'inv_double_slope_slab':
   return [slopeSlab(true,false,0,halfTurn),slopeSlab(false,true,1)];
  case 'elevated_double_slope_slab':
   return [slopeSlab(top,top,0,0,true),slopeSlab(!top,!top,1,halfTurn)];
  case 'stacked_slope_slab':return [slab(top,0),slopeSlab(top,!top,1)];
  case 'slope_panel':return [slopePanel(props)];
  case 'extended_slope_panel':return [slopePanel(props,0,0,'extended')];
  case 'compound_slope_panel':return [slopePanel({...props,front:'true'},0,0,'compound')];
  case 'double_slope_panel':
   return [slopePanel(props),slopePanel({...rearPanel(props),front:String(props.front!=='true')},1,halfTurn)];
  case 'inv_double_slope_panel':
   return [slopePanel({...rearPanel(props),front:'true'},0,halfTurn),slopePanel({...props,front:'true'},1)];
  case 'extended_double_slope_panel':
   return [slopePanel(props,0,0,'extended'),slopePanel({...rearPanel(props),front:'false'},1,halfTurn)];
  case 'stacked_slope_panel':return [panel(0),slopePanel({...props,front:'true'},1)];
  case 'corner_slope':
  case 'inner_corner_slope':
  case 'double_corner':{
   const type=props.type??(top?'top':'bottom');
   const upside=type==='top'||type.includes('_top_');
   const corner=(inner,side,turn,isTop)=>heightCorner(isTop,isTop,1,inner,false,side,turn);
   if(type.startsWith('horizontal')){
    const basis=type.endsWith('_right')?[3,-1,upside?-2:2]:[-3,1,upside?-2:2];
    const pair=name==='double_corner'?[...corner(true,0,0,false),...corner(false,1,halfTurn,true)]:
     corner(name==='inner_corner_slope',0,0,false);
    return pair.map(part=>({...part,basis}));
   }
   return name==='double_corner'?[...corner(true,0,0,upside),...corner(false,1,halfTurn,!upside)]:
    corner(name==='inner_corner_slope',0,0,upside);
  }
  case 'threeway_corner':return threeway(top,0,0,false);
  case 'inner_threeway_corner':return threeway(top,0,0,true);
  case 'double_threeway_corner':return [...threeway(top,0,0,true),...threeway(!top,1,halfTurn,false)];
  case 'slope_edge':
   return slopeEdge(props.type??'bottom',props.alt_type==='true',false);
  case 'elevated_slope_edge':return slopeEdge(props.type??'bottom',false,true);
  case 'elevated_double_slope_edge':{
   const type=props.type??'bottom',reverse={bottom:'top',top:'bottom',horizontal:'horizontal'};
   return [...slopeEdge(type,false,true),...slopeEdge(reverse[type],false,false,1,halfTurn)];
  }
  case 'stacked_slope_edge':{
   const type=props.type??'bottom',base=type==='horizontal'?verticalStairs('vertical',0):[slab(type==='top'),edge(type!=='top',0)];
   return [...base,...slopeEdge(type,true,false,1)];
  }
  case 'sloped_stairs':return [slab(top),region(slab(!top).bounds,0,[[1,0,1,1]])];
  case 'vertical_sloped_stairs':{
   const rotation=props.rotation??'up';
   const [x,y,w]=({up:[1,-1,0],right:[-1,-1,-1],down:[-1,1,0],left:[1,1,1]})[rotation]??[1,-1,0];
   return [panel(0),region([0,0,.5,1,1,1],0,[[x,y,0,w]])];
  }
  case 'prism':
  case 'inner_prism':
  case 'double_prism':{
   const state=props.facing_axis??'up_z';
   if(name!=='double_prism')return prismParts(state,name==='inner_prism');
   const [direction,axis]=state.split('_');
   const reverse={up:'down',down:'up',north:'south',south:'north',east:'west',west:'east'};
   return [...prismParts(state,true),...prismParts((reverse[direction]??'down')+'_'+axis,false,1)];
  }
  case 'sloped_prism':
  case 'inner_sloped_prism':
  case 'double_sloped_prism':{
   const state=props.facing_dir??'up_north';
   if(name!=='double_sloped_prism')return slopedPrismParts(state,name==='inner_sloped_prism');
   const [direction,orientation]=state.split('_');
   const reverse={up:'down',down:'up',north:'south',south:'north',east:'west',west:'east'};
   return [...slopedPrismParts(state,true),...slopedPrismParts((reverse[direction]??'down')+'_'+orientation,false,1)];
  }
  case 'prism_corner':
  case 'inner_prism_corner':
  case 'double_prism_corner':{
   if(name!=='double_prism_corner')return prismCorner(top,name==='inner_prism_corner',0,0);
   return [...prismCorner(top,true,0,0),...prismCorner(!top,false,1,halfTurn)];
  }
 }
 return undefined;
}
// FramedBlocks solid regions in block-local coordinates.
