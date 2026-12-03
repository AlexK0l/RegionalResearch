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
const keys=failures.map(([inn])=>"full:"+inn);
const need=(ok)=>{if(!ok)throw Error("SABY_RYAZAN_CURSOR_REPAIR_MISMATCH");};
export function repairSabyRyazanInterruptedCursor(source,sourceJobId){
  if(sourceJobId!==RYAZAN_INTERRUPTED_JOB)return null;
  const raw=source?.saby_pass_state;
  // No repair on a later or already migrated checkpoint, even if the
  // parent job identifier is retained during a cooperative memory resume.
  if(raw?.closed_browser_repair?.job_id===RYAZAN_INTERRUPTED_JOB)return null;
  need(source?.region==="Рязанская область"&&source.source_mode==="saby"&&
    ["completed","saby"].includes(source.phase)&&raw?.version===1&&raw.strategy==="full_card_v3"&&
    raw.phase_index===0&&Array.isArray(raw.planned_inns)&&raw.planned_inns.length===413&&
    createHash("sha256").update(JSON.stringify(raw.planned_inns)).digest("hex")===planHash&&
    raw.regional_clock?.plan_sha256===planHash&&
    Array.isArray(raw.attempted)&&raw.attempted.length===34&&
    new Set(raw.attempted).size===34&&JSON.stringify(raw.attempted.slice(-9))===JSON.stringify(keys)&&
    raw.verified_inns?.length===17&&raw.stats?.verified===17&&raw.stats?.review===17&&raw.stats?.systemicErrors===9&&
    raw.stats?.companyReviews===8&&raw.timing?.visits===34&&raw.timing?.visit_ms===2058069&&
    raw.xlsx_metrics?.acknowledged===15&&raw.xlsx_metrics?.parsed===15);
  for(const [inn,financials] of failures){
    const mask=raw.full_card_attempts?.["full:"+inn];
    need(mask?.contacts===true&&mask?.financials===financials&&mask?.trucks===true&&
      !raw.verified_inns.includes(inn)&&!Object.hasOwn(raw.scoped_empty_searches||{},inn)&&
      source.saby_deferred_inns?.includes(inn));
  }
  const repaired=structuredClone(raw);
  fullCardLedger(repaired);
  repaired.attempted=repaired.attempted.slice(0,-9);
  for(const key of keys)delete repaired.full_card_attempts[key];
  repaired.stats.review-=9;repaired.stats.systemicErrors-=9;
  repaired.timing.visits-=9;
  repaired.timing.visit_ms-=failures.reduce((n,x)=>n+x[2],0);
  // Wall clock and checkpoint costs are real elapsed work, even though
  // the nine attempted visits were invalid. Keep those measurements.
  repaired.closed_browser_repair={version:1,job_id:RYAZAN_INTERRUPTED_JOB,restored_attempts:9,
    reason:"verified_disconnected_browser_no_search",keys:[...keys]};
  fullCardLedger(repaired);
  return repaired;
}
