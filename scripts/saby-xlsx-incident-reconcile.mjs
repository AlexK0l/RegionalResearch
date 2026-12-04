// Read-only incident reconciliation using two immutable backup cursors
// and one current SQLite snapshot. No queue edits, lock acquisition,
// browser, network request, or OpenAI call. The actual current ledger
// is inspected without opening the mutation-capable export store.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
import {DatabaseSync} from "node:sqlite";
const need=(ok,c)=>{if(!ok)throw Error("SABY_INCIDENT_RECONCILE_"+c);};
const uuid=x=>typeof x==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const hash=x=>createHash("sha256").update(x).digest("hex");
const masks=["contacts","financials","trucks"];
const json=(f,max=64*1024*1024)=>{
  const stat=fs.lstatSync(f);
  need(stat.isFile()&&stat.size>0&&stat.size<=max&&fs.realpathSync(f)===f,"FILE");
  return JSON.parse(fs.readFileSync(f,"utf8"));
};
function readCheckpoint(f,id){
  need(fs.lstatSync(f).isFile()&&fs.realpathSync(f)===f,"DB_PATH");
  const db=new DatabaseSync(f,{readOnly:true,timeout:5000});
  try{
    db.exec("PRAGMA query_only=ON; PRAGMA busy_timeout=5000");
    const r=db.prepare("SELECT region,phase,status,pipeline_version,updated_at,payload FROM research_checkpoints WHERE id=?").get(id);
    need(r&&["saby","completed","priority"].includes(r.phase),"CHECKPOINT");
    const cp=JSON.parse(r.payload),s=cp.saby_pass_state;
    need(cp.final_result&&s?.strategy==="full_card_v3"&&uuid(s.xlsx_pipeline_id)&&
      Array.isArray(s.attempted)&&Array.isArray(s.planned_inns)&&s.full_card_attempts,"CURSOR");
    return {region:r.region,phase:r.phase,status:r.status,updated_at:r.updated_at,version:r.pipeline_version,state:s,result:cp.final_result};
  }finally{db.close();}
}
export function identifyIncidentVisits(before,after,report){
  const a=new Set(before.attempted),b=new Set(after.attempted);
  need(a.size===before.attempted.length&&b.size===after.attempted.length&&
    before.xlsx_pipeline_id===after.xlsx_pipeline_id&&
    JSON.stringify(before.planned_inns)===JSON.stringify(after.planned_inns)&&
    [...a].every(k=>b.has(k)),"CURSOR_CONTINUITY");
  const eqMask=(x,y)=>x&&y&&masks.every(k=>typeof x[k]==="boolean"&&x[k]===y[k]);
  for(const k of a)if(k.startsWith("full:")||k.startsWith("retry:"))
    need(eqMask(before.full_card_attempts[k],after.full_card_attempts[k]),"MASK_CHANGED");
  const added=[...b].filter(k=>!a.has(k));
  need(added.every(k=>/^full:\d{10}(?:\d{2})?$/.test(k))&&
    a.size===report.first_blocked_plan.visited&&b.size===report.full_attempted_at_backup&&
    report.first_blocked_plan.phase==="full","INCIDENT_BOUNDS");
  const logged=new Map(report.rows.map(r=>[r.phase+":"+r.inn,r]));
  need(logged.size===report.rows.length&&report.blocked_visits===logged.size&&
    [...logged].every(([k,r])=>added.includes(k)&&eqMask(r.original_mask,after.full_card_attempts[k]))&&
    added.length-logged.size===report.unaccounted_full_visits,"LOG_RECONCILIATION");
  return added.map(k=>({key:k,inn:k.slice(5),original_mask:after.full_card_attempts[k],
    logged:logged.has(k),backup_action:logged.get(k)?.action??"unlogged_checkpoint_visit"}));
}
async function main(){
  const [beforeDir,afterDir,reportPath,appPath,dbPath,ledgerPath,id,...rest]=process.argv.slice(2);
  need(beforeDir&&afterDir&&reportPath&&appPath&&dbPath&&ledgerPath&&uuid(id)&&!rest.length,"USAGE");
  const app=fs.realpathSync(appPath),report=json(fs.realpathSync(reportPath));
  need(report.source==="immutable_pre_fix_backup"&&report.job_id===id&&Array.isArray(report.rows),"REPORT");
  const before=readCheckpoint(path.join(fs.realpathSync(beforeDir),"checkpoints.sqlite"),id);
  const after=readCheckpoint(path.join(fs.realpathSync(afterDir),"checkpoints.sqlite"),id);
  need(before.region===after.region&&after.region===report.region&&before.version===after.version&&
    after.state.xlsx_pipeline_id===report.sweep_id,"BACKUP_IDENTITY");
  const incident=identifyIncidentVisits(before.state,after.state,report);
  const current=readCheckpoint(fs.realpathSync(dbPath),id),s=current.state;
  need(current.region===after.region&&current.version===after.version&&s.xlsx_pipeline_id===report.sweep_id&&
    JSON.stringify(s.planned_inns)===JSON.stringify(after.state.planned_inns),"LIVE_IDENTITY");
  const attempted=new Set(s.attempted);
  need(after.state.attempted.every(k=>attempted.has(k)),"LIVE_CURSOR_REGRESSED");
  const load=n=>import(pathToFileURL(path.join(app,"src",n)).href);
  const [{sabyEligibleRows,sabyInn,sabyWorkGaps,sabyStoredSectionCoverage},{acceptedLegalStatusProof},
    {fullCardLedger,fullCardNeeds},{createSabyExportQueue}]=await Promise.all([
      load("sabyEnrichment.js"),load("qualificationSafety.js"),load("sabyFullCardPolicy.js"),load("sabyExportQueue.js")]);
  const counts=fullCardLedger(structuredClone(s));
  const eligible=sabyEligibleRows(current.result,{includeAll:true,includeFinanceGaps:true,allCompanyFleets:true}).eligible;
  const byInn=new Map(eligible.map(e=>[sabyInn(e.row["ИНН"]),e]));
  const root=fs.realpathSync(ledgerPath);
  const dirs=fs.readdirSync(root,{withFileTypes:true}).filter(x=>x.isDirectory()&&hex(x.name))
    .map(x=>path.join(root,x.name,"sweep-"+s.xlsx_pipeline_id)).filter(x=>fs.existsSync(x));
  need(dirs.length===1&&fs.realpathSync(dirs[0])===dirs[0],"LEDGER");
  const dir=dirs[0];
  const queue=createSabyExportQueue({snapshot:json(path.join(dir,"ledger.json")),maxPending:2,
    persist:async()=>{throw Error("READ_ONLY");}});
  const tickets=new Map(queue.snapshot().items.map(t=>[t.owner.inn,t]));
  const totals={},rows=[];
  for(const v of incident){
    const entry=byInn.get(v.inn),t=tickets.get(v.inn);
    // A later final-quality exclusion is reported, not silently replayed.
    if(!entry){rows.push({...v,action:"not_in_current_eligible_rows"});continue;}
    const g=sabyWorkGaps(entry,{allVehicleCategories:true});
    const gaps=Object.fromEntries(masks.map(k=>[k,g[k]===true]));
    const empty=s.scoped_empty_searches?.[v.inn];
    const scopedEmpty=empty?.kind==="scoped_exact_query_empty_v1"&&
      empty.name===String(entry.row["Организация"]||"").trim()&&attempted.has(v.key);
    const retried=attempted.has("retry:"+v.inn);
    const needs=fullCardNeeds(g,"retry",counts.get(v.inn));
    const retryPending=s.phase_index<2&&!retried&&!scopedEmpty&&!acceptedLegalStatusProof(entry.row)&&
      masks.some(k=>needs[k]);
    let applied=false;
    if(t?.state==="parsed"){
      const x=json(path.join(dir,"observation-"+t.id+".json")),o=x.observation;
      need(x.version===1&&x.id===t.id&&x.receipt_key===t.receipt_key&&x.sha===hash(JSON.stringify(o))&&
        o.file_sha256===t.file_sha256&&o.identity?.status==="matched_export"&&
        o.identity.inn===v.inn&&o.identity.kpp===t.owner.kpp,"OBSERVATION");
      applied=sabyStoredSectionCoverage(entry.row).trusted&&
        entry.row.__evidence?.saby?.workbook_import?.file_sha256===t.file_sha256;
    }
    let action;
    if(t?.state==="parsed"&&!applied)action="parsed_local_import_review_no_new_save";
    else if(t&&!["parsed","fallback"].includes(t.state))action=t.receipt_key?"exact_receipt_pending":"unknown_submission_review";
    else if(acceptedLegalStatusProof(entry.row))action="legal_cessation";
    else if(!masks.some(k=>gaps[k]))action="complete_no_replay";
    else if(retryPending)action=!t&&needs.trucks&&v.inn.length===10?"normal_retry_may_export":"normal_retry_remaining_fields";
    else action="unresolved_after_existing_budget";
    rows.push({...v,action,gaps,retried,retry_pending:retryPending,
      receipt_state:t?.state??null,receipt_applied:applied,verified_fleet_count:g.fleetCount,
      reported_fleet_count:g.reportedFleetCount??null});
  }
  for(const r of rows)totals[r.action]=(totals[r.action]||0)+1;
  console.log(JSON.stringify({version:1,job_id:id,sweep_id:s.xlsx_pipeline_id,region:current.region,
    current_checkpoint:{phase:current.phase,status:current.status,updated_at:current.updated_at,
      phase_index:s.phase_index,full_attempted:s.attempted.filter(k=>k.startsWith("full:")).length,
      retry_attempted:s.attempted.filter(k=>k.startsWith("retry:")).length,planned:s.planned_inns.length},
    exact_incident_visits:incident.length,unlogged:incident.filter(x=>!x.logged).map(x=>({inn:x.inn,mask:x.original_mask})),
    counts:totals,rows,read_only:true,live_cursor_and_ledger_read_separately:true,new_saves:0,openai_requests:0},null,2));
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  try{await main();}
  catch(e){console.error("RECONCILE_FAILED",/^SABY_INCIDENT_RECONCILE_[A-Z_]+$/.test(e.message)?e.message:e.code||e.name);process.exitCode=1;}
}
