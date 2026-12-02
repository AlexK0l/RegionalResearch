import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {projectSabyExportAcceptance,projectSaby187Acceptance,compareSabyExportAcceptance} from "../src/sabyExportAcceptance.js";
const hash=x=>createHash("sha256").update(x).digest("hex");
const ids=["1000001084","1000004600"],rows=ids.map((inn,i)=>({"ИНН":inn,"Организация":"ООО Альфа "+i}));
const owner=row=>({inn:row["ИНН"],name:row["Организация"],kpp:"100001001",
  source_url:"https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-"+row["ИНН"].padStart(12,"0")});
const whole={status:"verified",count:1,groups:[{category:"Грузовые",count:1,vehicles:[{model:"КАМАЗ 5490",year:2020}]}]};
const finance={status:"collected",revenue_rub:1234000,revenue_year:2025,employees:4};
function make(){
  const baseline=rows.map(row=>{
    const o=owner(row);
    return projectSaby187Acceptance({identity:{...o,verified:true},verified_navigation_url:o.source_url,
      contacts:{status:"collected",phones:["74951234567"],emails:["sales@example.test"]},
      financials:finance,vehicle_fleet:whole,trucks:{status:"verified",count:1,vehicles:whole.groups[0].vehicles}},row,10000);
  });
  const candidate=rows.map((row,i)=>{
    const o=owner(row),t={owner:o,id:String(i)};
    return projectSabyExportAcceptance({identity:{...o,status:"matched_export"},file_sha256:hash(row["ИНН"]),
      contacts:{phones:["74951234567"],emails:["SALES@example.test"]},financials:{employees:null},
      live_evidence:{financials:finance},fleet:{inventory:whole,exported_rows:1}},t);
  });
  return {ids,baseline,candidate,baselineMs:100000,candidateMs:20000,baselineComplete:true,candidateComplete:true};
}
test("paired fresh 187 and export comparison checks contacts finance exact category multiset and target",()=>{
  const r=compareSabyExportAcceptance(make());
  assert.equal(r.speedup,5);assert.equal(r.quality_pass,true);assert.equal(r.acceptance_pass,true);
  assert.equal(r.candidate.employees,2);assert.equal(r.lost_phones,0);
  assert.ok(!JSON.stringify(r).includes("74951234567"));
  const slow=compareSabyExportAcceptance({...make(),candidateMs:30000});
  assert.equal(slow.quality_pass,true);assert.equal(slow.acceptance_pass,false);
});
test("equal raw row count never substitutes for independent category index; known zero is not unknown",()=>{
  const f=make(),row=f.candidate[0];
  row.fleet={index_total:null,full_inventory:false,categories:[],groups:[],truck_count:null,truck_model_sha256:null};
  f.baseline[0].fleet={...row.fleet,truck_count:0,truck_model_sha256:hash("[]")};
  row.phones=[];row.revenue_rub=null;row.revenue_year=null;
  const r=compareSabyExportAcceptance(f);
  assert.equal(r.quality_pass,false);assert.equal(r.lost_phones,1);
  assert.ok(r.rows[0].issues.includes("truck_count_missing_or_changed"));
  assert.ok(r.rows[0].issues.includes("export_inventory_not_independently_reconciled"));
  assert.ok(r.rows[0].issues.includes("annual_revenue_missing_or_changed"));
});
test("operator handoff, different branch and incomplete matched cohort cannot pass",()=>{
  const f=make();f.candidate[0].file_source="operator_supplied";f.candidate[1].owner.kpp="100002001";
  const r=compareSabyExportAcceptance(f);
  assert.equal(r.acceptance_pass,false);
  assert.ok(r.rows[0].issues.includes("not_automated"));assert.ok(r.rows[1].issues.includes("card_identity_not_comparable"));
  assert.equal(compareSabyExportAcceptance({...make(),candidate:make().candidate.slice(0,1)}).complete,false);
});

test("prior evidence loss and a positive live count conflicting with hidden/empty XLSX block acceptance",()=>{
  const f=make(),c=f.candidate[0];
  c.prior_quality={missing_phones:1,missing_emails:0,unresolved_groups:1,changed_groups:0,
    truck_count:"unavailable",truck_models:"unavailable"};
  c.live_positive_total=2;
  const r=compareSabyExportAcceptance(f);
  assert.equal(r.quality_pass,false);
  for(const reason of ["prior_phones_lost","prior_verified_groups_unresolved","prior_verified_trucks_unresolved","live_total_export_conflict"])
    assert.ok(r.rows[0].issues.includes(reason));
  const short=compareSabyExportAcceptance({...make(),candidate:make().candidate.slice(0,1)});
  assert.equal(short.speedup,null);assert.equal(short.target_5x_met,false);
});
