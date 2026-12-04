import test from "node:test";
import assert from "node:assert/strict";
import {identifyIncidentVisits} from "../scripts/saby-xlsx-incident-reconcile.mjs";
const mask={contacts:true,financials:false,trucks:true};
const ids=["7707083893","7702070139","7707329152"];
const base={xlsx_pipeline_id:"d902599a-3838-4beb-bdf7-2dd77cbbba31",planned_inns:ids,
  attempted:["full:"+ids[0]],full_card_attempts:{["full:"+ids[0]]:mask}};
const after={...base,attempted:ids.map(x=>"full:"+x),full_card_attempts:Object.fromEntries(ids.map(x=>["full:"+x,mask]))};
const report={first_blocked_plan:{phase:"full",visited:1},full_attempted_at_backup:3,
  blocked_visits:1,unaccounted_full_visits:1,
  rows:[{phase:"full",inn:ids[1],original_mask:mask,action:"new_individual_export_candidate"}]};
test("exact immutable cursor difference identifies unlogged visit without guessing",()=>{
  const r=identifyIncidentVisits(base,after,report);
  assert.deepEqual(r.map(x=>[x.inn,x.logged]),[[ids[1],true],[ids[2],false]]);
});
test("rejects mismatched sweep, changed masks, and unaccounted bounds",()=>{
  assert.throws(()=>identifyIncidentVisits(base,{...after,xlsx_pipeline_id:"other"},report),/CURSOR_CONTINUITY/);
  assert.throws(()=>identifyIncidentVisits(base,after,{...report,unaccounted_full_visits:0}),/LOG_RECONCILIATION/);
  assert.throws(()=>identifyIncidentVisits(base,{...after,full_card_attempts:{...after.full_card_attempts,["full:"+ids[0]]:{...mask,trucks:false}}},report),/MASK_CHANGED/);
});
