// Separate provenance for company-list facts. Never represent a bulk
// row as an independently verified private card or a fleet inventory.
import {sabyInn,sabyStoredSectionCoverage} from "./sabyEnrichment.js";
import {storedSabyNavigationHint} from "./sabyVisitPolicy.js";
import {parsePhoneEntries} from "./phoneExport.js";
import {sameRegisteredName} from "./sabyIndependentNameBridge.js";
import {verifiedInnChecksum} from "./sabyMissingInnRecovery.js";
import {sabyOfficialBulkOwner} from "./sabyOfficialBulkOwner.js";
const label=x=>String(x??"").trim(),hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const uniq=x=>[...new Set(x)];
const phoneList=v=>Array.isArray(v)&&v.length<=2000&&v.every(p=>typeof p==="string"&&parsePhoneEntries(p).some(x=>x.phone===p));
export function sabyExistingBulkTargetKpp(row){
  const inn=sabyInn(row?.["ИНН"]);
  if(!verifiedInnChecksum(inn))return null;
  const old=row?.__evidence?.saby,h=row?.__evidence?.saby_navigation_hint;
  const explicit=label(row?.["КПП"]);
  const values=uniq([explicit,
    sabyStoredSectionCoverage(row).trusted?label(old.kpp):"",
    storedSabyNavigationHint(row)?label(h.kpp):""].filter(Boolean));
  if(inn.length===12)return values.length?null:"";
  return values.length===1&&/^\d{9}$/.test(values[0])?values[0]:null;
}
export function sabyBulkTargetKpp(row,{now=Date.now()}={}){
  return sabyExistingBulkTargetKpp(row)??sabyOfficialBulkOwner(row,{now})?.kpp??null;
}
export function storedSabyBulkEvidence(row){
  const v=row?.__evidence?.saby_registry_bulk,inn=sabyInn(row?.["ИНН"]);
  if(v?.version!==1||v.source!=="SABY_BULK"||v.inn!==inn||!verifiedInnChecksum(inn)||
    !sameRegisteredName(row?.["Организация"],v.name)||
    typeof v.kpp!=="string"||(inn.length===10?!/^\d{9}$/.test(v.kpp):v.kpp!=="")||
    !Array.isArray(v.sources)||!v.sources.length||v.sources.length>16||
    !v.sources.every(s=>s&&hex(s.id)&&hex(s.payload_hash)&&hex(s.workbook_sha256)&&
      ["all","fleet_any"].includes(s.scope)&&(s.observed_at===null||Number.isFinite(Date.parse(s.observed_at))))||
    !phoneList(v.phone_claims)||!phoneList(v.added_phones)||
    !v.added_phones.every(p=>v.phone_claims.includes(p)))return null;
  return v;
}
export function sabyBulkOwnerConflict(row,identity){
  const v=storedSabyBulkEvidence(row);
  return Boolean(v&&identity?.verified===true&&identity.inn===v.inn&&v.inn.length===10&&
    /^\d{9}$/.test(String(identity.kpp??""))&&String(identity.kpp)!==v.kpp);
}
export function noteSabyBulkPhoneConflict(row,phone,reason){
  const v=storedSabyBulkEvidence(row);if(!v?.added_phones.includes(phone))return;
  const list=Array.isArray(v.phone_conflicts)?v.phone_conflicts:[];
  if(!list.some(x=>x.phone===phone&&x.reason===reason))v.phone_conflicts=[...list,{phone,reason}];
}
