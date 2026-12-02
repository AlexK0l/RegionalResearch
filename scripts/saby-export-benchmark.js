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
import {readSabyResumeFile,loadSabyExportResume} from "../src/sabyExportResume.js";
import {planSabyExportGaps,mergeSabyExportGapEvidence,summarizeSabyExportGapRepair} from "../src/sabyExportGapPlan.js";
import {freshSabyExportSourceRow} from "../src/sabyExportOwnerRecovery.js";
import {auditSabyGapHandoff} from "../src/sabyExportGapHandoff.js";
import {validateSabyExportPilot} from "../src/sabyExportPilot.js";
import {createSabyExportQueue} from "../src/sabyExportQueue.js";
import {projectSaby187Acceptance,compareSabyExportAcceptance} from "../src/sabyExportAcceptance.js";
import {SABY_SINGLE_VISIT,loadSabySingleVisitJournal} from "../src/sabyExportSingleVisit.js";
import {compareSabySingleVisitAcceptance} from "../src/sabyExportSingleVisitAcceptance.js";
import {describeSabyRegionalGoal} from "../src/sabyRegionalGoal.js";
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
  const stamp=path.basename(candidate).match(/^result-(\d+)$/)?.[1],handoff=has("repair-owner-handoff"),
    repair=has("repair-gaps")||handoff;
  need(stamp&&candidate===path.join(root,"result-"+stamp)&&planPath===path.join(root,"pilot-"+stamp+".json")&&
    out===path.join(root,(handoff?"repair-owner-":repair?"repair-":"baseline-")+stamp)&&base==="/opt/regionalresearch"&&
    await fs.realpath(base)===base,"PATH");
  const p=readSabyResumeFile(planPath),plan=validateSabyExportPilot(p.value);
  const run=readSabyResumeFile(path.join(candidate,"run.json")).value,reportFile=readSabyResumeFile(path.join(candidate,"report.json")),report=reportFile.value;
  const inline=run.strategy===SABY_SINGLE_VISIT;
  need(run.strategy!=="single_visit_gaps_v1"&&report.strategy!=="single_visit_gaps_v1"&&
    (!inline||!repair),"INLINE_NOT_PAIRED_ACCEPTANCE");
  let ledger,journal=null;
  if(inline){
    journal=loadSabySingleVisitJournal(candidate,planPath,{requireComplete:true});
    need(journal.report.timing_complete===true&&journal.report.resume_count===undefined&&
      journal.report.wall_ms===journal.report.cumulative_wall_ms&&journal.report.wall_ms>0&&
      journal.inlineRows.every(x=>x.repair_status!=="same_visit_interrupted"),"INLINE_NOT_UNINTERRUPTED");
    auditCompletedSabyExports(root);
    ledger=journal.ledger;
  }else if(report.stopped===null){
    auditCompletedSabyExports(root);
    ledger=createSabyExportQueue({snapshot:readSabyResumeFile(path.join(candidate,"ledger.json")).value,maxPending:1,persist:async()=>{}}).snapshot();
  }else{
    // A company-local circuit may end the export phase. A read-only
    // card visit does not replay Save. Never proceed on an active or
    // uncertain receipt, failed service/preflight, or unknown stop.
    need(repair&&["company_review_circuit","card_open_error","selection_unverified"].includes(report.stopped),"EXPORT_STOP");
    const resume=loadSabyExportResume(candidate,planPath);
    need(resume.mode==="continue_unsubmitted"&&resume.ticket===null,"EXPORT_RECONCILIATION_REQUIRED");
    ledger=resume.ledger;
  }
  need(plan.references.length===30&&run.pilot_sha256===p.sha&&report.pilot_sha256===p.sha&&
    Number.isSafeInteger(report.cumulative_wall_ms??report.wall_ms)&&(report.cumulative_wall_ms??report.wall_ms)>0,"PLAN");
  need(ledger.items.every(t=>t.state==="parsed"||t.state==="fallback"&&
    ["parse_failed","file_mismatch","export_failed"].includes(t.reason)&&/^[a-f0-9]{64}$/.test(t.receipt_key||"")),
    "EXPORT_RECONCILIATION_REQUIRED");
  const rows=ledger.items.filter(t=>t.state==="parsed").map(t=>readSabyResumeFile(path.join(candidate,"comparison-"+t.id+".json")).value);
  need(rows.every(r=>r.file_source==="automated"),"OPERATOR_NOT_MATCHED_BENCHMARK");
  if(repair){
    // Validate every planned input and ownership link BEFORE the
    // service stop, including previously deferred and rejected files.
    for(const entry of plan.cohort.selected){
      const inn=String(entry.row["ИНН"]),reference=plan.references.find(r=>r.inn===inn),
        c=rows.find(r=>r.inn===inn)||null,t=ledger.items.find(x=>x.owner.inn===inn);
      mergeSabyExportGapEvidence({candidate:c,reference,row:entry.row,expectedOwner:t?.owner,
        gaps:planSabyExportGaps(c,reference),repairStatus:"preflight"});
    }
  }else need(report.observations.every(o=>o.quality?.supplement_mode==="export_first_passive"),
    "MIXED_STRATEGY_NOT_ACCEPTANCE");
  need(command("git",["-C",base,"rev-parse","HEAD"])===BASE&&
    command("git",["-C",base,"status","--porcelain","--untracked-files=normal","--","src","package.json","package-lock.json"])==="","BASE_CODE");
  const ledgerSha=readSabyResumeFile(path.join(candidate,"ledger.json")).sha;
  const prior=handoff?auditSabyGapHandoff({dir:path.join(root,"repair-"+stamp),plan,planSha:p.sha,
    exportReport:report,exportReportSha:reportFile.sha,exportLedgerSha:ledgerSha,candidates:rows,ledger}):null;
  return {root,stamp,candidate,plan,sha:p.sha,out,base,rows,report,report_sha256:reportFile.sha,
    ledger_sha256:ledgerSha,ledger,repair,handoff,prior,journal};
}
async function main(){
  const p=await checked();
  if(has("verify-existing")){
    need(p.journal&&!p.repair,"VERIFY_EXISTING_SCOPE");
    const r=readSabyResumeFile(path.join(p.out,"report.json")).value;
    const ids=p.plan.references.map(x=>x.inn);
    const files=(await fs.readdir(p.out)).filter(n=>n.startsWith("row-"));
    const baseline=ids.filter(inn=>files.includes("row-"+inn+".json")).map(inn=>
      readSabyResumeFile(path.join(p.out,"row-"+inn+".json")));
    need(files.length===baseline.length&&Array.isArray(r.baseline_row_hashes)&&
      JSON.stringify(r.baseline_row_hashes)===JSON.stringify(baseline.map(x=>({inn:x.value.inn,sha256:x.sha})))&&
      r.base_commit===BASE&&r.candidate_commit===p.report.commit&&r.pilot_sha256===p.sha&&
      r.candidate_report_sha256===p.report_sha256&&r.candidate_ledger_sha256===p.ledger_sha256&&
      r.production_sqlite_writes===0&&r.openai_requests===0,"EXISTING_REPORT");
    const compare=compareSabySingleVisitAcceptance({journal:p.journal,baseline:baseline.map(x=>x.value),
      candidates:p.rows,baselineMs:r.baseline_ms,baselineComplete:r.stopped===null&&baseline.length===ids.length});
    need(Object.keys(compare).every(k=>JSON.stringify(compare[k])===JSON.stringify(r[k])),"EXISTING_COMPARISON");
    emit("SABY_EXPORT_REGIONAL_GOAL",{stamp:p.stamp,...describeSabyRegionalGoal(compare)});
    emit("SABY_EXPORT_MATCHED_ACCEPTANCE",r);
    if(!r.acceptance_pass)process.exitCode=2;
    return;
  }
  if(has("verify-only")){
    const needs=p.handoff?p.prior.retry.length:p.repair?p.plan.references.filter(r=>planSabyExportGaps(p.rows.find(x=>x.inn===r.inn)||null,r).reasons.length).length:null;
    emit(p.repair?"SABY_EXPORT_GAP_PLAN":"SABY_EXPORT_BENCHMARK_PLAN",{companies:30,plan_sha256:p.sha,base:BASE,
      ...(p.repair?{targeted_card_visits:needs,new_exports:0}: {}),
      ...(p.handoff?{owner_handoff:p.prior.counts,old_repair_sha256:p.prior.report_sha256,
        retry_inns:p.prior.retry}: {})});return;
  }
  need(process.platform==="linux"&&has("idle-confirmed")&&has("exclusive-session-confirmed")&&has("live-confirmed")&&
    command("systemctl",["show","regionalresearch","-p","ActiveState","--value"])==="inactive","OPT_IN");
  await fs.mkdir(p.out,{mode:0o700});
  const profile=await fs.mkdtemp(path.join(p.out,"isolated-profile-"));
  await fs.chmod(profile,0o700);
  // Exact pinned 187 remains the independent baseline. The experimental
  // repair collector has identical section logic plus strict initial
  // scoped KPP proof, never a synthetic KPP copied from a ticket.
  const browser=await import(p.repair?new URL("../src/sabyBrowser.js",import.meta.url):pathToFileURL(p.base+"/src/sabyBrowser.js"));
  const auth=await import(p.repair?new URL("../src/sabyAuth.js",import.meta.url):pathToFileURL(p.base+"/src/sabyAuth.js"));
  const env={...process.env,SABY_PROFILE_DIR:profile,SABY_HEADLESS:"false",SABY_SMOKE_ONLY:"false",
    SABY_STAGE12_ENABLED:"true",SABY_MAX_COMPANIES:"0",SABY_FULL_CARD_PASS_ENABLED:"true",
    SABY_PUBLIC_IDENTITY_FALLBACK_ENABLED:"true",SABY_FLEET_TREE_PRODUCTION_ENABLED:"true",
    SABY_ALL_VEHICLE_CATEGORIES_ENABLED:"true",SABY_REUSE_CATALOG_HISTORY_ENABLED:"true",
    SABY_FLEET_TAIL_CLICK_OPT_IN:"false",SABY_FLEET_SNAPSHOT_OPT_IN:"false"};
  const start=performance.now(),rows=[],repaired=[];
  const candidates=new Map(p.rows.map(r=>[r.inn,r])),references=new Map(p.plan.references.map(r=>[r.inn,r])),
    tickets=new Map(p.ledger.items.map(t=>[t.owner.inn,t]));
  const previous=new Map((p.prior?.previous||[]).map(r=>[r.inn,r]));
  const retry=new Set(p.prior?.retry||[]);
  let stopped=null;
  try{
    // Do not open a browser at all if no missing-KPP-only retries exist.
    if(p.handoff&&retry.size===0){
      for(const entry of p.plan.cohort.selected){
        const inn=String(entry.row["ИНН"]),old=previous.get(inn);
        await writePrivate(p.out,"row-"+inn+".json",old);repaired.push(old);
      }
    }else await browser.withSabyBrowser(async({page,settings})=>{
      if(!settings.login||!settings.password||!settings.fleetTreeProductionOptIn){stopped="configuration";return;}
      const login=await auth.authenticateSaby(page,settings,{allowManual:true});
      if(!["authenticated","existing_session"].includes(login?.status)||!await auth.sabyProfileSessionReady(page)){
        stopped="auth_unverified";return;
      }
      let consecutive=0;
      for(const entry of p.plan.cohort.selected){
        const row=structuredClone(entry.row),inn=String(row["ИНН"]),began=performance.now();
        const candidate=candidates.get(inn)||null,reference=references.get(inn),ticket=tickets.get(inn);
        if(p.handoff&&!retry.has(inn)){
          const old=previous.get(inn);
          await writePrivate(p.out,"row-"+inn+".json",old);repaired.push(old);continue;
        }
        const gaps=p.repair?planSabyExportGaps(candidate,reference):null;
        if(p.repair&&!gaps.reasons.length){
          const merged=mergeSabyExportGapEvidence({candidate,reference,row,expectedOwner:ticket?.owner,gaps,repairStatus:"not_needed"});
          await writePrivate(p.out,"row-"+inn+".json",merged);repaired.push(merged);
          continue;
        }
        // Only requested gaps trigger expensive reads. Existing annual
        // evidence is used as a scheduling hint, not as fresh card data.
        if(!gaps||gaps.revenue)row["Выручка последнего подтвержденного года"]="";
        else if(candidate?.revenue_rub!==null&&candidate?.revenue_rub!==undefined)
          row["Выручка последнего подтвержденного года"]=candidate.revenue_rub;
        if(!gaps||gaps.employees)row["Численность"]="";
        if(p.repair&&ticket){
          const hint=freshSabyExportSourceRow({inn,name:row["Организация"]},{...ticket.owner,verified:true});
          row.__evidence={...row.__evidence,...hint.__evidence};
        }
        let observation;
        try{
          const record=await browser.collectSabySections(page,row,settings,{
            contacts:gaps?.contacts??true,financials:gaps?.financials??true,trucks:gaps?.trucks??true,
            optimized:true,combinedDetails:true,fullCard:true,allVehicleCategories:true,
            ...(p.repair?{strictRepairOwner:ticket?.owner||true}:{})
          });
          observation=projectSaby187Acceptance(record,row,Math.max(1,Math.round(performance.now()-began)),
            {requireRepairOwner:p.repair});
          consecutive=0;
        }catch(error){
          observation={inn,status:"review",reason:safeCode(error),elapsed_ms:Math.max(1,Math.round(performance.now()-began))};
          consecutive=error instanceof browser.SabyReview&&error.scope==="company"?0:consecutive+1;
        }
        if(p.repair){
          const merged=mergeSabyExportGapEvidence({candidate,card:observation,reference,row:entry.row,
            expectedOwner:ticket?.owner,gaps,repairStatus:"attempted"});
          await writePrivate(p.out,"row-"+inn+".json",{...merged,card_evidence:observation});
          repaired.push(merged);
          emit("SABY_EXPORT_GAP_PROGRESS",{inn,status:observation.status,elapsed_ms:observation.elapsed_ms,
            processed:repaired.length,total:30,issues:merged.issues,new_save:false});
        }else{
          await writePrivate(p.out,"row-"+inn+".json",observation);
          rows.push(observation);
          emit("SABY_EXPORT_BASELINE_PROGRESS",{inn,status:observation.status,elapsed_ms:observation.elapsed_ms,
            processed:rows.length,total:30});
        }
        if(page.isClosed()||consecutive>=3||["search_service_unavailable","search_loading_stalled"].includes(observation.reason)){
          stopped="collector_circuit";break;
        }
        if((p.repair?repaired.length:rows.length)<30)await sleep(settings.delayMs);
      }
    },{env,autoLogin:false});
  }catch{stopped="browser_unavailable";}
  finally{await fs.rm(profile,{recursive:true,force:true}).catch(()=>emit("SABY_EXPORT_BASELINE_CLEANUP_REQUIRED",{}));}
  const wall=Math.max(1,Math.round(performance.now()-start));
  if(p.repair){
    const done=new Map(repaired.map(r=>[r.inn,r]));
    const all=p.plan.cohort.selected.map(({row})=>{
      const inn=String(row["ИНН"]),reference=references.get(inn),candidate=candidates.get(inn)||null;
      return done.get(inn)||previous.get(inn)||mergeSabyExportGapEvidence({candidate,reference,row,expectedOwner:tickets.get(inn)?.owner,
        gaps:planSabyExportGaps(candidate,reference),repairStatus:"unprocessed"});
    });
    const report={version:1,scope:"spreadsheet_first_targeted_card_repair_diagnostic",base_commit:BASE,
      candidate_commit:p.report.commit,repair_commit:arg("expected-sha"),pilot_sha256:p.sha,
      export_report_sha256:p.report_sha256,export_ledger_sha256:p.ledger_sha256,
      export_stopped:p.report.stopped,export_wall_ms:p.report.cumulative_wall_ms??p.report.wall_ms,repair_wall_ms:wall,
      total_wall_ms:(p.report.cumulative_wall_ms??p.report.wall_ms)+wall+(p.prior?.previous_wall_ms||0),
      ...(p.handoff?{previous_repair_sha256:p.prior.report_sha256,previous_repair_wall_ms:p.prior.previous_wall_ms,
        owner_handoff:p.prior.counts,owner_retry_inns:p.prior.retry}:{}),
      stopped,complete:stopped===null&&repaired.length===30,
      status:stopped===null&&repaired.length===30?"diagnostic_complete":"diagnostic_incomplete",
      new_exports:0,production_sqlite_writes:0,openai_requests:0,speedup:null,acceptance_pass:false,
      ...summarizeSabyExportGapRepair(all)};
    await writePrivate(p.out,"report.json",report);
    emit("SABY_EXPORT_GAP_REPAIR_RESULT",report);
    // Exit zero means diagnostic completed, NOT quality/speed passed.
    // Reserve exit 2 for an interrupted or blocked diagnostic.
    if(!report.complete)process.exitCode=2;
    return;
  }
  const compare=p.journal?compareSabySingleVisitAcceptance({journal:p.journal,baseline:rows,
    candidates:p.rows,baselineMs:wall,baselineComplete:stopped===null&&rows.length===30}):
    compareSabyExportAcceptance({ids:p.plan.references.map(r=>r.inn),baseline:rows,candidate:p.rows,
      baselineMs:wall,candidateMs:p.report.cumulative_wall_ms??p.report.wall_ms,
      baselineComplete:stopped===null&&rows.length===30,candidateComplete:p.report.stopped===null});
  const report={...compare,base_commit:BASE,candidate_commit:p.report.commit,pilot_sha256:p.sha,
    ...(p.journal?{candidate_report_sha256:p.report_sha256,candidate_ledger_sha256:p.ledger_sha256,
      baseline_row_hashes:rows.map(r=>({inn:r.inn,sha256:readSabyResumeFile(path.join(p.out,"row-"+r.inn+".json")).sha}))}:{}),
    stopped,production_sqlite_writes:0,openai_requests:0};
  await writePrivate(p.out,"report.json",report);
  emit("SABY_EXPORT_REGIONAL_GOAL",{stamp:p.stamp,...describeSabyRegionalGoal(compare)});
  emit("SABY_EXPORT_MATCHED_ACCEPTANCE",report);
  if(!report.acceptance_pass)process.exitCode=2;
}
main().catch(e=>{emit("SABY_EXPORT_BENCHMARK_FAILED",{reason:/^SABY_EXPORT_[A-Z_]+$/.test(e?.message||"")?e.message:"REDACTED_FAILURE"});process.exitCode=2;});
