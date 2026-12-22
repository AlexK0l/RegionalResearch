import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import XLSX from "xlsx";
import {SABY_BULK_COLUMNS} from "../src/sabyBulkCompanyWorkbook.js";
import {openSabyCompanyRegistry} from "../src/sabyCompanyRegistry.js";
import {runCatalogAcquisitionCycle,sabyCatalogAutoPolicy,catalogTargetPlan,catalogRestorePending,acquireSabyRegionalCatalog} from "../src/sabyBulkCatalogRuntime.js";
import {reserveCatalogRestore,readCatalogRestore,clearCatalogRestore} from "../src/sabyBulkCatalogAcquisition.js";
import {sabyRegistryAccount} from "../src/sabyCompanyRegistry.js";
const region="Рязанская область",account=sabyRegistryAccount("fixture"),cycleId="12345678-1234-1234-1234-123456789abc";
const rows=[
 {"Организация":"ООО Тест","ИНН":"0275009544","КПП":"027501001","Основание":"Грузоперевозки"},
 {"Организация":"ООО Лес","ИНН":"1000002634","КПП":"100001001","Основание":"Лесозаготовки"}
];
const entries=rows.map(row=>({row}));
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rr-catalog-cycle-"));
 const root=path.join(fs.realpathSync(dir),"ledger");fs.mkdirSync(root);
 const registry=openSabyCompanyRegistry({filename:path.join(fs.realpathSync(dir),"registry.sqlite"),account});
 // Windows does not permit unlinking an open SQLite handle.
 t.after(()=>{registry.close();fs.rmSync(dir,{recursive:true,force:true});});
 const calls={observe:0,select:0,export:0,reset:0};
 const data=rows.map(r=>({"Название":r["Организация"],"ИНН":r["ИНН"],"КПП":r["КПП"],"Количество сотрудников":20}));
 const ws=XLSX.utils.aoa_to_sheet([SABY_BULK_COLUMNS,...data.map(r=>SABY_BULK_COLUMNS.map(k=>r[k]??null))]);
 const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,"Таблица");
 const bytes=XLSX.write(wb,{type:"buffer",bookType:"xlsx"});
 const provider={
   async observe({region,category}){calls.observe++;assert.equal(category,null);return {region,scope:"all",category:null,count:2,observed:true,filterDigest:"a".repeat(64)};},
   async prepare({observed}){const batch={region:observed.region,scope:observed.scope,count:observed.count,filterDigest:observed.filterDigest,regional:true,matchedCount:observed.count};
     return {batch,adapter:{async select(){calls.select++},async attest(){return {...batch,settled:true,exactFilters:true,allSelected:true,matchedCount:batch.count,selectedCount:batch.count}},async exportSelected(){calls.export++;return bytes}}};},
   async reset(){calls.reset++}
 };
 const policy={maxRows:10000,rowBudget:10000,maxBatches:1,minTargets:1,freshness:30};
 return {calls,opts:{region,account,cycleId,root,registry,entries,policy,provider}};
}
test("automatic policy is opt-in and does not change owner acceptance",()=>{
 const env={SABY_CATALOG_AUTO_ENABLED:"true",SABY_COMPANY_REGISTRY_ENABLED:"true",SABY_COMPANY_REGISTRY_BULK_ENABLED:"true"};
 assert.ok(sabyCatalogAutoPolicy(env));assert.equal(sabyCatalogAutoPolicy({...env,SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE:"registry_retry"}),null);
 assert.equal(sabyCatalogAutoPolicy({}),null);
 assert.equal(sabyCatalogAutoPolicy(env).maxRows,100000);
 for(const max of [10000,100000,231993,300000])
   assert.equal(sabyCatalogAutoPolicy({...env,SABY_CATALOG_AUTO_MAX_ROWS:String(max)}).maxRows,max);
 assert.throws(()=>sabyCatalogAutoPolicy({...env,SABY_CATALOG_AUTO_MAX_ROWS:"300001"}));
});
test("regional target plan does not classify companies by activity",()=>{
 const p=catalogTargetPlan(entries,null,{minTargets:1});
 assert.deepEqual(p.groups,[]);
 assert.deepEqual(p.pendingInns,rows.map(r=>r["ИНН"]));
});
test("regional cycle checks the published list ceiling before selection, including count drift",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rr-list-limit-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const events=[];
  let count=231992,prepares=0;
  const opts={region,cycleId,account,entries,root:fs.realpathSync(dir),registry:{},
    policy:{maxRows:300000,minTargets:1,freshness:30},emit:e=>events.push(e),
    beforeReserve:()=>assert.fail("no reservation"),
    provider:{
      observe:async()=>({region,count,scope:"all",category:null,observed:true,documentStamp:42,nationalCount:34686203}),
      prepare:async({confirmCount})=>{
        prepares++;
        assert.equal(confirmCount(100001),false);
        assert.equal(confirmCount(100000),true);
        throw Error("test stopped before selection");
      }
    }};
  await assert.rejects(runCatalogAcquisitionCycle(opts),/SABY_DIRECT_CATALOG_PROVIDER_ROW_LIMIT/);
  assert.equal(prepares,0);
  assert.deepEqual(events,[{stage:"catalog_export_refused",code:"SABY_DIRECT_CATALOG_PROVIDER_ROW_LIMIT",
    requested:231992,provider_limit:100000}]);
  count=100000;
  await assert.rejects(runCatalogAcquisitionCycle(opts),/test stopped before selection/);
  assert.equal(prepares,1);
  assert.deepEqual(fs.readdirSync(dir),[]);
});
test("direct mark-all refuses a large region before touching the grid",async()=>{
  const {prepareDirectRegionalBatch}=await import("../src/sabyRegionalCatalogUi.js");
  const page={url:()=>"https://profile.saby.ru/page/company-list-prof",locator:()=>assert.fail("grid accessed")};
  const observed={observed:true,scope:"all",chips:[region],category:null,count:231992};
  await assert.rejects(prepareDirectRegionalBatch(page,{observed,maxRows:300000}),/SABY_DIRECT_CATALOG_PROVIDER_ROW_LIMIT/);
});
test("one region-only export imports into SQLite; next regional cycle reuses it without a browser request",async t=>{
 const {opts,calls}=fixture(t);
 const result=await runCatalogAcquisitionCycle(opts);
 assert.equal(result.ordered,1);assert.equal(result.rows,2);
 assert.equal(opts.registry.summary().companies,2);
 assert.equal(opts.registry.resolve(rows[0]).fleet,"unknown");
 assert.equal(calls.observe,1);assert.equal(calls.export,1);
 const resumed=await runCatalogAcquisitionCycle(opts);
 assert.equal(resumed.status,"fresh_region");assert.equal(calls.export,1);assert.equal(calls.observe,1);
 const fresh=await runCatalogAcquisitionCycle({...opts,cycleId:"22345678-1234-1234-1234-123456789abc"});
 assert.equal(fresh.freshSkipped,1);assert.equal(calls.export,1);assert.equal(calls.observe,1);
});
test("ambiguous request survives across different research cycles",async t=>{
 const {opts,calls}=fixture(t);
 const original=opts.provider.prepare;
 opts.provider.prepare=async input=>{
   const p=await original(input);p.adapter.exportSelected=async()=>{calls.export++;throw Error("unknown outcome")};return p;
 };
 await assert.rejects(runCatalogAcquisitionCycle(opts),/unknown outcome/);
 const next=await runCatalogAcquisitionCycle({...opts,cycleId:"32345678-1234-1234-1234-123456789abc"});
 assert.equal(next.status,"pending_reconciliation");assert.equal(calls.export,1);
});

test("write-ahead restore guard survives interruption independently of the export ledger",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rr-catalog-restore-"));
  const root=fs.realpathSync(dir),env={SABY_LOGIN:"fixture",SABY_CATALOG_AUTO_STATE_DIR:root},account=sabyRegistryAccount(env.SABY_LOGIN);
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const baseline={region:"Рязанская обл",chips:["Рязанская обл"]};
  reserveCatalogRestore(root,account,baseline);
  assert.equal(catalogRestorePending(env),true);
  assert.deepEqual(readCatalogRestore(root,account),baseline);
  assert.throws(()=>reserveCatalogRestore(root,account,{region:"Тульская обл",chips:["Тульская обл"]}));
  assert.throws(()=>clearCatalogRestore(root,account,{region:"Тульская обл",chips:["Тульская обл"]}));
  await assert.rejects(acquireSabyRegionalCatalog({context:{newPage:async()=>{throw Error("offline")}},env,restoreOnly:true}),/SABY_CATALOG_RESTORE_REQUIRED/);
  assert.equal(catalogRestorePending(env),true);
  clearCatalogRestore(root,account,baseline);
  assert.equal(catalogRestorePending(env),false);
});

test("automatic bulk orders honor the existing account-wide individual receipt lock",async t=>{
  // Match the native receipt store's asynchronous realpath semantics,
  // including Windows short-name/case canonicalization.
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rr-catalog-native-lock-")),base=await fs.promises.realpath(dir);
  const receipts=path.join(base,"receipts");
  await fs.promises.mkdir(receipts);
  const receiptRoot=await fs.promises.realpath(receipts);
  const env={SABY_LOGIN:"fixture",SABY_COMPANY_REGISTRY_ENABLED:"true",SABY_COMPANY_REGISTRY_BULK_ENABLED:"true",
    SABY_CATALOG_AUTO_ENABLED:"true",SABY_CATALOG_AUTO_MIN_TARGETS:"1",
    SABY_COMPANY_REGISTRY_PATH:path.join(base,"registry.sqlite"),
    SABY_CATALOG_AUTO_STATE_DIR:path.join(base,"catalog"),
    SABY_STAGE12_EXPORT_STATE_DIR:receiptRoot};
  const {openSabyStage12ExportStore}=await import("../src/sabyStage12ExportStore.js");
  const s=await openSabyStage12ExportStore({directory:env.SABY_STAGE12_EXPORT_STATE_DIR,account:env.SABY_LOGIN,sweepId:cycleId});
  t.after(async()=>{try{await s.close();}finally{fs.rmSync(dir,{recursive:true,force:true});}});
  let browser=0;
  const r=await acquireSabyRegionalCatalog({env,region,cycleId,entries,
    context:{newPage:async()=>{browser++;throw Error("unexpected browser");}}});
  assert.equal(r.status,"unavailable");
  assert.equal(r.code,"SABY_CATALOG_NATIVE_RECEIPTS_PENDING");
  assert.equal(browser,0);
});


test("provider exception classification preserves exact safe errors without DOM, URL or secret text",async()=>{
  const {catalogErrorCode}=await import("../src/sabyBulkCatalogUi.js");
  const e=Object.assign(Error("page.goto: Timeout with private values"),{name:"TimeoutError"});
  assert.equal(catalogErrorCode(e,"OPEN_CATALOG"),"SABY_CATALOG_TIMEOUT_OPEN_CATALOG");
  assert.equal(catalogErrorCode(Error("SABY_CATALOG_UI_FILTER_PANEL"),"BASELINE"),"SABY_CATALOG_UI_FILTER_PANEL");
  assert.equal(catalogErrorCode(Error("Execution context was destroyed, most likely because of a navigation"),"BASELINE"),"SABY_CATALOG_REMOUNT_BASELINE");
  assert.equal(catalogErrorCode(Error("sensitive exception text"),"OBSERVE_FILTER"),"SABY_CATALOG_FAILED_OBSERVE_FILTER");
});


test("provider's partial selection remains partial and is never automatically ordered again",async t=>{
 const {opts,calls}=fixture(t);
 const origObserve=opts.provider.observe,origPrepare=opts.provider.prepare;
 opts.provider.observe=async spec=>({...await origObserve(spec),count:77193});
 opts.provider.prepare=async input=>{
   const p=await origPrepare({...input,observed:{...input.observed,count:2}});
   p.batch.matchedCount=77193;
   const attest=p.adapter.attest;p.adapter.attest=async()=>({...await attest(),matchedCount:77193});
   return p;
 };
 const result=await runCatalogAcquisitionCycle(opts);
 assert.equal(result.status,"partial_region");assert.equal(result.rows,2);
 assert.equal(calls.export,1);assert.equal(calls.observe,1);
 const again=await runCatalogAcquisitionCycle({...opts,cycleId:"32345678-1234-1234-1234-123456789abc"});
 assert.equal(again.status,"fresh_partial_region");assert.equal(calls.export,1);
});

import {catalogResumePlan} from "../src/sabyBulkCatalogRuntime.js";
import {catalogAccountPending,listCatalogAcquisitions} from "../src/sabyBulkCatalogAcquisition.js";
function resumeFixture(root){
 const env={SABY_LOGIN:"fixture",SABY_CATALOG_AUTO_STATE_DIR:root};
 const refused={version:1,finished:true,status:"unavailable",operation:"BASELINE",code:"SABY_CATALOG_UI_BASELINE_FILTER_MISMATCH"};
 const plan=(extra={})=>catalogResumePlan(env,{xlsx_pipeline_id:cycleId,xlsx_catalog_acquisition:{...refused,...extra}},region);
 return {env,plan};
}
test("a stopped pre-selection refusal has one retry, with both checkpoint and disk guards",async t=>{
 const {opts,calls}=fixture(t),{env,plan}=resumeFixture(opts.root);
 assert.equal(plan(),"baseline_retry");
 assert.equal(plan({code:"SABY_CATALOG_UI_BASELINE_UNSUPPORTED"}),"baseline_retry");
 for(const data of [{baseline_retry:true},{code:"unknown"},{operation:"PREPARE_SELECTION"},{tickets:1},{pending:true},
     {ordered:1},{rows:1},{status:"completed"},{finished:false},{version:2}])assert.equal(plan(data),null);
 const base={chips:[],region:""};
 reserveCatalogRestore(opts.root,account,base);
 assert.equal(plan(),null);clearCatalogRestore(opts.root,account,base);
 assert.equal(catalogRestorePending(env),false);
 await runCatalogAcquisitionCycle(opts);
 assert.equal(plan(),null);
 const stale=await runCatalogAcquisitionCycle({...opts,now:Date.now()+90*86400000});
 assert.equal(stale.status,"cycle_budget_used");assert.equal(calls.observe,1);assert.equal(calls.export,1);
});
test("reject a partial selection at final admission, before reserving or ordering",async t=>{
 const {opts,calls}=fixture(t);
 let checked=0;
 const prepare=opts.provider.prepare;
 opts.provider.prepare=async args=>{
   const p=await prepare(args);p.batch.count=1;
   p.adapter.attest=async()=>({...p.batch,settled:true,exactFilters:true,allSelected:true,matchedCount:2,selectedCount:1});
   return p;
 };
 await assert.rejects(runCatalogAcquisitionCycle({...opts,beforeReserve:b=>{
   checked++;assert.equal(b.count,1);throw Error("partial");
 }}),/partial/);
 assert.equal(checked,1);assert.equal(calls.export,0);assert.equal(catalogAccountPending(opts.root,account),false);
 assert.deepEqual(listCatalogAcquisitions(opts.root,account),[]);
});
test("crash after download: re-import exact bytes with zero browser operations even without targets",async t=>{
 const {opts,calls}=fixture(t),{plan}=resumeFixture(opts.root);
 const registry={...opts.registry,importRegionalBulkRows:async()=>{throw Error("disk");}};
 await assert.rejects(runCatalogAcquisitionCycle({...opts,registry}),/disk/);
 assert.equal(plan(),"recover_only");
 const r=await runCatalogAcquisitionCycle({...opts,entries:[],recoverOnly:true,provider:{}});
 assert.equal(r.status,"local_recovery");assert.equal(r.restored,2);assert.equal(calls.export,1);
 assert.equal(opts.registry.summary().companies,2);
 assert.equal(catalogAccountPending(opts.root,account),false);assert.equal(plan(),null);
});
test("orphaned reservation never permits a new order and a committed reservation is released only after verification",async t=>{
 const {opts,calls}=fixture(t),{plan}=resumeFixture(opts.root);
 await runCatalogAcquisitionCycle(opts);
 const id=fs.readdirSync(opts.root).find(x=>/^[a-f0-9]{64}$/.test(x));
 const marker=path.join(opts.root,"pending-"+account+".json");
 const reserve=key=>fs.writeFileSync(marker,JSON.stringify({version:1,account,ledgerKey:key}));
 reserve("0".repeat(64));assert.equal(plan(),null);
 assert.equal((await runCatalogAcquisitionCycle(opts)).status,"pending_reconciliation");
 reserve(id);assert.equal(plan(),"recover_only");
 const original=path.join(opts.root,id,"original.xlsx"),buf=fs.readFileSync(original);
 fs.appendFileSync(original,"!");
 assert.equal((await runCatalogAcquisitionCycle(opts)).status,"pending_reconciliation");
 assert.ok(fs.existsSync(marker));fs.writeFileSync(original,buf);
 assert.equal((await runCatalogAcquisitionCycle(opts)).status,"fresh_region");
 assert.equal(calls.export,1);assert.equal(fs.existsSync(marker),false);
});

test("paused pass is admitted only with all terminal company receipts and the pre-selection failure",async()=>{
 const {requireStoppedRun,batchBudget}=await import("../scripts/saby-regional-batch.mjs");
 const pin={
   state:{attempted:Array(411),planned_inns:Array(413)},
   orders:{tickets:310,acknowledged:310,parsed:296,rejected:14,pending:0,retained_name_files:14,missing_name_files:0,duplicate_inns:0},
   ledger:{tickets:310,acknowledged:310,duplicate_receipts:0,duplicate_owners:0,changed_during_read:false},
   snapshot:{save_starts_all:310,repeated_rows_all:0,partial_tail:false},
   baseline:{commercial:495,eligible:413,invalid:82,duplicates:0,prior_saby_evidence:0,unresolved:413,phones_missing:413,
     emails_missing:413,employees_missing:413,revenue_missing:413,fleet_missing:413},
   catalog:{status:"unavailable",reason:"SABY_CATALOG_UI_BASELINE_FILTER_MISMATCH",tickets:0,imported_fields_rows:0,pending:false,restore_pending:false}
 };
 requireStoppedRun(pin);
 for(const [key,field] of [["orders","pending"],["orders","missing_name_files"],["ledger","duplicate_receipts"],
   ["snapshot","repeated_rows_all"],["catalog","tickets"],["catalog","restore_pending"],["baseline","prior_saby_evidence"]]){
   assert.throws(()=>requireStoppedRun({...pin,[key]:{...pin[key],[field]:1}}),/SABY_BATCH/);
 }
 const binding={account,cycleId},intent={...binding,count:77212,filterDigest:"a".repeat(64)};
 const batch={...intent,regional:true,scope:"all",region,matchedCount:77212,phase:"downloaded",reserved:true};
 assert.equal(batchBudget([],{...binding,pending:false}),"one_region");
 assert.equal(batchBudget([batch],{...binding,intent,pending:true}),"local_only");
 const large=count=>batchBudget([{...batch,count,matchedCount:count}],{...binding,intent:{...intent,count},pending:true});
 assert.equal(large(231993),"local_only");
 assert.throws(()=>large(300001),/FOREIGN_OR_PARTIAL_BATCH/);
 for(const bad of [{phase:"pending"},{reserved:false},{count:10000},{cycleId:"foreign"},{region:"Тульская область"},{filterDigest:"b".repeat(64)}]){
   assert.throws(()=>batchBudget([{...batch,...bad}],{...binding,intent,pending:true}),/SABY_BATCH/);
 }
});

test("only the unmarked region-not-ready error can resume, once and after durable filter recovery",async t=>{
  const {opts}=fixture(t),{plan}=resumeFixture(opts.root);
  const x={operation:"PREPARE_SELECTION",code:"SABY_DIRECT_CATALOG_REGION_NOT_READY"};
  assert.equal(plan(x),"baseline_retry");
  for(const delta of [{operation:"BASELINE"},{baseline_retry:true},{operation:"RESTORE_FILTER"},{selected:1},
    {code:"SABY_DIRECT_CATALOG_FIRST_ROW_NOT_MARKED"},{pending:true},{ordered:1},{restore_pending:true}]){
    assert.equal(plan({...x,...delta}),null);
  }
  reserveCatalogRestore(opts.root,account,{chips:[],region:""});
  assert.equal(plan(x),null);
  clearCatalogRestore(opts.root,account,{chips:[],region:""});
  await runCatalogAcquisitionCycle(opts);
  assert.equal(plan(x),null);
});

test("reconfirmed regional count reaches admission, closes before reservation and cannot authorize a second export",async t=>{
  const {opts,calls}=fixture(t);
  const {observe,prepare}=opts.provider;
  opts.provider.observe=async spec=>({...await observe(spec),documentStamp:42,nationalCount:34685653,count:3});
  let late;
  opts.provider.prepare=async ({observed,confirmCount})=>{
    late=confirmCount;
    assert.equal(confirmCount(0),false);
    assert.equal(confirmCount(34685653),false);
    assert.equal(confirmCount(2),true);
    assert.equal(confirmCount(1),false);
    return prepare({observed:{...observed,count:2}});
  };
  const result=await runCatalogAcquisitionCycle({...opts,beforeReserve:b=>{
    assert.equal(late(3),false);assert.equal(b.matchedCount,2);assert.equal(b.count,2);
  }});
  assert.equal(result.matched,2);assert.equal(result.rows,2);assert.equal(result.partial,false);
  assert.equal((await runCatalogAcquisitionCycle(opts)).ordered,0);assert.equal(calls.export,1);
});
