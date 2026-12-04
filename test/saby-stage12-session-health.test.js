import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID,createHash} from "node:crypto";
import {createSabyStage12ExcelSession} from "../src/sabyStage12ExcelPipeline.js";
import {SabyBrowserSessionLost,requireSabyBrowserSession} from "../src/sabyBrowserSessionHealth.js";
import {runSabyContactFirst} from "../src/sabyContactFirst.js";
import {repairAuditedClosedBrowserCursor,repairSabyRyazanInterruptedCursor,RYAZAN_INTERRUPTED_JOB} from "../src/sabyRyazanInterruptedCursor.js";
test("failed local transfer probe cannot start any company visit and releases the account lock",async()=>{
  let closed=0,connected=true;
  const context={browser:()=>({isConnected:()=>connected})};
  const page={isClosed:()=>!connected};
  const options={page,context,settings:{login:"fixture"},sweepId:randomUUID(),
    sessionReady:async()=>true,openStore:async()=>({canSave:()=>true,close:async()=>{closed++;}})};
  await assert.rejects(createSabyStage12ExcelSession({...options,transferPreflight:async()=>{
    connected=false;return {ok:false,context_alive:false};
  }}),e=>e instanceof SabyBrowserSessionLost&&e.reason==="target_closed");
  assert.equal(closed,1);
  connected=true;
  await assert.rejects(createSabyStage12ExcelSession({...options,transferPreflight:async()=>({ok:false,context_alive:true})}),
    e=>e instanceof SabyBrowserSessionLost&&e.reason==="transfer_preflight_failed");
  assert.equal(closed,2);
  assert.throws(()=>requireSabyBrowserSession({isClosed:()=>true},context),SabyBrowserSessionLost);
});
test("whole native stage reconnects dead preflight without consuming planned owners; profiles never reused",async()=>{
  const result={direct_buyers:[{"ИНН":"7707083893","Организация":"ООО Альфа","Телефон":"",
    "Электронная почта":"","Выручка последнего подтвержденного года":"","Численность":"","Наличие транспорта":"",
    __final_grade:"A",__evidence:{source_urls:[]}}],intermediaries:[],leasing:[],statistics:[]};
  const profiles=[],snapshots=[];
  let starts=0,storesClosed=0;
  const out=await runSabyContactFirst({result,env:{SABY_STAGE12_ENABLED:"true",SABY_STAGE12_XLSX_PIPELINE_ENABLED:"true",
      SABY_ALL_COMPANY_FLEETS_ENABLED:"true",SABY_ALL_VEHICLE_CATEGORIES_ENABLED:"true"},
    sessionRunner:async(fn,opts)=>{
      profiles.push(opts.env.SABY_PROFILE_DIR);
      let connected=true;starts++;
      const page={isClosed:()=>!connected},context={browser:()=>({isConnected:()=>connected})};
      return fn({page,context,settings:{login:"fixture"},disconnect:()=>{connected=false;}});
    },
    createExcelSession:async opts=>createSabyStage12ExcelSession({...opts,sessionReady:async()=>true,
      openStore:async()=>({canSave:()=>true,close:async()=>{storesClosed++;}}),
      transferPreflight:async()=>{opts.disconnect();return {ok:false,context_alive:false};}}),
    recoveryWait:async()=>{},persistCheckpoint:async(phase,p)=>snapshots.push(structuredClone(p.saby_pass_state))});
  assert.equal(starts,3);assert.equal(storesClosed,3);
  assert.equal(new Set(profiles).size,3);
  assert.equal(out.stats.totalAttempts,0);assert.equal(out.stats.review,0);
  assert.equal(out.stats.browserRestarts,2);assert.equal(out.stats.fullSweepCompleted,false);
  assert.equal(out.passState.attempted.length,0);
  assert.ok(snapshots.every(p=>p.attempted.length===0));
});
test("repair is scoped to the original stopped job and rejects a different cursor",()=>{
  assert.equal(repairSabyRyazanInterruptedCursor({},"another-job"),null);
  assert.throws(()=>repairSabyRyazanInterruptedCursor({region:"Рязанская область"},RYAZAN_INTERRUPTED_JOB),
    /SABY_RYAZAN_CURSOR_REPAIR_MISMATCH/);
  assert.equal(repairSabyRyazanInterruptedCursor({saby_pass_state:{closed_browser_repair:{job_id:RYAZAN_INTERRUPTED_JOB}}},RYAZAN_INTERRUPTED_JOB),null);
});

test("audited repair restores only nine invalid attempts; source rows, verified attempts and wall clock remain unchanged",()=>{
  const good=Array.from({length:25},(_,i)=>String(7700000000+i));
  const failures=Array.from({length:9},(_,i)=>[String(6200000000+i),i!==3&&i!==7,i+2]);
  const planned=[...good,...failures.map(x=>x[0]),...Array.from({length:379},(_,i)=>String(5000000000+i))];
  const planHash=createHash("sha256").update(JSON.stringify(planned)).digest("hex");
  const attempted=[...good,...failures.map(x=>x[0])].map(id=>"full:"+id);
  const masks=Object.fromEntries([...good.map(id=>[id,true]),...failures].map(([id,f])=>["full:"+id,{contacts:true,financials:f,trucks:true}]));
  const source={region:"Fixture",source_mode:"saby",phase:"saby",saby_deferred_inns:[...planned],
    final_result:{direct_buyers:[{"ИНН":good[0],"Телефон":"74951234567"}]},
    saby_pass_state:{version:1,strategy:"full_card_v3",phase_index:0,planned_inns:planned,attempted,
      full_card_attempts:masks,verified_inns:good.slice(0,17),stats:{verified:17,review:17,systemicErrors:9,companyReviews:8,phonesAdded:7},
      timing:{visits:34,visit_ms:2058069,checkpoint_ms:55618},regional_clock:{plan_sha256:planHash,recorded_active_ms:1375544},
      xlsx_metrics:{acknowledged:15,parsed:15},scoped_empty_searches:{}}};
  const original=structuredClone(source),proof={jobId:"fixture-job",region:"Fixture",planHash,planCount:413,
    attemptCount:34,verifiedCount:17,companyReviews:8,visitMs:2058069,parsedCount:15,failures};
  const p=repairAuditedClosedBrowserCursor(source,proof);
  assert.deepEqual(source,original);assert.deepEqual(p.attempted,good.map(id=>"full:"+id));
  assert.deepEqual(Object.keys(p.full_card_attempts),p.attempted);
  assert.deepEqual(p.verified_inns,source.saby_pass_state.verified_inns);
  assert.deepEqual(p.regional_clock,source.saby_pass_state.regional_clock);
  assert.deepEqual(p.xlsx_metrics,source.saby_pass_state.xlsx_metrics);
  assert.equal(p.stats.review,8);assert.equal(p.stats.systemicErrors,0);assert.equal(p.stats.phonesAdded,7);
  assert.equal(p.timing.visits,25);assert.equal(p.timing.checkpoint_ms,55618);
  assert.equal(p.timing.visit_ms,2058069-failures.reduce((sum,x)=>sum+x[2],0));
  assert.equal(repairAuditedClosedBrowserCursor({...source,saby_pass_state:p},proof),null);
  const bad=structuredClone(source);bad.saby_pass_state.full_card_attempts[attempted.at(-1)].trucks=false;
  assert.throws(()=>repairAuditedClosedBrowserCursor(bad,proof),/SABY_RYAZAN_CURSOR_REPAIR_MISMATCH/);
});
