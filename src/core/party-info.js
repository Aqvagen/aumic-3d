import { normalizeKnowledge } from './knowledge.js';
const PREFIXES = ['found:', 'read:', 'loc:'], isScoped = (key) => PREFIXES.some((p) => key.startsWith(p));

function ids(value) {
  if (Array.isArray(value)) return value.filter((id) => typeof id === 'string' && id);
  if (value instanceof Set) return [...value].filter((id) => typeof id === 'string' && id);
  if (value && typeof value === 'object') return Object.keys(value).filter((id) => value[id]);
  return [];
}
function cleanFlags(flags) {
  const out = {};
  if (!flags || typeof flags !== 'object') return out;
  for (const [key, value] of Object.entries(flags)) if (value && isScoped(key)) out[key] = true;
  return out;
}
function normalize(knowledge,registry) {
  return registry===undefined?normalizeKnowledge(knowledge):normalizeKnowledge(knowledge,registry);
}
function record(value, registry) {
  const src = value && typeof value === 'object' ? value : {};
  const flags = 'knowledge' in src ? src.flags : src;
  return { knowledge: normalize('knowledge' in src ? src.knowledge : {}, registry), flags: cleanFlags(flags) };
}
function pushUnique(target, seen, list) {
  for (const id of list) if (id && !seen.has(id)) { seen.add(id); target.push(id); }
}
export function mergePartyInfo(records = [], registry) {
  const found = [], order = [], read = [], flags = {};
  const seenFound = new Set(), seenOrder = new Set(), seenRead = new Set();
  for (const item of records || []) {
    const rec = record(item, registry), k = rec.knowledge;
    pushUnique(found, seenFound, ids(k.found));
    pushUnique(order, seenOrder, [...k.order, ...ids(k.found)]);
    pushUnique(read, seenRead, ids(k.read));
    Object.assign(flags, rec.flags);
  }
  return { knowledge: normalize({ found, order, read }, registry), flags: cleanFlags(flags) };
}
function cloneLedger(value) { return Object.fromEntries(ids(value).map(id=>[id,true])); }
function ledger(list) { return Object.fromEntries(list.map((id) => [id, true])); }
function memberIds(state) {
  const out = [], seen = new Set(), add = (id) => { if (id && !seen.has(id)) { seen.add(id); out.push(id); } };
  for (const group of state?.groups || []) for (const id of group.members || []) add(id);
  add(state?.activeMember);
  for (const id of Object.keys(state?.participants || {})) add(id);
  return out;
}
function activeGroup(state, member) {
  const groups = state?.groups || [];
  return groups.find((group) => (group.members || []).includes(member)) || groups.find((group) => group.id === member) || null;
}
export function reconcilePartyInfo(raw, previous, next, live, registry) {
  const liveRecord = record(live, registry);
  if (!raw) {
    const byMember = {};
    for (const id of memberIds(next)) byMember[id] = record(liveRecord, registry);
    return { byMember, notifiedFound: ledger(ids(liveRecord.knowledge.found)), notifiedRead: ledger(ids(liveRecord.knowledge.read)) };
  }
  const working = {};
  for (const [id, value] of Object.entries(raw.byMember || {})) working[id] = record(value, registry);
  const notifiedFound = cloneLedger(raw.notifiedFound), notifiedRead = cloneLedger(raw.notifiedRead);
  const mergeInto = (id, extra) => { working[id] = mergePartyInfo([working[id] || record(null, registry), extra], registry); };
  const liveGroup = previous ? activeGroup(previous, previous.activeMember) : activeGroup(next, next.activeMember);
  for (const id of liveGroup?.members || []) mergeInto(id, liveRecord);
  const inherited = (previous?.groups || []).map((group) => ({
    ids: group.members || [],
    rec: mergePartyInfo((group.members || []).map((id) => working[id]).filter(Boolean), registry),
  }));
  const byMember = {};
  for (const group of next?.groups || []) {
    const members = group.members || [], set = new Set(members);
    const sources = members.map((id) => working[id]).filter(Boolean);
    for (const old of inherited) if (old.ids.some((id) => set.has(id))) sources.push(old.rec);
    const merged = mergePartyInfo(sources, registry);
    for (const id of members) byMember[id] = record(merged, registry);
  }
  for (const id of memberIds(next)) if (!byMember[id]) byMember[id] = record(working[id] || null, registry);
  return { byMember, notifiedFound, notifiedRead };
}
export function projectPartyCodexFlags(globalFlags, value) {
  const out = { ...(globalFlags || {}) };
  if (!value) return out;
  for (const key of Object.keys(out)) if (isScoped(key)) delete out[key];
  const flags = cleanFlags('knowledge' in value ? value.flags : value);
  for (const [key, flag] of Object.entries(flags)) out[key] = flag;
  return out;
}
