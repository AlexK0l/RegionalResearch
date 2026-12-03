import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createSabyStage12ExcelSession} from "../src/sabyStage12ExcelPipeline.js";
import {SabyBrowserSessionLost,requireSabyBrowserSession} from "../src/sabyBrowserSessionHealth.js";
import {runSabyContactFirst} from "../src/sabyContactFirst.js";
import {repairSabyRyazanInterruptedCursor,RYAZAN_INTERRUPTED_JOB} from "../src/sabyRyazanInterruptedCursor.js";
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
