import test from "node:test";
import assert from "node:assert/strict";
import {sabyOwnerAcceptanceEnv} from "../src/sabyOnlyContinuation.js";
const id="21a1b37d-71a1-4341-b556-82672f1a98ba",sweep="d902599a-3838-4beb-bdf7-2dd77cbbba31";
const env={SABY_STAGE12_OWNER_ACCEPTANCE_SOURCE_JOB_ID:id,SABY_STAGE12_OWNER_ACCEPTANCE_SWEEP_ID:sweep,
  SABY_STAGE12_LOOKUP_OVERLAP:"poll",SABY_STAGE12_XLSX_PIPELINE_ENABLED:"true",STAGE13_AI_SABY_ONLY_ENABLED:"true"};
const source={saby_pass_state:{strategy:"full_card_v3",xlsx_pipeline_id:sweep,phase_index:0}};
test("acceptance only changes the pinned source/sweep, not other research",()=>{
  const selected=sabyOwnerAcceptanceEnv(env,source,id);
  assert.equal(selected.SABY_STAGE12_LOOKUP_OVERLAP,"owner");
  assert.equal(selected.SABY_STAGE12_EXPORT_MAX_PENDING,"1");
  assert.equal(selected.STAGE13_AI_SABY_ONLY_ENABLED,"false");
  assert.equal(selected.GIRBO_STAGE_ENABLED,"false");
  assert.equal(selected.SABY_INTERNAL_OWNER_ACCEPTANCE_FIRST_PASS,"true");
  const other=sabyOwnerAcceptanceEnv({...env,SABY_INTERNAL_OWNER_ACCEPTANCE_FIRST_PASS:"true"},source,"another");
  assert.equal(other.SABY_STAGE12_LOOKUP_OVERLAP,"poll");
  assert.equal(other.SABY_INTERNAL_OWNER_ACCEPTANCE_FIRST_PASS,"false");
  assert.throws(()=>sabyOwnerAcceptanceEnv(env,{saby_pass_state:{...source.saby_pass_state,phase_index:1}},id),/SOURCE_CHANGED/);
  assert.throws(()=>sabyOwnerAcceptanceEnv(env,{saby_pass_state:{...source.saby_pass_state,xlsx_pipeline_id:"other"}},id),/SOURCE_CHANGED/);
  assert.equal(sabyOwnerAcceptanceEnv(env,{...source,saby_continuation_source_job_id:id},"child",{memoryResume:true}).SABY_STAGE12_LOOKUP_OVERLAP,"owner");
  const atBoundary={...source,saby_continuation_source_job_id:id,saby_pass_state:{...source.saby_pass_state,phase_index:1}};
  assert.equal(sabyOwnerAcceptanceEnv(env,atBoundary,"child",{memoryResume:true}).SABY_INTERNAL_OWNER_ACCEPTANCE_FIRST_PASS,"true");
});

test("the scoped retry continues only the completed first pass and disables the failed link probe",()=>{
  const retry={...env,SABY_STAGE12_OWNER_ACCEPTANCE_PHASE:"retry"};
  const s={saby_pass_state:{...source.saby_pass_state,phase_index:1}};
  const selected=sabyOwnerAcceptanceEnv(retry,s,id);
  assert.equal(selected.SABY_STAGE12_LOOKUP_OVERLAP,"owner");
  assert.equal(selected.SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE,"retry");
  assert.equal(selected.SABY_INTERNAL_OWNER_ACCEPTANCE_FIRST_PASS,"false");
  assert.equal(selected.SABY_STAGE12_CATALOG_LINK_RESOLVER_ENABLED,"false");
  assert.equal(selected.STAGE13_AI_SABY_ONLY_ENABLED,"false");
  assert.equal(selected.GIRBO_STAGE_ENABLED,"false");
  assert.throws(()=>sabyOwnerAcceptanceEnv(retry,source,id),/SOURCE_CHANGED/);
  assert.throws(()=>sabyOwnerAcceptanceEnv({...retry,SABY_STAGE12_OWNER_ACCEPTANCE_PHASE:"unknown"},s,id),/CONFIG/);
  const resumed={...s,saby_continuation_source_job_id:id,saby_pass_state:{...s.saby_pass_state,phase_index:2}};
  assert.equal(sabyOwnerAcceptanceEnv(retry,resumed,"child",{memoryResume:true}).SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE,"retry");
  assert.equal(sabyOwnerAcceptanceEnv({...retry,SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE:"retry"},s,"other").SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE,"");
});


test("registry retry is a separately labelled exact-sweep acceptance, not the old timing benchmark",()=>{
  const retry={...env,SABY_STAGE12_OWNER_ACCEPTANCE_PHASE:"registry_retry",SABY_COMPANY_REGISTRY_ENABLED:"true",
    SABY_COMPANY_REGISTRY_BULK_ENABLED:"true"};
  const s={saby_pass_state:{...source.saby_pass_state,phase_index:1}};
  const selected=sabyOwnerAcceptanceEnv(retry,s,id);
  assert.equal(selected.SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE,"registry_retry");
  assert.equal(selected.SABY_STAGE12_LOOKUP_OVERLAP,"owner");
  assert.equal(selected.SABY_STAGE12_CATALOG_LINK_RESOLVER_ENABLED,"false");
  assert.equal(selected.GIRBO_STAGE_ENABLED,"false");
  assert.equal(selected.STAGE13_AI_SABY_ONLY_ENABLED,"false");
  assert.throws(()=>sabyOwnerAcceptanceEnv({...retry,SABY_COMPANY_REGISTRY_BULK_ENABLED:"false"},s,id),/REGISTRY_ACCEPTANCE_CONFIG/);
  assert.throws(()=>sabyOwnerAcceptanceEnv(retry,source,id),/SOURCE_CHANGED/);
  assert.equal(sabyOwnerAcceptanceEnv(retry,s,"unrelated").SABY_STAGE12_LOOKUP_OVERLAP,"poll");
  assert.equal(sabyOwnerAcceptanceEnv(retry,{...s,saby_continuation_source_job_id:id},"child",{memoryResume:true}).SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE,"registry_retry");
});
