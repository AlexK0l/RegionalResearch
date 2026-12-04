// Fixed experimental cohort, never a production selection policy.
// Uses only trusted prior counts to make the large-fleet question
// measurable. Both algorithms receive the EXACT same selected plan.
import {validateSabyExportPilot} from "./sabyExportPilot.js";
import {SABY_SIZE_POLICY,SABY_SIZE_ORDER} from "./sabyFleetAcceptance.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_SIZE_"+c);};
export function describeSabySizePilot(plan){
  const p=validateSabyExportPilot(plan),c=p.cohort;
  need(c.size_policy===SABY_SIZE_POLICY,"POLICY");
  const selected=Object.fromEntries(SABY_SIZE_ORDER.map(k=>[k,0]));
  for(const e of c.selected)selected[e.size_band]++;
  const big=selected.large+selected.medium;
  return {region:c.region,checkpoint:c.source_checkpoint,companies:c.selected.length,
    available:c.size_available,selected,known_20_plus:big,known_100_plus:selected.large,
    known_count_sum:c.selected.reduce((n,e)=>n+(e.size_count??0),0),
    distinct_positive_bands:["small","medium","large"].filter(k=>selected[k]>0).length,
    unknown_or_zero_truck_controls:selected.no_trusted_card+selected.fleet_review+selected.fleet_missing+selected.zero_control,
    suitable:c.selected.length===30&&big>=3&&c.selected.length-big>=3&&
      selected.small>=1&&selected.no_trusted_card+selected.fleet_review+selected.fleet_missing+selected.zero_control>=1};
}
// Deterministic selection before any browser access. Prefer diversity of
// verified positive sizes and then more large/medium controls, not prior
// successful exports. Never discard unknown controls to maximize speed.
export function chooseSabySizePilot(plans){
  need(Array.isArray(plans)&&plans.length<=12,"INPUT");
  const entries=plans.map(plan=>({plan,description:describeSabySizePilot(plan)}));
  need(new Set(entries.map(e=>e.description.region)).size===entries.length,"DUPLICATE_REGION");
  const ranked=entries.filter(e=>e.description.suitable).sort((a,b)=>
    b.description.distinct_positive_bands-a.description.distinct_positive_bands||
    b.description.known_100_plus-a.description.known_100_plus||
    b.description.known_20_plus-a.description.known_20_plus||
    a.description.region.localeCompare(b.description.region,"ru"));
  return {plan:ranked[0]?.plan??null,regions:entries.map(e=>e.description)};
}


// Compare disjoint company work intervals from the exact complete
// same-visit run against the pinned baseline's individual elapsed_ms.
// Whole wall time remains the only speed acceptance denominator.
export function summarizeSabySizePerformance({journal,baseline,candidate,comparison}={}){
  const cohort=journal?.pilot?.cohort,report=journal?.report;
  need(cohort?.size_policy===SABY_SIZE_POLICY&&Array.isArray(cohort.selected)&&
    Array.isArray(report?.events)&&Number.isSafeInteger(report.wall_ms)&&report.wall_ms>0&&
    Array.isArray(baseline)&&Array.isArray(candidate)&&Array.isArray(comparison?.rows),"TIMING_INPUT");
  const times=readSabySizeCompanyIntervals(journal);
  const ids=cohort.selected.map(e=>String(e.row["ИНН"])),known=new Set(ids);
  const bmap=new Map(baseline.map(r=>[r.inn,r])),cmap=new Map(candidate.map(r=>[r.inn,r])),
    qmap=new Map(comparison.rows.map(r=>[r.inn,r]));
  need(cmap.size===candidate.length&&cmap.size===ids.length&&qmap.size===comparison.rows.length&&qmap.size===ids.length&&
    bmap.size===baseline.length&&baseline.every(b=>known.has(b.inn))&&ids.every(inn=>cmap.has(inn)&&qmap.has(inn)),
    "TIMING_COMPARISON");
  const groups=[];
  for(const band of SABY_SIZE_ORDER){
    const members=cohort.selected.filter(e=>e.size_band===band);
    if(!members.length)continue;
    const matched=members.filter(e=>{
      const b=bmap.get(String(e.row["ИНН"]));
      return b&&Number.isSafeInteger(b.elapsed_ms)&&b.elapsed_ms>0;
    });
    const sums=matched.reduce((a,e)=>{
      const inn=String(e.row["ИНН"]),b=bmap.get(inn),c=cmap.get(inn),q=qmap.get(inn);
      a.baseline_work_ms+=b.elapsed_ms;a.candidate_work_ms+=times.get(inn);
      a.baseline_verified+=Number(b.status==="verified");a.candidate_verified+=Number(c.status==="verified");
      a.joint_review+=Number(b.status!=="verified"&&c.status!=="verified");
      a.baseline_verified_candidate_missing+=Number(b.status==="verified"&&c.status!=="verified");
      a.lost_phones+=q.lost_phones??0;a.lost_emails+=q.lost_emails??0;
      a.baseline_verified_with_issues+=Number(b.status==="verified"&&q.issues.length>0);
      return a;
    },{baseline_work_ms:0,candidate_work_ms:0,baseline_verified:0,candidate_verified:0,
      joint_review:0,baseline_verified_candidate_missing:0,lost_phones:0,lost_emails:0,
      baseline_verified_with_issues:0});
    groups.push({size_band:band,planned_companies:members.length,matched_companies:matched.length,
      known_prior_count_sum:members.reduce((n,e)=>n+(e.size_count??0),0),...sums,
      work_ratio:matched.length===members.length&&sums.candidate_work_ms>0?
        Math.round(100*sums.baseline_work_ms/sums.candidate_work_ms)/100:null});
  }
  const company_work_ms=[...times.values()].reduce((n,t)=>n+t,0);
  need(company_work_ms<=report.wall_ms,"TIMING_TOTAL");
  const count=fn=>candidate.filter(fn).length;
  return {version:1,scope:"diagnostic_company_work_only",wall_acceptance_unchanged:true,
    candidate_company_work_ms:company_work_ms,
    candidate_other_wall_ms:report.wall_ms-company_work_ms,
    matched_baseline_companies:groups.reduce((n,g)=>n+g.matched_companies,0),
    relative_no_regression_on_verified_baseline:baseline.length===ids.length&&baseline.some(b=>b.status==="verified")&&
      groups.reduce((n,g)=>n+g.matched_companies,0)===ids.length&&groups.every(g=>g.baseline_verified_with_issues===0),
    jointly_unverified:groups.reduce((n,g)=>n+g.joint_review,0),
    fresh_verified_companies:count(c=>c.status==="verified"),
    full_xlsx_fleet:journal.inlineRows.filter(r=>r.sources.fleet==="xlsx_same_visit_index"||r.export_full_inventory).length,
    hybrid_category_fleet:journal.inlineRows.filter(r=>r.sources.fleet==="xlsx_card_same_visit_categories").length,
    pending_finance:journal.inlineRows.filter(r=>r.sources.revenue==="pending_same_visit").length,
    groups};
}

export function readSabySizeCompanyIntervals(journal){
  const cohort=journal?.pilot?.cohort,report=journal?.report;
  need(cohort?.size_policy===SABY_SIZE_POLICY&&Array.isArray(cohort.selected)&&
    Array.isArray(journal.deferred)&&Array.isArray(report?.events)&&
    Number.isSafeInteger(report.wall_ms)&&report.wall_ms>0,"TIMING_INPUT");
  const ids=cohort.selected.map(e=>String(e.row["ИНН"])),known=new Set(ids);
  need(known.size===ids.length,"TIMING_IDS");
  const times=new Map(),sequence=[];
  let active=null,last=0;
  for(const e of report.events){
    if(!["size_company_begin","size_company_end"].includes(e?.stage))continue;
    need(known.has(e.inn)&&Number.isSafeInteger(e.offset_ms)&&e.offset_ms>=last&&e.offset_ms<=report.wall_ms,
      "TIMING_ORDER");
    last=e.offset_ms;
    if(e.stage==="size_company_begin"){
      need(!active&&!times.has(e.inn)&&ids[sequence.length]===e.inn,"TIMING_BEGIN");
      active=e;sequence.push(e.inn);
    }else{
      need(active?.inn===e.inn&&Number.isSafeInteger(e.elapsed_ms)&&e.elapsed_ms>=0&&
        e.elapsed_ms===e.offset_ms-active.offset_ms&&["terminal","deferred"].includes(e.outcome),
        "TIMING_END");
      const isDeferred=journal.deferred.some(x=>x.inn===e.inn);
      need((e.outcome==="deferred")===isDeferred,"TIMING_OUTCOME");
      times.set(e.inn,e.elapsed_ms);active=null;
    }
  }
  need(!active&&times.size===ids.length,"TIMING_COVERAGE");
  return times;
}
