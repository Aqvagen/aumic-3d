// Reusable trade dialog, mounted by the player UI and the isolated stand.
import {t} from '../i18n.js';
import {inventoryIcon} from './inventory-ui.js';
let nextId=0;
const int=n=>Number.isSafeInteger(n)&&n>=0;
const price=n=>Number.isSafeInteger(n)&&n>0;
const text=(key,vars={})=>t('merchant.'+key,vars)||key;
export function merchantQuantity(value){
  const raw=String(value??'').trim();
  if(!/^\d+$/.test(raw))return null;
  const n=Number(raw);return Number.isSafeInteger(n)&&n>0?n:null;
}
export function merchantQuote(row,credits,value,action){
  const quantity=merchantQuantity(value),buy=action==='buy',unit=buy?row?.buyPrice:row?.sellPrice;
  if(action!=='buy'&&action!=='sell')return {ok:false,error:'invalid_action'};
  if(quantity===null)return {ok:false,error:'invalid_quantity'};
  if(!price(unit))return {ok:false,error:buy?'not_buyable':'not_sellable'};
  const total=unit*quantity;
  if(!int(total))return {ok:false,error:'invalid_total'};
  if(buy&&(!int(row.stock)||quantity>row.stock))return {ok:false,error:'insufficient_stock',total};
  if(buy&&(!int(credits)||total>credits))return {ok:false,error:'insufficient_credits',total};
  if(!buy&&(!int(row.inventory)||quantity>row.inventory))return {ok:false,error:'insufficient_inventory',total};
  return {ok:true,total,quantity};
}
const errorText=code=>text('error.'+code)!=='error.'+code?text('error.'+code):text('failure');

// The dynamic dialogue action is appended after normal dialogue localization.
export function merchantDialogueChoiceText(choice){
  return choice?.id==='merchant_trade'&&choice.text==='merchant.dialogue_choice'
    ? text('dialogue_choice') : choice?.text||'';
}

// The player panel is a read-only bag projection; only authoritative catalog
// rows carry trade permission. Equipment and quest items are never quoted.
export function merchantInventoryRows(data,items,inventory){
  const available=new Map((data?.items||[]).filter(r=>r&&Object.hasOwn(items,r.id)&&int(r.stock)&&int(r.inventory)).map(r=>[r.id,r]));
  const bag=inventory&&typeof inventory==='object'&&!Array.isArray(inventory)?inventory:Object.fromEntries([...available].map(([id,r])=>[id,r.inventory]));
  const rows=[];
  for(const [id,count] of Object.entries(bag)){
    if(!Object.hasOwn(items,id)||!int(count)||count===0)continue;
    const row=available.get(id);
    rows.push({id,count:row?row.inventory:count,row:row&&price(row.sellPrice)?row:null});
  }
  // Catalog inventory is authoritative even if a separately read bag omits it.
  for(const [id,row] of available)if(row.inventory>0&&!rows.some(r=>r.id===id))rows.push({id,count:row.inventory,row:price(row.sellPrice)?row:null});
  return rows.filter(r=>r.count>0).sort((a,b)=>Number(!!b.row)-Number(!!a.row)||String(items[a.id]?.name||a.id).localeCompare(String(items[b.id]?.name||b.id),'ru'));
}

// Quote both baskets against one current snapshot; the server revalidates it.
export function merchantOfferQuote(data,buy,sell){
  const result={ok:false,buyTotal:0,sellTotal:0,net:0};
  if(!data||!int(data.revision)||!int(data.credits))return {...result,error:'unavailable'};
  if(!buy.size&&!sell.size)return {...result,error:'empty_offer'};
  const rows=new Map(data.items.map(r=>[r.id,r])),seen=new Set();
  const payload={vendorId:data.vendorId,revision:data.revision,credits:data.credits,buy:[],sell:[]};
  for(const [action,basket] of [['buy',buy],['sell',sell]])for(const [id,quantity] of basket){
    if(seen.has(id))return {...result,error:'duplicate_item'};seen.add(id);
    const row=rows.get(id);if(!row)return {...result,error:'no_item'};
    const quote=merchantQuote(row,Number.MAX_SAFE_INTEGER,quantity,action);
    if(!quote.ok)return {...result,error:quote.error};
    const field=action==='buy'?'buyTotal':'sellTotal';result[field]+=quote.total;
    if(!int(result[field]))return {...result,error:'invalid_total'};
    payload[action].push({itemId:id,quantity:quote.quantity,stock:row.stock,inventory:row.inventory,unitPrice:action==='buy'?row.buyPrice:row.sellPrice});
  }
  result.net=result.buyTotal-result.sellTotal;const next=data.credits-result.net;
  if(!Number.isSafeInteger(next))return {...result,error:'invalid_total'};
  if(next<0)return {...result,error:'insufficient_credits'};
  return {...result,ok:true,payload};
}

export function mountMerchant(host,{merchant,items={},getInventory,onOpenChange=()=>{},onTrade}={}){
  if(typeof merchant?.info!=='function')throw TypeError('merchant API required');
  const make=(tag,cls,value)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(value!==undefined)e.textContent=value;return e;};
  const root=make('div','merchant-layer');root.hidden=true;
  const panel=make('section','merchant-panel');panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');
  const header=make('header'),heading=make('div','merchant-heading'),title=make('h2',null,text('title')),caption=make('p','merchant-caption');
  title.id='merchant-title-'+(++nextId);panel.setAttribute('aria-labelledby',title.id);
  heading.append(title,caption);
  const closeBtn=make('button','merchant-close','×');closeBtn.type='button';closeBtn.setAttribute('aria-label',text('close'));
  header.append(heading,closeBtn);
  const creditsEl=make('p','merchant-credits');
  const columns=make('div','merchant-columns');
  const vendorBox=make('section','merchant-side'),playerBox=make('section','merchant-side');
  const vendorHead=make('h3','merchant-side-title',text('vendor_items')),playerHead=make('h3','merchant-side-title',text('player_items'));
  const list=make('div','merchant-list merchant-vendor-list'),playerList=make('div','merchant-list merchant-player-list');
  const buyBasket=make('div','merchant-basket merchant-buy-basket'),sellBasket=make('div','merchant-basket merchant-sell-basket');
  const buyLines=make('div','merchant-basket-lines'),sellLines=make('div','merchant-basket-lines');
  const buySum=make('strong','merchant-basket-sum'),sellSum=make('strong','merchant-basket-sum');
  buyBasket.append(make('h4',null,text('basket_buy')),buyLines,buySum);
  sellBasket.append(make('h4',null,text('basket_sell')),sellLines,sellSum);
  const toolbar={};
  for(const [action,box,head,rows,basket] of [['buy',vendorBox,vendorHead,list,buyBasket],['sell',playerBox,playerHead,playerList,sellBasket]]){
    const bar=make('div','merchant-list-toolbar'),sort=make('select','merchant-sort merchant-sort-'+action);
    sort.setAttribute('aria-label',text(action==='buy'?'sort_vendor':'sort_player'));
    for(const mode of ['available','name','type','price_asc','price_desc']){
      const option=make('option',null,text('sort_'+mode));option.value=mode;sort.append(option);
    }
    sort.value='available';
    const all=make('button','merchant-select-all merchant-select-all-'+action,text('select_all'));
    const count=make('span','merchant-picked-count merchant-picked-count-'+action);
    const one=make('button','merchant-bulk-one merchant-bulk-one-'+action,text('bulk_one'));
    const stack=make('button','merchant-bulk-stack merchant-bulk-stack-'+action,text('bulk_stack'));
    all.type=one.type=stack.type='button';
    all.title=text('select_help');one.title=text('bulk_one_help');stack.title=text('bulk_stack_help');
    one.setAttribute('aria-label',text('bulk_one_help'));stack.setAttribute('aria-label',text('bulk_stack_help'));
    bar.append(sort,all,count,one,stack);box.append(head,bar,rows,basket);
    toolbar[action]={sort,all,count,one,stack};
  }
  columns.append(vendorBox,playerBox);
  const footer=make('div','merchant-footer'),selectedEl=make('strong','merchant-selected'),hint=make('p','merchant-note',text('select_item'));
  const controls=make('div','merchant-controls');
  const qtyLabel=make('label','merchant-qty-label',text('quantity_short'));
  const qty=make('input','merchant-qty');qty.type='number';qty.min='1';qty.step='1';qty.inputMode='numeric';qty.value='1';qtyLabel.append(qty);
  const buy=make('button','merchant-buy',text('add_buy')),sell=make('button','merchant-sell',text('add_sell'));buy.type=sell.type='button';
  const total=make('span','merchant-total');
  controls.append(qtyLabel,total,buy,sell);
  const confirmBar=make('div','merchant-confirmbar'),netEl=make('strong','merchant-net'),clear=make('button','merchant-clear',text('clear_baskets')),confirm=make('button','merchant-confirm',text('confirm_exchange'));
  clear.type=confirm.type='button';confirmBar.append(netEl,clear,confirm);footer.append(selectedEl,hint,controls,confirmBar);
  const status=make('p','merchant-status');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  panel.append(header,creditsEl,columns,footer,status);root.append(panel);host.append(root);
  let session=0,readSeq=0,activeVendor=null,data=null,reading=false,pending=null,open=false,destroyed=false,returnFocus=null;
  const offered={buy:new Map(),sell:new Map()},picked={buy:new Set(),sell:new Set()},anchor={buy:null,sell:null};
  let views=[],selected=null,basketControls=[];
  function emptySelection(){picked.buy.clear();picked.sell.clear();anchor.buy=anchor.sell=null;selected=null;}
  function remaining(v){return Math.max(0,(v.action==='buy'?v.row.stock:v.row.inventory)-(offered[v.action].get(v.id)||0));}
  function eligible(v){return remaining(v)>0&&!offered[other(v.action)].has(v.id);}
  function pickedViews(action){return views.filter(v=>v.action===action&&picked[action].has(v.id));}
  function sortRows(rows,action){
    const mode=toolbar[action].sort.value;
    const name=r=>String(items[r.id]?.name||r.id),kind=r=>String(items[r.id]?.kind||items[r.id]?.type||(items[r.id]?.use?'consumable':''));
    const unit=r=>r.row?.[action==='buy'?'buyPrice':'sellPrice'];
    const can=r=>price(unit(r))&&r.count>0;
    return [...rows].sort((a,b)=>{
      const label=name(a).localeCompare(name(b),'ru')||a.id.localeCompare(b.id);
      if(mode==='name')return label;
      if(mode==='type')return kind(a).localeCompare(kind(b),'ru')||label;
      if(mode==='price_asc'||mode==='price_desc')return Number(can(b))-Number(can(a))||(can(a)&&can(b)?(unit(a)-unit(b))*(mode==='price_asc'?1:-1):0)||label;
      return Number(can(b))-Number(can(a))||label;
    });
  }
  const current=()=>views.find(v=>v.id===selected?.id&&v.action===selected?.action);
  function busy(){return !!pending||reading;}
  function setStatus(value,kind=''){status.textContent=value||'';status.dataset.state=kind;}
  const other=action=>action==='buy'?'sell':'buy';
  function emptyBaskets(){offered.buy.clear();offered.sell.clear();}
  function lineQuote(view){
    if(!view)return null;
    if(offered[other(view.action)].has(view.id))return {ok:false,error:'duplicate_item'};
    const n=merchantQuantity(qty.value);
    if(n===null)return {ok:false,error:'invalid_quantity'};
    const sum=n+(offered[view.action].get(view.id)||0);
    const aggregate=merchantQuote(view.row,Number.MAX_SAFE_INTEGER,sum,view.action);
    return aggregate.ok?merchantQuote(view.row,Number.MAX_SAFE_INTEGER,n,view.action):aggregate;
  }
  function renderControls(){
    panel.setAttribute('aria-busy',String(busy()));
    const view=current(),quote=lineQuote(view),offer=merchantOfferQuote(data,offered.buy,offered.sell);
    qty.disabled=busy()||!view;
    qty.max=view?String(Math.max(0,(view.action==='buy'?view.row.stock:view.row.inventory)-(offered[view.action].get(view.id)||0))):'1';
    buy.disabled=busy()||view?.action!=='buy'||!quote?.ok;sell.disabled=busy()||view?.action!=='sell'||!quote?.ok;
    for(const v of views){const chosen=picked[v.action].has(v.id);v.card.disabled=busy();v.card.setAttribute('aria-pressed',String(chosen));v.card.dataset.selected=String(chosen);v.card.dataset.primary=String(v===view);v.card.dataset.remaining=String(remaining(v));v.mark.textContent=chosen?'✓':'□';const inBasket=offered[v.action].get(v.id)||0;v.basketNote.hidden=!inBasket;v.basketNote.textContent=text('row_in_basket',{n:inBasket});}
    for(const action of ['buy','sell']){
      const bar=toolbar[action],choices=views.filter(v=>v.action===action&&eligible(v)),chosen=pickedViews(action),usable=chosen.filter(eligible);
      bar.sort.disabled=busy()||!data;bar.all.disabled=busy()||!choices.length;
      bar.all.textContent=choices.length&&choices.every(v=>picked[action].has(v.id))?text('select_clear'):text('select_all');
      bar.count.textContent=text('picked_count',{n:chosen.length});
      bar.one.disabled=bar.stack.disabled=busy()||!usable.length;
    }
    for(const control of basketControls)control.disabled=busy();
    selectedEl.textContent=view?text(view.action==='buy'?'selected_buy':'selected_sell',{name:items[view.id]?.name||''}):text('select_none');
    hint.textContent=view?text(view.action==='buy'?'buy_unit':'sell_unit',{n:view.action==='buy'?view.row.buyPrice:view.row.sellPrice})+(quote?.ok?'':' · '+errorText(quote?.error)):text('select_item');
    total.textContent=text('total',{n:quote?.total??'—'});
    qty.setAttribute('aria-label',text('quantity',{name:view?items[view.id]?.name||'':''}));
    buySum.textContent=text('basket_sum',{n:offer.buyTotal});sellSum.textContent=text('basket_sum',{n:offer.sellTotal});
    netEl.textContent=offer.net>0?text('net_pay',{n:offer.net}):offer.net<0?text('net_receive',{n:-offer.net}):text('net_zero');
    if(!offer.ok&&offer.error==='insufficient_credits')netEl.textContent+=' · '+errorText(offer.error);
    confirm.disabled=busy()||!offer.ok||typeof merchant.exchange!=='function';
    clear.disabled=busy()||!offered.buy.size&&!offered.sell.size;
  }
  function renderBaskets(){
    buyLines.replaceChildren();sellLines.replaceChildren();basketControls=[];
    const rows=new Map((data?.items||[]).map(r=>[r.id,r]));
    for(const [action,target] of [['buy',buyLines],['sell',sellLines]]){
      if(!offered[action].size)target.append(make('p','merchant-basket-empty',text('basket_empty')));
      for(const [id,n] of offered[action]){
        const row=rows.get(id),line=make('div','merchant-basket-line');line.dataset.item=id;
        const body=make('span','merchant-basket-item',text('basket_line',{name:items[id]?.name||'',n,total:n*(action==='buy'?row?.buyPrice:row?.sellPrice)}));
        const minus=make('button','merchant-basket-minus','−'),remove=make('button','merchant-basket-remove','×');
        minus.type=remove.type='button';minus.setAttribute('aria-label',text('reduce_item'));remove.setAttribute('aria-label',text('remove_item'));
        const update=amount=>{if(busy()||!basketControls.includes(minus))return;const current=offered[action].get(id)||0;if(current!==n)return;if(amount>0)offered[action].set(id,amount);else offered[action].delete(id);renderBaskets();};
        minus.addEventListener('click',()=>update(n-1));remove.addEventListener('click',()=>update(0));basketControls.push(minus,remove);
        line.append(body,minus,remove);target.append(line);
      }
    }
    renderControls();
  }
  function select(v,event={}){
    if(!views.includes(v)||busy())return;
    const {action,id}=v,set=picked[action],toggle=!!(event.ctrlKey||event.metaKey||event.target?.dataset?.pick==='true');
    if(event.shiftKey&&anchor[action]){
      const visible=views.filter(x=>x.action===action),a=visible.findIndex(x=>x.id===anchor[action]),b=visible.indexOf(v);
      if(a>=0&&b>=0){if(!toggle)set.clear();for(const item of visible.slice(Math.min(a,b),Math.max(a,b)+1))set.add(item.id);}
      else set.add(id);
    }else if(toggle){if(set.has(id))set.delete(id);else set.add(id);anchor[action]=id;}
    else {set.clear();set.add(id);anchor[action]=id;}
    selected=set.has(id)?{id,action}:null;qty.value='1';renderControls();
  }
  function selectAll(action){
    if(busy()||!data)return;
    const candidates=views.filter(v=>v.action===action&&eligible(v)),set=picked[action];
    if(candidates.length&&candidates.every(v=>set.has(v.id))){set.clear();if(selected?.action===action)selected=null;anchor[action]=null;}
    else {set.clear();for(const v of candidates)set.add(v.id);const v=candidates[0];if(v){selected={id:v.id,action};anchor[action]=v.id;qty.value='1';}}
    renderControls();
  }
  function addViews(candidates,all=false){
    if(!open||destroyed||busy()||!data)return;
    let added=0,excluded=0;
    for(const v of candidates){
      if(!views.includes(v)||!eligible(v)){excluded++;continue;}
      const n=all?remaining(v):1;
      const sum=n+(offered[v.action].get(v.id)||0);
      const quote=merchantQuote(v.row,Number.MAX_SAFE_INTEGER,sum,v.action);
      if(!quote.ok){excluded++;continue;}
      offered[v.action].set(v.id,sum);added++;
    }
    qty.value='1';
    setStatus(excluded?text('bulk_excluded',{added,excluded}):'',excluded?'error':'');
    renderBaskets();
  }
  function itemCard(id,count,row,action){
    const item=items[id],tradable=action==='buy'?price(row?.buyPrice)&&count>0:price(row?.sellPrice)&&count>0;
    const card=make(tradable?'button':'article',action==='buy'?'merchant-row':'merchant-player-row');
    card.dataset.item=id;card.dataset.side=action;card.dataset.tradeable=String(tradable);
    if(tradable)card.type='button';
    const icon=make('span','merchant-icon');icon.innerHTML=inventoryIcon({...item,id});
    const body=make('div','merchant-item-info'),name=make('strong','merchant-name',item?.name||''),meta=make('div','merchant-meta');
    meta.append(make('span','merchant-count',text('count',{n:count})),make('span','merchant-price',tradable?text('unit_short',{n:action==='buy'?row.buyPrice:row.sellPrice}):text(action==='buy'?'out_of_stock':'not_accepted')));
    body.append(name,meta);card.append(icon,body);
    if(tradable){
      const mark=make('span','merchant-pick-mark','□');mark.dataset.pick='true';mark.setAttribute('aria-hidden','true');card.append(mark);
      const basketNote=make('span','merchant-row-basket-note');basketNote.hidden=true;meta.append(basketNote);
      card.title=text('select_help');
      const v={id,row,action,card,mark,basketNote};views.push(v);
      card.addEventListener('click',event=>{if((event?.detail||0)<2)select(v,event);});
      card.addEventListener('dblclick',event=>{if(event?.target?.dataset?.pick==='true')return;event?.preventDefault?.();addViews([v],false);});
    }
    return card;
  }
  function render({preserveEmpty=false}={}){
    list.replaceChildren();playerList.replaceChildren();views=[];
    creditsEl.textContent=data?text('credits',{n:data.credits}):'';
    if(!data){const message=reading?text('loading'):text('unavailable');list.append(make('div','merchant-empty',message));playerList.append(make('div','merchant-empty',message));renderBaskets();return;}
    const vendorRows=data.items.filter(row=>row&&typeof row.id==='string'&&Object.hasOwn(items,row.id)&&int(row.stock)&&int(row.inventory)&&price(row.buyPrice)).map(row=>({id:row.id,count:row.stock,row}));
    for(const r of sortRows(vendorRows,'buy'))list.append(itemCard(r.id,r.count,r.row,'buy'));
    let inventory;try{inventory=getInventory?.();}catch{}
    const playerRows=sortRows(merchantInventoryRows(data,items,inventory),'sell');
    for(const r of playerRows)playerList.append(itemCard(r.id,r.count,r.row,'sell'));
    if(!list.children.length)list.append(make('div','merchant-empty',text('empty')));
    if(!playerRows.length)playerList.append(make('div','merchant-empty',text('empty_bag')));
    for(const action of ['buy','sell'])for(const id of picked[action])if(!views.some(v=>v.action===action&&v.id===id))picked[action].delete(id);
    if(!current()){
      const v=views.find(v=>picked[v.action].has(v.id))||(!preserveEmpty?(views.find(v=>v.action==='buy')||views[0]):null);
      selected=v?{id:v.id,action:v.action}:null;if(v){picked[v.action].add(v.id);anchor[v.action]=v.id;}
      qty.value='1';
    }
    renderBaskets();
  }
  function snapshotIdentity(value){return value?JSON.stringify([value.vendorId,value.revision,value.credits,value.items.map(r=>[r.id,r.buyPrice,r.sellPrice,r.stock,r.inventory])]):'';}
  async function refresh({keepStatus=false}={}){
    if(!open||destroyed)return;
    const my=session,seq=++readSeq,vendorId=activeVendor,prior=snapshotIdentity(data);
    reading=true;renderControls();
    if(!keepStatus)setStatus(text('loading'));
    let value;
    try{value=await merchant.info(vendorId);}catch{value={ok:false};}
    if(destroyed||!open||my!==session||seq!==readSeq)return;
    reading=false;
    data=value?.ok===true&&value.vendorId===vendorId&&int(value.credits)&&int(value.revision)&&Array.isArray(value.items)?value:null;
    const stale=(offered.buy.size||offered.sell.size)&&prior!==snapshotIdentity(data);
    if(stale){emptyBaskets();emptySelection();}render();
    if(stale)setStatus(errorText('stale_offer'),'error');
    else if(!keepStatus)setStatus(data?'':text('unavailable'),data?'':'error');
  }
  function add(action){
    if(!open||destroyed||busy()||!data)return;
    const view=current();if(!view||view.action!==action)return;
    const quote=lineQuote(view);if(!quote?.ok){setStatus(errorText(quote?.error),'error');return;}
    offered[action].set(view.id,(offered[action].get(view.id)||0)+quote.quantity);qty.value='1';setStatus('');renderBaskets();
  }
  async function transact(){
    if(!open||destroyed||busy()||!data||typeof merchant.exchange!=='function')return;
    const quote=merchantOfferQuote(data,offered.buy,offered.sell);if(!quote.ok){setStatus(errorText(quote.error),'error');return;}
    const my=session,token={};pending=token;renderControls();setStatus(text('trading'));
    let result;try{result=await merchant.exchange(quote.payload);}catch{result={ok:false,error:'network'};}
    if(pending===token)pending=null;if(destroyed||!open)return;
    if(my!==session){await refresh();return;}
    if(result?.ok){onTrade?.();emptyBaskets();emptySelection();setStatus(text('exchange_receipt'),'ok');}
    else setStatus(errorText(result?.error||'network'),'error');
    await refresh({keepStatus:true});
  }
  function close(){
    if(!open)return;
    open=false;session++;readSeq++;reading=false;data=null;activeVendor=null;views=[];emptySelection();emptyBaskets();
    root.hidden=true;list.replaceChildren();playerList.replaceChildren();buyLines.replaceChildren();sellLines.replaceChildren();onOpenChange(false);
    const target=returnFocus;returnFocus=null;
    if(target?.isConnected&&typeof target.focus==='function')target.focus();
  }
  async function openWindow(vendorId,label=''){
    if(destroyed||typeof vendorId!=='string'||!vendorId)return;
    if(!open)returnFocus=document.activeElement;
    session++;readSeq++;open=true;activeVendor=vendorId;data=null;emptySelection();emptyBaskets();qty.value='1';
    root.hidden=false;caption.textContent=label;reading=true;render();onOpenChange(true);closeBtn.focus();
    await refresh();
  }
  function destroy(){if(destroyed)return;close();destroyed=true;root.remove();}
  for(const action of ['buy','sell']){
    const bar=toolbar[action];
    bar.sort.addEventListener('change',()=>{if(!busy())render({preserveEmpty:true});});
    bar.all.addEventListener('click',()=>selectAll(action));
    bar.one.addEventListener('click',()=>addViews(pickedViews(action),false));
    bar.stack.addEventListener('click',()=>addViews(pickedViews(action),true));
  }
  qty.addEventListener('input',renderControls);
  buy.addEventListener('click',()=>add('buy'));sell.addEventListener('click',()=>add('sell'));
  clear.addEventListener('click',()=>{if(!busy()){emptyBaskets();setStatus('');renderBaskets();}});confirm.addEventListener('click',transact);
  closeBtn.addEventListener('click',close);
  root.addEventListener('click',e=>{if(e.target===root)close();});
  root.addEventListener('keydown',e=>{
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}
    if(e.key===' '||e.key.startsWith('Arrow'))e.stopPropagation();
    if(e.key==='Tab'&&open){
      const controls=[...root.querySelectorAll('button,input,select')].filter(el=>!el.disabled);
      const first=controls[0],last=controls.at(-1);
      if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}
      else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
    }
  });
  return {open:openWindow,close,destroy,isOpen:()=>open,get ready(){return !!data&&!reading;},refresh};
}
