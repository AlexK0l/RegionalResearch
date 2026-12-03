// Read-only single-visit journal validation. A terminal receipt is not a
// successful supplement. No unresolved Save is replayed, even after a crash.
import fs from "node:fs";
import path from "node:path";
import {createSabyExportQueue} from "./sabyExportQueue.js";
import {readSabyResumeFile} from "./sabyExportResume.js";
import {validateSabyExportPilot} from "./sabyExportPilot.js";
import {sameSabyExportSelection} from "./sabyExportPolicy.js";
import {sabyInn,sabyNameMatches} from "./sabyEnrichment.js";
import {validSabyExportDeferredReview} from "./sabyExportDeferred.js";
import {validateSabyExportRejections} from "./sabyExportRejection.js";
import {planSabyExportGaps,mergeSabyExportGapEvidence,summarizeSabyExportGapRepair} from "./sabyExportGapPlan.js";
import {validateSabySameVisitFleetProof,combineSabySameVisitCategoryProof} from "./sabyExportSameVisitFleet.js";
import {combineSabyPendingFinance} from "./sabyExportPendingFinance.js";
import {validateSabyReceiptSidecars} from "./sabyExportReceiptAudit.js";

export const SABY_SINGLE_VISIT="single_visit_gaps_v2";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_INLINE_"+c);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const sha40=x=>typeof x==="string"&&/^[a-f0-9]{40}$/.test(x);
const ms=x=>Number.isSafeInteger(x)&&x>=0;
const date=x=>typeof x==="string"&&Number.isFinite(Date.parse(x));
const read=(dir,name)=>readSabyResumeFile(path.join(dir,name));
const terminal=t=>hex(t.receipt_key)&&(t.state==="parsed"||
  t.state==="fallback"&&["parse_failed","file_mismatch"].includes(t.reason));
const sameOwner=(a,b)=>a?.inn===b?.inn&&a?.kpp===b?.kpp&&
  a?.source_url===b?.source_url&&sabyNameMatches(a?.name,b?.name);
const stops=new Set([null,"interrupted","preflight_failed","post_terminal_error",
  "company_review_circuit","card_open_error","selection_unverified"]);
const transientReasons=new Map([["card_open_error","card_unavailable"],
  ["selection_unverified","selection_unverified"]]);

// Each new v2 sidecar is bound to the exact durable comparison, pre-Save
// evidence and rejected-file diagnostic (if any), not a mutable live card.
export function readSabySingleVisitTicket(dir,t){
  need(terminal(t),"UNRESOLVED_RECEIPT");
  const supplement=read(dir,"supplement-"+t.id+".json"),s=supplement.value;
  need(sameOwner(s.owner,t.owner)&&s.owner.verified_at===t.owner.verified_at&&
    date(s.observed_at)&&Date.parse(s.observed_at)>=Date.parse(t.owner.verified_at)&&
    Date.parse(s.observed_at)<=Date.parse(t.created_at)&&
    Date.parse(t.created_at)-Date.parse(s.observed_at)<=180000,"SUPPLEMENT_OWNER");
  let observation=null,candidate=null,vehicle=null,comparison_sha256=null,vehicle_sha256=null,rejection_sha256=null;
  if(t.state==="parsed"){
    observation=read(dir,"observation-"+t.id+".json").value;
    const c=read(dir,"comparison-"+t.id+".json"),v=read(dir,"vehicle-evidence-"+t.id+".json");
    candidate=c.value;vehicle=v.value;comparison_sha256=c.sha;vehicle_sha256=v.sha;
    need(observation.id===t.id&&observation.inn===t.owner.inn&&observation.identity==="matched_export"&&
      observation.file_sha256===t.file_sha256&&sameSabyExportSelection(observation.selected_request,t.selected_request)&&
      (observation.file_source??null)===(t.file_source??null)&&
      observation.comparison_sha256===c.sha&&observation.vehicle_evidence_sha256===v.sha&&
      observation.supplement_sha256===supplement.sha&&
      v.value.id===t.id&&v.value.inn===t.owner.inn&&v.value.file_sha256===t.file_sha256&&
      (v.value.file_source??null)===(t.file_source??null)&&
      candidate.id===t.id&&candidate.inn===t.owner.inn&&candidate.status==="verified"&&
      candidate.file_sha256===t.file_sha256&&candidate.file_source===(t.file_source??"automated")&&
      sameOwner(candidate.owner,t.owner)&&
      Boolean(candidate.fleet_section_unavailable)===Boolean(t.selected_request.fleet_unavailable)&&
      candidate.phones?.length===observation.phones&&candidate.emails?.length===observation.emails,
      "OBSERVATION");
    const pending=vehicle.live_evidence?.pending_finance_proof;
    if(pending||candidate.revenue_evidence_source!==undefined){
      const combined=combineSabyPendingFinance(t,s.financials,pending,observation.employees);
      need(combined&&candidate.revenue_evidence_source==="pending_same_visit"&&
        same(combined,vehicle.live_evidence.financials)&&
        candidate.revenue_rub===combined.revenue_rub&&candidate.revenue_year===combined.revenue_year&&
        candidate.employees===(observation.employees??combined.employees??null)&&
        candidate.employee_conflict===false,"PENDING_FINANCE_PROOF");
    }
  }else{
    const r=read(dir,"rejected-"+t.id+".json");
    need(r.value.id===t.id&&r.value.inn===t.owner.inn&&r.value.receipt_key===t.receipt_key&&
      hex(r.value.file_sha256),"REJECTED");
    rejection_sha256=r.sha;
  }
  return {candidate,observation,vehicle,comparison_sha256,vehicle_sha256,rejection_sha256,supplement_sha256:supplement.sha};
}
export function makeSabySingleVisitRow({ticket:t,evidence,reference,row,planSha,card=null,repairStatus,elapsedMs,
  fleetProof=null,categoryProof=null}){
  need(terminal(t)&&hex(planSha)&&ms(elapsedMs)&&
    sabyInn(row?.["ИНН"])===t.owner.inn&&reference?.inn===t.owner.inn,"ROW");
  const candidate=evidence.candidate,gaps=planSabyExportGaps(candidate,reference);
  need(gaps.reasons.length?
    ["same_visit_attempted","same_visit_unavailable","same_visit_interrupted"].includes(repairStatus):
    repairStatus==="not_needed","ROW_STATUS");
  need((repairStatus==="same_visit_attempted")===Boolean(card),"ROW_CARD");
  if(card?.status==="verified")need(card.owner_proof==="fresh_scoped_owner"&&
    sameOwner(card.owner,t.owner)&&date(card.owner_verified_at)&&
    Date.parse(card.owner_verified_at)>=Date.parse(t.owner.verified_at),"CARD_PROOF");
  const reconciledFleet=fleetProof?validateSabySameVisitFleetProof({ticket:t,evidence,reference,proof:fleetProof}):null;
  need(!fleetProof||reconciledFleet&&card?.status==="verified"&&repairStatus==="same_visit_attempted"&&
    Date.parse(fleetProof.owner.verified_at)>=Date.parse(card.owner_verified_at),"FLEET_PROOF");
  const reconciledCategories=categoryProof?combineSabySameVisitCategoryProof({ticket:t,evidence,reference,
    proof:categoryProof,card}):null;
  need(!categoryProof||!fleetProof&&reconciledCategories&&repairStatus==="same_visit_attempted","CATEGORY_PROOF");
  const merged=mergeSabyExportGapEvidence({candidate,card,reference,row,expectedOwner:t.owner,gaps,repairStatus,
    reconciledFleet,reconciledCategories,categoryProofVersion:categoryProof?.version??2});
  return {version:2,ticket_id:t.id,inn:t.owner.inn,receipt_key:t.receipt_key,terminal_state:t.state,
    file_sha256:t.file_sha256??null,pilot_sha256:planSha,comparison_sha256:evidence.comparison_sha256,
    vehicle_sha256:evidence.vehicle_sha256,rejection_sha256:evidence.rejection_sha256,
    supplement_sha256:evidence.supplement_sha256,elapsed_ms:elapsedMs,...merged,
    ...(card?{card_evidence:card}:{}),...(fleetProof?{fleet_index_proof:fleetProof}:{}),
    ...(categoryProof?{fleet_category_proof:categoryProof}:{})};
}
export function summarizeSabySingleVisit({ids,ledger,review,unprocessed,stopped,rows}){
  const deferred=review.filter(validSabyExportDeferredReview);
  const receipts=ledger.items.filter(terminal);
  const accounted=new Set([...receipts.map(t=>t.owner.inn),...deferred.map(r=>r.inn)]);
  const histogram={};
  for(const r of review)histogram[r.reason]=(histogram[r.reason]||0)+1;
  const complete=stopped===null&&unprocessed.length===0&&accounted.size===ids.length&&
    receipts.length===ledger.items.length&&rows.length===receipts.length&&
    new Set(rows.map(r=>r.inn)).size===rows.length&&
    receipts.every(t=>rows.some(r=>r.ticket_id===t.id&&r.inn===t.owner.inn));
  return {...summarizeSabyExportGapRepair(rows),planned_companies:ids.length,
    receipt_rows:rows.length,deferred_companies:deferred.length,
    terminal_exports:receipts.length,parsed_exports:receipts.filter(t=>t.state==="parsed").length,
    rejected_exports:receipts.filter(t=>t.state==="fallback").length,
    accounted_companies:accounted.size,review_reasons:histogram,
    interrupted_repairs:rows.filter(r=>r.repair_status==="same_visit_interrupted").length,
    not_repaired:ids.filter(inn=>!rows.some(r=>r.inn===inn)),complete,acceptance_pass:false};
}
export function loadSabySingleVisitJournal(dir,pilotPath,{requireComplete=false,diagnosticUncertain=false}={}){
  need(typeof diagnosticUncertain==="boolean"&&(!diagnosticUncertain||!requireComplete),"DIAGNOSTIC_SCOPE");
  const root=fs.realpathSync(path.dirname(dir));
  need(path.dirname(dir)===root&&/^result-\d+$/.test(path.basename(dir))&&
    fs.lstatSync(dir).isDirectory()&&path.dirname(pilotPath)===root&&
    path.basename(pilotPath)==="pilot-"+path.basename(dir).slice(7)+".json","PATH");
  const plan=readSabyResumeFile(pilotPath),pilot=validateSabyExportPilot(plan.value);
  const manifest=read(dir,"run.json"),run=manifest.value,saved=read(dir,"ledger.json");
  const samples=pilot.cohort.selected.map(e=>({inn:sabyInn(e.row["ИНН"]),name:String(e.row["Организация"]).trim()}));
  const ids=samples.map(x=>x.inn);
  need(run.lookup_overlap===undefined||run.lookup_overlap==="two_page_one_receipt_v1","LOOKUP_OVERLAP_MANIFEST");
  need(run.version===1&&run.strategy===SABY_SINGLE_VISIT&&sha40(run.commit)&&run.max_pending===1&&
    run.pilot_sha256===plan.sha&&ids.length===30&&same(run.companies,ids),"MANIFEST");
  const ledger=createSabyExportQueue({snapshot:saved.value,maxPending:1,persist:async()=>{}}).snapshot();
  const unresolved=ledger.items.filter(t=>!terminal(t));
  // Deliberately separate READ-ONLY inspection from any resume or
  // completed-run gate. An unknown submission is not a terminal export.
  need(diagnosticUncertain?unresolved.length===1&&unresolved[0]===ledger.items.at(-1)&&
    unresolved[0].state==="uncertain"&&unresolved[0].reason==="submission_uncertain"&&!unresolved[0].receipt_key:
    unresolved.length===0,"UNRESOLVED_RECEIPT");
  need(ledger.items.every(t=>samples.some(s=>s.inn===t.owner.inn&&sabyNameMatches(s.name,t.owner.name))&&
    !(pilot.excluded_receipt_keys||[]).includes(t.receipt_key)),"LEDGER_OWNER");
  validateSabyExportRejections(dir,ledger.items,readSabyResumeFile);
  const files=fs.readdirSync(dir);
  validateSabyReceiptSidecars(dir,ledger.items,files,readSabyResumeFile);
  // A partial atomic write or unrecognized/orphan evidence is not
  // automatically removed. An operator must reconcile it offline.
  need(!files.some(n=>n.endsWith(".tmp")),"PARTIAL_WRITE");
  const deferred=[];
  for(const name of files.filter(n=>n.startsWith("review-"))){
    const inn=name.match(/^review-(\d{10})\.json$/)?.[1],r=read(dir,name).value;
    need(ids.includes(inn)&&validSabyExportDeferredReview(r.review)&&r.review.inn===inn&&
      r.version===1&&r.pilot_sha256===plan.sha&&r.new_save===false,"DEFERRED");
    deferred.push(r.review);
  }
  deferred.sort((a,b)=>ids.indexOf(a.inn)-ids.indexOf(b.inn));
  const accounted=new Set([...ledger.items.map(t=>t.owner.inn),...deferred.map(r=>r.inn)]);
  need(accounted.size===ledger.items.length+deferred.length&&
    ids.slice(0,accounted.size).every(inn=>accounted.has(inn))&&
    same(ledger.items.map(t=>t.owner.inn),ids.filter(inn=>accounted.has(inn)&&!deferred.some(r=>r.inn===inn))),
    "PLAN_ORDER");
  const remaining=ids.slice(accounted.size);
  for(const name of files.filter(n=>/^(?:observation|comparison|vehicle-evidence|supplement|rejected|inline-repair)-/.test(n))){
    const m=name.match(/^(observation|comparison|vehicle-evidence|supplement|rejected|inline-repair)-([a-f0-9-]{36})\.json$/);
    const t=m&&ledger.items.find(x=>x.id===m[2]);
    need(t&&(m[1]==="supplement"||m[1]==="inline-repair"&&terminal(t)||
      (m[1]==="rejected"?t.state==="fallback":t.state==="parsed")),"ORPHAN_ARTIFACT");
  }
  const observations=[],inlineRows=[],missingRows=[];
  for(const t of ledger.items){
    const i=ids.indexOf(t.owner.inn),reference=pilot.references[i],row=pilot.cohort.selected[i].row;
    if(!terminal(t)){
      const s=read(dir,"supplement-"+t.id+".json").value;
      need(diagnosticUncertain&&sameOwner(s.owner,t.owner)&&s.owner.verified_at===t.owner.verified_at&&
        date(s.observed_at)&&Date.parse(s.observed_at)>=Date.parse(t.owner.verified_at)&&
        Date.parse(s.observed_at)<=Date.parse(t.created_at)&&
        Date.parse(t.created_at)-Date.parse(s.observed_at)<=180000,"UNCERTAIN_SUPPLEMENT");
      continue;
    }
    const evidence=readSabySingleVisitTicket(dir,t);
    if(evidence.observation)observations.push(evidence.observation);
    const filename="inline-repair-"+t.id+".json";
    if(files.includes(filename)){
      const old=read(dir,filename).value;
      const rebuilt=makeSabySingleVisitRow({ticket:t,evidence,reference,row,planSha:plan.sha,
        card:old.card_evidence??null,repairStatus:old.repair_status,elapsedMs:old.elapsed_ms,
        fleetProof:old.fleet_index_proof??null,categoryProof:old.fleet_category_proof??null});
      need(same(old,rebuilt),"ROW_PROJECTION");inlineRows.push(old);
    }else{
      // Only the very last accounted company may have committed the
      // receipt but not its post-terminal supplement. Never revisit it
      // as though the old authenticated card were still open.
      need(i===accounted.size-1&&missingRows.length===0,"MISSING_ROW");
      const gaps=planSabyExportGaps(evidence.candidate,reference);
      missingRows.push(makeSabySingleVisitRow({ticket:t,evidence,reference,row,planSha:plan.sha,
        repairStatus:gaps.reasons.length?"same_visit_interrupted":"not_needed",elapsedMs:0}));
    }
  }
  const states=ledger.items.map(t=>({inn:t.owner.inn,state:t.state,reason:t.reason,
    ...(t.file_source?{file_source:t.file_source}:{})}));
  const persisted=files.includes("report.json")?read(dir,"report.json"):null;
  let report;
  if(persisted){
    report=persisted.value;
    need(report.version===1&&report.strategy===SABY_SINGLE_VISIT&&sha40(report.commit)&&
      run.commit===(report.origin_commit??report.commit)&&report.pilot_sha256===plan.sha&&
      run.lookup_overlap===report.lookup_overlap&&
      report.max_pending===1&&report.production_sqlite_writes===0&&report.openai_requests===0&&
      report.profile_mode==="new_isolated"&&(diagnosticUncertain?report.stopped==="submission_uncertain":stops.has(report.stopped))&&ms(report.wall_ms)&&
      typeof report.timing_complete==="boolean"&&
      (report.timing_complete?ms(report.cumulative_wall_ms)&&report.cumulative_wall_ms>=report.wall_ms:
        report.cumulative_wall_ms===null)&&
      Array.isArray(report.review)&&Array.isArray(report.unprocessed)&&
      same(report.states,JSON.parse(JSON.stringify(states)))&&same(report.observations,observations),"REPORT");
    const local=report.review.filter(validSabyExportDeferredReview),transient=report.review.filter(r=>!validSabyExportDeferredReview(r));
    need(same(local,deferred)&&
      (transientReasons.has(report.stopped)?transient.length===1&&transient[0].inn===remaining[0]&&
        transient[0].reason===transientReasons.get(report.stopped):transient.length===0)&&
      same(report.unprocessed,remaining.filter(inn=>!transient.some(r=>r.inn===inn)))&&
      (missingRows.length===0||report.stopped==="post_terminal_error"),"REPORT_REVIEW");
    const summary=summarizeSabySingleVisit({ids,ledger,review:report.review,
      unprocessed:report.unprocessed,stopped:report.stopped,rows:inlineRows});
    need(same(report.inline_repair,summary),"REPORT_SUMMARY");
  }else{
    need(!diagnosticUncertain,"DIAGNOSTIC_REPORT_REQUIRED");
    // An unreported segment has unknown elapsed time. This is safe
    // diagnostic continuation, NEVER a matched speed measurement.
    report={version:1,strategy:SABY_SINGLE_VISIT,commit:run.commit,max_pending:1,
      pilot_sha256:plan.sha,profile_mode:"new_isolated",stopped:"interrupted",wall_ms:null,
      cumulative_wall_ms:null,timing_complete:false,review:deferred,unprocessed:remaining,
      states:JSON.parse(JSON.stringify(states)),observations,production_sqlite_writes:0,openai_requests:0};
  }
  const complete=Boolean(persisted&&report.inline_repair.complete&&missingRows.length===0);
  need(!requireComplete||complete,"INCOMPLETE");
  return {pilot,pilotSha:plan.sha,samples,ledger,ticket:diagnosticUncertain?unresolved[0]:null,run,report,remaining,deferred,
    inlineRows,missingRows,complete,mode:diagnosticUncertain?"diagnostic_only":"inline_continue",priorSupplement:null,
    reportPresent:Boolean(persisted),originalHashes:{manifest:manifest.sha,report:persisted?.sha??null,ledger:saved.sha}};
}

// The browser must remain in SMOKE_ONLY for the isolated download guard.
// The card collector must use the full-category algorithm, not silently
// fall back to the legacy truck-only reader.
export function sabySingleVisitCollectionSettings(settings,{isolated,ready,scopedEmpty=true}={}){
  need(isolated===true&&ready===true&&settings?.headless===false&&settings.publicIdentityFallback===true,
    "COLLECTION_SCOPE");
  return {...settings,fleetTreeProductionOptIn:true,fleetTailClickOptIn:false,
    fleetScreenshotPath:"",scopedSearchEmpty:scopedEmpty===true,exportSettledZeroDefer:true};
}
