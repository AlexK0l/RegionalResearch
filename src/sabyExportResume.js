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
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_RESUME_"+c);};
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const sha=x=>createHash("sha256").update(x).digest("hex");
const sameJson=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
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
    ["download_failed","reconciliation_required"].includes(report.stopped)&&
    Array.isArray(report.review)&&report.review.length===0&&Array.isArray(report.states)&&
    Array.isArray(report.observations)&&Array.isArray(report.unprocessed),"MANIFEST");
  const ledger=createSabyExportQueue({snapshot:saved.value,maxPending:1,persist:async()=>{}}).snapshot();
  const active=ledger.items.filter(x=>!["parsed","fallback"].includes(x.state));
  const ticket=active[0];
  need(active.length===1&&ticket.state==="uncertain"&&ticket.reason==="download_failed"&&hex(ticket.receipt_key),"NO_ACKNOWLEDGED_DOWNLOAD");
  need(ledger.items.every(t=>samples.some(s=>s.inn===t.owner.inn&&sabyNameMatches(s.name,t.owner.name)))&&
    report.states.length===ledger.items.length&&ledger.items.every(t=>report.states.some(s=>s.inn===t.owner.inn&&
      s.state===t.state&&(s.reason??null)===(t.reason??null))),"LEDGER_REPORT");
  const unprocessed=ids.filter(inn=>!ledger.items.some(t=>t.owner.inn===inn));
  need(sameJson(report.unprocessed,unprocessed),"REMAINING_PLAN");
  const parsed=ledger.items.filter(t=>t.state==="parsed");
  need(report.observations.length===parsed.length,"OBSERVATIONS");
  for(const t of parsed){
    const obs=readSabyResumeFile(path.join(dir,"observation-"+t.id+".json")).value;
    need(obs.id===t.id&&obs.inn===t.owner.inn&&obs.file_sha256===t.file_sha256&&obs.identity==="matched_export"&&
      (obs.file_source??null)===(t.file_source??null)&&
      sameSabyExportSelection(obs.selected_request,t.selected_request)&&report.observations.some(x=>sameJson(x,obs)),"OBSERVATION");
  }
  // An interrupted sink write requires explicit reconciliation, not
  // overwriting the old observation or fabricating a second one.
  for(const name of ["observation-"+ticket.id+".json","vehicle-evidence-"+ticket.id+".json"])
    need(!fs.existsSync(path.join(dir,name)),"OBSERVATION_ALREADY_EXISTS");
  const supplementFile=path.join(dir,"supplement-"+ticket.id+".json");
  const priorSupplement=fs.existsSync(supplementFile)?readSabyResumeFile(supplementFile).value:null;
  return {pilot,pilotSha:plan.sha,samples,ledger,ticket,run,report,priorSupplement,
    originalHashes:{manifest:manifest.sha,report:old.sha,ledger:saved.sha}};
}
