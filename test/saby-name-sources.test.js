import test from "node:test";
import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import {readFileSync,mkdtempSync,rmSync,statSync,readdirSync} from "node:fs";
import os from "node:os";
import path from "node:path";
import XLSX from "xlsx";
import {reviewLedger,inspectRejectedCopy,recheckRejectedCopy,stageSabyReview} from "../scripts/saby-review-coverage.mjs";
import {openSabyStage12ExportStore} from "../src/sabyStage12ExportStore.js";
import {sabyBulkTargetKpp} from "../src/sabyCompanyRegistryBulkEvidence.js";
import {sabyOfficialBulkOwner} from "../src/sabyOfficialBulkOwner.js";
import {freshGirBoNames,newSabyNameLookup} from "../src/sabyGirBoNames.js";
import {verifySabyPrivateRegistryAlias} from "../src/sabyPublicIdentityFallback.js";
const hash=x=>createHash("sha256").update(x).digest("hex");

test("neither Stage 12 entrypoint can import an auxiliary service, including via lazy Saby imports",()=>{
  const seen=new Set();
  function visit(file){
    if(seen.has(file))return;
    seen.add(file);
    const code=readFileSync(new URL("../src/"+file,import.meta.url),"utf8");
    assert.doesNotMatch(file,/^(?:independentInn|sabyIndependent|sabyGirBo|girBo|sabyInnRecoveryStage|publicContact|fnsOpenData)/i);
    if(file.startsWith("saby"))assert.doesNotMatch(code,/https?:\/\/(?:www\.)?(?:tbank\.ru|vbr\.ru|[^/]*nalog\.gov\.ru|api\.openai\.com)|import\(["']openai["']\)|\b(?:runGirBoStage|classifyStage13UnknownModels|verifyVbr|verifyIndependent|runSabyInnRecoveryStage)\s*\(/i);
    for(const [,p] of code.matchAll(/["']\.\/([A-Za-z0-9._-]+\.js)["']/gu))visit(p);
  }
  visit("sabyCheckpointIntegration.js");visit("sabyOnlyContinuation.js");
  for(const name of ["sabyBrowser","sabyStage12ExcelPipeline","sabyReportNameCheck","sabyPublicRegisteredIdentity",
    "sabyCompanyRegistry","sabyContactFirst"])assert.ok(seen.has(name+".js"));
});

test("old service options, public alias bridges and prior annual records cannot authorize new owner decisions",async()=>{
  let calls=0;
  const trap=()=>{calls++;throw Error("unexpected lookup");};
  const row={ИНН:"7707083893",__evidence:{girbo_finance_backfill:{kpp:"770101001"}}};
  assert.equal(sabyBulkTargetKpp(row),null);
  assert.equal(sabyOfficialBulkOwner(row),null);
  assert.throws(()=>newSabyNameLookup(),/SABY_ONLY/);
  assert.equal((await freshGirBoNames({row,lookup:trap})).ok,false);
  assert.equal((await verifySabyPrivateRegistryAlias({}, {verifyIndependent:trap,verifyVbr:trap})).ok,false);
  assert.equal(calls,0);
});

test("a name rejection survives a crash as one protected copy, one terminal ticket and no new Save",async t=>{
  const directory=mkdtempSync(path.join(os.tmpdir(),"saby-labels-"));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const account="fixture",sweepId=randomUUID(),opts={directory,account,sweepId};
  const owner={inn:"7707083893",kpp:"770101001",name:"ООО РТ",verified:true,verified_at:new Date().toISOString(),
    source_url:"https://profile.saby.ru/page/contractor-info?id="+randomUUID()};
  const selection={format:"xlsx",sections:["О компании"],fleet_unavailable:true};
  const key="d".repeat(64),dir=path.join(directory,hash(account),"sweep-"+sweepId);
  const book=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([["Наименование поля","Значение"],[],
    ["Полное название","ООО Регион Тест"],["Краткое название",owner.name],["ИНН",owner.inn],["КПП",owner.kpp]]),"О компании");
  const bytes=XLSX.write(book,{type:"buffer",bookType:"xlsx",compression:true});
  const store=await openSabyStage12ExportStore(opts);
  try{
    const t=await store.queue.reserve(owner,selection);
    await store.persistSupplement(t,{owner,index:null,mode:"export_first_passive",navigation_total:null,observed_at:owner.verified_at});
    await store.queue.submitted(t.id,key);
    const ready=await store.queue.ready(t.id,key);
    const d={reason:"parse_failed",file_sha256:hash(bytes),byte_count:bytes.length,
      parse_code:"SABY_EXPORT_IDENTITY_MISMATCH_FULL_SHORT_NAME",bytes};
    await assert.rejects(store.persistRejected(ready,{...d,bytes:Buffer.alloc(bytes.length)}),/COPY_BINDING/);
    await store.persistRejected(ready,d);
    await store.persistRejected(ready,d);
  }finally{await store.close();}
  const second=await openSabyStage12ExportStore(opts);
  try{
    const ticket=second.ticketFor(owner.inn);
    assert.equal(ticket.state,"fallback");
    assert.equal(ticket.receipt_key,key);
    assert.deepEqual(second.recoverable(),[]);
    const file=path.join(dir,"name-review-"+ticket.id+".xlsx");
    assert.equal(readdirSync(dir).filter(x=>x.endsWith(".xlsx")).length,1);
    assert.deepEqual(readFileSync(file),bytes);
    if(process.platform!=="win32")assert.equal(statSync(file).mode&0o077,0);
    const result={direct_buyers:[{ИНН:owner.inn,Организация:owner.name}],intermediaries:[],leasing:[]};
    const cp={final_result:result,saby_pass_state:{xlsx_metrics:{acknowledged:1,parsed:0,rejected:1}}};
    const ledger=()=>hash(readFileSync(path.join(dir,"ledger.json"))),before=[ledger(),JSON.stringify(cp)];
    const counts=reviewLedger({dir,cp,companies:[owner.inn],registry:{registrationHint:()=>null}});
    assert.equal(counts.matching_files,1);
    assert.equal(counts.new_saves,0);
    assert.equal(counts.diagnostics[0].owner_match,"short");
    assert.equal(counts.diagnostics[0].ogrn_present,false);
    const artifact=JSON.parse(readFileSync(path.join(dir,"rejected-"+ticket.id+".json")));
    assert.throws(()=>inspectRejectedCopy(bytes,{...ticket,receipt_key:"f".repeat(64)},artifact),/FILE_BINDING/);
    const candidate={inn:owner.inn,kpp:owner.kpp,ogrn:"1027700132195",name:owner.name,payload_hash:"c".repeat(64)};
    const row=result.direct_buyers[0],registry={registrationHint:()=>candidate};
    const evidence=JSON.parse(readFileSync(path.join(dir,"supplement-"+ticket.id+".json")));
    const valid={bytes,ticket,artifact,row,evidence,candidate},staging=path.join(directory,"review");
    const approved=recheckRejectedCopy(valid);
    assert.ok(approved);
    assert.equal(approved.observation.file_sha256,hash(bytes));
    for(const delta of [{candidate:null},{candidate:{...candidate,kpp:"771101001"}},
      {row:{...row,Организация:"АО РТ"}},{evidence:{...evidence,owner:{...owner,verified:false}}},
      {evidence:{...evidence,observed_at:"2020-01-01"}},{evidence:{...evidence,owner:{...owner,source_url:owner.source_url+"X"}}}])
      assert.equal(recheckRejectedCopy({...valid,...delta}),null);
    assert.throws(()=>recheckRejectedCopy({...valid,bytes:Buffer.alloc(bytes.length)}),/FILE_BINDING/);
    for(const state of ["uncertain","reserved","parsed","submitted","ready"])
      assert.throws(()=>recheckRejectedCopy({...valid,ticket:{...ticket,state}}),/FILE_BINDING/);
    for(let n=0;n<2;n++){
      const totals=reviewLedger({dir,cp,registry,staging});
      assert.equal(totals.staged,1);
      assert.equal(totals.missing_originals,0);
      assert.equal(totals.new_saves,0);
    }
    assert.deepEqual(readdirSync(staging),[ticket.id+".json"]);
    const stored=path.join(staging,ticket.id+".json");
    assert.equal(statSync(stored).mode&0o077,0);
    assert.throws(()=>stageSabyReview(staging,{...approved,receipt_key:"a".repeat(64)}),/STAGING_CONFLICT/);
    assert.deepEqual(JSON.parse(readFileSync(stored)),JSON.parse(JSON.stringify(approved)));
    assert.equal(second.ticketFor(owner.inn).state,"fallback");
    await assert.rejects(second.queue.reserve(owner,selection),/DUPLICATE_OWNER/);
    assert.deepEqual([ledger(),JSON.stringify(cp)],before);
  }finally{await second.close();}
});

test("historical third-party aliases keep the original receipt readable but cannot license a new Save",async()=>{
  const {createSabyExportQueue}=await import("../src/sabyExportQueue.js");
  const owner={inn:"7707083893",kpp:"770101001",name:"ООО РТ",verified:true,verified_at:new Date().toISOString(),
    source_url:"https://profile.saby.ru/page/contractor-info?id="+randomUUID(),
    registered_alias:{method:"registered_independent_private_requisites",full_name:"ООО Регион Тест",visible_name:"ООО РТ"}};
  const selection={format:"xlsx",sections:["О компании"],fleet_unavailable:true};
  const q=createSabyExportQueue({persist:async()=>{}});
  await assert.rejects(q.reserve(owner,selection),/SABY_ALIAS_REQUIRED/);
  const snapshot=q.snapshot();
  const {verified,...saved}=owner;
  snapshot.items.push({id:randomUUID(),state:"parsed",owner:saved,receipt_key:"a".repeat(64),
    file_sha256:"b".repeat(64),created_at:owner.verified_at,updated_at:owner.verified_at,selected_request:selection});
  const restored=createSabyExportQueue({snapshot,persist:async()=>assert.fail()});
  assert.deepEqual(restored.snapshot(),snapshot);
});
