// Pilot-only, bounded owner re-verification. No export submission,
// relaxed identity rule, or new request to generate a workbook.
import {setTimeout as sleep} from "node:timers/promises";
import {safeSabyNavigationUrl} from "./sabyVisitPolicy.js";
import {sabyNameMatches} from "./sabyEnrichment.js";
import {sameRegisteredName} from "./sabyRegisteredName.js";
import {inspectSabyProfileDisplay} from "./sabyProfileDisplay.js";
import {normalizedSabyNativeNames,isSabyAliasMethod} from "./sabyNativeRegisteredNames.js";
const changed=()=>Error("SABY_EXPORT_OWNER_CHANGED");

export function sameSabyExportVerifiedOwner(a,b){
  return Boolean(a?.verified===true&&b?.verified===true&&
    /^\d{10}$/.test(a.inn||"")&&a.inn===b.inn&&/^\d{9}$/.test(a.kpp||"")&&a.kpp===b.kpp&&
    safeSabyNavigationUrl(a.source_url)===a.source_url&&a.source_url===b.source_url&&
    sabyNameMatches(a.name,b.name)&&Number.isFinite(Date.parse(b.verified_at))&&
    (!a.saby_display&&!b.saby_display||!a.registered_alias&&!b.registered_alias&&
      !!inspectSabyProfileDisplay(a).display&&
      JSON.stringify(inspectSabyProfileDisplay(a).display)===JSON.stringify(inspectSabyProfileDisplay(b).display))&&
    (!a.registered_alias||Boolean(normalizedSabyNativeNames(a)))&&
    (!b.registered_alias||Boolean(normalizedSabyNativeNames(b)))&&
    (!a.registered_alias||!b.registered_alias||
      JSON.stringify(normalizedSabyNativeNames(a))===JSON.stringify(normalizedSabyNativeNames(b))));
}
// Use the plan's exact name string for the stored-navigation-hint
// contract, AFTER matching it against the positively verified card.
// Case/quotes/legal-form presentation must not discard a valid hint.
export function freshSabyExportSourceRow(row,owner){
  const inn=String(row?.inn||""),name=String(row?.name||"").trim();
  if(!sameSabyExportVerifiedOwner(owner,owner)||owner.inn!==inn||
    !sabyNameMatches(name,owner.name))throw changed();
  return {"ИНН":inn,"Организация":name,__evidence:{saby_navigation_hint:{
    inn,name,kpp:owner.kpp,source_url:owner.source_url,verified_at:owner.verified_at
  }}};
}

// Initial owner proof is different from the subsequent guard: it has
// not yet established a verified KPP. Bound read retries to the exact
// same route; never promote an earlier name/INN read or timeout to proof.
// Only the caller's typed Playwright TimeoutError classifier is allowed.
export async function readSabyExportInitialOwner({route,currentRoute,read,
  isTimeout=()=>false,wait=sleep,onEvent=()=>{}}={}){
  if(typeof currentRoute!=="function"||typeof read!=="function"||
    safeSabyNavigationUrl(route)!==route)throw changed();
  let timedOut=false;
  for(let n=0;n<2;n++){
    if(currentRoute()!==route)throw changed();
    let value=null,status="proof_missing";
    const started=performance.now();
    try{value=await read();}
    catch(error){
      if(!isTimeout(error))throw error;
      timedOut=true;status="read_timeout";
    }
    if(currentRoute()!==route)throw changed();
    if(value){
      if(!sameSabyExportVerifiedOwner(value,value)||value.source_url!==route)throw changed();
      status="verified";
    }
    onEvent({stage:"export_initial_owner",status,attempt:n+1,
      elapsed_ms:Math.round(performance.now()-started)});
    if(value)return value;
    if(n===0)await wait(350);
  }
  if(timedOut)throw Error("SABY_EXPORT_OWNER_READ_TIMEOUT");
  return null;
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
    const sourceRow=freshSabyExportSourceRow(row,before);
    const fresh=await reopen(row,{sourceRow,onEvent});
    if(!sameSabyExportVerifiedOwner(before,fresh?.owner)||
      safeSabyNavigationUrl(currentRoute())!==fresh.owner.source_url)throw changed();
    const evidence=await readEvidence(fresh,{visibleOnly:true,onEvent});
    onEvent({stage:"export_owner_recovery",status:"verified",finance_mode:"visible_only"});
    return {card:fresh,evidence};
  }
}

// Preserve an identity link already established by the original registered
// identity verifier. The visible title is NOT a new alias inference.
// Every fresh read must supply the scoped own INN and exact labelled KPP.
export function matchSabyVerifiedExportAlias(identity,{inn,name,privateTitle,pair}={}){
  if(identity?.verified!==true||identity.inn!==inn||
    !sameRegisteredName(name,identity.name)||
    !isSabyAliasMethod(identity.verification)||
    !identity.registered_name||!/^\d{9}$/.test(identity.kpp||"")||
    pair?.kpp!==identity.kpp||!privateTitle||
    !["strict_private_block","audited_private_label_block","scoped_about_siblings"].includes(pair.basis))return false;
  return [identity.public_title,identity.registered_name].some(t=>
    typeof t==="string"&&t.trim()&&sameRegisteredName(t,privateTitle));
}

