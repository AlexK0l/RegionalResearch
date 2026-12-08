// Automatic regional catalog acquisition, before individual Stage12
// visits. All scheduling hints are separate from accepted evidence.
import fs from "node:fs";
import path from "node:path";
import {acquireCatalogBatch,listCatalogAcquisitions,catalogAccountPending,planCatalogBatches,
  readCatalogRestore,reserveCatalogRestore,clearCatalogRestore} from "./sabyBulkCatalogAcquisition.js";
import {observeRegionalCatalogFilter,prepareVerifiedCatalogBatch,captureCatalogBaseline,restoreCatalogBaseline,inspectCatalogSurfaces,
  isCatalogRoute,openCatalogDocument,catalogErrorCode} from "./sabyBulkCatalogUi.js";
import {sabyRegistryRuntimeConfig} from "./sabyCompanyRegistryRuntime.js";
import {sabyRegistryBulkPolicy} from "./sabyCompanyRegistryBulk.js";
import {openSabyCompanyRegistry,sabyRegistryAccount} from "./sabyCompanyRegistry.js";
import {sabyInn,sabyFinancialGaps} from "./sabyEnrichment.js";
import {companyEmailCell} from "./emailContact.js";
import {parsePhoneEntries} from "./phoneExport.js";
import {isMemoryPause} from "./memoryAdmission.js";
import {openSabyStage12ExportStore} from "./sabyStage12ExportStore.js";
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
  const maxRows=integer(env.SABY_CATALOG_AUTO_MAX_ROWS,10000,1,10000);
  const rowBudget=integer(env.SABY_CATALOG_AUTO_ROW_BUDGET,10000,maxRows,10000);
  const maxBatches=integer(env.SABY_CATALOG_AUTO_MAX_BATCHES,3,1,5);
  const minTargets=integer(env.SABY_CATALOG_AUTO_MIN_TARGETS,12,1,1000);
  const freshness=integer(env.SABY_COMPANY_REGISTRY_BULK_MAX_AGE_DAYS,30,1,90);
  const maxElapsedMs=integer(env.SABY_CATALOG_AUTO_BUDGET_MS,180000,30000,300000);
  return {maxRows,rowBudget,maxBatches,minTargets,freshness,maxElapsedMs};
}
// These patterns suggest which ordinary catalog filters are worth
// inspecting. They are NOT qualification, membership or owner proof.
const hints=[
  ["49.41","Деятельность автомобильного грузового транспорта",/грузоперевоз|грузов.{0,12}перевоз|автоперевоз|автотранспортн.{0,20}услуг|перевозчик/iu],
  ["01",null,/сельхоз|агрофирм|агрохолдинг|растениевод|животновод|зернов|фермер/iu],
  ["02",null,/лесозаготов|лесхоз|леспромхоз/iu],
  ["16",null,/лесопил|деревообработ|пиломатериал/iu],
  ["08",null,/карьер|добыч.{0,20}(?:песка|щебня|гравия|глины)/iu],
  ["41",null,/строительств.{0,20}(?:зданий|объектов)|застройщик/iu],
  ["42",null,/дорожн.{0,20}строитель|строительств.{0,20}дорог|дорожно-строитель/iu],
  ["46",null,/оптов.{0,20}(?:торгов|постав)|дистрибьют/iu],
  ["52",null,/складск|транспортно-экспедиц|логистическ/iu],
  ["77.12",null,/аренд.{0,25}грузов|прокат.{0,25}грузов/iu],
  ["64.91",null,/лизинг/iu]
];
const codeRE=/^\d{2}(?:\.\d{1,2}){0,2}$/;
function rowCodes(row,registry){
  const explicit=[row["ОКВЭД"],row.__evidence?.identity_verification?.okved].map(x=>String(x??"").trim()).filter(x=>codeRE.test(x));
  try{
    const r=registry?.resolve(row);
    if(r?.status==="matched"){
      for(const x of r.observations.filter(o=>o.source?.kind==="bulk")){
        const detail=registry.observation({sourceId:x.source.id,payloadHash:x.source.payload_hash});
        const m=String(detail?.raw?.["Вид деятельности"]??"").trim().match(/^(\d{2}(?:\.\d{1,2}){0,2})(?=\s|:|$)/u);
        if(m)explicit.push(m[1]);
      }
    }
  }catch{/* no inference from unavailable historical data */}
  if(explicit.length)return [...new Set(explicit)].map(code=>({code,label:hints.find(h=>h[0]===code)?.[1]||undefined}));
  const text=[row["Организация"],row["Основание"],row["Техника/сегмент"],row["Вид деятельности"]].map(x=>String(x??"").slice(0,1500)).join(" ");
  return hints.filter(h=>h[2].test(text)).map(([code,label])=>({code,label:label||undefined}));
}
export function catalogTargetPlan(entries,registry,{minTargets=12}={}){
  const pending=[],groups=new Map();
  for(const e of entries){
    const row=e.row,inn=sabyInn(row?.["ИНН"]);
    if(!inn||!row)continue;
    const missingPhone=!parsePhoneEntries(row["Телефон"]).length;
    const missingEmail=!companyEmailCell(row),missingStaff=sabyFinancialGaps(row).employees;
    if(!missingPhone&&!missingEmail&&!missingStaff)continue;
    // Already-applied records are not a reason to re-export the same
    // contacts. Later live card validation owns remaining gaps.
    if(row.__evidence?.saby_registry_bulk)continue;
    pending.push(inn);
    for(const category of rowCodes(row,registry)){
      const group=groups.get(category.code)||{category,targetInns:new Set()};
      group.targetInns.add(inn);groups.set(category.code,group);
    }
  }
  return {pendingInns:[...new Set(pending)],groups:[...groups.values()].filter(g=>g.targetInns.size>=minTargets)
    .sort((a,b)=>b.targetInns.size-a.targetInns.size||a.category.code.localeCompare(b.category.code))
    .slice(0,5).map(g=>({category:g.category,targetInns:[...g.targetInns]}))};
}
export async function runCatalogAcquisitionCycle({region,cycleId,account,root,registry,entries,policy,provider,signal,emit=()=>{},now=Date.now()}){
  const started=performance.now(),expired=()=>performance.now()-started>=(policy.maxElapsedMs??180000);
  const summary={status:"completed",observed:0,ordered:0,rows:0,restored:0,matchedTargets:0,
    freshSkipped:0,oversize:0,partitionFailures:0,uncoveredEstimate:0};
  const finish=status=>({...summary,status,elapsed_ms:Math.round(performance.now()-started)});
  const abort=()=>{if(signal?.aborted)throw Error("JOB_CANCELLED");};
  const records=listCatalogAcquisitions(root,account);
  // Recover exact saved files before any new provider action. Previous
  // cycle metadata is reused even after a production checkpoint rollback.
  for(const s of records.filter(x=>x.phase==="downloaded"||(x.phase==="imported"&&typeof registry.sourceInfo==="function"&&!registry.sourceInfo(x.sourceId))).slice(0,5)){
    abort();
    try{
      const r=await acquireCatalogBatch({batch:s.batch,cycleId:s.cycleId,account,ledgerRoot:root,registry,maxRows:10000});
      if(["imported","restored_import"].includes(r.status))summary.restored+=r.rows;
    }catch(e){if(signal?.aborted||isMemoryPause(e))throw e;emit({stage:"recovery_unavailable",code:String(e?.message||"").startsWith("SABY_")?e.message:"RECOVERY_FAILED"});}
  }
  if(catalogAccountPending(root,account))return finish("pending_reconciliation");
  const targets=catalogTargetPlan(entries,registry,policy);
  summary.uncoveredEstimate=targets.pendingInns.length;
  if(targets.pendingInns.length<policy.minTargets)return finish("not_needed");
  const current=listCatalogAcquisitions(root,account);
  const sameSweep=current.filter(s=>s.cycleId===cycleId);
  let budget=policy.rowBudget-sameSweep.reduce((n,s)=>n+s.count,0);
  const slots=policy.maxBatches-sameSweep.length;
  if(budget<=0||slots<=0)return finish("cycle_budget_used");
  const fresh=(o)=>current.some(s=>s.phase==="imported"&&s.region===region&&s.scope===o.scope&&s.filterDigest===o.filterDigest&&
    s.count===o.count&&Number.isFinite(Date.parse(s.observedAt))&&Date.parse(s.observedAt)<=now&&now-Date.parse(s.observedAt)<=policy.freshness*86400000&&
    (!registry.sourceInfo||registry.sourceInfo(s.sourceId)));
  // Start with the highest target-count group, and acquire each useful
  // observed partition while its exact filter is still mounted. Do not
  // discard a proven batch because a later optional lookup fails.
  const remaining=new Set(targets.pendingInns);
  const acquired=new Set();
  const observe=async(category,targetInns)=>{
    abort();
    const o=await provider.observe({region,category});
    summary.observed++;
    if(o.region!==region||o.scope!=="all"||o.observed!==true)throw Error("SABY_CATALOG_AUTO_OBSERVATION");
    if(o.count>policy.maxRows||o.count>budget){summary.oversize++;return {oversize:true};}
    if(o.count<=0)return {};
    if(fresh(o)||acquired.has(o.filterDigest+":"+o.count)){summary.freshSkipped++;return {};}
    const candidate={...o,category:o.category??category,targetInns};
    const plan=planCatalogBatches({pendingInns:[...remaining],candidates:[candidate],
      maxRows:policy.maxRows,rowBudget:budget,maxBatches:1});
    if(!plan.batches.length)return {};
    emit({stage:"partition_admitted",code:category?.code??null,count:o.count,targets:targetInns.length});
    return {candidate,batch:plan.batches[0],uncoveredEstimate:plan.uncoveredEstimate};
  };
  let used=0;
  async function order(o){
    if(!o.candidate)return;
    abort();if(expired())return;
    if(catalogAccountPending(root,account))return "pending_reconciliation";
    // prepare checks the exact mounted filter digest and both counts
    // again. No additional region/category mutation is needed here.
    const prepared=await provider.prepare({observed:o.candidate,maxRows:policy.maxRows});
    abort();
    if(expired()){await provider.reset();return;}
    const result=await acquireCatalogBatch({...prepared,cycleId,account,ledgerRoot:root,registry,maxRows:policy.maxRows,allowNewExport:true});
    if(result.status==="pending_reconciliation")return "pending_reconciliation";
    if(result.status==="imported"){
      summary.ordered++;summary.rows+=result.rows;budget-=result.rows;used++;
      acquired.add(o.candidate.filterDigest+":"+o.candidate.count);
      // Scheduling estimate only; actual registry membership is measured
      // below and original individual work remains independent.
      for(const inn of o.candidate.targetInns)remaining.delete(inn);
      summary.uncoveredEstimate=remaining.size;
    }
    emit({stage:"batch_complete",status:result.status,rows:result.rows||0});
    // Clear all selection marks before any subsequent observation.
    // The durable original baseline remains reserved until final restore.
    await provider.reset();
  }
  if(expired())return finish("time_budget_used");
  const whole=await observe(null,targets.pendingInns);
  if(!whole.oversize){if(await order(whole)==="pending_reconciliation")return finish("pending_reconciliation");}
  else{
    for(const g of targets.groups){
      abort();if(expired()||used>=slots||budget<=0||!remaining.size)break;
      if(!g.targetInns.some(inn=>remaining.has(inn)))continue;
      let observed;
      try{observed=await observe(g.category,g.targetInns);}
      catch(e){
        if(signal?.aborted||isMemoryPause(e))throw e;
        summary.partitionFailures++;
        emit({stage:"partition_unavailable",query_code:g.category.code,
          code:String(e?.message||"").startsWith("SABY_")?e.message:"PARTITION_FAILED"});
        await provider.reset();
        continue;
      }
      // Never catch an uncertain export and proceed to a different
      // order. The account-wide reservation must retain control.
      if(await order(observed)==="pending_reconciliation")return finish("pending_reconciliation");
    }
  }
  // Real registry membership, not guessed target/category membership.
  for(const e of entries){
    const r=registry.resolve(e.row,{navigationOnly:true});
    if(r.status==="matched")summary.matchedTargets++;
  }
  return finish(expired()?"time_budget_used":!summary.ordered&&!summary.restored&&summary.partitionFailures>0&&!summary.freshSkipped?
    "no_admissible_partition":"completed");
}
function stateDir(env){return path.resolve(env.SABY_CATALOG_AUTO_STATE_DIR||"data/saby-catalog-acquisition");}
function accountOf(env){return typeof env.SABY_LOGIN==="string"&&env.SABY_LOGIN.trim()?sabyRegistryAccount(env.SABY_LOGIN):null;}
export function catalogRestorePending(env={}){
  const account=accountOf(env),root=stateDir(env);
  return Boolean(account&&fs.existsSync(path.join(root,"restore-"+account+".json")));
}
export async function acquireSabyRegionalCatalog({context,page,env,region,cycleId,entries=[],signal,emit=()=>{},restoreOnly=false}={}){
  const account=accountOf(env),root=stateDir(env);
  const policy=restoreOnly?null:sabyCatalogAutoPolicy(env),cfg=sabyRegistryRuntimeConfig(env);
  const wants=Boolean(policy&&cfg&&sabyRegistryBulkPolicy(env)&&region&&entries.length>=policy.minTargets);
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
        await open();await step("RECOVER_FILTER",()=>restoreCatalogBaseline(p,saved));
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
        if(!baseline){
          baseline=await step("BASELINE",()=>captureCatalogBaseline(p,{emit:uiEmit}));
          // No applied search mutation before the durable restore guard.
          reserveCatalogRestore(root,account,baseline);
          modified=true;
        }
        try{return await step("OBSERVE_FILTER",()=>observeRegionalCatalogFilter(p,{...spec,emit:uiEmit}));}
        catch(e){await diagnostic("filter_not_admitted");throw e;}
      },
      prepare:async opts=>{
        try{return await step("PREPARE_SELECTION",()=>prepareVerifiedCatalogBatch(p,{...opts,emit:uiEmit}));}
        catch(e){await diagnostic("selection_not_admitted");throw e;}
      },
      reset:()=>step("RESET_FILTER",()=>restoreCatalogBaseline(p,baseline))
    };
    result=await runCatalogAcquisitionCycle({region,cycleId,account,root,registry,entries,policy,provider,signal,emit});
  }catch(e){
    await diagnostic("catalog_cycle_not_admitted");
    if(signal?.aborted||isMemoryPause(e)||e?.message==="SABY_CATALOG_RESTORE_REQUIRED")throw e;
    result={status:"unavailable",code:catalogErrorCode(e,operation),operation};
  }finally{
    try{
      if(p&&baseline&&modified){
        try{
          await step("RESTORE_FILTER",()=>restoreCatalogBaseline(p,baseline));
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
