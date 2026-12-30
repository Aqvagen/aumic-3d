import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync(new URL('../tools/r7-portrait-capture.html',import.meta.url),'utf8');
const context={window:{}};
vm.runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1],context);
const api=context.window.R7PortraitFraming;
for(const r of api.runSelfTest().results)test(r.name,()=>assert.equal(r.ok,true));
