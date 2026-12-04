#!/usr/bin/env node
// One owner, original manual file, saved paired card baseline.
// No automated export, no repeat of the unresolved historical Save,
// no new baseline run, no production database or paid API write.
import fs from "node:fs/promises";
import {constants} from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {isDeepStrictEqual as equal} from "node:util";
import {loadSabySingleVisitJournal} from "../src/sabyExportSingleVisit.js";
import {readSabyResumeFile} from "../src/sabyExportResume.js";
import {parseSabyExportXlsx} from "../src/sabyExportWorkbook.js";
import {SABY_EXPORT_REQUEST} from "../src/sabyExportPolicy.js";
import {planStoppedSabyCardContinuation} from "../src/sabyExportStoppedContinuation.js";
import {operatorFleetOwner,historicalOperatorFleetAudit,observeOperatorFleetProof,
  summarizeOperatorFleetRepair} from "../src/sabyOperatorFleetAudit.js";
import {freshSabyExportSourceRow,sameSabyExportVerifiedOwner} from "../src/sabyExportOwnerRecovery.js";
import {projectSaby187Acceptance} from "../src/sabyExportAcceptance.js";
const BASE="fcc849f05bfc4089fcdd4775ff34dd72041269e0";
const has=k=>process.argv.includes("--"+k),arg=k=>process.argv.find(x=>x.startsWith("--"+k+"="))?.slice(k.length+3);
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_OPERATOR_LARGE_"+c);};
const cmd=(p,a)=>{const r=spawnSync(p,a,{encoding:"utf8",timeout:10000});need(r.status===0&&!r.error,"GUARD");return r.stdout.trim();};
const emit=(stage,obj)=>console.log("["+stage+"] "+JSON.stringify(obj));
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
async function writeReport(dir,value){
  const temp=path.join(dir,"report.json.tmp"),file=path.join(dir,"report.json");
  const h=await fs.open(temp,"wx",0o600);
  try{await h.writeFile(JSON.stringify(value,null,2)+"\n");await h.sync();}finally{await h.close();}
  await fs.link(temp,file);await fs.unlink(temp);
  const d=await fs.open(dir,"r");try{await d.sync();}finally{await d.close();}
}
async function loadInputs(){
  const root=arg("runroot"),stamp=arg("stamp"),inn=arg("inn"),sha=arg("sha256"),out=arg("out"),base=arg("code-root"),rev=arg("expected-sha");
  need(path.isAbsolute(root||"")&&root===await fs.realpath(root)&&path.dirname(root)==="/var/tmp"&&
    /^saby-export-190\.[A-Za-z0-9]+$/.test(path.basename(root))&&/^\d{9,12}$/.test(stamp||"")&&
    /^\d{10}$/.test(inn||"")&&hex(sha)&&/^[a-f0-9]{40}$/.test(rev||"")&&
    out===path.join(root,"operator-fleet-"+stamp+"-"+inn)&&base==="/opt/regionalresearch","PATH");
  need(cmd("git",["-C",base,"rev-parse","HEAD"])===BASE&&
    cmd("git",["-C",base,"status","--porcelain","--untracked-files=normal","--","src","package.json","package-lock.json"])===""&&
    cmd("git",["-C",path.join(root,"code"),"rev-parse","HEAD"])===rev,"BASE_CODE");
  const journal=loadSabySingleVisitJournal(path.join(root,"result-"+stamp),path.join(root,"pilot-"+stamp+".json"),
    {diagnosticUncertain:true});
  const stopped=planStoppedSabyCardContinuation(journal);
  need(stopped.suffix.includes(inn)&&inn!==stopped.uncertain_inn,"COHORT");
  const dir=path.join(root,"card-continuation-"+stamp);
  need((await fs.lstat(dir)).isDirectory()&&dir===await fs.realpath(dir),"CONTINUATION_DIRECTORY");
  const manifest=readSabyResumeFile(path.join(dir,"manifest.json")),report=readSabyResumeFile(path.join(dir,"report.json"));
  const m=manifest.value,r=report.value;
  need(m.version===1&&m.stamp===stamp&&m.base===BASE&&m.rev===r.continuation_commit&&m.new_exports===0&&
    m.diagnostic_only===true&&equal(m.original_hashes,journal.originalHashes)&&
    equal(m.full_cohort,stopped.ids)&&equal(m.suffix,stopped.suffix)&&
    r.scope==="stopped_export_plus_read_only_card_continuation"&&r.base_commit===BASE&&
    r.continuation?.complete===true&&r.baseline_run?.complete===true&&
    r.original_uncertain_ticket_unresolved===true&&r.production_sqlite_writes===0&&r.new_exports===0&&
    equal(r.original_hashes,journal.originalHashes),"CONTINUATION_REPORT");
  function sidecar(kind,ids){
    const keys=r[kind+"_row_hashes"];
    need(Array.isArray(keys)&&equal(keys.map(k=>k.inn),ids)&&keys.every(k=>hex(k.sha256)),"ROW_INDEX");
    const x=readSabyResumeFile(path.join(dir,kind+"-"+inn+".json"));
    need(x.sha===keys.find(k=>k.inn===inn)?.sha256&&x.value.inn===inn,"ROW_HASH");
    return x;
  }
  const b=sidecar("baseline",stopped.ids),c=sidecar("continuation",stopped.suffix);
  const i=stopped.ids.indexOf(inn),row=journal.pilot.cohort.selected[i].row,reference=journal.pilot.references[i];
  const owner=operatorFleetOwner({row,baseline:b.value,continuation:c.value,reference});
  const file=path.join(root,"operator-"+inn+".xlsx");
  const h=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW);
  let bytes;
  try{
    const stat=await h.stat();need(stat.isFile()&&stat.size>0&&stat.size<=32*1024*1024,"FILE");
    bytes=await h.readFile();need(bytes.length===stat.size,"FILE_CHANGED");
  }finally{await h.close();}
  const observation=parseSabyExportXlsx(bytes,owner,{expectedSelection:SABY_EXPORT_REQUEST});
  need(observation.file_sha256===sha&&!journal.ledger.items.some(t=>t.file_sha256===sha),"FILE_HASH");
  const input={observation,owner,reference,baseline:b.value},audit=historicalOperatorFleetAudit(input);
  const hashes={...journal.originalHashes,continuation_manifest:manifest.sha,continuation_report:report.sha,
    baseline_row:b.sha,continuation_row:c.sha,workbook:sha};
  return {out,rev,row,input,audit,hashes};
}
async function main(){
  const x=await loadInputs();
  emit("SABY_OPERATOR_LARGE_FLEET_PREFLIGHT",{...x.audit,baseline_card_ms:x.input.baseline.elapsed_ms,
    original_hashes:x.hashes,receipt_replay_authorized:false,production_writes:0,openai_requests:0});
  need(x.audit.possible_skip_rows>0,"NO_SAFE_CATEGORY");
  if(has("verify-only"))return;
  need(process.platform==="linux"&&has("idle-confirmed")&&has("exclusive-session-confirmed")&&has("live-confirmed")&&
    cmd("systemctl",["show","regionalresearch","-p","ActiveState","--value"])==="inactive","OPT_IN");
  await fs.mkdir(x.out,{mode:0o700});
  const profile=await fs.mkdtemp(path.join(x.out,"profile-"));
  await fs.chmod(profile,0o700);
  let result=null,wallStart=performance.now();
  try{
    const browser=await import("../src/sabyBrowser.js"),auth=await import("../src/sabyAuth.js");
    const env={...process.env,SABY_PROFILE_DIR:profile,SABY_HEADLESS:"false",SABY_SMOKE_ONLY:"false",
      SABY_STAGE12_ENABLED:"true",SABY_MAX_COMPANIES:"0",SABY_FULL_CARD_PASS_ENABLED:"true",
      SABY_PUBLIC_IDENTITY_FALLBACK_ENABLED:"true",SABY_FLEET_TREE_PRODUCTION_ENABLED:"true",
      SABY_ALL_VEHICLE_CATEGORIES_ENABLED:"true",SABY_REUSE_CATALOG_HISTORY_ENABLED:"true",
      SABY_FLEET_TAIL_CLICK_OPT_IN:"false",SABY_FLEET_SNAPSHOT_OPT_IN:"false"};
    await browser.withSabyBrowser(async({page,context,settings})=>{
      need(context.pages().length===1&&settings.login&&settings.password&&settings.fleetTreeProductionOptIn,"CONFIG");
      const login=await auth.authenticateSaby(page,settings,{allowManual:true});
      need(["authenticated","existing_session"].includes(login?.status)&&await auth.sabyProfileSessionReady(page),"AUTH");
      const started=performance.now(),source=structuredClone(x.row),historical=x.input.owner;
      const r={inn:historical.inn,name:source["Организация"]};
      const h=freshSabyExportSourceRow(r,historical);
      source.__evidence={...source.__evidence,...h.__evidence};
      const card=await browser.openSabyExportCard(page,r,settings,{sourceRow:source,
        onEvent:d=>emit("SABY_OPERATOR_LARGE_FLEET_LOOKUP",{inn:r.inn,...d})});
      need(sameSabyExportVerifiedOwner(historical,card.owner)&&page.url()===card.owner.source_url&&
        await card.verifyOwner()===true,"LIVE_OWNER");
      source["Выручка последнего подтвержденного года"]="";
      source["Численность"]="";
      const input={...x.input,owner:card.owner};
      const record=await browser.collectSabySectionsOnExportCard(page,source,settings,{
        contacts:true,financials:true,trucks:true,optimized:true,combinedDetails:true,fullCard:true,allVehicleCategories:true,
        operatorProofRequired:true,reconcileOperatorCategories:async(summary,readOwner)=>{
          const proof=await observeOperatorFleetProof({...input,summary,readOwner});
          emit("SABY_OPERATOR_LARGE_FLEET_PROOF",{verified:Boolean(proof),selected_categories:proof?.selected_categories||[],
            selected_rows:proof?.selected_rows??0,new_exports:0});
          return proof;
        }},card);
      const projection=projectSaby187Acceptance(record,source,Math.max(1,Math.round(performance.now()-started)),
        {requireRepairOwner:true});
      need(projection.status==="verified","REPAIR_OWNER");
      result=summarizeOperatorFleetRepair({...input,card:projection,proof:record.operator_category_proof??null});
      result.live_proof_observed=Boolean(record.operator_category_proof);
      result.live_timing_complete=true;
      result.repair_ratio_excluding_auth=result.live_proof_observed?
        Math.round(100*result.baseline_card_ms/result.operator_repair_ms)/100:null;
      result.manual_export_time_measured=false;
      result.regional_speed_measured=false;
    },{env,autoLogin:false,acceptDownloads:false});
  }catch(e){
    result={inn:x.input.owner.inn,stopped:/^SABY_EXPORT_OPERATOR_[A-Z_]{1,100}$/.test(e?.message||"")?
      e.message:"REDACTED_FAILURE",live_timing_complete:false,acceptance_pass:false};
  }finally{await fs.rm(profile,{recursive:true,force:true}).catch(()=>emit("SABY_OPERATOR_PROFILE_CLEANUP_REQUIRED",{}));}
  const after=await loadInputs();
  need(equal(after.hashes,x.hashes),"ORIGINAL_CHANGED");
  const report={...result,commit:x.rev,original_hashes:x.hashes,
    wall_ms:Math.max(1,Math.round(performance.now()-wallStart)),new_exports:0,
    production_sqlite_writes:0,openai_requests:0,automated_receipt:false,
    original_uncertain_ticket_unresolved:true,acceptance_pass:false,regional_speed_measured:false};
  await writeReport(x.out,report);emit("SABY_OPERATOR_LARGE_FLEET_RESULT",report);
  if(!result?.live_timing_complete||!result.live_proof_observed)process.exitCode=2;
}
main().catch(e=>{emit("SABY_OPERATOR_LARGE_FLEET_FAILED",{reason:/^SABY_EXPORT_[A-Z_]{1,100}$/.test(e?.message||"")?
  e.message:"REDACTED_FAILURE"});process.exitCode=2;});
