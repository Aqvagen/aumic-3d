// Capture only actual existing, on-screen actors and clear peace observers.
// The caller supplies world/camera predicates; no tactical sight radius changes.
export function captureEntryObservations(placements,observers,{nodeFor,visible,position,lineVisible}){
  const valid=p=>Number.isFinite(p?.x)&&Number.isFinite(p?.z);
  return (placements||[]).flatMap(target=>{
    const node=nodeFor(target);if(!node||!visible(node,target))return [];
    const at=position(node);if(!valid(at))return [];
    const seen=(observers||[]).filter(o=>valid(o.position)&&lineVisible(o.position,at))
      .map(o=>({id:o.id,position:{x:o.position.x,z:o.position.z}}));
    return seen.length?[{id:target.id,position:{x:at.x,z:at.z},observers:seen}]:[];
  });
}
