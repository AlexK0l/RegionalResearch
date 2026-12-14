// Scheduling evidence only. A positive disabled Fleet control plus the
// bounded ordinary same-owner card traversal is NOT proof of zero.
// Keep factual coverage unchanged and preserve every positive signal.
import {sabyInn,sabyNameMatches} from "./sabyEnrichment.js";
import {safeSabyNavigationUrl} from "./sabyVisitPolicy.js";
import {compareSabyVerifiedFleetDetail} from "./sabyFleetRouteContinuity.js";
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const positive=r=>Boolean(r?.trucks?.status==="verified"||r?.vehicle_fleet||
  r?.vehicle_fleet_partial||r?.workbook_fleet||r?.workbook_import?.candidate_fleet);
export function makeSabyFleetAvailabilityProof({plan,owner,card}={}){
  const b=plan?.record?.workbook_import,t=Date.parse(card?.collected_at);
  if(plan?.fleetAvailabilityCandidate!==true||plan.fallback?.trucks!==true||
    b?.file_source!=="automated"||!hex(b.file_sha256)||
    owner?.verified!==true||!/^\d{10}$/.test(owner.inn||"")||!/^\d{9}$/.test(owner.kpp||"")||
    card?.identity?.verified!==true||card.identity.inn!==owner.inn||card.identity.kpp!==owner.kpp||
    !sabyNameMatches(owner.name,card.identity.name)||safeSabyNavigationUrl(owner.source_url)!==owner.source_url||
    !compareSabyVerifiedFleetDetail(owner.source_url,card.source_url).ok||
    !Number.isFinite(t)||!Number.isFinite(Date.parse(owner.verified_at))||t<Date.parse(owner.verified_at)||
    t-Date.parse(owner.verified_at)>10*60000||card.trucks?.status!=="missing"||
    positive(card)||!Array.isArray(card.errors)||
    !card.errors.includes("trucks: fleet_heading_missing")||
    card.errors.some(e=>/card_changed/.test(String(e))||String(e).startsWith("trucks: ")&&
      e!=="trucks: fleet_heading_missing"))return null;
  return {version:1,kind:"disabled_export_and_scoped_card_unavailable",inn:owner.inn,kpp:owner.kpp,
    name:owner.name,source_url:owner.source_url,file_sha256:b.file_sha256,observed_at:card.collected_at};
}
export function sabyFleetRetryAvailability(row,state,{now=Date.now(),registryClear=false}={}){
  // If the registry cannot be consulted, or has ANY historical positive
  // signal for this INN, keep the ordinary second attempt.
  if(registryClear!==true)return null;
  const inn=sabyInn(row?.["ИНН"]),old=row?.__evidence?.saby,wb=old?.workbook_import,p=wb?.retry_availability;
  const t=Date.parse(p?.observed_at),attempts=state?.attempted;
  if(p?.version!==1||p.kind!=="disabled_export_and_scoped_card_unavailable"||p.inn!==inn||
    !/^\d{10}$/.test(inn)||!/^\d{9}$/.test(p.kpp||"")||old.inn!==inn||old.kpp!==p.kpp||
    !old.collection||!sabyNameMatches(row["Организация"],p.name)||
    !hex(p.file_sha256)||wb.file_sha256!==p.file_sha256||wb.file_source!=="automated"||
    safeSabyNavigationUrl(p.source_url)!==p.source_url||
    !compareSabyVerifiedFleetDetail(p.source_url,old.source_url).ok||
    !Number.isFinite(t)||t>now||now-t>72*3600000||
    positive(old)||
    String(row["КПП"]??"").trim()&&String(row["КПП"]).trim()!==p.kpp||
    state?.full_card_attempts?.["full:"+inn]?.trucks!==true||
    !(attempts instanceof Set?attempts.has("full:"+inn):Array.isArray(attempts)&&attempts.includes("full:"+inn)))return null;
  return p;
}
