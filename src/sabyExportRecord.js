// Production-shaped evidence materialization, exercised in an isolated
// pilot only. Never write a row, query a browser, or treat a digest as a
// contact/model value. Rebuild the validated same-visit projection from
// the actual in-memory parser result and guarded card observation.
import {isDeepStrictEqual as equal} from "node:util";
import {createHash} from "node:crypto";
import {sabyInn,sabyNameMatches,applySabyEnrichment,verifiedTrucks} from "./sabyEnrichment.js";
import {parsePhoneEntries} from "./phoneExport.js";
import {parseEmailEntries,companyEmailCell} from "./emailContact.js";
import {validSabyFinancialEvidence} from "./sabyFinancials.js";
import {verifiedSabyVehicleFleet,verifiedSabyVehiclePartial} from "./sabyVehicleInventory.js";
import {fleetProjection,projectSaby187Acceptance,projectSabyExportAcceptance} from "./sabyExportAcceptance.js";
import {summarizeSabyExportPilot} from "./sabyExportPilot.js";
import {makeSabySingleVisitRow} from "./sabyExportSingleVisit.js";
import {compareSabyVerifiedFleetDetail} from "./sabyFleetRouteContinuity.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_RECORD_"+c);};
const hash=x=>createHash("sha256").update(String(x)).digest("hex");
const normalized=x=>String(x??"").replace(/\s+/gu," ").trim().toLowerCase();
const uniq=x=>[...new Set(x)];
const digests=x=>uniq(x.map(hash)).sort();
const contactValues=c=>({
  phones:uniq((c?.phones||[]).flatMap(x=>parsePhoneEntries(x).map(p=>p.phone))),
  emails:uniq((c?.emails||[]).map(normalized).filter(x=>/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(x)))
});
const sameGroup=(a,b)=>a?.category===b?.category&&a?.count===b?.count&&
  a?.model_year_sha256===b?.model_year_sha256;
const groupProjection=g=>fleetProjection(verifiedSabyVehicleFleet({status:"verified",count:g.count,groups:[g]}),null,null).groups[0];
function rawExportGroups(fleet){
  return (fleet?.groups||[]).flatMap(g=>{
    if(!Array.isArray(g.vehicles)||g.model_rows!==g.count)return [];
    const validated=verifiedSabyVehicleFleet({status:"verified",count:g.count,groups:[{
      category:g.category,count:g.count,vehicles:g.vehicles.map(v=>({model:v.label,year:v.year??null}))}]});
    return validated?.groups||[];
  });
}
function reconstructFleet(entry,observation,cardRecord){
  const wanted=entry.fresh.fleet;
  if(!wanted)return {whole:null,partial:null,trucks:null};
  const exportGroups=rawExportGroups(observation?.fleet);
  const cw=verifiedSabyVehicleFleet(cardRecord?.vehicle_fleet),
    cp=verifiedSabyVehiclePartial(cardRecord?.vehicle_fleet_partial);
  const cardGroups=cw?.groups||cp?.groups||[];
  const cardTrucks=verifiedTrucks(cardRecord);
  const source=entry.sources.fleet;
  const exportAllowed=["export","xlsx_same_visit_index","xlsx_card_same_visit_categories"].includes(source);
  const cardAllowed=["card_187","xlsx_card_same_visit_categories"].includes(source);
  const selected=new Set(entry.fleet_category_proof?.selected_categories||[]);
  const groups=wanted.groups.map(g=>{
    const options=[
      ...(cardAllowed?cardGroups:[]),
      ...(exportAllowed&&(source!=="xlsx_card_same_visit_categories"||selected.has(g.category))?exportGroups:[])
    ];
    const raw=options.find(x=>x.category===g.category&&x.count===g.count&&sameGroup(groupProjection(x),g));
    need(raw,"GROUP_VALUES");
    return raw;
  });
  const whole=wanted.full_inventory?verifiedSabyVehicleFleet({status:"verified",count:wanted.index_total,groups}):null;
  const partial=!wanted.full_inventory&&wanted.index_total!==null?verifiedSabyVehiclePartial({
    status:"partial",announced_count:wanted.index_total,categories:wanted.categories,groups}):null;
  need(!wanted.full_inventory||whole,"WHOLE_FLEET");
  need(wanted.index_total===null||whole||partial,"PARTIAL_FLEET");
  let trucks=null;
  const group=groups.find(g=>g.category==="Грузовые");
  if(group)trucks={status:"verified",count:group.count,vehicles:group.vehicles};
  else if(cardAllowed&&cardTrucks)trucks={status:"verified",...cardTrucks};
  // A positive independently confirmed all-category index can establish
  // no trucks if there is no truck category, never a zero whole fleet.
  else if((whole||partial)&&wanted.truck_count===0&&!wanted.categories.some(g=>g.category==="Грузовые"))
    trucks={status:"verified",count:0,vehicles:[]};
  const projected=fleetProjection(whole,partial,verifiedTrucks({trucks}));
  const order=x=>({...x,categories:[...x.categories].sort((a,b)=>a.category.localeCompare(b.category)),
    groups:[...x.groups].sort((a,b)=>a.category.localeCompare(b.category))});
  need(equal(order(projected),order(wanted)),"FLEET_PROJECTION");
  return {whole,partial,trucks};
}
export function materializeSabyExportRecord({ticket,evidence,reference,row,planSha,entry,observation=null,cardRecord=null}={}){
  need(entry&&["parsed","fallback"].includes(ticket?.state)&&ticket.file_source!=="operator_supplied"&&
    ticket.owner?.inn===sabyInn(row?.["ИНН"])&&sabyNameMatches(ticket.owner.name,row?.["Организация"]),
    "OWNER");
  const saved=row.__evidence?.saby;
  if(saved?.inn===ticket.owner.inn&&saved.source_url)
    need(compareSabyVerifiedFleetDetail(saved.source_url,ticket.owner.source_url).ok&&
      (!saved.kpp||saved.kpp===ticket.owner.kpp),"STORED_OWNER");
  if(ticket.state==="parsed"){
    need(observation&&observation.file_sha256===ticket.file_sha256&&observation.file_source!=="operator_supplied"&&
      equal(observation.fleet,evidence.vehicle?.fleet),"WORKBOOK");
    const quality=summarizeSabyExportPilot(observation,reference);
    const candidate=projectSabyExportAcceptance(observation,ticket,quality,{availabilityAware:true,crosscheckContacts:true});
    need(equal(candidate,evidence.candidate),"WORKBOOK_PROJECTION");
  }else need(!observation&&!evidence.candidate,"REJECTED_WORKBOOK");
  let card=null;
  if(cardRecord){
    card=projectSaby187Acceptance(cardRecord,row,entry.card_evidence?.elapsed_ms??1,{requireRepairOwner:true});
    need(equal(card,entry.card_evidence),"CARD_PROJECTION");
  }else{
    need(entry.card_evidence?.status!=="verified","CARD_VALUES");
    card=entry.card_evidence??null;
  }
  const rebuilt=makeSabySingleVisitRow({ticket,evidence,reference,row,planSha,card,
    repairStatus:entry.repair_status,elapsedMs:entry.elapsed_ms,
    fleetProof:entry.fleet_index_proof??null,categoryProof:entry.fleet_category_proof??null});
  need(equal(rebuilt,entry),"MERGE_PROJECTION");
  if(!entry.identity_verified)return null;
  need(!entry.issues.includes("card_identity_conflict"),"CARD_OWNER");
  const x=contactValues(entry.export_verified?observation?.contacts:null);
  const c=contactValues(entry.card_verified&&entry.sections.contacts&&cardRecord?.contacts?.status==="collected"?
    cardRecord.contacts:null);
  const phones=uniq([...x.phones,...c.phones]),emails=uniq([...x.emails,...c.emails]);
  need(equal(digests(phones),entry.fresh.phones)&&equal(digests(emails),entry.fresh.emails),"CONTACT_VALUES");
  const f=entry.fresh;
  const revenueConflict=entry.issues.includes("fresh_revenue_conflict");
  const staffConflict=entry.issues.some(x=>["fresh_employees_conflict","export_employee_conflict"].includes(x));
  const financials=validSabyFinancialEvidence({status:"collected",
    ...(!revenueConflict&&f.revenue_rub!==null?{revenue_rub:f.revenue_rub,revenue_year:f.revenue_year}:{}),
    ...(!staffConflict&&f.employees!==null?{employees:f.employees}:{})});
  const fleetConflict=entry.issues.includes("fresh_fleet_conflict");
  const {whole,partial,trucks}=fleetConflict?{whole:null,partial:null,trucks:null}:reconstructFleet(entry,observation,cardRecord);
  return {source:"SABY",source_url:ticket.owner.source_url,verified_navigation_url:ticket.owner.source_url,
    identity:{inn:ticket.owner.inn,name:ticket.owner.name,kpp:ticket.owner.kpp,verified:true},
    collected_at:cardRecord?.collected_at??ticket.updated_at,
    contacts:phones.length||emails.length?{status:"collected",phones,emails,
      phone_details:entry.card_verified&&entry.sections.contacts?cardRecord?.contacts?.phone_details||[]:[]}:{
      status:"missing",phones:[],emails:[]},
    financials:financials??{status:"missing"},
    trucks:trucks??{status:"missing"},
    ...(whole?{vehicle_fleet:whole}:partial?{vehicle_fleet_partial:partial}:{}),
    errors:[...(revenueConflict||staffConflict?["financials: conflicting_sources"]:[]),
      ...(fleetConflict?["trucks: conflicting_sources"]:[])]};
}
export function auditSabyExportRowApplication({record,row,phoneOwners=new Map(),transport=true}={}){
  if(!record)return {status:"unverified",production_writes:0};
  const before=structuredClone(row),shadow=structuredClone(row);
  const owners=new Map([...phoneOwners].map(([key,value])=>[key,new Set([...value].map(x=>x===row?shadow:x))]));
  const applied=applySabyEnrichment(shadow,record,{phoneOwners:owners,transport});
  need(applied.status==="ok"&&equal(row,before),"APPLICATION");
  const current=contactValues(record.contacts),saved=shadow.__evidence?.saby;
  const observed=contactValues(saved),visiblePhones=parsePhoneEntries(shadow["Телефон"]).map(x=>x.phone),
    visibleEmails=parseEmailEntries(companyEmailCell(shadow));
  const missing=(a,b)=>a.filter(x=>!b.includes(x)).length;
  return {status:"applied_in_memory",fresh_phones:current.phones.length,fresh_emails:current.emails.length,
    evidence_phones_missing:missing(current.phones,observed.phones),
    evidence_emails_missing:missing(current.emails,observed.emails),
    visible_phones_missing:missing(current.phones,visiblePhones),
    visible_emails_missing:missing(current.emails,visibleEmails),
    phone_conflicts:applied.phoneConflicts,
    previously_visible_phones_lost:missing(parsePhoneEntries(before["Телефон"]).map(x=>x.phone),visiblePhones),
    previously_visible_emails_lost:missing(parseEmailEntries(companyEmailCell(before)),visibleEmails),
    verified_vehicles:applied.verifiedVehicles??null,
    revenue_added:applied.revenueAdded,employees_added:applied.employeesAdded,
    production_writes:0};
}
