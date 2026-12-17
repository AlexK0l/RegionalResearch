import {channel} from "node:diagnostics_channel";
const trace=channel("regionalresearch.saby.test");
// Concrete Stage12 data path, not a standalone pilot. Uses ordinary
// authenticated Saby UI and the original source-record importer.
// All parsed bytes are committed before a same-card gap supplement.
import path from "node:path";
import {setTimeout as sleep} from "node:timers/promises";
import {createHash} from "node:crypto";
import {createSabySerialExportAdapter,stableSabySerialReadyWindow} from "./sabyExportSerialAdapter.js";
import {recoveredSabyOwner} from "./sabyNativeRegisteredNames.js";
import {openSabyAcknowledgedCard} from "./sabyAcknowledgedOwner.js";
import {openSabyStage12ExportStore} from "./sabyStage12ExportStore.js";
import {runSabyStage12RollingWindow} from "./sabyStage12RollingWindow.js";
import {runSabyStage12OwnerWindow} from "./sabyStage12OwnerWindow.js";
import {sabyLocalReceiptDisposition,remainingSabyLocalReceiptSections} from "./sabyStage12LocalReplay.js";
import {isSabyProfileUrl,sabyNameMatches} from "./sabyEnrichment.js";
import {buildSabyWorkbookFirstRecord,mergeSabyWorkbookCardFallback,sabyWorkbookSupplementSections} from "./sabyWorkbookFirstRecord.js";
import {parseSabyExportPilot} from "./sabyExportPilot.js";
import {createSabyReviewNavigation} from "./sabyReviewNavigation.js";
import {lookupSabyRegistrationHint} from "./sabyRegistrationHint.js";
import {parseSabyReportOnce} from "./sabyReportNameCheck.js";
import {SABY_EXPORT_REQUEST,sameSabyExportSelection} from "./sabyExportPolicy.js";
import {selectSabyWorkbookVisibleRoute} from "./sabySelectiveExportPolicy.js";
import {verifiedSabyVehicleFleet} from "./sabyVehicleInventory.js";
import {readSabyVehicleSummary} from "./sabyVehicleSummary.js";
import {openSabyExportCard,readSabyExportFirstEvidence,collectSabySectionsOnExportCard,
  collectSabySections,SabyReview,resetSabyExportCardUi} from "./sabyBrowser.js";
import {sabyProfileSessionReady} from "./sabyAuth.js";
import {runSabyTransferPreflight,safeSabyTransferException} from "./sabyExportTransferDiagnostics.js";
import {trackSabySessionSockets} from "./sabySearchTransport.js";
import {hasSabyMountedCatalogHint} from "./sabyCatalogNavigation.js";
import {isMemoryPause,readMemoryHeadroom,memoryGuardSettings} from "./memoryAdmission.js";
import {freshSabyExportSourceRow,sameSabyExportVerifiedOwner} from "./sabyExportOwnerRecovery.js";
import {SabyBrowserSessionLost,isSabyBrowserSessionLost,requireSabyBrowserSession} from "./sabyBrowserSessionHealth.js";
const any=s=>s.contacts||s.financials||s.trucks;
export function sabyNativeParseCode(error){
  const code=error?.message;
  return typeof code==="string"&&/^SABY_EXPORT_[A-Z_]{1,90}$/.test(code)?code:"REDACTED_FAILURE";
}
export function sabySafePreSaveCardFallback(error){
  return ["SABY_EXPORT_UI_STATE_UNVERIFIED","SABY_EXPORT_UI_MENU_WAIT_TIMEOUT"].includes(error?.message);
}
const need=(ok,c)=>{if(!ok)throw Error("SABY_STAGE12_XLSX_"+c);};
function availableMemory(env){
  const sample=readMemoryHeadroom(),guard=memoryGuardSettings(env);
  // Respect the service AND parent cgroup limits and preserve Node heap
  // headroom; swap does not qualify as memory for another browser tab.
  if(!sample.valid||sample.heapAvailableMiB<guard.heapReserveMiB||
    sample.availableMiB<Math.max(512,guard.reserveMiB+128))return 0;
  return sample.availableMiB*1024*1024;
}
export const sabyStage12ExcelEnabled=env=>String(env?.SABY_STAGE12_XLSX_PIPELINE_ENABLED??"false").toLowerCase()==="true";
export async function createSabyStage12ExcelSession({page,context,settings,env=process.env,sweepId,signal,
  phoneOwners,collectCard=collectSabySections,onEvent=()=>{},openStore=openSabyStage12ExportStore,
  transferPreflight=runSabyTransferPreflight,makeAdapter=createSabySerialExportAdapter,
  openCard=openSabyExportCard,readEvidence=readSabyExportFirstEvidence,collectOnCard=collectSabySectionsOnExportCard,
  readSummary=readSabyVehicleSummary,sessionReady=sabyProfileSessionReady,freeMemory=()=>availableMemory(env),
  recoveryAttempted=new Set(),baselineState={}}={}){
  const abort=()=>{if(signal?.aborted)throw Error("JOB_CANCELLED");requireSabyBrowserSession(page,context);};
  const requestedOverlap=String(env.SABY_STAGE12_LOOKUP_OVERLAP??"poll").toLowerCase();
  // Rebuild branch only. Do not select this mode on production until
  // the measured acceptance requirements in the design are met.
  const ownerEngine=requestedOverlap==="owner";
  const capacity=!ownerEngine&&String(env.SABY_STAGE12_EXPORT_MAX_PENDING??"1")==="2"?2:1;
  // Production acceptance on 2026-12-04 failed: concurrent full-cycle
  // lookup increased interaction times, caused pre-Save fallback and an
  // unknown-key submission. Keep the experimental scheduler isolated;
  // even a previously installed cycle setting cannot activate it here.
  const overlap=capacity===1?
    requestedOverlap==="cycle"?"poll":["poll","transfer","owner"].includes(requestedOverlap)?requestedOverlap:"off":
    "off";
  const deferDisabledFleet=String(env.SABY_STAGE12_DEFER_DISABLED_FLEET??"true").toLowerCase()!=="false";
  // This optimization is a live-browser acceptance option, never
  // inherited by the old card-only collector or a smoke script.
  const lookupSettings={...settings,girBoLookup:undefined,lookupRegistration:undefined,
    reportNameCheck:ownerEngine&&settings.publicIdentityFallback===true&&
      env.SABY_STAGE12_REPORT_NAME_CHECK_ENABLED==="true",
    exportFirstResult:String(env.SABY_STAGE12_FIRST_RESULT_ENABLED??"true").toLowerCase()==="true",
    exportDetailRecovery:
    String(env.SABY_STAGE12_DETAIL_RECOVERY_ENABLED??"false").toLowerCase()==="true"};
  const optimized=lookupSettings.reportNameCheck&&lookupSettings.exportFirstResult&&
    env.SABY_STAGE12_REVIEW_NAVIGATION_ENABLED==="true";
  const reviewFor=optimized?createSabyReviewNavigation({baselineState,sweepId,account:settings.login}):null;
  const settingsFor=task=>reviewFor?{...lookupSettings,reviewNav:reviewFor(task)}:lookupSettings;
  if(lookupSettings.reportNameCheck&&String(env.SABY_COMPANY_REGISTRY_ENABLED).toLowerCase()==="true"&&settings.login)
    lookupSettings.lookupRegistration=target=>lookupSabyRegistrationHint({env,login:settings.login,...target});
  const lanes=[{page}],active=new Map(),trackers=[];
  let store=null,closed=false,lastVisitStart=null,unsafe=false,authenticated=false,transferReady=false;
  // This is an inert catalog page, not another mutation-capable export
  // lane. Only the owner engine can opt in. Never start a lookup during
  // an outstanding receipt or unsafe session.
  let catalogPage=null,stopCatalogTracker=null,catalogRetired=false;
  const catalogEnabled=ownerEngine&&!lookupSettings.exportFirstResult&&String(env.SABY_STAGE12_CATALOG_LINK_RESOLVER_ENABLED??"false").toLowerCase()==="true";
  const retireCatalog=async(reason)=>{
    catalogRetired=true;
    if(catalogPage){
      const p=catalogPage;catalogPage=null;
      stopCatalogTracker?.();stopCatalogTracker=null;
      await p.close();
      onEvent({stage:"stage12_catalog_link_retired",reason});
    }
  };
  const catalogResolver=catalogEnabled?{
    retire:retireCatalog,
    async getPage(){
      if(catalogRetired||unsafe||active.size||!store?.canSave())return null;
      if(await freeMemory()<512*1024*1024){
        if(catalogPage)await retireCatalog("headroom");
        return null;
      }
      if(!catalogPage){
        need(context.pages().length===1,"CATALOG_PAGE_LIMIT");
        catalogPage=await context.newPage();catalogPage.setDefaultTimeout(6000);
        stopCatalogTracker=trackSabySessionSockets(catalogPage);
      }
      requireSabyBrowserSession(catalogPage,context);
      return catalogPage;
    }
  }:null;
  let latestReceiptKey=/^[a-f0-9]{64}$/.test(baselineState.latestReceiptKey||"")?baselineState.latestReceiptKey:null;
  const usableBaseline=w=>stableSabySerialReadyWindow([w,w])&&(!latestReceiptKey||w.some(r=>r.receipt_key===latestReceiptKey));
  let sharedBaseline=usableBaseline(baselineState.window)?structuredClone(baselineState.window):null;
  // Completed-notice proof is intentionally scoped to the current live
  // browser context, unlike the settled key window across rotations.
  let completedNoticeProof=null;
  const emit=(stage,fields={})=>onEvent({stage,...fields});
  // Workbook merging intentionally returns a new result. Observe durations
  // before projection, without adding telemetry to any source row or receipt.
  const readSupplement=async(p,row,config,mask,card)=>{
    const rec=await collectOnCard(p,row,config,mask,card);
    if(trace.hasSubscribers&&rec?.timing){
      const times={};
      for(const key of ["repair_owner_ms","markup_ms","ready_contacts_ms","ready_financials_ms",
        "ready_fleet_ms","contacts_ms","financials_ms","fleet_ms"]){
        const ms=rec.timing[key];
        if(Number.isSafeInteger(ms)&&ms>=0)times[key]=ms;
      }
      trace.publish({event:"supplement_timing",...times});
    }
    return rec;
  };
  const workbookPlan=(task,owner,observation,ticket)=>{
    const plan=buildSabyWorkbookFirstRecord({row:task.row,owner,observation,ticket,
      sections:task.sections,phoneOwners,
      deferUnavailableFleet:deferDisabledFleet&&task.key==="full:"+task.inn,
      sameVisitAvailabilityReview:ownerEngine&&task.key==="full:"+task.inn&&
        String(env.SABY_STAGE12_FLEET_AVAILABILITY_RETRY_ENABLED??"false").toLowerCase()==="true"});
    if(plan.fleetDeferred)emit("stage12_fleet_deferred",{inn:task.inn,
      reason:"explicitly_disabled_no_positive_evidence",retry_preserved:true});
    return plan;
  };
  const pace=async()=>{
    abort();const remaining=lastVisitStart===null?0:Math.max(0,Number(settings.delayMs||0)-(performance.now()-lastVisitStart));
    if(remaining>0)await sleep(Math.ceil(remaining),undefined,{signal:signal??undefined});
    abort();lastVisitStart=performance.now();
  };
  try{
    abort();authenticated=Boolean(settings.login&&context&&await sessionReady(page));abort();
    if(authenticated){
      store=await openStore({directory:path.resolve(env.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports"),
        account:settings.login,sweepId});
      for(const ack of store?.localAcknowledgments?.()||[])
        emit("stage12_receipt_ack_recovered",{...ack,new_save:false});
      if(store&&(store.canSave()||[...(store.recoverable?.()||[]),...(store.unknownRecoverable?.()||[])]
        .some(x=>!recoveryAttempted.has(x.ticket.id)))){
        // The old persistent-profile cancellation bug is checked on
        // synthetic local files BEFORE any actual Saby Save.
        const probe=await transferPreflight(context,{onDiagnostic:onEvent});
        // Local transfer failure is a SESSION failure, not a row error.
        // Never feed an already disconnected target into the company queue.
        if(probe?.context_alive===false)throw new SabyBrowserSessionLost("target_closed");
        abort();
        transferReady=probe?.ok===true;
        if(!transferReady)throw new SabyBrowserSessionLost("transfer_preflight_failed");
      }
    }
  }catch(error){
    await store?.close();throw error;
  }
  const reusable=async(l,row)=>{
    const o=l.card?.owner;
    const age=Date.now()-Date.parse(o?.verified_at);
    if(o?.verified!==true||o.inn!==row.inn||!sabyNameMatches(row.name,o.name)||l.page.url()!==o.source_url||
      !l.evidence||!Number.isFinite(age)||age<0||age>150000)return false;
    try{return await l.card.verifyOwner()===true;}catch{return false;}
  };
  const lookup=async(l,row)=>{
    if(await reusable(l,row)){emit("stage12_lookup_reused",{inn:row.inn});return l.card;}
    await pace();l.card=await openCard(l.page,row,settingsFor(l.task),{sourceRow:l.task.row,onEvent,
      ...(catalogResolver?{catalogResolver}:{})});
    l.evidence=await readEvidence(l.page,l.card,{onEvent});return l.card;
  };
  const getLane=async i=>{
    if(!lanes[i]){
      need(i===1&&context.pages().length===1,"PAGE_LIMIT");
      const p=await context.newPage();p.setDefaultTimeout(6000);trackers.push(trackSabySessionSockets(p));lanes[i]={page:p};
    }
    const l=lanes[i];requireSabyBrowserSession(l.page,context);
    if(!l.adapter&&store){
      const otherKeys=()=>[...active.values()].filter(x=>x.lane!==i).map(x=>x.ticket.receipt_key);
      l.adapter=makeAdapter({page:l.page,exclusiveSession:true,retainCompletedCard:true,durablePending:true,
        allowFirstUnbaselinedSmoke:true,receiptTimeout:90000,excludedReceiptKeys:store.excludedKeys(),
        resetCardUi:p=>resetSabyExportCardUi(p,settings),
        parallel:{otherKeys,allowLateReady:true,excludedKeys:()=>store.excludedKeys(),
          readBaseline:()=>usableBaseline(sharedBaseline)?structuredClone(sharedBaseline):null,publishBaseline:window=>{
            if(usableBaseline(window)){
              sharedBaseline=structuredClone(window);baselineState.window=structuredClone(window);
            }
          },publishCompletion:proof=>{
            if(proof?.receipt_key===latestReceiptKey&&!active.size&&usableBaseline(proof.window))
              completedNoticeProof={...structuredClone(proof),observedAt:performance.now()};
          },readCompletedNoticeProof:()=>{
            const p=completedNoticeProof;
            return p&&!active.size&&p.receipt_key===latestReceiptKey&&performance.now()-p.observedAt<=45000?
              structuredClone(p):null;
          },peerWindow:async(owner,keys)=>{
          const peer=[...active.values()].find(x=>x.lane!==i&&keys.includes(x.ticket.receipt_key));
          return peer?lanes[peer.lane].adapter.concurrentWindow(owner,keys):null;
        }},
        persistReceiptIntent:(t,p)=>store.persistIntent(t,p),persistFastReadyProof:(t,p)=>store.persistProof(t,p),
        persistReceiptNotice:(t,p)=>store.persistNotice(t,p),persistPendingProof:(t,p)=>store.persistPendingProof(t,p),
        onEvent,openVerifiedCard:async(row,{recoveryTicket:t}={})=>{
          if(!t?.receipt_key)return lookup(l,row);
          need(l.task?.key==="recovery:"+t.id&&l.recoveryEvidence,"RECOVERY_CONTEXT");
          await pace();
          return l.card=await openSabyAcknowledgedCard({page:l.page,ticket:t,evidence:l.recoveryEvidence,onEvent});
        }});
    }
    return l;
  };
  const errorOf=async(error,x)=>{
    if(isMemoryPause(error)||signal?.aborted||error?.message==="JOB_CANCELLED"||isSabyBrowserSessionLost(error))throw error;
    // Storage/programming failures retain priority over session loss.
    if(/^SABY_(?:STAGE12_EXPORT_STORE|EXPORT_QUEUE)_/.test(error?.message||"")||["EIO","ENOSPC","EROFS","EACCES","EEXIST"].includes(error?.code))throw error;
    const reason=safeSabyTransferException(error);
    if(["target_closed","page_crashed"].includes(reason))throw new SabyBrowserSessionLost(reason);
    // Even when a collector wrapped a Playwright error as a company
    // review, the positively closed target must not consume an attempt.
    requireSabyBrowserSession(lanes[x?.lane??0]?.page??page,context);
    requireSabyBrowserSession(page,context);
    if(error instanceof SabyReview)return error;
    return new SabyReview("Saby: XLSX pipeline deferred",{scope:"systemic",code:"export_pipeline_deferred"});
  };
  const fallbackOnCard=async(task,lane,error,prepared)=>{
    // A globally poisoned export session cannot consume ordinary-card
    // attempts, even if it became unsafe AFTER the initial session check.
    if(unsafe||!store?.canSave())throw new SabyBrowserSessionLost("export_ui_unresolved");
    const l=await getLane(lane),mask=prepared?.mask??(
      ownerEngine&&task.key==="retry:"+task.inn?
        remainingSabyLocalReceiptSections(task.row,task.sections):task.sections);
    await l.page.bringToFront();
    // A conclusive company-level review remains a review. A SYSTEMIC
    // hydration failure is different: the complete Ryazan trace showed
    // successful recovery on the existing bounded second card lookup.
    // Preserve that fallback if the optional in-place route recovery
    // is disabled or fails; never silently lose those recovered rows.
    if(error instanceof SabyReview&&error.scope==="company")throw error;
    // A verified cached file followed by a targeted gap supplement is
    // not a failure of Excel. Keep those counts distinct in the trace.
    if(!prepared?.appliedOwner)
      emit("stage12_card_fallback",{inn:task.inn,reason:prepared?.cached?"cached_fields_missing":error?"pre_save_unavailable":"ordinary_card"});
    if(prepared?.appliedOwner){
      const started=performance.now();
      // The exact receipt was already imported by the local data plane.
      // Resolve only the remaining fields, without re-parsing or applying
      // the historical report again. Fresh owner proof remains mandatory.
      const owner=prepared.appliedOwner,row={inn:task.inn,name:task.row["Организация"]};
      try{
        const source=structuredClone(task.row),hint=freshSabyExportSourceRow(row,owner);
        source.__evidence={...source.__evidence,...hint.__evidence};
        await pace();const c=await openCard(l.page,row,lookupSettings,{sourceRow:source,onEvent});
        if(!sameSabyExportVerifiedOwner(c.owner,owner))
          throw new SabyReview("Saby: cached owner changed",{scope:"company",code:"card_changed"});
        return await collectOnCard(l.page,task.row,settings,mask,c);
      }finally{emit("stage12_local_gap_supplement",{inn:task.inn,contacts:mask.contacts,financials:mask.financials,
        fleet:mask.trucks,elapsed_ms:Math.round(performance.now()-started)});}
    }
    if(prepared?.cached){
      const started=performance.now();
      // A cached source is not a new live card proof. Resolve its exact
      // owner route once and read only remaining requested fields.
      try{
        const r={inn:task.inn,name:task.row["Организация"]};
        const source=structuredClone(task.row),hint=freshSabyExportSourceRow(r,prepared.owner);
        source.__evidence={...source.__evidence,...hint.__evidence};
        await pace();const c=await openCard(l.page,r,lookupSettings,{sourceRow:source,onEvent});
        if(!sameSabyExportVerifiedOwner(c.owner,prepared.owner))return prepared.cached.record;
        const supplement=await collectOnCard(l.page,task.row,settings,mask,c);
        return mergeSabyWorkbookCardFallback({row:task.row,owner:prepared.owner,plan:prepared.cached,card:supplement}).record;
      }catch(e){if(isMemoryPause(e)||signal?.aborted||e?.message==="JOB_CANCELLED")throw e;return prepared.cached.record;}
      finally{emit("stage12_cached_supplement",{inn:task.inn,contacts:mask.contacts,financials:mask.financials,
        fleet:mask.trucks,elapsed_ms:Math.round(performance.now()-started)});}
    }
    if((error||prepared?.selection)&&l.adapter){
      // No new reservation exists on this branch. Never dismiss a
      // pending notification or navigate over an uncertain receipt.
      try{await l.adapter.resetPreSubmit({inn:task.inn,name:task.row["Организация"]});}
      catch(e){
        // A failed reset is not a verified company outcome. Preserve the
        // cursor and let the existing bounded fresh-context recovery run.
        await errorOf(e,{lane,task});
        store?.block();unsafe=true;
        emit("stage12_export_ui_unresolved",{inn:task.inn,new_save:false,card_only_pass:false});
        throw new SabyBrowserSessionLost("export_ui_unresolved");
      }
    }
    if(l.card&&l.task?.key===task.key&&l.page.url()===l.card.owner.source_url){
      // Only if there was no modal preparation failure. A busy export
      // dialog is not a valid contact/fleet scope.
      if(!error&&!prepared?.selection)return collectOnCard(l.page,task.row,settings,mask,l.card);
    }
    await pace();return collectCard(l.page,task.row,settingsFor(task),mask);
  };
  // Resume only previously acknowledged receipt keys using their
  // original pre-Save evidence. A failed/missing history remains blocked;
  // no new Save or paid request is issued by recovery.
  try{
    if(transferReady&&store?.recoverable){
      const candidates=[...store.recoverable(),...(store.unknownRecoverable?.()||[])]
        .filter(x=>!recoveryAttempted.has(x.ticket.id));
      if(candidates.length>2){store.block();emit("stage12_recovery_blocked",{reason:"outstanding_limit"});}
      else for(let descriptor of candidates){
        abort();let t=descriptor.ticket;recoveryAttempted.add(t.id);
        const l=await getLane(0),row={inn:t.owner.inn,name:t.owner.name};
        l.task={key:"recovery:"+t.id,row:freshSabyExportSourceRow(row,{...t.owner,verified:true})};
        l.card=null;l.evidence=null;l.modalAttempted=false;
        let evidence;
        try{evidence=await store.recoverySupplement(descriptor);}
        catch(e){if(e?.code!=="ENOENT")throw e;store.block();emit("stage12_recovery_blocked",{reason:"original_supplement_missing"});break;}
        let recoveryPhase="history";
        try{
          l.recoveryEvidence=evidence;
          await l.page.bringToFront();
          let proof;
          if(!t.receipt_key){
            proof=await l.adapter.recoverUnacknowledgedReady(t,descriptor);
            descriptor=await store.reconcileRecoveredUnknown(descriptor,proof);
            t=descriptor.ticket;
            emit("stage12_receipt_ack_recovered",{inn:t.owner.inn,mode:"fresh_history",new_save:false});
          }else proof=await l.adapter.recoverReady(t,{acknowledged:true});
          recoveryPhase="reconcile";
          const ready=await store.reconcileRecoveredReady(descriptor,proof);
          recoveryPhase="download";
          const d=await l.adapter.download(ready);
          need(d.receipt_key===t.receipt_key&&Buffer.isBuffer(d.bytes),"RECOVERY_DOWNLOAD");
          recoveryPhase="parse";
          const expectedOwner=recoveredSabyOwner(t,d.recovery_names);
          let observation,terminal;
          try{observation=parseSabyExportPilot(d.bytes,expectedOwner,t,evidence);}
          catch(error){
            if(trace.hasSubscribers)trace.publish({event:"failed",operation:"recover_parse",inn:t.owner.inn,error});
            const parse_code=sabyNativeParseCode(error);
            terminal=await store.rejectRecovered(descriptor,{bytes:d.bytes,reason:"parse_failed",parse_code,byte_count:d.bytes.length,
              file_sha256:createHash("sha256").update(d.bytes).digest("hex")});
            emit("stage12_export_rejected",{inn:t.owner.inn,parse_code,byte_count:d.bytes.length,recovery:true});
          }
          if(observation)terminal=await store.persistRecovered(descriptor,observation);
          need(terminal,"RECOVERY_TERMINAL");
          emit("stage12_export_recovered",{inn:t.owner.inn,parsed:terminal.state==="parsed",new_save:false});
          recoveryPhase="release";
          await l.adapter.takeCompletedCard(terminal);
          l.card=null;l.evidence=null;l.task=null;
        }catch(e){
          if(trace.hasSubscribers)trace.publish({event:"failed",operation:"recover",inn:t.owner.inn,error:e});
          await errorOf(e,{task:l.task});store.block();
          // Do not continue using a history view or adapter whose exact
          // transfer failed. Card-only collection may resume in a fresh
          // browser session without a new export click.
          const code=/^SABY_(?:RECOVERY_OWNER|EXPORT_SERIAL)_[A-Z_]{1,75}$/.test(e?.message||"")?e.message:"unclassified";
          unsafe=true;emit("stage12_recovery_blocked",{reason:"exact_receipt_unavailable",
            phase:code.startsWith("SABY_RECOVERY_OWNER_")?"owner":recoveryPhase,code,new_save:false});break;
        }finally{l.recoveryEvidence=null;}
      }
    }
  }catch(error){
    for(const stop of trackers)stop?.();await store?.close();throw error;
  }
  if(requestedOverlap==="cycle")emit("stage12_lookup_overlap_rejected",{
    requested:"cycle",effective:overlap,reason:"live_acceptance_failed_20261204"});
  // Expose the actual reason a safe account cannot order a report.
  // Never weaken or override the existing receipt reservation guard.
  const exportGuard=()=>{
    const enabled=authenticated&&!closed&&!unsafe&&transferReady&&!!store?.canSave();
    const reason=enabled?"ready":!authenticated?"session_not_ready":!store?"account_lock_unavailable":
      unsafe?"recovery_rotation":!store.canSave()?"receipt_guard_blocked":!transferReady?"transfer_not_ready":"session_closed";
    return {enabled,reason,authenticated,store_open:!!store,transfer_ready:transferReady,
      ...(typeof store?.guardSummary==="function"?{ledger:store.guardSummary()}:{})};
  };
  emit("stage12_xlsx_session",{exports_enabled:!!store?.canSave(),server_slots:capacity,ui_lanes:ownerEngine?1:2,lookup_overlap:overlap,
    export_guard:exportGuard()});
  async function collectWindow(tasks,options={}){
    need(!closed&&!active.size&&Array.isArray(tasks)&&tasks.length<=200,"WINDOW");
    // Recovery may have left an unsettled history in this tab. The
    // current invocation tried that exact key once. Rotate without
    // touching it; subsequent sessions use cached/card-only work.
    abort();
    if(unsafe)return {outcomes:[],skipped:[],rotate:true,recoveryRotation:true,unprocessed:tasks.map(t=>t.key)};
    const runWindow=ownerEngine?runSabyStage12OwnerWindow:runSabyStage12RollingWindow;
    const result=await runWindow({tasks,capacity,...options,
      finishWhileLookup:overlap==="transfer",
      preferSpare:()=>settings.reuseCatalogHistory===true&&hasSabyMountedCatalogHint(lanes[1]?.page)&&
        !hasSabyMountedCatalogHint(lanes[0]?.page),
      canDeliverParsed:x=>Boolean(x.plan&&!any(x.plan.fallback)),
      watchReady:overlap==="poll"?async(x,stop)=>{
        const l=lanes[x.lane],t=x.ticket,started=performance.now();let reads=0;
        // Observe the existing history only. No focus switch, clicks,
        // queue transition, download or change to the receipt deadline.
        while(!stop.aborted){
          abort();const r=await l.adapter.poll(t);reads++;
          need(r.receipt_key===t.receipt_key,"BACKGROUND_POLL_RECEIPT");
          if(r.status==="ready"){
            emit("stage12_background_ready",{inn:x.task.inn,reads,elapsed_ms:Math.round(performance.now()-started)});return;
          }
          need(r.status==="pending","BACKGROUND_POLL_STATE");
          try{await sleep(750,undefined,{signal:stop});}catch(e){if(!stop.aborted)throw e;}
        }
      }:null,
      canUseSpare:async()=>{
        const allowed=!ownerEngine&&!!store?.canSave()&&await freeMemory()>=512*1024*1024;
        // The rolling scheduler calls this only when lane 1 is free.
        // Return its unused renderer memory if service pressure rises.
        if(!allowed&&lanes[1]&&![...active.values()].some(x=>x.lane===1)){
          await lanes[1].page.close();lanes[1]=undefined;emit("stage12_spare_released",{reason:"headroom"});
        }
        return allowed;
      },
      abort,onEvent,onError:errorOf,
      async prepare(task,i,{active:peers,retryPreSave=false,lookupOnly=false}){
        // A completely usable durable workbook is local work. No new
        // page, focus switch or card proof is needed to read its bytes.
        const previous=store?.ticketFor(task.inn);
        if(previous?.state==="parsed"){
          if(ownerEngine){
            const disposition=sabyLocalReceiptDisposition(task.row,previous);
            if(disposition==="already_applied"){
              emit("stage12_local_receipt_reused",{inn:task.inn,new_save:false});
              return {kind:"card",appliedOwner:{...previous.owner,verified:true},
                mask:remainingSabyLocalReceiptSections(task.row,task.sections)};
            }
            if(disposition!=="local_import")
              throw new SabyReview("Saby: stored workbook conflict",{scope:"company",code:"card_changed"});
          }
          const c=await store.cached(task.inn),owner={...c.ticket.owner,verified:true};
          emit("stage12_export_cache_hit",{inn:task.inn});
          const cached=workbookPlan(task,owner,c.observation,c.ticket);
          if(!any(cached.fallback))return {kind:"record",record:cached.record};
          // Cached file already satisfies fleet. A later retry requests
          // only remaining fields, never another export.
          return {kind:"card",cached,owner,mask:sabyWorkbookSupplementSections(task.sections,cached)};
        }
        if(!lookupOnly&&(unsafe||!store?.canSave()))throw new SabyBrowserSessionLost("export_ui_unresolved");
        if(!task.sections.trucks||task.inn.length!==10||previous){
          if(trace.hasSubscribers)trace.publish({event:"card_only",inn:task.inn,
            reason:previous?"existing_ticket":task.inn.length!==10?"individual_entrepreneur":"fleet_not_requested"});
          return {kind:"card"};
        }
        const l=await getLane(i);await l.page.bringToFront();
        const row={inn:task.inn,name:task.row["Организация"]};
        if(l.task?.key!==task.key){l.card=null;l.evidence=null;l.modalAttempted=false;}
        if(retryPreSave&&l.adapter&&l.modalAttempted){
          await l.adapter.resetPreSubmit(row);l.card=null;l.evidence=null;l.modalAttempted=false;
        }
        l.task=task;
        // The next lookup needs no report controls. Even a global
        // pending notification cannot turn this read-only operation
        // into a second Save. Keep the verified page for continuation.
        const direct=lookupOnly||peers.length>0||!isSabyProfileUrl(l.page.url())||l.card!==null;
        let owner=direct?(await lookup(l,row)).owner:await l.adapter.openVerified(row);
        const expectedKpp=String(task.row["КПП"]??"").trim();
        if(expectedKpp&&expectedKpp!==owner.kpp)throw new SabyReview("Saby: row KPP mismatch",{scope:"company",code:"card_changed"});
        // Lookahead is strictly lookup + passive evidence. Defer all
        // section collection, receipt UI and export preparation until
        // the predecessor's independent operation has joined.
        if(lookupOnly)return {kind:"lookup",owner};
        let evidence=l.evidence;
        if(evidence?.index&&evidence.navigation_total>0&&evidence.navigation_total<=50){
          const s=await readSummary(l.page,owner.source_url),fleet=s?verifiedSabyVehicleFleet({status:"verified",count:s.count,groups:s.groups}):null;
          if(fleet&&await l.card.verifyOwner()===true)evidence={...evidence,visible_fleet:fleet};
        }
        const route=selectSabyWorkbookVisibleRoute({owner,evidence,needsFleet:true});
        if(route.route==="card"){
          const mask={...task.sections,trucks:false},record={source:"SABY",source_url:owner.source_url,
            verified_navigation_url:owner.source_url,identity:{...owner},collected_at:new Date().toISOString(),
            repair_owner_proof:owner,vehicle_fleet:route.visible_fleet,contacts:{status:"missing"},financials:{status:"missing"},trucks:{status:"missing"}};
          if(any(mask)){
            try{
              const r=await collectOnCard(l.page,task.row,settings,mask,l.card);
              if(r?.identity?.verified===true&&r.identity.inn===owner.inn&&r.identity.kpp===owner.kpp&&r.source_url===owner.source_url)
                Object.assign(record,r,{vehicle_fleet:route.visible_fleet});
            }catch(e){if(isMemoryPause(e)||signal?.aborted)throw e;}
          }
          emit("stage12_visible_fleet",{inn:task.inn,new_save:false});return {kind:"record",record};
        }
        if(direct)owner=await l.adapter.openVerified(row);
        l.modalAttempted=true;
        let selection;
        try{selection=await l.adapter.prepareExport(owner,SABY_EXPORT_REQUEST);}
        catch(error){
          // An unrecognized pre-Save layout is a company data-route
          // limitation, not an uncertain order. Only use the existing
          // verified reset/card path before any durable reservation.
          // All other owner/notification/transport errors still rotate.
          if(trace.hasSubscribers)trace.publish({event:"failed",operation:"prepare_dialog",inn:task.inn,error});
          if(sabySafePreSaveCardFallback(error)&&!active.size&&store?.canSave()&&ownerEngine){
            // Preserve only the exact already-known lane, never reuse
            // an old company after a failed modal preparation.
            emit("stage12_export_layout_card_fallback",{inn:task.inn,new_save:false,reason:error.message});
            if(error.message==="SABY_EXPORT_UI_MENU_WAIT_TIMEOUT"&&typeof l.adapter.takeUnsubmittedCard==="function"){
              // If the menu never mounted, the already verified card
              // may still be quiet. Never click Save or dismiss an
              // unknown notification. Otherwise use the existing reset.
              let c=null;
              try{c=await l.adapter.takeUnsubmittedCard(owner);}
              catch(e){if(isMemoryPause(e)||signal?.aborted||isSabyBrowserSessionLost(e))throw e;}
              if(c&&c.owner?.verified===true&&sameSabyExportVerifiedOwner(c.owner,owner)&&
                l.page.url()===owner.source_url){
                l.card=c;l.modalAttempted=false;
                emit("stage12_pre_save_same_card",{inn:task.inn,new_save:false});
                return {kind:"card",mask:task.sections};
              }
            }
            return {kind:"card",preError:error,mask:task.sections};
          }
          throw error;
        }
        // An About-only workbook cannot fill a fleet-only gap. Do not
        // spend a report on it just to prove the export button works.
        // Never translate a disabled Fleet checkbox into zero vehicles.
        if(ownerEngine&&selection?.fleet_unavailable===true&&!task.sections.contacts&&!task.sections.financials){
          emit("stage12_fleet_only_no_useful_export",{inn:task.inn,new_save:false,absence_verified:false});
          if(!active.size&&store?.canSave()&&typeof l.adapter.takeUnsubmittedCard==="function"){
            try{
              const c=await l.adapter.takeUnsubmittedCard(owner,{disabledFleet:selection});
              if(c&&sameSabyExportVerifiedOwner(c.owner,owner)&&l.page.url()===owner.source_url){
                l.card=c;l.modalAttempted=false;
                emit("stage12_disabled_fleet_same_card",{inn:task.inn,new_save:false});
                return {kind:"card",mask:task.sections};
              }
            }catch(e){if(isMemoryPause(e)||signal?.aborted||isSabyBrowserSessionLost(e))throw e;}
          }
          return {kind:"card",selection,mask:task.sections};
        }
        return {kind:"export",owner,selection,evidence:l.evidence,preparedAt:performance.now()};
      },
      async submit(prepared,task,i){
        const l=lanes[i];abort();await l.page.bringToFront();
        // Another lane can finish while this dialog is being prepared.
        // Recheck BEFORE reservation; a late notice is a safe card-only
        // fallback, not an unknown Save.
        const guardReady=store?.canSave();
        if(!guardReady||await l.adapter.canSubmitPrepared(prepared.owner,prepared.selection)!==true){
          if(trace.hasSubscribers)trace.publish({event:"refused",operation:"submit",inn:task.inn,
            reason:guardReady?"prepared_selection_or_ui_changed":"receipt_guard_closed"});
          return null;
        }
        completedNoticeProof=null;
        const t=await store.queue.reserve(prepared.owner,prepared.selection);
        await store.persistSupplement(t,prepared.evidence);
        try{
          const r=await l.adapter.submit(t,t.selected_request);
          need(r?.status==="submitted"&&sameSabyExportSelection(r.selected_request,t.selected_request),"SUBMISSION");
          store.rememberKey(r.receipt_key);
          const submitted=await store.queue.submitted(t.id,r.receipt_key);
          latestReceiptKey=submitted.receipt_key;baselineState.latestReceiptKey=latestReceiptKey;
          active.set(t.id,{lane:i,ticket:submitted});return submitted;
        }catch(e){
          store.block();unsafe=true;await store.queue.uncertain(t.id,"submission_uncertain");throw e;
        }
      },
      async finish(x,{background=false}={}){
        const l=lanes[x.lane],t=x.ticket;let ready;
        // Background transfer is explicitly opt-in. Keep the next lookup
        // tab in front; all receipt/transfer controls bind to this page.
        if(!background)await l.page.bringToFront();
        try{
          for(let n=0;n<360;n++){
            abort();const r=await l.adapter.poll(t);
            need(r.receipt_key===t.receipt_key,"POLL_RECEIPT");
            if(r.status==="ready"){ready=await store.queue.ready(t.id,t.receipt_key);break;}
            need(r.status==="pending","POLL_STATE");await sleep(250,undefined,{signal:signal??undefined});
          }
          need(ready,"POLL_BUDGET");
          const d=await l.adapter.download(ready);
          need(d.receipt_key===t.receipt_key&&Buffer.isBuffer(d.bytes),"DOWNLOAD");
          let observation;
          try{observation=await parseSabyReportOnce({bytes:d.bytes,ticket:t,evidence:x.prepared.evidence,
            row:x.task.row,page:l.page,parse:parseSabyExportPilot,enabled:lookupSettings.reportNameCheck,
            lookupRegistration:lookupSettings.lookupRegistration,
            onCheck:(reason,diagnostic)=>emit("stage12_report_name_check",{
              inn:x.task.inn,reason,diagnostic,new_save:false})});}
          catch(e){
            if(trace.hasSubscribers)trace.publish({event:"failed",operation:"parse",inn:t.owner.inn,error:e});
            const parse_code=sabyNativeParseCode(e);
            await store.persistRejected(ready,{bytes:d.bytes,file_sha256:createHash("sha256").update(d.bytes).digest("hex"),
              reason:"parse_failed",parse_code,byte_count:d.bytes.length});
            const terminal=await store.queue.fallback(t.id,"parse_failed",{confirmedTerminal:true});
            active.delete(t.id);emit("stage12_export_rejected",{inn:x.task.inn,parse_code,byte_count:d.bytes.length});return {terminal,record:null,plan:null};
          }
          await store.persistObservation(ready,observation);
          const terminal=await store.queue.parsed(t.id,t.receipt_key,observation);
          active.delete(t.id);
          emit("stage12_export_parsed",{inn:x.task.inn,reported_rows:observation.fleet?.exported_rows??null});
          const plan=workbookPlan(x.task,x.prepared.owner,observation,terminal);
          return {terminal,record:plan.record,plan};
        }catch(e){
          store.block();unsafe=true;
          const state=store.ticketFor(t.owner.inn);
          if(state&&!["parsed","fallback"].includes(state.state))await store.queue.uncertain(t.id,ready?"download_failed":"manual_review");
          throw e;
        }
      },
      async release(x,{peers}){
        const l=lanes[x.lane];await l.page.bringToFront();
        const r=typeof l.adapter.tryTakeCompletedCard==="function"?await l.adapter.tryTakeCompletedCard(x.terminal):
          peers.length?{status:"blocked"}:{status:"taken",card:await l.adapter.takeCompletedCard(x.terminal)};
        if(r.status==="taken")l.modalAttempted=false;return r;
      },
      canRepairWhilePending:x=>Boolean(x.plan&&!x.plan.fallback.trucks),
      async repair(x){
        const l=lanes[x.lane];
        try{
          await l.page.bringToFront();
          const c=x.card;
          if(!c)return x.record;
          const repairSettings=ownerEngine&&c===l.card&&c.owner?.source_url===l.page.url()?
            {...settings,sameCardFleetStartedAt:x.prepared.preparedAt}:settings;
          if(!x.plan)return readSupplement(l.page,x.task.row,repairSettings,x.task.sections,c);
          if(!any(x.plan.fallback))return x.record;
          const mask=sabyWorkbookSupplementSections(x.task.sections,x.plan),started=performance.now();
          try{
            const supplement=await readSupplement(l.page,x.task.row,repairSettings,mask,c);
            return mergeSabyWorkbookCardFallback({row:x.task.row,owner:x.prepared.owner,plan:x.plan,card:supplement}).record;
          }finally{emit("stage12_same_card_supplement",{inn:x.task.inn,contacts:mask.contacts,financials:mask.financials,
            fleet:mask.trucks,elapsed_ms:Math.round(performance.now()-started)});}
        }catch(e){store.block();unsafe=true;throw e;}
      },readCard:fallbackOnCard});
    abort();
    if(result.rotate||unsafe||active.size){store?.block();return {...result,rotate:true};}
    return result;
  }
  return {collectBatch:tasks=>collectWindow(tasks),collectWindow,authenticated,
    // An unsafe recovery can require exactly the existing fresh-context
    // rotation. A globally disabled account journal is NOT permission
    // for the regional caller to silently consume card-only visits.
    exportsEnabled:Boolean(store?.canSave()),recoveryRotation:unsafe,exportGuard,
    async close(){
    if(closed)return;closed=true;
    try{
      stopCatalogTracker?.();stopCatalogTracker=null;
      if(catalogPage)await catalogPage.close().catch(()=>{});
      catalogPage=null;
      for(const stop of trackers)stop?.();
      for(const l of lanes.slice(1))if(l)await l.page.close().catch(()=>{});
    }finally{await store?.close();}
  }};
}
