// Read-only bounded quality pilot, not production enrichment or a claim
// of matched historical speed. Reuse the existing stratified cohort
// validator. Keep hashes/counts, never log raw contacts or vehicle IDs.
import {createHash} from "node:crypto";
import {buildFleetCohort,validateFleetCohort,SABY_SIZE_POLICY} from "./sabyFleetAcceptance.js";
import {sabyInn,sabyNameMatches,sabyStoredSectionCoverage,sabyStoredVehicleFleet,
  sabyStoredVehiclePartial,sabyFinancialGaps} from "./sabyEnrichment.js";
import {parsePhoneEntries} from "./phoneExport.js";
import {validSabyFinancialEvidence} from "./sabyFinancials.js";
import {parseSabyExportXlsx} from "./sabyExportWorkbook.js";
import {buildSabyRegionalPhoneClaims,validateSabyRegionalPhonePlan} from "./sabyRegionalPhoneClaims.js";
import {validateSabyHistoricalNavigationPlan} from "./sabyHistoricalNavigation.js";

const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_PILOT_"+c);};
const hash=x=>createHash("sha256").update(String(x)).digest("hex");
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const distinct=a=>[...new Set(a)].sort();
const str=x=>String(x??"").replace(/\s+/gu," ").trim().toLowerCase();
const wholeGroups=groups=>groups.map(g=>({category:g.category,count:g.count,
  model_year_sha256:hash(JSON.stringify(g.vehicles.map(v=>JSON.stringify([str(v.model),v.year??null])).sort()))}));
const knownInt=x=>Number.isSafeInteger(x)&&x>=0;
const navigationTotal=e=>Number.isSafeInteger(e?.navigation_total)&&e.navigation_total>=1&&e.navigation_total<=35000?
  e.navigation_total:null;
function validateReopenedEvidence(e,owner){
  const source=e?.reopened_from;
  if(!source){
    need(e?.index_basis!=="drawer_index_reopened"&&e?.index_basis!=="passive_after_reopen","REOPEN_PROVENANCE");
    return;
  }
  const old=source.owner,t=[old?.verified_at,source.observed_at,source.index_observed_at,
    owner.verified_at,e.observed_at].map(Date.parse);
  need(old?.verified===true&&old.inn===owner.inn&&old.kpp===owner.kpp&&old.source_url===owner.source_url&&
    sabyNameMatches(old.name,owner.name)&&t.every(Number.isFinite)&&
    t.every((v,i)=>i===0||v>=t[i-1])&&t[4]-t[0]<=180000&&
    (e.index?["drawer_index_reopened","passive_after_reopen"].includes(e.index_basis)&&
      e.index.count===navigationTotal(e):e.index_basis===null),"REOPEN_PROVENANCE");
}
const evidenceMode=e=>["visible_only_recovery","export_first_passive"].includes(e?.mode)?e.mode:"full";
const evidenceProvenance=e=>({
  index_basis:e.index?e.index_basis||"passive":null,
  ...(e.reopened_from?{reopened_from:structuredClone(e.reopened_from)}:{})
});
function reference(row){
  const coverage=sabyStoredSectionCoverage(row,{transport:true});
  const saved=coverage.trusted?row.__evidence.saby:{};
  const fleet=sabyStoredVehicleFleet(row),partial=fleet?null:sabyStoredVehiclePartial(row);
  const gaps=sabyFinancialGaps(row);
  return {phones:distinct((Array.isArray(saved.phones)?saved.phones:[]).flatMap(v=>
    parsePhoneEntries(v).map(x=>hash(x.phone)))),
    emails:distinct((Array.isArray(saved.emails)?saved.emails:[]).map(str).filter(Boolean).map(hash)),
    employees:gaps.employees?null:Number(row["Численность"]),
    revenue:gaps.revenue?null:Number(row["Выручка последнего подтвержденного года"]),
    trucks:coverage.trucks?{status:saved.trucks.count?"positive":"zero",count:saved.trucks.count,
      ...(saved.trucks.count?wholeGroups([{category:"Грузовые",count:saved.trucks.count,vehicles:saved.trucks.vehicles}])[0]:{})}:
      {status:"unknown",count:null},
    fleet:fleet?{status:"verified",count:fleet.count,categories:fleet.groups.map(({category,count})=>({category,count})),groups:wholeGroups(fleet.groups)}:
      partial?{status:"partial",count:partial.announced_count,categories:partial.categories,groups:wholeGroups(partial.groups)}:
        {status:"unknown",count:null,categories:[],groups:[]}};
}
export function buildSabyExportPilot(cp,{sourceId,excluded=[],excludedReceiptKeys=[],limit=8,sizeBalanced=false}={}){
  need(Number.isInteger(limit)&&limit>=2&&limit<=30&&Array.isArray(excluded)&&
    Array.isArray(excludedReceiptKeys)&&excludedReceiptKeys.length<=10000&&excludedReceiptKeys.every(hex),"LIMIT");
  // Select from the established deterministic stratified direct-only
  // cohort, not a success-only set. Exclude completed earlier exports
  // and 12-digit INNs (not supported by the experimental adapter yet).
  const base=buildFleetCohort(cp,{sourceId,limit,excludedInns:excluded,legalEntitiesOnly:true,sizeBalanced});
  const byInn=new Map(cp.final_result.direct_buyers.map(r=>[sabyInn(r["ИНН"]),r]));
  const selected=base.selected;
  need(selected.length>=2,"INSUFFICIENT_NEW_COMPANIES");
  const cohort=validateFleetCohort({...base,selected});
  return validateSabyExportPilot({version:1,cohort,
    regional_phone_claims:buildSabyRegionalPhoneClaims(cp.final_result),
    ...(excludedReceiptKeys.length?{excluded_receipt_keys:distinct(excludedReceiptKeys)}:{}),
    references:selected.map(e=>{
    const inn=sabyInn(e.row["ИНН"]);
    return {inn,...reference(byInn.get(inn))};
  })});
}
export function validateSabyExportPilot(p){
  need(p?.version===1&&Array.isArray(p.references),"PLAN");
  const c=validateFleetCohort(p.cohort);
  need(c.selected.length>=2&&c.selected.length<=30&&p.references.length===c.selected.length&&
    (p.excluded_receipt_keys===undefined||Array.isArray(p.excluded_receipt_keys)&&
      p.excluded_receipt_keys.length<=10000&&p.excluded_receipt_keys.every(hex)&&
      new Set(p.excluded_receipt_keys).size===p.excluded_receipt_keys.length),"PLAN");
  for(let i=0;i<c.selected.length;i++){
    const inn=sabyInn(c.selected[i].row["ИНН"]),r=p.references[i];
    need(/^\d{10}$/.test(inn)&&r?.inn===inn&&Array.isArray(r.phones)&&r.phones.every(hex)&&
      Array.isArray(r.emails)&&r.emails.every(hex)&&
      (r.revenue===null||knownInt(r.revenue))&&(r.employees===null||knownInt(r.employees))&&
      ["positive","zero","unknown"].includes(r.trucks?.status)&&
      (r.trucks.status==="unknown"?r.trucks.count===null:r.trucks.status==="zero"?r.trucks.count===0:
        Number.isSafeInteger(r.trucks.count)&&r.trucks.count>0&&hex(r.trucks.model_year_sha256))&&
      ["verified","partial","unknown"].includes(r.fleet?.status)&&
      Array.isArray(r.fleet.categories)&&Array.isArray(r.fleet.groups)&&
      r.fleet.groups.every(g=>hex(g.model_year_sha256)),"REFERENCE");
    if(c.size_policy===SABY_SIZE_POLICY){
      const e=c.selected[i],count=r.fleet.count??(r.trucks.status==="positive"?r.trucks.count:null);
      const basis=r.fleet.status==="verified"?"verified_all":r.fleet.status==="partial"?"verified_index":
        r.trucks.status==="positive"?"verified_truck_lower_bound":"no_positive_known";
      need(e.size_count===count&&e.size_basis===basis,"SIZE_REFERENCE");
    }
  }
  if(p.regional_phone_claims!==undefined)validateSabyRegionalPhonePlan(p.regional_phone_claims,c.selected);
  if(p.candidate_navigation_hints!==undefined)validateSabyHistoricalNavigationPlan(p.candidate_navigation_hints,c.selected);
  return p;
}
// Bind live supplements to the fresh exact owner and submission ticket.
// In particular an older same-INN observation is not a fresh live index.
export function parseSabyExportPilot(bytes,owner,ticket,evidence){
  const same=evidence?.owner;
  need(same&&same.inn===owner.inn&&same.kpp===owner.kpp&&same.source_url===owner.source_url&&
    same.verified_at===owner.verified_at&&sabyNameMatches(same.name,owner.name)&&
    Number.isFinite(Date.parse(evidence.observed_at))&&Number.isFinite(Date.parse(ticket.created_at))&&
    Date.parse(owner.verified_at)<=Date.parse(evidence.observed_at)&&
    Date.parse(evidence.observed_at)<=Date.parse(ticket.created_at)&&
    Date.parse(ticket.created_at)-Date.parse(evidence.observed_at)<=180000&&ticket.owner.inn===owner.inn&&
    ticket.owner.kpp===owner.kpp&&ticket.owner.verified_at===owner.verified_at&&
    ticket.owner.source_url===owner.source_url,"SUPPLEMENT_OWNER");
  validateReopenedEvidence(evidence,owner);
  // A positively disabled Fleet checkbox and a live positive index
  // are contradictory evidence, not a reason to discard the exact own
  // About contacts/finance. Keep both facts; never promote that fleet.
  const o=parseSabyExportXlsx(bytes,owner,{expectedSelection:ticket.selected_request,
    expectedFleetIndex:ticket.selected_request.fleet_unavailable?null:evidence.index});
  return {...o,live_evidence:{index:evidence.index,navigation_total:navigationTotal(evidence),financials:validSabyFinancialEvidence(evidence.financials),
    observed_at:evidence.observed_at,mode:evidenceMode(evidence),
    ...evidenceProvenance(evidence)}};
}
// A failed older runner did not durably save the pre-submit supplement.
// A new verified card observation is useful separately, but cannot
// retroactively prove the old exported inventory complete.
export function parseSabyExportRecovered(bytes,owner,ticket,evidence){
  const fresh=evidence?.owner;
  need(fresh&&fresh.inn===owner.inn&&fresh.kpp===owner.kpp&&fresh.source_url===owner.source_url&&
    sabyNameMatches(fresh.name,owner.name)&&ticket.owner.inn===owner.inn&&
    ticket.owner.kpp===owner.kpp&&ticket.owner.verified_at===owner.verified_at&&
    ticket.owner.source_url===owner.source_url&&
    Number.isFinite(Date.parse(fresh.verified_at))&&Number.isFinite(Date.parse(evidence.observed_at))&&
    Number.isFinite(Date.parse(ticket.created_at))&&
    Date.parse(fresh.verified_at)>=Date.parse(ticket.created_at)&&
    Date.parse(evidence.observed_at)>=Date.parse(fresh.verified_at),"RECOVERED_SUPPLEMENT_OWNER");
  const o=parseSabyExportXlsx(bytes,owner,{expectedSelection:ticket.selected_request});
  return {...o,live_evidence:{index:evidence.index,navigation_total:navigationTotal(evidence),financials:validSabyFinancialEvidence(evidence.financials),
    observed_at:evidence.observed_at,phase:"after_original_submission",
    mode:evidenceMode(evidence)}};
}
const comparison=(prior,fresh)=>prior==null?"no_reference":fresh==null?"unavailable":prior===fresh?"match":"changed";
// Raw XLSX rows can be compared with the historical reference without
// pretending that an absent live index proved completeness. Do not
// modify observations or substitute this comparison for a quality gate.
export function compareSabyExportCandidateFleet(fleet,reference){
  need(fleet&&reference&&Array.isArray(fleet.groups)&&
    Number.isSafeInteger(fleet.exported_rows)&&fleet.exported_rows>=0,"CANDIDATE_FLEET");
  const usable=["exported","index_reconciled","index_reconciled_partial"].includes(fleet.status)&&
    fleet.exported_rows>0&&fleet.groups.length>0&&
    fleet.groups.every(g=>Array.isArray(g.vehicles)&&g.vehicles.length===g.count&&
      Number.isSafeInteger(g.count)&&g.count>0)&&
    new Set(fleet.groups.map(g=>g.category)).size===fleet.groups.length&&
    fleet.groups.reduce((n,g)=>n+g.count,0)===fleet.exported_rows;
  const group=usable?fleet.groups.find(g=>g.category==="Грузовые"):null;
  // No group in a positive candidate XLSX is NOT verified zero; neither
  // is a hidden About-only fleet sheet. Compare only positive rows.
  const truckCount=group?.count??null;
  const old=reference.trucks?.count??null;
  const labels=group?.vehicles||[];
  const complete=group&&labels.every(v=>typeof v.label==="string"&&v.label.trim()&&
    (v.year===null||Number.isSafeInteger(v.year)));
  const digest=complete?wholeGroups([{category:group.category,count:group.count,
    vehicles:labels.map(v=>({model:v.label,year:v.year}))}])[0].model_year_sha256:null;
  return {basis:"unpromoted_export_rows",exported_rows:fleet.exported_rows,
    candidate_total:usable?fleet.exported_rows:null,prior_total:reference.fleet?.count??null,
    candidate_total_comparison:comparison(reference.fleet?.count,usable?fleet.exported_rows:null),
    candidate_truck_rows:truckCount,prior_truck_count:old,truck_count_comparison:comparison(old,truckCount),
    truck_model_comparison:old==null||old===0?"no_reference":
      digest===null?"unavailable":digest===reference.trucks.model_year_sha256?"match":"changed",
    complete_inventory_claim:false};
}
export function summarizeSabyExportPilot(o,r){
  need(o?.identity?.inn===r?.inn,"COMPARISON_OWNER");
  const phones=distinct(o.contacts.phones.map(hash)),emails=distinct(o.contacts.emails.map(str).map(hash));
  const fin=o.live_evidence?.financials;
  const actualRevenue=fin?.revenue_rub??null;
  const actualStaff=o.financials.employees??fin?.employees??null;
  const staffConflict=o.financials.employees!==null&&o.financials.employees!==undefined&&
    fin?.employees!=null&&o.financials.employees!==fin.employees;
  const groups=o.fleet.groups.map(g=>({category:g.category,count:g.count,
    model_rows:g.model_rows,year_rows:g.year_rows}));
  const freshVerified=o.fleet.inventory||o.fleet.partial;
  const verifiedGroups=wholeGroups(freshVerified?.groups||[]);
  const oldGroups=r.fleet.groups;
  const unresolved=oldGroups.filter(x=>!verifiedGroups.some(y=>y.category===x.category));
  const changed=oldGroups.filter(x=>verifiedGroups.some(y=>y.category===x.category&&
    (x.count!==y.count||x.model_year_sha256!==y.model_year_sha256)));
  const total=o.live_evidence?.index?.count??null;
  const navTotal=navigationTotal(o.live_evidence);
  const navComparison=navTotal===null?"unavailable":
    o.live_evidence?.phase==="after_original_submission"?"not_contemporaneous":
    o.fleet.sheet_status!=="visible"?"selection_conflict":
    !["exported","index_reconciled","index_reconciled_partial"].includes(o.fleet.status)?"invalid_export":
    comparison(navTotal,o.fleet.exported_rows);
  const fleetCount=r.fleet.count===null?"no_reference":total===null?"unavailable":comparison(r.fleet.count,total);
  const oldTrucks=r.trucks?.count??null;
  const liveTrucks=total===null?null:(o.live_evidence.index.categories||[]).find(g=>g.category==="Грузовые")?.count??0;
  const verifiedTruck=verifiedGroups.find(g=>g.category==="Грузовые");
  const truckModels=oldTrucks===null||oldTrucks===0?"no_reference":
    !verifiedTruck?"unavailable":verifiedTruck.model_year_sha256===r.trucks.model_year_sha256?"match":"changed";
  return {supplement_phase:o.live_evidence?.phase||"before_submission",
    supplement_mode:o.live_evidence?.mode||"full",
    phones:phones.length,emails:emails.length,prior_saby_phones:r.phones.length,prior_saby_emails:r.emails.length,
    missing_prior_phones:r.phones.filter(x=>!phones.includes(x)).length,
    missing_prior_emails:r.emails.filter(x=>!emails.includes(x)).length,
    employees:actualStaff,revenue_rub:actualRevenue,revenue_year:fin?.revenue_year??null,
    employees_comparison:comparison(r.employees,actualStaff),revenue_comparison:comparison(r.revenue,actualRevenue),
    employee_source:o.financials.employees!=null?"xlsx":fin?.employees!=null?"verified_card":null,
    employee_source_conflict:staffConflict,
    fleet:{status:o.fleet.status,exported_rows:o.fleet.exported_rows,model_rows:o.fleet.model_rows,
      year_rows:o.fleet.year_rows,live_index_total:total,
      navigation_total:navTotal,navigation_row_comparison:navComparison,index_basis:o.live_evidence?.index_basis??null,
      groups,prior_status:r.fleet.status,
      prior_total:r.fleet.count,prior_count_comparison:fleetCount,
      prior_verified_groups:oldGroups.length,unresolved_prior_groups:unresolved.length,
      changed_prior_groups:changed.length,verified_groups:verifiedGroups.length,
      prior_truck_count:oldTrucks,live_truck_count:liveTrucks,
      truck_count_comparison:comparison(oldTrucks,liveTrucks),truck_model_comparison:truckModels,
      full_inventory_verified:Boolean(o.fleet.inventory)}};
}
