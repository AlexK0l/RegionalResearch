// One narrowly scoped repair from the complete 2026-12-03 regional
// production log. It affects only a new child of this exact stopped job.
// All nine reviews were emitted after local download preflight reported
// a disconnected browser; their total visit time was 39ms. No data,
// confirmed receipt, company review, or actual visit may be removed.
import {createHash} from "node:crypto";
import {fullCardLedger} from "./sabyFullCardPolicy.js";
export const RYAZAN_INTERRUPTED_JOB="86297d73-af6a-4b10-977f-898ef24967ad";
const planHash="01ee8492492eaa5d2f17379d3b3de8078d731bf3d85f80c5953e63052f65dcad";
const failures=[
  ["6234183495",true,8],["6230056802",true,10],["6213013990",true,2],
  ["7709411187",false,4],["6230063729",true,2],["6234128582",true,4],
  ["6234106691",true,3],["6230117364",false,4],["6234104077",true,2]
];
const need=(ok)=>{if(!ok)throw Error("SABY_RYAZAN_CURSOR_REPAIR_MISMATCH");};
// Only invoked by an explicit audited incident attestation, never by
// heuristic duration checks or arbitrary UI/API input. The public
// continuation wrapper below pins the original production incident.
export function repairAuditedClosedBrowserCursor(source,proof){
  const {jobId,region,planHash,planCount,attemptCount,verifiedCount,companyReviews,visitMs,parsedCount,failures}=proof;
  need(/^[a-f0-9]{64}$/.test(planHash||"")&&Array.isArray(failures)&&failures.length>0&&
    failures.every(x=>Array.isArray(x)&&/^\d{10}(?:\d{2})?$/.test(x[0])&&typeof x[1]==="boolean"&&Number.isSafeInteger(x[2])&&x[2]>=0)&&
    new Set(failures.map(x=>x[0])).size===failures.length);
  const keys=failures.map(([inn])=>"full:"+inn),n=keys.length;
  const removedMs=failures.reduce((sum,x)=>sum+x[2],0);
  const raw=source?.saby_pass_state;
  // No repair on a later or already migrated checkpoint, even if the
  // parent job identifier is retained during a cooperative memory resume.
  if(raw?.closed_browser_repair?.job_id===jobId)return null;
  need(source?.region===region&&source.source_mode==="saby"&&
    ["completed","saby"].includes(source.phase)&&raw?.version===1&&raw.strategy==="full_card_v3"&&
    raw.phase_index===0&&Array.isArray(raw.planned_inns)&&raw.planned_inns.length===planCount&&
    createHash("sha256").update(JSON.stringify(raw.planned_inns)).digest("hex")===planHash&&
    raw.regional_clock?.plan_sha256===planHash&&
    Array.isArray(raw.attempted)&&raw.attempted.length===attemptCount&&
    new Set(raw.attempted).size===attemptCount&&JSON.stringify(raw.attempted.slice(-n))===JSON.stringify(keys)&&
    raw.verified_inns?.length===verifiedCount&&raw.stats?.verified===verifiedCount&&raw.stats?.review===companyReviews+n&&raw.stats?.systemicErrors===n&&
    raw.stats?.companyReviews===companyReviews&&raw.timing?.visits===attemptCount&&raw.timing?.visit_ms===visitMs&&visitMs>=removedMs&&
    raw.xlsx_metrics?.acknowledged===parsedCount&&raw.xlsx_metrics?.parsed===parsedCount);
  for(const [inn,financials] of failures){
    const mask=raw.full_card_attempts?.["full:"+inn];
    need(mask?.contacts===true&&mask?.financials===financials&&mask?.trucks===true&&
      !raw.verified_inns.includes(inn)&&!Object.hasOwn(raw.scoped_empty_searches||{},inn)&&
      source.saby_deferred_inns?.includes(inn));
  }
  const repaired=structuredClone(raw);
  fullCardLedger(repaired);
  repaired.attempted=repaired.attempted.slice(0,-n);
  for(const key of keys)delete repaired.full_card_attempts[key];
  repaired.stats.review-=n;repaired.stats.systemicErrors-=n;
  repaired.timing.visits-=n;
  repaired.timing.visit_ms-=removedMs;
  // Wall clock and checkpoint costs are real elapsed work, even though
  // the nine attempted visits were invalid. Keep those measurements.
  repaired.closed_browser_repair={version:1,job_id:jobId,restored_attempts:n,
    reason:"verified_disconnected_browser_no_search",keys:[...keys]};
  fullCardLedger(repaired);
  return repaired;
}

export function repairSabyRyazanInterruptedCursor(source,sourceJobId){
  if(sourceJobId!==RYAZAN_INTERRUPTED_JOB)return null;
  return repairAuditedClosedBrowserCursor(source,{jobId:RYAZAN_INTERRUPTED_JOB,region:"Рязанская область",
    planHash,planCount:413,attemptCount:34,verifiedCount:17,companyReviews:8,visitMs:2058069,parsedCount:15,failures});
}
