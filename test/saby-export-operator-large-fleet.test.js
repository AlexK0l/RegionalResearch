import test from "node:test";
import assert from "node:assert/strict";
import XLSX from "xlsx";
import {parseSabyExportXlsx} from "../src/sabyExportWorkbook.js";
import {historicalOperatorFleetAudit,operatorFleetOwner,planOperatorFleetCategories,observeOperatorFleetProof,
  summarizeOperatorFleetRepair} from "../src/sabyOperatorFleetAudit.js";
import {collectSabyPendingVehicleGroups,collectSabyVehicleInventory} from "../src/sabyVehicleSummary.js";
import {fleetProjection} from "../src/sabyExportAcceptance.js";
const inn="7707083893",name="ООО Альфа",kpp="770101001",source_url="https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000001";
const at="2026-12-03T08:00:00Z",owner={inn,name,kpp,source_url,verified:true,verified_at:at};
const counts=[["Легковые",415,415],["Коммерческие",964,964],["Грузовые",541,533],["Автобусы",671,458],["Спецтехника",10,10]];
const summary={count:2601,groups:counts.map(([category,count],i)=>({category,count,key:String(i+1),vehicles:null}))};
function fixture(){
  const b=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([["Наименование поля","Значение"],
    ["Полное название","Общество с ограниченной ответственностью Альфа"],["Краткое название",name],
    ["ИНН",inn],["КПП",kpp],["Численность сотрудников","1 000 — 5 000 чел."],
    ["Телефоны","+74951234567"],["Электронная почта","info@example.com"],["Выручка: 3.9 млрд ₽",""]]),"О компании");
  const rows=[["Категория","Марка","Модель","Год выпуска","VIN номер","Данные опубликованы"]];
  for(const [category,count,models] of counts)for(let i=0;i<count;i++)
    rows.push([category,i<models?"Synthetic":i%2?"Synthetic":"",i<models?"Model "+i:i%2?"Модель неизвестна":"",
      "2020","","16.08.2026"]);
  const s=XLSX.utils.aoa_to_sheet(rows);XLSX.utils.book_append_sheet(b,s,"Автопарк компании");
  const observation=parseSabyExportXlsx(XLSX.write(b,{type:"buffer",bookType:"xlsx"}),owner,
    {expectedSelection:{format:"xlsx",sections:["О компании","Автопарк компании"]}});
  const fleet={index_total:2601,full_inventory:false,categories:summary.groups.map(({category,count})=>({category,count})),
    groups:[],truck_count:541,truck_model_sha256:null};
  const baseline={inn,status:"verified",owner,elapsed_ms:627206,phones:[],emails:[],
    revenue_rub:null,revenue_year:null,employees:null,fleet};
  const continuation={...baseline,owner_proof:"fresh_scoped_owner",owner_verified_at:at};
  const reference={inn,fleet:{count:2601,categories:fleet.categories,groups:[]},trucks:{count:null}};
  return {observation,owner,reference,baseline,continuation,summary,row:{"ИНН":inn,"Организация":name}};
}
test("real-sized 2601-row synthetic workbook preserves 221 unknown models and schedules only two unresolved categories",()=>{
  const f=fixture(),o=f.observation;
  assert.equal(o.fleet.exported_rows,2601);assert.equal(o.fleet.model_rows,2380);
  assert.equal(o.financials.employees,null);
  assert.deepEqual(operatorFleetOwner(f),owner);
  const a=historicalOperatorFleetAudit(f);
  assert.equal(a.possible_skip_rows,1389);
  assert.deepEqual(new Set(a.possible_skip_categories),new Set(["Легковые","Коммерческие","Спецтехника"]));
  assert.equal(a.fresh_inventory_verified,false);assert.equal(a.automated_receipt,false);
  assert.equal(a.remaining_categories.reduce((n,g)=>n+g.count,0),1212);
  assert.throws(()=>planOperatorFleetCategories({...f,summary:{...summary,count:2600}}),/CURRENT_INDEX/);
  assert.throws(()=>operatorFleetOwner({...f,continuation:{...f.continuation,owner:{...owner,kpp:"770102001"}}}),/OWNER/);
});
test("manual proof is separately fresh owner-bound; baseline group conflict vetoes only the corresponding category",async()=>{
  const f=fixture(),now=()=>Date.parse("2026-12-03T08:00:31Z");
  const fresh={...owner,verified_at:"2026-12-03T08:00:30Z"};
  const proof=await observeOperatorFleetProof({...f,readOwner:async()=>fresh,now});
  assert.equal(proof.kind,"operator_workbook_readonly_v1");assert.equal(proof.selected_rows,1389);
  assert.equal(await observeOperatorFleetProof({...f,readOwner:async()=>({...fresh,kpp:"770102001"}),now}),null);
  const report=summarizeOperatorFleetRepair({...f,card:f.continuation,proof});
  assert.equal(report.index_total,2601);assert.equal(report.complete_model_inventory,false);
  assert.equal(report.verified_categories.reduce((n,g)=>n+g.count,0),1389);
  assert.equal(report.acceptance_pass,false);assert.equal(report.new_exports,0);
  assert.throws(()=>summarizeOperatorFleetRepair({...f,card:f.continuation,proof:{...proof,file_sha256:"f".repeat(64)}}),/REPAIR_PROOF/);
  f.baseline.fleet.groups=[{category:"Легковые",count:415,model_year_sha256:"a".repeat(64)}];
  assert.equal(historicalOperatorFleetAudit(f).possible_skip_rows,974);
});
test("a proven skipped expanded category can release the live window without becoming a card model group",async()=>{
  const done={category:"Легковые",count:415,key:"-1",vehicles:null};
  const need={category:"Грузовые",count:2,key:"-2",vehicles:null};
  let released=false,read=0,expanded=[];
  const page={url:()=>source_url};
  const ok=await collectSabyPendingVehicleGroups(page,[need],{originalUrl:source_url,reconciledGroups:[done],
    wait:async()=>{},readTree:async(_p,{category,expected})=>{
      if(category===done.category)return {status:"observed",category,expected,groupKey:"-1",expanderState:"expanded",rows:[]};
      read++;return released?{status:"observed",category,expected,groupKey:"-2",expanderState:"expanded",rows:[{}],hasMore:false}:
        {status:"invalid",reason:"tree_missing"};
    },setExpanded:async(_p,{category,expanded:state})=>{expanded.push([category,state]);released=true;return "clicked";},
    collectTree:async()=>({status:"complete",expected:2,vehicles:[{model:"MAN TGX",year:2020},{model:"MAN TGX",year:2021}]})});
  assert.equal(ok,true);assert.ok(read>=2);assert.deepEqual(expanded,[[done.category,false]]);
  assert.equal(done.vehicles,null);assert.equal(need.vehicles.length,2);
});
test("operator-only proof is never returned as an automated export proof",async()=>{
  const f=fixture(),proof=await observeOperatorFleetProof({...f,readOwner:async()=>({...owner,verified_at:"2026-12-03T08:00:30Z"}),
    now:()=>Date.parse("2026-12-03T08:00:31Z")});
  // No drawer is needed if all not-yet-mounted groups have a proof.
  // This synthetic small projection tests the separate output channel.
  const small={count:2,groups:[{key:"1",category:"Легковые",count:2,vehicles:null}]};
  const p={kind:proof.kind,selected_categories:["Легковые"]};
  const out=await collectSabyVehicleInventory({url:()=>source_url},{originalUrl:source_url,
    readSummary:async()=>small,reconcileOperatorCategories:async()=>p});
  assert.equal(out.operatorCategoryProof,p);assert.equal(out.exportCategoryProof,undefined);
  assert.equal(out.fleet,null);assert.equal(out.partial.groups.length,0);
});

test("read-only diagnostic with no valid skip proof never repeats the expensive drawer traversal",async()=>{
  const out=await collectSabyVehicleInventory({url:()=>source_url,locator:()=>assert.fail("no drawer allowed")},
    {originalUrl:source_url,readSummary:async()=>structuredClone(summary),operatorProofRequired:true,
      reconcileOperatorCategories:async()=>null});
  assert.equal(out.operatorProofUnavailable,true);assert.equal(out.partial.announced_count,2601);
  assert.equal(out.fleet,null);assert.equal(out.exportCategoryProof,undefined);
});
