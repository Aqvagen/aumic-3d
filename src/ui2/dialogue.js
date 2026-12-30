/* =========================================================
   ui2 · диалог: портрет говорящего, имя в шапке, реплика, варианты.
   Портрет — по пути ./assets/img/<speaker>.png, но только для тех
   говорящих, чей файл уже известен кодексу (assets/data/codex.json):
   про остальных сеть не спрашиваем, а рисуем заглушку инициалами на
   цвете говорящего — поэтому 404 в консоли не появляется.
   Строки — через t('ключ'), числа — константами модуля.
   ========================================================= */
import { Dialogue, State, sfx, toast } from '../core.js';
import {isArrivalFramedSpeaker} from '../engine/arrival-dialogue-focus.js';
import { t } from '../i18n.js';
import { dialogueTopicLayout } from './dialogue-topics.js';
import {merchantDialogueChoiceText} from './merchant.js';
import CODEX_DATA from '../../assets/data/codex.json' with { type: 'json' };

const TYPE_MS = 18;
const BLIP_EVERY = 4;
const portraitUrl = (id) => './assets/img/' + id + '.png';
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

/* Говорящие, для которых портрет лежит файлом: имена берём из картинок
   кодекса. Список — данные кодекса, а не выдумка экрана. */
const PORTRAIT_FILES = (() => {
  const set = new Set();
  const entries = (CODEX_DATA && CODEX_DATA.entries) || {};
  for (const id of Object.keys(entries)) {
    for (const b of (entries[id].blocks || [])) {
      if (!b || b.t !== 'image' || typeof b.src !== 'string') continue;
      const m = /img\/([^/]+)\.png$/i.exec(b.src);
      if (m) set.add(m[1].toLowerCase());
    }
  }
  return set;
})();

/* id говорящего не всегда совпадает с именем файла портрета: UNI-7 в
   диалогах зовётся uni7, а картинка кодекса лежит в uni.png */
const PORTRAIT_ALIAS = { uni7: 'uni' };

const portraitSrc = (speaker) => {
  const raw = String(speaker || '').toLowerCase();
  const id = PORTRAIT_ALIAS[raw] || raw;
  return id && PORTRAIT_FILES.has(id) ? portraitUrl(id) : null;
};

export function mountDialogue(host, opts = {}) {
  const root = el('section', 'panel');
  root.id = 'dlg';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', t('dlg.aria'));
  root.tabIndex = -1;

  const head = el('div', 'dlg-head');
  const portrait = el('div', 'dlg-portrait');
  portrait.id = 'dlgPortrait';
  head.appendChild(portrait);

  const who = el('div', 'dlg-who');
  const name = el('div', 'dlg-name', '');
  name.id = 'dlgName';
  const role = el('div', 'dlg-role', '');
  role.id = 'dlgRole';
  who.appendChild(name);
  who.appendChild(role);
  head.appendChild(who);

  const dots = el('div', 'dlg-dots');
  dots.id = 'dlgDots';
  head.appendChild(dots);
  root.appendChild(head);

  const text = el('p', 'dlg-text');
  text.id = 'dlgText';
  text.tabIndex = 0;
  text.setAttribute('aria-live', 'polite');
  root.appendChild(text);

  const choices = el('div', 'dlg-choices');
  choices.id = 'dlgChoices';
  root.appendChild(choices);

  const btns = el('div', 'dlg-btns');
  const closeBtn = el('button', 'btn btn--ghost btn--sm', t('dlg.close'));
  closeBtn.type = 'button';
  closeBtn.id = 'dlgClose';
  const nextBtn = el('button', 'btn btn--primary btn--sm', t('dlg.next'));
  nextBtn.type = 'button';
  nextBtn.id = 'dlgNext';
  btns.appendChild(closeBtn);
  btns.appendChild(nextBtn);
  root.appendChild(btns);
  host.appendChild(root);

  let view = null, timer = null, full = '', pos = 0, typing = false, gen = 0, activeTopic=null, checkWatch=null;
  const visitedNodes=new Set(), topicsByNode=new Map();

  /* ── портрет ── */
  function maskPortrait(whoName) {
    const words = String(whoName || '').trim().split(/\s+/).filter(Boolean);
    let initials = words.slice(0, 2).map((w) => w[0]).join('').toUpperCase();
    if (!initials) initials = String(t('portrait.masklink')).slice(0, 1);
    portrait.classList.add('dlg-portrait--mask');
    portrait.classList.remove('dlg-portrait--photo');
    portrait.innerHTML = '<span class="dlg-mask" aria-hidden="true"><b>' + esc(initials) + '</b><i>'
      + esc(t('portrait.masklink')) + '</i></span>';
  }

  function setPortrait(v) {
    gen += 1;
    const token = gen;
    portrait.classList.remove('dlg-portrait--photo');
    portrait.style.setProperty('--face-color', v.color || '');
    const src = portraitSrc(v.speaker);
    if (!src) { maskPortrait(v.name); return; }
    const img = new Image();
    img.className = 'dlg-face';
    const rawId = String(v.speaker || '').toLowerCase();
    img.dataset.portrait = PORTRAIT_ALIAS[rawId] || rawId;
    img.alt = v.name || '';
    img.decoding = 'async';
    img.onload = () => {
      if (token !== gen) return;
      portrait.classList.remove('dlg-portrait--mask');
      portrait.classList.add('dlg-portrait--photo');
      portrait.textContent = '';
      portrait.appendChild(img);
    };
    /* файл взят из списка кодекса, но битый файл не должен ломать экран */
    img.onerror = () => { if (token === gen) maskPortrait(v.name); };
    img.src = src;
  }

  /* ── реплика ── */
  function scrollToEnd() { text.scrollTop = text.scrollHeight; }

  function finishTyping() {
    clearInterval(timer);
    typing = false;
    text.textContent = full;
    root.classList.add('done');
    scrollToEnd();
    if (view) renderChoices(view);
  }

  function typeText(value) {
    clearInterval(timer);
    full = value;
    pos = 0;
    typing = true;
    text.textContent = '';
    text.scrollTop = 0;
    root.classList.remove('done');
    choices.textContent = '';
    /* варианты появляются сразу: печать — оформление, а не гейт.
       Иначе длинная реплика держит игрока без возможности ответить. */
    if (view) renderChoices(view);
    if (REDUCED) { finishTyping(); return; }
    timer = setInterval(() => {
      pos += 1;
      text.textContent = full.slice(0, pos);
      scrollToEnd();
      if (pos % BLIP_EVERY === 0) sfx('blip');
      if (pos >= full.length) finishTyping();
    }, TYPE_MS);
  }

  /* ── варианты ── */
  /* Недоступный вариант виден, но не нажимается: причина — отдельной
     строкой, а не подсказкой в title. aria-disabled вместо disabled:
     вариант остаётся в обходе Tab и причина читается вслух. */
  function renderChoices(v) {
    choices.textContent = '';
    /* просмотр чужого разговора (кооп): варианты те же, но выбор не здесь —
       разговор ведёт начавший его либо ведущий (core.js, Dialogue._remote) */
    const viewer = !!v.view;
    const locked = !!opts.locked() || viewer;
    nextBtn.style.display = (v.choices.length || viewer) ? 'none' : '';
    nextBtn.textContent = (v.end || !v.next) ? t('dlg.finish') : t('dlg.next');
    /* Реплика без вариантов идёт только кнопкой: текст повторно не листает —
       иначе длинная реплика и «Далее» уводят узел дважды, и выбор
       проскакивает мимо игрока. */
    const advanceByText = !v.choices.length && !viewer;
    text.classList.toggle('dlg-adv-can', advanceByText);
    const layout=dialogueTopicLayout(v.choices,activeTopic);
    opts.onVisibleChoices?.(locked?[]:layout.filter(item=>item.kind!=='back').map(item=>item.choice||item));
    layout.forEach((item,slot)=>{
      if(item.kind!=='choice'){
        const off=!!opts.locked();
        const picked=item.kind==='topic'&&item.picked;
        const topic=el('button','choice choice--topic'+(off?' locked':'')+(picked?' picked':''));
        topic.type='button';
        topic.appendChild(el('kbd',null,String(slot+1)));
        topic.appendChild(el('span','choice__t',item.kind==='back'?t('dlg.topic_back'):item.label));
        if(picked){topic.dataset.picked='1';topic.appendChild(el('span','choice__seen',t('dlg.picked')));}
        else if(item.seen>0)topic.appendChild(el('span','choice__seen',item.seen+'/'+item.total));
        topic.appendChild(el('span','choice__topic-arrow',item.kind==='back'?'‹':'›'));
        if(off)topic.setAttribute('aria-disabled','true');
        topic.addEventListener('click',()=>activateSlot(slot));
        choices.appendChild(topic);
        return;
      }
      const c=item.choice;
      const off = !c.enabled || locked;
      const picked = !!c.picked && !off;
      const b = el('button', 'choice' + (off ? ' locked' : '') + (picked ? ' picked' : '') + (c.check ? ' check' : ''));
      b.type = 'button';
      b.dataset.i = String(c.index);
      if (off) b.setAttribute('aria-disabled', 'true');
      if (picked) b.dataset.picked = '1';
      /* Номер варианта — его место в списке: ровно это число движок
         принимает цифрой. Выбор уходит в ядро по индексу ДАННЫХ (c.index —
         позиция в node.choices), иначе once-варианты сдвигают ветку. */
      const kbd = el('kbd', null, String(slot + 1));
      const label = el('span', 'choice__t', merchantDialogueChoiceText(c));
      b.appendChild(kbd);
      b.appendChild(label);
      if (picked) b.appendChild(el('span', 'choice__seen', t('dlg.picked')));
      const why = c.check ? t('attr.' + c.check.attr) + ' d20≥' + c.check.dc
        : (off ? (c.reason ? (t(c.reason, c.reasonVars || undefined) || c.reason) : (viewer ? '' : t('dlg.locked'))) : '');
      if (why) b.appendChild(el('span', 'req', why));
      b.addEventListener('click', () => { if (!off) activateSlot(slot); });
      choices.appendChild(b);
    });
  }

  /* выбор: сперва допечатать реплику, затем отдать ядру индекс данных.
     Проверка d20 блокирует список до прихода ветки. */
  function activateSlot(slot){
    if(!view||opts.locked())return;
    const item=dialogueTopicLayout(view.choices,activeTopic)[slot];
    if(!item)return;
    if(typing)finishTyping();
    if(item.kind==='topic'){activeTopic=item.id;topicsByNode.set(view.id,item.id);renderChoices(view);return;}
    if(item.kind==='back'){activeTopic=null;topicsByNode.delete(view.id);renderChoices(view);return;}
    if(!view.view)activate(item.choice);
  }
  function relock() {
    choices.querySelectorAll('.choice').forEach(b=>{
      b.classList.add('locked');b.setAttribute('aria-disabled','true');
    });
  }
  function disarmCheck(){if(checkWatch!==null){clearTimeout(checkWatch);checkWatch=null;}}
  function unlockRejected(expected,notify=true){
    if(view!==expected)return;
    disarmCheck();opts.setLocked?.(false);renderChoices(view);
    if(notify)toast(t('dlg.check_retry'),'warn');
  }
  function activate(c) {
    if (!c || !c.enabled || opts.locked()||view?.view) return;
    if (typing) finishTyping();
    const chosen={check:!!c.check,registration:view?.id==='cross.registration.verify'};
    if (!c.check){if(Dialogue.choose(c.index))opts.onCommittedChoice?.(chosen);return;}
    const expected=view;
    opts.setLocked?.(true);
    relock();
    // If the request is rejected or its response disappears, never leave inert choices behind.
    disarmCheck();checkWatch=setTimeout(()=>unlockRejected(expected),4000);
    try{
      const reply=Dialogue.chooseRequest(c.index);
      if(reply?.ok===false){unlockRejected(expected);return;}
      if(reply?.ok===true)opts.onCommittedChoice?.(chosen);
      if(reply?.ok===undefined)Promise.resolve(reply).then(r=>{
        if(!r?.ok)unlockRejected(expected);
        else opts.onCommittedChoice?.(chosen);
      }).catch(()=>unlockRejected(expected));
      // On successful local or shared check, the next dialog view disarms the watchdog.
    }catch(e){console.error('[dialogue check]',e);unlockRejected(expected);}
  }

  /* ── открытие / закрытие ── */
  function openDialog(v) {
    // Keep the topic while visiting its dialogue branches; layout falls back to
    // the current node's choices until the topic hub is reached again.
    if(!view || (v.depth < view.depth)){activeTopic=null;visitedNodes.clear();topicsByNode.clear();}
    if(topicsByNode.has(v.id))activeTopic=topicsByNode.get(v.id);
    else if(activeTopic&&v.choices.some(c=>c.topic?.id===activeTopic))topicsByNode.set(v.id,activeTopic);
    // Do not replay a hub's first greeting on every return; the previous answer stays visible.
    const returning=!!view && view.id!==v.id && view.speaker===v.speaker && v.id.endsWith('.hub') && (visitedNodes.has(v.id) || (activeTopic && v.choices.some(c=>c.topic?.id===activeTopic))) && v.choices.length>0;
    const previousText=full;
    visitedNodes.add(v.id);
    view = v;
    disarmCheck();opts.setLocked?.(!!v.pendingCheck);
    if(v.pendingCheck)checkWatch=setTimeout(()=>unlockRejected(v),4000);
    root.classList.toggle('arrival-staged',isArrivalFramedSpeaker(v.speaker,State.player.location));
    root.classList.add('open');
    portrait.style.color = v.color || '';
    name.style.color = v.color || '';
    name.style.textShadow = v.color ? '0 0 14px ' + v.color + '99' : '';
    name.textContent = v.name;
    role.textContent = v.role;
    setPortrait(v);
    const n = Math.min(8, Math.max(1, v.depth));
    dots.innerHTML = Array.from({ length: n }, (_, i) => '<i class="' + (i === n - 1 ? ' on' : '') + '"></i>').join('');
    if(returning){full=previousText;finishTyping();}
    else typeText(v.text);
    root.focus({ preventScroll: true });
    /* open вызывается на каждый узел, а слушатель нужен по одному */
    removeEventListener('keydown', onKey);
    addEventListener('keydown', onKey);
    opts.onOpenChange?.(true);
  }

  function closeDialog() {
    clearInterval(timer);
    disarmCheck();opts.setLocked?.(false);
    typing = false;
    view = null;activeTopic=null;visitedNodes.clear();topicsByNode.clear();
    removeEventListener('keydown', onKey);
    root.classList.remove('open','arrival-staged');
    opts.onOpenChange?.(false);
  }

  /* ── клавиатура ──
     Цифры верхнего ряда движок (src/engine.js) сам переводит в
     UI.dialogueChoice по месту в списке, а экран отдаёт ядру исходный индекс
     данных — перехватывать цифры в capture-фазе больше не нужно.
     Numpad движок не ловит: добираем здесь по тому же правилу.
     Esc остаётся движку. Здесь же то, чего у него нет: «Далее» по
     Space/Enter и прокрутка реплики. Кнопки при фокусе нажимаются сами. */
  function onKey(e) {
    if (!view || e.metaKey || e.ctrlKey || e.altKey) return;
    const tgt = e.target && e.target.closest ? e.target : null;
    if (tgt && tgt.closest('input,select,textarea')) return;
    const onBtn = tgt && tgt.closest('#dlgChoices .choice, #dlg .dlg-btns .btn');
    const pad = /^Numpad([1-9])$/.exec(e.code);
    if (pad) {
      e.preventDefault();
      activateSlot(+pad[1]-1);
      return;
    }
    if ((e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter') && !onBtn) {
      e.preventDefault();
      if (e.repeat) return;
      if (typing) { finishTyping(); return; }
      /* просмотр чужого разговора листает его хозяин, а не смотрящий */
      if (!view.choices.length && !view.view) Dialogue.advance();
      return;
    }
    const page = Math.max(24, Math.round(text.clientHeight * .8));
    const step = { ArrowUp: -page / 4, ArrowDown: page / 4, PageUp: -page, PageDown: page }[e.code];
    if (step == null) return;
    e.preventDefault();
    text.scrollTop += step;
  }

  closeBtn.addEventListener('click', () => Dialogue.end());
  nextBtn.addEventListener('click', () => { if (typing) finishTyping(); else Dialogue.advance(); });
  text.addEventListener('click', () => {
    if (typing) { finishTyping(); return; }
    if (!view || view.choices.length || view.view) return;
    Dialogue.advance();
  });

  return {
    root,
    open: openDialog,
    close: closeDialog,
    finish: () => { if (typing) finishTyping(); },
    activateSlot,
    get typing() { return typing; },
    relock,
  };
}
