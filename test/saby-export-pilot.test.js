import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {summarizeSabyExportPilot,parseSabyExportPilot} from "../src/sabyExportPilot.js";
const h=x=>createHash("sha256").update(x).digest("hex");
test("pilot comparison distinguishes raw export rows from a verified inventory, annual finance from rounded banner and missing prior contacts",()=>{
  const inn="7707083893";
  const o={identity:{inn},contacts:{phones:["74951234567"],emails:["SALES@example.test"]},
    financials:{employees:12,revenue:null,revenue_candidate:{display_rub:25100000,year:null}},
    fleet:{status:"exported",exported_rows:3,model_rows:2,year_rows:3,groups:[{category:"Грузовые",count:3,model_rows:2,year_rows:3}],
      inventory:null,partial:null},
    live_evidence:{index:{count:3},financials:{status:"collected",revenue_rub:25137000,revenue_year:2025,employees:13}}};
  const reference={inn,phones:[h("74951234567"),h("74951234568")],emails:[h("sales@example.test")],
    employees:12,revenue:25137000,fleet:{status:"verified",count:3,groups:[{category:"Грузовые",count:3,model_year_sha256:h("old")}] }};
  const result=summarizeSabyExportPilot(o,reference);
  assert.equal(result.missing_prior_phones,1);
  assert.equal(result.missing_prior_emails,0);
  assert.equal(result.revenue_rub,25137000);
  assert.equal(result.revenue_year,2025);
  assert.equal(result.employee_source_conflict,true);
  assert.equal(result.fleet.prior_count_comparison,"match");
  assert.equal(result.fleet.full_inventory_verified,false);
  assert.equal(result.fleet.unresolved_prior_groups,1);
  assert.ok(!JSON.stringify(result).includes("74951234567"));
  o.live_evidence.financials=null;
  const missing=summarizeSabyExportPilot(o,reference);
  assert.equal(missing.revenue_rub,null);
  assert.equal(missing.revenue_comparison,"unavailable");
});
test("different card, KPP or observation time cannot authorize independent live index",()=>{
  const owner={inn:"7707083893",name:"ООО Альфа",kpp:"770101001",source_url:"https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000001",
    verified_at:"2026-12-01T10:00:00Z"};
  const t={owner,selected_request:{format:"xlsx",sections:["О компании","Автопарк компании"]}};
  for(const changed of [{kpp:"770201001"},{source_url:owner.source_url+"2"},{verified_at:"2026-11-30T10:00:00Z"}]){
    assert.throws(()=>parseSabyExportPilot(Buffer.from("not xlsx"),owner,t,{owner:{...owner,...changed},
      observed_at:"2026-12-01T10:00:01Z",index:{count:1}}),/SUPPLEMENT_OWNER/);
  }
});
