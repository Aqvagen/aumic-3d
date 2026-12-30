import { codexStatus } from '../core/codex-visibility.js';

// Return only the current article's direct, explicitly linked public neighbors.
// A relationship may be authored in either direction; duplicate/self links vanish.
// No title or ID of a locked, undiscovered, draft or unrelated article is returned.
export function projectCodexNeighborhood(entries, state, currentId) {
  const entry=entries?.[currentId];
  const open=(id)=>['new','read'].includes(codexStatus(entries?.[id],id,state));
  if(!entry||!open(currentId))return [];
  const direct=Array.isArray(entry.related)?entry.related:[];
  const incoming=Object.keys(entries).sort().filter(id=>
    Array.isArray(entries[id]?.related)&&entries[id].related.includes(currentId));
  const ids=[...new Set([...direct,...incoming])];
  return ids.filter(id=>typeof id==='string'&&id!==currentId&&open(id))
    .map(id=>({id,title:entries[id].title}));
}
