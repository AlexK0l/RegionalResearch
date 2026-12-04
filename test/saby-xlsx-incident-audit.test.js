import test from "node:test";
import assert from "node:assert/strict";
import {collectBlockedVisits,incidentAction} from "../scripts/saby-xlsx-incident-audit.mjs";
const id="21a1b37d-71a1-4341-b556-82672f1a98ba",other="86297d73-af6a-4b10-977f-898ef24967ad";
const inn="7707083893";
const line=(tag,data,pid=251342)=>"2026-12-04T10:28:35+02:00 host node["+pid+"]: ["+tag+"] "+JSON.stringify(data);
const start=[line("JOB_START",{id}),line("SABY_MEMORY_GATE",{event:"granted",job_id:id,exclusive:true}),
  line("SABY_STAGE12_FRESH_PROFILE",{}),line("SABY_STAGE12_XLSX",{stage:"stage12_xlsx_session",exports_enabled:false}),
  line("SABY_SECTION_PLAN",{phase:"full",scheduled:413,visited:203})];
const visit=(x=inn)=>line("SABY_SECTION_TIMING",{inn:x,phase:"full",contacts:false,financials:false,trucks:true});
const drained="[SERVICE_SHUTDOWN_DRAINED]";
test("incident audit counts only durable timing from the exact exclusive blocked job",()=>{
  const text=[...start,line("SABY_FLEET_OUTCOME",{inn,phase:"full",status:"verified",reason:"verified"}),visit(),
    line("SABY_MEMORY_GATE",{event:"reopen_requested",job_id:id}),
    line("SABY_MEMORY_GATE",{event:"granted",job_id:other,exclusive:true}),
    line("SABY_STAGE12_XLSX",{stage:"stage12_xlsx_session",exports_enabled:false}),visit("7702070139"),
    line("SABY_MEMORY_GATE",{event:"granted",job_id:id,exclusive:true}),
    line("SABY_STAGE12_XLSX",{stage:"stage12_xlsx_session",exports_enabled:true}),visit("7702070139"),drained].join("\n");
  const r=collectBlockedVisits(text,id);
  assert.equal(r.visits.length,1);assert.equal(r.visits[0].inn,inn);assert.equal(r.visits[0].fleet.status,"verified");
  assert.equal(r.plans[0].visited,203);
});
test("audit rejects incomplete, duplicated or unscoped blocked log",()=>{
  assert.throws(()=>collectBlockedVisits([...start,visit()].join("\n"),id),/INCOMPLETE_INCIDENT_LOG/);
  assert.throws(()=>collectBlockedVisits([...start,visit(),visit(),drained].join("\n"),id),/DUPLICATE_OR_MASK/);
  assert.throws(()=>collectBlockedVisits([...start.slice(0,3),visit(),drained].join("\n"),id),/INCOMPLETE_INCIDENT_LOG/);
});
test("only no-receipt legal-entity fleet gaps are new export candidates",()=>{
  const input={inn,gaps:{contacts:false,financials:false,trucks:true},truckRequested:true};
  assert.equal(incidentAction(input),"new_individual_export_candidate");
  assert.equal(incidentAction({...input,gaps:{contacts:false,financials:false,trucks:false}}),"card_data_complete_no_replay");
  assert.equal(incidentAction({...input,review:{code:"card_legal_name_unverified"}}),"identity_or_search_review");
  assert.equal(incidentAction({...input,ticket:{state:"parsed"}}),"parsed_needs_local_import_review");
  assert.equal(incidentAction({...input,ticket:{state:"parsed"},receiptApplied:true}),"parsed_already_applied");
  assert.equal(incidentAction({...input,ticket:{state:"fallback"}}),"terminal_rejection_review_no_repeat_save");
  assert.equal(incidentAction({...input,ticket:{state:"uncertain",receipt_key:"a".repeat(64)}}),"recover_exact_receipt");
  assert.equal(incidentAction({...input,ticket:{state:"reserved"}}),"unknown_submission_manual_review");
});
