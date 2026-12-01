// Pilot-only, bounded owner re-verification. No export submission,
// relaxed identity rule, or new request to generate a workbook.
import {setTimeout as sleep} from "node:timers/promises";
import {safeSabyNavigationUrl} from "./sabyVisitPolicy.js";
import {sabyNameMatches} from "./sabyEnrichment.js";
const changed=()=>Error("SABY_EXPORT_OWNER_CHANGED");

export function sameSabyExportVerifiedOwner(a,b){
  return Boolean(a?.verified===true&&b?.verified===true&&
    /^\d{10}$/.test(a.inn||"")&&a.inn===b.inn&&/^\d{9}$/.test(a.kpp||"")&&a.kpp===b.kpp&&
    safeSabyNavigationUrl(a.source_url)===a.source_url&&a.source_url===b.source_url&&
    sabyNameMatches(a.name,b.name)&&Number.isFinite(Date.parse(b.verified_at)));
}
export async function requireSabyExportOwnerProof({card,currentRoute,route,phase,
  wait=sleep,onEvent=()=>{}}={}){
  if(typeof currentRoute!=="function"||typeof card?.verifyOwner!=="function")throw changed();
  const same=()=>currentRoute()===route;
  for(let n=0;n<3;n++){
    if(!same()){
      onEvent({stage:"export_owner_guard",phase,verified:false,reason:"route_changed",attempt:n+1});
      throw changed();
    }
    let verified=false;
    try{verified=await card.verifyOwner()===true;}catch{}
    if(!same()){
      onEvent({stage:"export_owner_guard",phase,verified:false,reason:"route_changed",attempt:n+1});
      throw changed();
    }
    if(verified){
      if(n)onEvent({stage:"export_owner_guard",phase,verified:true,reason:"rehydrated",attempt:n+1});
      return;
    }
    onEvent({stage:"export_owner_guard",phase,verified:false,reason:"scoped_proof_missing",attempt:n+1});
    if(n<2)await wait(n===0?250:500);
  }
  throw changed();
}

// The full finance reader can leave the SPA's virtualized identity
// region temporarily unmounted. If it cannot be positively reverified,
// discard that attempt and re-open the SAME freshly proven route once.
// A new verified card has a new timestamp. Read only visible finance on
// that retry, never use an unverifiable amount from the first attempt.
// Unexpected navigation or an actual KPP/name/route mismatch blocks.
export async function readSabyExportEvidenceWithRecovery({card,row,currentRoute,reopen,readEvidence,
  onEvent=()=>{}}={}){
  const before=card?.owner,route=currentRoute();
  try{
    return {card,evidence:await readEvidence(card,{visibleOnly:false,onEvent})};
  }catch(error){
    if(error?.message!=="SABY_EXPORT_OWNER_CHANGED"||!sameSabyExportVerifiedOwner(before,before)||
      safeSabyNavigationUrl(route)!==before.source_url||currentRoute()!==route)throw error;
    onEvent({stage:"export_owner_recovery",status:"reopen_once",discarded_prior_evidence:true});
    const sourceRow={"ИНН":row.inn,"Организация":row.name,__evidence:{saby_navigation_hint:{
      inn:before.inn,name:before.name,kpp:before.kpp,source_url:before.source_url,verified_at:before.verified_at
    }}};
    const fresh=await reopen(row,{sourceRow,onEvent});
    if(!sameSabyExportVerifiedOwner(before,fresh?.owner)||
      safeSabyNavigationUrl(currentRoute())!==fresh.owner.source_url)throw changed();
    const evidence=await readEvidence(fresh,{visibleOnly:true,onEvent});
    onEvent({stage:"export_owner_recovery",status:"verified",finance_mode:"visible_only"});
    return {card:fresh,evidence};
  }
}
