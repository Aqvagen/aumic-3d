import { t } from '../i18n.js';
import { loadWorld } from '../world/loader.js';
import { visibleMap,mapRoomStatus } from '../core/station-map.js';
import { isCampaignMapRoom } from '../core/station-map-catalog.js';
import { campaignMapRoute } from '../core/station-map-travel.js';
import { createStationCutaway } from './station-map-cutaway-view.js';
const ns='http://www.w3.org/2000/svg';
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text)n.textContent=text;return n;};
const svg=(tag,attrs)=>{const n=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));return n;};
const label=key=>t(key)||'';
const mobile=()=>globalThis.matchMedia?.('(max-width:900px)')?.matches;
const button=(cls,text,click)=>{
  const b=el('button',cls,text);b.type='button';b.onclick=click;return b;
};
const nameOf=r=>label(r.name)||label('map.room');
const moduleOf=r=>label('module.'+r.module)||label('cx2.map_zone_'+r.module);
/* Two paints permit the loading layer to reach the screen before expensive
   synchronous room setup. The timer also works in hidden or throttled tabs. */
export function mapTravelPaint(){
 return new Promise(resolve=>{
  let done=false;
  const finish=()=>{if(done)return;done=true;clearTimeout(fallback);resolve();};
  const fallback=setTimeout(finish,120);
  if(typeof requestAnimationFrame==='function')requestAnimationFrame(()=>requestAnimationFrame(finish));
 });
}
export function mountStationMap(host,{state,onOpenChange,onExplore,canTravel,onTravel,worldOf=loadWorld}){
  const root=el('section','station-map r7-explore');root.hidden=true;
  root.setAttribute('role','dialog');root.setAttribute('aria-modal','true');root.setAttribute('aria-label',label('map.title'));root.tabIndex=-1;
  const panel=el('div','station-map__panel r7-frame');
  const head=el('header','station-map__head r7-head');
  const closeBtn=button('station-map__close r7-action',label('map.close'),close);
  head.append(el('h2','station-map__title r7-title',label('map.title')),closeBtn);
  const tabs=el('div','station-map__tabs r7-mobile');
  const body=el('div','station-map__body'),view=el('div','station-map__view');
  const list=el('nav','station-map__list r7-scroll'),side=el('aside','station-map__side r7-scroll');
  side.tabIndex=0;side.setAttribute('aria-live','polite');
  body.append(list,view,side);
  const legend=el('footer','station-map__legend');
  for(const k of ['current','visited','known','route'])legend.append(el('span',k,label('map.'+k)));
  const holoLegend=[el('span','passage-open',label('map.accessible')),el('span','passage-restricted',label('map.restricted'))];
  for(const n of holoLegend){n.hidden=true;legend.append(n);}
  const loading=el('div','station-map__loading');loading.hidden=true;
  loading.setAttribute('role','status');loading.setAttribute('aria-live','polite');
  const loadingCard=el('div','station-map__loading-card');
  const loadingDestination=el('h3','station-map__loading-dest');
  const loadingTrack=el('div','station-map__loading-track');loadingTrack.setAttribute('aria-hidden','true');
  loadingTrack.append(el('span','station-map__loading-fill'));
  loadingCard.append(el('div','station-map__loading-label',label('map.travel_loading')),loadingDestination,loadingTrack);
  loading.append(loadingCard);
  panel.append(head,tabs,body,legend);root.append(panel,loading);host.append(root);
  body.addEventListener('click',()=>{if(!tabs.hidden&&!root.hidden)onExplore?.();},true);
  let generation=0,travelPending=false,previousFocus,page,previousPage,selected,zoom=1,cutaway=null,hologram=null;
  const rows=new Map(),nodes=new Map(),pages=new Map();
  for(const key of ['scheme','rooms','room']){
    const b=button('r7-action',label('map.'+key),()=>show(key));
    tabs.append(b);pages.set(key,b);
  }
  function show(next,focus=true){
    if(next==='room'&&page!=='room')previousPage=page;
    page=next;body.setAttribute('data-page',page);
    for(const [key,b] of pages)b.setAttribute('aria-pressed',String(key===page));
    hologram?.refresh();
    if(!focus||!mobile())return;
    const dest=page==='room'?side:page==='rooms'?(rows.get(selected)||list.querySelector('button')):(nodes.get(selected)||view.querySelector('canvas'));
    dest?.focus?.({preventScroll:true});
    if(page==='rooms')dest?.scrollIntoView?.({block:'nearest'});
  }
  function close(){
    if(root.hidden||travelPending)return;
    generation++;root.hidden=true;hologram?.dispose();hologram=null;cutaway?.dispose();cutaway=null;
    for(const n of [view,list,side])n.replaceChildren();
    rows.clear();nodes.clear();onOpenChange?.();
    previousFocus?.focus?.({preventScroll:true});previousFocus=null;
  }
  function back(){
    if(travelPending)return;
    if(mobile()&&page==='room'){show(previousPage||'scheme');return;}
    close();
  }
  root.addEventListener('keydown',e=>{
    if(root.hidden)return;
    // The global game listener prevents Tab/Space and tracks movement keys.
    // Keep modal keyboard input here, while preserving native button/select behavior.
    e.stopPropagation();
    if(e.defaultPrevented||e.isComposing)return;
    if(e.key==='Tab'){
      e.preventDefault();
      if(travelPending){root.focus({preventScroll:true});return;}
      const items=[...root.querySelectorAll('button:enabled,select:enabled,input:enabled,[tabindex]')]
        .filter(n=>n.tabIndex>=0&&!n.disabled&&!n.closest('[hidden],[inert]')&&n.getClientRects().length>0);
      if(!items.length){root.focus({preventScroll:true});return;}
      const i=items.indexOf(e.target),delta=e.shiftKey?-1:1;
      const next=i<0?(e.shiftKey?items.length-1:0):(i+delta+items.length)%items.length;
      items[next].focus();return;
    }
    if(e.key==='Escape'){e.preventDefault();if(!e.repeat)back();return;}
    if(e.code==='KeyM'&&!e.target?.closest?.('input,select,textarea')){
      e.preventDefault();if(!e.repeat)close();return;
    }
    if(travelPending||!['ArrowDown','ArrowUp','ArrowLeft','ArrowRight'].includes(e.key))return;
    const source=[...rows.values()].includes(e.target)?rows:nodes;
    const choices=[...source.values()].filter(n=>n.__mapVisible!==false),i=choices.indexOf(e.target);
    if(i<0)return;
    e.preventDefault();e.stopPropagation();
    const delta=e.key==='ArrowUp'||e.key==='ArrowLeft'?-1:1;
    choices[(i+delta+choices.length)%choices.length].focus();
  });
  async function open(){
    if(!root.hidden)return;
    previousFocus=document.activeElement;
    const token=++generation;
    root.hidden=false;onOpenChange?.();closeBtn.focus();
    show('scheme',false);zoom=1;
    tabs.hidden=legend.hidden=true;for(const n of holoLegend)n.hidden=true;
    view.replaceChildren(el('div','r7-empty',label('map.loading')));
    try{
      const world=await worldOf();
      if(token!==generation)return;
      const {map,player,flags}=state();
      const candidates=world.rooms.filter(r=>isCampaignMapRoom(r.id)).map(r=>({
        id:r.id,module:r.module,name:r.name,rect:r.rect,h:r.h,level:r.level,baseY:r.baseY,access:r.access||0,blocked:!!(r.locked||r.lockdown)
      }));
      const {rooms,links}=visibleMap(map,candidates,world.links);
      if(!rooms.length){view.replaceChildren(el('div','r7-empty',label('map.empty')));return;}
      tabs.hidden=legend.hidden=false;
      const byId=new Map(rooms.map(r=>[r.id,r]));
      const status=r=>r.id===player.location?'current':mapRoomStatus(map,r.id);
      // Lazily allocate one low-complexity WebGL view only while M is open.
      // If geometry/WebGL is unavailable, the existing map remains usable.
      if(typeof globalThis.WebGLRenderingContext!=='undefined'||typeof globalThis.WebGL2RenderingContext!=='undefined'){
        try{
          const {buildLiveHologramData,prepareLiveHologramElements}=await import('./station-map-hologram-live.js');
          const data=await buildLiveHologramData({world,map,player,flags,rooms,links,nameOf,moduleOf,allowTravel:!!canTravel?.()});
          if(token!==generation)return;
          if(data){
            const {mountStationHologram}=await import('./station-hologram-renderer.js');
            if(token!==generation)return;
            const ui=prepareLiveHologramElements({view,list,side,label});
            for(const n of holoLegend)n.hidden=false;
            hologram=mountStationHologram(data,{...ui,live:true,
              active:()=>token===generation&&!root.hidden&&!travelPending&&(!mobile()||page==='scheme'),
              onDetails:({selected:moduleId,selectedRoom,details})=>{
                selected=selectedRoom;
                if(!selectedRoom){if(moduleId&&mobile()&&page==='rooms')show('scheme');return;}
                const room=byId.get(selectedRoom);if(!room)return;
                const route=canTravel?.()&&campaignMapRoute({world,map,player,flags,to:selectedRoom});
                const valid=route?.length&&route.every(l=>byId.has(l.fromRoom)&&byId.has(l.toRoom));
                if(!valid)return;
                const message=el('p','');message.setAttribute('role','status');
                const travel=button('station-map__travel r7-action primary',label('map.travel'),async()=>{
                  if(travelPending||generation!==token||selected!==room.id)return;
                  travelPending=true;travel.disabled=true;panel.inert=true;
                  loadingDestination.textContent=nameOf(room);loading.hidden=false;
                  root.setAttribute('aria-busy','true');root.focus({preventScroll:true});
                  let ok=false;
                  try{await mapTravelPaint();if(generation===token)ok=!!await onTravel?.(room.id);}
                  catch{ok=false;}
                  finally{
                    travelPending=false;travel.disabled=false;panel.inert=false;
                    root.setAttribute('aria-busy','false');loading.hidden=true;
                    if(generation===token){if(ok)close();else{message.textContent=label('map.travel_blocked');travel.focus?.();hologram?.refresh();}}
                  }
                });
                details.append(travel,message);
                if(mobile()&&page==='scheme')show('room');
              }
            });
            return;
          }
        }catch(error){
          if(token!==generation)return;
          hologram?.dispose();hologram=null;for(const n of holoLegend)n.hidden=true;
          view.replaceChildren();list.replaceChildren();side.replaceChildren();
          console.warn('[station-map] hologram unavailable, using existing map',error?.message||error);
        }
      }
      const shape=svg('svg',{role:'group','aria-label':label('map.title')});
      const tools=el('div','station-map__tools');
      cutaway=createStationCutaway({shape,tools,rooms,links,status,byId,rows,nodes,nameOf,moduleOf,label,player,map,
        active:()=>token===generation&&!root.hidden&&!travelPending,
        onSelect:id=>{const r=byId.get(id);if(r)select(r,'scheme');},
        onScopeSelect:id=>{const r=byId.get(id);if(r)select(r);}});
      const isVolume=!!cutaway;
      const extent=(axis,size,dir)=>Math.max(...rooms.map(r=>dir*r.rect[axis]+r.rect[size]/2))+4;
      const x0=-extent('x','w',-1),z0=-extent('z','d',-1),width=extent('x','w',1)-x0,height=extent('z','d',1)-z0;
      function fit(id=selected){
        if(isVolume){cutaway.fit(id,zoom);return;}
        const r=byId.get(id)?.rect;
        const w=width/zoom,d=height/zoom;
        const x=zoom===1?x0:r.x-w/2,z=zoom===1?z0:r.z-d/2;
        shape.setAttribute('viewBox',[x,z,w,d].join(' '));
      }
      const zoomTools=el('div','station-map__zoom-tools');
      for(const [n,text] of [[1,'1×'],[2,'2×'],[4,'4×']]){
        const b=button('r7-action',text,()=>{
          zoom=n;fit();
          for(const item of zoomTools.children)item.setAttribute('aria-pressed',String(item===b));
        });
        b.setAttribute('aria-pressed',String(n===1));zoomTools.append(b);
      }
      const line=(a,b,cls)=>svg('line',{class:cls,x1:a.rect.x,y1:a.rect.z,x2:b.rect.x,y2:b.rect.z});
      tools.append(zoomTools);
      if(isVolume)cutaway.setZoomControl(n=>{zoom=n;for(const item of zoomTools.children)item.setAttribute('aria-pressed',String(item.__zoom===n));});
      Array.from(zoomTools.children).forEach((b,i)=>{b.__zoom=[1,2,4][i];});
      const pairs=new Set();
      if(!isVolume)for(const {fromRoom:a,toRoom:b} of links){
        const key=[a,b].sort().join('/');
        if(pairs.has(key))continue;
        pairs.add(key);shape.append(line(byId.get(a),byId.get(b),'station-map__link'));
      }
      const routeLayer=svg('g',{class:'station-map__route','aria-hidden':'true'});
      const captions=svg('g',{class:'station-map__captions','aria-hidden':'true'});
      function select(room,origin){
        if(token!==generation||travelPending)return;
        selected=room.id;if(!isVolume)fit();
        for(const [id,node] of nodes){
          node.setAttribute('aria-pressed',String(id===selected));
          rows.get(id).setAttribute('aria-current',String(id===selected));
        }
        if(origin!=='rooms')rows.get(selected).scrollIntoView?.({block:'nearest'});
        const key=status(room),title=nameOf(room);
        side.replaceChildren(el('div','r7-label',moduleOf(room)),el('h3','',title),
          el('span','r7-tag',label('map.'+key)),
          el('p','',label(room.blocked?'map.unavailable':room.access>(player.access??0)?'map.restricted':'map.accessible')));
        side.scrollTop=0;routeLayer.replaceChildren();
        if(isVolume){
          const dims=el('div','station-map__dimensions');
          dims.textContent=label('map.cutaway_dimensions')+' '+room.rect.w+' × '+room.rect.d+' × '+room.h+' '+label('map.cutaway_m');
          side.append(dims);
        }
        const route=canTravel?.()&&campaignMapRoute({world,map,player,flags,to:selected});
        const validRoute=route?.length&&route.every(l=>byId.has(l.fromRoom)&&byId.has(l.toRoom));
        if(validRoute){
          const steps=el('ol','station-map__steps');
          steps.append(el('li','',nameOf(byId.get(route[0].fromRoom))));
          for(const step of route){
            const a=byId.get(step.fromRoom),b=byId.get(step.toRoom);
            if(!isVolume)routeLayer.append(line(a,b,'station-map__step'));
            steps.append(el('li','',nameOf(b)));
          }
          const message=el('p','');message.setAttribute('role','status');
          const travel=button('station-map__travel r7-action primary',label('map.travel'),async()=>{
            if(travelPending||generation!==token||selected!==room.id)return;
            travelPending=true;travel.disabled=true;panel.inert=true;
            loadingDestination.textContent=nameOf(room);loading.hidden=false;
            root.setAttribute('aria-busy','true');root.focus({preventScroll:true});
            let ok=false;
            try{
              await mapTravelPaint();
              if(generation!==token)return;
              ok=!!await onTravel?.(room.id);
            }catch{ok=false;}
            finally{
              travelPending=false;travel.disabled=false;panel.inert=false;
              root.setAttribute('aria-busy','false');loading.hidden=true;
              if(generation===token){
                if(ok)close();
                else {message.textContent=label('map.travel_blocked');travel.focus?.();}
              }
            }
          });
          side.append(el('h4','r7-label',label('map.route')),steps,travel,message);
        }else if(key==='visited')side.append(el('p','',label('map.travel_blocked')));
        if(isVolume)cutaway.select(selected,zoom,validRoute?route:[]);
        if(origin&&mobile())show('room');
      }
      rooms.forEach((r,i)=>{
        const {x,z,w,d}=r.rect,num=String(i+1).padStart(2,'0'),kind=status(r);
        const blocked=r.blocked||r.access>(player.access??0);
        const caption=num+' · '+nameOf(r)+' · '+label('map.'+kind)+(blocked?' · '+label('map.unavailable'):'');
        const g=svg('g',{class:'station-map__room '+kind+(blocked?' restricted':'')+(isVolume?' station-map__volume-anchor':''),tabindex:0,role:'button','aria-label':caption});
        if(isVolume){
          g.append(svg('circle',{r:12}),svg('text',{'text-anchor':'middle',y:4.5,'font-size':13}));
          g.children[1].textContent=num;
        }else g.append(svg('rect',{x:x-w/2,y:z-d/2,width:w,height:d}));
        const text=svg('text',{x,y:z,'text-anchor':'middle','dominant-baseline':'central','font-size':Math.min(3,d*.56,w*.46)});
        text.textContent=num;if(!isVolume)captions.append(text);
        g.addEventListener('click',e=>{if(!isVolume||e.detail===0||!cutaway?.pointerHandled()){e.stopPropagation?.();select(r,'scheme');}});
        g.addEventListener('focus',()=>{if(isVolume){if(zoom!==1)cutaway.focusRoom(r.id);}else if(zoom!==1)fit(r.id);});
        g.addEventListener('keydown',e=>{
          if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();select(r,'scheme');}
        });
        if(!isVolume)shape.append(g);nodes.set(r.id,g);
        const row=button('r7-row '+kind,'',()=>select(r,'rooms'));
        row.setAttribute('aria-label',caption);
        row.append(el('span','station-map__num',num),el('span','',nameOf(r)),
          el('span','r7-label',moduleOf(r)+' · '+label('map.'+kind)+(blocked?' · '+label('map.unavailable'):'')));
        list.append(row);rows.set(r.id,row);
      });
      if(isVolume){
        cutaway.attach();view.setAttribute('data-map-mode','volume');
        view.replaceChildren(shape,tools,cutaway.info);
      }else{
        view.setAttribute('data-map-mode','planar');
        shape.append(routeLayer,captions);view.replaceChildren(shape,tools,el('p','station-map__cutaway-note',label('map.cutaway_fallback')));
      }
      select(byId.get(player.location)||rooms[0]);
    }catch{
      if(token!==generation)return;
      hologram?.dispose();hologram=null;cutaway?.dispose();cutaway=null;tabs.hidden=legend.hidden=true;
      view.replaceChildren(el('div','r7-empty',label('map.error')));
    }
  }
  return {open,close,back,isOpen:()=>!root.hidden,get ready(){return !tabs.hidden;},hologramSnapshot:()=>hologram?.snapshot()??null};
}
