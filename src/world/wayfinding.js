import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { t } from '../i18n.js';
import {fitArrivalTitle,stampOpening} from './wayfinding-type.js';
import TEXTURES from '../../assets/data/textures.json' with { type: 'json' };

const F = TEXTURES.fabrics, S = F.wayfinding;
const INWARD = { n:[0,1], s:[0,-1], w:[1,0], e:[-1,0] };
const PASSAGES = new Set(['door','lift','airlock']);
const W = 512, H = 128, PAD = 6;

// В игре ensureExits уже разрешил обе стороны. Названия и разрешение
// обозначить переход даёт только авторская запись, никогда сам граф.
export function linkedSignage(room, exits) {
  return (room.signage || []).filter(s => s && exits.some(l =>
    l.fromRoom === room.id && l.from === s.door && l.toRoom === s.destination &&
    l.toRoom && PASSAGES.has(l.kind) && !l.hidden && !l.secret));
}

function footprint(object) {
  if (!object?.position || PASSAGES.has(object.type) || !(object.w > 0 && object.d > 0)) return null;
  const a = object.rotation || 0, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  return { x:object.position.x, z:object.position.z,
    hx:(object.w*c + object.d*s)/2, hz:(object.d*c + object.w*s)/2 };
}

function corners(sign) {
  const { x,z,width,depth,towardX } = sign.floor;
  return { x,z,hx:(towardX ? depth : width)/2,hz:(towardX ? width : depth)/2 };
}

// Полоса всегда центрирована на проходе. При тесном соседстве ограничиваем
// ширину со стороны помехи, не поворачиваем стрелку от оси проёма.
function freeWidth(sign, box) {
  const f = sign.floor, alongX = !f.towardX;
  const gapX = Math.abs(f.x-box.x) - box.hx - S.gapM;
  const gapZ = Math.abs(f.z-box.z) - box.hz - S.gapM;
  if ((alongX ? gapZ : gapX) >= f.depth/2) return f.width;
  return Math.min(f.width, 2 * (alongX ? gapX : gapZ));
}

export function planWayfinding(room, geo, doorSpecs, thickness = F.wall.thicknessM) {
  const result = [], seen = new Set();
  const furniture = (room.objects || []).map(footprint).filter(Boolean);
  for (const sign of room.signage || []) {
    if (!sign?.label || !sign.destination || sign.hidden || sign.secret || seen.has(sign.door)) continue;
    const door = doorSpecs.find(d => d.tag === sign.door);
    if (!door || door.interior || !Object.hasOwn(INWARD,door.side) ||
        door.object?.hidden || door.object?.secret || !t(sign.label)) continue;
    const [nx,nz] = INWARD[door.side], alongX = door.axis === 'x';
    const x = geo.cx + (alongX ? door.along : door.fixed);
    const z = geo.cz + (alongX ? door.fixed : door.along);
    const span = alongX ? geo.w : geo.d, reach = alongX ? geo.d : geo.w;
    const margin = thickness/2 + S.gapM;
    let width = Math.min(S.widthM, span - 2*(Math.abs(door.along) + margin));
    for (const other of doorSpecs) {
      if (other !== door && !other.interior && other.side === door.side)
        width = Math.min(width, Math.abs(other.along-door.along) - S.gapM);
    }
    const height = Math.min(S.plateHeightM, geo.h - door.height - 2*S.gapM);
    const depth = Math.min(S.stencilDepthM, (reach - 2*margin - S.gapM)/2);
    if (!(width > 0 && height > 0 && depth > 0)) continue;
    const lift = door.object?.type === 'lift';
    const face = Math.max(thickness/2, lift ? (door.object.d || 0)/2 : 0) + S.surfaceGapM;
    const inset = Math.min(reach/2 - depth/2 - S.gapM/2,
      Math.max(face + depth/2 + S.gapM, Math.min(S.insetM, reach/4)));
    const yaw = Math.atan2(nx,nz);
    const p = { door:sign.door, destination:sign.destination, side:door.side, lift,
      label:sign.label, short:sign.short || sign.label, subtitle:sign.subtitle || '',
      module:room.module, width, height,
      wall:{ x:x+nx*face, z:z+nz*face, yaw,
        y:Math.min(geo.h - height/2 - S.gapM, door.height + height/2 + 2*S.gapM) },
      floor:{ x:x+nx*inset, z:z+nz*inset, y:S.deckM, yaw, towardX:-nx, towardZ:-nz, width, depth }
    };
    if (room.id === 'loc_main' && sign.mark === 'corridor') {
      // Между стойками R7 над световой щелью. Напольный трафарет
      // укладывается на посадочную площадку, не выходит на боковые швы.
      p.mark = sign.mark;
      p.width = Math.min(width,2.04);
      p.height = Math.min(height,.406);
      p.wall.y = Math.min(geo.h-p.height/2-S.gapM,door.height+.49);
      p.floor.width = Math.min(width,1.74);
      p.floor.depth = Math.min(depth,.72);
    }
    // The real return hatch hood occupies the full header height. Put only
    // its existing wall plate beside the hood on the same north bulkhead;
    // leave the deck arrow, destination and cutaway binding on the doorway.
    if (room.id==='loc_corridor' && sign.door==='corridor_door' && door.side==='n')
      p.wall.x += 2.4;
    // Arrival paint marking stays inside the portal approach, not a giant deck banner.
    if (room.module==='arrival' && p.mark!=='corridor') {
      p.floor.width=Math.min(p.floor.width,1.9);
      p.floor.depth=Math.min(p.floor.depth,.76);
    }
    for (const box of furniture) {
      const space = freeWidth(p,box);
      if (space >= door.width) p.floor.width = space;
    }
    result.push(p);
    seen.add(sign.door);
  }
  // За углом встречаются перпендикулярные трафареты. Уступает сторона,
  // где после подрезки останется больше места под надпись.
  for (let i=0;i<result.length;i++) for (let j=0;j<i;j++) {
    const a = result[i], b = result[j];
    const aw = freeWidth(a,corners(b)), bw = freeWidth(b,corners(a));
    if (aw >= a.floor.width || bw >= b.floor.width) continue;
    if (aw >= bw && aw > 0) a.floor.width = aw;
    else if (bw > 0) b.floor.width = bw;
  }
  return result;
}

const font = (ctx,px) => { ctx.font = 'bold ' + px + 'px "Bahnschrift", "Arial", sans-serif'; };
function line(ctx, text, x, y, max, size, color, outline = false) {
  font(ctx,size);
  const width = ctx.measureText(text).width;
  if (width > max) font(ctx,Math.max(16, Math.floor(size * max / width)));
  if (outline) {
    ctx.strokeStyle = '#10191e';
    ctx.lineWidth = 6;
    ctx.strokeText(text,x,y,max);
  }
  ctx.fillStyle = color;
  ctx.fillText(text,x,y,max);
}
function titleLines(ctx, label, max) {
  font(ctx,30);
  if (ctx.measureText(label).width <= max) return [label];
  const words = label.split(/\s+/);
  let best = [label], weight = Infinity;
  for (let i=1;i<words.length;i++) {
    const pair = [words.slice(0,i).join(' '),words.slice(i).join(' ')];
    const width = Math.max(...pair.map(s => ctx.measureText(s).width));
    if (width < weight) { weight = width; best = pair; }
  }
  return best;
}

// Одна печатная форма для вставок в перемычки зала. Размер печати
// задаёт профиль, а назначение берём из данных конкретного проёма.
// R-7 Arrival only: physical enamel/ink on the existing portal lintels.
// The codes are abbreviations of the existing sign functions/destination, not
// new locations or route data. Other station modules keep their current signs.
const PANEL_INK='#d2b58c', BRASS='#b48a4e', MED='#96a99e', PLATE='#202522';
const ARRIVAL_CODES=Object.freeze({
 registry:'REG',exam:'MED',assignment:'ADM',corridor:'COR',
 loc_main:'ARR',loc_corridor:'COR',loc_baggage_terminal:'BAG',
 loc_medbay:'MED',loc_security_post:'SEC',loc_cargo_warehouse:'CAR',
 loc_dock_technical:'DCK',loc_korda_service:'SVC',loc_cocoon_hub:'COC'
});
export function arrivalSignCode(sign){
 return ARRIVAL_CODES[sign.mark]||ARRIVAL_CODES[sign.destination]||'ARR';
}
function isArrivalSign(sign){return sign.module==='arrival'||sign.mark==='corridor';}
function printArrivalMark(ctx,sign,y) {
  const accent = sign.mark==='exam'||sign.destination==='loc_medbay' ? MED : BRASS;
  const label=(t(sign.purpose || sign.label)||t(sign.label)||'').toUpperCase();
  const secondary=(t(sign.purpose ? sign.label : sign.subtitle || '')||'').toUpperCase();
  const sub=secondary&&secondary!==label?secondary:'';
  const code=arrivalSignCode(sign);
  ctx.save();ctx.translate(0,y);
  ctx.fillStyle=PLATE;ctx.fillRect(PAD,PAD,W-2*PAD,H-2*PAD);
  // Thin inset edge, rivet relief and serial strip; no backlit icon blocks.
  ctx.fillStyle='#535347';ctx.fillRect(13,12,486,2);
  ctx.fillStyle='#111613';ctx.fillRect(13,114,486,3);
  ctx.fillStyle=accent;ctx.fillRect(16,25,3,78);
  ctx.fillStyle='#69634f';ctx.fillRect(96,24,1,80);
  for(const x of [22,484])for(const by of [18,108]){
    ctx.fillStyle='#101613';ctx.fillRect(x,by,5,5);
    ctx.fillStyle='#655c46';ctx.fillRect(x+1,by+1,3,1);
  }
  const station=fitArrivalTitle(ctx,t('nav.station'),55,36,65,{maxHeight:29,ideal:21,maxLines:1,align:'center',color:accent});
  const functionCode=fitArrivalTitle(ctx,code,55,69,65,{maxHeight:31,ideal:23,maxLines:1,align:'center',color:PANEL_INK});
  ctx.fillStyle=accent;
  ctx.fillRect(33,91,44,2);
  const title=fitArrivalTitle(ctx,label,112,sub?55:64,383,{maxHeight:sub?70:80,ideal:48,color:PANEL_INK});
  const subtitle=sub?fitArrivalTitle(ctx,sub,112,103,380,{maxHeight:18,ideal:14,maxLines:1,color:accent}):null;
  ctx.restore();
  return {code,station,functionCode,title,subtitle};
}
function printArrivalFloor(ctx,sign,y){
  const label=(t(sign.short)||t(sign.label)).toUpperCase();
  const x=W+W/2;
  // Two narrow, painted chevrons inside the first half of the same linked
  // door-approach plane. Their old UV orientation still points toward the door.
  ctx.save();
  ctx.strokeStyle=BRASS;ctx.lineWidth=8;ctx.lineJoin='miter';ctx.lineCap='square';
  for(const dy of [0,21]){
    ctx.beginPath();ctx.moveTo(x-36,y+29+dy);ctx.lineTo(x,y+11+dy);ctx.lineTo(x+36,y+29+dy);ctx.stroke();
  }
  // Secondary short label is displayed only if cutaway hides the wall plate.
  const title=fitArrivalTitle(ctx,label,x,y+95,405,{maxHeight:49,ideal:39,maxLines:1,align:'center',color:PANEL_INK});
  ctx.restore();
  return title;
}
function arrivalInk(THREE,map) {
  // Matte enamel responds to room lighting. A very dim warm print-map lift
  // avoids losing lettering under the existing lintel shadows; no neon, no
  // specular deck graphic or unlit white text.
  return new THREE.MeshStandardMaterial({map,roughness:.94,metalness:.035,
    emissive:0x2a2824,emissiveMap:map,alphaTest:.35});
}

export function arrivalMarkMaterial(THREE,opening) {
  const canvas=document.createElement('canvas');
  canvas.width=2*W;canvas.height=2*H;
  const ctx=canvas.getContext('2d');
  ctx.scale(2,2);
  // Вкладная полоса передней кассеты. Матовый пигмент, крупный шифр
  // поста слева. Торцевой крепёж и замки находятся на реальном профиле.
  const accent=opening.mark==='exam'?'#86c4c0':opening.mark==='registry'?'#dfa552':'#91adba';
  const legend=t(opening.purpose||opening.label)||t(opening.label);
  const secondary=opening.purpose?t(opening.label):'';
  const sub=secondary&&secondary!==legend;
  ctx.fillStyle='#141d20';ctx.fillRect(0,0,W,H);
  ctx.fillStyle='#243034';ctx.fillRect(0,0,78,H);
  ctx.fillStyle=accent;
  ctx.fillRect(7,18,7,92);
  ctx.fillRect(25,61,42,4);
  fitArrivalTitle(ctx,t('nav.station'),46,39,49,{maxHeight:27,ideal:18,maxLines:1,align:'center',color:accent});
  stampOpening(ctx,arrivalSignCode(opening),46,86,54,33,'#c1ba9c');
  stampOpening(ctx,legend,292,sub?50:63,403,sub?75:99,'#d6c49f');
  if(sub)fitArrivalTitle(ctx,secondary,292,100,396,{maxHeight:23,ideal:18,maxLines:1,align:'center',color:accent});
  const map=new THREE.CanvasTexture(canvas);
  map.colorSpace=THREE.SRGBColorSpace;
  map.anisotropy=Math.max(4,F.anisotropy);
  // The face is opaque enamel; alpha testing fine strokes at distance
  // is unnecessary. Use the same mip chain for reflected and ambient light.
  return new THREE.MeshStandardMaterial({map,roughness:.97,metalness:.025,
    emissive:0x33312b,emissiveMap:map});
}

export function paintAtlas(ctx,plan) {
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const arrivalLayouts=[];
  plan.forEach((s,i) => {
    const y = i*H, style = S.styles[s.module] || S.styles.arrival;
    const label = t(s.label).toUpperCase(), short = (t(s.short) || label).toUpperCase();
    if (isArrivalSign(s)) {
      arrivalLayouts.push({row:i,door:s.door,destination:s.destination,
        panel:printArrivalMark(ctx,s,y),floor:printArrivalFloor(ctx,s,y)});
      return;
    }
    const module = t('module.' + s.module), sub = t(s.subtitle);
    const header = [t('nav.station'),module?.toUpperCase()].filter(Boolean).join('   /   ');
    // Печатная панель с маркировкой модуля и отдельной строкой назначения.
    ctx.textAlign = 'left';
    ctx.fillStyle = style.panel;
    ctx.fillRect(PAD,y+PAD,W-2*PAD,H-2*PAD);
    ctx.fillStyle = style.band;
    ctx.fillRect(7,y+7,10,114);
    ctx.fillRect(28,y+32,454,1);
    ctx.fillRect(491,y+15,8,8);
    ctx.fillRect(491,y+105,8,8);
    line(ctx,header,30,y+20,450,18,style.band);
    const lines = titleLines(ctx,label,452);
    lines.forEach((text,j) => line(ctx,text,29,y+(lines.length===1 ? (sub?64:75) : 49+28*j),
      452,lines.length===1?44:27,style.ink));
    if (sub) line(ctx,sub,30,y+106,450,21,style.band);

    // Две независимые половины одной ячейки. Верх — стрелка к порогу,
    // низ — надпись, которую можно развернуть, не меняя направление стрелки.
    ctx.textAlign = 'center';
    const cx = W + W/2;
    ctx.strokeStyle = '#10191e';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(cx,y+10);
    for (const [dx,dy] of [[55,39],[21,39],[21,55],[-21,55],[-21,39],[-55,39]])
      ctx.lineTo(cx+dx,y+dy);
    ctx.closePath();
    ctx.stroke();
    ctx.fillStyle = '#f1c078';
    ctx.fill();
    for (const dx of [-1,1]) {
      ctx.fillStyle = '#15212b';
      ctx.fillRect(cx+dx*143-78,y+29,156,13);
      ctx.fillStyle = style.band;
      ctx.fillRect(cx+dx*143-75,y+32,150,7);
    }
    line(ctx,short,cx,y+94,466,46,style.ink,true);
  });
  return arrivalLayouts;
}

export function addWayfindingMesh(group, room, geo, doorSpecs, thickness, THREE) {
  const plan = planWayfinding(room,geo,doorSpecs,thickness);
  if (!plan.length || !globalThis.document?.createElement) return null;
  const canvas = document.createElement('canvas');
  canvas.width = W*2;
  canvas.height = 2**Math.ceil(Math.log2(plan.length*H));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  paintAtlas(ctx,plan);
  const geometries = [];
  function quad(width,height,pose,row,floorPart) {
    const g = new THREE.PlaneGeometry(width,height);
    const uv = g.getAttribute('uv');
    const x = floorPart ? W + PAD : PAD;
    const y = row*H + (floorPart === 2 ? H/2 + 1 : PAD);
    const end = row*H + (floorPart === 1 ? H/2 - 1 : H - PAD);
    for (let i=0;i<uv.count;i++) {
      uv.setXY(i,(x+uv.getX(i)*(W-2*PAD))/canvas.width,1-(end-uv.getY(i)*(end-y))/canvas.height);
    }
    if (floorPart) g.rotateX(-Math.PI/2).translate(0,0,(floorPart === 1 ? -1 : 1)*height/2);
    g.rotateY(pose.yaw).translate(pose.x,pose.y,pose.z);
    geometries.push(g);
  }
  plan.forEach((p,i) => {
    quad(p.width,p.height,p.wall,i,0);
    quad(p.floor.width,p.floor.depth/2,p.floor,i,1);
    quad(p.floor.width,p.floor.depth/2,p.floor,i,2);
  });
  const geom = mergeGeometries(geometries,false);
  geometries.forEach(g => g.dispose());
  if (!geom) return null;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = F.anisotropy;
  const mat = plan.every(isArrivalSign) ? arrivalInk(THREE,tex)
    : new THREE.MeshBasicMaterial({ map:tex, transparent:true, alphaTest:.12, depthWrite:false, toneMapped:false });
  Object.assign(mat,{polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1});
  const mesh = new THREE.Mesh(geom,mat);
  mesh.name = 'wayfinding';
  mesh.userData = { noPick:true, noMerge:true, wayfinding:plan };
  mesh.castShadow = mesh.receiveShadow = false;
  mesh.raycast = () => {};
  group.add(mesh);
  return mesh;
}

// Порядок в общей геометрии — табличка, стрелка, текст. Привязка после
// mountR7Slice и готовности GLB лифта, когда известна реальная лицевая плоскость.
export function bindDoorSign(mesh, tag, box, landingY) {
  const plan = mesh?.userData.wayfinding;
  const i = plan?.findIndex(p => p.door === tag) ?? -1;
  if (i < 0) return null;
  const p = plan[i], f = p.floor;
  const { index, attributes:{position,uv} } = mesh.geometry;
  const axis = f.towardX ? 'x' : 'z', dir = f.towardX || f.towardZ;
  if (p.lift || Number.isFinite(landingY)) {
    const face = (dir > 0 ? box.min : box.max)[axis] - dir*S.surfaceGapM;
    const shift = face - p.wall[axis];
    const offset = -dir * Math.max(0, f.depth/2 + S.gapM - (face-f[axis])*dir);
    const rise = Math.max(0,(landingY ?? 0) + S.surfaceGapM - f.y);
    for (let j=0;j<12;j++) {
      const v = i*12+j, delta = j < 4 ? shift : offset;
      position.setXYZ(v,position.getX(v)+(axis==='x'?delta:0),
        position.getY(v)+(j<4?0:rise),position.getZ(v)+(axis==='z'?delta:0));
    }
    p.wall[axis] = face;
    f[axis] += offset;
    f.y += rise;
    position.needsUpdate = true;
    mesh.geometry.boundingSphere = mesh.geometry.boundingBox = null;
  }

  const start = i*18;
  const wall = index.array.slice(start,start+6);
  const channel=p.mark==='corridor' && mesh.getObjectByName('arrival-channel');
  if(channel)channel.position[axis]=p.wall[axis];
  // На открытом портале слово напечатано один раз, над дверью.
  // При срезе переносим его на палубу, не меняя ось стрелки.
  const floorUV = isArrivalSign(p) ? uv.array.slice(i*24+16,i*24+24) : null;
  function floorCaption(show,reverse) {
    for(let n=0;n<4;n++){
      const k=(reverse?3-n:n)*2;
      uv.setXY(i*12+8+n,floorUV[k],show?floorUV[k+1]:1);
    }
    uv.needsUpdate=true;
  }
  if(floorUV)floorCaption(false,false);
  let hidden = false, reversed = false;
  return (cut,camera,toward) => {
    const changed=hidden!==cut;
    if (hidden !== cut) {
      hidden = cut;
      if(channel)channel.visible=!cut;
      // Вырождаем только два треугольника стены. Порог остаётся читаемым.
      if (cut) index.array.fill(wall[0],start,start+6);
      else index.array.set(wall,start);
      index.needsUpdate = true;
    }
    const reverse = dir * (camera.isOrthographicCamera ? toward[axis] : camera.position[axis]-f[axis]) > 0;
    if(floorUV){
      if(changed || reverse!==reversed)floorCaption(cut,reverse);
      reversed=reverse;
      return;
    }
    if (reverse === reversed) return;
    reversed = reverse;
    // Поворот букв на 180°, без зеркалирования и без перерисовки атласа.
    for (let j=0;j<2;j++) {
      const a=i*12+8+j, b=i*12+11-j, x=uv.getX(a), y=uv.getY(a);
      uv.setXY(a,uv.getX(b),uv.getY(b));
      uv.setXY(b,x,y);
    }
    uv.needsUpdate = true;
  };
}
