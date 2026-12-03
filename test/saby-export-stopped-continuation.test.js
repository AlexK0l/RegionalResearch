import test from "node:test";
import assert from "node:assert/strict";
import {planStoppedSabyCardContinuation,compareStoppedSabyCardContinuation} from "../src/sabyExportStoppedContinuation.js";
const ids=Array.from({length:30},(_,i)=>String(7700000000+i));
function fixture(){
  const ticket={id:"unknown",owner:{inn:ids[2]},state:"uncertain",reason:"submission_uncertain"};
  // Two earlier company-local reviews; no fabricated historical receipt.
  return {mode:"diagnostic_only",complete:false,ticket,report:{stopped:"submission_uncertain",wall_ms:1000},
    run:{companies:ids},remaining:ids.slice(3),missingRows:[],inlineRows:[],ledger:{items:[ticket]},
    deferred:ids.slice(0,2).map(inn=>({inn,reason:"card_legal_name_unverified"})),
    pilot:{references:ids.map(inn=>({inn})),cohort:{selected:ids.map(inn=>({row:{"ИНН":inn}}))}}};
}
test("continuation includes unknown owner but never changes unknown ticket or invents acceptance",()=>{
  const journal=fixture(),before=structuredClone(journal);
  const p=planStoppedSabyCardContinuation(journal);
  assert.deepEqual(p.suffix,ids.slice(2));
  const review=inn=>({inn,status:"review",reason:"unverified"});
  const report=compareStoppedSabyCardContinuation({journal,candidates:[],continued:p.suffix.map(review),
    baseline:ids.map(review),continuationMs:2000,baselineMs:4000,continuationComplete:true,baselineComplete:true});
  assert.equal(report.complete,true);assert.equal(report.speedup,null);assert.equal(report.acceptance_pass,false);
  assert.equal(report.candidate_ms,3000);assert.equal(report.new_exports,0);assert.equal(report.original_uncertain_ticket_unresolved,true);
  assert.deepEqual(journal,before);
  assert.throws(()=>compareStoppedSabyCardContinuation({journal,candidates:[],continued:[review(ids[3])],
    baseline:[],continuationMs:1,baselineMs:1,continuationComplete:false,baselineComplete:false}),/OBSERVATIONS/);
});
test("ordinary completed or acknowledged receipt cannot enter diagnostic continuation",()=>{
  for(const patch of [{mode:"inline_continue"},{complete:true},{remaining:ids.slice(4)}]){
    assert.throws(()=>planStoppedSabyCardContinuation({...fixture(),...patch}),/SCOPE|ORDER/);
  }
  const j=fixture();j.ticket.receipt_key="a".repeat(64);
  assert.throws(()=>planStoppedSabyCardContinuation(j),/SCOPE/);
});

test("skipped baseline does not invent an elapsed duration or a performance ratio",()=>{
  const journal=fixture();
  const report=compareStoppedSabyCardContinuation({journal,candidates:[],continued:[],baseline:[],
    continuationMs:100,baselineMs:null,continuationComplete:false,baselineComplete:false});
  assert.equal(report.baseline_ms,null);assert.equal(report.raw_wall_ratio,null);
  assert.equal(report.mixed_observed_work_ratio,null);assert.equal(report.complete,false);
  assert.equal(report.acceptance_pass,false);
});
