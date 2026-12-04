// Monotonic invocation and durable sweep clocks. Historical stage12
// durations can include later stages and cannot be retroactively fixed.
import {createHash} from "node:crypto";
const count=x=>Number.isSafeInteger(x)&&x>=0;
const digest=ids=>createHash("sha256").update(JSON.stringify(ids)).digest("hex");
export const SABY_STAGE12_DURATION_SCOPE="stage12_invocation_v1";
export function startSabyStage12Timer(now=()=>performance.now()){
  const start=now();let stopped=null;
  return {stop(){
    if(stopped===null){
      const elapsed=Math.round(now()-start);
      if(!count(elapsed))throw Error("SABY_STAGE12_CLOCK_INVALID");
      stopped={stage12_duration_ms:elapsed,stage12_duration_scope:SABY_STAGE12_DURATION_SCOPE};
    }
    return {...stopped};
  }};
}
const components=["visit_ms","checkpoint_ms","delay_ms","session_open_ms","session_close_ms","admission_ms"];
const validPrior=(p,hash,n)=>p?.version===1&&p.plan_sha256===hash&&p.planned_companies===n&&
  count(p.recorded_active_ms)&&count(p.segment_ms)&&p.segment_ms<=p.recorded_active_ms&&
  Number.isSafeInteger(p.segments)&&p.segments>=1&&p.segments<100000&&
  typeof p.prior_time_unknown==="boolean"&&typeof p.resume_gap_unmeasured==="boolean";
export function createSabySweepClock({plannedInns,priorCursor=null,startedAt,now=()=>performance.now()}={}){
  if(!Array.isArray(plannedInns)||new Set(plannedInns).size!==plannedInns.length)
    throw Error("SABY_SWEEP_CLOCK_PLAN");
  const hash=digest(plannedInns),n=plannedInns.length,begin=startedAt??now();
  const resumed=priorCursor?.version===1&&Array.isArray(priorCursor.planned_inns)&&Array.isArray(priorCursor.attempted);
  const old=resumed&&validPrior(priorCursor.regional_clock,hash,n)?priorCursor.regional_clock:null;
  const base=old?.recorded_active_ms??0,segments=(old?.segments??0)+1;
  let previous=0;
  return {snapshot(timing,{returned=false,sweepComplete=false,enabled=true,overlapped=false}={}){
    const segment_ms=Math.round(now()-begin);
    if(!count(segment_ms)||segment_ms<previous||!count(base+segment_ms))
      throw Error("SABY_SWEEP_CLOCK_INVALID");
    previous=segment_ms;
    const recorded_active_ms=base+segment_ms;
    const prior_time_unknown=Boolean(resumed&&(!old||old.prior_time_unknown));
    const resume_gap_unmeasured=Boolean(resumed||old?.resume_gap_unmeasured);
    const breakdown=Object.fromEntries(components.map(k=>[k,count(timing?.[k])?timing[k]:null]));
    const allKnown=Object.values(breakdown).every(count);
    const componentsOverlap=overlapped||old?.components_overlap===true;
    const total=allKnown&&!componentsOverlap?Object.values(breakdown).reduce((a,b)=>a+b,0):null;
    return {version:1,plan_sha256:hash,planned_companies:n,segments,segment_ms,recorded_active_ms,
      prior_time_unknown,resume_gap_unmeasured,
      boundary:returned?"collector_return":"before_checkpoint_write",
      sweep_complete:enabled&&sweepComplete,
      full_elapsed_measured:enabled&&sweepComplete&&returned&&!prior_time_unknown&&!resume_gap_unmeasured,
      downtime_included:false,
      components_ms:breakdown,
      ...(componentsOverlap?{components_overlap:true}:{}),
      other_recorded_ms:!prior_time_unknown&&total!==null&&total<=recorded_active_ms?
        recorded_active_ms-total:null};
  }};
}
export function summarizeSabySweepAttempts(attempted,fullMasks={}){
  const visits=new Map(),phases={},masks={};
  for(const key of new Set(attempted)){
    const [phase,inn,...rest]=String(key).split(":");
    if(rest.length||!["contacts","contact_retry","details","details_retry","full","retry"].includes(phase)||
      !/^\d{10}(?:\d{2})?$/.test(inn||""))continue;
    visits.set(inn,(visits.get(inn)||0)+1);
    phases[phase]=(phases[phase]||0)+1;
    const mask=fullMasks[key];
    if(mask&&["contacts","financials","trucks"].every(k=>typeof mask[k]==="boolean")){
      const label=["contacts","financials","trucks"].filter(k=>mask[k]).join("+");
      if(label)masks[phase+":"+label]=(masks[phase+":"+label]||0)+1;
    }
  }
  const attempts=[...visits.values()].reduce((a,b)=>a+b,0);
  return {attempts,unique_visited:visits.size,repeat_visits:attempts-visits.size,
    owners_with_repeats:[...visits.values()].filter(n=>n>1).length,
    attempts_by_phase:phases,full_attempts_by_requested_sections:masks};
}
