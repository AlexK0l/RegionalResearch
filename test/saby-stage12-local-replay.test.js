import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {randomUUID,createHash} from "node:crypto";
import XLSX from "xlsx";
import {openSabyStage12ExportStore,readSabyStage12LocalReceipts} from "../src/sabyStage12ExportStore.js";
import {parseSabyExportPilot} from "../src/sabyExportPilot.js";
import {SABY_EXPORT_REQUEST} from "../src/sabyExportPolicy.js";
import {runSabyContactFirst} from "../src/sabyContactFirst.js";
import {applySabyEnrichment} from "../src/sabyEnrichment.js";
import {openSabyCompanyRegistry,sabyRegistryAccount} from "../src/sabyCompanyRegistry.js";
import {bootstrapSabyRegistryReceipts} from "../src/sabyCompanyRegistryReceipts.js";
import {planSabyLocalReceiptImport,sabyLocalReceiptDisposition,remainingSabyLocalReceiptSections} from "../src/sabyStage12LocalReplay.js";
const owner=(i=0)=>({inn:i?"7702070139":"7707083893",name:i?"ООО Бета":"ООО Альфа",kpp:i?"770201001":"770101001",
  source_url:"https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-00000000000"+(i+1),
  verified:true,verified_at:new Date().toISOString()});
const row=(o=owner())=>({"ИНН":o.inn,"Организация":o.name,"КПП":o.kpp,"Телефон":"",
  "Электронная почта":"","Выручка последнего подтвержденного года":"","Численность":"","Наличие транспорта":"",
  __final_grade:"A",__evidence:{source_urls:[]}});
async function parsed(store,o=owner()){
  const b=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([["Наименование поля","Значение"],["Полное название",o.name],
    ["Краткое название",o.name],["ИНН",o.inn],["КПП",o.kpp],["Телефоны","+74951234567"],["Электронная почта","a@example.com"]]),"О компании");
  XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([["Категория","Марка","Модель","Год выпуска","VIN номер","Данные опубликованы"],
    ["Автобусы","ПАЗ","3205",2020,null,"16.08.2026"],["Автобусы",null,null,2021,null,"16.08.2026"]]),"Автопарк компании");
  const evidence={owner:o,observed_at:new Date().toISOString(),mode:"export_first_passive",navigation_total:null,index:null,
    financials:{status:"collected",revenue_rub:1000,revenue_year:2025,employees:10}};
  const reserved=await store.queue.reserve(o,SABY_EXPORT_REQUEST);
  await store.persistSupplement(reserved,evidence);
  const a=await store.queue.submitted(reserved.id,"a".repeat(64)),ready=await store.queue.ready(a.id,a.receipt_key);
  const observation=parseSabyExportPilot(XLSX.write(b,{type:"buffer",bookType:"xlsx",compression:true}),o,ready,evidence);
  await store.persistObservation(ready,observation);
  const ticket=await store.queue.parsed(ready.id,ready.receipt_key,observation);
  return {ticket,observation};
}
async function withStore(fn){
  const directory=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"rr-native-local-replay-"))),sweepId=randomUUID();
  let s;
  try{s=await openSabyStage12ExportStore({directory,account:"test",sweepId});await fn({s,directory,sweepId});}
  finally{await s?.close();await fs.rm(directory,{recursive:true,force:true});}
}
test("local reader sees only parsed immutable receipts, even while account is locked and another intent is unknown",async()=>withStore(async({s,directory,sweepId})=>{
  const c=await parsed(s);await s.queue.reserve(owner(1),SABY_EXPORT_REQUEST);
  const before=s.queue.snapshot();
  const local=await readSabyStage12LocalReceipts({directory,account:"test",sweepId});
  assert.equal((await local.cached(c.ticket.owner.inn)).observation.file_sha256,c.ticket.file_sha256);
  assert.equal(await local.cached(owner(1).inn),null);
  assert.deepEqual(s.queue.snapshot(),before);assert.equal(s.canSave(),false);
  assert.equal(await readSabyStage12LocalReceipts({directory,account:"test",sweepId:randomUUID()}),null);
}));
test("exact local import preserves prior newer facts and unknown model rows, is idempotent and rejects a different branch",async()=>withStore(async({s})=>{
  const c=await parsed(s),r=row(c.ticket.owner);
  const stamp=new Date(Date.parse(c.ticket.updated_at)+60000).toISOString();
  r.__evidence.saby={inn:c.ticket.owner.inn,kpp:c.ticket.owner.kpp,source_url:c.ticket.owner.source_url,verified_at:stamp,
    collection:{financials:"collected"},financials:{status:"collected",employees:42}};
  const plan=planSabyLocalReceiptImport({...c,row:r,transport:true,phoneOwners:new Map()});
  assert.equal(plan.disposition,"local_import");assert.equal(plan.preserveVerifiedAt,stamp);
  assert.equal(plan.record.financials.employees,42);
  assert.equal(plan.record.workbook_fleet.count,2);assert.equal(plan.record.workbook_fleet.model_rows,1);
  assert.equal(applySabyEnrichment(r,plan.record,{transport:true}).status,"ok");
  r.__evidence.saby.verified_at=plan.preserveVerifiedAt;
  assert.equal(sabyLocalReceiptDisposition(r,c.ticket),"already_applied");
  assert.equal(sabyLocalReceiptDisposition({...r,"КПП":"999999999"},c.ticket),"owner_conflict");
  assert.equal(sabyLocalReceiptDisposition(r,{...c.ticket,file_sha256:"f".repeat(64)}),"different_workbook");
  const mask=remainingSabyLocalReceiptSections(r,{contacts:true,financials:true,trucks:false,fullCard:true,allVehicleCategories:true});
  assert.deepEqual(mask.freshContactFields,{phones:false,emails:false});assert.equal(mask.fullCard,true);
}));
test("actual regional collector replays a durable observation before blocked session without spending either visit",async()=>withStore(async({s,directory,sweepId})=>{
  const c=await parsed(s),other=owner(1);
  await s.queue.reserve(other,SABY_EXPORT_REQUEST);
  const result={direct_buyers:[row(c.ticket.owner),row(other)],intermediaries:[],leasing:[],statistics:[]};
  const old={version:1,strategy:"full_card_v3",fleet_scope:"all_commercial_v1",fleet_categories:"all_vehicle_categories_v1",
    planned_inns:[c.ticket.owner.inn,other.inn],attempted:["full:"+c.ticket.owner.inn],
    full_card_attempts:{["full:"+c.ticket.owner.inn]:{contacts:true,financials:true,trucks:true}},
    combined_detail_attempts:{},verified_inns:[],phase_index:0,stats:{},xlsx_pipeline_id:sweepId,
    xlsx_navigation:{checked:true,applied:0,summary:{}}};
  const checkpoints=[],calls=[];
  const opts={result,passState:old,env:{SABY_LOGIN:"test",SABY_PASSWORD:"test",SABY_STAGE12_ENABLED:"true",
      SABY_STAGE12_XLSX_PIPELINE_ENABLED:"true",SABY_ALL_COMPANY_FLEETS_ENABLED:"true",SABY_ALL_VEHICLE_CATEGORIES_ENABLED:"true",
      SABY_STAGE12_LOOKUP_OVERLAP:"owner",SABY_STAGE12_EXPORT_STATE_DIR:directory,SABY_STAGE12_XLSX_PROFILE_MODE:"existing"},
    sessionRunner:async fn=>{calls.push("browser");return fn({page:{},settings:{},context:{}});},
    createExcelSession:async()=>({authenticated:true,exportsEnabled:false,close:async()=>{},collectWindow:()=>assert.fail("new browser visit")}),
    persistCheckpoint:async(phase,p)=>checkpoints.push(structuredClone(p))};
  const out=await runSabyContactFirst(opts);
  assert.equal(out.stats.xlsxBlocked,true);assert.equal(out.stats.xlsxLocalImports,1);
  assert.deepEqual(out.passState.attempted,old.attempted);assert.deepEqual(out.passState.full_card_attempts,old.full_card_attempts);
  assert.equal(result.direct_buyers[0].__evidence.saby.workbook_fleet.count,2);
  assert.ok(checkpoints.some(p=>p.final_result.direct_buyers[0].__evidence.saby?.workbook_import?.file_sha256===c.ticket.file_sha256));
  const again=await runSabyContactFirst({...opts,passState:out.passState});
  assert.equal(again.stats.xlsxLocalImports,1);assert.deepEqual(again.passState.attempted,old.attempted);
  assert.equal(s.queue.snapshot().items.length,2);assert.equal(calls.length,2);
}));
test("tampered parsed observation is not silently imported",async()=>withStore(async({s,directory,sweepId})=>{
  const {ticket}=await parsed(s);
  const dir=path.join(directory,createHash("sha256").update("test").digest("hex"),"sweep-"+sweepId);
  const f=path.join(dir,"observation-"+ticket.id+".json"),x=JSON.parse(await fs.readFile(f,"utf8"));
  x.observation.contacts.phones.push("74959999999");await fs.writeFile(f,JSON.stringify(x));
  const local=await readSabyStage12LocalReceipts({directory,account:"test",sweepId});
  await assert.rejects(local.cached(ticket.owner.inn),/OBSERVATION_HASH/);
}));

test("permanent registry seeds exact parsed receipts without a browser or receipt mutation",async()=>withStore(async({s,directory,sweepId})=>{
  const c=await parsed(s),pending=owner(1);
  await s.queue.reserve(pending,SABY_EXPORT_REQUEST);
  const registry=openSabyCompanyRegistry({filename:path.join(directory,"registry.sqlite"),account:sabyRegistryAccount("test")});
  try{
    await assert.rejects(bootstrapSabyRegistryReceipts({registry,directory,login:"test"}),/ACCOUNT_BUSY/);
    const ledgerFile=path.join(directory,sabyRegistryAccount("test"),"sweep-"+sweepId,"ledger.json");
    const before=await fs.readFile(ledgerFile,"utf8");
    await s.close();
    const first=await bootstrapSabyRegistryReceipts({registry,directory,login:"test"});
    assert.equal(first.parsed,1);assert.equal(first.navigation_only,1);assert.equal(first.imported,2);
    const resolved=registry.resolve(row(c.ticket.owner));
    assert.equal(resolved.status,"matched");assert.equal(resolved.fleet,"positive");
    assert.equal(resolved.hint.source_url,c.ticket.owner.source_url);
    assert.equal(resolved.phones.length,1);
    const detail=resolved.observations[0].source;
    const saved=registry.observation({sourceId:detail.id,payloadHash:detail.payload_hash});
    assert.equal(saved.raw.workbook_fleet.count,2);assert.equal(saved.raw.workbook_fleet.model_rows,1);
    assert.equal(saved.raw.receipt.file_sha256,c.ticket.file_sha256);
    assert.equal(registry.resolve(row(pending)).fleet,"unknown");
    const again=await bootstrapSabyRegistryReceipts({registry,directory,login:"test"});
    assert.equal(again.imported,0);assert.equal(again.duplicate_sources,1);
    assert.equal(await fs.readFile(ledgerFile,"utf8"),before);
    const file=path.join(path.dirname(ledgerFile),"observation-"+c.ticket.id+".json");
    const x=JSON.parse(await fs.readFile(file,"utf8"));x.observation.contacts.phones.push("74959999999");
    await fs.writeFile(file,JSON.stringify(x));
    await assert.rejects(bootstrapSabyRegistryReceipts({registry,directory,login:"test"}),/OBSERVATION_HASH/);
    assert.equal(registry.summary().companies,2);
  }finally{registry.close();}
}));
