// Presentation-only topic navigation. Keeps actual dialogue indices/conditions
// authoritative; no hidden option or group label leaks into the visible menu.
export function dialogueTopicLayout(choices, activeTopic=null) {
  const available=(choices||[]).filter(c=>c.enabled!==false);
  const groups=new Map();
  for(const c of available)if(c.topic?.id&&c.topic.label){
    const g=groups.get(c.topic.id)||{id:c.topic.id,label:c.topic.label,choices:[]};g.choices.push(c);groups.set(g.id,g);
  }
  if(activeTopic&&groups.has(activeTopic))return [...groups.get(activeTopic).choices.map(choice=>({kind:'choice',choice})),{kind:'back'}];
  const seen=new Set(),out=[];
  for(const c of available){
    const id=c.topic?.id,g=groups.get(id);
    if(!g||g.choices.length===1){out.push({kind:'choice',choice:c});continue;}
    if(seen.has(id))continue;seen.add(id);
    out.push({kind:'topic',id:g.id,label:g.label,picked:g.choices.every(c=>c.picked),seen:g.choices.filter(c=>c.picked).length,total:g.choices.length});
  }
  return out;
}

