import {ATTR_KEYS} from './attributes.js';
// Campaign HP: flat base + BODY + greatest effective attribute + level.
export function maxHeroHp(attrs,hero={},level=1) {
  const attrDefault=Number.isFinite(hero.attrDefault)?hero.attrDefault:2;
  const value=key=>Math.max(1,Number.isFinite(attrs?.[key])?attrs[key]:attrDefault);
  const coefficient=(key,fallback)=>Number.isFinite(hero[key])&&hero[key]>=0?hero[key]:fallback;
  const lv=Number.isFinite(level)?Math.max(1,Math.floor(level)):1;
  return Math.max(1,Math.round(coefficient('hpBase',14)+value('body')*coefficient('hpPerBody',4)+Math.max(...ATTR_KEYS.map(value))*coefficient('hpPerHighest',2)+(lv-1)*coefficient('hpPerLevel',1)));
}
// Recompute the derived cap. Migration preserves health fraction; increasing the cap
// keeps existing wounds (a downed actor is never revived by a cap change).
export function syncHeroHealth(p,hero,mode='wounds'){
  const max=maxHeroHp(p.attrs,hero,p.level), old=p.hpMax??p.maxHp;
  const hp=p.hp;
  p.maxHp=p.hpMax=max;
  if(!Number.isFinite(hp)){p.hp=max;return max;}
  if(hp<=0){p.hp=0;return max;}
  if(Number.isFinite(old)&&old>0&&old!==max){
    p.hp=mode==='ratio'?Math.max(1,Math.round(hp*max/old)):Math.max(1,hp+max-old);
  }
  p.hp=Math.min(max,Math.max(0,p.hp));return max;
}
