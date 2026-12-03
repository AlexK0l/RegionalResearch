import test from "node:test";
import assert from "node:assert/strict";
import {startSabyStage12Timer,createSabySweepClock,summarizeSabySweepAttempts} from "../src/sabyStageTiming.js";
const ids=["1000002634","7707083893"];
const timing={visit_ms:20,checkpoint_ms:10,delay_ms:5,session_open_ms:6,session_close_ms:2,admission_ms:7};
test("stop captures stage boundary once, not later priority or post-Saby work",()=>{
  let t=100;
  const timer=startSabyStage12Timer(()=>t);
  t=250;const a=timer.stop();t=2000;
  assert.equal(a.stage12_duration_ms,150);assert.equal(a.stage12_duration_scope,"stage12_invocation_v1");
  assert.deepEqual(timer.stop(),a);
});
test("only uninterrupted returned sweep has a complete measured clock; resume preserves recorded time without claiming downtime",()=>{
  let t=0;
  const clock=createSabySweepClock({plannedInns:ids,now:()=>t});
  t=80;
  const checkpoint=clock.snapshot(timing,{sweepComplete:true});
  assert.equal(checkpoint.recorded_active_ms,80);assert.equal(checkpoint.full_elapsed_measured,false);
  assert.equal(checkpoint.other_recorded_ms,30);
  t=100;
  const done=clock.snapshot(timing,{returned:true,sweepComplete:true});
  assert.equal(done.full_elapsed_measured,true);assert.equal(done.recorded_active_ms,100);
  t=1000;
  const resumed=createSabySweepClock({plannedInns:ids,priorCursor:{version:1,planned_inns:ids,
    attempted:["full:"+ids[0]],regional_clock:checkpoint},now:()=>t});
  t=1050;
  const r=resumed.snapshot(timing,{returned:true,sweepComplete:true});
  assert.equal(r.recorded_active_ms,130);assert.equal(r.segments,2);
  assert.equal(r.resume_gap_unmeasured,true);assert.equal(r.full_elapsed_measured,false);
  const old=createSabySweepClock({plannedInns:ids,priorCursor:{version:1,planned_inns:ids,
    attempted:["full:"+ids[0]]},now:()=>t});
  t=1100;
  assert.equal(old.snapshot(timing,{returned:true,sweepComplete:true}).prior_time_unknown,true);
  assert.equal(old.snapshot(timing,{returned:true,sweepComplete:true}).other_recorded_ms,null);
});
test("workload distinguishes unique owners, repeated visits and actual requested section masks",()=>{
  const a="full:"+ids[0],b="retry:"+ids[0],c="full:"+ids[1];
  const r=summarizeSabySweepAttempts([a,b,c,a],{
    [a]:{contacts:true,financials:true,trucks:true},
    [b]:{contacts:true,financials:false,trucks:false},
    [c]:{contacts:false,financials:true,trucks:true}
  });
  assert.equal(r.attempts,3);assert.equal(r.unique_visited,2);assert.equal(r.repeat_visits,1);
  assert.equal(r.owners_with_repeats,1);assert.deepEqual(r.attempts_by_phase,{full:2,retry:1});
  assert.equal(r.full_attempts_by_requested_sections["retry:contacts"],1);
});

test("rolling visit durations are nonadditive; report true wall time independently",()=>{
  let t=0;const c=createSabySweepClock({plannedInns:ids,now:()=>t});t=100;
  const r=c.snapshot(timing,{returned:true,sweepComplete:true,overlapped:true});
  assert.equal(r.recorded_active_ms,100);assert.equal(r.full_elapsed_measured,true);
  assert.equal(r.components_overlap,true);assert.equal(r.other_recorded_ms,null);
});
