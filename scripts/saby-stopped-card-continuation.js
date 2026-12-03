#!/usr/bin/env node
// One bounded operator invocation: preserve existing Excel evidence,
// complete only the unprocessed suffix with overlapping ordinary card
// lookup, then run the independent 187 baseline on the frozen cohort.
// No Save, download, receipt replay, production write or paid request.
import fs from "node:fs/promises";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {setTimeout as sleep} from "node:timers/promises";
import {loadSabySingleVisitJournal} from "../src/sabyExportSingleVisit.js";
import {readSabyResumeFile} from "../src/sabyExportResume.js";
import {planStoppedSabyCardContinuation,compareStoppedSabyCardContinuation} from "../src/sabyExportStoppedContinuation.js";
import {runSabyCardReadAhead} from "../src/sabyCardReadAhead.js";
import {projectSaby187Acceptance} from "../src/sabyExportAcceptance.js";
import {withSabyHistoricalNavigationHint} from "../src/sabyHistoricalNavigation.js";
import {freshSabyExportSourceRow} from "../src/sabyExportOwnerRecovery.js";
import {compareSabyVerifiedFleetDetail} from "../src/sabyFleetRouteContinuity.js";
import {sabyNameMatches} from "../src/sabyEnrichment.js";
import {trackSabySessionSockets} from "../src/sabySearchTransport.js";
const BASE="fcc849f05bfc4089fcdd4775ff34dd72041269e0";
const has=k=>process.argv.includes("--"+k),arg=k=>process.argv.find(x=>x.startsWith("--"+k+"="))?.slice(k.length+3);
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_STOPPED_CARD_"+c);};
const emit=(stage,obj)=>console.log("["+stage+"] "+JSON.stringify(obj));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const cmd=(p,a)=>{const r=spawnSync(p,a,{encoding:"utf8",timeout:10000});need(r.status===0&&!r.error,"GUARD");return r.stdout.trim();};
const safeReview=(e,inn)=>({inn,status:"review",reason:e?.name==="SabyReview"&&/^[a-z_]{1,70}$/.test(e.code||"")?e.code:
  /^SABY_(?:EXPORT|CARD_READ_AHEAD)_[A-Z_]{1,90}$/.test(e?.message||"")?e.message:"collector_error"});
const sections={contacts:true,financials:true,trucks:true,optimized:true,combinedDetails:true,fullCard:true,allVehicleCategories:true};
async function write(dir,name,value){
  const file=path.join(dir,name),tmp=file+".tmp",h=await fs.open(tmp,"wx",0o600);
  try{await h.writeFile(JSON.stringify(value,null,2)+"\n");await h.sync();}finally{await h.close();}
  await fs.link(tmp,file);await fs.unlink(tmp);
  const d=await fs.open(dir,"r");try{await d.sync();}finally{await d.close();}
}
async function main(){
  const candidate=arg("candidate"),planPath=arg("pilot"),out=arg("out"),base=arg("code-root"),rev=arg("expected-sha");
  need([candidate,planPath,out,base].every(p=>path.isAbsolute(p||""))&&/^[a-f0-9]{40}$/.test(rev||""),"PATH");
  const root=await fs.realpath(path.dirname(candidate)),stamp=path.basename(candidate).match(/^result-(\d+)$/)?.[1];
  need(stamp&&candidate===path.join(root,"result-"+stamp)&&planPath===path.join(root,"pilot-"+stamp+".json")&&
    out===path.join(root,"card-continuation-"+stamp)&&base==="/opt/regionalresearch"&&await fs.realpath(base)===base,"PATH");
  need(cmd("git",["-C",base,"rev-parse","HEAD"])===BASE&&
    cmd("git",["-C",base,"status","--porcelain","--untracked-files=normal","--","src","package.json","package-lock.json"])===""&&
    cmd("git",["-C",path.join(root,"code"),"rev-parse","HEAD"])===rev,"BASE_CODE");
  const journal=loadSabySingleVisitJournal(candidate,planPath,{diagnosticUncertain:true});
  const plan=planStoppedSabyCardContinuation(journal),original=structuredClone(journal.originalHashes);
  const candidates=plan.settled.filter(t=>t.state==="parsed").map(t=>
    readSabyResumeFile(path.join(candidate,"comparison-"+t.id+".json")).value);
  need(candidates.every(r=>r.file_source==="automated"),"ORIGINAL_SOURCE");
  const rowByInn=new Map(journal.pilot.cohort.selected.map(e=>[String(e.row["ИНН"]),e.row]));
  const hints=new Map((journal.pilot.candidate_navigation_hints?.hints||[]).map(h=>[h.inn,h]));
  const sourceRow=inn=>{
    const row=structuredClone(rowByInn.get(inn));
    if(inn===plan.uncertain_inn){
      const h=freshSabyExportSourceRow({inn,name:row["Организация"]},{...journal.ticket.owner,verified:true});
      row.__evidence={...row.__evidence,...h.__evidence};return row;
    }
    return hints.has(inn)?withSabyHistoricalNavigationHint(row,hints.get(inn)):row;
  };
  if(has("verify-only")){
    // Validate every planned navigation input and every saved projection
    // before acquiring a new browser session or stopping production.
    for(const inn of plan.suffix)sourceRow(inn);
    compareStoppedSabyCardContinuation({journal,candidates,continued:[],baseline:[],
      continuationMs:1,baselineMs:null,continuationComplete:false,baselineComplete:false});
    emit("SABY_STOPPED_CARD_PLAN",{stamp,prior_export_companies:plan.prefix.length,
      continuation_companies:plan.suffix.length,baseline_companies:plan.ids.length,uncertain_inn:plan.uncertain_inn,
      historical_receipt_correlated:false,ledger_changed:false,new_exports:0,openai_requests:0});return;
  }
  need(process.platform==="linux"&&has("idle-confirmed")&&has("exclusive-session-confirmed")&&has("live-confirmed")&&
    cmd("systemctl",["show","regionalresearch","-p","ActiveState","--value"])==="inactive","OPT_IN");
  await fs.mkdir(out,{mode:0o700});
  await write(out,"manifest.json",{version:1,stamp,rev,base:BASE,original_hashes:original,
    suffix:plan.suffix,full_cohort:plan.ids,new_exports:0,diagnostic_only:true});
  const candidateBrowser=await import("../src/sabyBrowser.js"),candidateAuth=await import("../src/sabyAuth.js");
  const baselineBrowser=await import(pathToFileURL(base+"/src/sabyBrowser.js")),baselineAuth=await import(pathToFileURL(base+"/src/sabyAuth.js"));
  const events=[],continued=[],baseline=[];
  const onEvent=e=>{events.push(e);emit("SABY_CARD_LOOKAHEAD",e);};
  async function session(kind,browser,auth,callback){
    const profile=await fs.mkdtemp(path.join(out,kind+"-profile-"));
    await fs.chmod(profile,0o700);
    const start=performance.now();let outcome={complete:false,stopped:"browser_unavailable",active_ms:null};
    const env={...process.env,SABY_PROFILE_DIR:profile,SABY_HEADLESS:"false",SABY_SMOKE_ONLY:"false",
      SABY_STAGE12_ENABLED:"true",SABY_MAX_COMPANIES:"0",SABY_FULL_CARD_PASS_ENABLED:"true",
      SABY_PUBLIC_IDENTITY_FALLBACK_ENABLED:"true",SABY_FLEET_TREE_PRODUCTION_ENABLED:"true",
      SABY_ALL_VEHICLE_CATEGORIES_ENABLED:"true",SABY_REUSE_CATALOG_HISTORY_ENABLED:"true",
      SABY_FLEET_TAIL_CLICK_OPT_IN:"false",SABY_FLEET_SNAPSHOT_OPT_IN:"false"};
    try{
      await browser.withSabyBrowser(async ctx=>{
        const {page,settings}=ctx;
        if(!settings.login||!settings.password||!settings.fleetTreeProductionOptIn){
          outcome={complete:false,stopped:"configuration",active_ms:null};return;
        }
        const login=await auth.authenticateSaby(page,settings,{allowManual:true});
        if(!["authenticated","existing_session"].includes(login?.status)||!await auth.sabyProfileSessionReady(page)){
          outcome={complete:false,stopped:"auth_unverified",active_ms:null};return;
        }
        outcome=await callback(ctx);
      },{env,autoLogin:false,acceptDownloads:false});
    }catch(error){
      // A broken session or storage failure is terminal for this run;
      // retain the already fsynced observations and report its stop.
      // Never retry the browser or start the baseline after failure.
      outcome={complete:false,stopped:"session_or_storage_failure",active_ms:null};
      emit("SABY_STOPPED_CARD_SESSION_FAILED",{kind,reason:safeReview(error,"").reason});
    }finally{await fs.rm(profile,{recursive:true,force:true}).catch(()=>emit("SABY_CARD_PROFILE_CLEANUP_REQUIRED",{}));}
    return {...outcome,wall_ms:Math.max(1,Math.round(performance.now()-start))};
  }
  const continuation=await session("continuation",candidateBrowser,candidateAuth,async({page,context,settings})=>{
    need(context.pages().length===1,"CONTEXT");
    const trackers=[],start=performance.now();
    try{
      const result=await runSabyCardReadAhead({
        rows:plan.suffix.map(inn=>({inn,name:String(rowByInn.get(inn)["Организация"]).trim()})),initialPage:page,
        openPage:async()=>{need(context.pages().length===1,"PAGE_CAP");const p=await context.newPage();
          p.setDefaultTimeout(6000);trackers.push(trackSabySessionSockets(p));return p;},
        canLookup:async()=>{
          const info=await fs.readFile("/proc/meminfo","utf8");
          return Number(/^\s*MemAvailable:\s+(\d+)\s+kB$/m.exec(info)?.[1])>=524288;
        },
        delayMs:settings.delayMs,onEvent,
        lookup:(p,r)=>candidateBrowser.openSabyExportCard(p,r,settings,{sourceRow:sourceRow(r.inn),
          onEvent:e=>onEvent({...e,inn:r.inn})}),
        verify:async(p,r,card)=>{
          if(p.context()!==context||p.isClosed()||card?.root?.page()!==p||
            card.owner?.verified!==true||card.owner.inn!==r.inn||!sabyNameMatches(card.owner.name,r.name)||
            p.url()!==card.owner.source_url)return false;
          if(r.inn===plan.uncertain_inn&&(card.owner.kpp!==journal.ticket.owner.kpp||
            !compareSabyVerifiedFleetDetail(journal.ticket.owner.source_url,card.owner.source_url).ok))return false;
          await p.bringToFront();
          return await card.verifyOwner()===true&&p.url()===card.owner.source_url;
        },
        collect:async(p,r,card)=>{
          const row=structuredClone(rowByInn.get(r.inn));
          row["Выручка последнего подтвержденного года"]="";row["Численность"]="";
          const result=await candidateBrowser.collectSabySectionsOnExportCard(p,row,settings,sections,card);
          return projectSaby187Acceptance(result,row,1,{requireRepairOwner:true});
        },
        review:(e,r)=>safeReview(e,r.inn),
        isSystemic:e=>!(e instanceof candidateBrowser.SabyReview&&e.scope==="company"),
        shouldStop:(r,p)=>p.isClosed()||["search_service_unavailable","search_loading_stalled"].includes(r.reason),
        record:async r=>{
          await write(out,"continuation-"+r.inn+".json",r);continued.push(r);
          emit("SABY_STOPPED_CARD_PROGRESS",{inn:r.inn,status:r.status,elapsed_ms:r.elapsed_ms,
            processed:continued.length,total:plan.suffix.length,new_exports:0});
        }});
      return {...result,active_ms:Math.max(1,Math.round(performance.now()-start))};
    }finally{for(const stop of trackers)stop?.();}
  });
  // Do not make any additional live visits on a failed candidate
  // session, service-limit or resource problem. Preserve its evidence.
  let baselineRun={complete:false,stopped:"continuation_incomplete",wall_ms:null,active_ms:null,suffix_active_ms:null};
  if(continuation.complete)baselineRun=await session("baseline",baselineBrowser,baselineAuth,async({page,settings})=>{
    const start=performance.now();let suffixStart=null,consecutive=0,stopped=null;
    for(const inn of plan.ids){
      if(inn===plan.suffix[0])suffixStart=performance.now();
      const row=structuredClone(rowByInn.get(inn)),began=performance.now();
      row["Выручка последнего подтвержденного года"]="";row["Численность"]="";
      let observation;
      try{
        const result=await baselineBrowser.collectSabySections(page,row,settings,sections);
        observation=projectSaby187Acceptance(result,row,Math.max(1,Math.round(performance.now()-began)));
        consecutive=0;
      }catch(error){
        observation={...safeReview(error,inn),elapsed_ms:Math.max(1,Math.round(performance.now()-began))};
        consecutive=error instanceof baselineBrowser.SabyReview&&error.scope==="company"?0:consecutive+1;
      }
      await write(out,"baseline-"+inn+".json",observation);baseline.push(observation);
      emit("SABY_STOPPED_CARD_BASELINE",{inn,status:observation.status,elapsed_ms:observation.elapsed_ms,
        processed:baseline.length,total:plan.ids.length});
      if(page.isClosed()||consecutive>=3||["search_service_unavailable","search_loading_stalled"].includes(observation.reason)){
        stopped="collector_circuit";break;
      }
      if(baseline.length<plan.ids.length)await sleep(settings.delayMs);
    }
    return {complete:stopped===null&&baseline.length===plan.ids.length,stopped,
      active_ms:Math.max(1,Math.round(performance.now()-start)),
      suffix_active_ms:suffixStart===null?null:Math.max(1,Math.round(performance.now()-suffixStart))};
  });
  const current=loadSabySingleVisitJournal(candidate,planPath,{diagnosticUncertain:true});
  need(same(current.originalHashes,original)&&current.ticket.id===journal.ticket.id,"ORIGINAL_CHANGED");
  const compare=compareStoppedSabyCardContinuation({journal:current,candidates,continued,baseline,
    continuationMs:continuation.wall_ms,baselineMs:baselineRun.wall_ms,
    continuationComplete:continuation.complete,baselineComplete:baselineRun.complete});
  const report={...compare,base_commit:BASE,continuation_commit:rev,original_hashes:original,
    continuation,baseline_run:baselineRun,
    suffix_active_ratio:continuation.complete&&baselineRun.complete&&baselineRun.suffix_active_ms&&continuation.active_ms?
      Math.round(baselineRun.suffix_active_ms/continuation.active_ms*100)/100:null,
    suffix_ratio_scope:"same_order_read_only_card_suffix_excluding_auth_not_regional",
    events,continuation_row_hashes:continued.map(r=>({inn:r.inn,sha256:readSabyResumeFile(path.join(out,"continuation-"+r.inn+".json")).sha})),
    baseline_row_hashes:baseline.map(r=>({inn:r.inn,sha256:readSabyResumeFile(path.join(out,"baseline-"+r.inn+".json")).sha}))};
  await write(out,"report.json",report);emit("SABY_STOPPED_CARD_RESULT",report);
  if(!compare.complete)process.exitCode=2;
}
main().catch(e=>{emit("SABY_STOPPED_CARD_FAILED",{reason:/^SABY_[A-Z_]{1,120}$/.test(e?.message||"")?e.message:"REDACTED_FAILURE"});process.exitCode=2;});
