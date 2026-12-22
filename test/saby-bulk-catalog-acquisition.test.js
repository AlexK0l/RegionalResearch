import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import XLSX from "xlsx";
import {SABY_BULK_COLUMNS} from "../src/sabyBulkCompanyWorkbook.js";
import {acquireCatalogBatch,catalogBatchKey,planCatalogBatches} from "../src/sabyBulkCatalogAcquisition.js";

const batch={region:"Test region",scope:"all",filterDigest:"a".repeat(64),count:1};
const proof={region:batch.region,scope:batch.scope,filterDigest:batch.filterDigest,
  matchedCount:1,selectedCount:1,settled:true,exactFilters:true,allSelected:true};
function fixture(){
  const raw={"Название":"Test, OOO","ИНН":"0275009544","КПП":"027501001"};
  const ws=XLSX.utils.aoa_to_sheet([SABY_BULK_COLUMNS,SABY_BULK_COLUMNS.map(k=>raw[k]??null)]);
  const wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,ws,"Таблица");
  return XLSX.write(wb,{type:"buffer",bookType:"xlsx"});
}
function setup(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rr-bulk-test-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const calls={exports:0,imports:0};
  const opts={batch,cycleId:"b".repeat(36),account:"c".repeat(64),ledgerRoot:fs.realpathSync(dir),
    allowNewExport:true,now:()=>new Date("2026-12-08T10:00:00Z"),
    registry:{importSource:input=>{calls.imports++;assert.equal(input.rows.length,1);return {id:"source",inserted:1};}},
    adapter:{select:async()=>{},attest:async()=>({...proof}),exportSelected:async()=>{calls.exports++;return fixture();}}};
  return {opts,calls};
}
test("plans bounded observed batches for pending targets, no inferred coverage",()=>{
  const a="0275009544",b="1000002634";
  const result=planCatalogBatches({pendingInns:[a,b],rowBudget:10000,candidates:[
    {...batch,count:10000,targetInns:[a,b],observed:true},
    {...batch,filterDigest:"b".repeat(64),count:10,targetInns:[a],observed:true},
    {...batch,filterDigest:"c".repeat(64),count:5,targetInns:[b],observed:false}]});
  assert.equal(result.plannedRows,10);
  assert.equal(result.uncoveredEstimate,1);
  assert.equal(result.coverageVerified,false);
  assert.throws(()=>catalogBatchKey({...batch,count:10001}));
});
test("exact workbook imports once; a resumed imported batch never orders again",async t=>{
  const {opts,calls}=setup(t);
  const a=await acquireCatalogBatch(opts);
  assert.equal(a.status,"imported");
  assert.equal((await acquireCatalogBatch(opts)).status,"already_imported");
  assert.deepEqual(calls,{exports:1,imports:1});
});
test("wrong region, count, or uncertain selection cannot send export",async t=>{
  const {opts,calls}=setup(t);
  opts.adapter.attest=async()=>({...proof,selectedCount:0});
  await assert.rejects(acquireCatalogBatch(opts),/SELECTION_UNVERIFIED/);
  assert.deepEqual(calls,{exports:0,imports:0});
});
test("ambiguous Save or download failure is not retried automatically",async t=>{
  const {opts,calls}=setup(t);
  opts.adapter.exportSelected=async()=>{calls.exports++;throw Error("unknown outcome");};
  await assert.rejects(acquireCatalogBatch(opts),/unknown outcome/);
  assert.equal((await acquireCatalogBatch(opts)).status,"pending_reconciliation");
  assert.deepEqual(calls,{exports:1,imports:0});
});
test("downloaded row count mismatch cannot be imported or redownloaded",async t=>{
  const {opts,calls}=setup(t);
  opts.batch={...batch,count:2};
  opts.adapter.attest=async()=>({...proof,selectedCount:2,matchedCount:2});
  await assert.rejects(acquireCatalogBatch(opts),/ROW_COUNT_MISMATCH/);
  await assert.rejects(acquireCatalogBatch(opts),/ROW_COUNT_MISMATCH/);
  assert.deepEqual(calls,{exports:1,imports:0});
});
test("import failure reuses the saved workbook, not a second order",async t=>{
  const {opts,calls}=setup(t);
  const original=opts.registry.importSource;
  opts.registry.importSource=()=>{throw Error("disk");};
  await assert.rejects(acquireCatalogBatch(opts),/disk/);
  opts.registry.importSource=original;
  assert.equal((await acquireCatalogBatch({...opts,allowNewExport:false,adapter:null})).status,"imported");
  assert.deepEqual(calls,{exports:1,imports:1});
});

test("an ambiguous export blocks new batches and new regional cycles on the same account",async t=>{
  const {opts,calls}=setup(t);
  opts.adapter.exportSelected=async()=>{calls.exports++;throw Error("unknown outcome");};
  await assert.rejects(acquireCatalogBatch(opts),/unknown outcome/);
  const next={...opts,cycleId:"d".repeat(36),batch:{...batch,filterDigest:"e".repeat(64)}};
  assert.equal((await acquireCatalogBatch(next)).status,"pending_reconciliation");
  assert.deepEqual(calls,{exports:1,imports:0});
});
test("a completed validated file clears the account reservation for the next batch",async t=>{
  const {opts,calls}=setup(t);
  await acquireCatalogBatch(opts);
  assert.equal((await acquireCatalogBatch({...opts,cycleId:"d".repeat(36)})).status,"imported");
  assert.deepEqual(calls,{exports:2,imports:2});
});

test("a larger ceiling cannot enable legacy, partial or over-budget orders",async t=>{
  const {opts,calls}=setup(t);
  const large={...batch,count:231993,matchedCount:231993,regional:true};
  assert.throws(()=>catalogBatchKey(large,{maxRows:100000}),/UNVERIFIED_BATCH/);
  assert.throws(()=>catalogBatchKey(large,{maxRows:300001}),/ROW_LIMIT/);
  assert.throws(()=>catalogBatchKey({...large,regional:false},{maxRows:300000}),/LEGACY_ROW_LIMIT/);
  assert.match(catalogBatchKey(large,{maxRows:300000}),/^[a-f0-9]{64}$/);
  await assert.rejects(acquireCatalogBatch({...opts,maxRows:300000,batch:{...large,matchedCount:231994}}),/PARTIAL_LARGE_REGION/);
  assert.equal(calls.exports,0);
});

test("the 231992-company request cannot reach the adapter or reserve another export",async t=>{
  const {opts,calls}=setup(t);
  for(const count of [100001,231992,300000]){
    const events=[];
    await assert.rejects(acquireCatalogBatch({...opts,maxRows:300000,
      batch:{...batch,count,matchedCount:count,regional:true},
      adapter:{...opts.adapter,select:()=>assert.fail("selection attempted")},
      beforeReserve:()=>assert.fail("intent attempted"),emit:e=>events.push(e)
    }),/^Error: SABY_DIRECT_CATALOG_PROVIDER_ROW_LIMIT$/);
    assert.deepEqual(events,[{stage:"catalog_export_refused",code:"SABY_DIRECT_CATALOG_PROVIDER_ROW_LIMIT",
      requested:count,provider_limit:100000}]);
  }
  assert.equal(calls.exports,0);
  assert.equal(fs.readdirSync(opts.ledgerRoot,{recursive:true}).some(x=>x.endsWith(".json")),false);
});

// Model an old request on disk without going through today's admission path.
function historicalReservation({account,cycleId,ledgerRoot,batch,maxRows},bytes){
  const sha=x=>createHash("sha256").update(x).digest("hex");
  const key=catalogBatchKey(batch,{maxRows}),ledgerKey=sha(JSON.stringify([account,cycleId,key]));
  const dir=path.join(ledgerRoot,ledgerKey);
  fs.mkdirSync(dir);
  const state={version:1,account,cycleId,key,...batch,phase:"pending"};
  if(bytes){
    fs.writeFileSync(path.join(dir,"original.xlsx"),bytes);
    Object.assign(state,{phase:"downloaded",digest:sha(bytes),observedAt:"2026-12-21T12:00:00Z"});
  }
  fs.writeFileSync(path.join(dir,"state.json"),JSON.stringify(state));
  fs.writeFileSync(path.join(ledgerRoot,"pending-"+account+".json"),JSON.stringify({version:1,account,ledgerKey}));
}
test("a legacy 231992 reservation stays pending and blocks a smaller replacement",async t=>{
  const {opts,calls}=setup(t);
  const old={...opts,maxRows:300000,batch:{...batch,regional:true,count:231992,matchedCount:231992}};
  historicalReservation(old);
  for(const request of [old,{...opts,cycleId:"d".repeat(36)},old]){
    assert.deepEqual(await acquireCatalogBatch(request),{status:"pending_reconciliation",newExports:0});
  }
  assert.equal(calls.exports,0);
});

for(const count of [100000,231992])test(`truncated regional shared-string XLSX (${count}) rolls back SQLite, retains original and blocks a second order`,async t=>{
  const {sabyBulkPython}=await import("../src/sabyBulkWorkbookStream.js");
  const {openSabyCompanyRegistry}=await import("../src/sabyCompanyRegistry.js");
  const {listCatalogAcquisitions,catalogAccountPending}=await import("../src/sabyBulkCatalogAcquisition.js");
  const {opts,calls}=setup(t);
  const registry=openSabyCompanyRegistry({account:opts.account,filename:path.join(opts.ledgerRoot,"db.sqlite")});
  t.after(()=>registry.close());
  const filename=path.join(opts.ledgerRoot,"download.xlsx");
  XLSX.writeFile(XLSX.read(fixture(),{type:"buffer"}),filename,{bookSST:true});
  const large={...opts,registry,maxRows:300000,python:sabyBulkPython(process.env),
    batch:{...batch,count,matchedCount:count,regional:true},
    adapter:{...opts.adapter,attest:async()=>({...proof,matchedCount:count,selectedCount:count}),
      exportSelected:async()=>{
        calls.exports++;
        assert.ok(catalogAccountPending(opts.ledgerRoot,opts.account));
        return fs.createReadStream(filename);
      }}};
  if(count>100000)historicalReservation(large,fs.readFileSync(filename));
  for(let i=0;i<2;i++){
    await assert.rejects(acquireCatalogBatch(large),/SABY_BULK_STREAM_ROW_COUNT/);
    assert.equal(registry.summary().sources,0);
    assert.equal(registry.summary().observations,0);
    assert.ok(catalogAccountPending(opts.ledgerRoot,opts.account));
    const [record]=listCatalogAcquisitions(opts.ledgerRoot,opts.account);
    assert.equal(record.phase,"downloaded");
    assert.equal(record.count,count);
  }
  const changed=await acquireCatalogBatch({...large,cycleId:"d".repeat(36)});
  assert.equal(changed.status,"pending_reconciliation");
  assert.equal(calls.exports,count>100000?0:1);
});

test("the large regional reader rejects formulas and oversize counts",async t=>{
  const {sabyBulkPython,streamSabyBulkWorkbook}=await import("../src/sabyBulkWorkbookStream.js");
  const {opts}=setup(t),filename=path.join(opts.ledgerRoot,"formula.xlsx");
  const wb=XLSX.read(fixture(),{type:"buffer"});
  wb.Sheets["Таблица"].A2={t:"n",v:2,f:"1+1"};
  XLSX.writeFile(wb,filename,{bookSST:true});
  const read=async expectedRows=>{
    for await(const row of streamSabyBulkWorkbook(filename,{python:sabyBulkPython(process.env),expectedRows}))
      assert.fail("unexpected row");
  };
  await assert.rejects(read(231993),/SABY_BULK_STREAM_CELL/);
  await assert.rejects(read(300001),/SABY_BULK_STREAM_ROWS/);
});
