import test from "node:test";
import assert from "node:assert/strict";
import XLSX from "xlsx";
import {createHash} from "node:crypto";
import {parseSabyExportXlsx} from "../src/sabyExportWorkbook.js";
import {buildSabyWorkbookFirstRecord,importSabyWorkbookBytes,sabyWorkbookSupplementSections} from "../src/sabyWorkbookFirstRecord.js";
import {sabyWorkGaps,sabyStoredVehicleWorkbook,sabyStoredVehicleFleet,applySabyEnrichment,
  sabyFleetCoverage,sabyEligibleRows} from "../src/sabyEnrichment.js";
import {decorateCompanyBasisForExport} from "../src/companyBasisNarrative.js";
import {SABY_EXPORT_REQUEST} from "../src/sabyExportPolicy.js";
const inn="7707083893",name="ООО Альфа",kpp="770101001",at="2026-12-03T08:00:00Z",
  source_url="https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000001";
const owner={inn,name,kpp,source_url,verified:true,verified_at:at};
const selection=SABY_EXPORT_REQUEST,all={contacts:true,financials:true,trucks:true};
const stamp="2026-12-03T08:01:00Z";
const row=()=>({"ИНН":inn,"Организация":name,"Телефон":"","Электронная почта":"",
  "Выручка последнего подтвержденного года":1000000,"Численность":10,"Наличие транспорта":"Исходное описание"});
function bytes({large=true,hidden=false,duplicate=false,brandOnly=false}={}){
  const b=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([["Наименование поля","Значение"],
    ["Полное название","Общество с ограниченной ответственностью Альфа"],["Краткое название",name],
    ["ИНН",inn],["КПП",kpp],["Численность сотрудников","1 000 — 5 000 чел."],
    ["Телефоны","+74951234567"],["Электронная почта","info@example.com"],
    ["Выручка: 3.9 млрд ₽",""]]),"О компании");
  const rows=[["Категория","Марка","Модель","Год выпуска","VIN номер","Регион ГРЗ","Номер ЕРУЛ",
    "Номер лицензии","Номер залога/лизига","Статус залога/лизига","Данные опубликованы"]];
  const counts=large?[["Легковые",415,415],["Коммерческие",964,964],["Грузовые",541,533],["Автобусы",671,458],["Спецтехника",10,10]]:
    [["Автобусы",6,6]];
  if(!hidden)for(const [cat,count,models] of counts)for(let i=0;i<count;i++){
    const known=i<models&&!brandOnly;
    rows.push([cat,known||brandOnly?"Synthetic":i%2?"Synthetic":null,known?"Model "+i:
      brandOnly?null:i%2?"Модель неизвестна":null,cat==="Грузовые"&&i===0?null:"2020",
      duplicate&&i<2?"VIN-FIXTURE":null,null,null,null,null,null,"16.08.2026"]);
  }
  XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet(rows),"Автопарк компании");
  b.Workbook={Sheets:b.SheetNames.map(n=>({name:n,Hidden:hidden&&n==="Автопарк компании"?1:0}))};
  const original=XLSX.write(b,{type:"buffer",bookType:"xlsx",compression:true});
  // Real Saby exports declare the template's dimension, not the physical
  // cells. Exercise that exact XML defect without publishing user data.
  const zip=XLSX.CFB.read(original,{type:"buffer"});
  for(const [n,dim] of [[1,"A1:B5"],[2,"A1:K2"]]){
    const i=zip.FullPaths.findIndex(s=>s.endsWith("/xl/worksheets/sheet"+n+".xml"));
    const entry=zip.FileIndex[i],xml=Buffer.from(entry.content).toString("utf8").replace(/<dimension ref="[^"]+"\/>/,'<dimension ref="'+dim+'"/>');
    entry.content=Buffer.from(xml);entry.size=entry.content.length;
  }
  return Buffer.from(XLSX.CFB.write(zip,{type:"buffer",fileType:"zip",compression:true}));
}
test("real structure: 2601 reported records, 221 missing models, no second fleet traversal, unchanged strict verification",()=>{
  const r=row(),file=bytes();
  const out=importSabyWorkbookBytes({bytes:file,row:r,owner,selection,sections:all,importedAt:stamp,apply:true});
  const f=sabyStoredVehicleWorkbook(r);
  assert.equal(out.fallback.trucks,false);assert.equal(f.count,2601);assert.equal(f.model_rows,2380);
  assert.equal(f.year_rows,2600);assert.equal(f.groups.find(g=>g.category==="Грузовые").count,541);
  assert.equal(f.groups.find(g=>g.category==="Грузовые").model_rows,533);
  assert.equal(f.groups.find(g=>g.category==="Автобусы").model_rows,458);
  assert.equal(f.file_source,"operator_supplied");assert.equal(f.count_basis,"not_checked");
  assert.equal(sabyStoredVehicleFleet(r),null);
  assert.equal(sabyWorkGaps({row:r,transport:true},{allVehicleCategories:true}).trucks,false);
  assert.equal(sabyWorkGaps({row:r,transport:true},{allVehicleCategories:true}).fleetCount,null);
  assert.equal(r["Выручка последнего подтвержденного года"],1000000);
  assert.equal(r["Численность"],10);
  assert.deepEqual(r.__evidence.saby.workbook_import.employee_range,{min:1000,max:5000,display:"1 000 — 5 000 чел.",status:"range_only"});
  assert.ok(r["Наличие транспорта"].includes("2601"));
  assert.ok(r["Наличие транспорта"].includes("221"));
  assert.ok(r["Наличие транспорта"].includes("Исходное описание"));
  assert.ok(!JSON.stringify(r).includes("VIN-FIXTURE"));
  const result={direct_buyers:[],intermediaries:[r],leasing:[]};
  const decorated=decorateCompanyBasisForExport(result);
  assert.match(decorated.intermediaries[0].__comment,/2601 записей ТС/);
  const eligible=sabyEligibleRows(result,{includeAll:true,allCompanyFleets:true}),gaps=new Map(
    eligible.eligible.map(e=>[e,sabyWorkGaps(e,{allVehicleCategories:true})]));
  const coverage=sabyFleetCoverage(result,eligible,gaps);
  assert.equal(coverage.positive,0);assert.equal(coverage.reported_vehicles,2601);
  assert.equal(coverage.reported_models,2380);assert.equal(coverage.reported_only,1);
});
test("six buses and known make with no model are imported as source rows, not verified zero trucks",()=>{
  const r=row(),out=importSabyWorkbookBytes({bytes:bytes({large:false,brandOnly:true}),row:r,owner,selection,
    sections:all,importedAt:stamp,apply:true});
  assert.equal(out.fallback.trucks,false);
  const f=sabyStoredVehicleWorkbook(r);
  assert.equal(f.count,6);assert.equal(f.model_rows,0);
  assert.equal(f.groups[0].vehicles[0].brand,"Synthetic");assert.equal(f.groups[0].vehicles[0].model,null);
  assert.equal(r.__evidence.saby.trucks,undefined);
});
test("empty/hidden, duplicate identity and conflicting live total never imply a completed inventory",()=>{
  const hidden=importSabyWorkbookBytes({bytes:bytes({hidden:true}),row:row(),owner,
    selection:{format:"xlsx",sections:["О компании"],fleet_unavailable:true},sections:all,importedAt:stamp});
  assert.equal(hidden.fallback.trucks,true);assert.equal(hidden.record.workbook_fleet,undefined);
  const dup=importSabyWorkbookBytes({bytes:bytes({large:false,duplicate:true}),row:row(),owner,selection,
    sections:all,importedAt:stamp});
  assert.equal(dup.fallback.trucks,true);assert.equal(dup.reason,"duplicate_vehicle_id");
  const o=parseSabyExportXlsx(bytes({large:false}),owner,{expectedSelection:selection});
  o.live_evidence={navigation_total:7};
  const ticket={state:"parsed",owner,receipt_key:"a".repeat(64),file_sha256:o.file_sha256,created_at:at,
    updated_at:stamp,selected_request:selection};
  const plan=buildSabyWorkbookFirstRecord({row:row(),owner,observation:o,ticket,sections:all,importedAt:stamp});
  assert.equal(plan.fallback.trucks,true);assert.equal(plan.reason,"live_total_conflict");
  assert.throws(()=>importSabyWorkbookBytes({bytes:bytes({large:false}),row:row(),owner:{...owner,kpp:"770102001"},
    selection,sections:all,importedAt:stamp}),/IDENTITY_MISMATCH_KPP/);
  assert.throws(()=>buildSabyWorkbookFirstRecord({row:row(),owner,observation:o,ticket:null,sections:all,
    importedAt:stamp}),/RECEIPT/);
});
test("whole-region competing phone is not applied; later same-owner card keeps reported fleet, contradictory count reopens",()=>{
  const r=row(),foreign={};const owners=new Map([["74951234567",new Set([foreign])]]);
  const out=importSabyWorkbookBytes({bytes:bytes({large:false}),row:r,owner,selection,sections:all,
    importedAt:stamp,phoneOwners:owners,apply:true});
  assert.equal(out.fallback.contacts,true);assert.equal(r["Телефон"],"");
  assert.equal(r.__evidence.saby.phone_conflicts.length,1);
  const next={source_url,identity:{inn,name,kpp,verified:true},collected_at:stamp,
    contacts:{status:"collected",phones:[],emails:["extra@example.com"]}};
  applySabyEnrichment(r,next,{transport:false,phoneOwners:owners});
  assert.equal(sabyStoredVehicleWorkbook(r).count,6);
  applySabyEnrichment(r,{...next,vehicle_fleet_partial:{status:"partial",announced_count:7,
    categories:[{category:"Автобусы",count:7}],groups:[]}},{transport:true,phoneOwners:owners});
  assert.equal(sabyStoredVehicleWorkbook(r),null);assert.equal(r.__evidence.saby.workbook_fleet.count,6);
  assert.equal(sabyWorkGaps({row:r,transport:true},{allVehicleCategories:true}).trucks,true);
});

test("source numeric-only model with empty make is preserved, without invented brand or strict model promotion",()=>{
  const b=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([["Наименование поля","Значение"],
    ["Полное название",name],["Краткое название",name],["ИНН",inn],["КПП",kpp]]),"О компании");
  XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([["Категория","Марка","Модель","Год выпуска","VIN номер","Данные опубликованы"],
    ["Автобусы","PAZ","3205",2018,null,"16.08.2026"],["Автобусы",null,"222700",2009,null,"16.08.2026"],
    ["Автобусы",null,"222700",2008,null,"16.08.2026"]]),"Автопарк компании");
  const file=XLSX.write(b,{type:"buffer",bookType:"xlsx"}),r=row();
  importSabyWorkbookBytes({bytes:file,row:r,owner,selection,sections:all,importedAt:stamp,apply:true});
  const f=sabyStoredVehicleWorkbook(r);
  assert.equal(f.count,3);assert.equal(f.model_rows,3);
  assert.equal(f.groups[0].vehicles[1].brand,null);assert.equal(f.groups[0].vehicles[1].model,"222700");
  assert.match(r["Наличие транспорта"],/модель 222700, марка не указана/);
  assert.equal(sabyStoredVehicleFleet(r),null);
});

test("workbook supplement asks only for missing fields and retains production collection policy",()=>{
  const r=row();r["Выручка последнего подтвержденного года"]="";r["Численность"]="";
  const o=parseSabyExportXlsx(bytes({large:false}),owner,{expectedSelection:selection});
  o.contacts.emails=[];
  o.live_evidence={financials:{status:"collected",revenue_rub:123000,revenue_year:2025}};
  const ticket={state:"parsed",owner,receipt_key:"a".repeat(64),file_sha256:o.file_sha256,
    created_at:at,updated_at:stamp,selected_request:selection};
  const sections={...all,optimized:true,combinedDetails:true,fullCard:true,allVehicleCategories:true};
  const plan=buildSabyWorkbookFirstRecord({row:r,owner,observation:o,ticket,sections,importedAt:stamp});
  assert.deepEqual(plan.repairFields,{phones:false,emails:true,revenue:false,employees:true});
  assert.deepEqual(plan.fallback,{contacts:true,financials:true,trucks:false});
  assert.deepEqual(sabyWorkbookSupplementSections(sections,plan),{...sections,trucks:false,
    freshContactFields:{phones:false,emails:true},freshFinancialFields:{revenue:false,employees:true}});
  assert.equal(r["Телефон"],"");
  assert.equal(r["Выручка последнего подтвержденного года"],"");
  assert.equal(plan.record.workbook_fleet.count,6);
});
test("conflicting regional phone is a real missing phone; no false completed mask",()=>{
  const r=row(),owners=new Map([["74951234567",new Set([{}])]]);
  const o=parseSabyExportXlsx(bytes({large:false}),owner,{expectedSelection:selection});
  const ticket={state:"parsed",owner,receipt_key:"a".repeat(64),file_sha256:o.file_sha256,
    created_at:at,updated_at:stamp,selected_request:selection};
  const plan=buildSabyWorkbookFirstRecord({row:r,owner,observation:o,ticket,
    sections:all,phoneOwners:owners,importedAt:stamp});
  assert.equal(plan.repairFields.phones,true);
  assert.equal(plan.repairFields.emails,false);
  assert.equal(sabyWorkbookSupplementSections(all,plan).freshContactFields.phones,true);
});

test("disabled fleet first-pass deferral leaves transport gap and preserves the normal independent retry",()=>{
  const r=row(),selected_request={format:"xlsx",sections:["О компании"],fleet_unavailable:true};
  const observation=parseSabyExportXlsx(bytes({hidden:true}),owner,{expectedSelection:selected_request});
  observation.live_evidence={mode:"export_first_passive",index:null,navigation_total:null,observed_at:at};
  const ticket={state:"parsed",owner,receipt_key:"a".repeat(64),file_sha256:observation.file_sha256,
    created_at:at,updated_at:stamp,selected_request};
  const input={row:r,owner,observation,ticket,sections:all,importedAt:stamp};
  const first=buildSabyWorkbookFirstRecord({...input,deferUnavailableFleet:true});
  assert.equal(first.fleetDeferred,true);assert.equal(first.fallback.trucks,false);
  assert.equal(first.record.workbook_import.fleet_status,"provider_section_unavailable_deferred");
  assert.equal(first.record.workbook_fleet,undefined);
  assert.equal(first.record.trucks.status,"missing");
  applySabyEnrichment(r,first.record,{transport:true});
  assert.equal(sabyWorkGaps({row:r,transport:true},{allVehicleCategories:true}).trucks,true);
  const retry=buildSabyWorkbookFirstRecord(input);
  assert.equal(retry.fleetDeferred,false);assert.equal(retry.fallback.trucks,true);
  assert.equal(retry.record.workbook_fleet,undefined);
});
test("disabled fleet deferral never suppresses repair on conflicting, historical or non-contemporaneous evidence",()=>{
  const selected_request={format:"xlsx",sections:["О компании"],fleet_unavailable:true};
  const observation=parseSabyExportXlsx(bytes({hidden:true}),owner,{expectedSelection:selected_request});
  observation.live_evidence={mode:"export_first_passive",index:null,navigation_total:null,observed_at:at};
  const ticket={state:"parsed",owner,receipt_key:"a".repeat(64),file_sha256:observation.file_sha256,
    created_at:at,updated_at:stamp,selected_request};
  const input={row:row(),owner,observation,ticket,sections:all,importedAt:stamp,deferUnavailableFleet:true};
  for(const changed of [
    {...observation,live_evidence:null},
    {...observation,live_evidence:{...observation.live_evidence,navigation_total:1}},
    {...observation,live_evidence:{...observation.live_evidence,index:{count:1}}},
    {...observation,live_evidence:{...observation.live_evidence,phase:"after_original_submission"}},
    {...observation,live_evidence:{...observation.live_evidence,observed_at:stamp}},
    {...observation,fleet:{...observation.fleet,sheet_status:"visible"}}
  ]){
    const out=buildSabyWorkbookFirstRecord({...input,observation:changed});
    assert.equal(out.fleetDeferred,false);assert.equal(out.fallback.trucks,true);
  }
  for(const k of ["trucks","vehicle_fleet","vehicle_fleet_partial","workbook_fleet"]){
    const prior=row();prior.__evidence={saby:{[k]:{count:1}}};
    const out=buildSabyWorkbookFirstRecord({...input,row:prior});
    assert.equal(out.fleetDeferred,false);assert.equal(out.fallback.trucks,true);
  }
  const out=buildSabyWorkbookFirstRecord({...input,fileSource:"operator_supplied",ticket:null});
  assert.equal(out.fleetDeferred,false);assert.equal(out.fallback.trucks,true);
});
