// Data plane for Excel-first: exact expected owner and real bytes,
// preserve all source records, distinguish unavailable from incomplete
// fields. No card traversal just because a model field is blank.
import {parseSabyExportXlsx} from "./sabyExportWorkbook.js";
import {normalizeSabyExportSelection} from "./sabyExportPolicy.js";
import {sameSabyExportVerifiedOwner} from "./sabyExportOwnerRecovery.js";
import {sabyInn,sabyNameMatches,sabyFinancialGaps,sabyStoredVehicleFleet,sabyStoredVehiclePartial,
  applySabyEnrichment,sabyStoredVehicleWorkbook} from "./sabyEnrichment.js";
import {compareSabyVerifiedFleetDetail} from "./sabyFleetRouteContinuity.js";
import {buildSabyWorkbookFleet,sabyWorkbookCountsAgree,normalizeSabyWorkbookFleet,
  suspectedSabyWorkbookCategoryCap} from "./sabyWorkbookInventory.js";
import {projectSaby187Acceptance} from "./sabyExportAcceptance.js";
import {verifiedSabyVehicleFleet,verifiedSabyVehiclePartial} from "./sabyVehicleInventory.js";
import {parsePhoneEntries} from "./phoneExport.js";
import {companyEmailCell} from "./emailContact.js";
import {validSabyFinancialEvidence} from "./sabyFinancials.js";
import {makeSabyFleetAvailabilityProof} from "./sabyFleetAvailabilityRetry.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_WORKBOOK_FIRST_"+c);};
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const date=x=>typeof x==="string"&&Number.isFinite(Date.parse(x));
function checkOwner(row,owner){
  need(sameSabyExportVerifiedOwner(owner,owner)&&sabyInn(row?.["ИНН"])===owner.inn&&
    sabyNameMatches(row?.["Организация"],owner.name),"OWNER");
  const old=row.__evidence?.saby;
  const expectedKpp=String(row["КПП"]??"").trim();
  need(!expectedKpp||expectedKpp===owner.kpp,"ROW_KPP");
  if(old?.inn===owner.inn){
    need((!old.kpp||old.kpp===owner.kpp)&&
      (!old.source_url||compareSabyVerifiedFleetDetail(old.source_url,owner.source_url).ok),"STORED_OWNER");
  }
}
function checkObservation(row,owner,o){
  checkOwner(row,owner);
  need(o?.identity?.status==="matched_export"&&o.identity.inn===owner.inn&&o.identity.kpp===owner.kpp&&
    sabyNameMatches(o.identity.name,owner.name)&&hex(o.file_sha256)&&Array.isArray(o.contacts?.phones)&&
    Array.isArray(o.contacts?.emails),"FILE_OWNER");
}
const sameTicket=(t,o,owner)=>t?.state==="parsed"&&!t.file_source&&hex(t.receipt_key)&&
  t.file_sha256===o.file_sha256&&sameSabyExportVerifiedOwner({...t.owner,verified:true},owner)&&
  t.owner.verified_at===owner.verified_at&&date(t.created_at)&&date(t.updated_at)&&
  Boolean(normalizeSabyExportSelection(t.selected_request));
const hasPhone=(row,record,owners)=>{
  const candidates=[...parsePhoneEntries(row["Телефон"]).map(x=>x.phone),...(record.contacts.phones||[])];
  return candidates.some(p=>!owners.has(p)||[...owners.get(p)].every(r=>r===row));
};
// Do not treat an explicitly disabled Fleet control as absence. A
// verified About-only report plus a contemporaneous passive observation
// can defer a futile same-card traversal on the FIRST pass only.
// Conflicting or historical fleet evidence requires the original repair.
function deferSabyUnavailableFleet(row,observation,ticket){
  const selection=normalizeSabyExportSelection(ticket?.selected_request);
  const f=observation?.fleet,l=observation?.live_evidence,old=row?.__evidence?.saby;
  return Boolean(selection?.fleet_unavailable===true&&f?.status==="unknown"&&
    ["hidden","missing","empty"].includes(f.sheet_status)&&f.exported_rows===0&&
    Array.isArray(f.groups)&&f.groups.length===0&&f.inventory===null&&f.partial===null&&
    l?.mode==="export_first_passive"&&l.phase!=="after_original_submission"&&
    l.index===null&&l.navigation_total===null&&date(l.observed_at)&&
    Date.parse(l.observed_at)>=Date.parse(ticket.owner.verified_at)&&
    Date.parse(l.observed_at)<=Date.parse(ticket.created_at)&&
    Date.parse(ticket.created_at)-Date.parse(l.observed_at)<=180000&&
    !old?.trucks&&!old?.vehicle_fleet&&!old?.vehicle_fleet_partial&&
    !old?.workbook_fleet&&!old?.workbook_import?.candidate_fleet);
}
export function buildSabyWorkbookFirstRecord({row,owner,observation,ticket=null,fileSource="automated",
  importedAt=new Date().toISOString(),sections={contacts:true,financials:true,trucks:true},phoneOwners=new Map(),
  deferUnavailableFleet=false,sameVisitAvailabilityReview=false}={}){
  checkObservation(row,owner,observation);
  need(date(importedAt)&&Date.parse(importedAt)>=Date.parse(owner.verified_at)&&
    ["automated","operator_supplied"].includes(fileSource)&&
    ["contacts","financials","trucks"].every(k=>typeof sections[k]==="boolean")&&phoneOwners instanceof Map,"INPUT");
  if(fileSource==="automated"){
    need(sameTicket(ticket,observation,owner)&&observation.file_source!=="operator_supplied","RECEIPT");
  }else need(ticket===null,"OPERATOR_NOT_RECEIPT");
  const phones=[...new Set(observation.contacts.phones.flatMap(x=>parsePhoneEntries(x).map(p=>p.phone)))];
  const emails=[...new Set(observation.contacts.emails.map(x=>String(x).trim().toLowerCase()).filter(x=>/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(x)))];
  const live=fileSource==="automated"?validSabyFinancialEvidence(observation.live_evidence?.financials):null;
  const e=observation.financials?.employees,staff=Number.isSafeInteger(e)&&e>=0?e:null;
  const conflict=staff!==null&&live?.employees!=null&&staff!==live.employees;
  const financials=validSabyFinancialEvidence({status:"collected",
    ...(live?.revenue_rub!=null?{revenue_rub:live.revenue_rub,revenue_year:live.revenue_year}:{}),
    ...(!conflict&&(staff!==null||live?.employees!=null)?{employees:staff??live.employees}:{})});
  const result=buildSabyWorkbookFleet({observation,fileSource,importedAt,ownerVerifiedAt:owner.verified_at});
  const fleet=sections.trucks?result.fleet:null;
  // A change from a historical positive index is surfaced, not silently
  // overwritten. One targeted fallback may resolve it; missing model
  // labels by themselves NEVER schedule a fleet traversal.
  const old=sabyStoredVehicleFleet(row)||sabyStoredVehiclePartial(row);
  const priorChanged=Boolean(fleet&&old&&!sabyWorkbookCountsAgree(fleet,old));
  const record={source:"SABY",source_url:owner.source_url,verified_navigation_url:owner.source_url,
    identity:{inn:owner.inn,kpp:owner.kpp,name:owner.name,verified:true},
    // The operator file is a separately supplied source; it is not a
    // newly verified card observation or acknowledged receipt.
    collected_at:fileSource==="automated"?ticket.updated_at:owner.verified_at,
    contacts:phones.length||emails.length?{status:"collected",phones,emails,phone_details:[]}:{status:"missing",phones:[],emails:[]},
    financials:financials??{status:"missing"},trucks:{status:"missing"},
    ...(fleet&&!priorChanged?{workbook_fleet:fleet}:{}),
    workbook_import:{version:1,source:"SABY_XLSX",file_source:fileSource,file_sha256:observation.file_sha256,
      imported_at:importedAt,owner_verified_at:owner.verified_at,
      fleet_status:priorChanged?"prior_index_changed":result.reason,
      ...(suspectedSabyWorkbookCategoryCap(fleet).length?{category_cap_review:suspectedSabyWorkbookCategoryCap(fleet)}:{}),
      ...(priorChanged?{candidate_fleet:fleet}:{}),
      revenue_candidate:observation.financials?.revenue_candidate??null,
      employee_range:observation.financials?.employee_range??null,
      exact_employee_conflict:conflict},
    errors:[...(conflict?["financials: conflicting_sources"]:[]),
      ...(sections.trucks&&!fleet?["trucks: "+result.reason]:[]),
      ...(priorChanged?["trucks: prior_index_changed"]:[])]};
  const fin=sabyFinancialGaps(row);
  const repairFields={
    phones:sections.contacts&&sections.freshContactFields?.phones!==false&&!hasPhone(row,record,phoneOwners),
    emails:sections.contacts&&sections.freshContactFields?.emails!==false&&!(companyEmailCell(row)||emails.length),
    revenue:sections.financials&&fin.revenue&&financials?.revenue_rub==null,
    employees:sections.financials&&fin.employees&&financials?.employees==null
  };
  const fleetAvailabilityCandidate=fileSource==="automated"&&sections.trucks&&!fleet&&!priorChanged&&
    deferSabyUnavailableFleet(row,observation,ticket);
  const fleetDeferred=deferUnavailableFleet===true&&sameVisitAvailabilityReview!==true&&fleetAvailabilityCandidate;
  if(fleetDeferred){
    record.workbook_import.fleet_status="provider_section_unavailable_deferred";
    record.errors.push("trucks: provider_section_unavailable_deferred");
  }
  const fallback={
    contacts:repairFields.phones||repairFields.emails,
    financials:repairFields.revenue||repairFields.employees,
    trucks:sections.trucks&&(!fleet||priorChanged)&&!fleetDeferred
  };
  return {record,fallback,repairFields,fleetDeferred,
    ...(sameVisitAvailabilityReview===true&&fleetAvailabilityCandidate?{fleetAvailabilityCandidate:true}:{}),
    reason:fleetDeferred?"provider_section_unavailable_deferred":priorChanged?"prior_index_changed":result.reason,
    // These are counts of source rows, not strict verified model inventory.
    reported_vehicles:fleet?.count??null,known_models:fleet?.model_rows??null};
}
// Scope the live supplement to the actual remaining fields, without
// losing the full-card/all-vehicle-category policy on a cached retry.
// The row, evidence and durable visit masks are not modified here.
export function sabyWorkbookSupplementSections(sections,plan){
  const f=plan?.fallback,r=plan?.repairFields;
  need(f&&r&&["contacts","financials","trucks"].every(k=>typeof f[k]==="boolean")&&
    ["phones","emails","revenue","employees"].every(k=>typeof r[k]==="boolean")&&
    f.contacts===(r.phones||r.emails)&&f.financials===(r.revenue||r.employees)&&
    ["contacts","financials","trucks"].every(k=>!f[k]||sections?.[k]===true),"SUPPLEMENT_FIELDS");
  return {...sections,...f,
    ...(f.contacts?{freshContactFields:{phones:r.phones,emails:r.emails}}:{}),
    ...(f.financials?{freshFinancialFields:{revenue:r.revenue,employees:r.employees}}:{})};
}
// Explicit independent operator import, never touches any historical
// receipt ledger. The caller must supply the independently known exact
// owner. A filename or INN extracted from the same file cannot prove it.
export function importSabyWorkbookBytes({bytes,row,owner,selection,importedAt,sections,phoneOwners=new Map(),apply=false}={}){
  checkOwner(row,owner);
  need(Boolean(normalizeSabyExportSelection(selection))&&typeof apply==="boolean","SELECTION");
  const observation=parseSabyExportXlsx(bytes,owner,{expectedSelection:selection});
  const plan=buildSabyWorkbookFirstRecord({row,owner,observation,fileSource:"operator_supplied",
    importedAt,sections,phoneOwners});
  if(!apply)return plan;
  const result=applySabyEnrichment(row,plan.record,{phoneOwners,transport:sections?.trucks!==false});
  need(result.status==="ok","APPLICATION");
  return {...plan,application:result,stored_reported_count:sabyStoredVehicleWorkbook(row)?.count??null};
}

// Add only verified requested fields from the same existing card.
// Failure to get a new card proof cannot invalidate an otherwise
// exact-owner workbook. The source rows remain separate from any
// historical receipt, independently verified model inventory or fallback.
export function mergeSabyWorkbookCardFallback({row,owner,plan,card}={}){
  checkOwner(row,owner);
  const base=plan?.record;
  need(base?.identity?.inn===owner.inn&&base.identity.kpp===owner.kpp&&base.source_url===owner.source_url&&
    ["contacts","financials","trucks"].every(k=>typeof plan.fallback?.[k]==="boolean"),"FALLBACK_PLAN");
  if(!card)return {record:base,fallback_verified:false,reason:"same_card_unavailable"};
  const projection=projectSaby187Acceptance(card,row,1,{requireRepairOwner:true});
  if(projection.status!=="verified"||projection.owner.kpp!==owner.kpp||
    !sabyNameMatches(owner.name,projection.owner.name)||!compareSabyVerifiedFleetDetail(owner.source_url,projection.owner.source_url).ok)
    return {record:base,fallback_verified:false,reason:"same_card_owner_unverified"};
  const record=structuredClone(base),mask=plan.fallback;
  if(mask.contacts&&card.contacts?.status==="collected"){
    record.contacts={status:"collected",
      phones:[...new Set([...base.contacts.phones,...(card.contacts.phones||[])].flatMap(x=>parsePhoneEntries(x).map(p=>p.phone)))],
      emails:[...new Set([...base.contacts.emails,...(card.contacts.emails||[])].map(x=>String(x).trim().toLowerCase()).filter(x=>/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(x)))],
      phone_details:card.contacts.phone_details||[]};
  }
  if(mask.contacts&&card.contact_retry_proof)record.contact_retry_proof=structuredClone(card.contact_retry_proof);
  if(mask.financials){
    const a=validSabyFinancialEvidence(base.financials),b=validSabyFinancialEvidence(card.financials);
    const latest=[a,b].filter(x=>Number.isSafeInteger(x?.revenue_rub)).sort((x,y)=>y.revenue_year-x.revenue_year)[0];
    const revenueConflict=Boolean(a?.revenue_year!=null&&a.revenue_year===b?.revenue_year&&a.revenue_rub!==b.revenue_rub);
    const staffConflict=a?.employees!=null&&b?.employees!=null&&a.employees!==b.employees;
    record.financials=validSabyFinancialEvidence({status:"collected",
      ...(!revenueConflict&&latest?{revenue_rub:latest.revenue_rub,revenue_year:latest.revenue_year}:{}),
      ...(!staffConflict&&!base.workbook_import?.exact_employee_conflict&&(a?.employees!=null||b?.employees!=null)?
        {employees:a?.employees??b.employees}:{})})??{status:"missing"};
    if(revenueConflict||staffConflict)record.errors.push("financials: conflicting_sources");
  }
  if(mask.trucks){
    const whole=verifiedSabyVehicleFleet(card.vehicle_fleet),partial=whole?null:verifiedSabyVehiclePartial(card.vehicle_fleet_partial);
    const candidate=normalizeSabyWorkbookFleet(base.workbook_import?.candidate_fleet);
    if(whole)record.vehicle_fleet=whole;
    if(partial)record.vehicle_fleet_partial=partial;
    if(card.trucks?.status==="verified")record.trucks=card.trucks;
    if(candidate&&(whole||partial)&&sabyWorkbookCountsAgree(candidate,whole||partial)){
      record.workbook_fleet={...candidate,count_basis:"live_index_matched"};
      record.workbook_import.fleet_status="reported_rows_after_index_check";
      delete record.workbook_import.category_cap_review;
      delete record.workbook_import.candidate_fleet;
    }
  }
  const availability=makeSabyFleetAvailabilityProof({plan,owner,card});
  if(availability)record.workbook_import.retry_availability=availability;
  record.collected_at=card.collected_at;
  return {record,fallback_verified:true,reason:"same_card_fields_collected"};
}
