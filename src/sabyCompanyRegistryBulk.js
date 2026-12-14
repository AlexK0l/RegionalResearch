// Apply missing general fields from exact, validated company-list
// observations. A date-less source must be explicitly pinned by its
// original workbook digest, not by an import timestamp.
import fs from "node:fs";
import {sabyRegistryRuntimeConfig} from "./sabyCompanyRegistryRuntime.js";
import {openSabyCompanyRegistry} from "./sabyCompanyRegistry.js";
import {normalizeSabyBulkRow} from "./sabyBulkCompanyWorkbook.js";
import {sabyBulkTargetKpp,sabyExistingBulkTargetKpp,storedSabyBulkEvidence} from "./sabyCompanyRegistryBulkEvidence.js";
import {sabyOfficialBulkOwner} from "./sabyOfficialBulkOwner.js";
import {sabyAnchoredHeadNames} from "./sabyOfficialHeadMatch.js";
import {sabyInn,sabyFinancialGaps} from "./sabyEnrichment.js";
import {parsePhoneEntries,formatPhoneCell} from "./phoneExport.js";
import {companyEmailCell,mergeCompanyEmail,parseEmailEntries} from "./emailContact.js";
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const yes=x=>String(x??"false").toLowerCase()==="true";
const unique=x=>[...new Set(x)];
export function sabyRegistryBulkPolicy(env={}){
  if(!yes(env.SABY_COMPANY_REGISTRY_ENABLED)||!yes(env.SABY_COMPANY_REGISTRY_BULK_ENABLED)||
    ["full","retry"].includes(env.SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE)||
    env.SABY_INTERNAL_OWNER_ACCEPTANCE_FIRST_PASS==="true")return null;
  const maxAgeDays=Number(env.SABY_COMPANY_REGISTRY_BULK_MAX_AGE_DAYS??30);
  const hashes=String(env.SABY_COMPANY_REGISTRY_UNDATED_BULK_SHA256??"").split(",").map(x=>x.trim()).filter(Boolean);
  const until=String(env.SABY_COMPANY_REGISTRY_UNDATED_BULK_VALID_UNTIL??"").trim();
  const undatedUntil=until?Date.parse(until):null;
  if(!Number.isInteger(maxAgeDays)||maxAgeDays<1||maxAgeDays>90||hashes.length>32||
    hashes.some(x=>!hex(x))||hashes.length&&
    (!Number.isFinite(undatedUntil)||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(until)))
    throw Error("SABY_REGISTRY_BULK_POLICY");
  return {maxAgeDays,undatedHashes:new Set(hashes),undatedUntil};
}
function sourceAllowed(s,policy,now){
  if(s?.kind!=="bulk"||!hex(s.source_ref))return false;
  if(s.observed_at===null)return policy.undatedHashes.has(s.source_ref)&&now<=policy.undatedUntil;
  const at=Date.parse(s.observed_at);
  return Number.isFinite(at)&&at<=now&&now-at<=policy.maxAgeDays*86400000;
}
export function planSabyRegistryBulkFields({registry,row,phoneOwners=new Map(),policy,now=Date.now()}={}){
  const skip=disposition=>({disposition});
  if(!policy||!Number.isFinite(now))return skip("disabled");
  if(row?.__evidence?.saby_registry_bulk)return skip("already_applied");
  const phoneMissing=!parsePhoneEntries(row?.["Телефон"]).length,emailMissing=!companyEmailCell(row);
  const employeesMissing=sabyFinancialGaps(row).employees;
  if(!phoneMissing&&!emailMissing&&!employeesMissing)return skip("not_needed");
  try{
    // Do not infer branch identity from an INN alone. A KPP verified in
    // an earlier card can be reused as identity evidence, but an unknown
    // target KPP requires ordinary identity resolution first.
    const existing=sabyExistingBulkTargetKpp(row);
    // Do not tighten or replace a formerly accepted exact KPP path.
    // The additional OGRN gate is needed only for a new official anchor.
    const anchor=sabyOfficialBulkOwner(row,{now});
    let official=existing===null?anchor:null;
    const kpp=existing??official?.kpp??null;
    if(kpp===null)return skip("target_kpp_unknown");
    // A validated official head-owner anchor narrows the lookup without
    // changing the research row or its actual legal identity.
    let r=registry.resolve(official?{...row,"КПП":official.kpp,"ОГРН":official.ogrn}:row);
    if(r.status==="review"&&anchor&&anchor.kpp===kpp&&typeof registry.resolveOfficialBulk==="function"){
      const narrowed=registry.resolveOfficialBulk(row,{now});
      if(narrowed.status==="matched"){r=narrowed;official=anchor;}
    }
    if(r.status!=="matched")return skip(r.status==="review"?"owner_conflict":"no_source");
    if(r.kpp!==kpp)return skip("owner_conflict");
    const selected=r.observations.filter(x=>sourceAllowed(x.source,policy,now)&&
      (!official||x.ogrn===official.ogrn));
    if(!selected.length)return skip("no_fresh_source");
    if(selected.length>16)return skip("history_conflict");
    const verified=[];
    for(const x of selected){
      const s=x.source,detail=registry.observation({sourceId:s.id,payloadHash:s.payload_hash});
      if(!detail||detail.inn!==r.inn||detail.kpp!==kpp||detail.route!==null||
        detail.verified_at!==null||detail.revenue_year!==null||
        official&&(detail.ogrn!==official.ogrn||String(detail.raw?.["Код филиала"]||"").trim())||
        r.official_head_only&&!sabyAnchoredHeadNames(row["Организация"],detail.name,official?.registered_names))return skip("source_conflict");
      const normalized=normalizeSabyBulkRow(detail.raw,{fleetFiltered:s.scope==="fleet_any"});
      if(JSON.stringify(normalized)!==JSON.stringify(detail))return skip("source_conflict");
      verified.push({...normalized,source:{id:s.id,payload_hash:s.payload_hash,workbook_sha256:s.source_ref,
        scope:s.scope,observed_at:s.observed_at}});
    }
    const allPhones=unique(verified.flatMap(x=>x.phones));
    if(allPhones.length>2000)return skip("history_conflict");
    const allowed=new Set(r.phones);
    const phones=phoneMissing?allPhones.filter(p=>allowed.has(p)&&
      (!phoneOwners.has(p)||[...phoneOwners.get(p)].every(o=>o===row))):[];
    const emails=emailMissing?parseEmailEntries(unique(verified.flatMap(x=>x.emails))):[];
    const headcounts=unique(verified.map(x=>x.employees).filter(x=>Number.isSafeInteger(x)&&x>=0));
    // A conflicting exact historical staff value is a reason for live
    // verification, not a reason to choose the largest or newest import.
    const employees=employeesMissing&&headcounts.length===1&&
      r.employees.every(v=>v===headcounts[0])?headcounts[0]:null;
    if(!phones.length&&!emails.length&&employees===null)return skip("no_usable_fields");
    return {disposition:"apply",inn:r.inn,kpp,name:String(row["Организация"]).trim(),
      sources:verified.map(x=>x.source),phones,emails,employees,phone_claims:allPhones,
      ...(official?{official_owner:official}:{}),
      blocked_phones:phoneMissing?allPhones.length-phones.length:0,
      undated_sources:verified.filter(x=>x.source.observed_at===null).length};
  }catch{return skip("source_unavailable");}
}
export function applySabyRegistryBulkPlan(row,plan){
  if(plan?.disposition!=="apply"||row.__evidence?.saby_registry_bulk||
    sabyInn(row["ИНН"])!==plan.inn||sabyBulkTargetKpp(row)!==plan.kpp||
    String(row["Организация"]).trim()!==plan.name||
    plan.official_owner&&JSON.stringify(sabyOfficialBulkOwner(row))!==JSON.stringify(plan.official_owner))return null;
  const phoneAdded=!parsePhoneEntries(row["Телефон"]).length&&plan.phones.length>0;
  const emailAdded=!companyEmailCell(row)&&plan.emails.length>0;
  const employeesAdded=sabyFinancialGaps(row).employees&&plan.employees!==null;
  if(!phoneAdded&&!emailAdded&&!employeesAdded)return null;
  if(phoneAdded)row["Телефон"]=formatPhoneCell(plan.phones);
  if(emailAdded)mergeCompanyEmail(row,plan.emails);
  if(employeesAdded)row["Численность"]=plan.employees;
  row.__evidence={...row.__evidence,saby_registry_bulk:{
    version:1,source:"SABY_BULK",inn:plan.inn,kpp:plan.kpp,name:plan.name,sources:plan.sources,
    ...(plan.official_owner?{official_owner:plan.official_owner}:{}),
    phone_claims:plan.phone_claims,added_phones:phoneAdded?plan.phones:[],
    added_emails:emailAdded?plan.emails:[],added_employees:employeesAdded?plan.employees:null,
    // Source observed_at remains null if the original file has no date.
    // This local processing timestamp is NOT a source verification time.
    applied_at:new Date().toISOString()}};
  return {phoneAdded,emailAdded,employeesAdded};
}
export function createSabyRegistryBulkReader(env,now=Date.now()){
  const policy=sabyRegistryBulkPolicy(env);
  if(!policy)return null;
  const cfg=sabyRegistryRuntimeConfig(env);
  if(!cfg||!fs.existsSync(cfg.filename))return null;
  const registry=openSabyCompanyRegistry({...cfg,readOnly:true});
  return {plan:(row,phoneOwners)=>planSabyRegistryBulkFields({registry,row,phoneOwners,policy,now}),
    conflicts:row=>storedBulkRegistryConflicts(registry,row),close:()=>registry.close()};
}
export function storedBulkRegistryConflicts(registry,row){
  const v=storedSabyBulkEvidence(row);
  if(!v)return [];
  // Only provenance-backed additions, not an arbitrary preexisting
  // telephone. Missing registry rows are not proof of a competing owner.
  const competing=v.added_phones.filter(p=>registry.hasCompetingPhoneClaim(v.inn,p));
  if(!competing.length)return [];
  const original=new Set();
  for(const s of v.sources){
    let x;
    try{x=registry.observation({sourceId:s.id,payloadHash:s.payload_hash});}catch{continue;}
    if(x?.inn===v.inn&&x.kpp===v.kpp&&x.route===null&&x.verified_at===null&&Array.isArray(x.phones))
      for(const p of x.phones)original.add(p);
  }
  return competing.filter(p=>original.has(p));
}
