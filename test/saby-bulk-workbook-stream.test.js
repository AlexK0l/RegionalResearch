// Real large workbook, actual parser and SQLite, no provider account.
// Run in the dedicated bounded-heap job, not parallel ordinary npm tests.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {openSabyCompanyRegistry} from "../src/sabyCompanyRegistry.js";
import {acquireCatalogBatch} from "../src/sabyBulkCatalogAcquisition.js";
import {sabyBulkPython} from "../src/sabyBulkWorkbookStream.js";
import {SABY_BULK_COLUMNS,normalizeSabyBulkRow} from "../src/sabyBulkCompanyWorkbook.js";
const account="a".repeat(64),region="Рязанская область",cycleId="12345678-1234-1234-1234-123456789abc";
const enabled=process.env.SABY_CATALOG_LARGE_FIXTURE==="1";
const python=sabyBulkPython(process.env);
const generator=
 'import sys,json\n'+
 'from openpyxl import Workbook\n'+
 'n=int(sys.argv[2]); cols=json.loads(sys.argv[3]); w=Workbook(write_only=True);s=w.create_sheet("Таблица");s.append(cols)\n'+
 'for i in range(n):\n'+
 '    a=str(620000000+i); d=str(sum(int(c)*v for c,v in zip(a,(2,4,10,3,5,9,4,6,8)))%11%10); inn=a+d\n'+
 '    data={"Название":"ООО Фикстура "+str(i),"ИНН":inn,"КПП":"620001001","Адрес":"Синтетическая запись "+str(i),"Вид деятельности":"Грузовые перевозки","Количество сотрудников":20+i%80,"Выручка":1000000+i,"Сайт":"https://example.invalid","ОГРН":""}\n'+
 '    s.append([data.get(c) for c in cols])\n'+
 'w.save(sys.argv[1])\n';
test("large: 77,193-row native workbook streamed into one source with 256 MiB V8 heap",{
 skip:!enabled,timeout:360000
},async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rr-large-region-")),root=fs.realpathSync(dir);
 const ledger=path.join(root,"ledger");fs.mkdirSync(ledger);
 const registry=openSabyCompanyRegistry({filename:path.join(root,"registry.sqlite"),account});
 t.after(()=>{registry.close();fs.rmSync(dir,{recursive:true,force:true});});
 const file=path.join(root,"fixture.xlsx"),n=77193;
 const p=spawnSync(python,["-c",generator,file,String(n),JSON.stringify(SABY_BULK_COLUMNS)],{timeout:120000,stdio:"pipe",
   env:{...process.env,PYTHONIOENCODING:"utf-8",PYTHONUTF8:"1"}});
 assert.equal(p.status,0,p.stderr?.toString("utf8"));
 const batch={regional:true,matchedCount:n,count:n,scope:"all",region,filterDigest:"b".repeat(64)};
 let orders=0;
 const opts={batch,account,cycleId,ledgerRoot:ledger,registry,maxRows:100000,python,allowNewExport:true,
 adapter:{async select(){},async attest(){return {...batch,settled:true,exactFilters:true,allSelected:true,matchedCount:n,selectedCount:n}},
   async exportSelected(){orders++;return fs.readFileSync(file)}}};
 const start=performance.now(),result=await acquireCatalogBatch(opts);
 assert.equal(result.status,"imported");assert.equal(result.rows,n);assert.equal(result.inserted,n);
 assert.deepEqual(registry.summary(),{sources:1,observations:n,companies:n});
 assert.equal(registry.sourceInfo(result.sourceId).row_count,n);
 assert.equal((await acquireCatalogBatch({...opts,adapter:null,allowNewExport:false})).status,"already_imported");
 assert.equal(orders,1);
 console.log("LARGE_REGION_FIXTURE "+JSON.stringify({rows:n,elapsed_ms:Math.round(performance.now()-start),
   workbook_bytes:fs.statSync(file).size,registry_bytes:fs.statSync(path.join(root,"registry.sqlite")).size,
   node_rss_mib:Math.round(process.memoryUsage().rss/1048576)}));
});
test("stream failure cannot leave a partial SQLite source",async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rr-stream-rollback-")),root=fs.realpathSync(dir);
 const registry=openSabyCompanyRegistry({filename:path.join(root,"registry.sqlite"),account});
 t.after(()=>{registry.close();fs.rmSync(dir,{recursive:true,force:true});});
 const raw=Object.fromEntries(SABY_BULK_COLUMNS.map(c=>[c,null]));
 Object.assign(raw,{"Название":"Fixture A","ИНН":"0275009544","КПП":"027501001"});
 async function* broken(){yield normalizeSabyBulkRow(raw);throw Error("fixture truncated");}
 await assert.rejects(registry.importBulkStream({scope:"all",region,digest:"c".repeat(64),observedAt:new Date().toISOString(),
   rowCount:10001,rows:broken()}),/fixture truncated/);
 assert.deepEqual(registry.summary(),{sources:0,observations:0,companies:0});
});


test("actual regional shape: duplicate branches and missing identities do not reject full source or authorize cross-owner fields",async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rr-region-mixed-")),root=fs.realpathSync(dir);
 const registry=openSabyCompanyRegistry({filename:path.join(root,"registry.sqlite"),account});
 t.after(()=>{registry.close();fs.rmSync(dir,{recursive:true,force:true});});
 const raw=(o)=>({...Object.fromEntries(SABY_BULK_COLUMNS.map(c=>[c,null])),...o});
 const one=raw({"Название":"Fixture A","ИНН":"0275009544","КПП":"027501001","Телефоны":"74951234567"});
 const branch=raw({...one,"Название":"Fixture Other Branch","Адрес":"Other address"});
 const noKpp=raw({"Название":"Fixture B","ИНН":"1000002634","Телефоны":"74951234567"});
 const noInn=raw({"Название":"Unknown owner","Телефоны":"74951234568"});
 const other=raw({"Название":"Fixture B","ИНН":"1000002634","КПП":"100001001","Телефоны":"74951234568"});
 const rows=[one,branch,one,noKpp,noInn,other];
 const input={scope:"all",region,digest:"c".repeat(64),observedAt:new Date().toISOString(),rowCount:rows.length,rows};
 const r=await registry.importRegionalBulkRows(input);
 assert.equal(r.inserted,3);
 assert.deepEqual(r.stats,{raw_rows:6,accepted_rows:3,excluded_identity_rows:2,missing_inn_rows:1,
  missing_or_invalid_kpp_rows:1,other_identity_rows:0,duplicate_owner_rows:2,exact_duplicate_rows:1});
 assert.deepEqual(registry.regionalImportInfo(r.id),r.stats);
 assert.deepEqual(registry.summary(),{sources:1,observations:3,companies:2});
 assert.equal(registry.sourceInfo(r.id).row_count,6);
 assert.equal(registry.resolve({"Организация":"Fixture A","ИНН":"0275009544","КПП":"027501001"}).status,"review");
 assert.deepEqual(registry.resolve({"Организация":"Fixture B","ИНН":"1000002634","КПП":"100001001"}).phones,[]);
 assert.equal(registry.hasCompetingPhoneClaim("0275009544","74951234567"),true);
 assert.equal((await registry.importRegionalBulkRows(input)).inserted,0);
 await assert.rejects(registry.importRegionalBulkRows({...input,digest:"d".repeat(64),rowCount:7}),/ROW_COUNT/);
 assert.deepEqual(registry.summary(),{sources:1,observations:3,companies:2});
});
