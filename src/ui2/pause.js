/* =========================================================
   ui2 · пауза. Перенесено из src/shell2d.js + разметки #pause2d:
   возобновление, сохранение, загрузка, настройки, выход в меню.
   Плеер живёт в настройках (решение проекта), в паузе его нет.
   ========================================================= */
import { State, Save, Items, Progress } from '../core.js';
import {devCheatsEnabled,canDevGrant,devGrant,DEV_GRANT_MAX} from '../core/dev-cheats.js';
import { t } from '../i18n.js';
import { sessionDialog, confirmation } from './session-dialog.js';

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function navBtn(id, idx, label, hint, primary, onClick) {
  const b = el('button', 'tbtn' + (primary ? ' tbtn--primary' : ''));
  b.type = 'button';
  b.id = id;
  b.appendChild(el('span', 'tbtn__idx', idx));
  const txt = el('span', 'tbtn__txt');
  txt.appendChild(el('span', 'tbtn__label', label));
  txt.appendChild(el('span', 'tbtn__hint', hint));
  b.appendChild(txt);
  b.appendChild(el('span', 'tbtn__edge'));
  b.addEventListener('click', () => {
    b.focus({ preventScroll: true });
    onClick();
  });
  return b;
}

export function mountPause(host, ctx = {}) {
  const root = el('div', 'p2d-overlay');
  root.id = 'pause2d';
  const panel = el('div', 'p2d-panel');
  const head = el('div', 'p2d-head');
  head.appendChild(el('span', 'p2d-lamp'));
  const title = el('h2', null, t('pause.title_head'));
  head.appendChild(title);
  panel.appendChild(head);

  const info = el('div', 'p2d-info', '—');
  info.id = 'pauseInfo';
  panel.appendChild(info);

  const nav = el('nav', 'p2d-nav');
  const bResume = navBtn('pauseResume', '01', t('pause.resume'), t('pause.resume_hint'), true, () => close());
  const bSave = navBtn('pauseSave', '02', t('pause.save'), t('pause.save_hint'), false, () => {
    if(!Save.arrivalSaveBlocked())ctx.onSaveSlots?.('save');
  });
  const bLoad = navBtn('pauseLoad', '03', t('pause.load'), t('pause.load_hint'), false, () => {
    ctx.onSaveSlots?.('load');
  });
  const bSettings = navBtn('pauseSettings', '04', t('pause.settings'), t('pause.settings_hint'), false, () => {
    ctx.onSettings?.();
  });
  const bAbout=ctx.onAbout?navBtn('pauseAbout','05',t('html.t102'),t('html.2287_au_m103'),false,()=>ctx.onAbout()):null;
  const help=ctx.onHelp?el('section','r7-help'):null;
  const bHelp=help?navBtn('pauseHelp',bAbout?'06':'05',t('tutorial.help'),t('tutorial.help_hint'),false,()=>{
    nav.hidden=info.hidden=true;help.hidden=false;title.textContent=t('tutorial.help');
    ctx.onHelp(help,closeHelp);
  }):null;
  function closeHelp(){
    if(!help||help.hidden)return false;
    help.hidden=true;nav.hidden=info.hidden=false;title.textContent=t('pause.title_head');
    bHelp.focus();return true;
  }
  const bMenu = navBtn('pauseMenu', '0'+(5+Number(!!bAbout)+Number(!!bHelp)), t('pause.menu'), t('pause.menu_hint'), false, () => {
    prompt.ask(t('pause.exit_prompt'), t('pause.menu'), () => {
      location.href = location.pathname;
    }, bMenu);
  });
  bMenu.classList.add('tbtn--ghost');
  const bCheats=devCheatsEnabled()?navBtn('pauseCheats','DEV',t('dev_cheats.title'),t('dev_cheats.nav_hint'),false,openCheats):null;
  const actions = [bResume, bSave, bLoad, bSettings, ...(bAbout?[bAbout]:[]), ...(bHelp?[bHelp]:[]), ...(bCheats?[bCheats]:[]), bMenu];
  actions.forEach(b => nav.appendChild(b));
  nav.addEventListener('keydown', e => {
    if (!['ArrowUp','ArrowDown','Home','End'].includes(e.key)) return;
    e.preventDefault();
    const enabled = actions.filter(b => !b.disabled);
    const i = enabled.indexOf(e.target);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? enabled.length - 1 :
      (i + (e.key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length;
    enabled[next].focus();
  });
  panel.appendChild(nav);
  if(help){help.hidden=true;panel.appendChild(help);}
  const cheatPanel=bCheats?el('section','p2d-cheats'):null;
  let cheatSummary,cheatNotice,cheatControls=[],cheatBack;
  if(cheatPanel){
    cheatPanel.id='pauseCheatPanel';cheatPanel.hidden=true;
    cheatPanel.appendChild(el('p','p2d-cheats__warning',t(Save.isDemo()?'dev_cheats.demo_warning':'dev_cheats.save_warning')));
    cheatSummary=el('p','p2d-info');cheatPanel.appendChild(cheatSummary);
    const makeGrant=(kind,presets)=>{
      const group=el('div','p2d-cheats__group');
      const label=el('strong',null,t('dev_cheats.'+kind));
      group.appendChild(label);
      const row=el('div','p2d-cheats__row');
      function button(id,text,read){
        const b=el('button','btn',text);b.id=id;b.type='button';
        b.addEventListener('click',()=>grant(kind,read()));cheatControls.push(b);row.appendChild(b);
      }
      for(const amount of presets)button('cheat-'+kind+'-'+amount,'+'+amount,()=>amount);
      const custom=el('input','p2d-cheats__input');custom.id='cheat-'+kind+'-amount';custom.type='number';
      custom.min='1';custom.max=String(DEV_GRANT_MAX);custom.step='1';custom.inputMode='numeric';custom.value='100';
      custom.setAttribute('aria-label',t('dev_cheats.amount',{kind:t('dev_cheats.'+kind)}));
      cheatControls.push(custom);row.appendChild(custom);
      button('cheat-'+kind+'-apply',t('dev_cheats.add'),()=>custom.value);
      group.appendChild(row);cheatPanel.appendChild(group);
    };
    makeGrant('credits',[100,1000]);makeGrant('xp',[100,500]);
    cheatNotice=el('p','p2d-cheats__notice');cheatNotice.setAttribute('role','status');cheatPanel.appendChild(cheatNotice);
    cheatBack=el('button','btn',t('dev_cheats.back'));cheatBack.id='cheatBack';cheatBack.type='button';
    cheatBack.addEventListener('click',closeCheats);cheatPanel.appendChild(cheatBack);panel.appendChild(cheatPanel);
  }
  panel.appendChild(el('div', 'p2d-foot', t('pause.foot')));
  root.appendChild(panel);
  const box = el('div', 'slots-confirm');
  root.appendChild(box);
  const prompt = confirmation(box, panel);
  const dialog = sessionDialog(root, title, close, ctx.onOpenChange);
  host.appendChild(root);

  function refresh() {
    const p = State.player || {};
    const demo = !!Save.isDemo?.();
    const hasSave = !demo && Save.has();
    info.textContent = t('pause.level') + (p.level || 1) + t('hud.access_suffix') + (p.access ?? 1)
      + ' · ' + (p.credits || 0) + ' ₡' + (demo ? (' · ' + t('demo.save_blocked')) : (hasSave ? t('pause.save_yes') : t('pause.save_no')));
    const alarm=Save.arrivalSaveBlocked();
    bSave.disabled = demo || alarm;
    bSave.title = alarm ? t('pause.arrival_save_blocked') : '';
    if(alarm&&!demo)info.textContent += ' · ' + t('pause.arrival_save_blocked');
    bLoad.disabled = demo || !hasSave;
    if(bCheats)bCheats.disabled=!canDevGrant(ctx.isBattle);
    refreshCheats();
  }

  function refreshCheats(){
    if(!cheatPanel)return;
    const member=Items.member(Items.activeMemberId());
    cheatSummary.textContent=t('dev_cheats.balance',{credits:State.player.credits||0,level:member?.level||1,xp:member?.xp||0,need:member?Progress.needXp():0});
    const enabled=canDevGrant(ctx.isBattle);
    for(const control of cheatControls)control.disabled=!enabled;
  }
  function openCheats(){
    if(!cheatPanel||!canDevGrant(ctx.isBattle)||!isOpen())return;
    nav.hidden=true;info.hidden=true;cheatPanel.hidden=false;title.textContent=t('dev_cheats.title');
    cheatNotice.textContent='';refreshCheats();cheatControls[0]?.focus();
  }
  function closeCheats(){
    if(!cheatPanel||cheatPanel.hidden)return false;
    cheatPanel.hidden=true;nav.hidden=false;info.hidden=false;title.textContent=t('pause.title_head');
    refresh();bCheats.focus();return true;
  }
  function grant(kind,amount){
    if(!isOpen()||cheatPanel?.hidden!==false)return;
    const result=devGrant(kind,amount,ctx.isBattle);
    cheatNotice.textContent=result.ok?t('dev_cheats.granted',{amount:result.amount,kind:t('dev_cheats.'+kind)}):t('dev_cheats.'+result.reason,{max:DEV_GRANT_MAX});
    refresh();
  }

  function open() {
    if (isOpen()) return;
    refresh();
    dialog.open(bResume);
  }
  function close() {
    if (!prompt.cancel() && !closeHelp() && !closeCheats()) dialog.close();
  }
  const isOpen = dialog.isOpen;

  refresh();
  return { root, open, close, isOpen, refresh, toggle: () => (isOpen() ? close() : open()) };
}
