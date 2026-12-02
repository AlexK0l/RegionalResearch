// Fixed experimental cohort, never a production selection policy.
// Uses only trusted prior counts to make the large-fleet question
// measurable. Both algorithms receive the EXACT same selected plan.
import {validateSabyExportPilot} from "./sabyExportPilot.js";
import {SABY_SIZE_POLICY,SABY_SIZE_ORDER} from "./sabyFleetAcceptance.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_SIZE_"+c);};
export function describeSabySizePilot(plan){
  const p=validateSabyExportPilot(plan),c=p.cohort;
  need(c.size_policy===SABY_SIZE_POLICY,"POLICY");
  const selected=Object.fromEntries(SABY_SIZE_ORDER.map(k=>[k,0]));
  for(const e of c.selected)selected[e.size_band]++;
  const big=selected.large+selected.medium;
  return {region:c.region,checkpoint:c.source_checkpoint,companies:c.selected.length,
    available:c.size_available,selected,known_20_plus:big,known_100_plus:selected.large,
    known_count_sum:c.selected.reduce((n,e)=>n+(e.size_count??0),0),
    distinct_positive_bands:["small","medium","large"].filter(k=>selected[k]>0).length,
    unknown_or_zero_truck_controls:selected.no_trusted_card+selected.fleet_review+selected.fleet_missing+selected.zero_control,
    suitable:c.selected.length===30&&big>=3&&c.selected.length-big>=3&&
      selected.small>=1&&selected.no_trusted_card+selected.fleet_review+selected.fleet_missing+selected.zero_control>=1};
}
// Deterministic selection before any browser access. Prefer diversity of
// verified positive sizes and then more large/medium controls, not prior
// successful exports. Never discard unknown controls to maximize speed.
export function chooseSabySizePilot(plans){
  need(Array.isArray(plans)&&plans.length<=12,"INPUT");
  const entries=plans.map(plan=>({plan,description:describeSabySizePilot(plan)}));
  need(new Set(entries.map(e=>e.description.region)).size===entries.length,"DUPLICATE_REGION");
  const ranked=entries.filter(e=>e.description.suitable).sort((a,b)=>
    b.description.distinct_positive_bands-a.description.distinct_positive_bands||
    b.description.known_100_plus-a.description.known_100_plus||
    b.description.known_20_plus-a.description.known_20_plus||
    a.description.region.localeCompare(b.description.region,"ru"));
  return {plan:ranked[0]?.plan??null,regions:entries.map(e=>e.description)};
}
