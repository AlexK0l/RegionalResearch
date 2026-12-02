// Spreadsheet-first quality repair. Pure, read-only projections.
// Old 187 evidence is an independent source, never a new Excel receipt.
// Historical contacts remain available, but are never counted as fresh.
import {sabyInn,sabyNameMatches} from "./sabyEnrichment.js";
import {compareSabyVerifiedFleetDetail} from "./sabyFleetRouteContinuity.js";
import {safeSabyNavigationUrl} from "./sabyVisitPolicy.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_GAPS_"+c);};
const hashes=a=>Array.isArray(a)&&a.every(x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x));
const uniq=a=>[...new Set(a)].sort();
const known=x=>Number.isSafeInteger(x)&&x>=0;
const absent=(a,b)=>a.filter(x=>!b.includes(x));
const groupsEqual=(a,b)=>a.category===b.category&&a.count===b.count&&a.model_year_sha256===b.model_year_sha256;
const groupLoss=(old,fresh)=>old.filter(g=>!fresh.some(x=>groupsEqual(g,x))).length;
const signature=a=>JSON.stringify(a.map(x=>[x.category,x.count,x.model_year_sha256??null]).sort((a,b)=>a[0].localeCompare(b[0])));
const verified=x=>x?.status==="verified";
function checkReference(r){
  need(r&&/^\d{10}$/.test(r.inn||"")&&hashes(r.phones)&&hashes(r.emails)&&
    Array.isArray(r.fleet?.groups)&&r.trucks,"REFERENCE");
}
function checkProjection(p,inn){
  if(p==null)return;
  need(p.inn===inn&&["verified","review"].includes(p.status),"PROJECTION");
  if(!verified(p))return;
  need(p.owner?.inn===inn&&typeof p.owner.name==="string"&&p.owner.name.trim()&&
    typeof p.owner.source_url==="string"&&p.owner.source_url.length>0&&
    safeSabyNavigationUrl(p.owner.source_url)===p.owner.source_url&&
    (p.owner.kpp===null||/^\d{9}$/.test(p.owner.kpp||""))&&hashes(p.phones)&&hashes(p.emails)&&
    [p.revenue_rub,p.revenue_year,p.employees].every(x=>x===null||known(x))&&
    (p.revenue_rub===null)===(p.revenue_year===null)&&p.fleet&&
    typeof p.fleet.full_inventory==="boolean"&&Array.isArray(p.fleet.groups)&&Array.isArray(p.fleet.categories),"PROJECTION");
}
export function planSabyExportGaps(candidate,reference){
  checkReference(reference);checkProjection(candidate,reference.inn);
  if(!verified(candidate))return {contacts:true,financials:true,trucks:true,revenue:true,employees:true,
    reasons:["export_unavailable"]};
  const reasons=[];
  const contactsMissing=candidate.phones.length===0||candidate.emails.length===0||
    absent(reference.phones,candidate.phones).length>0||absent(reference.emails,candidate.emails).length>0;
  const contacts=contactsMissing||candidate.crosscheck_contacts===true;
  if(contactsMissing)reasons.push("contacts_missing_or_prior_gap");
  else if(contacts)reasons.push("contacts_visible_crosscheck");
  const revenue=candidate.revenue_rub===null,employees=candidate.employees===null||candidate.employee_conflict===true;
  if(revenue)reasons.push("annual_revenue_missing");
  if(employees)reasons.push("employees_missing_or_conflicting");
  const f=candidate.fleet;
  // A positively disabled Fleet control is not zero inventory. In the
  // opt-in availability-aware projection only, avoid futile active
  // traversal when neither live nor prior evidence indicates a fleet.
  // Previously verified positive/zero truck evidence still gets checked.
  const unavailable=candidate.fleet_section_unavailable===true&&candidate.exported_rows===0&&
    (candidate.live_positive_total===null||candidate.live_positive_total===0)&&
    f.index_total===null&&f.truck_count===null&&reference.trucks.count===null&&
    reference.fleet.count===null&&reference.fleet.groups.length===0;
  const trucks=!unavailable&&(!f.full_inventory||reference.trucks.count!==null&&
    (f.truck_count!==reference.trucks.count||reference.trucks.count>0&&
      f.truck_model_sha256!==reference.trucks.model_year_sha256)||
    groupLoss(reference.fleet.groups,f.groups)>0||
    reference.fleet.count!==null&&reference.fleet.count!==f.index_total||
    candidate.live_positive_total>0&&candidate.live_positive_total!==candidate.exported_rows);
  if(trucks)reasons.push("fleet_missing_or_unreconciled");
  return {contacts,financials:revenue||employees,trucks,revenue,employees,reasons};
}
function sameOwner(a,b){
  return a&&b&&a.inn===b.inn&&sabyNameMatches(a.name,b.name)&&
    (!a.kpp||a.kpp===b.kpp)&&
    compareSabyVerifiedFleetDetail(a.source_url,b.source_url).ok;
}
export function mergeSabyExportGapEvidence({candidate=null,card=null,reference,row,expectedOwner=null,gaps,repairStatus,
  reconciledFleet=null,reconciledCategories=null,categoryProofVersion=2}={}){
  checkReference(reference);checkProjection(candidate,reference.inn);checkProjection(card,reference.inn);
  need(sabyInn(row?.["ИНН"])===reference.inn&&typeof row?.["Организация"]==="string","ROW");
  need(JSON.stringify(gaps)===JSON.stringify(planSabyExportGaps(candidate,reference)),"GAP_PLAN");
  const issues=[],sources={contacts:[],revenue:null,employees:null,fleet:null};
  const x=verified(candidate)?candidate:null;
  let c=verified(card)?card:null;
  // A downloaded but rejected file never authorizes identity. Require
  // the previous verified ticket owner, if any, before using fresh card
  // evidence. Otherwise use the original 187 strict legal proof.
  const priorKpps=[row.__evidence?.saby?.inn===reference.inn?row.__evidence.saby.kpp:null,
    row.__evidence?.saby_navigation_hint?.inn===reference.inn?row.__evidence.saby_navigation_hint.kpp:null]
    .filter(k=>/^\d{9}$/.test(k||""));
  if(x)need(sabyNameMatches(row["Организация"],x.owner.name)&&
    (!expectedOwner||sameOwner(expectedOwner,x.owner)),"EXPORT_OWNER");
  if(c&&(!sabyNameMatches(row["Организация"],c.owner.name)||
    priorKpps.some(k=>k!==c.owner.kpp)||(expectedOwner&&!sameOwner(expectedOwner,c.owner))||
    (x&&!sameOwner(x.owner,c.owner)))){
    c=null;issues.push("card_identity_conflict");
  }
  // Even if an unexpected collector returned other fields, do not use
  // any section outside the actual requested gap plan.
  const phones=uniq([...(x?.phones||[]),...(gaps.contacts?c?.phones||[]:[])]),
    emails=uniq([...(x?.emails||[]),...(gaps.contacts?c?.emails||[]:[])]);
  if(x&&(x.phones.length||x.emails.length))sources.contacts.push("xlsx");
  if(gaps.contacts&&c&&(c.phones.length||c.emails.length))sources.contacts.push("card_187");
  let revenue=x?.revenue_rub??null,year=x?.revenue_year??null,staff=x?.employees??null;
  if(revenue!==null)sources.revenue=x?.revenue_evidence_source==="pending_same_visit"?
    "pending_same_visit":"verified_export_supplement";
  if(staff!==null)sources.employees="export_or_verified_supplement";
  if(c&&gaps.financials){
    if(c.revenue_rub!==null){
      if(revenue===null){revenue=c.revenue_rub;year=c.revenue_year;sources.revenue="card_187";}
      else if(revenue!==c.revenue_rub||year!==c.revenue_year)issues.push("fresh_revenue_conflict");
    }
    if(c.employees!==null){
      if(staff===null){staff=c.employees;sources.employees="card_187";}
      else if(staff!==c.employees)issues.push("fresh_employees_conflict");
    }
  }
  if(x?.employee_conflict)issues.push("export_employee_conflict");
  // Never union partial inventories from different visits. Use a whole
  // independent 187 fleet when export evidence is incomplete; retain
  // original XLSX status and report disagreements as disagreements.
  let fleet=x?.fleet??null;
  if(fleet&&(fleet.full_inventory||fleet.index_total!==null||fleet.truck_count!==null))sources.fleet="export";
  const cf=gaps.trucks?c?.fleet:null;
  if(reconciledFleet){
    need(x&&c&&gaps.trucks&&reconciledFleet.full_inventory===true&&
      reconciledFleet.index_total===x.exported_rows,"RECONCILED_FLEET");
    need(!cf?.full_inventory,"RECONCILED_CARD_CONFLICT");
    fleet=reconciledFleet;sources.fleet="xlsx_same_visit_index";
  }
  if(reconciledCategories){
    need(!reconciledFleet&&x&&c&&gaps.trucks&&cf&&!cf.full_inventory&&
      (categoryProofVersion===2?reconciledCategories.index_total===x.exported_rows:
        categoryProofVersion===3&&reconciledCategories.index_total===cf.index_total&&
        (reconciledCategories.index_total===x.exported_rows||reconciledCategories.index_total===x.live_positive_total)),
      "RECONCILED_CATEGORIES");
    fleet=reconciledCategories;sources.fleet="xlsx_card_same_visit_categories";
  }
  if(!reconciledCategories&&cf&&(cf.full_inventory||cf.index_total!==null||cf.truck_count!==null)){
    if(fleet?.full_inventory){
      if(cf.full_inventory&&(cf.index_total!==fleet.index_total||signature(cf.groups)!==signature(fleet.groups)))
        issues.push("fresh_fleet_conflict");
    }else if(cf.full_inventory||!fleet||
      fleet.index_total===null&&fleet.truck_count===null){
      fleet=cf;sources.fleet="card_187";
    }
  }
  if(x?.live_positive_total>0&&x.live_positive_total!==x.exported_rows)issues.push("export_total_conflict");
  if(!x&&!c)issues.push("identity_unverified");
  if(!phones.length)issues.push("phones_unknown");
  if(!emails.length)issues.push("emails_unknown");
  if(revenue===null)issues.push("annual_revenue_unknown");
  if(staff===null)issues.push("employees_unknown");
  if(!fleet?.full_inventory)issues.push("full_fleet_unverified");
  if(x?.fleet_section_unavailable===true&&!gaps.trucks&&!fleet?.full_inventory)
    issues.push("fleet_section_unavailable");
  if(reference.trucks.count!==null&&
    (fleet?.truck_count!==reference.trucks.count||reference.trucks.count>0&&fleet?.truck_model_sha256!==reference.trucks.model_year_sha256))
    issues.push("prior_trucks_unresolved_or_changed");
  if(groupLoss(reference.fleet.groups,fleet?.groups||[]))issues.push("prior_fleet_groups_unresolved_or_changed");
  const missingPriorPhones=absent(reference.phones,phones),missingPriorEmails=absent(reference.emails,emails);
  if(missingPriorPhones.length||missingPriorEmails.length)issues.push("prior_contacts_not_freshly_reconfirmed");
  return {inn:reference.inn,repair_status:repairStatus,sections:gaps,identity_verified:Boolean(x||c),
    export_verified:Boolean(x),card_verified:Boolean(c),sources,issues,
    fresh:{phones,emails,revenue_rub:revenue,revenue_year:year,employees:staff,fleet},
    // These are retention projections only; never count historical-only
    // values as fresh, and never write them over existing evidence.
    historical_only:{phones:missingPriorPhones,emails:missingPriorEmails},
    retained:{phones:uniq([...phones,...reference.phones]),emails:uniq([...emails,...reference.emails])},
    export_full_inventory:Boolean(x?.fleet.full_inventory||reconciledFleet),export_file_sha256:x?.file_sha256??null};
}
export function summarizeSabyExportGapRepair(rows){
  const count=fn=>rows.filter(fn).length,sum=fn=>rows.reduce((n,r)=>n+fn(r),0);
  return {companies:rows.length,export_verified:count(r=>r.export_verified),
    card_verified:count(r=>r.card_verified),identity_verified:count(r=>r.identity_verified),
    complete_fleets:count(r=>r.fresh.fleet?.full_inventory),annual_revenue:count(r=>r.fresh.revenue_rub!==null),
    employees:count(r=>r.fresh.employees!==null),fresh_phones:sum(r=>r.fresh.phones.length),
    fresh_emails:sum(r=>r.fresh.emails.length),retained_phones:sum(r=>r.retained.phones.length),
    retained_emails:sum(r=>r.retained.emails.length),historical_only_phones:sum(r=>r.historical_only.phones.length),
    historical_only_emails:sum(r=>r.historical_only.emails.length),
    unresolved_companies:count(r=>r.issues.length>0),rows:rows.map(r=>({inn:r.inn,repair_status:r.repair_status,
      sections:r.sections,sources:r.sources,issues:r.issues,fresh_phones:r.fresh.phones.length,
      fresh_emails:r.fresh.emails.length,retained_phones:r.retained.phones.length,retained_emails:r.retained.emails.length,
      annual_revenue:r.fresh.revenue_rub!==null,employees:r.fresh.employees!==null,
      complete_fleet:Boolean(r.fresh.fleet?.full_inventory)}))};
}


// The 187 collector's ordinary successful identity object can omit
// KPP. Distinguish an absent field from an actual conflicting value.
// Neither one authorizes retrospective promotion of the old data.
export function classifySabyGapOwnerHandoff({card,row,expectedOwner,candidate=null}={}){
  if(!verified(card))return "card_unverified";
  const a=expectedOwner||candidate?.owner,b=card.owner;
  if(!a||!/^\d{9}$/.test(a.kpp||""))return "no_strict_ticket";
  if(b?.inn!==a.inn||sabyInn(row?.["ИНН"])!==a.inn)return "inn_conflict";
  if(!sabyNameMatches(a.name,b.name)||!sabyNameMatches(row["Организация"],b.name))return "name_conflict";
  if(!compareSabyVerifiedFleetDetail(a.source_url,b.source_url).ok)return "route_conflict";
  const prior=[row.__evidence?.saby?.inn===a.inn?row.__evidence.saby.kpp:null,
    row.__evidence?.saby_navigation_hint?.inn===a.inn?row.__evidence.saby_navigation_hint.kpp:null]
    .filter(k=>/^\d{9}$/.test(k||""));
  if(prior.some(k=>k!==a.kpp))return "prior_kpp_conflict";
  if(b.kpp===null)return "kpp_missing";
  return b.kpp===a.kpp?"same_owner":"kpp_conflict";
}
