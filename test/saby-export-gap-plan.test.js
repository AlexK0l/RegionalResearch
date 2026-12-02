import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {planSabyExportGaps,mergeSabyExportGapEvidence,summarizeSabyExportGapRepair} from "../src/sabyExportGapPlan.js";
const h=x=>createHash("sha256").update(x).digest("hex");
const inn="1000001084",row={"ИНН":inn,"Организация":"ООО Альфа"};
const owner={inn,name:row["Организация"],kpp:"100001001",source_url:"https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000001"};
const group={category:"Грузовые",count:1,model_year_sha256:h("truck")};
const fleet={index_total:1,full_inventory:true,categories:[{category:"Грузовые",count:1}],groups:[group],
  truck_count:1,truck_model_sha256:h("truck")};
const unknownFleet={index_total:null,full_inventory:false,categories:[],groups:[],truck_count:null,truck_model_sha256:null};
const reference={inn,phones:[h("old_phone")],emails:[h("old_email")],employees:4,revenue:1000,
  trucks:{count:1,model_year_sha256:h("truck")},fleet:{count:1,groups:[group]}};
const complete={inn,status:"verified",owner,phones:[h("old_phone")],emails:[h("old_email")],employees:4,
  revenue_rub:1000,revenue_year:2025,employee_conflict:false,fleet,exported_rows:1,live_positive_total:1,file_sha256:h("file")};
const gap={...complete,phones:[h("new_phone")],revenue_rub:null,revenue_year:null,fleet:unknownFleet};
const card={...complete,phones:[h("old_phone"),h("more_phone")],emails:[h("old_email")],revenue_rub:1000};
const merge=(candidate,card,extra={})=>mergeSabyExportGapEvidence({candidate,card,reference,row,expectedOwner:owner,
  gaps:planSabyExportGaps(candidate,reference),repairStatus:"attempted",...extra});
test("complete Excel projection needs no card visit; incomplete sections alone are requested",()=>{
  assert.deepEqual(planSabyExportGaps(complete,reference),{contacts:false,financials:false,trucks:false,revenue:false,employees:false,reasons:[]});
  const p=planSabyExportGaps(gap,reference);
  assert.equal(p.contacts,true);assert.equal(p.financials,true);assert.equal(p.revenue,true);
  assert.equal(p.employees,false);assert.equal(p.trucks,true);
  assert.equal(planSabyExportGaps(null,reference).trucks,true);
});
test("targeted fresh card fills missing annual finance and complete fleet, keeps export and prior contacts",()=>{
  const m=merge(gap,card);
  assert.equal(m.fresh.phones.length,3);assert.equal(m.historical_only.phones.length,0);
  assert.equal(m.fresh.revenue_rub,1000);assert.equal(m.sources.revenue,"card_187");
  assert.equal(m.sources.fleet,"card_187");assert.equal(m.export_full_inventory,false);
  assert.equal(m.fresh.fleet.full_inventory,true);assert.deepEqual(m.issues,[]);
  assert.equal(summarizeSabyExportGapRepair([m]).fresh_phones,3);
  assert.equal(summarizeSabyExportGapRepair([m]).complete_fleets,1);
});
test("prior-only contacts are retained but never counted as freshly observed",()=>{
  const m=merge(gap,null);
  assert.equal(m.fresh.phones.length,1);assert.equal(m.retained.phones.length,2);
  assert.deepEqual(m.historical_only.phones,reference.phones);
  assert.ok(m.issues.includes("prior_contacts_not_freshly_reconfirmed"));
  assert.equal(m.fresh.fleet.full_inventory,false);
  assert.equal(m.fresh.revenue_rub,null);
});
test("different branch or name cannot supplement or authorize rejected workbook",()=>{
  for(const bad of [{...card,owner:{...owner,kpp:"100002001"}},{...card,owner:{...owner,name:"ООО Бета"}}]){
    const m=merge(gap,bad);assert.equal(m.card_verified,false);
    assert.ok(m.issues.includes("card_identity_conflict"));assert.equal(m.fresh.revenue_rub,null);
    assert.equal(merge(null,bad).identity_verified,false);
  }
  const c=merge(null,card);
  assert.equal(c.identity_verified,true);assert.equal(c.export_verified,false);
  assert.equal(c.sources.fleet,"card_187");assert.equal(c.export_file_sha256,null);
});
test("conflicting employee values and mismatched fleet totals stay visible",()=>{
  const m=merge({...gap,employee_conflict:true,live_positive_total:2},{...card,employees:5});
  assert.equal(m.fresh.employees,4);assert.ok(m.issues.includes("fresh_employees_conflict"));
  assert.ok(m.issues.includes("export_total_conflict"));
  const c=merge(complete,{...card,revenue_rub:999,employees:99});
  assert.equal(c.fresh.revenue_rub,1000);assert.equal(c.fresh.employees,4);
  assert.deepEqual(c.sources.contacts,["xlsx"]);
});

test("unverified or missing card route cannot become a fresh source",()=>{
  assert.throws(()=>merge(gap,{...card,owner:{...owner,source_url:null}}),/PROJECTION/);
  assert.throws(()=>merge(gap,{...card,owner:{...owner,source_url:"https://example.test/"}}),/PROJECTION/);
});

import {classifySabyGapOwnerHandoff} from "../src/sabyExportGapPlan.js";
import {projectSaby187Acceptance} from "../src/sabyExportAcceptance.js";
test("187's successful three-field identity lacks KPP: classify missing, never merge or copy ticket KPP",()=>{
  const legacy={identity:{inn,name:owner.name,verified:true},verified_navigation_url:owner.source_url,
    contacts:{status:"collected",phones:["74951234567"],emails:["sales@example.test"]},
    financials:{status:"collected",revenue_rub:1000,revenue_year:2025,employees:4}};
  const p=projectSaby187Acceptance(legacy,row,1000);
  assert.equal(p.status,"verified");assert.equal(p.owner.kpp,null);
  assert.equal(classifySabyGapOwnerHandoff({card:p,row,expectedOwner:owner}),"kpp_missing");
  assert.equal(merge(gap,p).card_verified,false);
  assert.equal(projectSaby187Acceptance(legacy,row,1000,{requireRepairOwner:true}).status,"review");
  const time="2026-12-02T07:00:00Z";
  const proof={...owner,verified:true,verified_at:time};
  const fixed={...legacy,identity:{...legacy.identity,kpp:owner.kpp},
    repair_owner_proof:proof,collected_at:time};
  const accepted=projectSaby187Acceptance(fixed,row,1000,{requireRepairOwner:true});
  assert.equal(accepted.owner.kpp,owner.kpp);assert.equal(accepted.owner_proof,"fresh_scoped_owner");
  assert.equal(merge(gap,accepted).card_verified,true);
  for(const bad of [{...proof,kpp:"100002001"},{...proof,source_url:owner.source_url.replace(/000001$/,"000002")},
    {...proof,verified:false},{...proof,verified_at:"2026-12-02T06:00:00Z"}]){
    assert.equal(projectSaby187Acceptance({...fixed,repair_owner_proof:bad},row,1000,{requireRepairOwner:true}).status,"review");
  }
  const x={...p,owner:{...p.owner,kpp:"100002001"}};
  assert.equal(classifySabyGapOwnerHandoff({card:x,row,expectedOwner:owner}),"kpp_conflict");
  assert.equal(classifySabyGapOwnerHandoff({card:{...p,owner:{...p.owner,source_url:owner.source_url.replace(/000001$/,"000002")}},row,expectedOwner:owner}),"route_conflict");
  assert.equal(classifySabyGapOwnerHandoff({card:p,row:{...row,__evidence:{saby:{inn,kpp:"100002001"}}},expectedOwner:owner}),"prior_kpp_conflict");
});
