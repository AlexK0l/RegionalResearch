// Explicit recovery of a stopped isolated pilot. The original plan,
// manifest and all earlier observations are immutable; the caller
// archives the previous report/ledger before any new action.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {createSabyExportQueue} from "./sabyExportQueue.js";
import {validateSabyExportPilot} from "./sabyExportPilot.js";
import {sabyInn,sabyNameMatches} from "./sabyEnrichment.js";
import {sameSabyExportSelection} from "./sabyExportPolicy.js";
import {validSabyExportDeferredReview,isSabyExportDeferredReason} from "./sabyExportDeferred.js";
import {validateSabyExportRejections} from "./sabyExportRejection.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_RESUME_"+c);};
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const sha=x=>createHash("sha256").update(x).digest("hex");
const sameJson=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const preSubmitStops=new Map([["card_open_error","card_unavailable"],["selection_unverified","selection_unverified"]]);
export function readSabyResumeFile(file,{max=32*1024*1024}={}){
  const st=fs.lstatSync(file);
  need(st.isFile()&&st.size>0&&st.size<=max,"PRIVATE_FILE");
  const bytes=fs.readFileSync(file);
  need(bytes.length===st.size,"FILE_CHANGED");
  return {value:JSON.parse(bytes.toString("utf8")),sha:sha(bytes)};
}
export function loadSabyExportResume(dir,pilotPath){
  const root=fs.realpathSync(path.dirname(dir));
  need(path.dirname(dir)===root&&/^result-\d+$/.test(path.basename(dir))&&
    fs.lstatSync(dir).isDirectory()&&path.dirname(pilotPath)===root&&
    path.basename(pilotPath)==="pilot-"+path.basename(dir).slice(7)+".json","PATH");
  const plan=readSabyResumeFile(pilotPath),pilot=validateSabyExportPilot(plan.value);
  const manifest=readSabyResumeFile(path.join(dir,"run.json"));
  need(!["single_visit_gaps_v1","single_visit_gaps_v2"].includes(manifest.value.strategy),"INLINE_RECONCILIATION_REQUIRED");
  const old=readSabyResumeFile(path.join(dir,"report.json"));
  const saved=readSabyResumeFile(path.join(dir,"ledger.json"));
  const run=manifest.value,report=old.value;
  const samples=pilot.cohort.selected.map(e=>({inn:sabyInn(e.row["ИНН"]),name:String(e.row["Организация"]).trim()}));
  const ids=samples.map(x=>x.inn);
  need(run.version===1&&report.version===1&&run.max_pending===1&&report.max_pending===1&&
    /^[a-f0-9]{40}$/.test(run.commit||"")&&/^[a-f0-9]{40}$/.test(report.commit||"")&&
    run.commit===(report.origin_commit??report.commit)&&
    run.pilot_sha256===plan.sha&&report.pilot_sha256===plan.sha&&sameJson(run.companies,ids)&&
    Number.isSafeInteger(report.wall_ms)&&report.wall_ms>0&&
    (report.cumulative_wall_ms===undefined||Number.isSafeInteger(report.cumulative_wall_ms)&&report.cumulative_wall_ms>=report.wall_ms)&&
    (report.resume_count===undefined||Number.isSafeInteger(report.resume_count)&&report.resume_count>=1)&&
    report.production_sqlite_writes===0&&report.openai_requests===0&&
    (["download_failed","reconciliation_required","company_review_circuit","preflight_failed"].includes(report.stopped)||preSubmitStops.has(report.stopped))&&
    Array.isArray(report.review)&&Array.isArray(report.states)&&
    Array.isArray(report.observations)&&Array.isArray(report.unprocessed),"MANIFEST");
  const ledger=createSabyExportQueue({snapshot:saved.value,maxPending:1,persist:async()=>{}}).snapshot();
  const active=ledger.items.filter(x=>!["parsed","fallback"].includes(x.state));
  const deferred=report.review.filter(r=>isSabyExportDeferredReason(r?.reason));
  const transient=report.review.filter(r=>!isSabyExportDeferredReason(r?.reason));
  const deferredIds=new Set(deferred.map(r=>r.inn));
  need(deferredIds.size===deferred.length&&deferred.every(r=>validSabyExportDeferredReview(r)&&
    ids.includes(r.inn)&&!ledger.items.some(t=>t.owner.inn===r.inn)),"DEFERRED_REVIEW");
  for(const r of deferred){
    const d=readSabyResumeFile(path.join(dir,"review-"+r.inn+".json")).value;
    need(d.version===1&&d.pilot_sha256===plan.sha&&sameJson(d.review,r)&&d.new_save===false,"DEFERRED_EVIDENCE");
  }
  for(const name of fs.readdirSync(dir)){
    const m=name.match(/^review-(\d{10})\.json$/);
    if(m)need(deferredIds.has(m[1]),"ORPHAN_REVIEW");
  }
  const attemptIds=ids.filter(inn=>!deferredIds.has(inn));
  const circuit=report.stopped==="company_review_circuit";
  const preflight=report.stopped==="preflight_failed";
  const continuing=preflight||circuit||preSubmitStops.has(report.stopped);
  const ticket=continuing?null:active[0];
  if(continuing){
    // No browser click can have been authorized for the reviewed company
    // because reserve is persisted first. Never reinterpret an uncertain,
    // submitted, ready, or fallback ticket as an unsubmitted company.
    const terminal=t=>["parsed","fallback"].includes(t.state)&&t.reason!=="service_limit";
    const prefix=ids.slice(0,ledger.items.length+deferred.length);
    need(active.length===0&&ledger.items.length<attemptIds.length&&ledger.items.every(terminal)&&
      sameJson(ledger.items.map(t=>t.owner.inn),attemptIds.slice(0,ledger.items.length))&&
      prefix.every(inn=>ledger.items.some(t=>t.owner.inn===inn)||deferredIds.has(inn))&&
      (preflight?ledger.items.length===0&&report.review.length===0:
        circuit?transient.length===0&&deferred.length>=3:
        transient.length===1&&transient[0]?.reason===preSubmitStops.get(report.stopped)&&
        transient[0]?.inn===attemptIds[ledger.items.length]&&
        ids.indexOf(transient[0].inn)===prefix.length),"PRE_SUBMIT_CONTINUATION");
  }else{
    need(transient.length===0&&active.length===1&&ticket.state==="uncertain"&&ticket.reason==="download_failed"&&hex(ticket.receipt_key),"NO_ACKNOWLEDGED_DOWNLOAD");
    if(deferred.length)need(sameJson(ledger.items.map(t=>t.owner.inn),attemptIds.slice(0,ledger.items.length))&&
      ticket.owner.inn===ids[ledger.items.length+deferred.length-1],"DEFERRED_RECEIPT_ORDER");
  }
  need(ledger.items.every(t=>samples.some(s=>s.inn===t.owner.inn&&sabyNameMatches(s.name,t.owner.name)))&&
    report.states.length===ledger.items.length&&ledger.items.every(t=>report.states.some(s=>s.inn===t.owner.inn&&
      s.state===t.state&&(s.reason??null)===(t.reason??null)&&
      (s.file_source??null)===(t.file_source??null))),"LEDGER_REPORT");
  const remaining=attemptIds.filter(inn=>!ledger.items.some(t=>t.owner.inn===inn));
  const unprocessed=remaining.filter(inn=>!report.review.some(r=>r.inn===inn));
  need(sameJson(report.unprocessed,unprocessed),"REMAINING_PLAN");
  const parsed=ledger.items.filter(t=>t.state==="parsed");
  need(report.observations.length===parsed.length,"OBSERVATIONS");
  for(const t of parsed){
    const obs=readSabyResumeFile(path.join(dir,"observation-"+t.id+".json")).value;
    need(obs.id===t.id&&obs.inn===t.owner.inn&&obs.file_sha256===t.file_sha256&&obs.identity==="matched_export"&&
      (obs.file_source??null)===(t.file_source??null)&&
      sameSabyExportSelection(obs.selected_request,t.selected_request)&&report.observations.some(x=>sameJson(x,obs)),"OBSERVATION");
    if(ids.length===30){
      const comparison=readSabyResumeFile(path.join(dir,"comparison-"+t.id+".json")),c=comparison.value;
      need(obs.comparison_sha256===comparison.sha&&c.id===t.id&&c.inn===t.owner.inn&&c.file_sha256===t.file_sha256&&
        c.owner?.kpp===t.owner.kpp&&c.owner?.source_url===t.owner.source_url&&
        c.file_source===(t.file_source??"automated"),"COMPARISON_EVIDENCE");
    }
  }
  // An interrupted sink write requires explicit reconciliation, not
  // overwriting the old observation or fabricating a second one.
  // A supplement is durably written before reserve: an orphan supplement
  // blocks continuation even if the old report otherwise looks complete.
  validateSabyExportRejections(dir,ledger.items,readSabyResumeFile);
  const parsedIds=new Set(parsed.map(t=>t.id)),ledgerIds=new Set(ledger.items.map(t=>t.id));
  for(const name of fs.readdirSync(dir)){
    const match=name.match(/^(observation|vehicle-evidence|supplement|comparison)-([a-f0-9-]{36})\.json$/);
    if(!match)continue;
    need(ledgerIds.has(match[2]),"ORPHAN_ARTIFACT");
    if(match[1]!=="supplement")need(parsedIds.has(match[2]),"OBSERVATION_ALREADY_EXISTS");
  }
  if(continuing)for(const t of parsed){
    const e=readSabyResumeFile(path.join(dir,"vehicle-evidence-"+t.id+".json")).value;
    need(e.id===t.id&&e.inn===t.owner.inn&&e.file_sha256===t.file_sha256&&
      (e.file_source??null)===(t.file_source??null),"VEHICLE_EVIDENCE");
  }
  const supplementFile=ticket?path.join(dir,"supplement-"+ticket.id+".json"):null;
  const priorSupplement=supplementFile&&fs.existsSync(supplementFile)?readSabyResumeFile(supplementFile).value:null;
  return {pilot,pilotSha:plan.sha,samples,ledger,ticket,run,report,priorSupplement,
    mode:continuing?"continue_unsubmitted":"recover_download",remaining,deferred,
    originalHashes:{manifest:manifest.sha,report:old.sha,ledger:saved.sha}};
}
