import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {compareSabySingleVisitAcceptance} from "../src/sabyExportSingleVisitAcceptance.js";
import {sabySingleVisitCollectionSettings} from "../src/sabyExportSingleVisit.js";
const hash=x=>createHash("sha256").update(x).digest("hex");
const ids=["1000001084","1000004600"];
function fixture(){
  const fleet={index_total:null,full_inventory:false,categories:[],groups:[],
    truck_count:0,truck_model_sha256:hash("[]")};
  const items=ids.map((inn,i)=>({id:String(i),receipt_key:hash("receipt"+i),state:i===0?"parsed":"fallback",
    owner:{inn,name:"ООО Альфа "+i,kpp:"100001001",
      source_url:"https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-"+inn.padStart(12,"0")},
    ...(i===0?{file_sha256:hash("file")}: {})}));
  const fresh={phones:[hash("phone")],emails:[hash("email")],revenue_rub:123456,revenue_year:2025,employees:4,fleet};
  const inlineRows=items.map((t,i)=>({inn:t.owner.inn,ticket_id:t.id,receipt_key:t.receipt_key,terminal_state:t.state,
    identity_verified:true,export_verified:i===0,card_verified:true,export_file_sha256:t.file_sha256??null,
    repair_status:"same_visit_attempted",issues:[],fresh:structuredClone(fresh),historical_only:{phones:[],emails:[]}}));
  const baseline=items.map(t=>({inn:t.owner.inn,status:"verified",owner:t.owner,...structuredClone(fresh),employee_conflict:false}));
  const journal={complete:true,run:{companies:ids},ledger:{items},inlineRows,deferred:[],report:{
    wall_ms:20000,cumulative_wall_ms:20000,timing_complete:true,inline_repair:{complete:true,parsed_exports:1,rejected_exports:1,deferred_companies:0}}};
  const candidates=[{inn:ids[0],file_sha256:items[0].file_sha256,file_source:"automated",exported_rows:0,live_positive_total:null}];
  return {journal,baseline,candidates,baselineMs:100000,baselineComplete:true};
}
test("single-visit paired gate compares fresh merged phones, not the original workbook alone",()=>{
  const f=fixture(),r=compareSabySingleVisitAcceptance(f);
  assert.equal(r.acceptance_pass,true);assert.equal(r.speedup,5);
  assert.equal(r.candidate_sources.card_only,1);
  assert.equal(r.candidate_fresh_phone_companies,2);
  f.journal.inlineRows[0].fresh.phones=[];
  f.journal.inlineRows[0].historical_only.phones=[hash("phone")];
  f.journal.inlineRows[0].issues=["prior_contacts_not_freshly_reconfirmed"];
  const lost=compareSabySingleVisitAcceptance(f);
  assert.equal(lost.acceptance_pass,false);assert.equal(lost.lost_phones,1);
  assert.ok(lost.rows[0].issues.includes("prior_contacts_not_freshly_reconfirmed"));
});
test("interrupted timing, deferred or rejected unmatched owner cannot pass",()=>{
  const f=fixture();f.journal.report.resume_count=1;
  assert.throws(()=>compareSabySingleVisitAcceptance(f),/NOT_UNINTERRUPTED/);
  const g=fixture();g.journal.inlineRows[1].identity_verified=false;g.journal.inlineRows[1].card_verified=false;
  assert.equal(compareSabySingleVisitAcceptance(g).acceptance_pass,false);
  const h=fixture();h.candidates[0].file_source="operator_supplied";
  assert.equal(compareSabySingleVisitAcceptance(h).acceptance_pass,false);
  const j=fixture();j.journal.inlineRows[0].issues=["fresh_fleet_conflict"];
  assert.equal(compareSabySingleVisitAcceptance(j).quality_pass,false);
});
test("isolated same-visit collector uses all categories without changing smoke or production environment",()=>{
  const settings={headless:false,publicIdentityFallback:true,fleetTreeProductionOptIn:false,
    fleetTailClickOptIn:true,fleetScreenshotPath:"secret"};
  const out=sabySingleVisitCollectionSettings(settings,{isolated:true,ready:true});
  assert.equal(out.fleetTreeProductionOptIn,true);
  assert.equal(out.fleetTailClickOptIn,false);
  assert.equal(out.fleetScreenshotPath,"");
  assert.equal(settings.fleetTreeProductionOptIn,false);
  assert.throws(()=>sabySingleVisitCollectionSettings(settings,{isolated:false,ready:true}),/COLLECTION_SCOPE/);
  assert.throws(()=>sabySingleVisitCollectionSettings(settings,{isolated:true,ready:false}),/COLLECTION_SCOPE/);
});
