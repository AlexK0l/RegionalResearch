// Run ONLY Stage 12 from an already finalized SQLite research checkpoint.
// Saby-only remains free of OpenAI by default. AI model checks are explicit opt-in.
// The parent snapshot is immutable; a new job ID persists a Saby-only copy.

import {PIPELINE_VERSION, normalizeCheckpoint} from "./checkpointStore.js";
import {costEnvLimitUsd} from "./researchCostPolicy.js";
import {STEPS} from "./constants.js";
import {applyPriorityStage13} from "./priorityStage13.js";
import {finalizeStage13CommercialOutput} from "./priorityStage13Finalize.js";
import {recoverPriorityCheckpointOffline} from "./priorityCheckpointRecovery.js";
import {classifyStage13UnknownModels} from "./priorityStage13AI.js";
import {sabyStage12Settings} from "./sabyStage12.js";
import {sabyFleetTreeProductionEnabled} from "./sabyBrowser.js";
import {runCheckpointedSabyStage12} from "./sabyCheckpointIntegration.js";
import {startSabyStage12Timer} from "./sabyStageTiming.js";
import {runSabyOnlyWithRecovery} from "./sabyOnlyRecovery.js";
import {sabyEligibleRows,sabyInn,sabyStoredSectionCoverage,sabyWorkGaps,sabyHasWork} from "./sabyEnrichment.js";
import {sabyFleetScope,SABY_ALL_FLEETS_SCOPE,validSabyPassCursor,
  sabyVehicleCategoryScope,SABY_ALL_VEHICLE_CATEGORIES} from "./sabyVisitPolicy.js";
import {contactPhoneCoverage} from "./publicContactEnrichment.js";
import {sabyPassFinished} from "./sabyPassCursor.js";
import {repairSabyRyazanInterruptedCursor} from "./sabyRyazanInterruptedCursor.js";
import {sabyWholeRegionOwnerScope,sabyWholeRegionBaseline} from "./sabyWholeRegionOwner.js";

// Older completed regional studies may predate Stage12 entirely. Derive a
// bounded Saby work plan strictly from their existing, finalized commercial
// rows; this is never company discovery or an OpenAI operation.
function legacySabyPlan(checkpoint, plan) {
  const done=checkpoint.saby_completed_inns;
  const deferred=checkpoint.saby_deferred_inns;
  const emptyOrAbsent=value=>value===undefined ||
    (Array.isArray(value)&&value.length===0);
  const neverRan=checkpoint.saby_stats==null ||
    checkpoint.saby_stats?.enabled===false;
  if(String(checkpoint.source_mode||"full")!=="full" ||
     checkpoint.phase!=="completed" || !neverRan ||
     !emptyOrAbsent(done) || !emptyOrAbsent(deferred))return null;

  // A phone/INN is NOT proof of Saby completion. Count only trusted,
  // company-scoped, explicitly verified Saby section evidence.
  const completed=[],pending=[];
  for(const entry of plan.eligible){
    const inn=sabyInn(entry.row["ИНН"]);
    const coverage=sabyStoredSectionCoverage(entry.row,
      {transport:entry.transport});
    (coverage.trusted&&coverage.complete?completed:pending).push(inn);
  }
  return {completed,pending};
}

export function validateSabyOnlySource(value, {pipelineVersion=PIPELINE_VERSION,
  contactFirst=false,env=process.env,memoryResume=false}={}) {
  let checkpoint=normalizeCheckpoint(value);
  if(!checkpoint)return {ok:false,code:"CHECKPOINT_INVALID"};
  if(Number(checkpoint.pipeline_version||pipelineVersion)!==pipelineVersion)
    return {ok:false,code:"CHECKPOINT_VERSION_MISMATCH"};
  // A full study can finish all 13 stages and crash BEFORE saving completed,
  // leaving a fully populated Stage13 "priority" snapshot in SQLite.
  // Recover the result *in memory* using the same fail-closed offline audit.
  // Never mutate that source checkpoint, charge for AI, or repeat discovery.
  let recoveredPriority=false;
  if(checkpoint.source_mode==="full" && checkpoint.phase==="priority"){
    try{
      checkpoint=recoverPriorityCheckpointOffline(checkpoint).recovered;
      recoveredPriority=true;
    }catch{
      return {ok:false,code:"SABY_PRIORITY_SNAPSHOT_INCOMPLETE"};
    }
  }
  if(!["full","saby"].includes(String(checkpoint.source_mode||"full")) ||
     !["saby","completed"].includes(checkpoint.phase))
    return {ok:false,code:"SABY_FINALIZED_SOURCE_REQUIRED"};
  const result=checkpoint.final_result;
  if(!result ||
     !["direct_buyers","intermediaries","leasing","statistics"]
       .every(key=>Array.isArray(result[key])))
    return {ok:false,code:"SABY_SNAPSHOT_INCOMPLETE"};

  const raw=checkpoint.saby_pass_state,whole=checkpoint.saby_whole_region_run;
  const wholePinned=whole?.version==="owner_full_region_v1"&&
    typeof whole.root_source_id==="string"&&whole.root_source_id===String(env.SABY_STAGE12_WHOLE_REGION_SOURCE_JOB_ID||"").trim();
  if(wholePinned&&checkpoint.phase==="completed")
    return {ok:false,code:"SABY_WHOLE_REGION_ALREADY_FINISHED"};
  const finalizingWhole=wholePinned&&checkpoint.phase==="saby"&&validSabyPassCursor(raw)&&
    raw.strategy==="full_card_v3"&&raw.phase_index===2;
  const ongoing=validSabyPassCursor(raw)&&(memoryResume||finalizingWhole||!sabyPassFinished(raw))?raw:null;
  const plan=sabyEligibleRows(result,{
    includeFinanceGaps:contactFirst||raw?.version===1,
    includeAll:contactFirst,
    allCompanyFleets:contactFirst&&sabyFleetScope(env,ongoing)===SABY_ALL_FLEETS_SCOPE
  });
  const legacy=legacySabyPlan(checkpoint,plan);
  if(legacy){
    // Only the normalized copy is amended. Original SQLite source remains
    // byte-for-byte unchanged; child checkpoint receives the derived plan.
    checkpoint.saby_completed_inns=legacy.completed;
    checkpoint.saby_deferred_inns=legacy.pending;
  }else if(!Array.isArray(checkpoint.saby_completed_inns) ||
           !Array.isArray(checkpoint.saby_deferred_inns)){
    return {ok:false,code:"SABY_SNAPSHOT_INCOMPLETE"};
  }
  // For a NEW production sweep, calculate actual gaps from the validated
  // immutable source rows. A completed old direct-only run may still
  // contain intermediaries/lessors never scheduled for transport, even
  // when its old deferred array was empty. Keep legacy diagnostics and
  // the existing in-progress cursor's exact pending list unchanged.
  if(contactFirst&&!ongoing){
    const completed=[],pending=[];
    const allVehicleCategories=sabyVehicleCategoryScope(env,ongoing)===SABY_ALL_VEHICLE_CATEGORIES;
    for(const entry of plan.eligible)
      (sabyHasWork(sabyWorkGaps(entry,{allVehicleCategories}))?pending:completed).push(sabyInn(entry.row["ИНН"]));
    checkpoint.saby_completed_inns=completed;
    checkpoint.saby_deferred_inns=pending;
  }
  if(checkpoint.saby_deferred_inns.length===0&&!finalizingWhole)
    return {ok:false,code:"NO_SABY_PENDING"};
  return {
    ok:true,checkpoint,pending:checkpoint.saby_deferred_inns.length,
    eligible:plan.eligible.length,
    commercialTotal:result.direct_buyers.length+
      result.intermediaries.length+result.leasing.length,
    invalid:plan.invalid.length,
    duplicates:plan.duplicates.length,
    bootstrap:!!legacy,
    recovered_priority:recoveredPriority
  };
}

// A single Saby-only job should be able to traverse the full pending
// regional queue. This budget is ONLY used in Saby-only continuation;
// the paid full-research Stage12 retains the existing 30-minute default.
// 12 hours is intentionally conservative relative to observed throughput.
export const SABY_ONLY_DEFAULT_MAX_MS=12*60*60*1000;
export function sabyOnlyMaxDurationMs(env=process.env) {
  const raw=String(env.SABY_ONLY_MAX_MS??"").trim();
  if(!/^[0-9]+$/.test(raw))return SABY_ONLY_DEFAULT_MAX_MS;
  const value=Number(raw);
  if(!Number.isSafeInteger(value))return SABY_ONLY_DEFAULT_MAX_MS;
  return Math.max(30*60000,Math.min(24*60*60000,value));
}

export function sabyOnlyConfigReady(env=process.env) {
  return sabyStage12Settings(env).enabled &&
    sabyFleetTreeProductionEnabled(env);
}

// This selector is used only by the explicit Saby-only continuation.
// No other full research or unrelated source receives the experimental
// scheduler. The original source/sweep binding survives memory resumes.
export function sabyOwnerAcceptanceEnv(env,source,sourceJobId,{memoryResume=false}={}){
  const id=String(env.SABY_STAGE12_OWNER_ACCEPTANCE_SOURCE_JOB_ID||"").trim();
  const sweep=String(env.SABY_STAGE12_OWNER_ACCEPTANCE_SWEEP_ID||"").trim();
  const pass=String(env.SABY_STAGE12_OWNER_ACCEPTANCE_PHASE||"full").trim();
  const uuid=x=>/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
  const original=memoryResume?source.saby_continuation_source_job_id:sourceJobId;
  // Always discard the internal flag supplied by external configuration.
  const effective={...env,SABY_INTERNAL_OWNER_ACCEPTANCE_FIRST_PASS:"false",
    SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE:""};
  const s=source.saby_pass_state;
  if(!id&&!sweep)return effective;
  if(!uuid(id)||!uuid(sweep)||!["full","retry","registry_retry"].includes(pass))throw Error("SABY_OWNER_ACCEPTANCE_CONFIG");
  if(original!==id)return effective;
  const expectedPhase=pass==="full"?0:1;
  if(pass==="registry_retry"&&(String(env.SABY_COMPANY_REGISTRY_ENABLED).toLowerCase()!=="true"||
    String(env.SABY_COMPANY_REGISTRY_BULK_ENABLED).toLowerCase()!=="true"))
    throw Error("SABY_REGISTRY_ACCEPTANCE_CONFIG");
  if(s?.xlsx_pipeline_id!==sweep||s.strategy!=="full_card_v3"||
    !(s.phase_index===expectedPhase||memoryResume&&s.phase_index===expectedPhase+1)||
    String(env.SABY_STAGE12_XLSX_PIPELINE_ENABLED).toLowerCase()!=="true"||
    String(env.SABY_STAGE12_LOOKUP_OVERLAP||"poll").toLowerCase()!=="poll")
    throw Error("SABY_OWNER_ACCEPTANCE_SOURCE_CHANGED");
  return {...effective,SABY_STAGE12_LOOKUP_OVERLAP:"owner",
    SABY_STAGE12_EXPORT_MAX_PENDING:"1",SABY_STAGE12_XLSX_PROFILE_MODE:"isolated",
    // 2026-12-07 live acceptance: all three ordinary-link probes failed
    // and reopened the same verified card. The next scoped pass must
    // not repeat that experiment at every normal browser rotation.
    SABY_STAGE12_CATALOG_LINK_RESOLVER_ENABLED:pass==="full"?"true":"false",
    SABY_INTERNAL_OWNER_ACCEPTANCE_FIRST_PASS:pass==="full"?"true":"false",
    SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE:pass,
    GIRBO_STAGE_ENABLED:"false",STAGE13_AI_SABY_ONLY_ENABLED:"false"};
}

export async function runSabyOnlyContinuation({
  checkpoint:input,
  checkpointWritesSynchronous=false,
  sourceJobId,
  memoryResume=false,
  env=process.env,
  signal=null,
  onProgress=async()=>{},
  persistCheckpoint=async()=>{},
  sessionRunner,
  collectCompany,
  collectSections,
  // Legacy injected single-visit collectors remain supported for smoke tests.
  // The normal server call always uses the unlimited production section sweep.
  contactFirst=!collectCompany&&!sessionRunner,
  acquireSabyBrowser
}={}) {
  const checked=validateSabyOnlySource(input,{contactFirst,env,memoryResume});
  if(!checked.ok)throw new Error(checked.code);
  if(!sabyOnlyConfigReady(env))throw new Error("SABY_BULK_NOT_ENABLED");
  if(!sourceJobId || typeof sourceJobId!=="string")
    throw new Error("SABY_SOURCE_JOB_REQUIRED");

  // Never change the source checkpoint. Distinct child job IDs are assigned
  // by the HTTP queue; our copied snapshot uses source_mode=saby.
  const source=checked.checkpoint;
  env=sabyOwnerAcceptanceEnv(env,source,sourceJobId,{memoryResume});
  const wholeRegion=sabyWholeRegionOwnerScope(env,source,sourceJobId,{memoryResume});
  if(wholeRegion){
    if(!contactFirst)throw Error("SABY_WHOLE_REGION_REQUIRES_SECTION_SWEEP");
    env=wholeRegion.env;
    console.info("[SABY_WHOLE_REGION_START] "+JSON.stringify({
      ...wholeRegion.marker,source_job_id:sourceJobId,memory_resume:memoryResume,
      prior_attempts:source.saby_pass_state?.attempted?.length||0,new_openai_requests:false}));
  }
  if(env.SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE){
    if(!contactFirst)throw Error("SABY_OWNER_ACCEPTANCE_REQUIRES_SECTION_SWEEP");
    console.info("[SABY_OWNER_ACCEPTANCE_START] "+JSON.stringify({
      source_job_id:sourceJobId,sweep_id:source.saby_pass_state.xlsx_pipeline_id,
      planned:source.saby_pass_state.planned_inns.length,
      prior_full:source.saby_pass_state.attempted.filter(k=>k.startsWith("full:")).length,
      mode:"owner",acceptance_phase:env.SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE,
      catalog_probe:env.SABY_STAGE12_CATALOG_LINK_RESOLVER_ENABLED==="true",new_paid_requests:false}));
  }
  const result=structuredClone(source.final_result);
  // Reset a finished cursor for an explicitly requested NEW sweep before
  // the first durable safe point. A memory pause there must not accidentally
  // resurrect the already exhausted parent sweep.
  const repairedPass=contactFirst?repairSabyRyazanInterruptedCursor(source,sourceJobId):null;
  const savedPass=repairedPass||source.saby_pass_state;
  const contactPassState=validSabyPassCursor(savedPass)&&(wholeRegion||memoryResume||!sabyPassFinished(savedPass))?savedPass:null;
  if(repairedPass)console.info("[SABY_CLOSED_BROWSER_CURSOR_REPAIRED] "+JSON.stringify(repairedPass.closed_browser_repair));
  const startedAt=Date.now();
  const rootJobId=wholeRegion?.marker.root_source_id||String(source.saby_continuation_root_job_id||sourceJobId);
  let snapshot={
    ...source,
    source_mode:"saby",
    created_at:memoryResume&&source.created_at?source.created_at:new Date(startedAt).toISOString(),
    saby_continuation_source_job_id:memoryResume?(source.saby_continuation_source_job_id||sourceJobId):sourceJobId,
    saby_continuation_root_job_id:rootJobId,
    ...(wholeRegion?{saby_whole_region_run:wholeRegion.marker}:{})
  };
  const persist=async (phase, patch={},safe=false)=>{
    snapshot={
      // One deep copy below is enough to freeze the durable Saby snapshot.
      // Avoid cloning a large final_result twice for each company.
      ...snapshot,...patch,phase,
      version:1,pipeline_version:PIPELINE_VERSION,
      source_mode:"saby",
      updated_at:new Date().toISOString()
    };
    await persistCheckpoint(checkpointWritesSynchronous&&phase==="saby"&&
      snapshot.saby_pass_state?.version===1?snapshot:structuredClone(snapshot),{
      memorySafe:safe&&phase==="saby"&&snapshot.saby_deferred_inns?.length>0&&
        snapshot.saby_stats?.fullSweepCompleted!==true
    });
  };
  const stageStatuses=STEPS.map((name,i)=>({
    step:i+1,name,
    status:i===11?"running":i===12?"waiting":"done",
    ...(i===11?{startedAt,durationLabel:"текущий запуск"}:{}),
    detail:i===11?"Saby из SQLite · без OpenAI":i===12?"Ожидает Saby":"из сохранённого исследования"
  }));
  const report=async (stats,finished=false,paused=false)=>{
    await onProgress({
      phase:paused?"saby_paused":finished?"completed":"saby",
      step:finished&&!paused?13:12,
      // For Saby-only, 0-100% reflects this queue, not the already
      // completed paid stages 1-11. Long sweeps must have visible progress.
      percent:finished&&!paused?100:Math.min(99,Math.floor(100*Math.min(1,
        stats?.passCount?((stats.passIndex-1)+(stats.passTotal?stats.passProcessed/stats.passTotal:1))/stats.passCount:
        Number(stats?.processed||0)/Math.max(1,Number(stats?.scheduled||1))))),
      ...(stats?.phaseLabel?{sabySection:stats.phaseLabel}:{}),
      statuses:stageStatuses.map((s,i)=>
        paused&&i===11?{...s,status:"waiting",detail:"Saby приостановлен; продолжение доступно"}:
        finished&&i===11?{...s,status:"done",detail:"Saby-only завершён"}:
        finished&&i===12?{...s,status:"done",detail:"Приоритеты рассчитаны"}:
        i===11&&stats?.phaseLabel?{...s,detail:stats.phaseLabel+" · "+stats.passProcessed+" / "+stats.passTotal}:s),
      sabyCurrent:Number(stats?.processed||0),
      sabyTotal:Number(stats?.scheduled||0),
      sabyStats:stats,
      sabyRecoveryText:paused?(stats?.xlsxBlocked?
        "Выгрузки Excel заблокированы: требуется восстановить предыдущий заказ. ":
        stats?.xlsxAcceptanceLimited?
        "Контрольный первый проход нового алгоритма завершён; повторный проход сохранён для продолжения. ":
        stats?.xlsxOwnerDeferred?
        "Остались задачи после ограниченных системных восстановлений; попытки компаний сохранены. ":
        stats?.circuitOpen||stats?.browserError?
        "Saby недоступен после ограниченных переподключений. ":
        stats?.deadlineReached?"Достигнут лимит времени Saby. ":
        "Осталась необработанная часть очереди Saby. ")+
        "Результат можно скачать и продолжить позже.":
        Number(stats?.browserRestarts||0)>0?
        "Браузерная сессия автоматически восстановлена "+
        Number(stats.browserRestarts)+" раз(а).":""
    });
  };

  // A new child checkpoint is durable even when the first browser launch
  // fails or the process is restarted before the first company finishes.
  await persist("saby",{
    final_result:result,
    saby_completed_inns:source.saby_completed_inns,
    saby_deferred_inns:source.saby_deferred_inns,
    saby_attempted_inns:repairedPass?(source.saby_attempted_inns||[]).filter(inn=>!repairedPass.closed_browser_repair.keys.includes("full:"+inn)):
      source.saby_attempted_inns||[],
    ...(contactFirst?{saby_pass_state:contactPassState}:{})
  },true);
  await report({processed:0,scheduled:checked.pending});
  // Keep one browser reservation across reconnect attempts. Each actual
  // Playwright context is still closed by the stage before its next pass.
  let releaseBrowser=null,browserWaitMs=0;
  const acquireForPass=acquireSabyBrowser?async()=>{
    if(!releaseBrowser){
      const before=Date.now();
      releaseBrowser=await acquireSabyBrowser();
      browserWaitMs+=Date.now()-before;
    }
    // The outer recovery owns release; inner passes cannot reopen the queue.
    return ()=>{};
  }:undefined;
  let outcome;
  const stage12Timer=startSabyStage12Timer();
  if(contactFirst){
    // Explicit new continuation after an exhausted sweep may retry its gaps;
    // a memory resume preserves the exact per-section cursor.
    outcome=await runCheckpointedSabyStage12({
      result,env:{...env,SABY_CHECKPOINT_EVERY:"1"},signal,startedAt,
      girboPriorOutcomes:source.girbo_backfill_outcomes||{},contactFirst:true,passState:contactPassState,navigationRegion:source.region,
      acquireSabyBrowser,sessionRunner,collectSections,
      onProgress:stats=>report(stats),
      onGirboProgress:stats=>onProgress({phase:"saby",step:12,percent:0,statuses:stageStatuses,girboStats:stats}),
      persistCheckpoint:(phase,patch)=>persist(phase,patch,true)
    });
  }else{
  try{
  outcome=await runSabyOnlyWithRecovery({
    total:checked.pending,
    completedInns:source.saby_completed_inns,
    attemptedInns:source.saby_attempted_inns||[],
    maxDurationMs:sabyOnlyMaxDurationMs(env),startedAt,signal,
    excludedWaitMs:()=>browserWaitMs,
    onProgress:stats=>report(stats),
    onRecovery:stats=>report({...stats,review:0,verified:0,
      circuitOpen:false,browserError:"",restarting:true}),
    runPass:({completedInns,attemptedInns,maxDurationMs,onProgress})=>{
      const options={
        result,completedInns,attemptedInns,maxDurationMs,
        env:{...env,SABY_CHECKPOINT_EVERY:"1"},signal,startedAt,
        girboPriorOutcomes:source.girbo_backfill_outcomes||{},
        acquireSabyBrowser:acquireForPass,
        onProgress,persistCheckpoint:(phase,patch)=>persist(phase,patch,true)
      };
      // Offline tests can inject a simulated browser. Live runs use the
      // real guarded Playwright collector and the same single Saby profile.
      if(sessionRunner)options.sessionRunner=sessionRunner;
      if(collectCompany)options.collectCompany=collectCompany;
      return runCheckpointedSabyStage12(options);
    }
  });
  }finally{releaseBrowser?.();}
  }

  const stage12Timing=stage12Timer.stop();
  if(wholeRegion){
    const stats=outcome.stats;
    console.info("[SABY_WHOLE_REGION_RESULT] "+JSON.stringify({
      ...wholeRegion.marker,sweep_id:outcome.passState?.xlsx_pipeline_id??null,
      after:sabyWholeRegionBaseline(result),full_sweep_completed:stats.fullSweepCompleted===true,
      circuit_open:stats.circuitOpen===true,regional_timing:stats.regionalTiming??null,
      regional_workload:stats.regionalWorkload??null,invocation_ms:stage12Timing.stage12_duration_ms,
      native_metrics:stats.xlsxMetrics??null,local_bulk_imports:stats.xlsxRegistryBulkImports??0,
      local_receipt_imports:stats.xlsxRegistryReceiptImports??0,retry_scheduling:stats.retryScheduling??null,
      no_openai_requests:true}));
  }
  // Wall clock for the visible current invocation only. The durable
  // regional clock remains the independent accumulated active metric.
  stageStatuses[11].completedAt=Date.now();
  stageStatuses[12].startedAt=stageStatuses[11].completedAt;
  if(outcome.passState)stage12Timing.saby_pass_state=outcome.passState;
  await onProgress({phase:"priority",step:13,percent:99,
    statuses:stageStatuses.map((s,i)=>i===11
      ?{...s,status:"done",detail:"Текущий проход Saby окончен"}:
      i===12?{...s,status:"running",detail:"Расчёт итогового коэффициента"}:s),
    sabyStats:outcome.stats});
  // Saby-only continuation historically promises no OpenAI costs. Keep that
  // promise unless specifically enabled for this mode and an API key exists.
  let priorityAIStats=null;
  if(String(env.STAGE13_AI_SABY_ONLY_ENABLED??"false").toLowerCase()==="true" &&
     String(env.STAGE13_AI_ENABLED??"true").toLowerCase()!=="false"){
    if(!String(env.OPENAI_API_KEY||"").trim())
      throw new Error("STAGE13_AI_SABY_ONLY_ENABLED requires OPENAI_API_KEY");
    const {default:OpenAI}=await import("openai");
    const aiClient=new OpenAI({apiKey:env.OPENAI_API_KEY});
    const priorCost=Number(source.api_usage?.estimated_cost_usd||0);
    let stage13Cost=0;
    priorityAIStats=await classifyStage13UnknownModels(result,{
      client:aiClient,env,signal,
      previousRows:source.final_result?.direct_buyers||[],
      remainingOverallUsd:()=>Math.max(0,costEnvLimitUsd(env)-priorCost-stage13Cost),
      onBatchComplete:aiState=>{
        stage13Cost=Number(aiState.estimated_cost_usd||0);
        return persist("priority",{
          completed_stage:12,final_result:result,priority_ai_stats:aiState,...stage12Timing
        });
      }
    });
  }
  const priorityStats=applyPriorityStage13(result,{aiStats:priorityAIStats});
  priorityStats.commercial_postprocess=finalizeStage13CommercialOutput(result);
  const paused=Boolean(outcome.stats.xlsxAcceptanceLimited || outcome.stats.circuitOpen || outcome.stats.browserError ||
    outcome.stats.deadlineReached ||
    (!outcome.stats.fullSweepCompleted && outcome.deferredInns.length>0));
  const finalPhoneCoverage=contactPhoneCoverage(result);
  console.info("[CONTACT_PHONE_COVERAGE] "+JSON.stringify({phase:"final",...finalPhoneCoverage}));
  await persist(paused?"saby":"completed",{
    completed_stage:9,
    contact_stats:{...source.contact_stats,final_phone_coverage:finalPhoneCoverage},
    final_result:result,
    saby_completed_inns:outcome.completedInns,
    saby_deferred_inns:outcome.deferredInns,
    saby_attempted_inns:outcome.attemptedInns,
    saby_stats:outcome.stats,
    priority_stats:priorityStats,
    priority_ai_stats:priorityAIStats,
    ...stage12Timing
  });
  stageStatuses[12].completedAt=Date.now();
  await report(outcome.stats,true,paused);
  return {
    mode:"saby_only",region:String(source.region),result,
    quality:source.final_quality_gate||null,
    counts:{
      direct_buyers:result.direct_buyers.length,
      intermediaries:result.intermediaries.length,
      leasing:result.leasing.length,
      statistics:result.statistics.length
    },
    contacts:{...source.contact_stats,final_phone_coverage:finalPhoneCoverage},
    saby:outcome.stats,
    priority:priorityStats
  };
}
