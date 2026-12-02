import test from "node:test";
import assert from "node:assert/strict";
import {describeSabyRegionalGoal} from "../src/sabyRegionalGoal.js";
const report={scope:"matched_187_full_card_vs_single_visit_gaps_v2",companies:30,
  baseline_ms:1094325,candidate_ms:1389219,complete:true,quality_pass:false,
  target_5x_met:false,acceptance_pass:false,
  baseline:{verified:23,phones:24,emails:26},
  candidate:{verified:23,phones:295,emails:354},
  lost_phones:1,lost_emails:2,baseline_fresh_phone_companies:19,candidate_fresh_phone_companies:18};
test("original seven-hour goal is for 648 owners, not five times the 187 pilot",()=>{
  const snapshot=structuredClone(report),r=describeSabyRegionalGoal(report);
  assert.equal(r.reference.companies,648);
  assert.deepEqual(r.reference.goals.map(x=>x.original_target_ms),[5040000,2520000]);
  assert.deepEqual(r.reference.goals.map(x=>x.sensitivity_upper_target_ms),[5760000,2880000]);
  assert.equal(r.sample.baseline.linear_projection_ms_for_648,23637420);
  assert.equal(r.sample.candidate.linear_projection_ms_for_648,30007130);
  assert.equal(r.sample.measured_relative_ratio_to_187,0.79);
  assert.equal(r.sample.baseline.illustrative_ratio_to_7h,1.07);
  assert.equal(r.sample.candidate.illustrative_ratio_to_7h,0.84);
  assert.equal(r.sample.coverage.lost_phones,1);
  assert.equal(r.sample.coverage.candidate_fresh_phone_companies,18);
  assert.equal(r.sample.quality_pass,false);
  assert.equal(r.full_region_measured,false);assert.equal(r.full_region_goal_met,null);
  assert.deepEqual(report,snapshot);
});
test("even a very fast complete pilot cannot certify the full regional goal",()=>{
  const r=describeSabyRegionalGoal({...report,candidate_ms:10000,quality_pass:true,
    target_5x_met:true,acceptance_pass:true});
  assert.equal(r.sample.legacy_matched_acceptance_pass,true);
  assert.equal(r.full_region_goal_met,null);
  assert.equal(r.full_region_measured,false);
});
test("incomplete or invalid timing produces no linear extrapolation",()=>{
  for(const p of [{...report,complete:false},{...report,companies:0},
    {...report,baseline_ms:0},{...report,candidate_ms:NaN},null]){
    const r=describeSabyRegionalGoal(p);
    assert.equal(r.sample_complete,false);assert.equal(r.sample,null);
    assert.equal(r.full_region_goal_met,null);
  }
});
