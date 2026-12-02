#!/usr/bin/env node
// Run the actual pinned 187 collector on the identical fixed 30-company
// cohort. No Stage12 writes, no new exports, no external paid calls.
// Fresh profile for comparable browsing conditions; no old profile copy.
import fs from "node:fs/promises";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {setTimeout as sleep} from "node:timers/promises";
import {auditCompletedSabyExports} from "../src/sabyExportCompleted.js";
import {readSabyResumeFile} from "../src/sabyExportResume.js";
import {validateSabyExportPilot} from "../src/sabyExportPilot.js";
import {createSabyExportQueue} from "../src/sabyExportQueue.js";
import {projectSaby187Acceptance,compareSabyExportAcceptance} from "../src/sabyExportAcceptance.js";
const BASE="fcc849f05bfc4089fcdd4775ff34dd72041269e0";
const argv=process.argv.slice(2),has=x=>argv.includes("--"+x),arg=x=>argv.find(v=>v.startsWith("--"+x+"="))?.slice(x.length+3);
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_BENCHMARK_"+c);};
const emit=(stage,obj)=>console.log("["+stage+"] "+JSON.stringify(obj));
const command=(p,a)=>{const r=spawnSync(p,a,{encoding:"utf8",timeout:10000});need(r.status===0&&!r.error,"GUARD");return r.stdout.trim();};
const safeCode=e=>e?.name==="SabyReview"&&/^[a-z_]{1,70}$/.test(e.code||"")?e.code:"collector_error";
async function writePrivate(dir,name,value){
  const file=path.join(dir,name),tmp=file+".tmp";
  const h=await fs.open(tmp,"wx",0o600);
  try{await h.writeFile(JSON.stringify(value,null,2)+"\n");await h.sync();}finally{await h.close();}
  await fs.link(tmp,file);await fs.unlink(tmp);
  const d=await fs.open(dir,"r");try{await d.sync();}finally{await d.close();}
}
async function checked(){
  const candidate=arg("candidate"),planPath=arg("pilot"),out=arg("out"),base=arg("code-root");
  need([candidate,planPath,out,base].every(p=>path.isAbsolute(p||"")),"PATH");
  const root=await fs.realpath(path.dirname(candidate));
  const stamp=path.basename(candidate).match(/^result-(\d+)$/)?.[1];
  need(stamp&&candidate===path.join(root,"result-"+stamp)&&planPath===path.join(root,"pilot-"+stamp+".json")&&
    out===path.join(root,"baseline-"+stamp)&&base==="/opt/regionalresearch"&&
    await fs.realpath(base)===base,"PATH");
  auditCompletedSabyExports(root);
  const p=readSabyResumeFile(planPath),plan=validateSabyExportPilot(p.value);
  const run=readSabyResumeFile(path.join(candidate,"run.json")).value,report=readSabyResumeFile(path.join(candidate,"report.json")).value;
  need(plan.references.length===30&&run.pilot_sha256===p.sha&&report.pilot_sha256===p.sha&&report.stopped===null&&
    Number.isSafeInteger(report.cumulative_wall_ms??report.wall_ms)&&(report.cumulative_wall_ms??report.wall_ms)>0,"PLAN");
  const ledger=createSabyExportQueue({snapshot:readSabyResumeFile(path.join(candidate,"ledger.json")).value,maxPending:1,persist:async()=>{}}).snapshot();
  const rows=ledger.items.filter(t=>t.state==="parsed").map(t=>readSabyResumeFile(path.join(candidate,"comparison-"+t.id+".json")).value);
  need(rows.every(r=>r.file_source==="automated"),"OPERATOR_NOT_MATCHED_BENCHMARK");
  need(command("git",["-C",base,"rev-parse","HEAD"])===BASE&&
    command("git",["-C",base,"status","--porcelain","--untracked-files=normal","--","src","package.json","package-lock.json"])==="","BASE_CODE");
  return {root,stamp,candidate,plan,sha:p.sha,out,base,rows,report};
}
async function main(){
  const p=await checked();
  if(has("verify-only")){emit("SABY_EXPORT_BENCHMARK_PLAN",{companies:30,plan_sha256:p.sha,base:BASE});return;}
  need(process.platform==="linux"&&has("idle-confirmed")&&has("exclusive-session-confirmed")&&has("live-confirmed")&&
    command("systemctl",["show","regionalresearch","-p","ActiveState","--value"])==="inactive","OPT_IN");
  await fs.mkdir(p.out,{mode:0o700});
  const profile=await fs.mkdtemp(path.join(p.out,"isolated-profile-"));
  await fs.chmod(profile,0o700);
  const browser=await import(pathToFileURL(p.base+"/src/sabyBrowser.js"));
  const auth=await import(pathToFileURL(p.base+"/src/sabyAuth.js"));
  const env={...process.env,SABY_PROFILE_DIR:profile,SABY_HEADLESS:"false",SABY_SMOKE_ONLY:"false",
    SABY_STAGE12_ENABLED:"true",SABY_MAX_COMPANIES:"0",SABY_FULL_CARD_PASS_ENABLED:"true",
    SABY_PUBLIC_IDENTITY_FALLBACK_ENABLED:"true",SABY_FLEET_TREE_PRODUCTION_ENABLED:"true",
    SABY_ALL_VEHICLE_CATEGORIES_ENABLED:"true",SABY_REUSE_CATALOG_HISTORY_ENABLED:"true",
    SABY_FLEET_TAIL_CLICK_OPT_IN:"false",SABY_FLEET_SNAPSHOT_OPT_IN:"false"};
  const start=performance.now(),rows=[];
  let stopped=null;
  try{
    await browser.withSabyBrowser(async({page,settings})=>{
      if(!settings.login||!settings.password||!settings.fleetTreeProductionOptIn){stopped="configuration";return;}
      const login=await auth.authenticateSaby(page,settings,{allowManual:true});
      if(!["authenticated","existing_session"].includes(login?.status)||!await auth.sabyProfileSessionReady(page)){
        stopped="auth_unverified";return;
      }
      let consecutive=0;
      for(const entry of p.plan.cohort.selected){
        const row=structuredClone(entry.row),inn=String(row["ИНН"]),began=performance.now();
        // Force a fresh finance read; retain identical navigation hints
        // and legal input. No historical value can masquerade as fresh.
        row["Выручка последнего подтвержденного года"]="";
        row["Численность"]="";
        let observation;
        try{
          const record=await browser.collectSabySections(page,row,settings,{
            contacts:true,financials:true,trucks:true,optimized:true,
            combinedDetails:true,fullCard:true,allVehicleCategories:true
          });
          observation=projectSaby187Acceptance(record,row,Math.max(1,Math.round(performance.now()-began)));
          consecutive=0;
        }catch(error){
          observation={inn,status:"review",reason:safeCode(error),elapsed_ms:Math.max(1,Math.round(performance.now()-began))};
          consecutive=error instanceof browser.SabyReview&&error.scope==="company"?0:consecutive+1;
        }
        await writePrivate(p.out,"row-"+inn+".json",observation);
        rows.push(observation);
        emit("SABY_EXPORT_BASELINE_PROGRESS",{inn,status:observation.status,elapsed_ms:observation.elapsed_ms,
          processed:rows.length,total:30});
        if(page.isClosed()||consecutive>=3){stopped="collector_circuit";break;}
        if(rows.length<30)await sleep(settings.delayMs);
      }
    },{env,autoLogin:false});
  }catch{stopped="browser_unavailable";}
  finally{await fs.rm(profile,{recursive:true,force:true}).catch(()=>emit("SABY_EXPORT_BASELINE_CLEANUP_REQUIRED",{}));}
  const wall=Math.max(1,Math.round(performance.now()-start));
  const compare=compareSabyExportAcceptance({ids:p.plan.references.map(r=>r.inn),baseline:rows,candidate:p.rows,
    baselineMs:wall,candidateMs:p.report.cumulative_wall_ms??p.report.wall_ms,
    baselineComplete:stopped===null&&rows.length===30,candidateComplete:p.report.stopped===null});
  const report={...compare,base_commit:BASE,candidate_commit:p.report.commit,pilot_sha256:p.sha,
    stopped,production_sqlite_writes:0,openai_requests:0};
  await writePrivate(p.out,"report.json",report);
  emit("SABY_EXPORT_MATCHED_ACCEPTANCE",report);
  if(!report.acceptance_pass)process.exitCode=2;
}
main().catch(e=>{emit("SABY_EXPORT_BENCHMARK_FAILED",{reason:/^SABY_EXPORT_[A-Z_]+$/.test(e?.message||"")?e.message:"REDACTED_FAILURE"});process.exitCode=2;});
