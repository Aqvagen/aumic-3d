/* Named sources: no secret room is granted merely because its module exists. */
export const CAMP_MAP_SOURCES = Object.freeze({
  official_work: Object.freeze(['loc_main','loc_corridor','loc_baggage_terminal','loc_medbay','loc_cocoon_hub','loc_cocoon_workers','loc_cocoon_sector_z','loc_cocoon_dining','loc_cocoon_cantina','loc_heart_admin','loc_heart_comms']),
  workers_sketch: Object.freeze(['loc_cargo_warehouse','loc_dock_technical','loc_cocoon_hub','loc_cocoon_workers','loc_cocoon_water'])
});
export const isCampaignMapRoom = id => typeof id==='string' && id.startsWith('loc_') && !/^loc_(?:arena|test|undeground_test)(?:_|$)/.test(id);
