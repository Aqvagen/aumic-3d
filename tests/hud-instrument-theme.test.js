import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {droneChassisArt} from '../src/ui2/drone-loadout.js';
const read=name=>readFileSync(new URL('../src/ui2/'+name,import.meta.url),'utf8');
const panels=read('panels.css'),hud=read('hud.css');
const compact=s=>s.replace(/\s+/g,'');
const token=(block,name)=>block.match(new RegExp('(?:^|[;{])\\s*--r7-'+name+':([^;]+);'))?.[1];
test('four development tabs share the exact peaceful/combat HUD material and state tokens',()=>{
 const scope=panels.match(/#inv:has\(#invList:is\(\[data-tab-view="grow"\],\[data-tab-view="classes"\],\[data-tab-view="talents"\],\[data-tab-view="drone"\]\)\)\s*\{[^}]*\}/)?.[0];
 const source=hud.match(/\.ui2-hud,#combat2d\s*\{[^}]*\}/)?.[0];
 assert.ok(scope&&source,'Both narrowly scoped token declarations must exist');
 for(const name of ['face','inset','edge','seam','paper','soft','gold','mint','red','hp','depth']){
   const a=token(scope,name),b=token(source,name);
   assert.ok(a&&b,'Missing token '+name);
   assert.equal(compact(a),compact(b),'Render token drift: '+name);
 }
});
test('interactive drone blueprints use HUD status colors without a legacy bright cyan fill',()=>{
 for(const kind of ['base','advanced']){
   const art=droneChassisArt(kind,'ai1',{ai1:'test'});
   assert.match(art,/#91d6c8/);
   assert.match(art,/#f6c27a/);
   assert.doesNotMatch(art,/#6fe3ff/i);
   assert.match(art,/dr-port-active dr-port-filled[^>]*data-dr-port="ai1"[^>]*aria-pressed="true"/);
 }
});

test('all four MaskLink headers share controls; live drone/growth stay scoped internally and selected modules preserve fitted status',()=>{
 const last=panels.indexOf('/* Residual control-state drift');
 assert.ok(last>0);
 const rules=panels.slice(last);
 const header='#inv:has(#invList:is([data-tab-view="grow"],[data-tab-view="classes"],[data-tab-view="talents"],[data-tab-view="drone"]))';
 assert.ok(rules.includes(header+' :is(.win-close,.inv-sheet-back,.inv-member .btn)'));
 assert.match(rules,/color:var\(--r7-paper\);background:var\(--r7-inset\);border-color:var\(--r7-edge\)/);
 assert.match(rules,/font:600 13px\/1\.2 var\(--font-ui\)/);
 assert.match(rules,/not\(:disabled\):is\(:hover,:focus-visible\)\{\s*background:#30332c;color:#ffdc9f;border-color:var\(--r7-gold\)/);
 const generic=panels.indexOf('#inv .inv-sheet :is(.dr-selected,.tt-selected,.ct-class[aria-pressed="true"],.ct-node[aria-pressed="true"])');
 const exact=panels.lastIndexOf('#inv [data-tab-view="drone"] .inv-sheet .dr-module.dr-selected{');
 assert.ok(generic>=0&&exact>generic,'specific live selector must beat the older shared rule');
 assert.match(rules,/\.dr-module\.dr-selected\{[\s\S]*?box-shadow:inset 3px 0 var\(--r7-gold\),inset 0 1px #fff2,0 2px 5px #0008/);
 assert.match(rules,/\.dr-module\.dr-installed :is\(\.dr-module-symbol,small\)\{color:var\(--r7-mint\)\}/);
 assert.doesNotMatch(rules,/data-tab-view="gear"/);
 // Only the three outer header rules expand to class/talent. Internal live action styles remain unchanged.
 const internals=rules.slice(rules.indexOf('#inv :is([data-tab-view="grow"]'));
 assert.doesNotMatch(internals,/data-tab-view="(?:classes|talents)"/);
 assert.ok(rules.includes(header+' :is(.win-close,.inv-sheet-back)'));
 assert.ok(rules.includes(header+' :is(.win-close,.inv-sheet-back,.inv-member .btn):is(:hover,:focus-visible)'));
 assert.match(panels,/\.dr-port-active \.dr-port-outline\{fill:#493825;stroke:var\(--r7-gold\)/);
 assert.match(rules,/\.dr-port\.dr-port-active\.dr-port-filled\{color:var\(--r7-mint\)\}/);
 assert.match(rules,/\.dr-port\.dr-port-active\.dr-port-filled \.dr-port-detail\{stroke:var\(--r7-mint\)\}/);
});

test('victory hides only the unavailable alternate result action, preserving visible Continue and defeat actions',()=>{
 const css=compact(read('combat.css'));
 const panelsCss=compact(read('panels.css'));
 const script=read('combat.js');
 // Shared author-level display:inline-grid wins over user-agent [hidden].
 // Restrict the important override to the actual result footer's hidden buttons.
 assert.match(panelsCss,/#ui2-screens\.btn\{[^}]*display:inline-grid/);
 assert.match(css,/#combat2d\.b2d-result__foot>button\[hidden\]\{display:none!important\}/);
 assert.match(css,/\.b2d-result__foot\.btn\{flex:11auto\}/);
 assert.match(script,/resMain\.hidden\s*=\s*false;[\s\S]*?resAlt\.hidden\s*=\s*true;[\s\S]*?resAlt\.hidden\s*=\s*false;/);
});

test('combat rate fits its label, with one compact hit target through deployment and live turns',()=>{
 const rules=compact(read('combat.css'));
 assert.match(rules,/\.is-tactical\.b2d-speed\{[^}]*width:max-content;min-width:30px;height:28px;[^}]*white-space:nowrap/);
 assert.match(rules,/@media\(max-width:1100px\),\(pointer:coarse\)\{\.is-tactical\.b2d-speed\{min-width:34px;height:34px/);
 assert.doesNotMatch(rules,/\.is-(?:arrival|deploying)[^{}]*\.b2d-speed[^{}]*\{[^}]*(?:width|height):/);
 assert.match(rules,/\.b2d-slot\{width:100%;height:var\(--slot-h\)/);
 assert.match(rules,/\.has-command-notice\.b2d-slots\{[^}]*height:var\(--slot-h\)/);
});

test('HUD notifications, container, journal and settings share the local instrument surface and keyboard focus',()=>{
 const roots=hud.slice(0,hud.indexOf('--r7-face:'));
 for(const selector of ['#inv','#journal','#settings2d','#toasts','.loot-layer']){
   assert.ok(roots.includes(selector),selector+' needs the shared HUD variables');
 }
 assert.match(hud,/#toasts \.toast\{[^}]*background:var\(--r7-face\)/);
 for(const name of ['loot.css','settings.css','panels.css','combat.css','hud.css']){
   const sheet=read(name);
   assert.match(sheet,/:focus-visible[^{]*\{[^}]*outline:var\(--r7-ring\)/,name);
   for(const ref of sheet.matchAll(/var\(--r7-(key|ring|pressed|primary)\)/g)){
     assert.ok(token(hud,ref[1]),name+' missing shared '+ref[1]);
   }
 }
 assert.match(read('loot.css'),/\.loot-panel \.loot-all\{[^}]*background:var\(--r7-primary\)/);
});

test('MaskLink keeps one navigation row at 960px and a separate mobile inspector',()=>{
 const compactDesktop=panels.match(/@media\(min-width:901px\) and \(max-width:1160px\)\{([\s\S]*?)\n\}/)?.[1];
 assert.match(compactDesktop,/#inv \.inv-nav\{display:grid\}/);
 assert.match(panels,/#inv \.baggrid \.bcell__name\{[^}]*overflow-wrap:normal/);
 assert.match(panels,/@media\(min-width:901px\)\{\s*#inv \.inv-sheet \.dr-loadout:has\(>\.dr-grid\)\{grid-template-columns:/);
 assert.match(panels,/\[data-inspect="drone"\] \.dr-loadout>:not\(\.dr-lower\)\{display:none\}/);
});
