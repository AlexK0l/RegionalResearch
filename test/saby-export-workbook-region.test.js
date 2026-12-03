import test from "node:test";
import assert from "node:assert/strict";
import XLSX from "xlsx";
import {parseSabyExportXlsx} from "../src/sabyExportWorkbook.js";
import {runSabyWorkbookFirstRegion,planSabyWorkbookRegion} from "../src/sabyWorkbookFirstRegion.js";
import {sabyStoredVehicleWorkbook,sabyWorkGaps} from "../src/sabyEnrichment.js";
import {SABY_EXPORT_REQUEST} from "../src/sabyExportPolicy.js";
const names=["ООО Альфа","ООО Бета","ИП Иванов"];
const ids=["7707083893","7702070139","500100732259"];
const owners=ids.map((inn,i)=>({inn,name:names[i],kpp:i===2?null:"770101001",verified:true,
  verified_at:new Date().toISOString(),source_url:"https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-00000000000"+(i+1)}));
const phone="74951234567";
const row=(inn,i)=>({"ИНН":inn,"Организация":names[i],"Телефон":"","Электронная почта":"",
  "Выручка последнего подтвержденного года":1000000,"Численность":10,"Наличие транспорта":""});
function file(o){
  const b=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([["Наименование поля","Значение"],
    ["Полное название",o.name],["Краткое название",o.name],["ИНН",o.inn],["КПП",o.kpp],
    ["Телефоны","+74951234567"],["Электронная почта","contact@example.com"],["Численность сотрудников","10 чел."]]),"О компании");
  XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([["Категория","Марка","Модель","Год выпуска","VIN номер","Данные опубликованы"],
    ["Грузовые","КАМАЗ","5490","2020",null,"16.08.2026"],["Грузовые","КАМАЗ","Модель неизвестна","2020",null,"16.08.2026"]]),"Автопарк компании");
  return XLSX.write(b,{type:"buffer",bookType:"xlsx",compression:true});
}
function harness(){
  const result={direct_buyers:ids.map(row),intermediaries:[],leasing:[]},calls=[],records=new Map(),observations=[];
  const owner=i=>({...owners[i],verified_at:new Date().toISOString()});
  const adapter={maxPending:1,currentPage:()=>({}),openVerified:async row=>{
    calls.push("open:"+row.inn);return owner(ids.indexOf(row.inn));},
    prepareExport:async()=>SABY_EXPORT_REQUEST,
    submit:async t=>{calls.push("save:"+t.owner.inn);return {status:"submitted",receipt_key:String(ids.indexOf(t.owner.inn)+1).repeat(64),selected_request:SABY_EXPORT_REQUEST};},
    poll:async t=>({status:"ready",receipt_key:t.receipt_key}),
    download:async t=>({receipt_key:t.receipt_key,bytes:file(t.owner)}),
    takeCompletedCard:async t=>{calls.push("handoff:"+t.owner.inn);return {owner:{...t.owner,verified:true}};}};
  return {result,calls,records,observations,opts:{result,adapter,
    parse:(bytes,o,t)=>parseSabyExportXlsx(bytes,o,{expectedSelection:t.selected_request}),
    persistLedger:async l=>{calls.push("ledger:"+l.items.at(-1)?.state);},
    persistObservation:async(t,o)=>{observations.push([t.owner.inn,o.file_sha256]);},
    persistRecord:async r=>{assert.ok(!records.has(r.inn));records.set(r.inn,structuredClone(r));calls.push("record:"+r.inn);},
    readRecord:async inn=>structuredClone(records.get(inn)),
    collectOnCard:async(entry,c,mask)=>{calls.push("repair:"+entry.inn);assert.equal(mask.trucks,false);return null;},
    collectCard:async(entry,mask)=>{calls.push("card:"+entry.inn);const o=owner(ids.indexOf(entry.inn));
      return {identity:{inn:o.inn,name:o.name,kpp:o.kpp,verified:true},source_url:o.source_url,
        collected_at:new Date().toISOString(),contacts:{status:"collected",phones:[],emails:["ip@example.com"]}};}
  }};
}
test("regional Excel-first uses one receipt per legal fleet, preserves unknown model rows, cards only for remaining work",async()=>{
  const h=harness(),report=await runSabyWorkbookFirstRegion(h.opts);
  assert.equal(report.complete,true);assert.equal(report.planned_excel,2);assert.equal(report.planned_card,1);
  assert.equal(report.reported_vehicles,4);assert.equal(report.reported_models,2);
  assert.deepEqual(h.calls.filter(x=>x.startsWith("save:")),ids.slice(0,2).map(i=>"save:"+i));
  assert.deepEqual(h.calls.filter(x=>x.startsWith("card:")),["card:"+ids[2]]);
  assert.equal(sabyStoredVehicleWorkbook(h.result.direct_buyers[0]).count,2);
  assert.equal(sabyWorkGaps({row:h.result.direct_buyers[0],transport:true},{allVehicleCategories:true}).trucks,false);
  // Same fresh phone in both files: neither new assignment wins.
  assert.equal(h.result.direct_buyers[0]["Телефон"],"");assert.equal(h.result.direct_buyers[1]["Телефон"],"");
  assert.equal(report.phone_conflicts,2);
  assert.ok(h.calls.indexOf("record:"+ids[0])<h.calls.indexOf("open:"+ids[1]));
  assert.equal(report.production_sqlite_writes,0);
});
test("an unknown Save stops all further reads, never retries, and does not invent a completed record",async()=>{
  const h=harness();h.opts.adapter.submit=async()=>{h.calls.push("uncertain");throw Error("unknown");};
  const r=await runSabyWorkbookFirstRegion(h.opts);
  assert.equal(r.stopped,"submission_uncertain");assert.equal(r.complete,false);
  assert.equal(r.processed,0);assert.equal(h.records.size,0);
  assert.deepEqual(h.calls.filter(x=>x.startsWith("open:")),["open:"+ids[0]]);
  assert.equal(h.calls.filter(x=>x.startsWith("card:")).length,0);
});
test("past owners with acknowledged export history use card route without another Save",()=>{
  const h=harness(),plan=planSabyWorkbookRegion(h.result,{excludedInns:[ids[0]]});
  assert.deepEqual(plan.excel.map(x=>x.inn),[ids[1]]);
  assert.deepEqual(new Set(plan.card.map(x=>x.inn)),new Set([ids[0],ids[2]]));
});
