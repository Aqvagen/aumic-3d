import {roomVolumes,projectCutaway,projectPoint,hitRoom,projectVisibleLinks} from './station-map-cutaway.js';
const NS='http://www.w3.org/2000/svg',W=1000,H=720;
const S=(tag,attrs={},text='')=>{const n=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));if(text)n.textContent=text;return n;};
const E=(tag,cls,text='')=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text)n.textContent=text;return n;};
const pts=vs=>vs.map(p=>p.x.toFixed(2)+','+p.y.toFixed(2)).join(' ');
const line=(a,b,cls)=>S('line',{x1:a.x,y1:a.y,x2:b.x,y2:b.y,class:cls});
const overlaps=(a,b)=>a.x<b.x+b.w&&a.x+a.w>b.x&&a.y<b.y+b.h&&a.y+a.h>b.y;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
/** Mount only the presentation layer, with the exact visibleMap allow-list.
 * The game map owns room selection and travel, even in the volume mode. */
export function createStationCutaway({shape,tools,rooms,links,status,byId,nodes,nameOf,moduleOf,label,player,map,active,onSelect,onScopeSelect}){
 const complete=roomVolumes(rooms);
 if(!complete.ok)return null;
 const network=S('g',{'aria-hidden':'true'}),faces=S('g',{'aria-hidden':'true'}),routeLayer=S('g',{'aria-hidden':'true'}),
   captions=S('g',{'aria-hidden':'true','class':'station-map__volume-captions'}),anchors=S('g',{}),axes=S('g',{'aria-hidden':'true'});
 const info=E('div','station-map__cutaway-info'),orientation=E('span','station-map__orientation'),
   note=E('span','station-map__cutaway-note',label(complete.datum==='display-datum'?'map.cutaway_datum':'map.cutaway_authored'));
 info.append(orientation,note);
 shape.setAttribute('viewBox','0 0 '+W+' '+H);shape.setAttribute('class','station-map__volume');
 shape.setAttribute('tabindex','0');shape.setAttribute('aria-label',label('map.cutaway_help'));
 let yaw=-20,pitch=52,zoom=1,selected=null,focusId=null,route=[],projection=null,scope='all',model=complete,scheduled=false,disposed=false,drag=null,handled=false,setZoom=null;
 const scopeRecords=new Map([['all',rooms]]);
 for(const r of rooms){
  const key='module:'+r.module,rs=scopeRecords.get(key)||[];rs.push(r);scopeRecords.set(key,rs);
 }
 // Distinct levels are offered only when authored elevations actually exist.
 // Loader's normalized zero (absent level) is not a physical deck.
 if(complete.datum==='authored-elevation'){
  const levels=[...new Set(rooms.map(r=>r.level).filter(l=>l!==null&&l!==undefined))];
  if(levels.length>1)for(const l of levels)scopeRecords.set('level:'+l,rooms.filter(r=>r.level===l));
 }
 const scopeDrop=E('select','station-map__scope');
 scopeDrop.setAttribute('aria-label',label('map.cutaway_scope'));
 for(const [key,rs] of scopeRecords){
  const text=key==='all'?label('map.cutaway_all'):key.startsWith('level:')?label('map.cutaway_level')+' '+key.slice(6):moduleOf(rs[0]);
  const o=E('option','',text);o.value=key;scopeDrop.append(o);
 }
 tools.append(scopeDrop);
 const orbitTools=E('div','station-map__orbit-tools');
 const control=(glyph,key,fn)=>{const b=E('button','r7-action',glyph);b.type='button';b.setAttribute('aria-label',label(key));b.setAttribute('title',label(key));b.onclick=fn;orbitTools.append(b);return b;};
 control('↶','map.cutaway_turn_left',()=>turn(-20,0));
 control('↷','map.cutaway_turn_right',()=>turn(20,0));
 control('△','map.cutaway_tilt_up',()=>turn(0,10));
 control('▽','map.cutaway_tilt_down',()=>turn(0,-10));
 control('↺','map.cutaway_reset',reset);
 tools.append(orbitTools);
 function chooseScope(key){
  if(!scopeRecords.has(key))key='all';
  scope=key;scopeDrop.value=key;model=key==='all'?complete:roomVolumes(scopeRecords.get(key));
 }
 scopeDrop.onchange=()=>{
  if(disposed||!active())return;
  chooseScope(scopeDrop.value);zoom=1;focusId=null;setZoom?.(1);
  if(!model.volumes.some(v=>v.id===selected)){
   onScopeSelect?.(model.volumes[0].id);return;
  }
  render();
 };
 function turn(dx,dy){if(!active()||disposed)return;yaw=(yaw+dx)%360;pitch=clamp(pitch+dy,10,75);schedule();}
 function reset(){if(!active()||disposed)return;yaw=-20;pitch=52;zoom=1;focusId=null;setZoom?.(1);render();}
 function changeZoom(d){if(!active()||disposed)return;const levels=[1,2,4],at=levels.indexOf(zoom);zoom=levels[clamp(at+d,0,2)];focusId=null;setZoom?.(zoom);render();}
 function schedule(){
  if(scheduled||disposed)return;scheduled=true;
  const fn=()=>{scheduled=false;if(!disposed&&active())render();};
  if(typeof requestAnimationFrame==='function')requestAnimationFrame(fn);else fn();
 }
 function render(){
  if(disposed||!active()||!model?.ok)return;
  projection=projectCutaway(model,{yaw,pitch,zoom,selected:focusId||selected,width:W,height:H,pad:58});
  const visibleIds=new Set(projection.rooms.map(q=>q.id));
  orientation.textContent=label('map.cutaway_yaw')+' '+Math.round((yaw+360)%360)+'° · '+label('map.cutaway_pitch')+' '+Math.round(pitch)+'° · '+zoom+'×';
  note.textContent=label(complete.datum==='display-datum'?'map.cutaway_datum':'map.cutaway_authored')+
   (scope!=='all'&&route.some(l=>!visibleIds.has(l.fromRoom)||!visibleIds.has(l.toRoom))?' · '+label('map.cutaway_partial_route'):'');
  network.replaceChildren(...projectVisibleLinks(links,projection).map(l=>line(l.a,l.b,'station-map__volume-link')));
  faces.replaceChildren(...projection.faces.map(f=>{
   const r=byId.get(f.id),restricted=r.blocked||r.access>(player.access??0);
   return S('polygon',{points:pts(f.points),class:'station-map__face '+status(r)+(restricted?' restricted':'')+(f.id===selected?' selected':'')+' '+(f.kind==='floor'?'floor':f.kind.includes('x')?'wall-x':'wall-z'),'data-room-id':f.id});
  }));
  const routeSegments=route.filter(l=>visibleIds.has(l.fromRoom)&&visibleIds.has(l.toRoom));
  routeLayer.replaceChildren(...projectVisibleLinks(routeSegments,projection,{route:true,visited:map.visited}).map(l=>line(l.a,l.b,'station-map__volume-route')));
  const entries=new Map(projection.rooms.map(q=>[q.id,q]));
  for(const [id,g] of nodes){
   const q=entries.get(id),visible=!!q&&q.anchor.x>=8&&q.anchor.x<=W-8&&q.anchor.y>=8&&q.anchor.y<=H-8;
   g.__mapVisible=visible;g.setAttribute('data-map-visible',String(visible));
   if(visible)g.setAttribute('transform','translate('+q.anchor.x.toFixed(2)+' '+q.anchor.y.toFixed(2)+')');
  }
  // Labels are optional callouts; the numbered accessible list is always
  // available. Only current/selected/real known room names are eligible.
  const placed=[],labels=[];
  const ordered=[...projection.rooms].sort((a,b)=>Number(b.id===selected)-Number(a.id===selected)||Number(b.id===player.location)-Number(a.id===player.location)||a.anchor.depth-b.anchor.depth);
  for(const q of ordered){
   if(nodes.get(q.id)?.__mapVisible===false)continue;
   const r=byId.get(q.id),name=nameOf(r),width=Math.min(260,Math.max(70,name.length*8.1+16)),height=23;
   const candidates=[{x:q.top.x-width/2,y:q.top.y-27},{x:q.anchor.x+16,y:q.anchor.y-11},{x:q.anchor.x-width-16,y:q.anchor.y-11},{x:q.anchor.x-width/2,y:q.anchor.y+17}].map(p=>({...p,w:width,h:height}));
   const box=candidates.find(p=>p.x>=12&&p.x+p.w<=W-12&&p.y>=12&&p.y+p.h<=H-12&&!placed.some(o=>overlaps(o,p)));
   if(!box)continue;placed.push(box);
   const cls=q.id===selected?' selected':'';
   labels.push(S('line',{x1:q.anchor.x,y1:q.anchor.y,x2:box.x+width/2,y2:box.y+height/2,class:'station-map__volume-leader'+cls}),
    S('rect',{x:box.x,y:box.y,width,height,rx:3,class:'station-map__volume-label-bg'+cls}),
    S('text',{x:box.x+width/2,y:box.y+16,'text-anchor':'middle',class:'station-map__volume-label'+cls},name));
  }
  captions.replaceChildren(...labels);
  const basis=projection.basis,axis=[];
  for(const [key,v,cls] of [['X',[1,0,0],'x'],['Y',[0,1,0],'y'],['Z',[0,0,1],'z']]){
   const p=projectPoint(v,basis,[0,0,0],30,[W-55,H-54]);
   axis.push(S('line',{x1:W-55,y1:H-54,x2:p.x,y2:p.y,class:'station-map__axis-'+cls}),S('text',{x:p.x+4,y:p.y+3,class:'station-map__axis-label'},key));
  }
  axes.replaceChildren(...axis);
 }
 function attach(){shape.append(network,faces,routeLayer,captions,anchors,axes);anchors.append(...nodes.values());}
 function fit(id,n){if(disposed)return;zoom=n;focusId=id;render();}
 function select(id,n,newRoute){
  selected=id;zoom=n;focusId=null;route=newRoute;
  if(!model.volumes.some(v=>v.id===id))chooseScope('all');
  render();
 }
 function focusRoom(id){if(zoom===1||!model.volumes.some(v=>v.id===id))return;focusId=id;render();}
 function pointerPoint(e){
  const m=shape.getScreenCTM?.();if(!m||!shape.createSVGPoint)return null;
  const p=shape.createSVGPoint();p.x=e.clientX;p.y=e.clientY;return p.matrixTransform(m.inverse());
 }
 shape.addEventListener('pointerdown',e=>{
  if(disposed||!active()||e.button!==0||drag)return;
  handled=false;drag={id:e.pointerId,x:e.clientX,y:e.clientY,sx:e.clientX,sy:e.clientY,moved:false};
  shape.setPointerCapture?.(e.pointerId);
 });
 shape.addEventListener('pointermove',e=>{
  if(!drag||drag.id!==e.pointerId)return;
  if(Math.hypot(e.clientX-drag.sx,e.clientY-drag.sy)>5)drag.moved=true;
  if(drag.moved)turn((e.clientX-drag.x)*.55,(drag.y-e.clientY)*.32);
  drag.x=e.clientX;drag.y=e.clientY;
 });
 shape.addEventListener('pointerup',e=>{
  if(!drag||drag.id!==e.pointerId)return;const was=drag;drag=null;handled=true;
  if(was.moved||!active())return;
  const p=pointerPoint(e);if(!p||!projection)return;
  const anchor=[...projection.rooms].reverse().find(q=>nodes.get(q.id)?.__mapVisible&&Math.hypot(p.x-q.anchor.x,p.y-q.anchor.y)<=14);
  const id=anchor?.id||hitRoom(p,projection.faces);if(id)onSelect(id);
 });
 shape.addEventListener('pointercancel',()=>{drag=null;handled=true;});
 shape.addEventListener('wheel',e=>{if(!active())return;e.preventDefault();changeZoom(e.deltaY>0?-1:1);},{passive:false});
 shape.addEventListener('keydown',e=>{
  if(e.target!==shape)return;
  const action={ArrowLeft:()=>turn(-15,0),ArrowRight:()=>turn(15,0),ArrowUp:()=>turn(0,8),ArrowDown:()=>turn(0,-8),'+':()=>changeZoom(1),'=':()=>changeZoom(1),'-':()=>changeZoom(-1),Home:reset}[e.key];
  if(action){e.preventDefault();e.stopPropagation();action();}
 });
 return {attach,fit,select,focusRoom,info,pointerHandled:()=>handled,setZoomControl:fn=>{setZoom=fn;},dispose:()=>{disposed=true;drag=null;projection=null;}};
}
