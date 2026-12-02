#!/usr/bin/env node
// Run as regionalresearch, before stopping the production service.
// Read exactly one completed checkpoint, using SQLite query_only.
import fs from "node:fs";
import path from "node:path";
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
import {buildSabyExportPilot} from "../src/sabyExportPilot.js";
import {auditCompletedSabyExports} from "../src/sabyExportCompleted.js";
const arg=k=>process.argv.slice(2).find(x=>x.startsWith("--"+k+"="))?.slice(k.length+3);
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_PILOT_"+c);};
function main(){
  const root=fs.realpathSync(arg("runroot")||""),out=path.resolve(arg("out")||"");
  need(path.dirname(out)===root&&/^pilot-\d+\.json$/.test(path.basename(out))&&!fs.existsSync(out),"OUTPUT");
  const dbfile=arg("db"),region=arg("region");
  need(path.isAbsolute(dbfile||"")&&fs.statSync(dbfile).isFile()&&typeof region==="string"&&region.length>0,"SOURCE");
  const prior=auditCompletedSabyExports(root),excluded=prior.excluded;
  const limit=Number(arg("limit")??8);
  need(Number.isInteger(limit)&&limit>=2&&limit<=30,"LIMIT");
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
  const plan=buildSabyExportPilot(JSON.parse(row.payload),{sourceId:row.id,excluded,excludedReceiptKeys:prior.receiptKeys,limit});
  if(limit===30)need(plan.references.length===30,"INSUFFICIENT_30_NEW_COMPANIES");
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
