// Fixed, independent storage keys: no separate mutable index to corrupt on failed writes.
// A pre-slot save is exposed as a read-only legacy slot at its original key.
export const MANUAL_SLOTS = Object.freeze(Array.from({length:10},(_,i)=>'manual-'+(i+1)));
export const AUTO_SLOTS = Object.freeze(Array.from({length:3},(_,i)=>'auto-'+(i+1)));
export const SLOT_IDS = Object.freeze([...MANUAL_SLOTS,'quick',...AUTO_SLOTS,'legacy']);
const kindOf = id => id === 'legacy' || id === 'quick' ? id : id?.split('-')[0];
export function createSaveSlots(store, baseKey, valid, scope = ()=> 'solo') {
  const key = id => {
    if (!SLOT_IDS.includes(id)) return null;
    const s=scope();
    if (id==='legacy') return s==='solo'?baseKey:null;
    return baseKey+':slots:'+s+':'+id;
  };
  function read(id) {
    const k=key(id);return decode(id,k?store.get(k):null);
  }
  function decode(id,raw) {
    if (raw==null) return { id,kind:kindOf(id),status:'empty' };
    try {
      const data=JSON.parse(raw);
      if (valid(data)) return {id,kind:kindOf(id),status:'ready',data};
    } catch {}
    return {id,kind:kindOf(id),status:'corrupt'};
  }
  // Cache metadata only, not mutable campaign objects. A changed raw value invalidates it.
  const cache=new Map(),clocks=new Map();
  function meta(id){
    const k=key(id),raw=k?store.get(k):null,prev=cache.get(k);
    let info=prev&&prev.raw===raw?prev.info:null;
    if(!info){
      const r=decode(id,raw),d=r.data;
      info={id,kind:r.kind,status:r.status,...(d?{timeMs:Number.isFinite(d.t)&&d.t>=0&&d.t<8640000000000000?d.t:0,level:d.player.level||1,act:d.act||1,hero:d.player.hero||null,location:d.player.location||null,quests:Object.values(d.quests||{}).filter(q=>q?.status==='done').length}: {})};
      if(k)cache.set(k,{raw,info});
    }
    if(info.status==='ready')clocks.set(scope(),Math.max(clocks.get(scope())||0,info.timeMs));
    return {...info,...(info.status==='ready'?{time:new Date(info.timeMs)}:{})};
  }
  function list(){return SLOT_IDS.filter(id=>key(id)).map(meta);}
  function latest(){return list().filter(s=>s.status==='ready').sort((a,b)=>b.time-a.time)[0]||null;}
  function autoTarget(){
    // Warm the timestamp once; subsequent auto writes inspect only the three ring slots.
    if(!clocks.has(scope())){list();clocks.set(scope(),clocks.get(scope())||0);}
    const a=AUTO_SLOTS.map(meta);
    return (a.find(r=>r.status==='empty')||a.find(r=>r.status==='corrupt')||a.sort((a,b)=>(a.timeMs||0)-(b.timeMs||0))[0]).id;
  }
  function firstManual(){return MANUAL_SLOTS.find(id=>read(id).status==='empty')||null;}
  function put(id,data,{overwrite=false}={}){
    if (!key(id)||id==='legacy'||!valid(data))return false;
    if (kindOf(id)==='manual'&&read(id).status!=='empty'&&!overwrite)return false;
    // Ensure strict order even for several autosaves in one millisecond.
    if(kindOf(id)!=='auto'||!clocks.has(scope()))latest();
    const next={...data,t:Math.max(Date.now(),(clocks.get(scope())||0)+1)};
    let raw;try{raw=JSON.stringify(next);}catch{return false;}
    if(!store.set(key(id),raw))return false;
    if(store.get(key(id))!==raw)return false;
    clocks.set(scope(),next.t);return next;
  }
  function remove(id){
    const k=key(id);if(!k||read(id).status==='empty')return false;
    if(store.del(k)===false)return false;return store.get(k)==null;
  }
  return {list,read,latest,put,remove,autoTarget,firstManual};
}

