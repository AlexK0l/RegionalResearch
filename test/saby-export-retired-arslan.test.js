import test from "node:test";
import assert from "node:assert/strict";
import {SABY_RETIRED_ARSLAN,verifyRetiredArslanDecision} from "../src/sabyRetiredArslanPilot.js";
test("retirement is pinned to the original real journal and cannot approve another unknown submission",()=>{
  const d=SABY_RETIRED_ARSLAN;
  const j={mode:"diagnostic_only",complete:false,run:{commit:d.run_commit},pilotSha:d.pilot_sha256,
    originalHashes:{...d.original_hashes},ticket:{owner:{inn:d.inn},state:"uncertain",reason:"submission_uncertain"},
    report:{stopped:"submission_uncertain"}};
  assert.throws(()=>verifyRetiredArslanDecision({journal:{...j,originalHashes:{...j.originalHashes,ledger:"a".repeat(64)}}}),/EXACT_ORIGINAL/);
  assert.throws(()=>verifyRetiredArslanDecision({journal:{...j,ticket:{...j.ticket,owner:{inn:"7707083893"}}}}),/EXACT_ORIGINAL/);
  assert.throws(()=>verifyRetiredArslanDecision({journal:{...j,ticket:{...j.ticket,receipt_key:"a".repeat(64)}}}),/EXACT_ORIGINAL/);
  assert.throws(()=>verifyRetiredArslanDecision({journal:{...j,complete:true}}),/EXACT_ORIGINAL/);
  const ids=Array.from({length:13},(_,i)=>String(7700000000+i)).concat(d.inn,Array.from({length:16},(_,i)=>String(7800000000+i)));
  const settled=ids.slice(0,8).map(inn=>({id:inn,owner:{inn},state:"parsed",receipt_key:"a".repeat(64)}));
  const unknown={...j.ticket,id:"unknown"};
  const journal={...j,run:{...j.run,companies:ids},ticket:unknown,ledger:{items:[...settled,unknown]},
    inlineRows:settled.map(t=>({inn:t.owner.inn})),deferred:ids.slice(8,13).map(inn=>({inn})),
    missingRows:[],remaining:ids.slice(14)};
  const manifest={version:1,stamp:d.stamp,rev:d.continuation_commit,base:d.baseline_commit,
    diagnostic_only:true,new_exports:0,original_hashes:d.original_hashes,full_cohort:ids,suffix:ids.slice(13)};
  assert.throws(()=>verifyRetiredArslanDecision({journal,continuationManifest:manifest,continuationReport:{
    complete:true,original_uncertain_ticket_unresolved:true}}),/CONTINUATION_REPORT/);
});
