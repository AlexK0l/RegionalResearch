#!/usr/bin/env node
// Operator diagnostic only, never touches the production database,
// requests Saby, changes a receipt ledger or unlocks a future export.
import fs from "node:fs";
import path from "node:path";
import {loadSabySingleVisitJournal} from "../src/sabyExportSingleVisit.js";
import {parseSabyExportXlsx} from "../src/sabyExportWorkbook.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_STOPPED_AUDIT_"+c);};
const arg=k=>process.argv.slice(2).find(x=>x.startsWith("--"+k+"="))?.slice(k.length+3);
function main(){
  const root=fs.realpathSync(arg("runroot")||""),stamp=arg("stamp");
  need(/^\d{9,12}$/.test(stamp||""),"STAMP");
  const x=loadSabySingleVisitJournal(path.join(root,"result-"+stamp),path.join(root,"pilot-"+stamp+".json"),
    {diagnosticUncertain:true});
  need(x.mode==="diagnostic_only"&&!x.complete&&x.ticket&&!x.missingRows.length,"SCOPE");
  const t=x.ticket,r=x.report,summary=r.inline_repair;
  const names=["prepare","save_to_ready","download","inline_repair","lookup_overlap_completed",
    "lookup_overlap_failed","lookup_overlap_handoff","submit_failed"];
  need(Array.isArray(r.events),"EVENTS");
  const stages={};
  for(const name of names){
    const e=r.events.filter(x=>x.stage===name),key=name==="lookup_overlap_handoff"?"wait_ms":"elapsed_ms";
    need(e.every(x=>Number.isSafeInteger(x[key])&&x[key]>=0),"TIMING");
    stages[name]={count:e.length,total_ms:e.reduce((n,x)=>n+x[key],0)};
  }
  console.log("[SABY_STOPPED_AUDIT] "+JSON.stringify({
    stamp,commit:r.commit,planned:x.samples.length,parsed:summary.parsed_exports,
    deferred:x.deferred.length,untouched:x.remaining.length,uncertain:{inn:t.owner.inn,kpp:t.owner.kpp,
      created_at:t.created_at,receipt_key_known:false,reason:t.reason},
    wall_ms:r.wall_ms,stages,complete_fleets:summary.complete_fleets,
    fresh_phones:summary.fresh_phones,fresh_emails:summary.fresh_emails,
    historical_only_phones:summary.historical_only_phones,historical_only_emails:summary.historical_only_emails,
    original_hashes:x.originalHashes,
    diagnostic_only:true,receipt_replay_authorized:false,quality_acceptance:false,
    regional_speed_measured:false,production_sqlite_writes:0,new_exports:0,openai_requests:0
  }));
  const file=arg("workbook");
  if(file){
    need(path.isAbsolute(file),"WORKBOOK_PATH");
    const stat=fs.lstatSync(file);
    need(stat.isFile()&&!stat.isSymbolicLink()&&stat.size>0&&stat.size<=32*1024*1024,"WORKBOOK_SIZE");
    const bytes=fs.readFileSync(file);
    need(bytes.length===stat.size,"WORKBOOK_CHANGED");
    const o=parseSabyExportXlsx(bytes,t.owner,{expectedSelection:t.selected_request});
    need(o.identity?.status==="matched_export"&&o.identity.inn===t.owner.inn&&o.identity.kpp===t.owner.kpp&&
      !x.ledger.items.some(k=>k.file_sha256===o.file_sha256),"WORKBOOK_OWNER");
    console.log("[SABY_STOPPED_OPERATOR_WORKBOOK] "+JSON.stringify({inn:t.owner.inn,file_sha256:o.file_sha256,
      exact_workbook_owner:true,phones:o.contacts.phones.length,emails:o.contacts.emails.length,
      exported_rows:o.fleet.exported_rows,model_rows:o.fleet.model_rows,
      historical_receipt_correlated:false,ledger_changed:false,new_exports:0}));
  }
}
try{main();}catch(e){console.error("[SABY_STOPPED_AUDIT_FAILED] "+(
  /^SABY_EXPORT_[A-Z_]{1,100}$/.test(e?.message||"")?e.message:"REDACTED_FAILURE"));process.exitCode=2;}
