import tree from '../../assets/data/talent-tree-preview.json' with {type:'json'};
const nodes=new Map(tree.ranks.flatMap(r=>r.nodes.map(n=>[n.id,n])));
export function talentEffect(unit,id){const n=nodes.get(id);return unit?.talents?.includes(id)&&n&&!n.reserved?n.effect||{}:{};}
export function talentIds(progression){return (progression?.talentChoices||[]).map(c=>c.id);}
export function talentCheckBonus(ids,attr,context){return Math.max(0,...ids.map(id=>{const b=talentEffect({talents:ids},id).checkBonus;return b?.attr===attr&&(b.context===context||b.context==='outOfCombat'&&context!=='combat')?b.value:0;}));}
export function consumableHealing(unit,amount){return Math.ceil(amount*(talentEffect(unit,'sanitary').consumableHealMultiplier||1));}
export function talentTradeRates(ids){const u={talents:ids};const es=['local_rate','contract','supply'].map(id=>talentEffect(u,id));return {buyDiscount:Math.max(0,...es.map(e=>e.buyDiscount||0)),sellBonus:Math.max(0,...es.map(e=>e.sellBonus||0))};}
export function talentTradePrice(ids,base,side){const r=talentTradeRates(ids);return Math.max(0,side==='sell'?Math.floor(base*(1+r.sellBonus)+1e-8):Math.ceil(base*(1-r.buyDiscount)-1e-8));}
export function talentAttackCost(unit,base){const e=talentEffect(unit,'waiting');return e.stillAttackDiscount&&unit.previousTurnStill&&!unit.attackedThisTurn&&(unit.waitingUses||0)<e.maxUsesPerBattle?Math.max(e.minAp,base-e.stillAttackDiscount):base;}
export function droneTalentCost(ids,ap){const e=nodes.get('drone2')?.effect;return ids.includes('drone2')&&e&&ap>0?Math.max(e.minAp,ap-e.droneApDiscount):ap;}
export function droneTalentCooldown(ids,cd,once=false){const e=nodes.get('drone1')?.effect;return ids.includes('drone1')&&e&&!once&&cd>0?Math.max(e.minCooldown,cd-e.droneCooldownReduction):cd;}
