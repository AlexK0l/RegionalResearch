import test from "node:test";
import assert from "node:assert/strict";
import XLSX from "xlsx";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {auditCompletedSabyExports} from "../src/sabyExportCompleted.js";
import {auditSabyWorkbookRegionJournal} from "../src/sabyWorkbookRegionJournal.js";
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

test("completed regional journal preserves exact receipt and row bindings; unknown state remains locked",async()=>{
  const h=harness(),root=await fs.mkdtemp(path.join(os.tmpdir(),"rr-xlsx-region-"));
  const dir=path.join(root,"result-workbook-region-1796277846");await fs.mkdir(dir);
  const put=(n,v)=>fs.writeFile(path.join(dir,n),JSON.stringify(v));
  let ledger;
  h.opts.persistLedger=async l=>{ledger=structuredClone(l);await put("ledger.json",l);};
  h.opts.persistObservation=async(t,o)=>put("observation-"+t.id+".json",o);
  const save=h.opts.persistRecord;
  h.opts.persistRecord=async r=>{await save(r);await put("record-"+r.inn+".json",r);};
  try{
    const commit="a".repeat(40),source_sha256="b".repeat(64),plan=planSabyWorkbookRegion(h.result);
    await put("run.json",{version:1,strategy:"workbook_first_region_v1",commit,source_sha256,max_pending:1,
      companies:plan.entries.map(e=>e.inn),excel_inns:plan.excel.map(e=>e.inn),card_inns:plan.card.map(e=>e.inn)});
    const report=await runSabyWorkbookFirstRegion(h.opts);
    await put("report.json",{...report,commit,source_sha256});
    assert.equal(auditSabyWorkbookRegionJournal(dir).parsed,2);
    assert.deepEqual(auditCompletedSabyExports(root).excluded,ids.slice(0,2));
    const last=ledger.items.at(-1),bad={...last,state:"uncertain",reason:"submission_uncertain"};
    delete bad.file_sha256;delete bad.receipt_key;
    await put("ledger.json",{...ledger,items:[...ledger.items.slice(0,-1),bad]});
    assert.throws(()=>auditCompletedSabyExports(root),/UNRESOLVED/);
    await put("ledger.json",ledger);
    await put("record-"+ids[0]+".json",{...h.records.get(ids[0]),reason:"modified"});
    assert.throws(()=>auditCompletedSabyExports(root),/ROW_HASH/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
});

test("seeded Excel inventory avoids a new Save and is applied with all later phone claims",async()=>{
  const h=harness(),o=owners[0],fileBytes=file(o);
  const {importSabyWorkbookBytes}=await import("../src/sabyWorkbookFirstRecord.js");
  const plan=importSabyWorkbookBytes({bytes:fileBytes,row:h.result.direct_buyers[0],owner:o,
    selection:SABY_EXPORT_REQUEST,importedAt:new Date().toISOString(),sections:{contacts:true,financials:true,trucks:true}});
  const seed={version:1,inn:o.inn,route:"operator_supplied",reason:plan.reason,record:plan.record,
    provenance:{kind:"independent_operator_workbook",file_sha256:plan.record.workbook_import.file_sha256,
      historical_receipt_correlated:false}};
  const before=structuredClone(h.result);
  const frozen=planSabyWorkbookRegion(h.result,{excludedInns:[o.inn],seedRecords:[seed]});
  assert.deepEqual(h.result,before);
  assert.ok(!frozen.excel.some(e=>e.inn===o.inn));
  const report=await runSabyWorkbookFirstRegion({...h.opts,excludedInns:[o.inn],seedRecords:[seed]});
  assert.equal(report.complete,true);assert.equal(report.seeded_companies,1);assert.equal(report.reported_vehicles,4);
  assert.deepEqual(h.calls.filter(x=>x.startsWith("save:")),["save:"+ids[1]]);
  assert.ok(!h.calls.includes("card:"+o.inn));
  assert.equal(h.result.direct_buyers[0]["Телефон"],"");
  assert.equal(h.result.direct_buyers[1]["Телефон"],"");
  assert.equal(report.phone_conflicts,2);
});

test("already mounted complete fleet is stored once without any export reservation or repeat fleet traversal",async()=>{
  const h=harness(),routes=[];
  h.opts.adapter.takeUnsubmittedCard=async owner=>({owner,verifyOwner:async()=>true});
  h.opts.adapter.currentPage=()=>({url:()=>owners[0].source_url});
  h.opts.readRoutingEvidence=async o=>o.inn===ids[0]?{
    owner:o,mode:"export_first_passive",observed_at:new Date().toISOString(),navigation_total:2,
    index:{count:2,categories:[{category:"Грузовые",count:2}]},
    visible_fleet:{status:"verified",count:2,groups:[{category:"Грузовые",count:2,
      vehicles:[{model:"КАМАЗ 5490",year:2020},{model:"КАМАЗ 5490",year:2021}]}]}
  }:null;
  h.opts.persistRoute=async x=>routes.push(x);
  const report=await runSabyWorkbookFirstRegion(h.opts);
  assert.equal(report.complete,true);assert.equal(report.visible_card_companies,1);assert.equal(report.actual_receipt_count,1);
  assert.deepEqual(h.calls.filter(x=>x.startsWith("save:")),["save:"+ids[1]]);
  assert.ok(!h.calls.includes("card:"+ids[0]));
  assert.equal(h.result.direct_buyers[0].__evidence.saby.vehicle_fleet.count,2);
  assert.equal(routes[0].decision.reason,"already_mounted_complete_inventory");
  assert.equal(routes[1].decision.reason,"workbook_required");
});
