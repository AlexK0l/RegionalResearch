import test from "node:test";
import XLSX from "xlsx";
import {createSabyStage12ExcelSession} from "../src/sabyStage12ExcelPipeline.js";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {randomUUID} from "node:crypto";
import {runSabyStage12AsyncBatch} from "../src/sabyStage12AsyncBatch.js";
import {openSabyStage12ExportStore} from "../src/sabyStage12ExportStore.js";
import {runCheckpointedSabyStage12} from "../src/sabyCheckpointIntegration.js";
import {SABY_EXPORT_REQUEST} from "../src/sabyExportPolicy.js";
const ids=["7707083893","7702070139"],owner=(i)=>({inn:ids[i],name:i?"ООО Бета":"ООО Альфа",kpp:i?"770201001":"770101001",
  source_url:"https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-00000000000"+(i+1),
  verified:true,verified_at:new Date().toISOString()});
const tasks=ids.map(inn=>({key:"full:"+inn,inn,sections:{contacts:true,financials:true,trucks:true}}));
function scheduler(capacity){
  const calls=[],started=new Set(),opts={tasks,capacity,
    prepare:async(t,l,{active})=>{calls.push("prepare:"+t.inn+":"+active.length);return {kind:"export"};},
    submit:async(p,t,l)=>{calls.push("save:"+t.inn);started.add(t.inn);return {state:"submitted",receipt_key:String(l+1).repeat(64)};},
    finish:async x=>{calls.push("finish:"+x.task.inn);return {record:{inn:x.task.inn}};},
    repair:async x=>{calls.push("repair:"+x.task.inn);return x.record;},
    readCard:async t=>({inn:t.inn}),onError:async e=>e};
  return {calls,opts,started};
}
test("one server slot overlaps second preparation; two slots permit two acknowledged generations before first download",async()=>{
  for(const capacity of [1,2]){
    const h=scheduler(capacity),r=await runSabyStage12AsyncBatch(h.opts);
    assert.deepEqual(r.outcomes.map(x=>x.record.inn),ids);assert.equal(r.rotate,false);
    assert.ok(h.calls.indexOf("prepare:"+ids[1]+":1")<h.calls.indexOf("finish:"+ids[0]));
    assert.equal(h.calls.indexOf("save:"+ids[1])<h.calls.indexOf("finish:"+ids[0]),capacity===2);
    assert.equal(h.calls.filter(x=>x.startsWith("save:")).length,2);
  }
});
test("unknown second submission is never replayed; unfinished first owner is not committed",async()=>{
  const h=scheduler(2),submit=h.opts.submit;
  h.opts.submit=async(p,t,l)=>{if(l===1)throw Error("uncertain");return submit(p,t,l);};
  const r=await runSabyStage12AsyncBatch(h.opts);
  assert.equal(r.rotate,true);assert.deepEqual(r.unprocessed,[tasks[0].key]);
  assert.equal(r.outcomes.length,1);assert.equal(r.outcomes[0].error.message,"uncertain");
  assert.ok(!h.calls.some(x=>x.startsWith("finish:")));
});
test("account journal excludes interrupted Saves across sweep IDs and reloads exact parsed source",async()=>{
  const directory=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"rr-stage12-store-"))),sweepId=randomUUID();
  let s;
  try{
    s=await openSabyStage12ExportStore({directory,account:"test",sweepId});
    assert.equal(s.canSave(),true);
    assert.deepEqual(s.guardSummary(),{closed:false,blocked:false,known_receipts:0,receipt_limit:false,
      queue_recovery_required:false,outstanding:0,states:{}});
    assert.equal(await openSabyStage12ExportStore({directory,account:"test",sweepId}),null);
    const t=await s.queue.reserve(owner(0),SABY_EXPORT_REQUEST);
    const a=await s.queue.submitted(t.id,"a".repeat(64)),b=await s.queue.ready(a.id,a.receipt_key);
    const o={identity:{status:"matched_export",inn:t.owner.inn,kpp:t.owner.kpp,name:t.owner.name},file_sha256:"b".repeat(64)};
    await s.persistObservation(b,o);await s.queue.parsed(b.id,b.receipt_key,o);
    await s.queue.reserve(owner(1),SABY_EXPORT_REQUEST);
    await s.close();s=null;
    s=await openSabyStage12ExportStore({directory,account:"test",sweepId});
    assert.equal(s.canSave(),false);assert.equal((await s.cached(ids[0])).observation.file_sha256,o.file_sha256);
    assert.equal(s.guardSummary().outstanding,1);
    assert.deepEqual(s.guardSummary().states,{reserved:1});
    await s.close();s=null;
    s=await openSabyStage12ExportStore({directory,account:"test",sweepId:randomUUID()});
    assert.equal(s.canSave(),false);assert.ok(s.excludedKeys().includes("a".repeat(64)));
  }finally{await s?.close();await fs.rm(directory,{recursive:true,force:true});}
});
const row=i=>({"ИНН":ids[i],"Организация":owner(i).name,"Телефон":"","Электронная почта":"",
  "Выручка последнего подтвержденного года":"","Численность":"","Наличие транспорта":"",
  __final_grade:i?"B":"A",__evidence:{source_urls:[]}});
function record(i,sections){
  const o=owner(i);
  return {source:"SABY",source_url:o.source_url,identity:o,collected_at:o.verified_at,
    contacts:sections.contacts?{status:"collected",phones:["74951234567"],emails:[i?"b@example.com":"a@example.com"]}:{status:"missing"},
    financials:{status:"collected",revenue_rub:1000,revenue_year:2025,employees:10},trucks:{status:"missing"},
    workbook_fleet:{version:1,status:"reported",source:"SABY_XLSX",file_sha256:String(i+1).repeat(64),
      file_source:"automated",imported_at:o.verified_at,owner_verified_at:o.verified_at,count_basis:"not_checked",
      count:2,model_rows:1,year_rows:2,groups:[{category:"Автобусы",count:2,model_rows:1,year_rows:2,
        vehicles:[{brand:"ПАЗ",model:"3205",label:"ПАЗ 3205",year:2020,published:null},
          {brand:null,model:null,label:null,year:2021,published:null}]}]},errors:[]};
}
test("real checkpointed Stage12 chooses native batch collector, persists normal cursor and retracts competing new phone",async()=>{
  const result={direct_buyers:ids.map((_,i)=>row(i)),intermediaries:[],leasing:[],statistics:[]},batches=[],saved=[],closed=[];
  const out=await runCheckpointedSabyStage12({result,env:{SABY_STAGE12_ENABLED:"true",SABY_STAGE12_XLSX_PIPELINE_ENABLED:"true",
    SABY_ALL_VEHICLE_CATEGORIES_ENABLED:"true",SABY_ALL_COMPANY_FLEETS_ENABLED:"true",GIRBO_STAGE_ENABLED:"false"},
    sessionRunner:async(fn,opts)=>{assert.equal(opts.acceptDownloads,true);return fn({page:{},settings:{},context:{}});},
    createExcelSession:async({sweepId})=>({authenticated:true,close:async()=>closed.push(sweepId),
      collectWindow:async(tasks,{onOutcome,refreshTask})=>{
        batches.push(tasks.map(t=>[t.key,t.sections.trucks]));const outcomes=[],skipped=[];
        for(const initial of tasks){const t=refreshTask(initial);if(!t){skipped.push(initial.key);continue;}
          const x={key:t.key,record:record(ids.indexOf(t.inn),t.sections),elapsed_ms:5};
          await onOutcome(x,t);outcomes.push({key:t.key,delivered:true,elapsed_ms:5});}
        return {outcomes,skipped,unprocessed:[],rotate:false};}}),
    persistCheckpoint:async(phase,p)=>saved.push(structuredClone(p))});
  assert.equal(out.stats.fullSweepCompleted,true);assert.equal(out.stats.xlsxPipeline,true);
  assert.equal(out.stats.xlsxReportedFleetCompanies,2);assert.equal(out.stats.xlsxPhoneRetractions,1);
  assert.equal(result.direct_buyers[0]["Телефон"],"");assert.equal(result.direct_buyers[1]["Телефон"],"");
  assert.ok(batches[0].every(x=>x[1]));assert.ok(batches.slice(1).flat().every(x=>!x[1]));
  assert.ok(saved.every(p=>p.saby_pass_state?.xlsx_pipeline_id===closed[0]));
  assert.ok(out.passState.attempted.includes("full:"+ids[0]));
  assert.equal(result.direct_buyers[0].__final_grade,"A");
  assert.equal(result.direct_buyers[0].__evidence.saby.workbook_fleet.count,2);
});

test("busy peer is backpressure, not a second fleet scan",async()=>{
  const h=scheduler(2),prepare=h.opts.prepare;let deferred=false;
  h.opts.retryBusyPreSave=true;
  h.opts.prepare=async(t,l,ctx)=>{
    if(t.inn===ids[1]&&!ctx.retryPreSave){deferred=true;throw Error("SABY_EXPORT_SERIAL_PARALLEL_UI_BUSY");}
    if(ctx.retryPreSave)assert.ok(h.calls.includes("finish:"+ids[0]));
    return prepare(t,l,ctx);
  };
  h.opts.readCard=async()=>{throw Error("fleet fallback forbidden for peer contention");};
  const r=await runSabyStage12AsyncBatch(h.opts);
  assert.equal(deferred,true);assert.equal(r.rotate,false);
  assert.equal(r.outcomes.length,2);
  assert.ok(h.calls.indexOf("save:"+ids[1])>h.calls.indexOf("finish:"+ids[0]));
});
test("local observation durable before parsed transition survives restart without another Save",async()=>{
  const directory=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"rr-stage12-local-recover-"))),sweepId=randomUUID();
  let s;
  try{
    s=await openSabyStage12ExportStore({directory,account:"test",sweepId});
    const t=await s.queue.reserve(owner(0),SABY_EXPORT_REQUEST);
    const a=await s.queue.submitted(t.id,"a".repeat(64)),b=await s.queue.ready(a.id,a.receipt_key);
    const o={identity:{status:"matched_export",inn:t.owner.inn,kpp:t.owner.kpp,name:t.owner.name},file_sha256:"b".repeat(64)};
    await s.persistObservation(b,o);await s.close();s=null;
    s=await openSabyStage12ExportStore({directory,account:"test",sweepId});
    assert.equal(s.canSave(),true);
    assert.equal((await s.cached(ids[0])).ticket.state,"parsed");
    assert.equal((await s.cached(ids[0])).observation.file_sha256,o.file_sha256);
  }finally{await s?.close();await fs.rm(directory,{recursive:true,force:true});}
});

for(const mode of ["two_slots","cycle","owner"])
test("native session imports real workbook bytes through durable receipts, then reuses parsed files ("+mode+")",async()=>{
  const directory=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"rr-native-bytes-"))),sweepId=randomUUID();
  const calls=[],pages=[],events=[],sourceTasks=tasks.map((t,i)=>({...t,row:row(i)}));
  const context={pages:()=>pages.filter(p=>!p.closed),newPage:async()=>newPage()};
  function newPage(){
    const p={closed:false,route:"https://profile.saby.ru/",on(){},off(){},setDefaultTimeout(){},
      bringToFront:async()=>{},close:async()=>{p.closed=true;},url:()=>p.route,context:()=>context};
    pages.push(p);return p;
  }
  const page=newPage();
  function bytes(o){
    const i=ids.indexOf(o.inn),b=XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([["Наименование поля","Значение"],
      ["Полное название",o.name],["Краткое название",o.name],["ИНН",o.inn],["КПП",o.kpp],
      ["Телефоны","+7495123456"+(7+i)],["Электронная почта",(i?"b":"a")+"@example.com"]]),"О компании");
    XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([["Категория","Марка","Модель","Год выпуска","VIN номер","Данные опубликованы"],
      ["Автобусы","ПАЗ","3205",2020,null,"16.08.2026"],["Автобусы",null,null,2021,null,"16.08.2026"]]),"Автопарк компании");
    return XLSX.write(b,{type:"buffer",bookType:"xlsx",compression:true});
  }
  const options={page,context,sweepId,settings:{login:"test",delayMs:0},phoneOwners:new Map(),
    env:{SABY_STAGE12_EXPORT_STATE_DIR:directory,SABY_STAGE12_EXPORT_MAX_PENDING:mode==="two_slots"?"2":"1",
      SABY_STAGE12_LOOKUP_OVERLAP:mode==="two_slots"?"off":mode},
    sessionReady:async()=>true,freeMemory:()=>1024*1024*1024,transferPreflight:async()=>({ok:true}),
    onEvent:e=>events.push(e),
    openCard:async(p,r)=>{
      const o=owner(ids.indexOf(r.inn));p.route=o.source_url;calls.push("open:"+o.inn);
      return {owner:o,verifyOwner:async()=>true};
    },
    readEvidence:async(p,c)=>({owner:c.owner,observed_at:new Date().toISOString(),mode:"export_first_passive",
      navigation_total:null,index:null,financials:{status:"collected",revenue_rub:1000,revenue_year:2025,employees:10}}),
    makeAdapter:opts=>{
      let card;
      return {openVerified:async r=>{card=await opts.openVerifiedCard(r);return card.owner;},
        prepareExport:async(o,r)=>r,canSubmitPrepared:async()=>true,
        submit:async(t,r)=>{calls.push("save:"+t.owner.inn);return {status:"submitted",receipt_key:String(ids.indexOf(t.owner.inn)+1).repeat(64),selected_request:r};},
        poll:async t=>({status:"ready",receipt_key:t.receipt_key}),
        download:async t=>{calls.push("download:"+t.owner.inn);return {receipt_key:t.receipt_key,bytes:bytes(t.owner)};},
        takeCompletedCard:async()=>card,resetPreSubmit:async()=>true};
    },
    collectCard:async()=>{calls.push("unexpected_card");throw Error("unexpected full card traversal");},
    collectOnCard:async()=>{calls.push("unexpected_repair");throw Error("unexpected same-card traversal");}
  };
  let s;
  try{
    s=await createSabyStage12ExcelSession(options);
    const first=await s.collectBatch(sourceTasks);
    assert.equal(first.rotate,false);
    assert.deepEqual(first.outcomes.map(x=>x.record.identity.inn),ids);
    assert.deepEqual(first.outcomes.map(x=>x.record.workbook_fleet.count),[2,2]);
    assert.deepEqual(first.outcomes.map(x=>x.record.workbook_fleet.model_rows),[1,1]);
    assert.deepEqual(first.outcomes.map(x=>x.record.financials.employees),[10,10]);
    assert.deepEqual(first.outcomes.map(x=>x.record.contacts.phones),[["74951234567"],["74951234568"]]);
    assert.equal(calls.indexOf("save:"+ids[1])<calls.indexOf("download:"+ids[0]),mode==="two_slots");
    if(mode==="cycle"){
      assert.equal(events.filter(x=>x.stage==="stage12_cycle_lookup_started").length,0);
      assert.equal(events.filter(x=>x.stage==="stage12_cycle_join").length,0);
      assert.ok(events.some(x=>x.stage==="stage12_lookup_overlap_rejected"&&x.requested==="cycle"&&x.effective==="poll"));
      assert.ok(events.some(x=>x.stage==="stage12_xlsx_session"&&x.lookup_overlap==="poll"));
      assert.ok(events.filter(x=>x.stage==="stage12_export_in_flight").every(x=>x.active===1));
    }
    if(mode==="owner"){
      assert.equal(pages.length,1);
      assert.equal(events.filter(x=>x.stage==="stage12_cycle_lookup_started").length,0);
      assert.equal(events.filter(x=>x.stage==="stage12_export_in_flight").length,2);
      assert.ok(events.filter(x=>x.stage==="stage12_export_in_flight").every(x=>x.active===1));
      assert.ok(events.some(x=>x.stage==="stage12_xlsx_session"&&x.ui_lanes===1&&x.lookup_overlap==="owner"));
    }
    assert.equal(events.filter(x=>x.stage==="stage12_export_parsed").length,2);
    const before=[...calls];
    await s.close();s=null;
    s=await createSabyStage12ExcelSession(options);
    const again=await s.collectBatch(sourceTasks);
    assert.equal(again.rotate,false);
    assert.deepEqual(again.outcomes.map(x=>x.record.workbook_import.file_sha256),
      first.outcomes.map(x=>x.record.workbook_import.file_sha256));
    assert.deepEqual(calls,before);
    assert.equal(events.filter(x=>x.stage==="stage12_export_cache_hit").length,2);
    assert.ok(!calls.some(x=>x.startsWith("unexpected_")));
  }finally{await s?.close();await fs.rm(directory,{recursive:true,force:true});}
});

test("known interrupted receipt recovery unblocks new Saves only after exact ready and durable parse",async()=>{
  const directory=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"rr-native-known-recovery-"))),sweepId=randomUUID();
  let s;
  try{
    s=await openSabyStage12ExportStore({directory,account:"test",sweepId});
    const t=await s.queue.reserve(owner(0),SABY_EXPORT_REQUEST);
    await s.persistSupplement(t,{owner:{...t.owner,verified:true}});
    const a=await s.queue.submitted(t.id,"a".repeat(64));
    await s.close();s=null;
    s=await openSabyStage12ExportStore({directory,account:"test",sweepId});
    assert.equal(s.canSave(),false);
    const candidates=s.recoverable();assert.equal(candidates.length,1);assert.equal(candidates[0].ticket.id,t.id);
    assert.equal((await s.recoverySupplement(candidates[0])).owner.inn,t.owner.inn);
    await assert.rejects(s.reconcileRecoveredReady(candidates[0],{status:"ready",receipt_key:"f".repeat(64)}),/RECOVERY_PROOF/);
    const ready=await s.reconcileRecoveredReady(candidates[0],{status:"ready",receipt_key:a.receipt_key});
    assert.equal(ready.state,"ready");assert.equal(s.canSave(),false);
    const o={identity:{status:"matched_export",inn:t.owner.inn,kpp:t.owner.kpp,name:t.owner.name},file_sha256:"b".repeat(64)};
    await s.persistRecovered(candidates[0],o);
    assert.equal(s.canSave(),true);assert.equal(s.recoverable().length,0);
    assert.equal((await s.cached(ids[0])).ticket.state,"parsed");
  }finally{await s?.close();await fs.rm(directory,{recursive:true,force:true});}
});
test("cross-sweep recovery cannot clear an unknown-key reservation",async()=>{
  const directory=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"rr-native-unknown-guard-"))),sweepId=randomUUID();
  let s;
  try{
    s=await openSabyStage12ExportStore({directory,account:"test",sweepId});
    const t=await s.queue.reserve(owner(0),SABY_EXPORT_REQUEST);
    await s.queue.submitted(t.id,"a".repeat(64));
    await s.queue.reserve(owner(1),SABY_EXPORT_REQUEST);
    await s.close();s=null;
    s=await openSabyStage12ExportStore({directory,account:"test",sweepId:randomUUID()});
    const [candidate]=s.recoverable();assert.equal(candidate.sweepId,sweepId);
    await s.reconcileRecoveredReady(candidate,{status:"ready",receipt_key:"a".repeat(64)});
    await s.persistRecovered(candidate,{identity:{status:"matched_export",inn:t.owner.inn,kpp:t.owner.kpp,name:t.owner.name},
      file_sha256:"b".repeat(64)});
    assert.equal(s.recoverable().length,0);assert.equal(s.canSave(),false);
  }finally{await s?.close();await fs.rm(directory,{recursive:true,force:true});}
});

test("blocked account journal stops native regional sweep before consuming any card-only visits",async()=>{
  const result={direct_buyers:ids.map((_,i)=>row(i)),intermediaries:[],leasing:[],statistics:[]},saved=[];
  let closed=0,called=0;
  const out=await runCheckpointedSabyStage12({result,env:{SABY_STAGE12_ENABLED:"true",SABY_STAGE12_XLSX_PIPELINE_ENABLED:"true",
    SABY_ALL_VEHICLE_CATEGORIES_ENABLED:"true",SABY_ALL_COMPANY_FLEETS_ENABLED:"true",GIRBO_STAGE_ENABLED:"false"},
    sessionRunner:async fn=>fn({page:{},settings:{},context:{}}),
    createExcelSession:async()=>({authenticated:true,exportsEnabled:false,recoveryRotation:false,
      close:async()=>{closed++;},collectWindow:async()=>{called++;throw Error("unexpected collection");}}),
    persistCheckpoint:async(phase,p)=>saved.push(structuredClone(p))});
  assert.equal(closed,1);assert.equal(called,0);
  assert.equal(out.stats.xlsxBlocked,true);assert.equal(out.stats.circuitOpen,true);
  assert.equal(out.stats.fullSweepCompleted,false);
  assert.equal(out.passState.attempted.length,0);
  assert.equal(out.deferredInns.length,2);
  assert.ok(saved.length>0&&saved.at(-1).saby_pass_state.attempted.length===0);
});

test("failed in-session export reset does not consume a card-only visit or any later owner",async()=>{
  const directory=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"rr-native-reset-")));
  const calls=[],events=[],page={route:"https://profile.saby.ru/",url(){return this.route;},bringToFront:async()=>{}};
  const context={pages:()=>[page]};
  let session;
  try{
    session=await createSabyStage12ExcelSession({page,context,sweepId:randomUUID(),
      settings:{login:"reset-test",delayMs:0},phoneOwners:new Map(),
      env:{SABY_STAGE12_EXPORT_STATE_DIR:directory,SABY_STAGE12_LOOKUP_OVERLAP:"off"},
      sessionReady:async()=>true,freeMemory:()=>0,transferPreflight:async()=>({ok:true}),
      onEvent:e=>events.push(e),
      openCard:async(p,r)=>{
        const o=owner(ids.indexOf(r.inn));calls.push("open:"+o.inn);p.route=o.source_url;
        return {owner:o,verifyOwner:async()=>true};
      },
      readEvidence:async(p,c)=>({owner:c.owner,observed_at:new Date().toISOString()}),
      makeAdapter:opts=>({openVerified:async r=>(await opts.openVerifiedCard(r)).owner,
        prepareExport:async()=>{throw Error("modal failure");},
        resetPreSubmit:async()=>{throw Error("unresolved history");},
        submit:async()=>assert.fail("new Save"),
      }),
      collectCard:async()=>assert.fail("ordinary card"),collectOnCard:async()=>assert.fail("ordinary supplement")
    });
    let delivered=0;
    await assert.rejects(session.collectWindow(tasks.map((t,i)=>({...t,row:row(i)})),{
      onOutcome:async()=>{delivered++;}
    }),e=>e.name==="SabyBrowserSessionLost"&&e.reason==="export_ui_unresolved");
    assert.equal(delivered,0);
    assert.deepEqual(calls,["open:"+ids[0]]);
    assert.equal(events.filter(x=>x.stage==="stage12_export_ui_unresolved").length,1);
  }finally{await session?.close();await fs.rm(directory,{recursive:true,force:true});}
});

test("owner queue rotates transient failure to the back without consuming its company attempt",async()=>{
  const result={direct_buyers:ids.map((_,i)=>row(i)),intermediaries:[],leasing:[],statistics:[]},orders=[],saved=[];
  let fail=true;
  const out=await runCheckpointedSabyStage12({result,env:{SABY_STAGE12_ENABLED:"true",SABY_STAGE12_XLSX_PIPELINE_ENABLED:"true",
    SABY_ALL_VEHICLE_CATEGORIES_ENABLED:"true",SABY_ALL_COMPANY_FLEETS_ENABLED:"true",SABY_STAGE12_LOOKUP_OVERLAP:"owner",
    SABY_STAGE12_XLSX_PROFILE_MODE:"existing",GIRBO_STAGE_ENABLED:"false"},
    sessionRunner:async fn=>fn({page:{},settings:{},context:{}}),
    createExcelSession:async()=>({authenticated:true,exportsEnabled:true,close:async()=>{},
      collectWindow:async(tasks,{onOutcome,refreshTask})=>{
        orders.push(tasks.map(t=>t.inn));
        if(fail){fail=false;return {outcomes:[],skipped:[],unprocessed:tasks.map(t=>t.key),
          rotate:true,recoveryRotation:true,deferredTasks:[{key:tasks[0].key,operation:"prepare"}]};}
        const outcomes=[],skipped=[];
        for(const initial of tasks){const t=refreshTask(initial);if(!t){skipped.push(initial.key);continue;}
          const i=ids.indexOf(t.inn),r=record(i,t.sections);
          if(r.contacts.status==="collected")r.contacts.phones=["7495123456"+(7+i)];
          const x={key:t.key,record:r,elapsed_ms:5};await onOutcome(x,t);
          outcomes.push({key:t.key,delivered:true,elapsed_ms:5});
        }
        return {outcomes,skipped,unprocessed:[],rotate:false,deferredTasks:[]};
      }}),persistCheckpoint:async(phase,p)=>saved.push(structuredClone(p))});
  assert.equal(orders[1][0],orders[0][1]);
  assert.equal(out.stats.fullSweepCompleted,true);assert.equal(out.stats.totalAttempts,2);
  assert.equal(out.stats.xlsxOwnerPendingDeferrals,0);
  assert.ok(saved.some(p=>Object.keys(p.saby_pass_state.xlsx_owner_deferrals||{}).length===1&&p.saby_pass_state.attempted.length===0));
});
test("owner queue holds exhausted transient recovery separately from attempts and does not finish the pass",async()=>{
  const result={direct_buyers:[row(0)],intermediaries:[],leasing:[],statistics:[]};
  let calls=0;
  const out=await runCheckpointedSabyStage12({result,env:{SABY_STAGE12_ENABLED:"true",SABY_STAGE12_XLSX_PIPELINE_ENABLED:"true",
    SABY_ALL_VEHICLE_CATEGORIES_ENABLED:"true",SABY_ALL_COMPANY_FLEETS_ENABLED:"true",SABY_STAGE12_LOOKUP_OVERLAP:"owner",
    SABY_STAGE12_XLSX_PROFILE_MODE:"existing",GIRBO_STAGE_ENABLED:"false"},
    sessionRunner:async fn=>fn({page:{},settings:{},context:{}}),
    createExcelSession:async()=>({authenticated:true,exportsEnabled:true,close:async()=>{},
      collectWindow:async tasks=>{calls++;return {outcomes:[],skipped:[],unprocessed:tasks.map(t=>t.key),
        rotate:true,recoveryRotation:true,deferredTasks:[{key:tasks[0].key,operation:"prepare"}]};}}),
    persistCheckpoint:async()=>{}});
  assert.equal(calls,2);assert.equal(out.stats.fullSweepCompleted,false);
  assert.equal(out.stats.xlsxOwnerDeferred,true);assert.equal(out.stats.xlsxOwnerPendingDeferrals,1);
  assert.equal(out.passState.phase_index,0);assert.deepEqual(out.passState.attempted,[]);
  assert.equal(out.passState.xlsx_owner_deferrals["full:"+ids[0]].count,2);
});

test("owner acceptance stops at the actual first-pass boundary without scheduling retry visits",async()=>{
  const result={direct_buyers:ids.map((_,i)=>row(i)),intermediaries:[],leasing:[],statistics:[]},visited=[];
  const out=await runCheckpointedSabyStage12({result,env:{SABY_STAGE12_ENABLED:"true",SABY_STAGE12_XLSX_PIPELINE_ENABLED:"true",
    SABY_ALL_VEHICLE_CATEGORIES_ENABLED:"true",SABY_ALL_COMPANY_FLEETS_ENABLED:"true",SABY_STAGE12_LOOKUP_OVERLAP:"owner",
    SABY_INTERNAL_OWNER_ACCEPTANCE_FIRST_PASS:"true",SABY_STAGE12_XLSX_PROFILE_MODE:"existing",GIRBO_STAGE_ENABLED:"false"},
    sessionRunner:async fn=>fn({page:{},settings:{},context:{}}),
    createExcelSession:async()=>({authenticated:true,exportsEnabled:true,close:async()=>{},
      collectWindow:async(tasks,{onOutcome,refreshTask})=>{
        const outcomes=[],skipped=[];
        for(const initial of tasks){const t=refreshTask(initial);if(!t){skipped.push(initial.key);continue;}
          visited.push(t.key);
          const x={key:t.key,error:Object.assign(new Error("review"),{scope:"company"}),elapsed_ms:5};
          // Emit genuine company-level review through existing typed class.
          const {SabyReview}=await import("../src/sabyBrowser.js");
          x.error=new SabyReview("review",{scope:"company",code:"card_changed"});
          await onOutcome(x,t);outcomes.push({key:t.key,delivered:true,elapsed_ms:5});
        }
        return {outcomes,skipped,unprocessed:[],rotate:false,deferredTasks:[]};
      }}),persistCheckpoint:async()=>{}});
  assert.equal(out.stats.xlsxAcceptanceLimited,true);
  assert.equal(out.stats.fullSweepCompleted,false);
  assert.equal(out.passState.phase_index,1);
  assert.deepEqual(visited.map(k=>k.split(":")[0]),ids.map(()=>"full"));
  assert.equal(out.passState.attempted.length,ids.length);
});

test("automatic regional preflight is before the first individual lane, applies real registry data, and preserves fleet work and cursor",async()=>{
  const directory=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"rr-stage12-catalog-")));
  const {openSabyCompanyRegistry,sabyRegistryAccount}=await import("../src/sabyCompanyRegistry.js");
  const {normalizeSabyBulkRow,SABY_BULK_COLUMNS}=await import("../src/sabyBulkCompanyWorkbook.js");
  const env={SABY_STAGE12_ENABLED:"true",SABY_STAGE12_XLSX_PIPELINE_ENABLED:"true",
    SABY_ALL_VEHICLE_CATEGORIES_ENABLED:"true",SABY_ALL_COMPANY_FLEETS_ENABLED:"true",
    SABY_STAGE12_XLSX_PROFILE_MODE:"existing",GIRBO_STAGE_ENABLED:"false",
    SABY_LOGIN:"fixture",SABY_COMPANY_REGISTRY_ENABLED:"true",SABY_COMPANY_REGISTRY_BULK_ENABLED:"true",
    SABY_COMPANY_REGISTRY_PATH:path.join(directory,"registry.sqlite"),SABY_CATALOG_AUTO_ENABLED:"true",
    SABY_CATALOG_AUTO_STATE_DIR:path.join(directory,"catalog"),SABY_CATALOG_AUTO_MIN_TARGETS:"1",
    SABY_STAGE12_EXPORT_STATE_DIR:path.join(directory,"receipts")};
  const result={direct_buyers:ids.map((_,i)=>({...row(i),"КПП":owner(i).kpp})),intermediaries:[],leasing:[],statistics:[]},events=[],saved=[];
  try{
    const out=await runCheckpointedSabyStage12({result,env,region:"Тульская область",
      sessionRunner:async fn=>fn({page:{},settings:{},context:{}}),
      acquireRegionalCatalog:async({entries,region,cycleId})=>{
        assert.equal(region,"Тульская область");assert.equal(entries.length,2);
        assert.equal(saved.at(-1).saby_pass_state.attempted.length,0);
        events.push("catalog");
        const registry=openSabyCompanyRegistry({filename:env.SABY_COMPANY_REGISTRY_PATH,account:sabyRegistryAccount(env.SABY_LOGIN)});
        try{
          const sourceRows=entries.map((e,i)=>{
            const data={"Название":e.row["Организация"],"ИНН":e.row["ИНН"],"КПП":e.row["КПП"],
              "Телефоны":i?"74951234568":"74951234567","email":i?"b@example.com":"a@example.com","Количество сотрудников":20};
            return normalizeSabyBulkRow(Object.fromEntries(SABY_BULK_COLUMNS.map(k=>[k,data[k]??null])));
          });
          registry.importSource({kind:"bulk",scope:"all",region,sourceRef:"f".repeat(64),digest:"f".repeat(64),
            observedAt:new Date().toISOString(),rows:sourceRows});
        }finally{registry.close();}
        return {status:"completed",ordered:1,rows:2};
      },
      createExcelSession:async()=>{
        events.push("card_engine");
        assert.ok(result.direct_buyers.every(r=>r.__evidence.saby_registry_bulk?.source==="SABY_BULK"));
        return {authenticated:true,exportsEnabled:true,close:async()=>{},
          collectWindow:async(tasks,{onOutcome,refreshTask})=>{
            const outcomes=[],skipped=[];
            for(const initial of tasks){const t=refreshTask(initial);if(!t){skipped.push(initial.key);continue;}
              if(t.key.startsWith("full:")){assert.equal(t.sections.contacts,false);assert.equal(t.sections.trucks,true);}
              const x={key:t.key,record:record(ids.indexOf(t.inn),t.sections),elapsed_ms:5};
              await onOutcome(x,t);outcomes.push({key:t.key,delivered:true,elapsed_ms:5});
            }
            return {outcomes,skipped,unprocessed:[],rotate:false};
          }};
      },
      persistCheckpoint:async(phase,p)=>saved.push(structuredClone(p))
    });
    assert.deepEqual(events,["catalog","card_engine"]);
    assert.equal(out.stats.xlsxCatalogAcquisition.ordered,1);
    assert.equal(out.stats.xlsxRegistryBulkImports,2);
    assert.ok(out.passState.attempted.every(x=>/^(full|retry):/.test(x)));
    assert.equal(out.stats.fullSweepCompleted,true);
  }finally{await fs.rm(directory,{recursive:true,force:true});}
});
