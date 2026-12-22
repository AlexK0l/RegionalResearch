// Automatic regional catalog acquisition, before individual Stage12
// visits. All scheduling hints are separate from accepted evidence.
import fs from "node:fs";
import path from "node:path";
import {SABY_REGION_DEFAULT_ROWS,SABY_LIST_EXPORT_MAX_ROWS,checkSabyListExportSize} from "./sabyRegionalLimits.js";
import {acquireCatalogBatch,listCatalogAcquisitions,catalogAccountPending,SABY_REGION_LOCAL_MAX_ROWS,
  readCatalogRestore,reserveCatalogRestore,clearCatalogRestore} from "./sabyBulkCatalogAcquisition.js";
import {observeRegionalCatalogFilter,captureCatalogBaseline,restoreCatalogBaseline,inspectCatalogSurfaces,
  isCatalogRoute,openCatalogDocument,catalogErrorCode} from "./sabyBulkCatalogUi.js";
import {sabyRegistryRuntimeConfig} from "./sabyCompanyRegistryRuntime.js";
import {sabyRegistryBulkPolicy} from "./sabyCompanyRegistryBulk.js";
import {openSabyCompanyRegistry,sabyRegistryAccount} from "./sabyCompanyRegistry.js";
import {sabyInn,sabyFinancialGaps} from "./sabyEnrichment.js";
import {companyEmailCell} from "./emailContact.js";
import {parsePhoneEntries} from "./phoneExport.js";
import {isMemoryPause} from "./memoryAdmission.js";
import {openSabyStage12ExportStore} from "./sabyStage12ExportStore.js";
import {prepareDirectRegionalBatch} from "./sabyRegionalCatalogUi.js";
import {sabyBulkPython} from "./sabyBulkWorkbookStream.js";
const yes=v=>String(v??"").toLowerCase()==="true";
const integer=(raw,fallback,min,max)=>{
  const n=raw===undefined?fallback:Number(raw);
  if(!Number.isSafeInteger(n)||n<min||n>max)throw Error("SABY_CATALOG_AUTO_POLICY");
  return n;
};
export function sabyCatalogAutoPolicy(env={}){
  if(!yes(env.SABY_CATALOG_AUTO_ENABLED)||!yes(env.SABY_COMPANY_REGISTRY_ENABLED)||!yes(env.SABY_COMPANY_REGISTRY_BULK_ENABLED)||
    env.SABY_SMOKE_ONLY==="true"||env.SABY_INTERNAL_OWNER_ACCEPTANCE_FIRST_PASS==="true"||
    Boolean(env.SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE))return null;
  // Local memory/disk admission, NOT a purported provider limit.
  // One region, one normal export. No inferred partitioning or repeats.
  const maxRows=integer(env.SABY_CATALOG_AUTO_MAX_ROWS,SABY_REGION_DEFAULT_ROWS,1,SABY_REGION_LOCAL_MAX_ROWS);
  const rowBudget=maxRows,maxBatches=1;
  const minTargets=integer(env.SABY_CATALOG_AUTO_MIN_TARGETS,12,1,1000);
  const freshness=integer(env.SABY_COMPANY_REGISTRY_BULK_MAX_AGE_DAYS,30,1,90);
  const maxElapsedMs=integer(env.SABY_CATALOG_AUTO_BUDGET_MS,180000,30000,300000);
  return {maxRows,rowBudget,maxBatches,minTargets,freshness,maxElapsedMs};
}
// The research already supplies the companies of interest. A regional
// source is useful if general fields are missing; activity is irrelevant
// to whether the provider should include a company in the regional list.
export function catalogTargetPlan(entries,_registry,{minTargets=12}={}){
  const pending=new Set();
  for(const {row} of entries){
    const inn=sabyInn(row?.["ИНН"]);
    if(!inn||row.__evidence?.saby_registry_bulk)continue;
    if(!parsePhoneEntries(row["Телефон"]).length||!companyEmailCell(row)||sabyFinancialGaps(row).employees)
      pending.add(inn);
  }
  return {pendingInns:[...pending],groups:[],admitted:pending.size>=minTargets};
}
export async function runCatalogAcquisitionCycle({region,cycleId,account,root,registry,entries,policy,provider,signal,emit=()=>{},now=Date.now(),python=null,beforeReserve=null,recoverOnly=false}){
  const started=performance.now();
  const summary={observed:0,ordered:0,rows:0,restored:0,matchedTargets:0,freshSkipped:0};
  const finish=status=>({...summary,status,elapsed_ms:Math.round(performance.now()-started)});
  const abort=()=>{if(signal?.aborted)throw Error("JOB_CANCELLED");};
  const records=listCatalogAcquisitions(root,account);
  // A local commit can be interrupted between the final state rename and
  // releasing pending-ACCOUNT. Re-validate that exact workbook as well.
  const reserved=catalogAccountPending(root,account);
  const local=records.filter(x=>x.phase==="downloaded"||
    (x.phase==="imported"&&registry.sourceInfo&&!registry.sourceInfo(x.sourceId)));
  if(reserved){
    const owner=records.find(x=>x.reserved);
    if(!owner||owner.phase==="pending")return finish("pending_reconciliation");
    if(!local.includes(owner))local.unshift(owner);
  }
  if(records.some(x=>x.phase==="pending"))return finish("pending_reconciliation");
  // Recover the exact original bytes, before considering another order.
  for(const s of local.sort((a,b)=>Number(b.reserved)-Number(a.reserved)).slice(0,5)){
    abort();
    try{
      const result=await acquireCatalogBatch({batch:s.batch,cycleId:s.cycleId,account,ledgerRoot:root,registry,
        maxRows:SABY_REGION_LOCAL_MAX_ROWS,python,emit});
      if(["imported","restored_import"].includes(result.status))summary.restored+=result.rows;
    }catch(e){if(signal?.aborted||isMemoryPause(e))throw e;emit({stage:"recovery_unavailable",code:String(e?.message||"").startsWith("SABY_")?e.message:"RECOVERY_FAILED"});}
  }
  if(catalogAccountPending(root,account))return finish("pending_reconciliation");
  if(listCatalogAcquisitions(root,account).some(x=>x.phase!=="imported"))return finish("pending_reconciliation");
  if(recoverOnly)return finish("local_recovery");
  const targets=catalogTargetPlan(entries,registry,policy);
  if(!targets.admitted)return finish("not_needed");
  const current=listCatalogAcquisitions(root,account);
  const regional=current.filter(s=>s.regional===true&&s.region===region&&s.phase==="imported"&&
    (!registry.sourceInfo||registry.sourceInfo(s.sourceId)));
  // A fresh region-wide source is useful even if the current count
  // drifted. Do not query the provider to find that out. A real partial
  // selection is also not repeated blindly; it is NOT full coverage.
  const fresh=regional.find(s=>Date.parse(s.observedAt)<=now&&now-Date.parse(s.observedAt)<=policy.freshness*86400000);
  if(fresh){summary.freshSkipped=1;return finish(fresh.count===fresh.matchedCount?"fresh_region":"fresh_partial_region");}
  if(current.some(s=>s.cycleId===cycleId&&s.regional===true))return finish("cycle_budget_used");
  abort();
  const observed=await provider.observe({region,category:null});
  summary.observed=1;summary.matched=observed.count;
  if(observed.region!==region||observed.scope!=="all"||observed.observed!==true||observed.category!==null||
    !Number.isSafeInteger(observed.count)||observed.count<0)throw Error("SABY_CATALOG_AUTO_OBSERVATION");
  if(observed.count===0)return finish("region_empty");
  abort();
  // This workflow marks the entire region. Reject it before choosing any
  // rows, even if a local importer could handle a much larger workbook.
  checkSabyListExportSize(observed.count,emit);
  // Only the unmarked UI can propose a new, independently confirmed
  // count. Never change the scope or the admission count after prepare.
  let admitted=observed.count,open=true;
  const confirmCount=count=>{
    if(!open||!Number.isFinite(observed.documentStamp)||!Number.isSafeInteger(count)||count<=0||
      count>SABY_LIST_EXPORT_MAX_ROWS||count>policy.maxRows||observed.nationalCount&&count>=observed.nationalCount)return false;
    open=false;admitted=count;
    return true;
  };
  const prepared=await provider.prepare({observed,maxRows:policy.maxRows,confirmCount});
  open=false;summary.matched=admitted;
  abort();
  if(performance.now()-started>=(policy.maxElapsedMs??180000))return finish("time_budget_used");
  const b=prepared.batch;
  if(b.regional!==true||b.region!==region||b.scope!=="all"||b.filterDigest!==observed.filterDigest||
    b.matchedCount!==admitted||!Number.isSafeInteger(b.count)||b.count<1||b.count>admitted||b.count>policy.maxRows)
    throw Error("SABY_CATALOG_AUTO_SELECTION");
  summary.selected=b.count;summary.partial=b.count!==admitted;
  const result=await acquireCatalogBatch({...prepared,cycleId,account,ledgerRoot:root,registry,
    maxRows:policy.maxRows,allowNewExport:true,python,beforeReserve,emit});
  if(result.status==="pending_reconciliation")return finish(result.status);
  if(result.status==="imported"){summary.ordered=1;summary.rows=result.rows;}
  if(result.importStats)summary.import_stats=result.importStats;
  emit({stage:"regional_batch_complete",status:result.status,rows:result.rows||0,partial:summary.partial,
    import_stats:result.importStats??null});
  for(const e of entries)if(registry.resolve(e.row,{navigationOnly:true}).status==="matched")summary.matchedTargets++;
  return finish(summary.partial?"partial_region":"completed");
}
function stateDir(env){return path.resolve(env.SABY_CATALOG_AUTO_STATE_DIR||"data/saby-catalog-acquisition");}
function accountOf(env){return typeof env.SABY_LOGIN==="string"&&env.SABY_LOGIN.trim()?sabyRegistryAccount(env.SABY_LOGIN):null;}
export function catalogRestorePending(env={}){
  const account=accountOf(env),root=stateDir(env);
  return Boolean(account&&fs.existsSync(path.join(root,"restore-"+account+".json")));
}
// A finished *attempt* is not necessarily a finished acquisition. Only
// retry a known pre-selection refusal once, on a later resume, using the
// existing account and cycle. Never delete the old cursor or infer safety
// from an empty ticket count in a checkpoint alone.
export function catalogResumePlan(env,pass,region){
  const c=pass?.xlsx_catalog_acquisition;
  if(!c||c.version!==1||c.finished!==true||!region||!pass.xlsx_pipeline_id)return null;
  const root=stateDir(env),account=accountOf(env);
  if(!account||!fs.existsSync(root))return null;
  const records=listCatalogAcquisitions(root,account);
  const current=records.filter(x=>x.cycleId===pass.xlsx_pipeline_id);
  if(current.length===1&&current[0].region===region&&current[0].regional&&
     (current[0].phase==="downloaded"||current[0].phase==="imported"&&current[0].reserved))return "recover_only";
  const beforeMark=(c.operation==="BASELINE"&&
    ["SABY_CATALOG_UI_BASELINE_UNSUPPORTED","SABY_CATALOG_UI_BASELINE_FILTER_MISMATCH"].includes(c.code))||
    (c.operation==="PREPARE_SELECTION"&&c.code==="SABY_DIRECT_CATALOG_REGION_NOT_READY");
  if(current.length||records.some(x=>x.phase!=="imported")||catalogAccountPending(root,account)||
     catalogRestorePending(env)||c.status!=="unavailable"||!beforeMark||
     c.baseline_retry!==undefined||c.tickets||c.ordered||c.selected||c.rows||c.pending||c.restore_pending||c.imported_fields_rows||
     pass.xlsx_registry_bulk_imports)return null;
  return "baseline_retry";
}
export async function acquireSabyRegionalCatalog({context,page,env,region,cycleId,entries=[],signal,emit=()=>{},restoreOnly=false,
  beforeReserve=null,recoverOnly=false}={}){
  const account=accountOf(env),root=stateDir(env);
  const policy=restoreOnly?null:sabyCatalogAutoPolicy(env),cfg=sabyRegistryRuntimeConfig(env);
  const wants=Boolean(policy&&cfg&&sabyRegistryBulkPolicy(env)&&region&&(recoverOnly||entries.length>=policy.minTargets));
  if(!catalogRestorePending(env)&&!wants)return {status:"not_needed"};
  fs.mkdirSync(root,{recursive:true,mode:0o700});
  let p,baseline,result,registry,nativeStore,modified=false,borrowed=false,operation="ADMISSION";
  async function step(name,fn){
    operation=name;const started=performance.now();
    emit({stage:"catalog_operation",operation:name,status:"start"});
    try{
      const value=await fn();
      emit({stage:"catalog_operation",operation:name,status:"ok",elapsed_ms:Math.round(performance.now()-started)});
      return value;
    }catch(error){
      const code=catalogErrorCode(error,name);
      emit({stage:"catalog_operation",operation:name,status:"failed",code,elapsed_ms:Math.round(performance.now()-started)});
      if(signal?.aborted||isMemoryPause(error))throw error;
      throw Error(code);
    }
  }
  // Detailed sanitized DOM shapes are for the one acceptance run, not
  // thousands of routine regional searches. Ordinary production avoids
  // these full diagnostic scans altogether.
  const uiEmit=yes(env.SABY_CATALOG_AUTO_DIAGNOSTICS)?emit:null;
  const diagnostic=async stage=>{if(p&&uiEmit)await inspectCatalogSurfaces(p,stage,uiEmit).catch(()=>{});};
  async function open(){
    if(!p){
      // Authentication already mounted the company catalog. Reuse this
      // exact page in the exclusive session before individual card lanes,
      // rather than opening a redundant cold tab and waiting for DCL.
      if(page&&isCatalogRoute(page)&&typeof page.context==="function"&&page.context()===context&&!page.isClosed()){
        p=page;borrowed=true;
      }else{
        p=await step("NEW_PAGE",()=>context.newPage());
        p.setDefaultTimeout(6000);
      }
      const ready=await step("OPEN_CATALOG",()=>openCatalogDocument(p));
      emit({stage:"catalog_ready",mode:ready.mode,borrowed,matched:ready.matched});
    }
    return p;
  }
  // Recover a killed previous sweep before starting the individual card
  // engine, even if the automatic acquisition flag has since been off.
  try{
    if(catalogRestorePending(env)){
      try{
        const saved=readCatalogRestore(root,account);
        if(!saved)throw Error("SABY_CATALOG_RESTORE_RECORD");
        await open();await step("RECOVER_FILTER",()=>restoreCatalogBaseline(p,saved,{emit:uiEmit,expectedRegion:restoreOnly?region:null}));
        clearCatalogRestore(root,account,saved);
        emit({stage:"restored_previous_catalog"});
      }catch{throw Error("SABY_CATALOG_RESTORE_REQUIRED");}
    }
    if(!wants)return {status:"restored_only"};
    registry=openSabyCompanyRegistry(cfg);
    const provider={
      observe:async spec=>{
        // Use the existing native account lock, not a second concurrent
        // export channel. Outstanding individual receipts get priority;
        // the original receipt engine can reconcile them afterwards.
        if(!nativeStore){
          nativeStore=await step("NATIVE_RECEIPTS",()=>openSabyStage12ExportStore({
            directory:path.resolve(env.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports"),
            account:env.SABY_LOGIN,sweepId:cycleId}));
          if(!nativeStore||!nativeStore.canSave())throw Error("SABY_CATALOG_NATIVE_RECEIPTS_PENDING");
        }
        if(!nativeStore.canSave())throw Error("SABY_CATALOG_NATIVE_RECEIPTS_PENDING");
        await open();
        if(!baseline)baseline=await step("BASELINE",()=>captureCatalogBaseline(p,{emit:uiEmit}));
        const onBaselineVerified=()=>{
          if(modified)return;
          reserveCatalogRestore(root,account,baseline);
          modified=true;
        };
        try{return await step("OBSERVE_FILTER",()=>observeRegionalCatalogFilter(p,{
          ...spec,baseline,emit:uiEmit,onBaselineVerified
        }));}
        catch(e){await diagnostic("filter_not_admitted");throw e;}
      },
      prepare:async opts=>{
        try{return await step("PREPARE_SELECTION",()=>prepareDirectRegionalBatch(p,{...opts,emit:uiEmit}));}
        catch(e){await diagnostic("selection_not_admitted");throw e;}
      },
      reset:()=>step("RESET_FILTER",()=>restoreCatalogBaseline(p,baseline,{emit:uiEmit,expectedRegion:region}))
    };
    result=await runCatalogAcquisitionCycle({region,cycleId,account,root,registry,entries,policy,provider,signal,emit,python:sabyBulkPython(env),beforeReserve,recoverOnly});
  }catch(e){
    await diagnostic("catalog_cycle_not_admitted");
    if(signal?.aborted||isMemoryPause(e)||e?.message==="SABY_CATALOG_RESTORE_REQUIRED")throw e;
    const code=catalogErrorCode(e,operation);
    if(code==="SABY_DIRECT_CATALOG_PROVIDER_ROW_LIMIT")operation="EXPORT_LIMIT";
    else if(/^SABY_DIRECT_CATALOG_DOWNLOAD_/u.test(code))operation="DOWNLOAD";
    else if(/^SABY_(?:BULK_STREAM|REGIONAL_BULK)_/u.test(code))operation="IMPORT";
    result={status:"unavailable",code,operation};
  }finally{
    try{
      if(p&&baseline&&modified){
        try{
          await step("RESTORE_FILTER",()=>restoreCatalogBaseline(p,baseline,{emit:uiEmit,expectedRegion:region}));
          clearCatalogRestore(root,account,baseline);
        }catch{
          // Keep the guard. On cancellation preserve JOB_CANCELLED,
          // then recover before any later normal individual card visit.
          emit({stage:"catalog_restore_pending"});
          if(!signal?.aborted)throw Error("SABY_CATALOG_RESTORE_REQUIRED");
        }
      }
    }finally{
      try{if(p&&!borrowed)await p.close().catch(()=>{});}
      finally{try{registry?.close();}finally{await nativeStore?.close();}}
    }
  }
  return result;
}
