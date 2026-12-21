// Production Stage12: a finite set of section tasks, not a wall-clock
// deadline. Durable per-section cursors survive cooperative pauses/reconnects.
// The legacy single-company collector remains available for diagnostics.
import {setTimeout as sleep} from "node:timers/promises";
import {randomUUID} from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {createSabyStage12ExcelSession,sabyStage12ExcelEnabled} from "./sabyStage12ExcelPipeline.js";
import {createSabyStage12PhoneClaims} from "./sabyStage12PhoneClaims.js";
import {readSabyStage12LocalReceipts} from "./sabyStage12ExportStore.js";
import {sabyLocalReceiptDisposition,planSabyLocalReceiptImport} from "./sabyStage12LocalReplay.js";
import {loadSabyHistoricalNavigation,applySabyHistoricalNavigationPlan} from "./sabyHistoricalNavigationStore.js";
import {loadSabyNativeNavigation} from "./sabyNativeNavigationStore.js";
import {lookupSabyRegistryNavigation,saveSabyRegistryRow,lookupSabyRegistryFleetRetryClear} from "./sabyCompanyRegistryRuntime.js";
import {sabyFleetRetryAvailability} from "./sabyFleetAvailabilityRetry.js";
import {restoreSabyRetryScheduling,recordSabyRetryScheduling,summarizeSabyRetryScheduling}
  from "./sabyRetrySchedulingStats.js";
import {createSabyRegistryReceiptReplay,sabyRegistryReceiptMaxAgeDays} from "./sabyCompanyRegistryReplay.js";
import {createSabyRegistryBulkReader,applySabyRegistryBulkPlan} from "./sabyCompanyRegistryBulk.js";
import {acquireSabyRegionalCatalog,sabyCatalogAutoPolicy,catalogRestorePending,catalogResumePlan} from "./sabyBulkCatalogRuntime.js";
import {sabyBulkOwnerConflict} from "./sabyCompanyRegistryBulkEvidence.js";
import {parsePhoneEntries} from "./phoneExport.js";
import {contactResearchPriority} from "./researchCostPolicy.js";
import {acceptedLegalStatusProof} from "./qualificationSafety.js";
import {contactPhoneCoverage} from "./contactPhoneCoverage.js";
import {applySabyEnrichment,sabyEligibleRows,sabyInn,
  sabyWorkGaps,sabyHasWork,sabyFleetCoverage,reconcileStoredSabyPhones,
  sabyNameMatches,isSabyProfileUrl} from "./sabyEnrichment.js";
import {collectSabySections,withSabyBrowser,SabyReview} from "./sabyBrowser.js";
import {lostAllRequestedSabySections} from "./sabyInitialDetailGate.js";
import {sabyStage12Settings} from "./sabyStage12.js";
import {validSabyFinancialEvidence} from "./sabyFinancials.js";
import {isMemoryPause} from "./memoryAdmission.js";
import {SABY_FAST_STRATEGY,SABY_COMBINED_RETRY_STRATEGY,sabyVisitStrategy,rememberSabyNavigationHint,
  createSabyAdaptiveDelay,restoreSabyTiming,sabyAddTiming,recordSabyVisitTiming,
  sabyFleetScope,SABY_ALL_FLEETS_SCOPE,validSabyPassCursor,
  sabyVehicleCategoryScope,SABY_ALL_VEHICLE_CATEGORIES} from "./sabyVisitPolicy.js";
import {verifiedSabyVehicleFleet,verifiedSabyVehiclePartial} from "./sabyVehicleInventory.js";
import {normalizeSabyWorkbookFleet} from "./sabyWorkbookInventory.js";
import {SABY_FULL_CARD_STRATEGY,SABY_LEGACY_PHASES,SABY_FULL_CARD_PHASES,sabyPassPhases}
  from "./sabyPassCursor.js";
import {fullCardLedger,fullCardNeeds,commitFullCardVisit} from "./sabyFullCardPolicy.js";
import {sabyContactRetryProof,applySabyContactRetryProof} from "./sabySectionRetryEvidence.js";
import {createSabySweepClock,summarizeSabySweepAttempts} from "./sabyStageTiming.js";
import {SabyBrowserSessionLost,isSabyBrowserSessionLost,requireSabyBrowserSession} from "./sabyBrowserSessionHealth.js";

import {matchingSabyInputIssue} from "./sabyIpOwner.js";

const LEGACY_PHASES=SABY_LEGACY_PHASES;
const PHASE_LABELS={
  contacts:"Saby: телефоны и почта",
  contact_retry:"Saby: повторный поиск телефонов и почты",
  details:"Saby: финансы и транспорт",
  details_retry:"Saby: повторная проверка транспорта",
  full:"Saby: контакты, финансы и весь автопарк",
  retry:"Saby: повторная проверка недостающих разделов"
};
const counters=["verified","review","phonesAdded","emailsAdded","transportsAdded",
  "vehiclesVerified","revenuesAdded","employeesAdded","partialResults","companyReviews","systemicErrors"];
const emptyStats=()=>Object.fromEntries(counters.map(k=>[k,0]));
function sectionNeeds(gaps,phase,optimized=false,combineRetry=false,combined={}){
  const {trucks,financials}=gaps;
  if(phase==="contacts"||phase==="contact_retry"){
    const contacts=gaps.contacts;
    // Initial contacts pass still finishes for the entire region first.
    // On the existing second contact visit, do the first FULL details
    // attempt instead of another quick read and a separate card opening.
    if(combineRetry&&phase==="contact_retry"&&contacts&&(trucks||financials))
      return {contacts,financials,trucks,optimized:true,combinedDetails:true};
    // Only read already-mounted finance/fleet data while collecting contacts.
    // An incomplete quick read does NOT consume a full details attempt.
    if(optimized&&contacts)return {contacts,financials,trucks,optimized:true,quickDetails:true};
    return {contacts,financials:false,trucks:false,...(optimized?{optimized:true}: {})};
  }
  // Retain the full previous detail and truck-retry coverage. In particular
  // no quick attempt marks a truck list or finance gap as completed.
  return {contacts:false,
    trucks:trucks&&!(phase==="details"&&combined.trucks),
    financials:(phase==="details"||trucks)&&financials&&!(phase==="details"&&combined.financials),
    ...(optimized?{optimized:true}: {})};
}
const any=sabyHasWork;
function phoneOwnersForResult(result){
  const map=new Map();
  for(const row of [...(result.direct_buyers||[]),...(result.intermediaries||[]),...(result.leasing||[])]){
    for(const {phone} of parsePhoneEntries(row["Телефон"])){
      if(!map.has(phone))map.set(phone,new Set());
      map.get(phone).add(row);
    }
  }
  return map;
}
function safeState(raw,entries,limit,env,fleetScope,gaps,ceased){
  const strategy=sabyVisitStrategy(env,raw);
  const full=strategy===SABY_FULL_CARD_STRATEGY;
  const all=new Set(entries.map(e=>sabyInn(e.row["ИНН"])));
  const valid=validSabyPassCursor(raw);
  const migrating=valid&&full&&raw.strategy!==SABY_FULL_CARD_STRATEGY;
  const phases=sabyPassPhases({strategy});
  const accepted=full?[...LEGACY_PHASES,...SABY_FULL_CARD_PHASES]:LEGACY_PHASES;
  if(valid){
    const ids=[...new Set(raw.planned_inns.map(sabyInn).filter(id=>all.has(id)))];
    const allowed=new Set(ids);
    const attempted=raw.attempted.filter(key=>{
      if(typeof key!=="string")return false;
      const [phase,id,...rest]=key.split(":");
      return !rest.length&&accepted.includes(phase)&&allowed.has(id);
    });
    const attemptedSet=new Set(attempted);
    const combined_detail_attempts=(strategy===SABY_COMBINED_RETRY_STRATEGY||full)?
      Object.fromEntries(ids.filter(id=>attemptedSet.has("contact_retry:"+id))
        .flatMap(id=>{
          const v=raw.combined_detail_attempts?.[id];
          const trucks=v?.trucks===true,financials=v?.financials===true;
          return trucks||financials?[[id,{trucks,financials}]]:[];
        })):{};
    // The migration preserves the complete old attempted-key history.
    // A new full-card cursor also requires its exact section masks; a
    // missing or contradictory mask is a storage error, not a fresh plan.
    if(full&&!migrating&&attempted.length!==raw.attempted.length)
      throw Error("SABY_FULL_CARD_CURSOR_INVALID");
    return {version:1,strategy,fleet_scope:fleetScope,timing:restoreSabyTiming(raw.timing),planned_inns:ids,attempted:[...new Set(attempted)],
      combined_detail_attempts,
      ...(full?{
        full_card_attempts:migrating?{}:raw.full_card_attempts,
        ...(migrating?{full_card_migration:{from_strategy:sabyVisitStrategy({},raw),
          from_phase_index:Math.max(0,Math.min(4,Math.trunc(Number(raw.phase_index)||0))),
          legacy_attempts:attempted.length}}:
          raw.full_card_migration?{full_card_migration:raw.full_card_migration}:{})
      }:{}),
      verified_inns:[...new Set((Array.isArray(raw.verified_inns)?raw.verified_inns:[]).map(sabyInn).filter(id=>allowed.has(id)))],
      initially_complete:Math.max(0,Math.min(entries.length,Number(raw.initially_complete)||0)),
      phase_index:migrating?0:Math.max(0,Math.min(phases.length,Math.trunc(Number(raw.phase_index)||0))),
      stats:Object.fromEntries(counters.map(k=>[k,Math.max(0,Number(raw.stats?.[k])||0)]))};
  }
  const pending=entries.filter(e=>!ceased.has(e)&&any(gaps.get(e)));
  return {version:1,strategy,fleet_scope:fleetScope,timing:restoreSabyTiming(),planned_inns:(limit?pending.slice(0,limit):pending).map(e=>sabyInn(e.row["ИНН"])),
    attempted:[],verified_inns:[],combined_detail_attempts:{},
    ...(full?{full_card_attempts:{}}:{}),
    initially_complete:entries.length-ceased.size-pending.length,phase_index:0,stats:emptyStats()};
}
export async function runSabyContactFirst({
  result,passState=null,env=process.env,signal=null,
  sessionRunner=withSabyBrowser,collectSections=collectSabySections,
  acquireSabyBrowser,onProgress=async()=>{},persistCheckpoint=async()=>{},
  recoveryWait=ms=>sleep(ms,undefined,{signal:signal??undefined}),maxRestarts=2,
  collectGarbage=typeof global.gc==="function"?()=>global.gc():null,
  monotonicNow=()=>performance.now(),createExcelSession=createSabyStage12ExcelSession,
  navigationRegion="",loadHistoricalNavigation=loadSabyHistoricalNavigation,
  acquireRegionalCatalog=acquireSabyRegionalCatalog
}={}){
  const invocationStarted=monotonicNow();
  const requestedExcel=sabyStage12ExcelEnabled(env);
  // New native-XLSX sweeps use the existing bounded full/retry cursor.
  // Old pinned fleet scopes are not widened on resume.
  if(requestedExcel)env={...env,SABY_FULL_CARD_PASS_ENABLED:"true",SABY_ALL_VEHICLE_CATEGORIES_ENABLED:"true"};
  const settings=sabyStage12Settings(env);
  // This bounds browser lifetime, never the regional sweep. A rotation is
  // ordinary maintenance, not a failed task or a consumed retry.
  const boundedPositive=(raw,fallback,max)=>{
    const n=Number(raw);
    return Number.isSafeInteger(n)&&n>=1?Math.min(n,max):fallback;
  };
  const sessionLimit=boundedPositive(env.SABY_BROWSER_RECYCLE_EVERY,25,200);
  const gcEvery=boundedPositive(env.SABY_GC_EVERY,10,100);
  maxRestarts=Math.max(0,Math.min(2,Math.trunc(Number(maxRestarts)||0)));
  const restoredFrom=requestedExcel||passState?.xlsx_pipeline_id?new Map(["direct_buyers","intermediaries","leasing"]
    .flatMap(s=>result[s]||[]).map(r=>[r,new Set(parsePhoneEntries(r["Телефон"]).map(x=>x.phone))])):null;
  const restoredPhones=reconcileStoredSabyPhones(result);
  if(restoredPhones.numbersAppended||restoredPhones.conflicts)
    console.info("[SABY_STORED_PHONE_RECONCILIATION] "+JSON.stringify(restoredPhones));
  const fleetScope=sabyFleetScope(env,passState);
  const all=sabyEligibleRows(result,{includeAll:true,includeFinanceGaps:true,
    allCompanyFleets:fleetScope===SABY_ALL_FLEETS_SCOPE});
  // Stable INN mapping includes rows whose gaps are filled during the run.
  const entries=all.eligible,byInn=new Map(entries.map(e=>[sabyInn(e.row["ИНН"]),e]));
  // A committed visit can change ONLY its selected row. Avoid repeatedly
  // validating every stored model/year list on every checkpoint, progress
  // report, and later pass. Rebuild the index from durable rows on resume;
  // refresh the affected row after each visit, including partial results.
  const fleetCategories=sabyVehicleCategoryScope(env,passState);
  const allVehicleCategories=fleetCategories===SABY_ALL_VEHICLE_CATEGORIES;
  const workGaps=entry=>sabyWorkGaps(entry,{allVehicleCategories});
  const gaps=new Map(entries.map(entry=>[entry,workGaps(entry)]));
  // Existing official, entity-specific cessation proof is already
  // accepted by final commercial QA. Do not spend Saby visits on it.
  // No-result searches, status hints and third-party snippets are NOT
  // sufficient. Keep the row and its evidence for the existing final QA.
  const ceased=new Set(entries.filter(entry=>acceptedLegalStatusProof(entry.row)));
  const state=safeState(passState,entries,settings.maxCompanies,env,fleetScope,gaps,ceased);
  state.fleet_categories=fleetCategories;
  const sweepClock=createSabySweepClock({plannedInns:state.planned_inns,priorCursor:passState,
    startedAt:invocationStarted,now:monotonicNow});
  const fullCard=state.strategy===SABY_FULL_CARD_STRATEGY;
  const useExcel=settings.enabled&&requestedExcel&&fullCard&&allVehicleCategories;
  const ownerRebuild=useExcel&&String(env.SABY_STAGE12_LOOKUP_OVERLAP??"").toLowerCase()==="owner";
  const localReplay=ownerRebuild&&typeof env.SABY_LOGIN==="string"&&Boolean(env.SABY_LOGIN.trim());
  const acceptanceFirstPass=ownerRebuild&&env.SABY_INTERNAL_OWNER_ACCEPTANCE_FIRST_PASS==="true";
  let acceptanceLimited=false;
  if(useExcel||passState?.xlsx_pipeline_id){
    const id=passState?.xlsx_pipeline_id??randomUUID();
    if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))throw Error("SABY_STAGE12_XLSX_CURSOR");
    state.xlsx_pipeline_id=id;
    if(passState?.closed_browser_repair)state.closed_browser_repair=structuredClone(passState.closed_browser_repair);
    if(passState?.xlsx_navigation?.checked===true)state.xlsx_navigation=structuredClone(passState.xlsx_navigation);
    if(passState?.xlsx_native_navigation?.checked===true)state.xlsx_native_navigation=structuredClone(passState.xlsx_native_navigation);
    state.xlsx_phone_retractions=Math.max(0,Number(passState?.xlsx_phone_retractions)||0);
    state.xlsx_local_imports=Math.max(0,Math.trunc(Number(passState?.xlsx_local_imports)||0));
    state.xlsx_registry_receipt_imports=Math.max(0,Math.trunc(Number(passState?.xlsx_registry_receipt_imports)||0));
    state.xlsx_registry_bulk_imports=Math.max(0,Math.trunc(Number(passState?.xlsx_registry_bulk_imports)||0));
    if(passState?.xlsx_catalog_acquisition?.version===1&&passState.xlsx_catalog_acquisition.finished===true)
      state.xlsx_catalog_acquisition=structuredClone(passState.xlsx_catalog_acquisition);
    state.xlsx_metrics=Object.fromEntries(["sessions","blockedSessions","batches","acknowledged","parsed","rejected","cacheHits","visibleCards","cardFallbacks","preSaveDeferrals","maxInFlight","overlappedLookups","reusedLookups","recoveredReceipts","blockedRecoveries"].map(k=>[k,Math.max(0,Math.trunc(Number(passState?.xlsx_metrics?.[k])||0))]));
  }
  const PHASES=sabyPassPhases(state);
  const fullCounts=fullCard?fullCardLedger(state,{
    migrating:validSabyPassCursor(passState)&&passState.strategy!==SABY_FULL_CARD_STRATEGY
  }):null;
  const combineRetry=state.strategy===SABY_COMBINED_RETRY_STRATEGY;
  const optimized=state.strategy===SABY_FAST_STRATEGY||combineRetry;
  const pacing=createSabyAdaptiveDelay(settings.delayMs,env);
  const availabilityRetry=ownerRebuild&&String(env.SABY_STAGE12_FLEET_AVAILABILITY_RETRY_ENABLED??"false").toLowerCase()==="true";
  let fleetRetryClear=new Set();
  const refreshFleetRetryClear=()=>{
    if(!availabilityRetry)return;
    try{fleetRetryClear=lookupSabyRegistryFleetRetryClear(env,planned);}
    catch{fleetRetryClear=new Set();}
  };
  const needs=(entry,phase)=>{
    if(ceased.has(entry))return {contacts:false,financials:false,trucks:false};
    const id=sabyInn(entry.row["ИНН"]);
    if(fullCard&&phase==="retry"&&(Object.hasOwn(scopedEmpty,id)||matchingSabyInputIssue(entry.row,inputReviews[id])))
      return {contacts:false,financials:false,trucks:false};
    let sections=fullCard?fullCardNeeds(gaps.get(entry),phase,fullCounts.get(id)):
      sectionNeeds(gaps.get(entry),phase,optimized,combineRetry,
        state.combined_detail_attempts[id]||{});
    if(ownerRebuild&&phase==="retry")sections=applySabyContactRetryProof(entry.row,sections,
      {...state,attempted},contactRetryProofs[id]);
    if(availabilityRetry&&phase==="retry"&&sections.trucks&&
      sabyFleetRetryAvailability(entry.row,{...state,attempted},{registryClear:fleetRetryClear.has(id)}))
      sections={...sections,trucks:false};
    return allVehicleCategories&&sections.trucks?{...sections,allVehicleCategories:true}:sections;
  };
  const attempted=new Set(state.attempted),verifiedInns=new Set(state.verified_inns);
  const planned=state.planned_inns.map(id=>byInn.get(id)).filter(Boolean);
  const retryScheduling=ownerRebuild?restoreSabyRetryScheduling(passState?.xlsx_retry_scheduling,state.planned_inns,attempted):null;
  const observeRetryScheduling=(entry,sections,visitOmitted)=>{
    if(!retryScheduling||ceased.has(entry))return;
    const id=sabyInn(entry.row["ИНН"]);
    if(Object.hasOwn(scopedEmpty,id)||Object.hasOwn(inputReviews,id))return; // separately counted
    const ordinary=fullCardNeeds(gaps.get(entry),"retry",fullCounts.get(id));
    recordSabyRetryScheduling(retryScheduling,id,ordinary,sections,visitOmitted);
  };
  refreshFleetRetryClear();
  const contactRetryProofs=Object.create(null);
  if(useExcel&&fullCard&&passState?.xlsx_pipeline_id===state.xlsx_pipeline_id){
    for(const entry of planned){
      const id=sabyInn(entry.row["ИНН"]);
      const proof=sabyContactRetryProof(entry.row,state,passState?.xlsx_contact_retry_proofs?.[id]);
      if(proof)contactRetryProofs[id]=structuredClone(proof);
    }
  }
  const ownerDeferredOperations=new Set(["prepare","card","submit","finish","release","repair"]);
  // This is a task-level retry ledger, independent of the existing
  // two per-section company visits. A fresh explicit invocation has a
  // bounded new transient-recovery budget; prior history is preserved.
  const ownerDeferralsThisRun=new Map(),maxOwnerDeferrals=2;
  let ownerDeferredStreak=0,ownerDeferredPause=false;
  if(state.xlsx_pipeline_id){
    state.xlsx_owner_deferrals={};
    const raw=passState?.xlsx_owner_deferrals;
    if(raw!=null){
      if(typeof raw!=="object"||Array.isArray(raw))throw Error("SABY_STAGE12_OWNER_DEFERRAL_CURSOR");
      const ids=new Set(state.planned_inns);
      for(const [key,value] of Object.entries(raw)){
        const [phase,inn,...rest]=key.split(":");
        if(rest.length||!["full","retry"].includes(phase)||!ids.has(inn)||
          !Number.isSafeInteger(value?.count)||value.count<1||!ownerDeferredOperations.has(value.operation))
          throw Error("SABY_STAGE12_OWNER_DEFERRAL_CURSOR");
        if(!attempted.has(key))state.xlsx_owner_deferrals[key]={count:value.count,operation:value.operation};
      }
    }
  }
  // The permanent registry is opt-in. Read only indexed verified-route
  // hints; no historical facts are promoted and the plan/gaps remain
  // unchanged. Failure of this optional accelerator is not a Saby visit.
  const registryEnabled=useExcel&&String(env.SABY_COMPANY_REGISTRY_ENABLED??"false").toLowerCase()==="true";
  if(registryEnabled&&planned.length&&state.phase_index<PHASES.length){
    const began=performance.now();
    try{
      const nav=lookupSabyRegistryNavigation(env,planned);
      console.info("[SABY_COMPANY_REGISTRY_NAVIGATION] "+JSON.stringify({...nav,elapsed_ms:Math.round(performance.now()-began)}));
    }catch{console.info("[SABY_COMPANY_REGISTRY_NAVIGATION] "+JSON.stringify({status:"unavailable",applied:0}));}
  }
  // Use only bounded route hints, never old contacts or fleet facts.
  // Rebuild: derive exact route hints from the account's compact native
  // ledgers once, instead of scanning large regional checkpoint JSON.
  // Existing local route hints are preserved. Fresh identity is still
  // mandatory. Legacy poll mode keeps its previous historical path.
  if(localReplay&&planned.length&&state.phase_index<PHASES.length&&!state.xlsx_native_navigation&&
    String(env.SABY_STAGE12_HISTORY_NAVIGATION_ENABLED??"true").toLowerCase()!=="false"){
    const began=performance.now();
    try{
      const nav=await loadSabyNativeNavigation({selected:planned,account:env.SABY_LOGIN,
        directory:path.resolve(env.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports")});
      const applied=applySabyHistoricalNavigationPlan(planned,nav);
      state.xlsx_native_navigation={checked:true,applied,summary:nav.summary,ledger_sweeps:nav.ledger_sweeps,
        ledger_items:nav.ledger_items,scan_bytes:nav.scan_bytes,elapsed_ms:Math.round(performance.now()-began)};
    }catch{
      state.xlsx_native_navigation={checked:true,applied:0,status:"native_navigation_unavailable",
        elapsed_ms:Math.round(performance.now()-began)};
    }
    console.info("[SABY_STAGE12_NATIVE_NAVIGATION] "+JSON.stringify(state.xlsx_native_navigation));
  }
  if(useExcel&&!ownerRebuild&&navigationRegion&&planned.length&&state.phase_index<PHASES.length&&
    !state.xlsx_navigation&&String(env.SABY_STAGE12_HISTORY_NAVIGATION_ENABLED??"true").toLowerCase()!=="false"){
    const began=performance.now();
    try{
      // The regional live run found only one reusable route in twelve
      // large snapshots. Bound the default lookup to two same-region
      // sources; never repeat it for an already checked cursor.
      const nav=await loadHistoricalNavigation({selected:planned,region:navigationRegion,maxSources:2,sameRegionOnly:true});
      const applied=applySabyHistoricalNavigationPlan(planned,nav);
      state.xlsx_navigation={checked:true,applied,summary:nav.summary,skipped_oversize:nav.skipped_oversize||0,
        elapsed_ms:Math.round(performance.now()-began)};
    }catch(error){
      state.xlsx_navigation={checked:true,applied:0,status:"history_read_unavailable",elapsed_ms:Math.round(performance.now()-began)};
    }
    console.info("[SABY_STAGE12_HISTORY_NAVIGATION] "+JSON.stringify(state.xlsx_navigation));
  }
  // A new scoped empty attestation applies only within this frozen pass,
  // to the unchanged source name and a committed full attempt. Legacy
  // unconfirmed/ordinary empty reviews are never retroactively skipped.
  const scopedEmpty=Object.fromEntries(fullCard&&passState?.strategy===SABY_FULL_CARD_STRATEGY?
    planned.flatMap(({row})=>{
      const inn=sabyInn(row["ИНН"]),proof=passState.scoped_empty_searches?.[inn];
      return proof?.kind==="scoped_exact_query_empty_v1"&&proof.name===String(row["Организация"]||"").trim()&&
        attempted.has("full:"+inn)&&Object.hasOwn(state.full_card_attempts,"full:"+inn)?
        [[inn,{kind:proof.kind,name:proof.name}]]:[];
    }):[]);
  // Only a committed pre-search refusal for the unchanged input suppresses
  // a retry. Old unclassified refusals, DOM and network failures still retry.
  const inputReviews=Object.create(null);
  if(fullCard&&passState?.strategy===SABY_FULL_CARD_STRATEGY)for(const {row} of planned){
    const inn=sabyInn(row["ИНН"]),proof=passState.input_reviews?.[inn];
    if(attempted.has("full:"+inn)&&Object.hasOwn(state.full_card_attempts,"full:"+inn)&&
       !attempted.has("retry:"+inn)&&matchingSabyInputIssue(row,proof))
      inputReviews[inn]={kind:proof.kind,name:proof.name,reason:proof.reason};
  }
  const ownerMap=phoneOwnersForResult(result);
  const phoneClaims=state.xlsx_pipeline_id?createSabyStage12PhoneClaims({result,owners:ownerMap,tracked:passState?.xlsx_phone_additions,restoredFrom}):null;
  const refreshClaims=change=>{
    if(!change)return;
    state.xlsx_phone_retractions+=change.retracted;
    for(const row of change.changed){const e=byInn.get(sabyInn(row["ИНН"]));if(e)gaps.set(e,workGaps(e));}
  };
  if(phoneClaims){state.xlsx_phone_additions=phoneClaims.appended;refreshClaims(phoneClaims.initialReconciliation());}
  let nativeEnabled=useExcel,isolatedProfile=null;
  const recoveryAttempted=new Set(),baselineState={};
  const abort=()=>{if(signal?.aborted)throw Error("JOB_CANCELLED");};
  let restarts=0,consecutive=0,circuitOpen=false,browserError="",xlsxBlocked=false;
  let releaseBrowser,phaseDone=0,phaseTotal=0,rotations=0;
  const reclaim=()=>{
    if(typeof collectGarbage==="function")try{collectGarbage();}catch{/* best effort */}
  };
  const stateSnapshot=regionalClock=>({...state,timing:{...state.timing},regional_clock:regionalClock,
    attempted:[...attempted],verified_inns:[...verifiedInns],stats:{...state.stats},
    combined_detail_attempts:{...state.combined_detail_attempts},
    ...(fullCard?{full_card_attempts:{...state.full_card_attempts},
      scoped_empty_searches:{...scopedEmpty},
      ...(Object.keys(inputReviews).length?{input_reviews:structuredClone(inputReviews)}:{}),
      ...(state.xlsx_pipeline_id?{xlsx_contact_retry_proofs:{...contactRetryProofs},
        ...(retryScheduling?{xlsx_retry_scheduling:structuredClone(retryScheduling)}:{})}:{})}:{})});
  const snapshot=(returned=false)=>{
    const deferred=[],done=[],skipped=[];
    for(const entry of entries){
      const inn=sabyInn(entry.row["ИНН"]);
      if(ceased.has(entry)){skipped.push(inn);continue;}
      (any(gaps.get(entry))?deferred:done).push(inn);
    }
    const visited=new Set([...attempted].map(key=>key.split(":")[1]));
    const phase=PHASES[state.phase_index]||"completed";
    const plannedSet=new Set(state.planned_inns);
    const unscheduled=deferred.filter(id=>!plannedSet.has(id)).length;
    const fullSweepCompleted=state.phase_index===PHASES.length&&!circuitOpen&&!browserError&&!unscheduled;
    const regionalClock=sweepClock.snapshot(state.timing,{returned,sweepComplete:fullSweepCompleted,enabled:settings.enabled,
      overlapped:Boolean(state.xlsx_pipeline_id)});
    return {
      stats:{enabled:settings.enabled,eligible:entries.length,invalidInnOrName:all.invalid.length,
        duplicateInn:all.duplicates.length,scheduled:planned.length,processed:visited.size,
        ...state.stats,verified:verifiedInns.size,verifiedTasks:state.stats.verified,totalAttempts:attempted.size,phase,phaseLabel:PHASE_LABELS[phase]||"Saby: проход завершён",
        passProcessed:phaseDone,passTotal:phaseTotal,passIndex:Math.min(state.phase_index+1,PHASES.length),passCount:PHASES.length,
        maxDurationMs:null,unlimited:true,deadlineReached:false,fullSweepCompleted,unscheduled,
        previouslyCompleted:state.initially_complete,deferred:settings.enabled?deferred.length:0,
        skippedLegalCessation:skipped.length,
        circuitOpen,browserError,browserRestarts:restarts,maxBrowserRestarts:maxRestarts,
        browserRotations:rotations,browserSessionTaskLimit:sessionLimit,
        visitStrategy:state.strategy,fleetScope:state.fleet_scope,
        fleetCategoryScope:fleetCategories,timing:{...state.timing},
        ...(state.xlsx_pipeline_id?{xlsxPipeline:useExcel,xlsxPhoneRetractions:state.xlsx_phone_retractions,
          xlsxReportedFleetCompanies:entries.filter(e=>gaps.get(e).reportedFleetCount!==undefined).length,
          xlsxMetrics:{...state.xlsx_metrics},xlsxHistoricalNavigation:state.xlsx_navigation??null,
          xlsxLocalImports:state.xlsx_local_imports,xlsxRegistryReceiptImports:state.xlsx_registry_receipt_imports,
          xlsxRegistryBulkImports:state.xlsx_registry_bulk_imports,
          ...(state.xlsx_catalog_acquisition?{xlsxCatalogAcquisition:state.xlsx_catalog_acquisition}:{}),
          xlsxNativeNavigation:state.xlsx_native_navigation??null,
          xlsxOwnerDeferred:ownerDeferredPause,xlsxAcceptanceLimited:acceptanceLimited,
          xlsxOwnerPendingDeferrals:Object.keys(state.xlsx_owner_deferrals||{}).length,
          xlsxOverlappedVisitTimes:true,xlsxBlocked}:{}),
        regionalTiming:regionalClock,regionalWorkload:summarizeSabySweepAttempts(attempted,state.full_card_attempts),
        ...(retryScheduling?{retryScheduling:summarizeSabyRetryScheduling(retryScheduling)}:{}),
        combinedDetailVisits:Object.keys(state.combined_detail_attempts).length,
        ...(fullCard?{fullCardVisits:Object.keys(state.full_card_attempts).length,
          legacyAttempts:attempted.size-Object.keys(state.full_card_attempts).length,
          retryPending:planned.filter(e=>any(needs(e,"retry"))&&!attempted.has("retry:"+sabyInn(e.row["ИНН"]))).length,
          retrySkippedScopedEmpty:Object.keys(scopedEmpty).length,
          retrySkippedInputReview:Object.keys(inputReviews).length,
          xlsxContactRetryProofs:Object.keys(contactRetryProofs).length,
          retryFleetAvailabilityDeferred:availabilityRetry?planned.filter(e=>{
            const id=sabyInn(e.row["ИНН"]);
            return !attempted.has("retry:"+id)&&gaps.get(e).trucks&&
              Boolean(sabyFleetRetryAvailability(e.row,{...state,attempted},{registryClear:fleetRetryClear.has(id)}));
          }).length:0,
          retryContactSectionsAvoided:ownerRebuild?planned.filter(e=>{
            const id=sabyInn(e.row["ИНН"]);
            return !attempted.has("retry:"+id)&&fullCardNeeds(gaps.get(e),"retry",fullCounts.get(id)).contacts&&
              !applySabyContactRetryProof(e.row,{contacts:true},{...state,attempted},contactRetryProofs[id]).contacts;
          }).length:0}:{}),
        fleetCoverage:sabyFleetCoverage(result,all,gaps),
        phoneCoverage:contactPhoneCoverage(result)},
      completedInns:done,deferredInns:settings.enabled?deferred:[],
      skippedLegalCessationInns:skipped,
      attemptedInns:[...visited].filter(id=>deferred.includes(id)),
      passState:stateSnapshot(regionalClock)
    };
  };
  const save=async()=>{
    const out=snapshot(),start=performance.now();
    await persistCheckpoint("saby",{completed_stage:9,stage11_completed:true,final_result:result,
      saby_completed_inns:out.completedInns,saby_deferred_inns:out.deferredInns,
      saby_attempted_inns:out.attemptedInns,
      saby_skipped_legal_cessation_inns:out.skippedLegalCessationInns,
      saby_pass_state:out.passState,saby_stats:out.stats});
    sabyAddTiming(state.timing,"checkpoint_ms",performance.now()-start);
    return out;
  };
  // Reconcile immutable local data BEFORE opening Chromium, and once
  // more after recovery of a previously acknowledged receipt. Read
  // only the current sweep, never borrow another sweep's unverified
  // owner or old file. The regional attempt keys remain untouched.
  const replayLocalReceipts=async()=>{
    if(!localReplay)return;
    const began=performance.now();
    const local=await readSabyStage12LocalReceipts({
      directory:path.resolve(env.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports"),
      account:env.SABY_LOGIN,sweepId:state.xlsx_pipeline_id});
    if(!local)return;
    const pendingRegistryRows=[];
    const checkpointReplay=async()=>{
      await save();
      if(registryEnabled)for(const row of pendingRegistryRows){
        try{saveSabyRegistryRow(env,row,{sweepId:state.xlsx_pipeline_id,region:navigationRegion});}
        catch{console.info("[SABY_COMPANY_REGISTRY_WRITE] "+JSON.stringify({status:"unavailable",inn:sabyInn(row["ИНН"])}));}
      }
      pendingRegistryRows.length=0;
    };
    const allowed=new Set(state.planned_inns),summary={applied:0,already_applied:0,
      owner_conflict:0,different_workbook:0,ignored:0};
    for(const ticket of local.items()){
      abort();
      if(ticket.state!=="parsed"||ticket.file_source)continue;
      const entry=byInn.get(ticket.owner.inn);
      if(!entry||!allowed.has(ticket.owner.inn)||ceased.has(entry)){summary.ignored++;continue;}
      const disposition=sabyLocalReceiptDisposition(entry.row,ticket);
      if(disposition!=="local_import"){summary[disposition]++;continue;}
      const cached=await local.cached(ticket.owner.inn);
      if(!cached)throw Error("SABY_STAGE12_LOCAL_RECEIPT_MISSING");
      const {record,preserveVerifiedAt}=planSabyLocalReceiptImport({...cached,row:entry.row,
        transport:entry.transport,phoneOwners:ownerMap});
      if(!record)throw Error("SABY_STAGE12_LOCAL_PLAN_CHANGED");
      const beforePhones=parsePhoneEntries(entry.row["Телефон"]).map(x=>x.phone);
      phoneClaims.observe(entry.row,record);
      const applied=applySabyEnrichment(entry.row,record,{phoneOwners:ownerMap,transport:entry.transport});
      if(applied.status!=="ok")throw Error("SABY_STAGE12_LOCAL_IMPORT_OWNER");
      if(preserveVerifiedAt)entry.row.__evidence.saby.verified_at=preserveVerifiedAt;
      refreshClaims(phoneClaims.reconcile(entry.row,beforePhones));
      gaps.set(entry,workGaps(entry));
      for(const [stat,flag] of [["phonesAdded","phoneAdded"],["emailsAdded","emailAdded"],
        ["transportsAdded","transportAdded"],["revenuesAdded","revenueAdded"],["employeesAdded","employeesAdded"]])
        if(applied[flag])state.stats[stat]++;
      summary.applied++;state.xlsx_local_imports++;
      if(registryEnabled)pendingRegistryRows.push(entry.row);
      // Bounded local-only checkpoint groups, independent of browser
      // visit timing. Crash before checkpoint just replays the same
      // immutable file; no new Save or UI attempt is needed.
      if(summary.applied%8===0){await checkpointReplay();reclaim();}
    }
    if(summary.applied%8!==0)await checkpointReplay();
    console.info("[SABY_STAGE12_LOCAL_REPLAY] "+JSON.stringify({...summary,
      elapsed_ms:Math.round(performance.now()-began),new_saves:0,browser_visits:0}));
  };
  if(!settings.enabled)return snapshot(true);
  abort();
  // Save the migrated cursor BEFORE acquiring Chromium. A memory pause
  // or crash after this boundary cannot migrate it again or erase attempts.
  if(fullCard&&validSabyPassCursor(passState)&&passState.strategy!==SABY_FULL_CARD_STRATEGY)
    console.info("[SABY_FULL_CARD_MIGRATED] "+JSON.stringify(state.full_card_migration));
  // Save before waiting for RAM so a competing Saby job can yield safely.
  await save();
  await replayLocalReceipts();
  // Reuse earlier research reports before opening Chromium. This is a
  // separate opt-in from navigation and is disabled in the pinned
  // acceptance run. Same-sweep receipt recovery always has priority.
  if(registryEnabled&&(localReplay||!validSabyPassCursor(passState))&&
    sabyRegistryReceiptMaxAgeDays(env)&&state.phase_index<PHASES.length){
    const began=performance.now(),summary={checked:0,applied:0,no_receipt:0,not_needed:0,
      owner_conflict:0,history_conflict:0,receipt_conflict:0,historical_unavailable:0};
    let reader;
    try{reader=createSabyRegistryReceiptReplay({env,sweepId:state.xlsx_pipeline_id,phoneOwners:ownerMap});}
    catch{summary.historical_unavailable++;}
    if(reader){
      try{
        for(const entry of planned){
          abort();
          if(ceased.has(entry)||!any(gaps.get(entry)))continue;
          summary.checked++;
          const p=await reader.plan(entry,gaps.get(entry));
          if(p.disposition!=="replay"){summary[p.disposition]++;continue;}
          const beforePhones=parsePhoneEntries(entry.row["Телефон"]).map(x=>x.phone);
          // Register original claims, while applying only the globally
          // undisputed missing fields. Existing regional retractions
          // remain in force across all later live visits.
          phoneClaims.observe(entry.row,p.claimsRecord);
          const applied=applySabyEnrichment(entry.row,p.record,{phoneOwners:ownerMap,transport:entry.transport});
          if(applied.status!=="ok")throw Error("SABY_REGISTRY_RECEIPT_APPLICATION");
          refreshClaims(phoneClaims.reconcile(entry.row,beforePhones));
          gaps.set(entry,workGaps(entry));
          for(const [stat,flag] of [["phonesAdded","phoneAdded"],["emailsAdded","emailAdded"],
            ["transportsAdded","transportAdded"],["revenuesAdded","revenueAdded"],["employeesAdded","employeesAdded"]])
            if(applied[flag])state.stats[stat]++;
          summary.applied++;state.xlsx_registry_receipt_imports++;
          if(summary.applied%8===0){await save();reclaim();}
        }
        if(summary.applied%8!==0)await save();
      }finally{reader.close();}
    }
    console.info("[SABY_COMPANY_REGISTRY_RECEIPT_REPLAY] "+JSON.stringify({...summary,
      elapsed_ms:Math.round(performance.now()-began),new_saves:0,browser_visits:0}));
  }
  // One application path for both the offline preflight and the row
  // which has just acquired independent KPP proof on its first card.
  const applyBulkFields=(entry,p)=>{
    const before=parsePhoneEntries(entry.row["Телефон"]).map(x=>x.phone);
    const applied=applySabyRegistryBulkPlan(entry.row,p);
    if(!applied)return null;
    phoneClaims.observeBulk(entry.row);
    refreshClaims(phoneClaims.reconcile(entry.row,before));
    gaps.set(entry,workGaps(entry));
    for(const [stat,flag] of [["phonesAdded","phoneAdded"],["emailsAdded","emailAdded"],["employeesAdded","employeesAdded"]])
      if(applied[flag])state.stats[stat]++;
    state.xlsx_registry_bulk_imports++;
    return applied;
  };
  // Bulk lists can fill only missing general fields. Run after original
  // receipts so a historical verified dated financial fact has priority.
  // Keep the entire cursor and all fleet gaps independent of bulk data.
  const replayRegistryBulk=async()=>{
    if(!registryEnabled||state.phase_index>=PHASES.length)return;
    const began=performance.now(),summary={checked:0,applied:0,phones:0,emails:0,employees:0,external_retractions:0,skips:{}};
    let reader;
    try{reader=createSabyRegistryBulkReader(env);}
    catch{summary.skips.policy_unavailable=1;}
    if(reader){
      try{
        for(const entry of entries){
          abort();
          for(const p of reader.conflicts(entry.row))phoneClaims.blockBulkPhone(entry.row,p);
        }
        const conflicts=phoneClaims.reconcile(null,[]);
        refreshClaims(conflicts);summary.external_retractions=conflicts.retracted;
        if(conflicts.retracted)await save();
        for(const entry of planned){
          abort();
          if(ceased.has(entry)||!any(gaps.get(entry)))continue;
          summary.checked++;
          const p=reader.plan(entry.row,ownerMap);
          if(p.disposition!=="apply"){
            summary.skips[p.disposition]=(summary.skips[p.disposition]||0)+1;continue;
          }
          const applied=applyBulkFields(entry,p);
          if(!applied)continue;
          summary.phones+=Number(applied.phoneAdded);
          summary.emails+=Number(applied.emailAdded);
          summary.employees+=Number(applied.employeesAdded);
          summary.applied++;
          if(summary.applied%8===0){await save();reclaim();}
        }
        if(summary.applied%8!==0)await save();
      }finally{reader.close();}
      console.info("[SABY_COMPANY_REGISTRY_BULK_REPLAY] "+JSON.stringify({...summary,
        elapsed_ms:Math.round(performance.now()-began),new_saves:0,browser_visits:0}));
    }
  };
  await replayRegistryBulk();
  // A cooperative memory pause can occur while persisting the exact
  // first-pass boundary. The resumed acceptance must return that
  // already-completed boundary, not open another browser or start retry.
  if(acceptanceFirstPass&&state.phase_index===1){
    acceptanceLimited=true;
    console.info("[SABY_OWNER_ACCEPTANCE_BOUNDARY] "+JSON.stringify({
      phase_index:state.phase_index,attempted:attempted.size,
      planned:state.planned_inns.length,new_retry_visits:false}));
    await save();return snapshot(true);
  }
  // For a new sweep only, original receipt/bulk imports may satisfy
  // every planned section before the first browser acquisition. A resumed
  // sweep still goes through its existing account receipt-recovery gate.
  const localOnly=registryEnabled&&!validSabyPassCursor(passState)&&
    (state.xlsx_registry_receipt_imports>0||state.xlsx_registry_bulk_imports>0)&&
    planned.every(e=>ceased.has(e)||!any(gaps.get(e)));
  // Skip entirely completed/empty plans without opening Chromium.
  if(!planned.length||state.phase_index===PHASES.length||localOnly){
    state.phase_index=PHASES.length;
    await save();return snapshot(true);
  }
  const circuit=Error("SABY_SECTION_CIRCUIT");
  const log=(event,payload)=>console.info("["+event+"] "+JSON.stringify(payload));
  // Only a new invocation may revisit the previous baseline failure.
  // Browser recycling inside this invocation cannot trigger a new attempt.
  let resumeCatalog=registryEnabled&&nativeEnabled&&sabyCatalogAutoPolicy(env)&&
    catalogResumePlan(env,state,navigationRegion);
  const runSession=async ctx=>{
    const {page,settings:browserSettings}=ctx;
    let visits=0;
    // The automatic preflight is independently gated, and runs before
    // the individual receipt engine acquires any card/owner lane.
    // No additional account login, company attempt or paid request.
    const restorePending=catalogRestorePending(env);
    const resume=resumeCatalog;
    resumeCatalog=null;
    const shouldAcquire=registryEnabled&&nativeEnabled&&(!state.xlsx_catalog_acquisition||resume)&&Boolean(sabyCatalogAutoPolicy(env));
    if(restorePending||shouldAcquire){
      if(!ctx.context)throw Error("SABY_CATALOG_RESTORE_REQUIRED");
      abort();
      const phase=PHASES[state.phase_index];
      const targets=planned.filter(e=>!attempted.has(phase+":"+sabyInn(e.row["ИНН"]))&&!ceased.has(e)&&(needs(e,phase).contacts||needs(e,phase).financials));
      const began=performance.now();
      if(resume==="baseline_retry"){
        state.xlsx_catalog_acquisition.baseline_retry=true;
        await save();
      }
      if(resume)log("SABY_CATALOG_RESUME",{mode:resume,targets:targets.length});
      const catalog=await acquireRegionalCatalog({context:ctx.context,page,env,region:navigationRegion,
        recoverOnly:resume==="recover_only",
        cycleId:state.xlsx_pipeline_id,entries:targets,signal,restoreOnly:!shouldAcquire,
        emit:x=>log("SABY_CATALOG_AUTO_BATCH",x)});
      abort();
      // Reconcile fresh sources and competing phone claims using the
      // same accepted provenance path as the original offline replay.
      await replayRegistryBulk();
      refreshFleetRetryClear();
      if(shouldAcquire){
        state.xlsx_catalog_acquisition={version:1,finished:true,...catalog,...(resume==="baseline_retry"?{baseline_retry:true}:{}),elapsed_ms:Math.round(performance.now()-began)};
        log("SABY_CATALOG_AUTO_COMPLETE",state.xlsx_catalog_acquisition);
      }else log("SABY_CATALOG_AUTO_RESTORED",catalog);
      await save();
    }
    const pipeline=nativeEnabled?await createExcelSession({...ctx,env,sweepId:state.xlsx_pipeline_id,signal,
      phoneOwners:ownerMap,collectCard:collectSections,recoveryAttempted,baselineState,
      onEvent:e=>{
        const m=state.xlsx_metrics;
        const key={stage12_export_in_flight:"acknowledged",stage12_export_parsed:"parsed",
          stage12_export_rejected:"rejected",stage12_export_cache_hit:"cacheHits",stage12_visible_fleet:"visibleCards",
          stage12_card_fallback:"cardFallbacks",stage12_pre_save_deferred:"preSaveDeferrals",
          stage12_lookup_overlapped:"overlappedLookups",stage12_lookup_reused:"reusedLookups",
          stage12_export_recovered:"recoveredReceipts",stage12_recovery_blocked:"blockedRecoveries"}[e.stage];
        if(key)m[key]++;
        if(e.stage==="stage12_xlsx_session"){m.sessions++;if(!e.exports_enabled)m.blockedSessions++;}
        if(e.stage==="stage12_export_in_flight")m.maxInFlight=Math.max(m.maxInFlight,Number(e.active)||0);
        log("SABY_STAGE12_XLSX",e);
      }}):null;
    try{
    if(pipeline?.authenticated===false)throw new SabyBrowserSessionLost("authentication_unavailable");
    requireSabyBrowserSession(page,ctx.context);
    await replayLocalReceipts();
    if(pipeline?.exportsEnabled===false){
      if(pipeline.recoveryRotation===true)return "rotate";
      log("SABY_STAGE12_XLSX_BLOCKED",{reason:"account_export_journal_not_ready",
        attempted:attempted.size,new_save:false,card_only_pass:false});
      return "xlsx_blocked";
    }
    for(;state.phase_index<PHASES.length;){
      if(acceptanceFirstPass&&state.phase_index>0){
        acceptanceLimited=true;
        log("SABY_OWNER_ACCEPTANCE_BOUNDARY",{phase_index:state.phase_index,attempted:attempted.size,
          planned:state.planned_inns.length,new_retry_visits:false});
        return "acceptance_limit";
      }
      const phase=PHASES[state.phase_index];
      const visitedBefore=new Set([...attempted].map(key=>key.split(":")[1]));
      const taskKey=e=>phase+":"+sabyInn(e.row["ИНН"]);
      const pendingTasks=planned.filter(e=>any(needs(e,phase))&&!attempted.has(taskKey(e)));
      if(ownerRebuild){
        const pendingKeys=new Set(pendingTasks.map(taskKey));
        for(const key of Object.keys(state.xlsx_owner_deferrals)){
          if(key.startsWith(phase+":")&&!pendingKeys.has(key))delete state.xlsx_owner_deferrals[key];
        }
      }
      const held=e=>ownerRebuild&&(ownerDeferralsThisRun.get(taskKey(e))||0)>=maxOwnerDeferrals;
      const tasks=pendingTasks.filter(e=>!held(e)).sort((a,b)=>{
          // A transiently failed owner moves behind fresh work after
          // safe context closure. Keep phone priority within each
          // recovery cohort, not ahead of every healthy company.
          if(ownerRebuild){
            const recoveryOrder=(ownerDeferralsThisRun.get(taskKey(a))||0)-(ownerDeferralsThisRun.get(taskKey(b))||0);
            if(recoveryOrder)return recoveryOrder;
          }
          // In a migrated full pass, repeatedly failed companies from
          // old contact passes must not exhaust the first-phone cohort
          // before genuinely new companies have a chance. Keep missing
          // phones ahead of known phones, then fresh before historical
          // repeats within the same cohort. All frozen attempts survive.
          if(fullCard&&phase==="full"){
            const hasPhone=e=>parsePhoneEntries(e.row["Телефон"]).length>0;
            const phoneOrder=Number(hasPhone(a))-Number(hasPhone(b));
            if(phoneOrder)return phoneOrder;
            const freshOrder=Number(visitedBefore.has(sabyInn(a.row["ИНН"])))-
              Number(visitedBefore.has(sabyInn(b.row["ИНН"])));
            if(freshOrder)return freshOrder;
          }
          return contactResearchPriority(b.row)-contactResearchPriority(a.row);
        });
      phaseDone=[...attempted].filter(key=>key.startsWith(phase+":")).length;
      phaseTotal=phaseDone+pendingTasks.length;
      log("SABY_SECTION_PLAN",{phase,scheduled:phaseTotal,visited:phaseDone});
      await onProgress(snapshot().stats);
      const commitVisit=async(entry,sections,key,record,error,visitMs)=>{
        const {row,transport}=entry,inn=sabyInn(row["ИНН"]);
        abort();
        if(isSabyBrowserSessionLost(error))throw error;
        // A verified different branch must not silently overwrite
        // earlier exact-INN/KPP bulk facts on this research row.
        if(!error&&sabyBulkOwnerConflict(row,record?.identity)){
          error=new SabyReview("Saby: bulk owner KPP conflict",{scope:"company",code:"card_changed"});
        }
        if(error||!record)requireSabyBrowserSession(page,ctx.context);
        if(phase==="retry")observeRetryScheduling(entry,sections,false);
        let visitTiming=record?{timing:record.timing}:{timing:error?.sabyTiming};
        recordSabyVisitTiming(state.timing,visitTiming,visitMs);
        let appliedOk=false;
        if(error){
          state.stats.review++;
          if(error instanceof SabyReview&&error.scope==="company"){
            state.stats.companyReviews++;consecutive=0;
          }else{
            state.stats.systemicErrors++;consecutive++;
          }
          // Do not log raw browser errors or private page contents.
          log("SABY_SECTION_REVIEW",{inn,phase,scope:consecutive?"systemic":"company",
            code:error instanceof SabyReview?error.code:"unexpected_error",
            ...(error instanceof SabyReview&&error.inputIssue?{reason:error.inputIssue}:{})});
        }else{
          const relevant=(sections.contacts&&record?.contacts?.status==="collected")||
            (sections.trucks&&(record?.trucks?.status==="verified"||
              (allVehicleCategories&&Boolean(verifiedSabyVehicleFleet(record?.vehicle_fleet)||
                verifiedSabyVehiclePartial(record?.vehicle_fleet_partial)||normalizeSabyWorkbookFleet(record?.workbook_fleet)))))||
            (sections.financials&&Boolean(validSabyFinancialEvidence(record?.financials)));
          // Save a valid navigation hint even when all requested widgets
          // were absent. The next visit still freshly verifies the card.
          // Navigation hints do not change any pass cursor, required
          // section, attempt budget or completion evidence. Legacy
          // in-flight sweeps can safely reuse them too.
          const ownershipLost=!relevant&&lostAllRequestedSabySections(record,sections);
          if(!ownershipLost)rememberSabyNavigationHint(row,record);
          const beforePhones=phoneClaims?parsePhoneEntries(row["Телефон"]).map(x=>x.phone):null;
          if(relevant)phoneClaims?.observe(row,record);
          const applied=relevant?applySabyEnrichment(row,record,{phoneOwners:ownerMap,transport}):null;
          if(applied?.status==="ok"&&phoneClaims)refreshClaims(phoneClaims.reconcile(row,beforePhones));
          // The bulk list did not prove KPP for this previously unknown
          // target. A fresh scoped card proof now permits missing-field
          // supplementation without any second browser operation.
          if(registryEnabled&&!ownershipLost&&record?.identity?.verified===true&&
            !row.__evidence?.saby_registry_bulk){
            let reader;
            try{reader=createSabyRegistryBulkReader(env);}
            catch{/* optional accelerator; keep live outcome */}
            if(reader){
              try{
                const p=reader.plan(row,ownerMap);
                if(p.disposition==="apply"){
                  const b=applyBulkFields(entry,p);
                  if(b)log("SABY_COMPANY_REGISTRY_BULK_AFTER_CARD",{inn,phase,
                    phones:b.phoneAdded,emails:b.emailAdded,employees:b.employeesAdded,new_saves:0});
                }
              }finally{reader.close();}
            }
          }
          gaps.set(entry,workGaps(entry));
          // A navigation/identity failure or an unentered section must
          // not consume its separate full attempt. The browser explicitly
          // attests which reads started on the still-verified same card.
          if(combineRetry&&sections.combinedDetails&&record?.identity?.verified===true&&
             sabyInn(record.identity.inn)===inn&&sabyNameMatches(row["Организация"],record.identity.name)&&
             isSabyProfileUrl(record.source_url)&&applied?.status!=="review"&&
             !(record.errors||[]).some(x=>/card_changed/.test(String(x)))){
            const attemptedDetails=record.full_detail_attempts;
            const trucks=sections.trucks===true&&attemptedDetails?.trucks===true;
            const financials=sections.financials===true&&attemptedDetails?.financials===true;
            if(trucks||financials)state.combined_detail_attempts[inn]={trucks,financials};
          }
          if(applied?.status==="ok"){
            appliedOk=true;
            if(sections.quickDetails){
              if(applied.revenueAdded||applied.employeesAdded)state.timing.quick_finance_filled++;
              if(sections.trucks&&(allVehicleCategories?applied.verifiedVehicles!==undefined&&!gaps.get(entry).trucks:
                record.trucks?.status==="verified"&&applied.verifiedTrucks!==null))
                state.timing.quick_fleet_completed++;
            }
            state.stats.verified++;
            verifiedInns.add(inn);
            for(const [stat,flag] of [["phonesAdded","phoneAdded"],["emailsAdded","emailAdded"],
              ["transportsAdded","transportAdded"],["revenuesAdded","revenueAdded"],["employeesAdded","employeesAdded"]])
              if(applied[flag])state.stats[stat]++;
            // A carried, previously verified fleet is not a new observation.
            if(sections.trucks){
              if(allVehicleCategories&&verifiedSabyVehicleFleet(record.vehicle_fleet)&&applied.verifiedVehicles!==undefined)
                state.stats.vehiclesVerified+=applied.verifiedVehicles;
              else if(!allVehicleCategories&&record.trucks?.status==="verified"&&applied.verifiedTrucks!==null)
                state.stats.vehiclesVerified+=applied.verifiedTrucks;
            }
            if(fullCard?any(gaps.get(entry)):any(needs(entry,phase)))state.stats.partialResults++;
          }else{
            state.stats.review++;
            if(ownershipLost){
              state.stats.systemicErrors++;
              log("SABY_SECTION_REVIEW",{inn,phase,scope:"systemic",code:"card_changed_all_requested"});
            }else{
              state.stats.companyReviews++;
              // Every increment has a matching event, even when the
              // browser succeeded and no enrichment could be accepted.
              const code=!relevant?"no_usable_requested_fields":
                applied?.reason==="identity_mismatch"?"enrichment_identity_mismatch":"enrichment_not_applied";
              log("SABY_SECTION_REVIEW",{inn,phase,scope:"company",code,
                contacts_requested:!!sections.contacts,fleet_requested:!!sections.trucks,
                financials_requested:!!sections.financials,owner_verified:record?.identity?.verified===true});
            }
          }
          // Separate full fleet outcomes from contact-only/quick visits.
          // Emit fixed categories, not raw Playwright errors or page data.
          if(sections.trucks&&!sections.quickDetails){
            const completeFleet=!gaps.get(entry).trucks;
            const reportedOnly=completeFleet&&gaps.get(entry).reportedFleetCount!==undefined&&gaps.get(entry).fleetCount===null;
            const status=reportedOnly?"reported_xlsx":completeFleet?"verified":
              ["missing","review"].includes(record?.trucks?.status)?record.trucks.status:"unknown";
            const code=(record?.errors||[]).map(String).find(x=>
              /^trucks: (?:fleet_heading_missing|truck_preview_missing|truck_preview_ambiguous|truck_count_invalid|vehicle_rows_incomplete|contact_overlay_not_closed|fleet_interaction_failed|card_changed|provider_section_unavailable_deferred)$/.test(x));
            log("SABY_FLEET_OUTCOME",{inn,phase,status,
              reason:reportedOnly?"source_rows_collected":completeFleet?"verified":code?code.slice(8):
                status==="missing"?"section_missing":applied?.status==="review"?"identity_mismatch":"unresolved"});
          }
          consecutive=ownershipLost?consecutive+1:0;
        }
        // Persist even an unsuccessful attempted task, but keep its data
        // gaps unresolved. Another pass may retry it at most once.
        if(fullCard){
          commitFullCardVisit(state,fullCounts,key,sections);
          if(phase==="full"&&error instanceof SabyReview&&error.scope==="company"&&error.inputIssue){
            const proof={kind:"saby_input_review_v1",name:String(row["Организация"]||"").trim(),reason:error.inputIssue};
            if(matchingSabyInputIssue(row,proof))inputReviews[inn]=proof;
          }
          if(phase==="full"&&error instanceof SabyReview&&error.scopedEmptyVerified===true&&
             error.code==="search_confirmed_empty"&&error.scope==="company")
            scopedEmpty[inn]={kind:"scoped_exact_query_empty_v1",name:String(row["Организация"]||"").trim()};
        }
        attempted.add(key);phaseDone++;visits++;
        if(ownerRebuild&&phase==="full"&&!error&&sections.contacts&&record?.contact_retry_proof){
          const proof=sabyContactRetryProof(row,{...state,attempted},record.contact_retry_proof);
          if(proof){
            contactRetryProofs[inn]=structuredClone(proof);
            log("SABY_CONTACT_RETRY_EVIDENCE",{inn,phones:proof.fields.phones,emails:proof.fields.emails,
              coverage_changed:false});
          }
        }
        if(ownerRebuild){
          delete state.xlsx_owner_deferrals[key];ownerDeferralsThisRun.delete(key);
          ownerDeferredStreak=0;
        }
        // Drop the last browser record before the GC/snapshot boundary.
        const safeTimings=restoreSabyTiming();
        recordSabyVisitTiming(safeTimings,visitTiming,visitMs);
        record=undefined;error=undefined;visitTiming=undefined;
        if(attempted.size%gcEvery===0)reclaim();
        const checkpointStart=performance.now();
        const saved=await save();
        const checkpointMs=Math.round(performance.now()-checkpointStart);
        // The regional checkpoint is durable FIRST. Registry failure
        // never spends an extra attempt or rolls back accepted evidence.
        if(registryEnabled){
          const began=performance.now();
          try{
            const r=saveSabyRegistryRow(env,row,{sweepId:state.xlsx_pipeline_id,region:navigationRegion});
            if(r)log("SABY_COMPANY_REGISTRY_WRITE",{status:r.already_imported?"already_imported":"stored",inn,elapsed_ms:Math.round(performance.now()-began)});
          }catch{log("SABY_COMPANY_REGISTRY_WRITE",{status:"unavailable",inn});}
        }
        log("SABY_SECTION_TIMING",{inn,phase,quick:sections.quickDetails===true,
          combined_details:sections.combinedDetails===true,full_card:sections.fullCard===true,
          contacts:sections.contacts,financials:sections.financials,trucks:sections.trucks,
          ...safeTimings,checkpoint_ms:checkpointMs});
        await onProgress({...saved.stats,company:row["Организация"]});
        return appliedOk;
      };
      if(pipeline){
        let index=0;
        while(index<tasks.length){
          abort();
          if(visits>=sessionLimit)return "rotate";
          const batch=[];
          const rolling=typeof pipeline.collectWindow==="function";
          while(index<tasks.length&&batch.length<Math.min(rolling?sessionLimit:2,sessionLimit-visits)){
            const entry=tasks[index++],inn=sabyInn(entry.row["ИНН"]),sections=needs(entry,phase),key=phase+":"+inn;
            if(!attempted.has(key)&&any(sections))batch.push({entry,row:entry.row,inn,key,sections});
          }
          if(!batch.length)continue;
          state.xlsx_metrics.batches++;
          if(rolling){
            const delivered=new Set(),byKey=new Map(batch.map(t=>[t.key,t]));
            const report=await pipeline.collectWindow(batch,{
              refreshTask:t=>{const sections=needs(t.entry,phase);return !attempted.has(t.key)&&any(sections)?{...t,sections}:null;},
              shouldStop:()=>consecutive>=settings.consecutiveErrors,
              onOutcome:async(x,t)=>{
                if(!byKey.has(t.key)||x.key!==t.key||delivered.has(t.key)||!Number.isFinite(x.elapsed_ms)||x.elapsed_ms<0)
                  throw Error("SABY_STAGE12_XLSX_WINDOW_RESULT");
                await commitVisit(t.entry,t.sections,t.key,x.record,x.error,x.elapsed_ms);delivered.add(t.key);
              }});
            if(!report||!Array.isArray(report.outcomes)||report.outcomes.length!==delivered.size||
              report.outcomes.some(x=>!delivered.has(x.key)||x.delivered!==true)||
              (!report.rotate&&!report.stoppedByPolicy&&consecutive<settings.consecutiveErrors&&report.unprocessed?.length))
              throw Error("SABY_STAGE12_XLSX_WINDOW_RESULT");
            if(ownerRebuild&&report.deferredTasks?.length){
              if(!Array.isArray(report.deferredTasks)||report.deferredTasks.length!==1||
                report.rotate!==true||report.recoveryRotation!==true)
                throw Error("SABY_STAGE12_OWNER_DEFERRED_RESULT");
              for(const d of report.deferredTasks){
                if(!byKey.has(d.key)||delivered.has(d.key)||!report.unprocessed?.includes(d.key)||
                  !ownerDeferredOperations.has(d.operation)||attempted.has(d.key))
                  throw Error("SABY_STAGE12_OWNER_DEFERRED_RESULT");
                const prior=state.xlsx_owner_deferrals[d.key]?.count||0,n=(ownerDeferralsThisRun.get(d.key)||0)+1;
                if(!Number.isSafeInteger(prior+1)||n>maxOwnerDeferrals)
                  throw Error("SABY_STAGE12_OWNER_DEFERRAL_BUDGET");
                state.xlsx_owner_deferrals[d.key]={count:prior+1,operation:d.operation};
                ownerDeferralsThisRun.set(d.key,n);ownerDeferredStreak++;
                log("SABY_STAGE12_OWNER_QUEUE_DEFERRED",{key:d.key,operation:d.operation,
                  invocation_deferrals:n,consecutive:ownerDeferredStreak,visit_consumed:false});
              }
              await save();
              // A service-wide failure cannot rotate once per owner.
              // Stop after the configured bounded consecutive errors.
              if(ownerDeferredStreak>=settings.consecutiveErrors)return "owner_deferred";
              return "rotate";
            }
            if(report.recoveryRotation===true&&report.rotate===true&&!delivered.size)return "rotate";
            if(report.stoppedByPolicy||consecutive>=settings.consecutiveErrors||!delivered.size&&report.unprocessed?.length)throw circuit;
            if(report.rotate)return "rotate";
            continue;
          }
          const report=await pipeline.collectBatch(batch);
          if(!report||!Array.isArray(report.outcomes)||new Set(report.outcomes.map(x=>x.key)).size!==report.outcomes.length||
            report.outcomes.some(x=>!batch.some(t=>t.key===x.key)||!Number.isFinite(x.elapsed_ms)||x.elapsed_ms<0)||
            !report.rotate&&report.outcomes.length!==batch.length)throw Error("SABY_STAGE12_XLSX_BATCH_RESULT");
          // Only returned outcomes consume a durable attempt. Parsed
          // observations survive pause/rotation in the account journal.
          const outcomes=new Map(report.outcomes.map(x=>[x.key,x]));
          for(const t of batch){
            const x=outcomes.get(t.key);if(!x)continue;
            await commitVisit(t.entry,t.sections,t.key,x.record,x.error,x.elapsed_ms);
          }
          if(consecutive>=settings.consecutiveErrors||!report.outcomes.length)throw circuit;
          if(report.rotate)return "rotate";
        }
      }else for(const entry of tasks){
        abort();
        const {row}=entry,inn=sabyInn(row["ИНН"]),sections=needs(entry,phase),key=phase+":"+inn;
        if(attempted.has(key)||!any(sections))continue;
        if(visits>=sessionLimit)return "rotate";
        let record,error;const visitStart=performance.now();
        try{record=await collectSections(page,row,browserSettings,sections);}
        catch(e){if(isMemoryPause(e)||signal?.aborted||e?.message==="JOB_CANCELLED")throw e;error=e;}
        const visitMs=Math.round(performance.now()-visitStart);
        const appliedOk=await commitVisit(entry,sections,key,record,error,visitMs);
        if(consecutive>=settings.consecutiveErrors)throw circuit;
        if(phaseDone<phaseTotal&&visits<sessionLimit){
          const delayMs=pacing.next({success:appliedOk,systemic:consecutive>0,elapsedMs:visitMs});
          const start=performance.now();
          await sleep(delayMs,undefined,{signal:signal??undefined});
          sabyAddTiming(state.timing,"delay_ms",performance.now()-start);
        }
      }
      // Exhausted transient budgets stay pending. Do not advance to
      // the next pass or claim the region complete while held tasks
      // still need this phase. A later invocation can recover them.
      if(ownerRebuild&&pendingTasks.some(e=>held(e)&&any(needs(e,phase))&&!attempted.has(taskKey(e)))){
        log("SABY_STAGE12_OWNER_QUEUE_HELD",{phase,held:pendingTasks.filter(e=>held(e)&&any(needs(e,phase))&&!attempted.has(taskKey(e))).length});
        return "owner_deferred";
      }
      if(phase==="retry"&&retryScheduling)for(const e of planned){
        const id=sabyInn(e.row["ИНН"]),sections=needs(e,phase);
        if(!attempted.has(taskKey(e))&&!any(sections)&&!Object.hasOwn(retryScheduling.items,id))
          observeRetryScheduling(e,sections,true);
      }
      state.phase_index++;
      await save();
    }
    }finally{await pipeline?.close();}
  };
  try{
    // Do not reopen a persistent Chromium profile that has already
    // been closed by a native download session. A separate clean profile
    // is authenticated normally for each process, including rotations.
    // The durable receipt store and in-memory settled history are NOT
    // tied to Chromium profile files. Existing user profile is untouched.
    const freshProfile=nativeEnabled&&String(env.SABY_STAGE12_XLSX_PROFILE_MODE??"isolated")!=="existing";
    if(acquireSabyBrowser){
      const start=performance.now();releaseBrowser=await acquireSabyBrowser();
      sabyAddTiming(state.timing,"admission_ms",performance.now()-start);
    }
    while(true){
      abort();
      let callbackError;
      let sessionOutcome;
      if(freshProfile){
        if(isolatedProfile)await fs.rm(isolatedProfile,{recursive:true,force:true});
        isolatedProfile=await fs.mkdtemp(path.join(os.tmpdir(),"rr-saby-stage12-xlsx-"));
        log("SABY_STAGE12_FRESH_PROFILE",{rotation:rotations,reconnect:restarts});
      }
      try{
        const openStart=performance.now();
        let closeStart=null;
        await sessionRunner(async ctx=>{
          sabyAddTiming(state.timing,"session_open_ms",performance.now()-openStart);
          try{sessionOutcome=await runSession(ctx);}
          catch(e){callbackError=e;throw e;}
          finally{closeStart=performance.now();}
        },{env:nativeEnabled&&isolatedProfile?{...env,SABY_PROFILE_DIR:isolatedProfile}:env,
          ...(nativeEnabled?{acceptDownloads:true}:{})});
        if(closeStart!==null)sabyAddTiming(state.timing,"session_close_ms",performance.now()-closeStart);
      }catch(e){
        if(isMemoryPause(e)||signal?.aborted||e?.message==="JOB_CANCELLED")throw e;
        // A checkpoint/storage/programming failure must never be treated
        // as a browser reconnect and silently replay successful work.
        if(callbackError&&callbackError!==circuit&&!isSabyBrowserSessionLost(callbackError))throw callbackError;
        circuitOpen=e===circuit;
        browserError=circuitOpen?"":"SABY_BROWSER_UNAVAILABLE";
        if(isSabyBrowserSessionLost(e))log("SABY_STAGE12_SESSION_LOST",{reason:e.reason,attempted:attempted.size});
        if(restarts===maxRestarts)break;
        restarts++;
        consecutive=0;
        reclaim();
        log("SABY_SECTION_RECONNECT",{attempt:restarts,reason:circuitOpen?"systemic":"browser"});
        await save();
        await recoveryWait(restarts===1?5000:15000);
        if(releaseBrowser?.beforeReopen){
          const start=performance.now();await releaseBrowser.beforeReopen();
          sabyAddTiming(state.timing,"admission_ms",performance.now()-start);
        }
        continue;
      }
      if(sessionOutcome==="xlsx_blocked"){
        xlsxBlocked=true;circuitOpen=true;browserError="";break;
      }
      if(sessionOutcome==="owner_deferred"){
        ownerDeferredPause=true;circuitOpen=true;browserError="";break;
      }
      circuitOpen=false;browserError="";
      if(sessionOutcome!=="rotate")break;
      // Context closure was awaited. Storage/re-admission failures below
      // are NOT browser failures and must propagate without consuming retries.
      rotations++;
      reclaim();
      log("SABY_BROWSER_ROTATED",{rotations,total_attempts:attempted.size});
      await save();
      if(releaseBrowser?.beforeReopen){
        const start=performance.now();await releaseBrowser.beforeReopen();
        sabyAddTiming(state.timing,"admission_ms",performance.now()-start);
      }
    }
    await save();
  }finally{
    releaseBrowser?.();
    if(isolatedProfile)await fs.rm(isolatedProfile,{recursive:true,force:true}).catch(()=>log("SABY_STAGE12_XLSX_PROFILE_CLEANUP",{}));
  }
  const out=snapshot(true);
  log("SABY_SECTION_DONE",{...out.stats,remaining:out.deferredInns.length});
  return out;
}
