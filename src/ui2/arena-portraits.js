const FACE_BY_ID=Object.freeze({
  loc_arena_ares_unit_1:'arena-crimson',loc_arena_ares_unit_2:'arena-crimson',
  loc_arena_ares_unit_3:'arena-crimson',loc_arena_ares_unit_4:'arena-crimson',
  loc_arena_builds_01_mark:'arena-helios',loc_arena_builds_02_control:'arena-neon',
  loc_arena_builds_03_guard:'arena-aegis',loc_arena_builds_04_support:'arena-helios'
});
export function arenaPortraitFace(u){return typeof u?.id==='string'&&Object.hasOwn(FACE_BY_ID,u.id)?FACE_BY_ID[u.id]:null;}
