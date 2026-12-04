import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {planSabySameVisitFleetCategories,observeSabySameVisitCategoryProof,
  validateSabySameVisitCategoryProof,combineSabySameVisitCategoryProof} from "../src/sabyExportSameVisitFleet.js";
import {fleetProjection} from "../src/sabyExportAcceptance.js";
import {makeSabySingleVisitRow} from "../src/sabyExportSingleVisit.js";
import {collectSabyVehicleInventory} from "../src/sabyVehicleSummary.js";
import {classifySabyExportReplay,summarizeSabyExportReplay} from "../src/sabyExportReplayAudit.js";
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
    {category:"Прицепы",count:1,model_rows:0,vehicles:[{label:null,year:2018}]}];
  const vehicle={id:ticket.id,inn,file_sha256:ticket.file_sha256,fleet:{sheet_status:"visible",
    status:"exported",duplicate_vin_rows:0,exported_rows:3,model_rows:2,groups}};
  const evidence={candidate,vehicle,vehicle_sha256:h("vehicle"),comparison_sha256:h("comparison"),
    supplement_sha256:h("supplement"),rejection_sha256:null};
  const reference={inn,phones:[],emails:[],fleet:{count:null,categories:[],groups:[]},trucks:{count:null}};
  const cardTrailer={category:"Прицепы",count:1,vehicles:[{model:"Schmitz S01",year:2018}]};
  const summary={count:3,groups:[{key:"1",category:"Грузовые",count:2,vehicles:null},
    {key:"2",...cardTrailer}]};
  const partial={status:"partial",announced_count:3,
    categories:summary.groups.map(({category,count})=>({category,count})),groups:[cardTrailer]};
  const card={...candidate,owner:freshOwner,owner_proof:"fresh_scoped_owner",
    owner_verified_at:"2026-12-02T10:00:25Z",fleet:fleetProjection(null,partial,null),
    revenue_rub:123000,revenue_year:2025};
  return {ticket,evidence,reference,summary,card};
}
const observe=f=>observeSabySameVisitCategoryProof({...f,readOwner:async()=>freshOwner,now});
test("complete XLSX category plus independent same-visit card category creates a whole inventory, not a whole XLSX",async()=>{
  const f=fixture(),plan=planSabySameVisitFleetCategories(f);
  assert.deepEqual(plan.groups.map(g=>g.category),["Грузовые"]);
  const proof=await observe(f);
  assert.deepEqual(validateSabySameVisitCategoryProof({...f,proof}),plan);
  const merged=combineSabySameVisitCategoryProof({...f,proof});
  assert.equal(merged.full_inventory,true);assert.equal(merged.truck_count,2);assert.equal(merged.groups.length,2);
  assert.equal(f.card.fleet.full_inventory,false);
  const row=makeSabySingleVisitRow({...f,row:{"ИНН":inn,"Организация":name},planSha:h("plan"),
    categoryProof:proof,repairStatus:"same_visit_attempted",elapsedMs:1000});
  assert.equal(row.sources.fleet,"xlsx_card_same_visit_categories");assert.equal(row.export_full_inventory,false);
  assert.deepEqual(row.fresh.fleet,merged);assert.equal(row.fresh.revenue_rub,123000);
  assert.ok(!row.issues.includes("full_fleet_unverified"));
  const broken={...proof,selected_categories:["Прицепы"]};
  assert.equal(validateSabySameVisitCategoryProof({...f,proof:broken}),null);
  assert.throws(()=>makeSabySingleVisitRow({...f,row:{"ИНН":inn,"Организация":name},planSha:h("plan"),
    categoryProof:broken,repairStatus:"same_visit_attempted",elapsedMs:1000}),/CATEGORY_PROOF/);
});
test("skip only a complete category; unresolved category remains partial and card digest disagreement blocks merging",async()=>{
  const f=fixture(),proof=await observe(f);
  f.card.fleet.groups=[];
  const partial=combineSabySameVisitCategoryProof({...f,proof});
  assert.equal(partial.full_inventory,false);assert.equal(partial.groups.length,1);
  assert.equal(partial.groups[0].category,"Грузовые");
  f.card.fleet.truck_model_sha256=h("different");
  assert.equal(combineSabySameVisitCategoryProof({...f,proof}),null);
  assert.equal(combineSabySameVisitCategoryProof({...f,proof:{...proof,receipt_key:h("wrong")}}),null);
  assert.equal(combineSabySameVisitCategoryProof({...f,proof:{...proof,vehicle_sha256:h("wrong")}}),null);
});
test("selection requires independently exact counts, own legal identity, valid rows and no prior category conflict",async()=>{
  for(const mutate of [
    f=>{f.summary.groups[0].category="Автобусы";},
    f=>{f.summary.groups[0].vehicles=[{model:"КАМАЗ 5490",year:2020},{model:"DAF XF",year:2021}];},
    f=>{f.evidence.candidate.owner={...owner,kpp:"100002001"};},
    f=>{f.evidence.vehicle.fleet.duplicate_vin_rows=1;},
    f=>{f.reference.trucks={count:2,model_year_sha256:h("changed")};},
    f=>{f.reference.fleet.categories=[{category:"Прицепы",count:2}];},
    f=>{f.evidence.vehicle.fleet.model_rows=3;},
    f=>{f.evidence.candidate.file_source="operator_supplied";}
  ]){
    const f=fixture();mutate(f);
    assert.equal(planSabySameVisitFleetCategories(f),null);
    assert.equal(await observe(f),null);
  }
  const f=fixture();
  assert.equal(await observeSabySameVisitCategoryProof({...f,now,
    readOwner:async()=>({...freshOwner,kpp:"100002001"})}),null);
});
test("category opt-in leaves the original card partial and never expands a skipped group",async()=>{
  const f=fixture(),proof=await observe(f),calls=[];
  const page={url:()=>source_url,locator:()=>{calls.push("drawer");throw Error("must not open");}};
  const out=await collectSabyVehicleInventory(page,{originalUrl:source_url,readSummary:async()=>f.summary,
    reconcileExportCategories:async()=>proof});
  assert.deepEqual(calls,[]);assert.equal(out.fleet,null);assert.equal(out.partial.groups.length,1);
  assert.equal(out.partial.groups[0].category,"Прицепы");
  assert.equal(out.exportCategoryProof,proof);
  const bad={...proof,selected_categories:["Прицепы"]};
  const old=await collectSabyVehicleInventory(page,{originalUrl:source_url,readSummary:async()=>f.summary,
    reconcileExportCategories:async()=>bad});
  assert.equal(old.exportCategoryProof,undefined);
  assert.deepEqual(calls,["drawer"]);
});
test("historical replay counts only complete categories matching both independent full card projections",async()=>{
  const f=fixture(),proof=await observe(f),whole=combineSabySameVisitCategoryProof({...f,proof});
  const card={...f.card,fleet:whole};
  const inline={sections:{trucks:true,contacts:true},card_evidence:card,
    fresh:{phones:card.phones,emails:card.emails}};
  const baseline={...card,owner:{...owner,kpp:null}};
  const row=classifySabyExportReplay({...f,inline,baseline});
  assert.equal(row.reason,"incomplete_export_models");assert.equal(row.matching_complete_categories,1);
  assert.equal(row.matching_complete_category_rows,2);
  const summary=summarizeSabyExportReplay([row]);
  assert.equal(summary.matching_partial_category_rows,2);assert.equal(summary.acceptance_pass,false);
  baseline.fleet=structuredClone(whole);baseline.fleet.groups[0].model_year_sha256=h("changed");
  assert.equal(classifySabyExportReplay({...f,inline,baseline}).matching_complete_category_rows,0);
});

import {inspectSabyIndependentCategories,observeSabyIndependentCategoryProof} from "../src/sabyExportSameVisitFleet.js";
test("v3 reconciles exact category independently of 67 surplus rows in a different category",async()=>{
  const f=fixture(),g=f.evidence.vehicle.fleet.groups[1];
  // Two real live trucks; the unrelated trailer XLSX category has 67
  // extra rows. No publication-date inference or count trimming.
  for(let i=0;i<67;i++)g.vehicles.push({label:"Schmitz S01",year:2018});
  g.count+=67;g.model_rows+=67;
  f.evidence.vehicle.fleet.exported_rows+=67;f.evidence.vehicle.fleet.model_rows+=67;
  f.evidence.candidate.exported_rows+=67;
  assert.equal(planSabySameVisitFleetCategories(f),null);
  const d=inspectSabyIndependentCategories(f);
  assert.equal(d.reason,"plan_valid");assert.deepEqual(d.plan.groups.map(x=>x.category),["Грузовые"]);
  assert.equal(d.categories.find(x=>x.category==="Прицепы").reason,"category_count_conflict");
  const proof=await observeSabyIndependentCategoryProof({...f,readOwner:async()=>freshOwner,now});
  assert.equal(proof.version,3);
  const merged=combineSabySameVisitCategoryProof({...f,proof});
  assert.equal(merged.index_total,3);assert.equal(merged.full_inventory,true);
  assert.equal(merged.groups.length,2);
  const row=makeSabySingleVisitRow({...f,row:{"ИНН":inn,"Организация":name},planSha:h("plan"),
    categoryProof:proof,repairStatus:"same_visit_attempted",elapsedMs:1000});
  assert.deepEqual(row.fresh.fleet,merged);
  assert.equal(row.export_full_inventory,false);
  assert.ok(row.issues.includes("export_total_conflict"));
  const out=await collectSabyVehicleInventory({url:()=>source_url,locator:()=>assert.fail("no drawer needed")},
    {originalUrl:source_url,readSummary:async()=>f.summary,reconcileExportCategories:async()=>proof});
  assert.equal(out.exportCategoryProof,proof);
  assert.equal(out.fleet,null);assert.equal(out.partial.groups.length,1);
  assert.equal(validateSabySameVisitCategoryProof({...f,proof:{...proof,version:2}}),null);
  assert.equal(validateSabySameVisitCategoryProof({...f,proof:{...proof,selected_categories:["Прицепы"]}}),null);
  f.evidence.candidate.live_positive_total=null;
  assert.equal(inspectSabyIndependentCategories(f).reason,"live_total_unstable_or_unconfirmed");
});
test("v3 retains per-category prior and same-count preview vetoes, and rejects duplicate export groups",()=>{
  const f=fixture();
  f.reference.trucks={count:2,model_year_sha256:h("different")};
  assert.equal(inspectSabyIndependentCategories(f).plan,null);
  f.reference.trucks={count:null};
  f.evidence.vehicle.fleet.groups[1].vehicles[0].label="Different model";
  f.evidence.vehicle.fleet.groups[1].model_rows=1;f.evidence.vehicle.fleet.model_rows=3;
  assert.equal(inspectSabyIndependentCategories(f).reason,"visible_preview_conflict");
  f.evidence.vehicle.fleet.groups[1].category="Грузовые";
  assert.equal(inspectSabyIndependentCategories(f).reason,"invalid_category_index");
});
