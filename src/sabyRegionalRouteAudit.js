// Read-only historical counterfactual for routing choices. Policies use
// ONLY the frozen pre-run row/reference. Neither actual success, later
// phone counts, nor actual elapsed time can choose the source for a row.
import {createHash} from "node:crypto";
import {parsePhoneEntries} from "./phoneExport.js";
import {companyEmailCell} from "./emailContact.js";
import {projectSabySingleVisitAcceptance} from "./sabyExportSingleVisitAcceptance.js";
import {readSabySizeCompanyIntervals} from "./sabyExportSizePilot.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_ROUTE_AUDIT_"+c);};
const hash=x=>createHash("sha256").update(String(x)).digest("hex");
const count=x=>Number.isSafeInteger(x)&&x>=0;
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const policies=[
  ["card_only",()=>false],
  ["all_excel",()=>true],
  ["excel_no_prior_phone",x=>x.phones===0],
  ["excel_at_most_one_prior_phone",x=>x.phones<=1],
  ["excel_missing_phone_or_email",x=>x.phones===0||!x.email],
  ["excel_known_20_plus",x=>x.size!==null&&x.size>=20],
  ["excel_known_100_plus",x=>x.size!==null&&x.size>=100],
  ["excel_20_plus_or_at_most_one_phone",x=>x.phones<=1||x.size!==null&&x.size>=20]
];
const oldPhoneCount=r=>parsePhoneEntries(r["Телефон"]).length;
const oldEmail=r=>Boolean(companyEmailCell(r));
const knownSize=r=>r.fleet.count??(r.trucks.count>0?r.trucks.count:null);
const difference=(a,b)=>a.filter(x=>!b.includes(x)).length;
const names=["prepare","save_to_ready","download","inline_repair","open_verified","openVerified_failed"];
const positive=x=>Number.isSafeInteger(x)&&x>0;
function serialCost(journal){
  const rows=journal.report.events;
  if(!Array.isArray(rows))return null;
  const totals={};
  for(const name of names){
    const events=rows.filter(e=>e.stage===name);
    if(events.some(e=>!count(e.elapsed_ms)))return null;
    totals[name]={count:events.length,total_ms:events.reduce((a,e)=>a+e.elapsed_ms,0)};
  }
  const prep=totals.prepare,save=totals.save_to_ready;
  if(prep.count!==journal.ledger.items.length||save.count!==prep.count||!prep.count)return null;
  const serialMs=prep.total_ms+save.total_ms,mean=serialMs/prep.count;
  // In a size-timed run, each stage must belong to exactly one actual
  // reserved owner, and the two operations must fit inside that owner's
  // disjoint work interval. Old untimed logs only support aggregate
  // arithmetic, never a per-owner or parallel scheduling claim.
  if(journal.pilot?.cohort.size_policy==="known_fleet_size_strata_v1"&&!journal.run.lookup_overlap){
    const times=readSabySizeCompanyIntervals(journal);
    for(const t of journal.ledger.items){
      const p=rows.filter(e=>e.stage==="prepare"&&e.inn===t.owner.inn);
      const s=rows.filter(e=>e.stage==="save_to_ready"&&e.inn===t.owner.inn);
      if(p.length!==1||s.length!==1||p[0].elapsed_ms+s[0].elapsed_ms>times.get(t.owner.inn))return null;
    }
  }
  if(mean<=0||serialMs>journal.report.wall_ms)return null;
  const target=7*3600000/5;
  return {scope:"measured_serial_prep_and_generation_only",
    stages:totals,successful_export_count:prep.count,
    prep_plus_ready_ms:serialMs,mean_ms_per_export:Math.round(mean),
    illustrative_648_exports_ms:Math.round(mean*648),
    max_exports_with_84min_at_observed_mean_ignoring_all_other_work:Math.floor(target/mean),
    target_84min_ms:target,
    is_forecast:false,does_not_authorize_parallel_exports:true};
}
export function auditSabyRegionalRouting({journal,baseline,candidates,comparison}={}){
  const ids=journal?.run?.companies,selected=journal?.pilot?.cohort?.selected,refs=journal?.pilot?.references;
  need(journal?.complete===true&&comparison?.complete===true&&Array.isArray(ids)&&
    Array.isArray(selected)&&Array.isArray(refs)&&ids.length===selected.length&&ids.length===refs.length&&
    ids.length===baseline?.length&&ids.length===comparison.rows?.length,"INPUT");
  const final=projectSabySingleVisitAcceptance({ids,ledger:journal.ledger,inlineRows:journal.inlineRows,
    deferred:journal.deferred,candidates});
  const bm=new Map(baseline.map(r=>[r.inn,r])),cm=new Map(final.map(r=>[r.inn,r])),
    qm=new Map(comparison.rows.map(r=>[r.inn,r]));
  need([bm,cm,qm].every(m=>m.size===ids.length&&ids.every(id=>m.has(id))),"COVERAGE");
  const timed=journal.pilot.cohort.size_policy==="known_fleet_size_strata_v1"&&!journal.run.lookup_overlap;
  const times=timed?readSabySizeCompanyIntervals(journal):null;
  const timeAvailable=timed&&baseline.every(b=>positive(b.elapsed_ms))&&
    ids.every(id=>positive(times.get(id)));
  const baseMs=timeAvailable?baseline.reduce((n,r)=>n+r.elapsed_ms,0):null;
  const oldClaims=new Map();
  const features=ids.map((inn,i)=>{
    const row=selected[i].row,r=refs[i];
    need(String(row["ИНН"])===inn&&r.inn===inn,"ORDER");
    const prior=Array.from(new Set([...parsePhoneEntries(row["Телефон"]).map(x=>hash(x.phone)),...r.phones]));
    need(prior.every(hex),"PHONE_HASH");
    for(const key of prior){
      if(!oldClaims.has(key))oldClaims.set(key,new Set());
      oldClaims.get(key).add(inn);
    }
    return {inn,phones:oldPhoneCount(row),email:oldEmail(row),size:knownSize(r),
      prior};
  });
  const result=policies.map(([policy,useExcel])=>{
    const report={policy,excel_companies:0,card_companies:0,verified:0,
      companies_with_fresh_phones:0,companies_with_fresh_email:0,
      phones:0,emails:0,new_phones_vs_frozen_input:0,companies_gaining_first_phone:0,
      baseline_verified_missing:0,baseline_verified_with_issues:0,strict_issue_companies:0,
      lost_baseline_phones:0,lost_baseline_emails:0,added_baseline_phones:0,added_baseline_emails:0,
      annual_revenue:0,employees:0,complete_fleets:0,work_ms:timeAvailable?0:null,
      matched_work_ratio_to_card:null,shared_fresh_phone_hashes:0,
      fresh_phones_with_competing_frozen_owner:0};
    const claims=new Map(),conflicts=new Set();
    for(const x of features){
      const b=bm.get(x.inn),c=cm.get(x.inn),q=qm.get(x.inn),excel=useExcel(x),r=excel?c:b;
      report[excel?"excel_companies":"card_companies"]++;
      if(timeAvailable)report.work_ms+=excel?times.get(x.inn):b.elapsed_ms;
      if(excel){
        report.strict_issue_companies+=Number(q.issues.length>0);
        if(b.status==="verified"){
          report.baseline_verified_missing+=Number(c.status!=="verified");
          report.baseline_verified_with_issues+=Number(q.issues.length>0);
          // The paired comparator intentionally omits individual counts
          // when an entire previously verified owner is missing.
          report.lost_baseline_phones+=q.lost_phones??(c.status!=="verified"?b.phones.length:0);
          report.lost_baseline_emails+=q.lost_emails??(c.status!=="verified"?b.emails.length:0);
        }
        report.added_baseline_phones+=q.added_phones??0;
        report.added_baseline_emails+=q.added_emails??0;
      }else report.strict_issue_companies+=Number(b.status!=="verified");
      if(r.status!=="verified")continue;
      report.verified++;
      report.companies_with_fresh_phones+=Number(r.phones.length>0);
      report.companies_with_fresh_email+=Number(r.emails.length>0);
      report.phones+=r.phones.length;report.emails+=r.emails.length;
      report.new_phones_vs_frozen_input+=difference(r.phones,x.prior);
      report.companies_gaining_first_phone+=Number(x.phones===0&&r.phones.length>0);
      report.annual_revenue+=Number(r.revenue_rub!==null);
      report.employees+=Number(r.employees!==null);
      report.complete_fleets+=Number(r.fleet.full_inventory===true);
      for(const key of r.phones){
        if(!claims.has(key))claims.set(key,new Set());
        claims.get(key).add(x.inn);
        if([...(oldClaims.get(key)||[])].some(inn=>inn!==x.inn))conflicts.add(key);
      }
    }
    report.shared_fresh_phone_hashes=[...claims.values()].filter(x=>x.size>1).length;
    report.fresh_phones_with_competing_frozen_owner=conflicts.size;
    report.matched_work_ratio_to_card=positive(report.work_ms)?Math.round(100*baseMs/report.work_ms)/100:null;
    return report;
  });
  return {version:1,scope:"fixed_prerun_policy_counterfactual_on_historical_matched_sample",
    region:journal.pilot.cohort.region,companies:ids.length,policy_selected_for_production:null,
    measured_company_intervals_available:timeAvailable,
    wall_time_estimated:false,not_a_regional_forecast:true,acceptance_unchanged:true,
    sample_phone_owners_only:true,serial_cost:serialCost(journal),policies:result};
}
