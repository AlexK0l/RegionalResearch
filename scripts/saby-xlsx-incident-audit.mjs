// Read-only audit of a drained, backed-up native Stage12 incident.
// Run against the immutable backup made by the installer, NOT live SQLite.
// Does not open Chromium, reserve receipts, edit the cursor, or call OpenAI.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {pathToFileURL} from "node:url";
import {DatabaseSync} from "node:sqlite";
const need=(ok,c)=>{if(!ok)throw Error("SABY_XLSX_AUDIT_"+c);};
const uuid=x=>typeof x==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const key=x=>x.phase+":"+x.inn;
const hash=x=>createHash("sha256").update(x).digest("hex");
function file(dir,name,max=64*1024*1024){
  const f=path.join(dir,name),s=fs.lstatSync(f);
  need(s.isFile()&&s.size>0&&s.size<=max&&fs.realpathSync(f)===f,"FILE");
  return fs.readFileSync(f,"utf8");
}
const json=(dir,name)=>JSON.parse(file(dir,name));
export function collectBlockedVisits(log,jobId){
  need(typeof log==="string"&&uuid(jobId),"LOG_INPUT");
  const jobs=new Map(),active=new Map(),plans=[],visits=new Map(),reviews=new Map(),fleets=new Map();
  let drained=false,starts=0,sessions=0,unexpected=0;
  for(const line of log.split(/\r?\n/)){
    if(line.includes("[SERVICE_SHUTDOWN_DRAINED]"))drained=true;
    const m=line.match(/^(\S+).*?\bnode\[(\d+)\]: \[([A-Z0-9_]+)\] (\{.*\})$/);
    if(!m)continue;
    const [,at,pid,tag,raw]=m;
    if(!["JOB_START","JOB_DONE","SABY_MEMORY_GATE","SABY_STAGE12_FRESH_PROFILE","SABY_STAGE12_XLSX",
      "SABY_SECTION_PLAN","SABY_SECTION_REVIEW","SABY_FLEET_OUTCOME","SABY_SECTION_TIMING"].includes(tag))continue;
    let e;try{e=JSON.parse(raw);}catch{throw Error("SABY_XLSX_AUDIT_EVENT_JSON");}
    if(tag==="JOB_START"){
      if(e.id===jobId){starts++;jobs.set(pid,true);}
      continue;
    }
    if(tag==="SABY_MEMORY_GATE"){
      if(e.event==="granted"){
        active.set(pid,{id:e.job_id,blocked:null,exclusive:e.exclusive===true});
      }else if(active.get(pid)?.id===e.job_id)active.delete(pid);
      continue;
    }
    const scope=active.get(pid);
    if(!jobs.has(pid)||scope?.id!==jobId||!scope.exclusive)continue;
    if(tag==="SABY_STAGE12_FRESH_PROFILE"){scope.blocked=null;continue;}
    if(tag==="JOB_DONE"&&e.id===jobId){active.delete(pid);continue;}
    if(tag==="SABY_STAGE12_XLSX"&&e.stage==="stage12_xlsx_session"){
      need(typeof e.exports_enabled==="boolean","SESSION");
      scope.blocked=!e.exports_enabled;if(scope.blocked)sessions++;
      continue;
    }
    if(tag==="SABY_SECTION_TIMING"&&scope.blocked===null){unexpected++;continue;}
    if(scope.blocked!==true)continue;
    if(tag==="SABY_SECTION_PLAN"){
      need(["full","retry"].includes(e.phase)&&Number.isSafeInteger(e.visited)&&
        Number.isSafeInteger(e.scheduled)&&e.visited>=0&&e.visited<=e.scheduled,"PLAN");
      plans.push({at,phase:e.phase,visited:e.visited,scheduled:e.scheduled});continue;
    }
    if(!["SABY_SECTION_TIMING","SABY_SECTION_REVIEW","SABY_FLEET_OUTCOME"].includes(tag))continue;
    need(/^\d{10}(?:\d{2})?$/.test(e.inn||"")&&["full","retry"].includes(e.phase),"VISIT");
    const k=key(e);
    if(tag==="SABY_SECTION_REVIEW"){
      reviews.set(k,{scope:e.scope,code:/^[a-z0-9_]+$/.test(e.code||"")?e.code:"unknown"});
    }else if(tag==="SABY_FLEET_OUTCOME"){
      fleets.set(k,{status:e.status,reason:/^[a-z0-9_]+$/.test(e.reason||"")?e.reason:"unknown"});
    }else{
      need(!visits.has(k)&&["contacts","financials","trucks"].every(f=>typeof e[f]==="boolean"),"DUPLICATE_OR_MASK");
      visits.set(k,{at,inn:e.inn,phase:e.phase,contacts:e.contacts,financials:e.financials,trucks:e.trucks,
        review:reviews.get(k)??null,fleet:fleets.get(k)??null});
    }
  }
  need(drained&&starts>0&&sessions>0&&plans.length>0&&unexpected===0,"INCOMPLETE_INCIDENT_LOG");
  return {plans,visits:[...visits.values()],sessions,drained};
}
export function incidentAction({inn,ticket,receiptApplied,gaps,truckRequested,review,ceased}){
  if(ceased)return "legal_cessation";
  if(ticket){
    if(ticket.state==="parsed")return receiptApplied?"parsed_already_applied":"parsed_needs_local_import_review";
    if(ticket.state==="fallback")return "terminal_rejection_review_no_repeat_save";
    return ticket.receipt_key?"recover_exact_receipt":"unknown_submission_manual_review";
  }
  if(inn.length!==10)return "unsupported_individual_export";
  if(review)return "identity_or_search_review";
  if(truckRequested&&gaps.trucks)return "new_individual_export_candidate";
  if(gaps.contacts||gaps.financials)return "remaining_fields_review";
  return "card_data_complete_no_replay";
}
async function audit({backup,jobId,app}){
  backup=fs.realpathSync(backup);app=fs.realpathSync(app);
  need(uuid(jobId),"JOB_ID");
  const dbPath=path.join(backup,"checkpoints.sqlite");
  need(fs.lstatSync(dbPath).isFile()&&fs.realpathSync(dbPath)===dbPath,"DATABASE");
  const saved=json(backup,"jobs-to-restore.json");
  need(saved[jobId]?.id===jobId&&saved[jobId]?.mode==="saby_only","BACKUP_JOB");
  const incident=collectBlockedVisits(file(backup,"incident-journal.log",128*1024*1024),jobId);
  let cp,region;
  const db=new DatabaseSync(dbPath,{readOnly:true});
  try{
    const r=db.prepare("SELECT region,phase,status,payload FROM research_checkpoints WHERE id=?").get(jobId);
    need(r&&r.region===saved[jobId].region&&r.phase==="saby"&&r.status==="resumable","CHECKPOINT");
    cp=JSON.parse(r.payload);region=r.region;
  }finally{db.close();}
  const load=name=>import(pathToFileURL(path.join(app,"src",name)).href);
  const [{validSabyPassCursor,SABY_ALL_FLEETS_SCOPE,SABY_ALL_VEHICLE_CATEGORIES},
    {sabyEligibleRows,sabyInn,sabyWorkGaps,sabyStoredSectionCoverage},
    {acceptedLegalStatusProof},{createSabyExportQueue},{parsePhoneEntries}]=await Promise.all([
      load("sabyVisitPolicy.js"),load("sabyEnrichment.js"),load("qualificationSafety.js"),
      load("sabyExportQueue.js"),load("phoneExport.js")]);
  const cursor=cp.saby_pass_state;
  need(validSabyPassCursor(cursor)&&uuid(cursor.xlsx_pipeline_id)&&cp.final_result&&
    cursor.fleet_scope===SABY_ALL_FLEETS_SCOPE&&cursor.fleet_categories===SABY_ALL_VEHICLE_CATEGORIES,"CURSOR");
  const attempted=new Set(cursor.attempted),planned=new Set(cursor.planned_inns);
  need(attempted.size===cursor.attempted.length&&planned.size===cursor.planned_inns.length,"CURSOR_KEYS");
  const result=cp.final_result;
  const {eligible}=sabyEligibleRows(result,{includeAll:true,includeFinanceGaps:true,allCompanyFleets:true});
  const byInn=new Map(eligible.map(e=>[sabyInn(e.row["ИНН"]),e]));
  const root=path.join(backup,"saby-native-exports");
  need(fs.lstatSync(root).isDirectory()&&fs.realpathSync(root)===root,"LEDGER_ROOT");
  const matches=fs.readdirSync(root,{withFileTypes:true}).filter(x=>x.isDirectory()&&hex(x.name))
    .map(x=>path.join(root,x.name,"sweep-"+cursor.xlsx_pipeline_id)).filter(x=>fs.existsSync(x));
  need(matches.length===1&&fs.lstatSync(matches[0]).isDirectory()&&fs.realpathSync(matches[0])===matches[0],"SWEEP_LEDGER");
  const dir=matches[0];
  const queue=createSabyExportQueue({snapshot:json(dir,"ledger.json"),maxPending:2,
    persist:async()=>{throw Error("READ_ONLY_AUDIT");}});
  const tickets=queue.snapshot().items,byTicket=new Map(tickets.map(t=>[t.owner.inn,t]));
  const rows=[],counts={};
  for(const v of incident.visits){
    const inn=v.inn,ticket=byTicket.get(inn),entry=byInn.get(inn);
    need(planned.has(inn)&&attempted.has(key(v))&&entry,"UNMATCHED_DURABLE_VISIT");
    const row=entry.row,gaps=sabyWorkGaps(entry,{allVehicleCategories:true});
    let receiptApplied=false;
    if(ticket?.state==="parsed"){
      const x=json(dir,"observation-"+ticket.id+".json"),o=x.observation;
      need(x.version===1&&x.id===ticket.id&&x.receipt_key===ticket.receipt_key&&
        x.sha===hash(JSON.stringify(o))&&o.file_sha256===ticket.file_sha256&&o.identity?.status==="matched_export"&&
        o.identity.inn===inn&&o.identity.kpp===ticket.owner.kpp,"PARSED_OBSERVATION");
      receiptApplied=sabyStoredSectionCoverage(row).trusted&&
        row.__evidence?.saby?.workbook_import?.file_sha256===ticket.file_sha256;
    }
    const action=incidentAction({inn,ticket,receiptApplied,gaps,truckRequested:v.trucks,
      review:v.review,ceased:acceptedLegalStatusProof(row)});
    counts[action]=(counts[action]||0)+1;
    rows.push({inn,phase:v.phase,at:v.at,original_mask:{contacts:v.contacts,financials:v.financials,trucks:v.trucks},
      review:v.review,fleet:v.fleet,receipt_state:ticket?.state??null,
      receipt_applied:receiptApplied,phone_present:parsePhoneEntries(row["Телефон"]).length>0,
      gaps:{contacts:gaps.contacts,financials:gaps.financials,trucks:gaps.trucks},
      verified_fleet_count:gaps.fleetCount,reported_fleet_count:gaps.reportedFleetCount??null,action});
  }
  const fullAttempted=cursor.attempted.filter(k=>k.startsWith("full:")).length;
  const first=incident.plans[0];
  const loggedFull=rows.filter(r=>r.phase==="full").length;
  const unaccounted=first.phase==="full"?fullAttempted-first.visited-loggedFull:null;
  need(unaccounted===null||unaccounted>=0,"PLAN_COUNT");
  // A positive difference is not silently assigned to arbitrary owners.
  // This is the incident-time backup, not the current resumed database.
  return {version:1,source:"immutable_pre_fix_backup",job_id:jobId,region,
    sweep_id:cursor.xlsx_pipeline_id,planned:planned.size,full_attempted_at_backup:fullAttempted,
    blocked_sessions:incident.sessions,first_blocked_plan:first,blocked_visits:rows.length,
    blocked_unique_companies:new Set(rows.map(r=>r.inn)).size,
    unaccounted_full_visits:unaccounted,counts,
    outstanding_receipts_at_backup:tickets.filter(t=>!["parsed","fallback"].includes(t.state))
      .map(t=>({inn:t.owner.inn,state:t.state,acknowledged:Boolean(t.receipt_key)})),
    rows,read_only:true,live_database_touched:false,new_saves:0,openai_requests:0};
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  try{
    const [backup,jobId,app,...rest]=process.argv.slice(2);
    need(backup&&jobId&&app&&!rest.length,"USAGE");
    console.log(JSON.stringify(await audit({backup,jobId,app}),null,2));
  }catch(e){console.error("AUDIT_FAILED",/^SABY_XLSX_AUDIT_[A-Z_]+$/.test(e.message)?e.message:e.code||e.name);process.exitCode=1;}
}
