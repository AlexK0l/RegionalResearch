import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {auditSabyRegionalRouting} from "../src/sabyRegionalRouteAudit.js";
const h=x=>createHash("sha256").update(String(x)).digest("hex");
const ids=["1000001084","7707083893","1000002634"];
const fleet={index_total:null,full_inventory:false,categories:[],groups:[],truck_count:null,truck_model_sha256:null};
function fixture(timed=true){
  const owners=ids.map((inn,i)=>({inn,name:"Test "+i,kpp:"100001001",source_url:
    "https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-00000000000"+(i+1)}));
  const baseline=ids.map((inn,i)=>({inn,owner:owners[i],status:"verified",phones:[h("7495000000"+i)],
    emails:[h("mail"+i+"@example.test")],revenue_rub:1000,revenue_year:2025,employees:4,fleet,elapsed_ms:1000}));
  const candidates=ids.map((inn,i)=>({inn,id:"id"+i,status:"verified",file_sha256:h("file"+i),
    exported_rows:0,live_positive_total:null,file_source:"automated"}));
  const ledger={items:ids.map((inn,i)=>({id:"id"+i,owner:owners[i],state:"parsed",
    receipt_key:h("receipt"+i),file_sha256:candidates[i].file_sha256}))};
  const selected=ids.map((inn,i)=>({row:{"ИНН":inn,"Организация":owners[i].name,
    "Телефон":i===0?"":i===1?"74950000001":"74950000002; 74950000003",
    "Электронная почта":i===2?"prior@example.test":""}}));
  const references=ids.map((inn,i)=>({inn,phones:[],fleet:{count:i===2?150:null},trucks:{count:null}}));
  const inlineRows=ids.map((inn,i)=>({inn,ticket_id:"id"+i,receipt_key:ledger.items[i].receipt_key,
    terminal_state:"parsed",export_verified:true,card_verified:false,identity_verified:true,
    export_file_sha256:candidates[i].file_sha256,repair_status:"same_visit_attempted",
    issues:i===1?["prior_contacts_not_freshly_reconfirmed"]:[],
    fresh:{phones:i===1?[h("74950000002")]:[...baseline[i].phones,h("new"+i)],
      emails:baseline[i].emails,revenue_rub:1000,revenue_year:2025,employees:4,fleet}}));
  const events=ids.flatMap((inn,i)=>[
    {stage:"size_company_begin",inn,offset_ms:i*2000},
    {stage:"prepare",inn,elapsed_ms:400},{stage:"save_to_ready",inn,elapsed_ms:400},
    {stage:"size_company_end",inn,offset_ms:i*2000+1500,elapsed_ms:1500,outcome:"terminal"}
  ]);
  const journal={complete:true,run:{companies:ids},ledger,inlineRows,deferred:[],
    pilot:{cohort:{region:"Synthetic",selected,...(timed?{size_policy:"known_fleet_size_strata_v1"}:{})},references},
    report:{events:timed?events:events.filter(e=>!e.stage.startsWith("size_")),wall_ms:6200}};
  const comparison={complete:true,rows:ids.map((inn,i)=>({inn,issues:i===1?["phones_lost"]:[],
    lost_phones:i===1?1:0,lost_emails:0,added_phones:1,added_emails:0}))};
  return {journal,baseline,candidates,comparison};
}
test("routing is a frozen-input counterfactual, with exact time and no hidden acceptance change",()=>{
  const f=fixture(),before=structuredClone(f),r=auditSabyRegionalRouting(f);
  assert.deepEqual(f,before);
  assert.equal(r.policy_selected_for_production,null);
  assert.equal(r.wall_time_estimated,false);assert.equal(r.measured_company_intervals_available,true);
  const card=r.policies.find(p=>p.policy==="card_only"),all=r.policies.find(p=>p.policy==="all_excel"),
    missing=r.policies.find(p=>p.policy==="excel_no_prior_phone"),
    one=r.policies.find(p=>p.policy==="excel_at_most_one_prior_phone");
  assert.equal(card.work_ms,3000);assert.equal(all.work_ms,4500);
  assert.equal(all.lost_baseline_phones,1);
  assert.equal(all.shared_fresh_phone_hashes,1);assert.equal(all.fresh_phones_with_competing_frozen_owner,1);
  assert.equal(missing.excel_companies,1);assert.equal(missing.work_ms,3500);
  assert.equal(missing.lost_baseline_phones,0);assert.equal(missing.companies_gaining_first_phone,1);
  assert.equal(one.excel_companies,2);assert.equal(one.lost_baseline_phones,1);
  assert.equal(r.serial_cost.prep_plus_ready_ms,2400);
  assert.equal(r.serial_cost.mean_ms_per_export,800);
});
test("no exact interval evidence means no mixed work-time estimate",()=>{
  const f=fixture(false),r=auditSabyRegionalRouting(f);
  assert.equal(r.measured_company_intervals_available,false);
  assert.ok(r.policies.every(p=>p.work_ms===null&&p.matched_work_ratio_to_card===null));
  assert.equal(r.serial_cost.prep_plus_ready_ms,2400);
  const invalid=fixture();invalid.journal.report.events[3].elapsed_ms++;
  assert.throws(()=>auditSabyRegionalRouting(invalid),/TIMING_END/);
});
