import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {classifySabyExportReplay,summarizeSabyExportReplay} from "../src/sabyExportReplayAudit.js";
import {fleetProjection} from "../src/sabyExportAcceptance.js";
const h=x=>createHash("sha256").update(x).digest("hex");
function fixture(){
  const owner={inn:"1000001084",name:"ООО Альфа",kpp:"100001001",
    source_url:"https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000001"};
  const ticket={id:"00000000-0000-4000-8000-000000000002",state:"parsed",owner,receipt_key:h("receipt"),
    file_sha256:h("xlsx"),selected_request:{fleet_unavailable:false}};
  const unknown={index_total:null,full_inventory:false,categories:[],groups:[],truck_count:null,truck_model_sha256:null};
  const candidate={id:ticket.id,inn:owner.inn,status:"verified",owner,fleet:unknown,exported_rows:1,
    live_positive_total:1,file_sha256:ticket.file_sha256,fleet_section_unavailable:false};
  const vehicle={id:ticket.id,inn:owner.inn,file_sha256:ticket.file_sha256,fleet:{
    status:"exported",sheet_status:"visible",duplicate_vin_rows:0,exported_rows:1,model_rows:1,
    groups:[{category:"Грузовые",count:1,model_rows:1,vehicles:[{label:"КАМАЗ 5490",year:2020}]}]}};
  const full=fleetProjection({status:"verified",count:1,groups:[{category:"Грузовые",count:1,
    vehicles:[{model:"КАМАЗ 5490",year:2020}]}]},null,null);
  const card={status:"verified",owner,owner_proof:"fresh_scoped_owner",fleet:full};
  const inline={sections:{trucks:true,contacts:true},card_evidence:card,fresh:{phones:[h("phone")],emails:[]}};
  const baseline={status:"verified",owner:{...owner,kpp:null},fleet:structuredClone(full),phones:[h("phone")],emails:[h("mail")]};
  const reference={inn:owner.inn,phones:[],emails:[],fleet:{count:null,groups:[]},trucks:{count:null}};
  return {ticket,evidence:{candidate,vehicle},reference,inline,baseline};
}
test("historical exact index and all independent model-year hashes can show a possible skip, never live acceptance",()=>{
  const f=fixture(),r=classifySabyExportReplay(f);
  assert.equal(r.reason,"exact_historical_match");assert.equal(r.eligible_for_live_probe,true);
  assert.equal(r.baseline_lost_emails,1);
  const s=summarizeSabyExportReplay([r]);
  assert.equal(s.exact_historical_matches,1);assert.equal(s.possible_traversal_skips,1);
  assert.equal(s.new_exports,0);assert.equal(s.live_speedup_measured,false);assert.equal(s.acceptance_pass,false);
});
test("equal totals alone, foreign owner, changed model and missing baseline are classified rather than accepted",()=>{
  const cases=[
    [f=>{f.inline.card_evidence.fleet.categories=[{category:"Легковые",count:1}];},"category_or_count_mismatch"],
    [f=>{f.inline.card_evidence.owner={...f.ticket.owner,kpp:"100002001"};},"no_verified_same_visit_index"],
    [f=>{f.inline.card_evidence.fleet.groups[0].model_year_sha256=h("changed");},"same_visit_model_difference"],
    [f=>{f.baseline.fleet.groups[0].model_year_sha256=h("changed");},"baseline_model_difference"],
    [f=>{f.baseline.status="review";},"no_complete_independent_baseline"],
    [f=>{f.evidence.vehicle.fleet.model_rows=0;},"incomplete_export_models"],
    [f=>{f.reference.trucks={count:1,model_year_sha256:h("prior")};},"prior_or_model_validation_blocked"],
    [f=>{f.evidence.candidate.live_positive_total=2;},"pre_export_total_conflict"]
  ];
  for(const [mutate,reason] of cases){
    const f=fixture();mutate(f);
    const r=classifySabyExportReplay(f);
    assert.equal(r.reason,reason);assert.equal(r.eligible_for_live_probe,false);
  }
  const f=fixture();delete f.ticket;
  assert.equal(classifySabyExportReplay(f).reason,"no_accepted_workbook");
});
