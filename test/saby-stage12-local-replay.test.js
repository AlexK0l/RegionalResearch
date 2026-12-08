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
import {createSabyRegistryReceiptReplay,sabyRegistryReceiptMaxAgeDays} from "../src/sabyCompanyRegistryReplay.js";
import {normalizeSabyBulkRow,SABY_BULK_COLUMNS} from "../src/sabyBulkCompanyWorkbook.js";
import {sabyRegistryDigest,projectSabyRegistryCheckpointRow} from "../src/sabyCompanyRegistry.js";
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


test("prior research receipt is reused without a new card visit or Save; unknown models retained",async()=>withStore(async({s,directory,sweepId})=>{
  const c=await parsed(s);await s.close();
  const file=path.join(directory,"registry.sqlite"),registry=openSabyCompanyRegistry({filename:file,account:sabyRegistryAccount("test")});
  try{await bootstrapSabyRegistryReceipts({registry,directory,login:"test"});}finally{registry.close();}
  const env={SABY_LOGIN:"test",SABY_PASSWORD:"test",SABY_STAGE12_ENABLED:"true",
    SABY_STAGE12_XLSX_PIPELINE_ENABLED:"true",SABY_ALL_COMPANY_FLEETS_ENABLED:"true",
    SABY_ALL_VEHICLE_CATEGORIES_ENABLED:"true",SABY_STAGE12_LOOKUP_OVERLAP:"owner",
    SABY_STAGE12_EXPORT_STATE_DIR:directory,SABY_STAGE12_XLSX_PROFILE_MODE:"existing",
    SABY_COMPANY_REGISTRY_ENABLED:"true",SABY_COMPANY_REGISTRY_PATH:file,
    SABY_COMPANY_REGISTRY_RECEIPT_MAX_AGE_DAYS:"30"};
  const result={direct_buyers:[row(c.ticket.owner)],intermediaries:[],leasing:[],statistics:[]},checkpoints=[];
  const oldLedger=await fs.readFile(path.join(directory,sabyRegistryAccount("test"),"sweep-"+sweepId,"ledger.json"));
  const out=await runSabyContactFirst({result,env,
    sessionRunner:async()=>assert.fail("all gaps closed locally: no browser acquisition"),
    createExcelSession:async()=>assert.fail("no export session for fully local new sweep"),
    persistCheckpoint:async(phase,p)=>checkpoints.push(structuredClone(p))});
  const final=result.direct_buyers[0].__evidence.saby;
  assert.equal(out.stats.xlsxRegistryReceiptImports,1);
  assert.equal(out.stats.totalAttempts,0);
  assert.equal(out.stats.fullSweepCompleted,true);
  assert.equal(final.workbook_fleet.count,2);assert.equal(final.workbook_fleet.model_rows,1);
  assert.equal(final.verified_at,c.ticket.updated_at);
  assert.equal(final.workbook_import.registry_reuse.origin_sweep_id,sweepId);
  assert.equal(final.workbook_import.registry_reuse.ticket_id,c.ticket.id);
  assert.equal(final.workbook_fleet.owner_verified_at,c.ticket.owner.verified_at);
  assert.ok(checkpoints.some(p=>p.saby_pass_state.xlsx_registry_receipt_imports===1&&p.saby_pass_state.attempted.length===0));
  assert.deepEqual(await fs.readFile(path.join(directory,sabyRegistryAccount("test"),"sweep-"+sweepId,"ledger.json")),oldLedger);
  assert.equal(sabyRegistryReceiptMaxAgeDays({...env,SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE:"retry"}),0);
  assert.equal(sabyRegistryReceiptMaxAgeDays({...env,SABY_COMPANY_REGISTRY_RECEIPT_MAX_AGE_DAYS:"91"}),0);
  // Future ordinary research can benefit from the same registry without
  // switching the production two-lane scheduler to experimental owner.
  const next={direct_buyers:[row(c.ticket.owner)],intermediaries:[],leasing:[],statistics:[]};
  const normal=await runSabyContactFirst({result:next,env:{...env,SABY_STAGE12_LOOKUP_OVERLAP:"poll"},
    sessionRunner:async()=>assert.fail("no browser for all-local poll sweep"),
    createExcelSession:async()=>assert.fail("no export for all-local poll sweep")});
  assert.equal(normal.stats.xlsxRegistryReceiptImports,1);
  assert.equal(normal.stats.totalAttempts,0);
  assert.equal(normal.stats.fullSweepCompleted,true);
}));

test("historical receipt requires bounded age, exact native source, owner and global phone claims",async()=>withStore(async({s,directory,sweepId})=>{
  const c=await parsed(s);await s.close();
  const file=path.join(directory,"registry.sqlite"),account=sabyRegistryAccount("test");
  const registry=openSabyCompanyRegistry({filename:file,account});
  try{
    await bootstrapSabyRegistryReceipts({registry,directory,login:"test"});
    const other=owner(1),raw=Object.fromEntries(SABY_BULK_COLUMNS.map(k=>[k,null]));
    Object.assign(raw,{"Название":other.name,"ИНН":other.inn,"КПП":other.kpp,"Телефоны":"+74951234567"});
    const bulk=normalizeSabyBulkRow(raw,{fleetFiltered:true});
    registry.importSource({kind:"bulk",scope:"fleet_any",sourceRef:"fixture",digest:sabyRegistryDigest(JSON.stringify(raw)),rows:[bulk]});
  }finally{registry.close();}
  const env={SABY_LOGIN:"test",SABY_COMPANY_REGISTRY_ENABLED:"true",SABY_COMPANY_REGISTRY_PATH:file,
    SABY_STAGE12_EXPORT_STATE_DIR:directory,SABY_COMPANY_REGISTRY_RECEIPT_MAX_AGE_DAYS:"30"};
  const nextId=randomUUID(),target=row(c.ticket.owner),entry={row:target,transport:true};
  const reader=createSabyRegistryReceiptReplay({env,sweepId:nextId});
  try{
    const p=await reader.plan(entry,{trucks:true});
    assert.equal(p.disposition,"replay");
    assert.deepEqual(p.record.contacts.phones,[]);
    assert.deepEqual(p.claimsRecord.contacts.phones,["74951234567"]);
    assert.equal(p.record.workbook_fleet.count,2);
    assert.equal(target.__evidence.saby,undefined);
    assert.equal((await reader.plan({row:row(owner(1)),transport:true},{trucks:true})).disposition,"no_receipt");
    assert.equal((await reader.plan({row:{...target,"КПП":"999999999"},transport:true},{trucks:true})).disposition,"owner_conflict");
  }finally{reader.close();}
  const old=createSabyRegistryReceiptReplay({env,sweepId:nextId,now:Date.parse(c.ticket.updated_at)+31*86400000});
  try{assert.equal((await old.plan(entry,{trucks:true})).disposition,"no_receipt");}finally{old.close();}
  const current=createSabyRegistryReceiptReplay({env,sweepId});
  try{assert.equal((await current.plan(entry,{trucks:true})).disposition,"no_receipt");}finally{current.close();}
  const filename=path.join(directory,account,"sweep-"+sweepId,"observation-"+c.ticket.id+".json");
  const x=JSON.parse(await fs.readFile(filename,"utf8"));x.observation.contacts.phones.push("74959999999");
  await fs.writeFile(filename,JSON.stringify(x));
  const corrupt=createSabyRegistryReceiptReplay({env,sweepId:nextId});
  try{assert.equal((await corrupt.plan(entry,{trucks:true})).disposition,"historical_unavailable");}finally{corrupt.close();}
}));


test("newer independently accepted fleet evidence blocks older workbook replay",async()=>withStore(async({s,directory,sweepId})=>{
  const c=await parsed(s);await s.close();
  const file=path.join(directory,"registry.sqlite"),account=sabyRegistryAccount("test");
  const registry=openSabyCompanyRegistry({filename:file,account});
  const now=Date.parse(c.ticket.updated_at)+2000;
  try{
    await bootstrapSabyRegistryReceipts({registry,directory,login:"test"});
    const latest=row(c.ticket.owner);
    latest.__evidence.saby={
      inn:c.ticket.owner.inn,kpp:c.ticket.owner.kpp,source_url:c.ticket.owner.source_url,
      verified_at:new Date(now-1000).toISOString(),
      collection:{vehicle_fleet:"verified"},
      vehicle_fleet:{status:"verified",source:"SABY",count:1,
        groups:[{category:"Автобусы",count:1,vehicles:[{model:"ПАЗ 3205",year:2020}]}]}
    };
    const detail=projectSabyRegistryCheckpointRow(latest);
    assert.equal(detail.fleet_status,"verified_positive");
    registry.importSource({kind:"checkpoint",scope:"verified_saby",sourceRef:randomUUID(),
      digest:sabyRegistryDigest(JSON.stringify(detail)),rows:[detail]});
  }finally{registry.close();}
  const env={SABY_LOGIN:"test",SABY_COMPANY_REGISTRY_ENABLED:"true",SABY_COMPANY_REGISTRY_PATH:file,
    SABY_STAGE12_EXPORT_STATE_DIR:directory,SABY_COMPANY_REGISTRY_RECEIPT_MAX_AGE_DAYS:"30"};
  const reader=createSabyRegistryReceiptReplay({env,sweepId:randomUUID(),now});
  try{assert.equal((await reader.plan({row:row(c.ticket.owner),transport:true},{trucks:true})).disposition,"history_conflict");}
  finally{reader.close();}
}));


test("bulk general fields shrink ordinary retry masks without losing the fleet requirement",async()=>withStore(async({s,directory,sweepId})=>{
  const c=await parsed(s);await s.close();
  const file=path.join(directory,"registry.sqlite"),registry=openSabyCompanyRegistry({filename:file,account:sabyRegistryAccount("test")});
  let digest;
  try{
    await bootstrapSabyRegistryReceipts({registry,directory,login:"test"});
    const other=owner(1),raw=Object.fromEntries(SABY_BULK_COLUMNS.map(k=>[k,null]));
    Object.assign(raw,{"Название":other.name,"ИНН":other.inn,"КПП":other.kpp,"Телефоны":"+74952222222",
      email:"bulk@example.org","Количество сотрудников":20,"Выручка":999});
    const bulk=normalizeSabyBulkRow(raw,{fleetFiltered:false});digest=sabyRegistryDigest(JSON.stringify(raw));
    registry.importSource({kind:"bulk",scope:"all",sourceRef:digest,digest,rows:[bulk]});
  }finally{registry.close();}
  const env={SABY_LOGIN:"test",SABY_PASSWORD:"test",SABY_STAGE12_ENABLED:"true",
    SABY_STAGE12_XLSX_PIPELINE_ENABLED:"true",SABY_ALL_COMPANY_FLEETS_ENABLED:"true",
    SABY_ALL_VEHICLE_CATEGORIES_ENABLED:"true",SABY_STAGE12_LOOKUP_OVERLAP:"owner",
    SABY_STAGE12_EXPORT_STATE_DIR:directory,SABY_STAGE12_XLSX_PROFILE_MODE:"existing",
    SABY_COMPANY_REGISTRY_ENABLED:"true",SABY_COMPANY_REGISTRY_PATH:file,
    SABY_COMPANY_REGISTRY_BULK_ENABLED:"true",SABY_COMPANY_REGISTRY_UNDATED_BULK_SHA256:digest,
    SABY_COMPANY_REGISTRY_UNDATED_BULK_VALID_UNTIL:"2099-01-01T00:00:00Z"};
  const next=row(owner(1));next["Выручка последнего подтвержденного года"]=1000;
  const result={direct_buyers:[next],intermediaries:[],leasing:[],statistics:[]};
  const prior={version:1,strategy:"full_card_v3",fleet_scope:"all_commercial_v1",fleet_categories:"all_vehicle_categories_v1",
    planned_inns:[owner(1).inn],attempted:["full:"+owner(1).inn],full_card_attempts:{["full:"+owner(1).inn]:
      {contacts:true,financials:true,trucks:true}},combined_detail_attempts:{},verified_inns:[],
    phase_index:1,stats:{},xlsx_pipeline_id:sweepId};
  const checkpoints=[];
  const out=await runSabyContactFirst({result,env,passState:prior,
    sessionRunner:async fn=>fn({page:{},settings:{},context:{}}),
    createExcelSession:async()=>({authenticated:true,exportsEnabled:false,close:async()=>{},
      collectWindow:()=>assert.fail("no live work when account blocked")}),
    persistCheckpoint:async(phase,p)=>checkpoints.push(structuredClone(p))});
  assert.equal(out.stats.xlsxRegistryBulkImports,1);assert.equal(out.stats.xlsxBlocked,true);
  assert.equal(next["Телефон"],"74952222222");assert.equal(next["Численность"],20);
  assert.equal(next["Выручка последнего подтвержденного года"],1000);
  assert.equal(next.__evidence.saby,undefined);
  assert.equal(out.stats.retryPending,1);assert.deepEqual(out.passState.attempted,prior.attempted);
  assert.ok(checkpoints.some(p=>p.saby_pass_state.xlsx_registry_bulk_imports===1&&p.saby_pass_state.attempted.length===1));
}));
