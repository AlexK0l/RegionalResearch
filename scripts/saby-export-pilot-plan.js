#!/usr/bin/env node
// Run as regionalresearch, before stopping the production service.
// Read exactly one completed checkpoint, using SQLite query_only.
import fs from "node:fs";
import path from "node:path";
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
import {buildSabyExportPilot,validateSabyExportPilot} from "../src/sabyExportPilot.js";
import {createSabyHistoricalNavigationIndex} from "../src/sabyHistoricalNavigation.js";
import {auditCompletedSabyExports} from "../src/sabyExportCompleted.js";
import {chooseSabySizePilot,describeSabySizePilot} from "../src/sabyExportSizePilot.js";
const arg=k=>process.argv.slice(2).find(x=>x.startsWith("--"+k+"="))?.slice(k.length+3);
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_PILOT_"+c);};
function main(){
  const root=fs.realpathSync(arg("runroot")||""),out=path.resolve(arg("out")||"");
  need(path.dirname(out)===root&&/^pilot-\d+\.json$/.test(path.basename(out))&&!fs.existsSync(out),"OUTPUT");
  const dbfile=arg("db"),region=arg("region"),sizeBalanced=process.argv.includes("--size-balanced");
  need(path.isAbsolute(dbfile||"")&&fs.statSync(dbfile).isFile()&&typeof region==="string"&&region.length>0&&
    (region!=="auto"||sizeBalanced),"SOURCE");
  const prior=auditCompletedSabyExports(root),excluded=prior.excluded;
  const limit=Number(arg("limit")??8);
  need(Number.isInteger(limit)&&limit>=2&&limit<=30,"LIMIT");
  need(!sizeBalanced||limit===30,"SIZE_LIMIT");
  const reuseNavigation=process.argv.includes("--reuse-navigation");
  need(!reuseNavigation||region==="auto"&&sizeBalanced,"NAVIGATION_SCOPE");
  const navigation=reuseNavigation?createSabyHistoricalNavigationIndex():null;
  const db=new DatabaseSync(dbfile,{readOnly:true});
  let plan;
  try{
    db.exec("PRAGMA query_only=ON; PRAGMA busy_timeout=5000;");
    const metaQuery=db.prepare("SELECT id,length(CAST(payload AS BLOB)) AS bytes FROM research_checkpoints WHERE region=? AND phase='completed' AND status='completed' ORDER BY updated_at DESC,id ASC LIMIT 1");
    const payloadQuery=db.prepare("SELECT id,payload FROM research_checkpoints WHERE id=? AND region=? AND phase='completed' AND status='completed' AND length(CAST(payload AS BLOB))<=?");
    const readPlan=selectedRegion=>{
      const meta=metaQuery.get(selectedRegion);
      need(meta?.id,"COMPLETED_CHECKPOINT_MISSING");
      need(Number.isSafeInteger(meta.bytes)&&meta.bytes>0&&meta.bytes<=64*1024*1024,"CHECKPOINT_SIZE");
      const row=payloadQuery.get(meta.id,selectedRegion,64*1024*1024);
      need(row?.id&&row?.payload,"COMPLETED_CHECKPOINT_MISSING");
      const cp=JSON.parse(row.payload);
      need(cp.region===selectedRegion,"CHECKPOINT_REGION");
      navigation?.addResult(cp.final_result);
      return buildSabyExportPilot(cp,{sourceId:row.id,excluded,excludedReceiptKeys:prior.receiptKeys,limit,sizeBalanced});
    };
    if(region==="auto"){
      // Bound the read-only scan; only one checkpoint payload is read
      // at a time. Never start a regional research job to make a plan.
      const regions=db.prepare("SELECT region,MAX(updated_at) AS latest FROM research_checkpoints WHERE phase='completed' AND status='completed' GROUP BY region ORDER BY latest DESC,region ASC LIMIT 12").all();
      const descriptions=[],skipped=[];
      let best=null;
      for(const {region:r} of regions){
        try{
          const candidate=readPlan(r);
          need(Buffer.byteLength(JSON.stringify(candidate,null,2))<=32*1024*1024-1,"PLAN_SIZE");
          const d=describeSabySizePilot(candidate);
          descriptions.push(d);
          if(d.suitable)best=chooseSabySizePilot(best?[best,candidate]:[candidate]).plan;
        }catch(e){
          const reason=e?.message;
          if(!["SABY_EXPORT_PILOT_INSUFFICIENT_NEW_COMPANIES","FLEET_ACCEPTANCE_EMPTY_COHORT",
            "SABY_EXPORT_PILOT_CHECKPOINT_SIZE","FLEET_ACCEPTANCE_COMPLETED_SOURCE_REQUIRED",
            "SABY_EXPORT_PILOT_PLAN_SIZE"].includes(reason))throw e;
          skipped.push({region:r,reason});
        }
      }
      // Only aggregate descriptions plus the current winning plan survive
      // each iteration. Do not retain 12 potentially large private plans.
      console.log("[SABY_EXPORT_SIZE_COHORT_SCAN] "+JSON.stringify({regions:descriptions,skipped,sqlite_writes:0}));
      need(best,"NO_SUITABLE_SIZE_COHORT");
      plan=best;
    }else{
      plan=readPlan(region);
      if(sizeBalanced)need(describeSabySizePilot(plan).suitable,"NO_SUITABLE_SIZE_COHORT");
    }
  }finally{db.close();}
  if(limit===30)need(plan.references.length===30,"INSUFFICIENT_30_NEW_COMPANIES");
  if(navigation){
    plan=validateSabyExportPilot({...plan,candidate_navigation_hints:navigation.plan(plan.cohort.selected)});
    console.log("[SABY_HISTORICAL_NAVIGATION_PLAN] "+JSON.stringify(plan.candidate_navigation_hints.summary));
  }
  const bytes=JSON.stringify(plan,null,2)+"\n";
  need(Buffer.byteLength(bytes)<=32*1024*1024,"PLAN_SIZE");
  const fd=fs.openSync(out,"wx",0o600);
  try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  const strata={};
  for(const e of plan.cohort.selected)strata[e.stratum]=(strata[e.stratum]||0)+1;
  console.log("[SABY_EXPORT_PILOT_PLAN] "+JSON.stringify({region:plan.cohort.region,checkpoint:plan.cohort.source_checkpoint,
    companies:plan.cohort.selected.length,strata,excluded_prior_exports:excluded.length,
    ...(sizeBalanced?{size_cohort:describeSabySizePilot(plan)}:{}),
    plan_sha256:createHash("sha256").update(bytes).digest("hex"),sqlite_writes:0}));
}
try{main();}catch(e){console.error("[SABY_EXPORT_PILOT_FAILED] "+
  (/^SABY_EXPORT_[A-Z_]+$/.test(e?.message||"")?e.message:"REDACTED_FAILURE"));process.exitCode=2;}
