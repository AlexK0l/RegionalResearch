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
const region="Рязанская область",account="b".repeat(64),cycleId="12345678-1234-1234-1234-123456789abc";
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
   async observe({region,category}){calls.observe++;return {region,scope:"all",count:category?2:10001,observed:true,filterDigest:category?.code==="49.41"?"a".repeat(64):"c".repeat(64)};},
   async prepare({observed}){const batch={region:observed.region,scope:observed.scope,count:observed.count,filterDigest:observed.filterDigest};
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
 assert.throws(()=>sabyCatalogAutoPolicy({...env,SABY_CATALOG_AUTO_ROW_BUDGET:"10001"}));
});
test("target grouping is a scheduling hint from actual CRM rows",()=>{
 const p=catalogTargetPlan(entries,null,{minTargets:1});
 assert.deepEqual(p.groups.map(g=>g.category.code).sort(),["02","49.41"]);
 assert.deepEqual(p.pendingInns,rows.map(r=>r["ИНН"]));
});
test("oversized region -> observed target partitions -> one native workbook -> real registry -> no duplicate in same sweep",async t=>{
 const {opts,calls}=fixture(t);
 const result=await runCatalogAcquisitionCycle(opts);
 assert.equal(result.ordered,1);
 assert.equal(result.rows,2);
 assert.equal(opts.registry.summary().companies,2);
 assert.equal(opts.registry.resolve(rows[0]).fleet,"unknown");
 assert.equal(calls.export,1);
 const resumed=await runCatalogAcquisitionCycle(opts);
 assert.equal(resumed.status,"cycle_budget_used");
 assert.equal(calls.export,1);
 // A fresh exact source is not re-exported by a new regional cycle.
 const firstCode=opts.registry.summary().sources===1?"02":"49.41";
 const exported=opts.registry.summary();
 assert.equal(exported.sources,1);
 // Tie order is deterministic by filter digest in the planner: "a" and
 // "c" are both possible inputs; read actual ledger to identify it.
 const saved=fs.readdirSync(opts.root).filter(x=>/^[a-f0-9]{64}$/.test(x)).map(x=>JSON.parse(fs.readFileSync(path.join(opts.root,x,"state.json"),"utf8"))).find(x=>x.phase==="imported");
 const chosen=saved.filterDigest==="a".repeat(64)?0:1;
 const fresh=await runCatalogAcquisitionCycle({...opts,entries:[entries[chosen]],cycleId:"22345678-1234-1234-1234-123456789abc"});
 assert.equal(fresh.freshSkipped,1);
 assert.equal(calls.export,1);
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


test("a proven partition is acquired before optional category failures, with no second observation of it",async t=>{
 const {opts,calls}=fixture(t),trace=[];
 opts.policy.maxBatches=3;
 const origObserve=opts.provider.observe,origPrepare=opts.provider.prepare;
 opts.provider.observe=async spec=>{
   trace.push(spec.category?.code||"region");
   if(spec.category?.code==="49.41")throw Error("SABY_CATALOG_UI_CATEGORY_OPTION");
   return origObserve(spec);
 };
 opts.provider.prepare=async input=>{
   trace.push("prepare");assert.equal(input.observed.category.code,"02");
   assert.deepEqual(trace,["region","02","prepare"]);
   return origPrepare(input);
 };
 const result=await runCatalogAcquisitionCycle(opts);
 assert.equal(result.ordered,1);
 assert.equal(result.rows,2);
 assert.equal(result.partitionFailures,1);
 assert.deepEqual(trace,["region","02","prepare","49.41"]);
 assert.equal(calls.export,1);
 assert.equal(opts.registry.summary().companies,2);
});
