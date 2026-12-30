import {DRONE_DATA} from '../core/drone-system.js';

// Inventory classification and compact pictograms, shared by bag and paper doll.
export function inventoryKind(it={}){
 if(it.quest)return 'other';
 if(it.use||it.kind==='med'||it.kind==='consumable'||/^grenade_|^stimulator$/.test(it.id||''))return 'consumable';
 return ['weapon','suit','layer','head','implant','belt','accessory','drone'].includes(it.kind)?it.kind:'other';
}
export const slotFilter=slot=>({handR:'weapon',handL:'weapon',body:'suit',accessory1:'accessory',accessory2:'accessory'})[slot]||slot;
export function chooseEquipSlot(it,gear={},preferred=null){
 if(it.kind==='weapon'||['handR','handL'].includes(it.slot))return ['handR','handL'].includes(preferred)?preferred:!gear.handR?'handR':!gear.handL?'handL':'handR';
 if(it.kind==='accessory'||it.slot==='accessory')return ['accessory1','accessory2'].includes(preferred)?preferred:!gear.accessory1?'accessory1':!gear.accessory2?'accessory2':'accessory1';
 return it.slot;
}
const shapes={weapon:'M5 12h14l3 3v3h-8l-2 6H9l2-6H5z M19 12v-2h10v5h-7',melee:'M7 25l14-18 5-2-1 6-14 17z M5 20l7 7',suit:'M10 7h4l2 4 2-4h4l5 7-4 4-2-3v13H11V15l-2 3-4-4z',layer:'M10 5h12l5 7-3 15H8L5 12z M9 13h14 M11 20h10',head:'M7 25v-9a9 9 0 0 1 18 0v9z M8 16h16v5H8',implant:'M10 10h12v12H10z M13 13h6v6h-6 M6 12h4m-4 8h4m12-8h4m-4 8h4 M12 6v4m8-4v4m-8 12v4m8-4v4',belt:'M4 12h24v8H4z M12 10h8v12h-8z',accessory:'M10 7h12l5 9-5 9H10l-5-9z M13 13h6v6h-6',drone:'M12 11h8l5 5-5 5h-8l-5-5z M7 13l-4-4m22 4 4-4M7 19l-4 4m22-4 4 4',consumable:'M8 7h16v19H8z M12 16h8m-4-4v8',grenade:'M12 5h8v5l4 4v9l-4 4h-8l-4-4v-9l4-4z M11 16h10m-10 5h10',other:'M8 5h12l6 6v16H8z M20 5v7h6 M12 17h10m-10 5h10'};
const itemIcons = new Map([
 ...Object.keys(DRONE_DATA.skills).map(id=>[id, 'assets/img/inventory/pilot-drone-skill.png']),
 ['cf_sting', 'assets/img/inventory/pilot-cf-kn1.png'],
 ['ir_lash', 'assets/img/inventory/pilot-cf-k24.png'],
 ['cf_glove', 'assets/img/inventory/pilot-cf-glove.png'],
 ['cf_vest', 'assets/img/inventory/pilot-cf-vest.png'],
 ['suit_evam4', 'assets/img/inventory/pilot-cf-evam4.png'],
 ['layer_foundation', 'assets/img/inventory/pilot-cf-l01.png'],
 ['head_cf9000', 'assets/img/inventory/pilot-cf-h9000.png'],
 ['implant_mr3', 'assets/img/inventory/pilot-cf-mr3.png'],
 ['acc_relay4', 'assets/img/inventory/pilot-cf-relay4.png'],
 ['acc_cf_t04', 'assets/img/inventory/pilot-cf-t04.png'],
 ['acc_service2', 'assets/img/inventory/pilot-cf-service2.png'],
 ['acc_monolith_a12', 'assets/img/inventory/pilot-vm-ka12.png'],
 ['layer_monolith', 'assets/img/inventory/pilot-vm-k12.png'],
 ['layer_maul', 'assets/img/inventory/pilot-vm-h16.png'],
 ['head_vmh08', 'assets/img/inventory/pilot-vm-h08.png'],
 ['belt_monolith', 'assets/img/inventory/pilot-vm-kb12.png'],
 ['acc_maul_a16', 'assets/img/inventory/pilot-vm-ha16.png'],
 ['pressure_line', 'assets/img/inventory/pilot-vm-molot.png'],
 ['arc_emitter', 'assets/img/inventory/pilot-vm-e08.png'],
 ['head_monolith', 'assets/img/inventory/pilot-vm-kh12.png'],
 ['head_maul', 'assets/img/inventory/pilot-vm-hh16.png'],
 ['implant_monolith', 'assets/img/inventory/pilot-vm-kn12.png'],
 ['implant_maul', 'assets/img/inventory/pilot-vm-hn16.png'],
 ['belt_maul', 'assets/img/inventory/pilot-vm-hb16.png'],
 ['acc_monolith_r12', 'assets/img/inventory/pilot-vm-kr12.png'],
 ['acc_maul_r16', 'assets/img/inventory/pilot-vm-hr16.png'],
 ['acc_ap_a6', 'assets/img/inventory/pilot-ares-apa6.png'],
 ['layer_ap6', 'assets/img/inventory/pilot-ares-ap6.png'],
 ['head_ap', 'assets/img/inventory/pilot-ares-aph6.png'],
 ['implant_ap', 'assets/img/inventory/pilot-ares-apn6.png'],
 ['belt_ap', 'assets/img/inventory/pilot-ares-apb6.png'],
 ['acc_ap_a7', 'assets/img/inventory/pilot-ares-apa7.png'],
 ['layer_bulwark', 'assets/img/inventory/pilot-ares-h9.png'],
 ['glasshot', 'assets/img/inventory/pilot-ares-rx23.png'],
 ['pulse_rifle', 'assets/img/inventory/pilot-ares-arx7.png'],
 ['scattergun', 'assets/img/inventory/pilot-ares-s6.png'],
 ['suppression_module', 'assets/img/inventory/pilot-ares-n17.png'],
 ['implant_k9', 'assets/img/inventory/pilot-ares-k9.png'],
 ['acc_a117', 'assets/img/inventory/pilot-ares-a117.png'],
 ['acc_pen4', 'assets/img/inventory/pilot-ares-pen4.png'],
 ['acc_los3', 'assets/img/inventory/pilot-ares-los3.png'],
 ['acc_kepler_a21', 'assets/img/inventory/pilot-po-a21.png'],
 ['head_kepler', 'assets/img/inventory/pilot-po-h21.png'],
 ['layer_kepler', 'assets/img/inventory/pilot-po-l21.png'],
 ['belt_kepler', 'assets/img/inventory/pilot-po-b21.png'],
 ['implant_kepler', 'assets/img/inventory/pilot-po-n21.png'],
 ['acc_kepler_r21', 'assets/img/inventory/pilot-po-r21.png'],
 ['acc_social4', 'assets/img/inventory/pilot-gt-social4.png'],
 ['acc_hemo3', 'assets/img/inventory/pilot-gtb-hemo3.png'],
 ['layer_flex', 'assets/img/inventory/pilot-gt-flex2.png'],
 ['layer_seal', 'assets/img/inventory/pilot-gtb-seal04.png'],
 ['head_flex', 'assets/img/inventory/pilot-gt-flexh2.png'],
 ['head_gtbr04', 'assets/img/inventory/pilot-gtb-r04.png'],
 ['implant_flex', 'assets/img/inventory/pilot-gt-flexn2.png'],
 ['implant_vita6', 'assets/img/inventory/pilot-gtb-vita6.png'],
 ['shock_needler', 'assets/img/inventory/pilot-gt-p9.png'],
 ['paralyzer', 'assets/img/inventory/pilot-gt-l15.png'],
 ['toxin_projector', 'assets/img/inventory/pilot-gt-bx14.png'],
 ['head_optic7', 'assets/img/inventory/pilot-gt-optic7.png'],
 ['belt_flex', 'assets/img/inventory/pilot-gt-flexb08.png'],
 ['belt_utility', 'assets/img/inventory/pilot-gt-b27.png'],
 ['acc_flex_a2', 'assets/img/inventory/pilot-gt-flexa2.png'],
 ['acc_flex_r2', 'assets/img/inventory/pilot-gt-flexr2.png'],
 ['acc_cq47', 'assets/img/inventory/pilot-gt-cq47.png'],
 ['implant_n42', 'assets/img/inventory/pilot-gtb-n42.png'],
 ['belt_medb4', 'assets/img/inventory/pilot-gtb-medb4.png'],
 ['belt_dose2', 'assets/img/inventory/pilot-gtb-dose2.png'],
 ['belt_gemini', 'assets/img/inventory/pilot-gtb-gemini.png'],
 ['acc_lv426', 'assets/img/inventory/pilot-gtb-lv426.png'],
 ['acc_phoenix', 'assets/img/inventory/pilot-gtb-phoenix.png'],
 ['acc_gtb_s3', 'assets/img/inventory/pilot-gtb-s3.png'],
 ['acc_e84', 'assets/img/inventory/pilot-hd-e84.png'],
 ['layer_lavoisier', 'assets/img/inventory/pilot-hd-l18.png'],
 ['head_lavoisier', 'assets/img/inventory/pilot-hd-lh18.png'],
 ['belt_lavoisier', 'assets/img/inventory/pilot-hd-lb18.png'],
 ['implant_lavoisier', 'assets/img/inventory/pilot-hd-ln18.png'],
 ['layer_th9', 'assets/img/inventory/pilot-hd-th9.png'],
 ['layer_faraday', 'assets/img/inventory/pilot-hd-m12.png'],
 ['acc_lavoisier_a18', 'assets/img/inventory/pilot-hd-la18.png'],
 ['acc_lavoisier_r18', 'assets/img/inventory/pilot-hd-lr18.png'],
 ['acc_hd_charge3', 'assets/img/inventory/pilot-hd-charge3.png'],
 ['thermal_projector', 'assets/img/inventory/pilot-hd-f451.png'],
 ['suit_transit', 'assets/img/inventory/pilot-st-l2.png'],
 ['layer_stp3', 'assets/img/inventory/pilot-st-p3.png'],
 ['head_stv3', 'assets/img/inventory/pilot-st-v3.png'],
 ['belt_stb8', 'assets/img/inventory/pilot-st-b8.png'],
 ['acc_st_e6', 'assets/img/inventory/pilot-st-e6.png'],
 ['implant_switch', 'assets/img/inventory/pilot-fp-0.png'],
 ['belt_salvager', 'assets/img/inventory/pilot-fp-w08.png'],
 ['acc_fp_k2', 'assets/img/inventory/pilot-fp-k2.png'],
 ['medkit', 'assets/img/inventory/pilot-medkit.png'],
 ['drone_base', 'assets/img/inventory/pilot-drone-base.png'],
 ['ak90sp', 'assets/img/inventory/pilot-ak90sp.png'],
 ['implant_nexus', 'assets/img/inventory/pilot-implant-nexus.png'],
 ['drone_advanced', 'assets/img/inventory/pilot-drone-advanced.png'],
 ['implant_homeostat', 'assets/img/inventory/pilot-implant-homeostat.png'],
 ['suit_goliath', 'assets/img/inventory/pilot-suit-goliath.png'],
 ['grenade_thermal', 'assets/img/inventory/pilot-grenade-thermal.png'],
 ['grenade_frag', 'assets/img/inventory/pilot-grenade-frag.png'],
 ['grenade_emp', 'assets/img/inventory/pilot-grenade-emp.png'],
 ['grenade_flash', 'assets/img/inventory/pilot-grenade-flash.png'],
 ['grenade_smoke', 'assets/img/inventory/pilot-grenade-smoke.png'],
 ['grenade_acid', 'assets/img/inventory/pilot-grenade-acid.png'],
 ['grenade_paralytic', 'assets/img/inventory/pilot-grenade-paralytic.png'],
 ['archive_lodge', 'assets/img/inventory/pilot-archive-lodge.png'],
 ['blackdrive', 'assets/img/inventory/pilot-blackdrive.png'],
 ['chips', 'assets/img/inventory/pilot-chips.png'],
 ['bo_tape', 'assets/img/inventory/pilot-bo-tape.png'],
 ['manifest', 'assets/img/inventory/pilot-manifest.png'],
 ['ledger_kov', 'assets/img/inventory/pilot-ledger-kov.png'],
 ['bio_suit', 'assets/img/inventory/pilot-bio-suit.png'],
 ['riot_vest', 'assets/img/inventory/pilot-riot-vest.png'],
 ['stimulator', 'assets/img/inventory/pilot-stimulator.png'],
 ['moss', 'assets/img/inventory/pilot-moss.png'],
 ['masklink', 'assets/img/inventory/pilot-masklink.png'],
 ['datashard', 'assets/img/inventory/pilot-datashard.png'],
 ['keycard2', 'assets/img/inventory/pilot-keycard2.png'],
 ['keycard3', 'assets/img/inventory/pilot-keycard3.png'],
]);

export function inventoryIconPath(id){return itemIcons.get(id);}

export function inventoryIcon(it={},spec){
 const src = inventoryIconPath(it.id);
 if (src) return '<img class="inv-pictogram" src="'+src+'" alt="" draggable="false">';
 return inventoryFallback(it,spec);
}
function inventoryFallback(it={},spec,cls='inv-pictogram'){
 const kind=inventoryKind(it);const type=kind==='weapon'&&spec?.band==='melee'?'melee':kind==='consumable'&&/^grenade_/.test(it.id||'')?'grenade':kind;
 return '<svg class="'+cls+'" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+(shapes[type]||shapes.other)+'"/></svg>';
}

// Only the inventory panel opts into deferred art. Merchant, loot, etc retain existing behavior.
export function deferredInventoryIcon(it={},spec){
 const src=inventoryIconPath(it.id);
 if(!src)return inventoryFallback(it,spec);
 return '<span class="inv-pictogram inv-art" data-inv-art="'+src+'" data-inv-art-state="pending" aria-hidden="true">'+inventoryFallback(it,spec,'inv-art__fallback')+'</span>';
}

// Display only differences between two authoritative equipment projections.
export function equipmentChanges(before,after,attributes){
 if(!after)return [];
 const changes=[];
 const compare=(kind,key,a,b)=>{
   if(Number.isFinite(a)&&Number.isFinite(b)&&a!==b)changes.push({kind,key,before:a,after:b});
 };
 compare('hp','hpMax',before.hpMax,after.hpMax);
 for(const [key,field] of [['defense','def'],['absorption','dr'],['initiative','initiative'],['ap','apMaxDelta']])compare('stat',key,before[field],after[field]);
 for(const key of new Set([...Object.keys(before.resistPct||{}),...Object.keys(after.resistPct||{})]))compare('resist',key,before.resistPct?.[key]??0,after.resistPct?.[key]??0);
 for(const key of attributes)compare('attr',key,before.attrs?.[key],after.attrs?.[key]);
 for(const key of new Set([...Object.keys(before.sets||{}),...Object.keys(after.sets||{})])){
   const a=before.sets?.[key],b=after.sets?.[key];
   compare('set',key,a?.count??0,b?.count??0);
   for(const threshold of new Set([...Object.keys(a?.thresholds||{}),...Object.keys(b?.thresholds||{})])){
     const was=!!a?.thresholds?.[threshold]?.active,now=!!b?.thresholds?.[threshold]?.active;
     if(was!==now)changes.push({kind:'bonus',key,threshold,before:was,after:now});
   }
 }
 return changes;
}
