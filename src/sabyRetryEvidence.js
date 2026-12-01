// Scheduling evidence, not proof of absent contacts or employees.
// Only a fresh, committed first full-card observation in this sweep may
// narrow a retry. Old cursors retain their original retry policy.
import {sabyInn,sabyNameMatches,sabyStoredSectionCoverage,sabyFinancialGaps,
  sabyStoredVehiclePartial} from "./sabyEnrichment.js";
import {safeSabyNavigationUrl} from "./sabyVisitPolicy.js";
import {validSabyFinancialEvidence} from "./sabyFinancials.js";
import {verifiedSabyVehiclePartial} from "./sabyVehicleInventory.js";
import {parsePhoneEntries} from "./phoneExport.js";
import {compareSabyVerifiedFleetDetail} from "./sabyFleetRouteContinuity.js";

export const SABY_EVIDENCE_RETRY_POLICY="observed_sections_v1";

function boundProof(row,raw){
  const stored=row?.__evidence?.saby,inn=sabyInn(row?.["ИНН"]);
  if(!raw||raw.kind!==SABY_EVIDENCE_RETRY_POLICY||!inn||raw.inn!==inn||
     raw.name!==String(row["Организация"]||"").trim()||
     !Number.isFinite(Date.parse(raw.at))||stored?.verified_at!==raw.at||
     !sabyStoredSectionCoverage(row).trusted||
     !safeSabyNavigationUrl(raw.route)||!safeSabyNavigationUrl(stored.source_url)||
     !compareSabyVerifiedFleetDetail(raw.route,stored.source_url).ok||
     (raw.kpp&&stored.kpp&&raw.kpp!==stored.kpp))return null;
  return {kind:SABY_EVIDENCE_RETRY_POLICY,inn,name:raw.name,at:raw.at,route:raw.route,
    kpp:/^\d{9}$/.test(raw.kpp||"")?raw.kpp:"",
    expanded:raw.expanded===true&&stored.contact_disclosure==="expanded",
    revenue:raw.revenue===true&&Number.isSafeInteger(validSabyFinancialEvidence(stored.financials)?.revenue_rub),
    partial:raw.partial===true};
}

export function observeSabyRetryEvidence(row,record,sections){
  if(record?.identity?.verified!==true||sabyInn(record.identity.inn)!==sabyInn(row?.["ИНН"])||
     !sabyNameMatches(row?.["Организация"],record.identity.name)||
     !Number.isFinite(Date.parse(record.collected_at))||
     (record.errors||[]).some(e=>/card_changed/.test(String(e))))return null;
  const stored=row.__evidence?.saby;
  const financial=validSabyFinancialEvidence(record.financials);
  const partial=verifiedSabyVehiclePartial(record.vehicle_fleet_partial);
  const saved=sabyStoredVehiclePartial(row);
  // No old partial group is treated as current-run evidence. All carried
  // groups must have been fully observed on this committed full visit.
  const currentPartial=sections.trucks===true&&partial?.groups.length>0&&
    saved?.groups.length===partial.groups.length&&
    saved.groups.every(g=>g.observed_at===record.collected_at&&
      partial.groups.some(x=>x.category===g.category&&x.count===g.count));
  return boundProof(row,{
    kind:SABY_EVIDENCE_RETRY_POLICY,inn:sabyInn(row["ИНН"]),
    name:String(row["Организация"]||"").trim(),at:record.collected_at,
    route:safeSabyNavigationUrl(record.source_url),kpp:record.identity.kpp||"",
    expanded:sections.contacts===true&&record.contacts?.status==="collected"&&
      record.contact_disclosure==="expanded"&&parsePhoneEntries(record.contacts.phones).length>0,
    revenue:sections.financials===true&&record.full_detail_attempts?.financials===true&&
      Number.isSafeInteger(financial?.revenue_rub)&&financial?.employees==null&&
      !(record.errors||[]).some(e=>String(e).startsWith("financials:")),
    partial:currentPartial
  });
}

export function restoreSabyRetryEvidence(row,raw){
  return boundProof(row,raw);
}

export function narrowSabyEvidenceRetry(row,sections,proof){
  const valid=boundProof(row,proof);
  if(!valid)return {...sections};
  const wanted={...sections};
  // This is a policy choice to defer another email-only disclosure
  // after a freshly successful expansion and a verified company phone.
  // Never suppress a first-phone gap or an unverified/failed expansion.
  if(wanted.contacts&&valid.expanded&&parsePhoneEntries(row["Телефон"]).length>0)
    wanted.contacts=false;
  const gaps=sabyFinancialGaps(row);
  if(wanted.financials&&valid.revenue&&!gaps.revenue&&gaps.employees)
    wanted.employeeOnlyRetry=true;
  const partial=valid.partial?sabyStoredVehiclePartial(row):null;
  if(wanted.trucks&&partial?.groups.length>0&&
     partial.groups.every(g=>g.observed_at===valid.at)){
    wanted.partialRetryObservedAt=valid.at;
  }
  return wanted;
}
