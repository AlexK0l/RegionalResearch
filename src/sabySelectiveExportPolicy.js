// Conservative scheduling policy, not inventory or completion evidence.
// The measured 2601-vehicle card consumed ~10 minutes and did not finish.
// Selective XLSX is a candidate route for expensive fleets; small or
// unknown fleets stay on the original serial card path. Never infer zero
// from a missing widget or treat a historical count as a fresh count.
import {sameSabyExportVerifiedOwner} from "./sabyExportOwnerRecovery.js";
import {verifiedSabyVehiclePartial,verifiedSabyVehicleFleet} from "./sabyVehicleInventory.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_SELECTIVE_"+c);};
const positive=n=>Number.isSafeInteger(n)&&n>=1&&n<=35000;
export const SABY_SELECTIVE_FLEET_POLICY="fresh_positive_large_fleet_v1";
export const SABY_SELECTIVE_LIMITS=Object.freeze({total:500,category:250,maxAgeMs:180000});
export function selectSabyLargeFleetRoute({owner,evidence=null,needsFleet,now=Date.now()}={}){
  need(sameSabyExportVerifiedOwner(owner,owner)&&typeof needsFleet==="boolean"&&
    Number.isSafeInteger(now)&&now>0,"INPUT");
  const verified=Date.parse(owner.verified_at);
  need(verified<=now&&now-verified<=SABY_SELECTIVE_LIMITS.maxAgeMs,"OWNER_AGE");
  let total=null,categories=[];
  if(evidence!==null){
    const at=Date.parse(evidence?.observed_at);
    need(evidence?.mode==="export_first_passive"&&sameSabyExportVerifiedOwner(owner,evidence.owner)&&
      evidence.owner.verified_at===owner.verified_at&&Number.isFinite(at)&&at>=verified&&at<=now&&
      now-at<=SABY_SELECTIVE_LIMITS.maxAgeMs,"EVIDENCE_OWNER");
    if(evidence.navigation_total!==null){
      need(positive(evidence.navigation_total),"TOTAL");
      total=evidence.navigation_total;
    }
    if(evidence.index!==null){
      const index=verifiedSabyVehiclePartial({status:"partial",announced_count:evidence.index?.count,
        categories:evidence.index?.categories,groups:[]});
      need(index&&total!==null&&index.announced_count===total,"INDEX");
      categories=index.categories.map(({category,count})=>({category,count}));
    }
  }
  let route="card",reason="fleet_not_requested";
  if(needsFleet){
    if(total===null)reason="fleet_size_unconfirmed";
    else if(total>=SABY_SELECTIVE_LIMITS.total){route="excel";reason="large_fleet_total";}
    else if(categories.some(g=>g.count>=SABY_SELECTIVE_LIMITS.category)){
      route="excel";reason="large_fleet_category";
    }else reason="below_large_fleet_threshold";
  }
  return {version:1,policy:SABY_SELECTIVE_FLEET_POLICY,route,reason,needs_fleet:needsFleet,
    navigation_total:total,categories,thresholds:{total:SABY_SELECTIVE_LIMITS.total,category:SABY_SELECTIVE_LIMITS.category},
    observed_at:evidence?.observed_at??null,inventory_verified:false,absence_verified:false};
}

// Excel-first, not Excel-for-every-company. Only a genuinely complete
// already-mounted strict inventory can avoid a Save. Unknown/partial
// model lists and an absent widget do not prove zero and stay XLSX.
export const SABY_WORKBOOK_VISIBLE_POLICY="workbook_first_visible_complete_v1";
export function selectSabyWorkbookVisibleRoute(args={}){
  const base=selectSabyLargeFleetRoute(args);
  const visible=verifiedSabyVehicleFleet(args.evidence?.visible_fleet);
  const matched=visible&&base.navigation_total===visible.count&&base.categories.length===visible.groups.length&&
    base.categories.every(g=>visible.groups.some(x=>x.category===g.category&&x.count===g.count));
  return {...base,policy:SABY_WORKBOOK_VISIBLE_POLICY,
    route:!base.needs_fleet||matched?"card":"excel",
    reason:!base.needs_fleet?"fleet_not_requested":matched?"already_mounted_complete_inventory":"workbook_required",
    ...(matched?{visible_fleet:visible}:{})};
}
