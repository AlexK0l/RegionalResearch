#!/usr/bin/env node
// Run as regionalresearch, before stopping the production service.
// Read exactly one completed checkpoint, using SQLite query_only.
import fs from "node:fs";
import path from "node:path";
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
import {buildSabyExportPilot} from "../src/sabyExportPilot.js";
import {createSabyExportQueue} from "../src/sabyExportQueue.js";
import {sameSabyExportSelection} from "../src/sabyExportPolicy.js";
const arg=k=>process.argv.slice(2).find(x=>x.startsWith("--"+k+"="))?.slice(k.length+3);
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_PILOT_"+c);};
function load(file){
  need(fs.lstatSync(file).isFile()&&fs.statSync(file).size<=32*1024*1024,"PRIVATE_FILE");
  return JSON.parse(fs.readFileSync(file,"utf8"));
}
function completedPrevious(root){
  const excluded=new Set();
  for(const entry of fs.readdirSync(root,{withFileTypes:true})){
    if(!entry.isDirectory()||!/^result(?:-[a-z0-9-]+)?$/i.test(entry.name))continue;
    const dir=path.join(root,entry.name),ledger=path.join(dir,"ledger.json");
    // An earlier attempt with no durable reservation cannot have clicked
    // Save in the guarded runner. A ledger must reconcile to all parsed
    // observations and a completed report, otherwise stop for review.
    if(!fs.existsSync(ledger))continue;
    const s=load(ledger);
    const checked=createSabyExportQueue({snapshot:s,maxPending:1,persist:async()=>{}}).snapshot();
    const report=load(path.join(dir,"report.json")),run=load(path.join(dir,"run.json"));
    need(run.version===1&&report.version===1&&run.commit===(report.origin_commit??report.commit)&&
      /^[a-f0-9]{40}$/.test(run.commit)&&run.max_pending===1&&report.max_pending===1&&
      Array.isArray(run.companies)&&run.companies.length===checked.items.length&&
      new Set(run.companies).size===run.companies.length&&
      checked.items.every(t=>run.companies.includes(t.owner.inn))&&
      checked.items.length>0&&checked.items.every(t=>t.state==="parsed")&&
      report.stopped===null&&Array.isArray(report.states)&&report.states.length===checked.items.length&&
      Array.isArray(report.observations)&&report.observations.length===checked.items.length&&
      Array.isArray(report.unprocessed)&&report.unprocessed.length===0&&
      Array.isArray(report.review)&&report.review.length===0,"PRIOR_RECONCILIATION_REQUIRED");
    for(const t of checked.items){
      need(!excluded.has(t.owner.inn)&&report.states.some(x=>x.inn===t.owner.inn&&x.state==="parsed"),"PRIOR_DUPLICATE_OR_STATE");
      const summary=load(path.join(dir,"observation-"+t.id+".json"));
      need(summary.id===t.id&&summary.inn===t.owner.inn&&summary.file_sha256===t.file_sha256&&
        summary.identity==="matched_export"&&(summary.file_source??null)===(t.file_source??null)&&sameSabyExportSelection(summary.selected_request,t.selected_request)&&
        report.observations.some(x=>x.id===t.id&&x.inn===t.owner.inn&&x.file_sha256===t.file_sha256&&
          x.identity==="matched_export"&&(x.file_source??null)===(t.file_source??null)&&sameSabyExportSelection(x.selected_request,t.selected_request)),"PRIOR_FILE");
      excluded.add(t.owner.inn);
    }
  }
  need(excluded.size>=2,"FIRST_SMOKE_REQUIRED");
  return [...excluded];
}
function main(){
  const root=fs.realpathSync(arg("runroot")||""),out=path.resolve(arg("out")||"");
  need(path.dirname(out)===root&&/^pilot-\d+\.json$/.test(path.basename(out))&&!fs.existsSync(out),"OUTPUT");
  const dbfile=arg("db"),region=arg("region");
  need(path.isAbsolute(dbfile||"")&&fs.statSync(dbfile).isFile()&&typeof region==="string"&&region.length>0,"SOURCE");
  const excluded=completedPrevious(root);
  const db=new DatabaseSync(dbfile,{readOnly:true});
  let row;
  try{
    db.exec("PRAGMA query_only=ON; PRAGMA busy_timeout=5000;");
    const meta=db.prepare("SELECT id,length(CAST(payload AS BLOB)) AS bytes FROM research_checkpoints WHERE region=? AND phase='completed' AND status='completed' ORDER BY updated_at DESC LIMIT 1").get(region);
    need(meta?.id,"COMPLETED_CHECKPOINT_MISSING");
    need(Number.isSafeInteger(meta.bytes)&&meta.bytes>0&&meta.bytes<=64*1024*1024,"CHECKPOINT_SIZE");
    row=db.prepare("SELECT id,payload FROM research_checkpoints WHERE id=? AND region=? AND phase='completed' AND status='completed' AND length(CAST(payload AS BLOB))<=?").get(meta.id,region,64*1024*1024);
    need(row?.id&&row?.payload,"COMPLETED_CHECKPOINT_MISSING");
  }finally{db.close();}
  const plan=buildSabyExportPilot(JSON.parse(row.payload),{sourceId:row.id,excluded,limit:8});
  const bytes=JSON.stringify(plan,null,2)+"\n";
  need(Buffer.byteLength(bytes)<=32*1024*1024,"PLAN_SIZE");
  const fd=fs.openSync(out,"wx",0o600);
  try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  const strata={};
  for(const e of plan.cohort.selected)strata[e.stratum]=(strata[e.stratum]||0)+1;
  console.log("[SABY_EXPORT_PILOT_PLAN] "+JSON.stringify({region,checkpoint:row.id,
    companies:plan.cohort.selected.length,strata,excluded_prior_exports:excluded.length,
    plan_sha256:createHash("sha256").update(bytes).digest("hex"),sqlite_writes:0}));
}
try{main();}catch(e){console.error("[SABY_EXPORT_PILOT_FAILED] "+
  (/^SABY_EXPORT_[A-Z_]+$/.test(e?.message||"")?e.message:"REDACTED_FAILURE"));process.exitCode=2;}
