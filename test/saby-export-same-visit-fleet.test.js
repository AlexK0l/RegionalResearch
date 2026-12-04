import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {reconcileSabySameVisitFleet,observeSabySameVisitFleetProof,validateSabySameVisitFleetProof} from "../src/sabyExportSameVisitFleet.js";
import {makeSabySingleVisitRow} from "../src/sabyExportSingleVisit.js";
import {collectSabyVehicleInventory} from "../src/sabyVehicleSummary.js";
const h=x=>createHash("sha256").update(x).digest("hex");
const inn="1000001084",name="ООО Альфа",source_url="https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000001";
const owner={inn,name,kpp:"100001001",source_url,verified:true,verified_at:"2026-12-02T10:00:00Z"};
const freshOwner={...owner,verified_at:"2026-12-02T10:00:30Z"};
const now=()=>"2026-12-02T10:00:31Z";
const unknown={index_total:null,full_inventory:false,categories:[],groups:[],truck_count:null,truck_model_sha256:null};
function fixture(){
  const ticket={id:"00000000-0000-4000-8000-000000000002",state:"parsed",owner,receipt_key:h("receipt"),
    file_sha256:h("xlsx"),selected_request:{fleet_unavailable:false},updated_at:"2026-12-02T10:00:20Z"};
  const candidate={id:ticket.id,inn,status:"verified",owner,phones:[h("phone")],emails:[h("email")],
    revenue_rub:null,revenue_year:null,employees:4,employee_conflict:false,fleet:unknown,
    file_sha256:ticket.file_sha256,file_source:"automated",exported_rows:3,live_positive_total:3,
    fleet_section_unavailable:false,crosscheck_contacts:true};
  const groups=[{category:"Грузовые",count:2,model_rows:2,vehicles:[{label:"КАМАЗ 5490",year:2020},{label:"MAN TGX",year:2021}]},
    {category:"Прицепы",count:1,model_rows:1,vehicles:[{label:"Schmitz S01",year:2018}]}];
  const vehicle={id:ticket.id,inn,file_sha256:ticket.file_sha256,fleet:{sheet_status:"visible",
    status:"exported",duplicate_vin_rows:0,exported_rows:3,model_rows:3,groups}};
  const evidence={candidate,vehicle,vehicle_sha256:h("vehicle"),comparison_sha256:h("comparison"),
    supplement_sha256:h("supplement"),rejection_sha256:null};
  const reference={inn,phones:[],emails:[],fleet:{count:null,groups:[]},trucks:{count:null}};
  const summary={count:3,groups:[{key:"1",category:"Грузовые",count:2,vehicles:null},
    {key:"2",category:"Прицепы",count:1,vehicles:[{model:"Schmitz S01",year:2018}]}]};
  return {ticket,evidence,reference,summary};
}
test("exact live categories reconcile complete XLSX rows, including incomplete card preview",async()=>{
  const f=fixture(),projected=reconcileSabySameVisitFleet(f);
  assert.equal(projected.full_inventory,true);assert.equal(projected.index_total,3);
  assert.equal(projected.truck_count,2);assert.equal(projected.groups.length,2);
  let reads=0;
  const proof=await observeSabySameVisitFleetProof({...f,readOwner:async()=>{reads++;return freshOwner;},now});
  assert.equal(reads,1);assert.deepEqual(validateSabySameVisitFleetProof({...f,proof}),projected);
  const card={...f.evidence.candidate,owner:freshOwner,owner_proof:"fresh_scoped_owner",
    owner_verified_at:"2026-12-02T10:00:25Z",fleet:unknown,revenue_rub:123000,revenue_year:2025};
  const row=makeSabySingleVisitRow({...f,row:{"ИНН":inn,"Организация":name},planSha:h("plan"),
    card,fleetProof:proof,repairStatus:"same_visit_attempted",elapsedMs:1000});
  assert.equal(row.sources.fleet,"xlsx_same_visit_index");assert.equal(row.export_full_inventory,true);
  assert.deepEqual(row.fresh.fleet,projected);assert.equal(row.fresh.revenue_rub,123000);
  assert.ok(!row.issues.includes("full_fleet_unverified"));
  assert.throws(()=>makeSabySingleVisitRow({...f,row:{"ИНН":inn,"Организация":name},planSha:h("plan"),
    card,fleetProof:{...proof,file_sha256:h("other")},repairStatus:"same_visit_attempted",elapsedMs:1000}),/FLEET_PROOF/);
});
test("same total with different category, unknown model, duplicate VIN, stale or foreign evidence cannot skip collection",async()=>{
  const changes=[
    f=>{f.summary.groups[0].category="Автобусы";},
    f=>{f.summary.groups[1].vehicles[0].model="Krone SD";},
    f=>{f.evidence.vehicle.fleet.groups[0].vehicles[0].label=null;},
    f=>{f.evidence.vehicle.fleet.duplicate_vin_rows=1;},
    f=>{f.evidence.candidate.live_positive_total=4;},
    f=>{f.reference.trucks={count:2,model_year_sha256:h("old")};},
    f=>{f.evidence.vehicle.file_sha256=h("wrong");},
    f=>{f.ticket.selected_request.fleet_unavailable=true;}
  ];
  for(const change of changes){
    const f=fixture();change(f);assert.equal(reconcileSabySameVisitFleet(f),null);
    assert.equal(await observeSabySameVisitFleetProof({...f,readOwner:async()=>{throw Error("must not read");},now}),null);
  }
  const f=fixture();
  for(const bad of [{...freshOwner,kpp:"100002001"},
    {...freshOwner,source_url:source_url.replace(/000001$/,"000003")},
    {...freshOwner,verified_at:owner.verified_at}]){
    assert.equal(await observeSabySameVisitFleetProof({...f,readOwner:async()=>bad,now}),null);
  }
});
test("export callback avoids drawer only when evidence returned; normal collector otherwise unchanged",async()=>{
  const f=fixture(),page={url:()=>source_url,locator:()=>{throw Error("no drawer fixture");}};
  const proof={ticket_id:f.ticket.id};
  const out=await collectSabyVehicleInventory(page,{originalUrl:source_url,readSummary:async()=>f.summary,
    reconcileExportSummary:async()=>proof});
  assert.equal(out.exportIndexProof,proof);assert.equal(out.fleet,null);
  const complete={...f.summary,groups:[{key:"1",category:"Грузовые",count:2,vehicles:[
    {model:"КАМАЗ 5490",year:2020},{model:"MAN TGX",year:2021}]},f.summary.groups[1]]};
  const old=await collectSabyVehicleInventory(page,{originalUrl:source_url,readSummary:async()=>complete,
    reconcileExportSummary:async()=>null});
  assert.equal(old.fleet.count,3);assert.equal(old.exportIndexProof,undefined);
});

import {diagnoseSabyFullFleetPlan} from "../src/sabyExportSameVisitFleet.js";
test("historical exact match and live preview or scoped proof failure have distinct diagnostics",async()=>{
  const f=fixture(),events=[];
  assert.equal(diagnoseSabyFullFleetPlan(f),"plan_valid");
  assert.equal(await observeSabySameVisitFleetProof({...f,readOwner:async()=>null,now,
    onDiagnostic:e=>events.push(e)}),null);
  assert.equal(events[0].reason,"fresh_owner_unavailable");
  f.summary.groups[1].vehicles[0].model="Krone SD";
  assert.equal(diagnoseSabyFullFleetPlan(f),"visible_preview_conflict");
  f.summary.groups[1].vehicles=null;
  f.reference.trucks={count:2,model_year_sha256:h("wrong")};
  assert.equal(diagnoseSabyFullFleetPlan(f),"prior_evidence_conflict");
});
