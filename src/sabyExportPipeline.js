// Isolated export scheduler. It deliberately has no production Stage12
// integration and no concrete network/UI implementation. The adapter must
// operate on the authorized visible UI, one action at a time, and return
// independently observed receipt identities. No guessed private endpoints.
import {createSabyExportQueue} from "./sabyExportQueue.js";
import {createHash} from "node:crypto";
import {parseSabyExportXlsx} from "./sabyExportWorkbook.js";
import {SABY_EXPORT_REQUEST,normalizeSabyExportSelection,sameSabyExportSelection} from "./sabyExportPolicy.js";
import {sabyInn,sabyNameMatches} from "./sabyEnrichment.js";
import {setTimeout as sleep} from "node:timers/promises";
import {validSabyExportDeferredReview,isSabyExportDeferredReason} from "./sabyExportDeferred.js";
import {selectSabyLargeFleetRoute,selectSabyWorkbookVisibleRoute,SABY_WORKBOOK_VISIBLE_POLICY} from "./sabySelectiveExportPolicy.js";

const terminalReasons=new Set(["export_failed","download_failed","file_mismatch","parse_failed","service_limit"]);
const active=new Set(["reserved","submitted","ready","uncertain"]);
const need=(ok,code)=>{if(!ok)throw Error("SABY_EXPORT_PIPELINE_"+code);};

export async function runSabyExportPipeline({
  companies,adapter,persistLedger,persistObservation,snapshot=null,maxPending=2,
  maxIdlePolls=60,pollMs=1000,wait=sleep,onDiagnostic=()=>{},recoverDownload=false,operatorRecovery=null,
  priorDeferred=[],classifyCardError=null,persistDeferred=null,recoverPreSubmit=null,
  maxConsecutiveDeferred=3,beforeCompany=null,persistRejected=null,afterTerminal=null,resumeTerminalSnapshot=false,
  afterSubmitted=null,selectiveRouting=null,
  parse=(bytes,owner,ticket)=>parseSabyExportXlsx(bytes,owner,{expectedSelection:ticket.selected_request})
}={}){
  need(Array.isArray(companies)&&companies.length<=10000&&typeof persistObservation==="function"&&
    typeof parse==="function"&&typeof wait==="function"&&typeof onDiagnostic==="function"&&
    Number.isInteger(maxIdlePolls)&&maxIdlePolls>=1&&maxIdlePolls<=600&&
    Number.isInteger(pollMs)&&pollMs>=250&&pollMs<=10000&&
    ["openVerified","prepareExport","submit","poll","download"].every(k=>typeof adapter?.[k]==="function"),"CONFIG");
  // Concrete serial adapter is intentionally capped independently of
  // the generic experimental two-slot scheduler.
  need(adapter.maxPending===undefined||(Number.isInteger(adapter.maxPending)&&maxPending<=adapter.maxPending),"ADAPTER_CAPACITY");
  // A resumed same-visit pilot may continue only after the external
  // journal validator has checked every terminal receipt and sidecar.
  // Never poll/download an old receipt through the same-card callback.
  need(typeof resumeTerminalSnapshot==="boolean"&&
    (!resumeTerminalSnapshot||afterTerminal!==null&&snapshot!==null)&&
    (afterTerminal===null||typeof afterTerminal==="function"&&maxPending===1&&
      (snapshot===null||resumeTerminalSnapshot)&&!recoverDownload&&operatorRecovery===null),"INLINE_CONFIG");
  need(afterSubmitted===null||typeof afterSubmitted==="function"&&maxPending===1&&afterTerminal!==null&&snapshot===null,"LOOKUP_OVERLAP_CONFIG");
  // A new opt-in route can use the already verified live card without
  // reserving a receipt. It cannot coexist with overlap, receipt recovery
  // or an old snapshot. Existing callers retain the original behavior.
  const selective=selectiveRouting!==null;
  need(!selective||maxPending===1&&adapter.maxPending===1&&snapshot===null&&
    afterSubmitted===null&&afterTerminal!==null&&!recoverDownload&&operatorRecovery===null&&
    typeof adapter.takeUnsubmittedCard==="function"&&typeof adapter.currentPage==="function"&&
    (selectiveRouting.policy===undefined||selectiveRouting.policy===SABY_WORKBOOK_VISIBLE_POLICY)&&
    ["readEvidence","needsFleet","persistRoute","collectCard","persistCard"].every(k=>typeof selectiveRouting?.[k]==="function"),
    "SELECTIVE_CONFIG");
  const plan=companies.map(r=>({inn:sabyInn(r?.inn),name:String(r?.name||"").trim()}));
  need(plan.every(r=>r.inn.length===10&&r.name)&&
    new Set(plan.map(r=>r.inn)).size===plan.length,"PLAN");
  const queue=createSabyExportQueue({snapshot,maxPending,persist:persistLedger});
  need(!resumeTerminalSnapshot||queue.snapshot().items.every(t=>t.receipt_key&&
    (t.state==="parsed"||t.state==="fallback"&&["parse_failed","file_mismatch"].includes(t.reason))),
    "INLINE_RESUME_RECEIPT");
  need(queue.snapshot().items.every(t=>plan.some(r=>r.inn===t.owner.inn&&sabyNameMatches(r.name,t.owner.name))),"RESUME_PLAN");
  need(operatorRecovery===null||(
    recoverDownload===false&&maxPending===1&&queue.recoveryRequired()&&
    operatorRecovery.confirmed===true&&Buffer.isBuffer(operatorRecovery.bytes)&&
    operatorRecovery.bytes.length>0&&operatorRecovery.bytes.length<=32*1024*1024&&
    /^[a-f0-9]{64}$/.test(operatorRecovery.expected_sha256||"")&&
    /^[a-f0-9]{64}$/.test(operatorRecovery.receipt_key||"")&&
    typeof operatorRecovery.prepare==="function"),"OPERATOR_RECOVERY_CONFIG");
  const excluded=new Set(queue.snapshot().items.map(t=>t.owner.inn));
  need(Array.isArray(priorDeferred)&&priorDeferred.every(r=>validSabyExportDeferredReview(r)&&
    plan.some(p=>p.inn===r.inn)&&!excluded.has(r.inn))&&
    new Set(priorDeferred.map(r=>r.inn)).size===priorDeferred.length,"DEFERRED_PLAN");
  need((classifyCardError===null&&persistDeferred===null&&priorDeferred.length===0)||
    (maxPending===1&&typeof classifyCardError==="function"&&typeof persistDeferred==="function"),"DEFERRED_CONFIG");
  need(recoverPreSubmit===null||(maxPending===1&&typeof recoverPreSubmit==="function"),"PRE_SUBMIT_RECOVERY_CONFIG");
  need(Number.isInteger(maxConsecutiveDeferred)&&maxConsecutiveDeferred>=1&&maxConsecutiveDeferred<=10&&
    (beforeCompany===null||typeof beforeCompany==="function")&&
    (persistRejected===null||typeof persistRejected==="function"),"DEFERRED_CIRCUIT");
  const review=structuredClone(priorDeferred),cardOnly=[];
  let idle=0,stopped=null,consecutiveDeferred=0,stopAfterTerminal=false;
  const summary=()=>({
    stopped,ledger:queue.snapshot(),review,
    ...(selective?{card_only:structuredClone(cardOnly)}:{}),
    unprocessed:plan.filter(r=>!excluded.has(r.inn)&&!review.some(x=>x.inn===r.inn)).map(r=>r.inn)
  });
  const uncertain=async(t,reason)=>{await queue.uncertain(t.id,reason);stopped=reason;};
  // A reserved or uncertain intent on resume may already have reached
  // Saby. Stop before any new submission or navigation. A known receipt
  // in submitted/ready may be polled/downloaded, never submitted again.
  if(queue.recoveryRequired()){
    const candidates=queue.snapshot().items.filter(t=>active.has(t.state));
    const t=candidates[0];
    if(maxPending!==1||candidates.length!==1||t.state!=="uncertain"||
      t.reason!=="download_failed"||!t.receipt_key){
      stopped="reconciliation_required";return summary();
    }
    if(operatorRecovery!==null){
      // The manual handoff is one specific acknowledged failed transfer.
      // Independently check the supplied bytes and identity, then collect
      // any separate fresh evidence. No adapter Save/Download/ready proof
      // is invoked for this receipt. Do not mark a bad file terminal.
      const bytes=Buffer.from(operatorRecovery.bytes),sha=operatorRecovery.expected_sha256;
      if(operatorRecovery.receipt_key!==t.receipt_key||
        createHash("sha256").update(bytes).digest("hex")!==sha||
        queue.snapshot().items.some(x=>x.file_sha256===sha)){
        stopped="reconciliation_required";return summary();
      }
      let observation;
      try{
        const base=parseSabyExportXlsx(bytes,t.owner,{expectedSelection:t.selected_request});
        need(base.file_sha256===sha,"OPERATOR_FILE_HASH");
        await operatorRecovery.prepare(t);
        const parsed=await parse(bytes,t.owner,t);
        need(parsed?.file_sha256===sha&&parsed.identity?.status==="matched_export"&&
          parsed.identity.inn===t.owner.inn&&parsed.identity.kpp===t.owner.kpp&&
          sabyNameMatches(t.owner.name,parsed.identity.name),"OPERATOR_FILE_IDENTITY");
        observation={...parsed,file_source:"operator_supplied"};
      }catch(error){
        const code=typeof error?.message==="string"&&/^SABY_EXPORT_[A-Z_]{1,90}$/.test(error.message)?
          error.message:"REDACTED_FAILURE";
        onDiagnostic({stage:"operator_file_rejected",inn:t.owner.inn,reason:code});
        stopped="reconciliation_required";return summary();
      }
      await persistObservation(t,observation);
      await queue.parsedFromOperatorFile(t.id,t.receipt_key,observation,{
        operatorConfirmed:true,expectedSha256:sha
      });
      onDiagnostic({stage:"operator_file_reconciled",inn:t.owner.inn,file_sha256:sha,
        file_source:"operator_supplied",new_save:false,automated_download:false});
    }else{
      if(recoverDownload!==true||typeof adapter.recoverReady!=="function"){
        stopped="reconciliation_required";return summary();
      }
      let proof;
      try{proof=await adapter.recoverReady(t);}catch{/* exact receipt unavailable; preserve original intent */}
      if(proof?.status!=="ready"||proof.receipt_key!==t.receipt_key){
        stopped="reconciliation_required";return summary();
      }
      await queue.reconcileDownloadReady(t.id,t.receipt_key,{verifiedReady:true});
    }
  }
  const notifyTerminal=async(t,observation)=>{
    if(!afterTerminal)return;
    // The receipt and observation/fallback are already durable. A
    // supplement failure never changes them into a failed download.
    const committed=queue.snapshot().items.find(x=>x.id===t.id);
    need(committed&&["parsed","fallback"].includes(committed.state)&&queue.pending()===0,"INLINE_TERMINAL");
    try{await afterTerminal(committed,observation);}
    catch{stopped="post_terminal_error";onDiagnostic({stage:"inline_repair_stopped",inn:t.owner.inn,
      reason:"supplement_unavailable",new_save:false});}
    if(stopAfterTerminal)stopped="post_terminal_error";
  };
  const finishReady=async(t)=>{
    let download,observation;
    try{download=await adapter.download(t);}
    catch{await uncertain(t,"download_failed");return;}
    if(download?.receipt_key!==t.receipt_key||!Buffer.isBuffer(download?.bytes)){
      await uncertain(t,"download_failed");return;
    }
    const bytes=download.bytes;
    try{observation=await parse(bytes,t.owner,t);}
    catch(error){
      const code=typeof error?.message==="string"&&/^SABY_EXPORT_[A-Z_]{1,90}$/.test(error.message)?
        error.message:"REDACTED_FAILURE";
      try{onDiagnostic({stage:"export_parse_failed",inn:t.owner.inn,reason:code});}catch{/* preserve fallback */}
      // The completed source notification is already known, but its file
      // is invalid. Persist only bounded, privacy-safe diagnostics before
      // terminal fallback. A failed write is fail-closed; never replay Save.
      if(persistRejected)await persistRejected(t,{reason:code,file_sha256:createHash("sha256").update(bytes).digest("hex"),
        byte_count:bytes.length});
      await queue.fallback(t.id,"parse_failed",{confirmedTerminal:true});await notifyTerminal(t,null);return;
    }
    const identity=observation?.identity;
    if(identity?.status!=="matched_export"||identity.inn!==t.owner.inn||
       identity.kpp!==t.owner.kpp||!sabyNameMatches(t.owner.name,identity.name)||
       !/^[a-f0-9]{64}$/.test(observation.file_sha256||"")||
       queue.snapshot().items.some(x=>x.file_sha256===observation.file_sha256)){
      if(persistRejected)await persistRejected(t,{reason:"SABY_EXPORT_FILE_MISMATCH",
        file_sha256:createHash("sha256").update(bytes).digest("hex"),byte_count:bytes.length});
      await queue.fallback(t.id,"file_mismatch",{confirmedTerminal:true});await notifyTerminal(t,null);return;
    }
    // Must be durable/idempotent by ticket id and file SHA. If process
    // dies before ledger.parsed, resume downloads this same receipt, not
    // another export; no raw workbook contents enter the ledger.
    await persistObservation(t,observation);
    await queue.parsed(t.id,t.receipt_key,observation);
    await notifyTerminal(t,observation);
  };
  while(!stopped){
    let progress=false;
    // Poll each known receipt, then consume completed files. UI adapter
    // calls never overlap. Server-side report generation may overlap.
    for(const t of queue.snapshot().items.filter(t=>active.has(t.state))){
      if(t.state==="ready"){await finishReady(t);progress=true;if(stopped)break;continue;}
      if(t.state!=="submitted"){stopped="reconciliation_required";break;}
      let status;
      try{status=await adapter.poll(t);}
      catch{await uncertain(t,"manual_review");break;}
      if(status?.receipt_key!==t.receipt_key){await uncertain(t,"manual_review");break;}
      if(status.status==="ready"){
        const ready=await queue.ready(t.id,t.receipt_key);
        await finishReady(ready);progress=true;
      }else if(status.status==="failed"&&status.confirmed_terminal===true&&terminalReasons.has(status.reason)){
        await queue.fallback(t.id,status.reason,{confirmedTerminal:true});progress=true;
        if(status.reason==="service_limit")stopped="service_limit";
        else if(stopAfterTerminal)stopped="post_terminal_error";
      }else if(status.status!=="pending")await uncertain(t,"manual_review");
      if(stopped)break;
    }
    if(stopped)break;
    // Fill the bounded export window without waiting for older files.
    // The verified owner is obtained immediately before reserving, and
    // the adapter rechecks the same live card before its export action.
    while(queue.pending()<maxPending&&!stopped){
      const row=plan.find(r=>!excluded.has(r.inn)&&!review.some(x=>x.inn===r.inn));
      if(!row)break;
      if(beforeCompany)await beforeCompany(row);
      let owner,selected,decision=null,preError=null,phase="open",retried=false;
      const prepare=async()=>{
        phase="open";
        owner=await adapter.openVerified(row);
        if(owner?.verified!==true||owner.inn!==row.inn||!sabyNameMatches(row.name,owner.name)||
          !/^\d{9}$/.test(owner.kpp||""))throw Error("SABY_EXPORT_PIPELINE_IDENTITY_UNVERIFIED");
        if(selective){
          phase="routing";
          const evidence=await selectiveRouting.readEvidence(structuredClone(owner),structuredClone(row));
          const choose=selectiveRouting.policy===SABY_WORKBOOK_VISIBLE_POLICY?selectSabyWorkbookVisibleRoute:selectSabyLargeFleetRoute;
          decision=choose({owner,evidence,needsFleet:await selectiveRouting.needsFleet(structuredClone(row))});
          if(decision.route==="card")return;
        }
        phase="selection";
        selected=normalizeSabyExportSelection(await adapter.prepareExport(owner,structuredClone(SABY_EXPORT_REQUEST)));
        if(!selected)throw Error("SABY_EXPORT_PIPELINE_SELECTION_UNVERIFIED");
      };
      try{await prepare();}catch(error){preError=error;}
      if(preError&&phase!=="routing"&&recoverPreSubmit&&queue.pending()===0){
        // No reservation exists and these adapter methods cannot Save.
        // Only the concrete adapter may positively reset its own UI.
        // Never repeat a server submission or an unresolved receipt.
        let restored=false;
        try{restored=await recoverPreSubmit({row,phase,error:preError})===true;}catch{}
        if(restored){
          onDiagnostic({stage:"pre_submit_retry",inn:row.inn,phase,new_save:false});
          preError=null;retried=true;
          try{await prepare();}catch(error){preError=error;}
        }
      }
      if(preError){
        const reason=phase==="open"&&classifyCardError?await classifyCardError(preError,{row,retried}):null;
        if(queue.pending()===0&&isSabyExportDeferredReason(reason)){
          const record={inn:row.inn,reason};
          await persistDeferred(record);
          review.push(record);progress=true;consecutiveDeferred++;
          onDiagnostic({stage:"export_company_deferred",...record,new_save:false});
          if(consecutiveDeferred>=maxConsecutiveDeferred){
            stopped="company_review_circuit";break;
          }
          continue;
        }
        if(phase==="routing"){stopped="selective_route_unverified";break;}
        review.push({inn:row.inn,reason:phase==="open"?"card_unavailable":"selection_unverified"});
        stopped=phase==="open"?"card_open_error":"selection_unverified";break;
      }
      if(selective){
        // Persist the actual fresh route decision before starting its
        // expensive work. Storage errors propagate; no implicit retry.
        await selectiveRouting.persistRoute({owner:structuredClone(owner),decision:structuredClone(decision)});
        onDiagnostic({stage:"selective_route",inn:row.inn,route:decision.route,reason:decision.reason,
          navigation_total:decision.navigation_total,new_save:false});
        if(decision.route==="card"){
          const current=await adapter.takeUnsubmittedCard(owner);
          need(current,"SELECTIVE_CARD_OWNER");
          const observation=await selectiveRouting.collectCard({owner:structuredClone(owner),row:structuredClone(row),
            decision:structuredClone(decision),card:current,page:adapter.currentPage()});
          need(observation?.inn===row.inn&&["verified","review"].includes(observation.status)&&
            (observation.status==="review"||observation.owner_proof==="fresh_scoped_owner"&&
              observation.owner?.inn===owner.inn&&observation.owner?.kpp===owner.kpp&&
              observation.owner?.source_url===owner.source_url&&sabyNameMatches(owner.name,observation.owner.name)),
            "SELECTIVE_CARD_RESULT");
          await selectiveRouting.persistCard({owner:structuredClone(owner),decision:structuredClone(decision),observation});
          excluded.add(row.inn);
          cardOnly.push({inn:row.inn,status:observation.status,reason:decision.reason});
          progress=true;
          consecutiveDeferred=observation.status==="review"?consecutiveDeferred+1:0;
          if(consecutiveDeferred>=maxConsecutiveDeferred)stopped="company_review_circuit";
          continue;
        }
      }
      consecutiveDeferred=0;
      const ticket=await queue.reserve(owner,selected);
      excluded.add(row.inn);
      let receipt;
      // Adapter must recheck the same owner AND exact selected set
      // immediately before its one submission click. After the click an
      // unproven selection/receipt is ambiguous, not a reason to retry.
      try{receipt=await adapter.submit(ticket,structuredClone(ticket.selected_request));}
      catch{await uncertain(ticket,"submission_uncertain");break;}
      if(receipt?.status==="submitted"){
        if(!sameSabyExportSelection(ticket.selected_request,receipt.selected_request)){
          await uncertain(ticket,"submission_uncertain");break;
        }
        let submitted;
        try{submitted=await queue.submitted(ticket.id,receipt.receipt_key);}
        catch(error){
          // A duplicate or missing receipt is ambiguous. A failed
          // durable write also leaves a reserved intent for recovery.
          await uncertain(ticket,"submission_uncertain");break;
        }
        if(afterSubmitted){
          const next=plan.find(r=>!excluded.has(r.inn)&&!review.some(x=>x.inn===r.inn));
          try{await afterSubmitted(submitted,next?structuredClone(next):null);}
          catch{
            // The receipt is already durable: finish it, but never
            // start another Save after an unexpected overlap failure.
            stopAfterTerminal=true;
            onDiagnostic({stage:"lookup_overlap_start_failed",inn:ticket.owner.inn,new_save:false});
          }
        }
      }else if(receipt?.status==="failed"&&receipt.confirmed_terminal===true&&terminalReasons.has(receipt.reason)){
        await queue.fallback(ticket.id,receipt.reason,{confirmedTerminal:true});
        if(receipt.reason==="service_limit")stopped="service_limit";
      }else{await uncertain(ticket,"submission_uncertain");break;}
      progress=true;
    }
    if(stopped)break;
    if(queue.pending()===0&&plan.every(r=>excluded.has(r.inn)||review.some(x=>x.inn===r.inn)))break;
    if(progress)idle=0;
    else if(++idle>=maxIdlePolls){stopped="poll_budget_exhausted";break;}
    if(!progress)await wait(pollMs);
  }
  return summary();
}
