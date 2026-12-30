import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createToastQueue } from '../src/ui2/toast-queue.js';

function fixture() {
  let clock = 0, nextId = 0, maxVisible = 0;
  const timers = new Map(), children = [], shown = [];
  const container = { appendChild(node) {
    children.push(node);
    shown.push({ text: node.text, kind: node.kind, time: clock });
    maxVisible = Math.max(maxVisible, children.length);
  } };
  const queue = createToastQueue(container, (text,kind) => {
    const node = { text, kind, faded: false,
      classList: { add(value) { assert.equal(value,'out'); node.faded = true; } },
      remove() { const i = children.indexOf(node); assert.ok(i >= 0); children.splice(i,1); },
    };
    return node;
  }, {
    schedule(fn, delay) { const id = ++nextId; timers.set(id,{ fn, due: clock+delay }); return id; },
    cancel(id) { timers.delete(id); },
  });
  function advance(to) {
    for (;;) {
      const next = [...timers.entries()].sort((a,b)=>a[1].due-b[1].due)[0];
      if (!next || next[1].due > to) break;
      timers.delete(next[0]); clock = next[1].due; next[1].fn();
    }
    clock = to;
  }
  return { queue, children, shown, timers, advance, maxVisible:()=>maxVisible };
}

test('a burst of three quest notifications displays once each, FIFO, never overlapping', () => {
  const f=fixture();
  f.queue.push('Quest completed','ok');
  f.queue.push('Quest added','info');
  f.queue.push('Objective updated','warn');
  assert.deepEqual(f.children.map(x=>x.text),['Quest completed']);
  f.advance(3199); assert.equal(f.children[0].faded,false);
  f.advance(3200); assert.equal(f.children[0].faded,true);
  f.advance(3699); assert.equal(f.children[0].text,'Quest completed');
  f.advance(3700); assert.equal(f.children[0].text,'Quest added');
  f.advance(7400); assert.equal(f.children[0].text,'Objective updated');
  f.advance(11100); assert.equal(f.children.length,0);
  assert.equal(f.maxVisible(),1);
  assert.deepEqual(f.shown,[
    {text:'Quest completed',kind:'ok',time:0},
    {text:'Quest added',kind:'info',time:3700},
    {text:'Objective updated',kind:'warn',time:7400},
  ]);
});

test('more than four messages, duplicates and arrivals during fade are retained', () => {
  const f=fixture();
  for (const text of ['1','repeat','repeat','4','5']) f.queue.push(text,'info');
  f.advance(3400); f.queue.push('6','bad');
  f.advance(22200);
  assert.deepEqual(f.shown.map(x=>x.text),['1','repeat','repeat','4','5','6']);
  assert.equal(f.children.length,0); assert.equal(f.timers.size,0);
  assert.equal(f.maxVisible(),1);
  f.queue.push('later','ok'); assert.equal(f.children[0].text,'later');
});

test('destroy removes active toast, cancels timers, ignores post-teardown notification', () => {
  const f=fixture();
  f.queue.push('first','info'); f.queue.push('pending','ok'); f.advance(3400);
  f.queue.destroy(); f.queue.destroy();
  f.queue.push('after destroy','warn'); f.advance(20000);
  assert.equal(f.children.length,0); assert.equal(f.timers.size,0);
  assert.deepEqual(f.shown.map(x=>x.text),['first']);
});

test('real HUD uses the FIFO for pushToast and teardown, preserving kind classes', () => {
  const hud=readFileSync(new URL('../src/ui2/hud.js',import.meta.url),'utf8');
  assert.match(hud,/createToastQueue\(toasts,/);
  assert.match(hud,/function pushToast\(text, kind\) \{ toastQueue\.push\(text, kind\); \}/);
  assert.match(hud,/toastQueue\.destroy\(\)/);
  assert.doesNotMatch(hud,/TOAST_MAX|toasts\.firstChild\.remove/);
  assert.match(hud,/kind === 'ok' \? ' ok' : kind === 'warn' \? ' warn' : kind === 'bad' \? ' bad'/);
});
