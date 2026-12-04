// Compare the actual final fresh Excel + same-card projection, not the
// unaugmented workbook and never historical-only contact hashes.
import {compareSabyExportAcceptance} from "./sabyExportAcceptance.js";
import {summarizeSabySizePerformance} from "./sabyExportSizePilot.js";
import {compareSabyRegionalPhoneClaims} from "./sabyRegionalPhoneClaims.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_INLINE_ACCEPTANCE_"+c);};
const critical=new Set(["card_identity_conflict","fresh_revenue_conflict","fresh_employees_conflict",
  "export_employee_conflict","fresh_fleet_conflict","export_total_conflict",
  "prior_trucks_unresolved_or_changed","prior_fleet_groups_unresolved_or_changed","prior_contacts_not_freshly_reconfirmed"]);
const unknownFleet=()=>({index_total:null,full_inventory:false,categories:[],groups:[],
  truck_count:null,truck_model_sha256:null});
export function projectSabySingleVisitAcceptance({ids,ledger,inlineRows,deferred,candidates}={}){
  need(Array.isArray(ids)&&ids.length>=2&&new Set(ids).size===ids.length&&Array.isArray(ledger?.items)&&
    [inlineRows,deferred,candidates].every(Array.isArray),"INPUT");
  const ticketMap=new Map(ledger.items.map(t=>[t.owner.inn,t])),rowMap=new Map(inlineRows.map(r=>[r.inn,r])),
    reviewMap=new Map(deferred.map(r=>[r.inn,r])),candidateMap=new Map(candidates.map(r=>[r.inn,r]));
  need(rowMap.size===inlineRows.length&&ticketMap.size===ledger.items.length&&
    reviewMap.size===deferred.length&&candidateMap.size===candidates.length&&
    ticketMap.size===rowMap.size&&ticketMap.size+reviewMap.size===ids.length&&
    [...ticketMap.keys(),...reviewMap.keys()].every(inn=>ids.includes(inn))&&
    candidates.length===ledger.items.filter(t=>t.state==="parsed").length,"COVERAGE");
  return ids.map(inn=>{
    const t=ticketMap.get(inn),r=rowMap.get(inn),d=reviewMap.get(inn),x=candidateMap.get(inn);
    if(d){
      need(!t&&!r&&!x,"DEFERRED");
      return {inn,status:"review",reason:d.reason};
    }
    need(t&&r&&r.ticket_id===t.id&&r.receipt_key===t.receipt_key&&r.terminal_state===t.state&&
      (t.state==="parsed"?x&&r.export_verified&&x.file_sha256===t.file_sha256&&r.export_file_sha256===t.file_sha256:
        t.state==="fallback"&&!x&&!r.export_verified&&r.export_file_sha256===null),"TICKET");
    if(!r.identity_verified)return {inn,status:"review",reason:"identity_unverified"};
    need(r.export_verified||r.card_verified,"OWNER");
    const f=r.fresh;
    const issues=r.issues.filter(x=>critical.has(x));
    if(r.repair_status==="same_visit_interrupted")issues.push("same_visit_interrupted");
    return {inn,status:"verified",owner:t.owner,phones:f.phones,emails:f.emails,
      revenue_rub:f.revenue_rub,revenue_year:f.revenue_year,employees:f.employees,
      employee_conflict:issues.includes("fresh_employees_conflict")||issues.includes("export_employee_conflict"),
      fleet:f.fleet??unknownFleet(),exported_rows:x?.exported_rows??0,
      live_positive_total:x?.live_positive_total??null,
      file_source:x?.file_source??"card_only",single_visit_issues:issues};
  });
}
export function compareSabySingleVisitAcceptance({journal,baseline,candidates,baselineMs,baselineComplete}={}){
  const ids=journal.run.companies,r=journal.report;
  need(journal.complete===true&&r.inline_repair.complete===true&&r.timing_complete===true&&
    r.resume_count===undefined&&r.wall_ms===r.cumulative_wall_ms&&
    Number.isSafeInteger(r.wall_ms)&&r.wall_ms>0&&
    journal.inlineRows.every(x=>x.repair_status!=="same_visit_interrupted"),"NOT_UNINTERRUPTED");
  const final=projectSabySingleVisitAcceptance({ids,ledger:journal.ledger,inlineRows:journal.inlineRows,
    deferred:journal.deferred,candidates});
  const c=compareSabyExportAcceptance({ids,baseline,candidate:final,baselineMs,candidateMs:r.wall_ms,
    baselineComplete,candidateComplete:true,singleVisit:true});
  const regional=journal.pilot?.regional_phone_claims?compareSabyRegionalPhoneClaims({
    index:journal.pilot.regional_phone_claims,selected:journal.pilot.cohort.selected,baseline,candidate:final}):null;
  return {...c,scope:"matched_187_full_card_vs_single_visit_gaps_v2",
    ...(regional?{regional_phone_qa:regional,quality_pass:c.quality_pass&&regional.gate_pass,
      acceptance_pass:c.acceptance_pass&&regional.gate_pass}:{}),
    ...(journal.run.lookup_overlap?{lookup_overlap:journal.run.lookup_overlap}:{}),
    candidate_sources:{parsed:r.inline_repair.parsed_exports,rejected:r.inline_repair.rejected_exports,
      deferred:r.inline_repair.deferred_companies,card_only:final.filter(x=>x.file_source==="card_only").length},
    candidate_fresh_phone_companies:final.filter(x=>x.status==="verified"&&x.phones.length>0).length,
    baseline_fresh_phone_companies:baseline.filter(x=>x.status==="verified"&&x.phones.length>0).length,
    ...(journal.pilot?.cohort.size_policy==="known_fleet_size_strata_v1"&&!journal.run.lookup_overlap?{
      size_performance:summarizeSabySizePerformance({journal,baseline,candidate:final,comparison:c})
    }:{})};
}
