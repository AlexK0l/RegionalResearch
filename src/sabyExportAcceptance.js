// Read-only paired benchmark projections. Compare only fresh evidence
// from the exact same fixed plan. Never promote candidate data or make a
// production write. Contact/model digests are kept in private artifacts;
// the operator report exposes aggregate counts and safe INNs only.
import {createHash} from "node:crypto";
import {parsePhoneEntries} from "./phoneExport.js";
import {sabyInn,sabyNameMatches,verifiedTrucks} from "./sabyEnrichment.js";
import {validSabyFinancialEvidence} from "./sabyFinancials.js";
import {verifiedSabyVehicleFleet,verifiedSabyVehiclePartial} from "./sabyVehicleInventory.js";
import {safeSabyNavigationUrl} from "./sabyVisitPolicy.js";
import {compareSabyVerifiedFleetDetail} from "./sabyFleetRouteContinuity.js";

const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_ACCEPTANCE_"+c);};
const hash=x=>createHash("sha256").update(String(x)).digest("hex");
const norm=x=>String(x??"").replace(/\s+/gu," ").trim().toLowerCase();
const uniq=x=>[...new Set(x)].sort();
const integer=x=>Number.isSafeInteger(x)&&x>=0?x:null;
const groupDigest=g=>({category:g.category,count:g.count,model_year_sha256:
  hash(JSON.stringify(g.vehicles.map(v=>JSON.stringify([norm(v.model),v.year??null])).sort()))});
const contactHashes=c=>({
  phones:uniq((Array.isArray(c?.phones)?c.phones:[]).flatMap(x=>parsePhoneEntries(x).map(p=>hash(p.phone)))),
  emails:uniq((Array.isArray(c?.emails)?c.emails:[]).map(norm).filter(x=>/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(x)).map(hash))
});
export function fleetProjection(whole,partial,trucks){
  const groups=(whole?.groups||partial?.groups||[]).map(groupDigest);
  const categories=whole?.groups.map(({category,count})=>({category,count}))||partial?.categories||[];
  const indexed=whole?.count??partial?.announced_count??null;
  const t=groups.find(g=>g.category==="Грузовые");
  const count=trucks?.count??(indexed===null?null:categories.find(g=>g.category==="Грузовые")?.count??0);
  return {index_total:indexed,full_inventory:Boolean(whole),categories,groups,truck_count:count,
    truck_model_sha256:trucks?groupDigest({category:"Грузовые",...trucks}).model_year_sha256:
      t?.model_year_sha256??(count===0?hash("[]"):null)};
}
export function projectSabyExportAcceptance(o,t,quality=null,{availabilityAware=false,crosscheckContacts=false}={}){
  need(o?.identity?.status==="matched_export"&&o.identity.inn===t.owner.inn&&o.identity.kpp===t.owner.kpp&&
    sabyNameMatches(o.identity.name,t.owner.name)&&/^[a-f0-9]{64}$/.test(o.file_sha256||""),"EXPORT_OWNER");
  const fin=validSabyFinancialEvidence(o.live_evidence?.financials),staff=integer(o.financials?.employees);
  const whole=verifiedSabyVehicleFleet(o.fleet?.inventory),partial=whole?null:verifiedSabyVehiclePartial(o.fleet?.partial);
  return {inn:t.owner.inn,status:"verified",owner:{inn:t.owner.inn,name:t.owner.name,kpp:t.owner.kpp,source_url:t.owner.source_url},
    id:t.id,file_sha256:o.file_sha256,...contactHashes(o.contacts),
    revenue_rub:fin?.revenue_rub??null,revenue_year:fin?.revenue_year??null,
    ...(o.live_evidence?.pending_finance_proof?{revenue_evidence_source:"pending_same_visit"}:{}),
    employees:staff??fin?.employees??null,employee_conflict:staff!==null&&fin?.employees!=null&&staff!==fin.employees,
    fleet:fleetProjection(whole,partial,null),exported_rows:integer(o.fleet?.exported_rows)??0,
    file_source:o.file_source??"automated",
    ...(availabilityAware?{fleet_section_unavailable:t.selected_request?.fleet_unavailable===true}:{}),
    ...(crosscheckContacts?{crosscheck_contacts:true}:{}),
    live_positive_total:integer(o.live_evidence?.navigation_total)??integer(o.live_evidence?.index?.count),
    prior_quality:quality?{
      missing_phones:quality.missing_prior_phones,missing_emails:quality.missing_prior_emails,
      unresolved_groups:quality.fleet.unresolved_prior_groups,changed_groups:quality.fleet.changed_prior_groups,
      truck_count:quality.fleet.truck_count_comparison,truck_models:quality.fleet.truck_model_comparison
    }:null};
}
export function projectSaby187Acceptance(record,row,elapsed_ms,{requireRepairOwner=false}={}){
  const inn=sabyInn(row["ИНН"]),name=String(row["Организация"]||"").trim();
  const route=safeSabyNavigationUrl(record?.verified_navigation_url||record?.source_url);
  if(record?.identity?.verified!==true||record.identity.inn!==inn||
    !sabyNameMatches(record.identity.name,name)||!route)
    return {inn,status:"review",elapsed_ms,reason:"identity_unverified"};
  const fin=validSabyFinancialEvidence(record.financials),whole=verifiedSabyVehicleFleet(record.vehicle_fleet),
    partial=whole?null:verifiedSabyVehiclePartial(record.vehicle_fleet_partial);
  const kpp=/^\d{9}$/.test(record.identity.kpp||"")?record.identity.kpp:null;
  const proof=record.repair_owner_proof;
  const fresh=proof?.verified===true&&kpp!==null&&proof.kpp===kpp&&proof.inn===inn&&
    sabyNameMatches(proof.name,record.identity.name)&&proof.source_url===route&&
    Number.isFinite(Date.parse(proof.verified_at))&&Number.isFinite(Date.parse(record.collected_at))&&
    Date.parse(proof.verified_at)<=Date.parse(record.collected_at)&&
    Date.parse(record.collected_at)-Date.parse(proof.verified_at)<=180000;
  if(requireRepairOwner&&!fresh)return {inn,status:"review",elapsed_ms,reason:"repair_owner_proof_missing"};
  return {inn,status:"verified",elapsed_ms,owner:{inn,name:record.identity.name,kpp,source_url:route},
    ...(fresh?{owner_proof:"fresh_scoped_owner",owner_verified_at:proof.verified_at}:{}),
    ...contactHashes(record.contacts?.status==="collected"?record.contacts:null),
    revenue_rub:fin?.revenue_rub??null,revenue_year:fin?.revenue_year??null,
    employees:fin?.employees??null,employee_conflict:false,
    fleet:fleetProjection(whole,partial,verifiedTrucks(record))};
}
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
function validRow(r){
  if(!r||!/^\d{10}$/.test(r.inn||"")||!["verified","review"].includes(r.status))return false;
  if(r.status==="review")return true;
  return r.owner?.inn===r.inn&&typeof r.owner.name==="string"&&
    (r.owner.kpp===null||/^\d{9}$/.test(r.owner.kpp||""))&&safeSabyNavigationUrl(r.owner.source_url)===r.owner.source_url&&
    [r.phones,r.emails].every(a=>Array.isArray(a)&&a.every(hex)&&new Set(a).size===a.length)&&
    [r.revenue_rub,r.revenue_year,r.employees].every(n=>n===null||integer(n)!==null)&&
    (r.revenue_rub===null)===(r.revenue_year===null)&&typeof r.employee_conflict==="boolean"&&
    r.fleet&&typeof r.fleet.full_inventory==="boolean"&&
    (r.fleet.index_total===null||integer(r.fleet.index_total)>0)&&
    (r.fleet.truck_count===null||integer(r.fleet.truck_count)!==null)&&
    (r.fleet.truck_model_sha256===null||hex(r.fleet.truck_model_sha256))&&
    Array.isArray(r.fleet.categories)&&Array.isArray(r.fleet.groups)&&
    r.fleet.groups.every(g=>hex(g.model_year_sha256)&&integer(g.count)>0);
}
export function compareSabyExportAcceptance({ids,baseline,candidate,baselineMs,candidateMs,baselineComplete,candidateComplete,singleVisit=false}={}){
  need(Array.isArray(ids)&&ids.length>=2&&ids.length<=30&&new Set(ids).size===ids.length&&
    ids.every(x=>/^\d{10}$/.test(x))&&Number.isSafeInteger(baselineMs)&&baselineMs>0&&
    Number.isSafeInteger(candidateMs)&&candidateMs>0&&typeof baselineComplete==="boolean"&&typeof candidateComplete==="boolean","CONFIG");
  for(const rows of [baseline,candidate]){
    need(Array.isArray(rows)&&rows.every(r=>validRow(r)&&ids.includes(r.inn))&&
      new Set(rows.map(r=>r.inn)).size===rows.length,"ROWS");
  }
  const bmap=new Map(baseline.map(r=>[r.inn,r])),cmap=new Map(candidate.map(r=>[r.inn,r]));
  const rows=ids.map(inn=>{
    const b=bmap.get(inn),c=cmap.get(inn),issues=[];
    if(b?.status!=="verified"||c?.status!=="verified"){
      if(b?.status==="verified")issues.push("baseline_verified_candidate_missing");
      if(c?.status!=="verified")issues.push("candidate_unverified");
      if(b?.status!=="verified")issues.push("baseline_unverified");
      return {inn,baseline:b?.status??"unprocessed",candidate:c?.status??"unprocessed",issues,
        lost_phones:null,lost_emails:null,added_phones:null,added_emails:null};
    }
    const same=sabyNameMatches(b.owner.name,c.owner.name)&&
      (!b.owner.kpp||b.owner.kpp===c.owner.kpp)&&
      compareSabyVerifiedFleetDetail(b.owner.source_url,c.owner.source_url).ok;
    if(!same)issues.push("card_identity_not_comparable");
    const lost_phones=b.phones.filter(x=>!c.phones.includes(x)).length,lost_emails=b.emails.filter(x=>!c.emails.includes(x)).length;
    if(lost_phones)issues.push("phones_lost");
    if(lost_emails)issues.push("emails_lost");
    if(b.revenue_rub!==null&&(b.revenue_rub!==c.revenue_rub||b.revenue_year!==c.revenue_year))issues.push("annual_revenue_missing_or_changed");
    if(b.employees!==null&&b.employees!==c.employees)issues.push("employees_missing_or_changed");
    if(c.employee_conflict)issues.push("employee_source_conflict");
    const bf=b.fleet,cf=c.fleet;
    if(bf.truck_count!==null&&bf.truck_count!==cf.truck_count)issues.push("truck_count_missing_or_changed");
    if(bf.truck_model_sha256!==null&&bf.truck_model_sha256!==cf.truck_model_sha256)issues.push("truck_models_missing_or_changed");
    if(bf.index_total!==null&&(bf.index_total!==cf.index_total||
      JSON.stringify([...bf.categories].sort((a,b)=>a.category.localeCompare(b.category)))!==
      JSON.stringify([...cf.categories].sort((a,b)=>a.category.localeCompare(b.category)))))issues.push("category_index_missing_or_changed");
    if(bf.full_inventory&&!cf.full_inventory)issues.push("full_inventory_lost");
    if(bf.groups.some(g=>!cf.groups.some(x=>x.category===g.category&&x.count===g.count&&
      x.model_year_sha256===g.model_year_sha256)))issues.push("verified_category_models_lost_or_changed");
    // All positive exported rows must have their own contemporaneous
    // independent index; equal historical raw counts are not enough.
    if(c.exported_rows>0&&cf.index_total!==c.exported_rows)issues.push("export_inventory_not_independently_reconciled");
    if(c.live_positive_total>0&&c.live_positive_total!==c.exported_rows)issues.push("live_total_export_conflict");
    const prior=c.prior_quality;
    if(prior?.missing_phones>0)issues.push("prior_phones_lost");
    if(prior?.missing_emails>0)issues.push("prior_emails_lost");
    if(prior?.unresolved_groups>0||prior?.changed_groups>0)issues.push("prior_verified_groups_unresolved");
    if(["unavailable","changed"].includes(prior?.truck_count)||["unavailable","changed"].includes(prior?.truck_models))
      issues.push("prior_verified_trucks_unresolved");
    if(c.file_source!=="automated"&&!(singleVisit&&c.file_source==="card_only"))issues.push("not_automated");
    if(singleVisit)for(const issue of c.single_visit_issues||[])if(!issues.includes(issue))issues.push(issue);
    return {inn,baseline:"verified",candidate:"verified",issues,lost_phones,lost_emails,
      added_phones:c.phones.filter(x=>!b.phones.includes(x)).length,
      added_emails:c.emails.filter(x=>!b.emails.includes(x)).length};
  });
  const sum=k=>rows.reduce((n,r)=>n+(r[k]??0),0);
  const counts=source=>({
    verified:source.filter(r=>r.status==="verified").length,
    phones:source.reduce((n,r)=>n+(r.phones?.length||0),0),
    emails:source.reduce((n,r)=>n+(r.emails?.length||0),0),
    annual_revenue:source.filter(r=>r.status==="verified"&&r.revenue_rub!==null).length,
    employees:source.filter(r=>r.status==="verified"&&r.employees!==null).length,
    indexed_fleets:source.filter(r=>r.fleet?.index_total!=null).length,
    complete_fleets:source.filter(r=>r.fleet?.full_inventory===true).length
  });
  const speedup=baselineMs/candidateMs;
  const complete=baselineComplete&&candidateComplete&&baseline.length===ids.length&&candidate.length===ids.length;
  const quality=complete&&rows.every(r=>r.issues.length===0);
  return {version:1,scope:"matched_single_full_card_visit_vs_export_pipeline",companies:ids.length,
    baseline_ms:baselineMs,candidate_ms:candidateMs,
    raw_wall_ratio:Math.round(speedup*100)/100,speedup:complete?Math.round(speedup*100)/100:null,
    baseline:counts(baseline),candidate:counts(candidate),lost_phones:sum("lost_phones"),lost_emails:sum("lost_emails"),
    added_phones:sum("added_phones"),added_emails:sum("added_emails"),
    complete,quality_pass:quality,target_5x_met:complete&&speedup>=5,
    acceptance_pass:quality&&speedup>=5,rows};
}
