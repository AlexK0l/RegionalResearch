import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {channel} from "node:diagnostics_channel";
import {coldInput,settings,assertCursor,checkAccount,inspectOrders,stateStore,readProgress,buildAudit,workbook,execute} from "../scripts/saby-ryazan-cold.mjs";
import {fault,observe,summarize} from "../scripts/saby-cold-diagnostics.mjs";
import {sabyWholeRegionBaseline,sabyWholeRegionOwnerScope} from "../src/sabyWholeRegionOwner.js";
import {runSabyStage12OwnerWindow} from "../src/sabyStage12OwnerWindow.js";
import {openSabyStage12ExportStore} from "../src/sabyStage12ExportStore.js";
import {checkSabyReportNames} from "../src/sabyReportNameCheck.js";
import {sabyRegistryAccount} from "../src/sabyCompanyRegistry.js";
import {SabyReview} from "../src/sabyBrowser.js";
import XLSX from "xlsx";
const inn="7707083893",name="ООО Регион Тест",kpp="770101001",plan=[inn];
const url="https://profile.saby.ru/page/contractor-info?id=00000000-0000-0000-0000-000000000001";
const owner={inn,name,kpp,source_url:url,verified:true,verified_at:new Date().toISOString()};
const selection={format:"xlsx",sections:["О компании"],fleet_unavailable:true};
const original={direct_buyers:[{"ИНН":inn,"Организация":name,"Телефон":"OLD","Электронная почта":"OLD",
  "Выручка последнего подтвержденного года":1,"Численность":3,"Наличие транспорта":"OLD",
  __evidence:{saby:{inn},saby_registry_bulk:{inn},saby_navigation_hint:{inn}},__comment:"OLD",old:"OLD"}],
  leasing:[],intermediaries:[],statistics:[{old:"OLD"}]};
function setup(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rr-offline-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const root=randomUUID(),id=randomUUID(),input=coldInput(original);
  const cfg={SABY_LOGIN:"fixture",SABY_PASSWORD:"fixture",SABY_STAGE12_EXPORT_STATE_DIR:dir+"/native",
    SABY_STAGE12_HISTORY_NAVIGATION_ENABLED:"true",SABY_STAGE12_GIRBO_NAMES_ENABLED:"true",
    OPENAI_API_KEY:"secret",SABY_COMPANY_REGISTRY_PATH:dir+"/legacy",SABY_COMPANY_REGISTRY_RECEIPT_MAX_AGE_DAYS:"90"};
  const env=settings(cfg,dir,root);
  const scope=sabyWholeRegionOwnerScope(env,input,root);
  const cp={...input,source_mode:"saby",saby_whole_region_run:scope.marker,saby_continuation_root_job_id:root,
    saby_continuation_source_job_id:root,saby_pass_state:{version:1,strategy:"full_card_v3",attempted:[],
      planned_inns:plan,xlsx_pipeline_id:id,phase_index:0}};
  return {cfg,dir,root,id,input,env,cp,scope};
}
test("empty measurements including old evidence and independent finance, source untouched",t=>{
  const {input}=setup(t);
  assert(!JSON.stringify(input).includes("OLD"));
  assert.equal(original.direct_buyers[0].__evidence.saby.inn,inn);
  const b=sabyWholeRegionBaseline(input.final_result);
  for(const k of ["phones","emails","revenue","employees","fleet"])assert.equal(b[k+"_missing"],1);
  assert.equal(b.prior_saby_evidence,0);
});
test("whole region opts into native Saby only, fresh profile and no history",t=>{
  const {env,scope,dir}=setup(t);
  assert.equal(scope.env.SABY_STAGE12_LOOKUP_OVERLAP,"owner");
  assert.equal(scope.env.SABY_STAGE12_XLSX_PROFILE_MODE,"isolated");
  assert.equal(scope.env.SABY_STAGE12_EXPORT_MAX_PENDING,"1");
  assert.equal(env.SABY_COMPANY_REGISTRY_PATH,dir+"/companies.sqlite");
  assert.equal(env.SABY_COMPANY_REGISTRY_RECEIPT_MAX_AGE_DAYS,"0");
  assert.equal(env.SABY_STAGE12_HISTORY_NAVIGATION_ENABLED,"false");
  assert.equal(env.SABY_STAGE12_GIRBO_NAMES_ENABLED,"false");
  assert.equal(env.OPENAI_API_KEY,undefined);
});
test("refuses a changed plan, cursor rollback, foreign pipeline and false finish",t=>{
  const {cp,root}=setup(t),s=cp.saby_pass_state;
  assertCursor(cp,root,plan);
  assert.throws(()=>assertCursor(cp,root,[]));
  assert.throws(()=>assertCursor(cp,root,plan,{...s,attempted:["full:"+inn]}));
  assert.throws(()=>assertCursor(cp,root,plan,{...s,xlsx_pipeline_id:randomUUID()}));
  assert.throws(()=>assertCursor({...cp,phase:"completed"},root,plan));
  assert.throws(()=>assertCursor({...cp,saby_pass_state:null},root,plan,s));
  assert.throws(()=>assertCursor({...cp,saby_pass_state:{...s,xlsx_registry_receipt_imports:1}},root,plan));
});
test("immutable prior order, permitted re-order in new sweep, no duplicate in that sweep after restart",async t=>{
  const {dir,root,id,env,cp}=setup(t);
  const open=sweepId=>openSabyStage12ExportStore({directory:env.SABY_STAGE12_EXPORT_STATE_DIR,account:env.SABY_LOGIN,sweepId});
  const old=await open(randomUUID());
  try{
    const x=await old.queue.reserve(owner,selection);
    await old.queue.submitted(x.id,"a".repeat(64));
    await old.queue.ready(x.id,"a".repeat(64));
    await old.queue.fallback(x.id,"parse_failed",{confirmedTerminal:true});
  }finally{await old.close();}
  const before=checkAccount(env);
  const saved=stateStore(dir,env,root,plan);
  await saved.save(cp);
  const fresh=await open(id);
  try{
    assert(fresh.excludedKeys().includes("a".repeat(64)));
    const ticket=await fresh.queue.reserve(owner,selection);
    assert.throws(()=>fresh.rememberKey("a".repeat(64)),/DUPLICATE_RECEIPT/);
    fresh.rememberKey("b".repeat(64));
    await fresh.queue.submitted(ticket.id,"b".repeat(64));
  }finally{await fresh.close();}
  assert.throws(()=>checkAccount(env),/OTHER_RECEIPT_PENDING/);
  assert.equal(checkAccount(env,id),before);
  const reopened=await open(id);
  try{
    assert(!reopened.canSave());
    await assert.rejects(reopened.queue.reserve(owner,selection));
  }finally{await reopened.close();}
  assert.equal(inspectOrders(env,cp.saby_pass_state,plan).summary.pending,1);
  assert.equal(stateStore(dir,env,root,plan).read().saby_pass_state.xlsx_pipeline_id,id);
  fs.unlinkSync(path.join(env.SABY_STAGE12_EXPORT_STATE_DIR,sabyRegistryAccount(env.SABY_LOGIN),"sweep-"+id,"ledger.json"));
  assert.throws(()=>checkAccount(env,id));
  await assert.rejects(saved.save(cp),/LEDGER_LOST/);
});
test("missing and damaged progress cannot reset a bound pipeline",async t=>{
  const {dir,env,root,cp}=setup(t);
  await stateStore(dir,env,root,plan).save(cp);
  const file=dir+"/progress.json";
  fs.writeFileSync(file,JSON.stringify({cp,hash:"wrong"}));
  assert.throws(()=>readProgress(file),/CHECKPOINT_CHECKSUM/);
  fs.unlinkSync(file);
  assert.throws(()=>stateStore(dir,env,root,plan),/LOST_PIPELINE/);
});
test("busy server blocks any browser action and produces local diagnostics",async t=>{
  const {dir,cfg,input}=setup(t);
  let browser=false;
  await assert.rejects(execute({dir:dir+"/run",revision:"a".repeat(40),cfg,input,announce:()=>{},
    checkIdle:async()=>{throw Error("COLD_PRODUCTION_BUSY");},sessionRunner:async()=>{browser=true;}}),/COLD_PRODUCTION_BUSY/);
  assert(!browser);
  assert.equal(JSON.parse(fs.readFileSync(dir+"/run/diagnostics.json")).finished,false);
});
test("concrete name and transfer failure codes stay attached to their own pass with no raw input",async t=>{
  const {dir}=setup(t),file=dir+"/events",trace=observe(file,plan,()=>{});
  const tag=channel("regionalresearch.saby.test");
  try{
    await runSabyStage12OwnerWindow({tasks:[{key:"full:"+inn,inn}],prepare:async()=>{
      const check=await checkSabyReportNames({inn,kpp,title:"РТ, ООО",row:{"ИНН":inn,"Организация":name},
        route:url,page:{url:()=>url,evaluate:async()=>null}});
      assert.equal(check.reason,"saby_private_conflict");
      throw new SabyReview("SECRET",{scope:"company",code:"card_legal_name_unverified"});
    },submit:assert.fail,finish:assert.fail,release:assert.fail,repair:assert.fail,readCard:assert.fail,
    onOutcome:async out=>trace.record("SABY_SECTION_REVIEW",{inn,phase:"full",code:out.error.code}),
    onError:async e=>e});
    tag.publish({event:"begin",key:"retry:"+inn,operation:"finish"});
    console.info('[SABY_STAGE12_XLSX] '+JSON.stringify({stage:"stage12_report_name_check",reason:"saby_label_conflict",
      inn,diagnostic:{owner_match:"short",title:name,password:"SECRET",url}}));
    tag.publish({event:"name_evidence",inn,part:"xlsx",reason:"report_full_differs"});
    console.info('[SABY_STAGE12_XLSX] '+JSON.stringify({stage:"stage12_export_rejected",inn,parse_code:"SABY_EXPORT_IDENTITY_MISMATCH_FULL_SHORT_NAME"}));
    trace.record("failed",{error:Error("page.goto: net::ERR_CONNECTION_RESET at https://SECRET")});
    trace.check();
  }finally{trace.close();}
  const raw=fs.readFileSync(file,"utf8"),x=summarize(file);
  for(const token of [inn,kpp,url,name,"SECRET"])assert(!raw.includes(token));
  assert.equal(x.cases.find(a=>a.kind==="review").detail,"no_owner_root");
  const e=x.cases.find(a=>a.kind==="xlsx");
  assert.equal(e.row,1);assert.equal(e.pass,"retry");assert.equal(e.detail,"report_full_differs");
  assert.equal(e.labels.owner_match,"short");
  assert.equal(x.cases.at(-1).reason,"ERR_CONNECTION_RESET");
  assert.equal(fault(new Error("private message")).code,"Error");
});
test("report differentiates missing visit from a completed review, and preserves text INNs",t=>{
  const {cp}=setup(t);
  const trace={cases:[]},orders={rows:[]};
  const r=buildAudit(cp,plan,orders,trace);
  assert.equal(r.coverage.unvisited_with_gaps,1);
  cp.saby_pass_state.attempted=["full:"+inn];
  assert.equal(buildAudit(cp,plan,orders,trace).coverage.unvisited_with_gaps,0);
  const book=XLSX.read(workbook(cp,plan,{...r,...trace}),{type:"buffer"});
  assert.equal(XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]])[0]["ИНН"],inn);
});
