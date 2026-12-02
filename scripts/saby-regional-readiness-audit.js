#!/usr/bin/env node
// Bounded aggregate read-only report. No Saby, web, OpenAI or service stop.
import fs from "node:fs";
import path from "node:path";
import {DatabaseSync} from "node:sqlite";
import {auditSabyRegionalWorkload} from "../src/sabyRegionalWorkloadAudit.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_REGIONAL_AUDIT_"+c);};
function main(){
  const file=process.argv.find(x=>x.startsWith("--db="))?.slice(5);
  need(path.isAbsolute(file||"")&&fs.lstatSync(file).isFile(),"DB");
  const db=new DatabaseSync(file,{readOnly:true});
  try{
    db.exec("PRAGMA query_only=ON; PRAGMA busy_timeout=5000;");
    const regions=db.prepare("SELECT region,MAX(updated_at) AS latest FROM research_checkpoints WHERE phase='completed' AND status='completed' GROUP BY region ORDER BY latest DESC,region ASC LIMIT 12").all();
    const meta=db.prepare("SELECT id,region,updated_at,length(CAST(payload AS BLOB)) AS bytes FROM research_checkpoints WHERE region=? AND phase='completed' AND status='completed' ORDER BY updated_at DESC,id ASC LIMIT 1");
    const read=db.prepare("SELECT payload FROM research_checkpoints WHERE id=? AND region=? AND phase='completed' AND status='completed' AND length(CAST(payload AS BLOB))<=?");
    let audited=0,skipped=0;
    for(const {region} of regions){
      const m=meta.get(region);
      if(!m||!Number.isSafeInteger(m.bytes)||m.bytes<=0||m.bytes>64*1024*1024){
        skipped++;console.log("[SABY_REGIONAL_AUDIT_SKIPPED] "+JSON.stringify({region,reason:"checkpoint_size_or_missing"}));continue;
      }
      const raw=read.get(m.id,region,64*1024*1024);
      if(!raw?.payload){skipped++;console.log("[SABY_REGIONAL_AUDIT_SKIPPED] "+JSON.stringify({region,reason:"checkpoint_changed"}));continue;}
      let report;
      try{
        const cp=JSON.parse(raw.payload);
        need(cp.region===m.region,"REGION");
        report=auditSabyRegionalWorkload(cp);
      }catch(error){
        skipped++;console.log("[SABY_REGIONAL_AUDIT_SKIPPED] "+JSON.stringify({region,reason:/^SABY_REGIONAL_AUDIT_[A-Z_]+$/.test(error?.message||"")?error.message:"checkpoint_unusable"}));continue;
      }
      audited++;
      console.log("[SABY_REGIONAL_WORKLOAD] "+JSON.stringify({checkpoint:m.id,updated_at:m.updated_at,...report}));
      if(typeof global.gc==="function")global.gc();
    }
    need(audited>0,"NO_COMPLETED_RESULT");
    console.log("[SABY_REGIONAL_AUDIT_COMPLETE] "+JSON.stringify({audited,skipped,production_sqlite_writes:0,new_exports:0,openai_requests:0}));
  }finally{db.close();}
}
try{main();}catch(e){console.error("[SABY_REGIONAL_AUDIT_FAILED] "+(/^SABY_REGIONAL_AUDIT_[A-Z_]+$/.test(e?.message||"")?e.message:"REDACTED_FAILURE"));process.exitCode=2;}
