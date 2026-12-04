#!/usr/bin/env node
// Explicit Linux/VPS live smoke, isolated from production jobs/SQLite.
// Run only from a separate clean checkout after the operator stops the
// service and confirms no other browser/export is using the account.
import fs from "node:fs/promises";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {setTimeout as sleep} from "node:timers/promises";
import {fileURLToPath} from "node:url";
import {withSabyBrowser,openSabyExportCard,readSabyExportFirstEvidence,resetSabyExportCardUi,SabyReview,collectSabySectionsOnExportCard} from "../src/sabyBrowser.js";
import {isSabyExportDeferredReason} from "../src/sabyExportDeferred.js";
import {validateSabyExportPilot,parseSabyExportPilot,parseSabyExportRecovered,summarizeSabyExportPilot,compareSabyExportCandidateFleet} from "../src/sabyExportPilot.js";
import {createHash} from "node:crypto";
import {sabyInn} from "../src/sabyEnrichment.js";
import {loadSabyExportResume,readSabyResumeFile} from "../src/sabyExportResume.js";
import {createSabySerialExportAdapter} from "../src/sabyExportSerialAdapter.js";
import {runSabyExportPipeline} from "../src/sabyExportPipeline.js";
import {materializeSabyExportRecord,auditSabyExportRowApplication} from "../src/sabyExportRecord.js";
import {parsePhoneEntries as parseShadowPhones} from "../src/phoneExport.js";
import {readSabyRegionalPhoneClaims,addFrozenSabyPhoneCompetitors} from "../src/sabyRegionalPhoneClaims.js";
import {createSabyExportQueue} from "../src/sabyExportQueue.js";
import {runSabyTransferPreflight,safeSabyTransferException} from "../src/sabyExportTransferDiagnostics.js";
import {prepareSabyIsolatedExportSession} from "../src/sabyExportIsolatedSession.js";
import {readSabyOperatorFile} from "../src/sabyExportOperatorFile.js";
import {freshSabyExportSourceRow} from "../src/sabyExportOwnerRecovery.js";
import {projectSabyExportAcceptance,projectSaby187Acceptance} from "../src/sabyExportAcceptance.js";
import {planSabyExportGaps} from "../src/sabyExportGapPlan.js";
import {observeSabySameVisitFleetProof,observeSabyIndependentCategoryProof,
  combineSabySameVisitCategoryProof} from "../src/sabyExportSameVisitFleet.js";
import {observeSabyPendingFinance,attachSabyPendingFinance} from "../src/sabyExportPendingFinance.js";
import {createSabyLookupOverlap,SABY_LOOKUP_OVERLAP} from "../src/sabyExportLookupOverlap.js";
import {trackSabySessionSockets} from "../src/sabySearchTransport.js";
import {withSabyHistoricalNavigationHint} from "../src/sabyHistoricalNavigation.js";
import {SABY_SINGLE_VISIT,loadSabySingleVisitJournal,readSabySingleVisitTicket,makeSabySingleVisitRow,
  summarizeSabySingleVisit,sabySingleVisitCollectionSettings} from "../src/sabyExportSingleVisit.js";

const need=(ok,code)=>{if(!ok)throw Error("SABY_EXPORT_SMOKE_"+code);};
const argv=process.argv.slice(2),has=x=>argv.includes("--"+x);
const arg=x=>argv.find(a=>a.startsWith("--"+x+"="))?.slice(x.length+3);
const root=path.resolve(fileURLToPath(new URL("..",import.meta.url)));
const smokeSamples=[{inn:"0275009544",name:"Башнефтегеофизика, АО"},
  {inn:"1000002634",name:"Кемь-ЛЕС, ООО"}];
function command(program,args){
  const r=spawnSync(program,args,{encoding:"utf8",timeout:10000});
  need(r.status===0&&!r.error,"GUARD");return r.stdout.trim();
}
function guard(){
  need(process.platform==="linux"&&has("idle-confirmed")&&has("exclusive-session-confirmed")&&has("live-confirmed"),"OPT_IN");
  const state=command("systemctl",["show","regionalresearch","-p","LoadState","-p","ActiveState"]).split(/\r?\n/);
  need(state.includes("LoadState=loaded")&&state.includes("ActiveState=inactive"),"SERVICE_NOT_STOPPED");
  need(command("git",["-C",root,"status","--porcelain","--untracked-files=normal"])==="","CHECKOUT_NOT_CLEAN");
  need(command("git",["-C",root,"rev-parse","HEAD"])===arg("expected-sha"),"CODE_REVISION");
  need(path.isAbsolute(process.env.SABY_PROFILE_DIR||"")&&process.env.SABY_HEADLESS!=="true","PROFILE_OR_DISPLAY");
}
async function atomicJson(dir,name,value,{exclusive=false}={}){
  const dest=path.join(dir,name),temp=path.join(dir,name+".tmp");
  let h;
  try{
    h=await fs.open(temp,"wx",0o600);await h.writeFile(JSON.stringify(value,null,2)+"\n");await h.sync();await h.close();h=null;
    if(exclusive){await fs.link(temp,dest);await fs.unlink(temp);}
    else await fs.rename(temp,dest);
    const d=await fs.open(dir,"r");try{await d.sync();}finally{await d.close();}
  }finally{await h?.close().catch(()=>{});await fs.unlink(temp).catch(()=>{});}
}
async function main(){
  if(has("help")){console.log("Live isolated smoke: --live-confirmed --idle-confirmed --exclusive-session-confirmed --expected-sha=<SHA> --out=/private/result-directory [--first-unbaselined-smoke|--pilot-file=/private/pilot.json [--resume-existing --resume-stamp=<timestamp> [--isolated-profile]]]");return;}
  guard();
  const out=arg("out");
  need(path.isAbsolute(out||""),"OUTPUT");
  const dest=path.resolve(out);
  const profile=await fs.realpath(process.env.SABY_PROFILE_DIR);
  need((await fs.stat(profile)).isDirectory(),"PROFILE_MISSING");
  const parent=await fs.realpath(path.dirname(dest));
  const canonical=path.join(parent,path.basename(dest));
  const inside=(base,file)=>file===base||file.startsWith(base+path.sep);
  need(![root,profile,"/opt/regionalresearch"].some(base=>inside(base,canonical)),"OUTPUT_SCOPE");
  const resuming=has("resume-existing"),pilotPath=arg("pilot-file"),isolated=has("isolated-profile"),inline=has("single-visit-gaps");
  const overlap=has("overlap-lookup");
  need(!overlap||inline&&isolated&&!resuming,"LOOKUP_OVERLAP_OPT_IN");
  need(!inline||isolated&&Boolean(pilotPath),"INLINE_OPT_IN");
  need(!isolated||resuming||Boolean(pilotPath),"ISOLATED_PROFILE_REQUIRES_PILOT");
  const manual=has("operator-confirm-existing"),operatorFile=arg("operator-file"),operatorSha=arg("operator-sha256");
  need(manual?!inline&&isolated&&resuming&&operatorFile&&operatorSha:!operatorFile&&!operatorSha,"OPERATOR_FILE_ARGS");
  let resume=null,pilot=null,pilotSha=null,operatorRecovery=null;
  if(resuming){
    need(pilotPath&&/^\d{9,12}$/.test(arg("resume-stamp")||""),"RESUME_ARGS");
    resume=inline?loadSabySingleVisitJournal(dest,pilotPath):loadSabyExportResume(dest,pilotPath);
    need(!inline||!resume.complete,"INLINE_ALREADY_COMPLETE");
    pilot=resume.pilot;pilotSha=resume.pilotSha;
    need(resume.mode!=="continue_unsubmitted"||isolated&&!manual,"CONTINUATION_REQUIRES_ISOLATED");
    need(!manual||resume.mode==="recover_download","OPERATOR_FILE_ALREADY_RECONCILED");
    if(manual)operatorRecovery=await readSabyOperatorFile({file:operatorFile,root:parent,
      expectedSha256:operatorSha,ticket:resume.ticket,confirmed:true});
    await atomicJson(dest,"resume-"+arg("resume-stamp")+".json",{
      version:1,commit:arg("expected-sha"),pilot_sha256:pilotSha,
      profile_mode:isolated?"new_isolated":"existing",resume_mode:resume.mode,
      ...(manual?{operator_handoff:{inn:resume.ticket.owner.inn,file_sha256:operatorSha,
        source:"operator_supplied",same_receipt_attested_by_operator:true}}:{}),
      original_hashes:resume.originalHashes,previous_report:resume.report,previous_ledger:resume.ledger
    },{exclusive:true});
    if(inline){
      // Archive before clearing an old report. After a later crash the
      // journal is authoritative; never compare a stale report to new receipts.
      if(resume.reportPresent){
        need(readSabyResumeFile(path.join(dest,"report.json")).sha===resume.originalHashes.report,"INLINE_REPORT_CHANGED");
        await fs.unlink(path.join(dest,"report.json"));
        const d=await fs.open(dest,"r");try{await d.sync();}finally{await d.close();}
      }
      for(const row of resume.missingRows)
        await atomicJson(dest,"inline-repair-"+row.ticket_id+".json",row,{exclusive:true});
    }
  }else await fs.mkdir(dest,{mode:0o700});
  if(pilotPath&&!resuming){
    need(path.isAbsolute(pilotPath)&&path.dirname(await fs.realpath(pilotPath))===parent&&
      /^pilot-\d+\.json$/.test(path.basename(pilotPath)),"PILOT_PATH");
    const bytes=await fs.readFile(pilotPath);
    need(bytes.length<=32*1024*1024,"PILOT_SIZE");
    pilot=validateSabyExportPilot(JSON.parse(bytes.toString("utf8")));
    pilotSha=createHash("sha256").update(bytes).digest("hex");
  }
  const samples=pilot?pilot.cohort.selected.map(e=>({inn:sabyInn(e.row["ИНН"]),name:String(e.row["Организация"]).trim()})):smokeSamples;
  const sourceRows=new Map((pilot?.cohort.selected||[]).map(e=>[sabyInn(e.row["ИНН"]),e.row]));
  const lookupRows=new Map(sourceRows);
  for(const hint of pilot?.candidate_navigation_hints?.hints||[])
    lookupRows.set(hint.inn,withSabyHistoricalNavigationHint(sourceRows.get(hint.inn),hint));
  const references=new Map((pilot?.references||[]).map(e=>[e.inn,e]));
  const regionalClaims=pilot?.regional_phone_claims?readSabyRegionalPhoneClaims(pilot.regional_phone_claims):null;
  const supplements=new Map(),pendingFinance=new Map();
  const extended=pilot?.references.length===30;
  need(!inline||extended,"INLINE_PLAN");
  const inlineRows=new Map([...(resume?.inlineRows||[]),...(resume?.missingRows||[])].map(r=>[r.inn,r]));
  const started=performance.now(),events=[],observations=resume?structuredClone(resume.report.observations):[];
  // Keep the original aggregate timing, and add disjoint per-owner
  // intervals only for the size-stratified comparison. Deliberate
  // inter-company throttle and preflight are outside these intervals.
  const overlapRun=overlap||resume?.run.lookup_overlap===SABY_LOOKUP_OVERLAP;
  const sizeTiming=inline&&!overlapRun&&pilot?.cohort.size_policy==="known_fleet_size_strata_v1";
  let companyClock=null;
  const emitEvent=e=>{events.push(e);console.log("[SABY_EXPORT_SMOKE_TIMING] "+JSON.stringify(e));};
  const log=e=>{
    emitEvent(sizeTiming&&companyClock&&e.inn===undefined?{...e,inn:companyClock.inn}:e);
    if(sizeTiming&&companyClock&&e.inn===companyClock.inn&&
      ["inline_repair","export_company_deferred"].includes(e.stage)){
      const offset_ms=Math.round(performance.now()-started);
      emitEvent({stage:"size_company_end",inn:e.inn,offset_ms,
        elapsed_ms:offset_ms-companyClock.offset_ms,
        outcome:e.stage==="inline_repair"?"terminal":"deferred"});
      companyClock=null;
    }
  };
  if(!resume){
    await atomicJson(dest,"run.json",{version:1,commit:arg("expected-sha"),max_pending:1,
      companies:samples.map(x=>x.inn),pilot_sha256:pilotSha,
      ...(inline?{strategy:SABY_SINGLE_VISIT}:{}),...(overlap?{lookup_overlap:SABY_LOOKUP_OVERLAP}:{})},{exclusive:true});
    // Even an entirely reviewed plan must have a durable empty ledger.
    // If preflight fails, this is a stopped report, not a completed run.
    await atomicJson(dest,"ledger.json",createSabyExportQueue({maxPending:1,persist:async()=>{}}).snapshot(),{exclusive:true});
  }
  // A fresh private directory avoids dependence on an ambient TMPDIR.
  // Keep the default production browser launch and policies unchanged.
  const downloadsPath=await fs.mkdtemp(path.join(dest,"downloads-"));
  await fs.chmod(downloadsPath,0o700);
  let result=inline&&resume&&resume.remaining.length===0?
    {stopped:null,ledger:resume.ledger,review:resume.deferred,unprocessed:[]}:null,isolatedProfile=null;
  // A failed preflight has not touched any company. Preserve the prior
  // pre-reservation review/stop reason so continuation stays possible.
  const blocked=()=>inline&&resume?({stopped:"preflight_failed",ledger:resume.ledger,
    review:resume.deferred,unprocessed:resume.remaining}):resume?({stopped:resume.mode==="continue_unsubmitted"?resume.report.stopped:"reconciliation_required",ledger:resume.ledger,
    review:resume.report.review,unprocessed:resume.report.unprocessed}):({
    stopped:"preflight_failed",ledger:createSabyExportQueue({maxPending:1,persist:async()=>{}}).snapshot(),
    review:[],unprocessed:samples.map(x=>x.inn)
  });
  try{
    // This opt-in uses a newly created private profile for both the
    // pre-login control and authenticated export session. Never copy or
    // open the production profile in this mode.
    if(isolated&&!result){
      isolatedProfile=await fs.mkdtemp(path.join(dest,"isolated-profile-"));
      await fs.chmod(isolatedProfile,0o700);
      need(await fs.realpath(isolatedProfile)===isolatedProfile&&
        !inside(profile,isolatedProfile)&&!inside(isolatedProfile,profile),"ISOLATED_PROFILE_SCOPE");
    }
    // Compare the exact browser wrapper and installed Chromium with a
    // new empty profile FIRST. No auth, no original-profile copy, no
    // Saby navigation, no new exports. Close it before using the real
    // profile so peak memory does not double. Do not modify policies.
    if(resume&&!isolated){
      const controlRoot=await fs.mkdtemp(path.join(dest,"clean-control-"));
      const profileDir=path.join(controlRoot,"profile"),downloadDir=path.join(controlRoot,"downloads");
      await fs.mkdir(profileDir,{mode:0o700});await fs.mkdir(downloadDir,{mode:0o700});
      let control={http:false,blob:false,ok:false};
      try{
        control=await withSabyBrowser(async({context})=>runSabyTransferPreflight(context,{
          onDiagnostic:e=>log({...e,profile:"clean"})
        }),{env:{...process.env,SABY_SMOKE_ONLY:"true",SABY_HEADLESS:"false",
          SABY_STAGE12_ENABLED:"false",SABY_REUSE_CATALOG_HISTORY_ENABLED:"false",SABY_PROFILE_DIR:profileDir},
          autoLogin:false,acceptDownloads:true,downloadsPath:downloadDir});
      }catch(error){log({stage:"download_clean_browser_failed",reason:safeSabyTransferException(error)});}
      finally{await fs.rm(controlRoot,{recursive:true,force:true}).catch(()=>{});}
      log({stage:"download_preflight_result",profile:"clean",...control});
      // If the clean profile fails, the same browser environment cannot
      // be trusted. No reason to launch/authenticate the real profile.
      if(!control.ok)result=blocked();
    }
    if(!result)result=await withSabyBrowser(async({page,context,settings})=>{
    if(isolated){
      const readiness=await prepareSabyIsolatedExportSession({page,context,settings,onDiagnostic:log});
      if(!readiness.ready)return blocked();
    }else if(resume){
      const preflight=await runSabyTransferPreflight(context,{onDiagnostic:e=>log({...e,profile:"existing"})});
      log({stage:"download_preflight_result",profile:"existing",...preflight});
      if(!preflight.ok){
        // No Saby history download or Save if the same local browser
        // cannot first transfer both synthetic controls.
        return blocked();
      }
      await page.bringToFront();
    }
    const collectionSettings=inline?sabySingleVisitCollectionSettings(settings,{isolated,ready:true,
      scopedEmpty:String(process.env.SABY_SCOPED_EMPTY_ENABLED??"true").toLowerCase()!=="false"}):settings;
    const lookup=async(cardPage,r)=>openSabyExportCard(cardPage,r,collectionSettings,{
      sourceRow:lookupRows.get(r.inn),onEvent:e=>emitEvent({...e,inn:r.inn,lookup_prefetch:true})});
    const spareTrackers=[];
    if(overlap)need(context.pages().length===1,"LOOKUP_OVERLAP_CONTEXT");
    const overlapLookup=overlap?createSabyLookupOverlap({initialPage:page,delayMs:settings.delayMs,
      // Leave headroom for the existing temporary public identity tab.
      // Do not turn low memory into a company review or another Save.
      canLookup:async()=>{
        const info=await fs.readFile("/proc/meminfo","utf8");
        const available=Number(/^MemAvailable:\s+(\d+)\s+kB$/m.exec(info)?.[1]);
        return Number.isSafeInteger(available)&&available>=524288;
      },
      openPage:async()=>{
        need(context.pages().length===1,"LOOKUP_OVERLAP_PAGE_CAP");
        const spare=await context.newPage();spare.setDefaultTimeout(6000);
        spareTrackers.push(trackSabySessionSockets(spare));
        need(context.pages().length===2,"LOOKUP_OVERLAP_PAGE_CAP");
        return spare;
      },lookup,onEvent:emitEvent}):null;
    const openCard=async(r,{recoveryTicket=null,page:cardPage=page,prefetchedCard=null}={})=>{
        // The persisted verified ticket's exact route is the navigation
        // hint for recovery, not an older hint from the checkpoint.
        const sourceRow=recoveryTicket?freshSabyExportSourceRow(r,{...recoveryTicket.owner,verified:true}):
          lookupRows.get(r.inn);
        const event=e=>log({...e,inn:r.inn});
        let card=prefetchedCard;
        if(card){
          if(card.owner.inn!==r.inn||cardPage.url()!==card.owner.source_url||await card.verifyOwner()!==true)
            throw Error("SABY_EXPORT_OWNER_CHANGED");
          // Refresh the timestamp only after the actual current owner proof.
          card.owner.verified_at=new Date().toISOString();
        }else card=await openSabyExportCard(cardPage,r,collectionSettings,pilot?{sourceRow,onEvent:event}:{});
        if(pilot){
          if(recoveryTicket&&resume?.priorSupplement){
            supplements.set(r.inn,{evidence:resume.priorSupplement,after:false});
          }else{
            // All new requests and fresh recovery observations are
            // passive-only. Existing durable pre-submission supplements
            // above remain unchanged. After-receipt evidence can never
            // retroactively verify the historical inventory.
            const evidence=await readSabyExportFirstEvidence(cardPage,card,{onEvent:event});
            supplements.set(r.inn,{evidence,after:Boolean(recoveryTicket)});
          }
        }
        return card;
    };
    const adapter=createSabySerialExportAdapter({page,exclusiveSession:true,retainCompletedCard:inline,durablePending:inline,
      ...(inline?{observePending:async({ticket,receiptKey,card})=>{
        const prior=supplements.get(ticket.owner.inn);
        if(!prior||prior.after||prior.evidence?.financials?.revenue_rub!=null||
          typeof card?.readVisibleFinance!=="function")return false;
        const proof=await observeSabyPendingFinance({ticket,receiptKey,readVisible:card.readVisibleFinance});
        if(!proof)return false;
        pendingFinance.set(ticket.id,proof);
        return true;
      }}:{}),
      // In an explicitly isolated, exclusive first export after operator
      // recovery, a fresh history baseline may not exist. Use the same
      // bounded pending-to-ready correlation as the initial live smoke.
      // Never accept any persisted previous receipt key.
      allowFirstUnbaselinedSmoke:(!resume||manual||["continue_unsubmitted","inline_continue"].includes(resume.mode))&&has("first-unbaselined-smoke"),
      excludedReceiptKeys:[...new Set([...(pilot?.excluded_receipt_keys||[]),
        ...(resume?.ledger.items.map(t=>t.receipt_key).filter(Boolean)||[])])],
      openVerifiedCard:openCard,resetCardUi:p=>resetSabyExportCardUi(p,settings),onEvent:log,
      ...(overlapLookup?{takePrefetchedCard:overlapLookup.take,
        persistReceiptIntent:(t,proof)=>atomicJson(dest,"receipt-intent-"+t.id+".json",proof,{exclusive:true}),
        persistFastReadyProof:(t,proof)=>atomicJson(dest,"receipt-fast-ready-"+t.id+".json",proof,{exclusive:true})}: {})});
    let attemptedCompanies=0;
    try{return await runSabyExportPipeline({companies:samples,adapter,maxPending:1,onDiagnostic:log,
      ...(overlapLookup?{afterSubmitted:overlapLookup.start}:{}),
      // Adapter retains its bounded receipt deadline. Do not exhaust
      // generic idle polls earlier; no other company enters this slot.
      ...(inline?{pollMs:250,maxIdlePolls:200}:{}),
      ...(inline?{afterTerminal:async(ticket,o)=>{
        const inn=ticket.owner.inn,reference=references.get(inn),row=structuredClone(sourceRows.get(inn));
        const evidence=readSabySingleVisitTicket(dest,ticket),candidate=evidence.candidate;
        need(Boolean(o)===Boolean(candidate),"INLINE_CANDIDATE");
        const gaps=planSabyExportGaps(candidate,reference);
        let card=null,cardRecord=null,fleetProof=null,categoryProof=null,repairStatus="not_needed";
        const began=performance.now();
        if(gaps.reasons.length){
          // History cleanup must succeed before moving on. A missing
          // owner after cleanup is local review, not another navigation.
          const current=await adapter.takeCompletedCard(ticket);
          repairStatus="same_visit_unavailable";
          if(current){
            repairStatus="same_visit_attempted";
            if(gaps.revenue)row["Выручка последнего подтвержденного года"]="";
            else if(candidate?.revenue_rub!=null)row["Выручка последнего подтвержденного года"]=candidate.revenue_rub;
            if(gaps.employees)row["Численность"]="";
            try{
              const record=await collectSabySectionsOnExportCard(adapter.currentPage(),row,collectionSettings,{
                contacts:gaps.contacts,financials:gaps.financials,trucks:gaps.trucks,
                visibleContactsOnly:!overlapRun&&gaps.reasons.includes("contacts_visible_crosscheck"),
                freshContactFields:{phones:!candidate?.phones.length,emails:!candidate?.emails.length},
                reconcileExportSummary:(summary,readOwner)=>observeSabySameVisitFleetProof({ticket,evidence,reference,summary,readOwner,
                  onDiagnostic:d=>log({stage:"fleet_export_proof",inn,...d})}),
                reconcileExportCategories:(summary,readOwner)=>observeSabyIndependentCategoryProof({ticket,evidence,reference,summary,readOwner,
                  onDiagnostic:d=>log({stage:"fleet_export_proof",inn,...d})}),
                optimized:true,combinedDetails:true,fullCard:true,allVehicleCategories:true
              },current);
              cardRecord=record;
              card=projectSaby187Acceptance(record,row,Math.max(1,Math.round(performance.now()-began)),{requireRepairOwner:true});
              if(card.status==="verified"){
                fleetProof=record.export_index_proof??null;
                const proof=record.export_category_proof;
                if(!fleetProof&&proof&&combineSabySameVisitCategoryProof({ticket,evidence,reference,proof,card}))
                  categoryProof=proof;
                else if(proof)log({stage:"inline_category_proof_unavailable",inn});
              }
              log({stage:"inline_sections",inn,source_fleet_index:Boolean(fleetProof),
                xlsx_categories:categoryProof?.selected_categories.length??0,
                contacts_ms:record.timing?.contacts_ms??0,financials_ms:record.timing?.financials_ms??0,
                fleet_ms:record.timing?.fleet_ms??0,ready_ms:record.timing?.ready_ms??0});
              repairStatus="same_visit_attempted";
            }catch(error){
              // Only explicit company-local owner loss can be skipped.
              // A systemic browser error stops the next Save; the old
              // terminal receipt and immutable projection remain valid.
              if(!(error instanceof SabyReview&&error.scope==="company"))throw error;
              card={inn,status:"review",reason:"same_visit_owner_unverified"};
            }
          }
        }
        const entry=makeSabySingleVisitRow({ticket,evidence,reference,row,planSha:pilotSha,card,repairStatus,fleetProof,categoryProof,
          elapsedMs:Math.round(performance.now()-began)});
        await atomicJson(dest,"inline-repair-"+ticket.id+".json",entry,{exclusive:true});
        inlineRows.set(inn,entry);
        // Test actual application to a private row copy, not merely
        // contact counts or model hashes. Never change the source row.
        try{
          const sourceRow=sourceRows.get(inn),owners=new Map();
          for(const other of sourceRows.values()){
            for(const {phone} of parseShadowPhones(other["Телефон"])){
              if(!owners.has(phone))owners.set(phone,new Set());
              owners.get(phone).add(other);
            }
          }
          const materialized=materializeSabyExportRecord({ticket,evidence,reference,row:sourceRow,planSha:pilotSha,
            entry,observation:o,cardRecord});
          addFrozenSabyPhoneCompetitors(owners,regionalClaims,sourceRow,materialized);
          log({stage:"shadow_row_application",regional_phone_claims:Boolean(regionalClaims),inn,...auditSabyExportRowApplication({
            record:materialized,row:sourceRow,phoneOwners:owners,transport:true})});
        }catch(error){
          log({stage:"shadow_row_application",inn,status:"review",
            reason:/^SABY_EXPORT_RECORD_[A-Z_]+$/.test(error?.message||"")?error.message:"projection_unavailable",
            production_writes:0});
        }
        log({stage:"inline_repair",inn,repair_status:repairStatus,card_verified:entry.card_verified,
          elapsed_ms:entry.elapsed_ms,issues:entry.issues,new_save:false});
      }}:{}),
      ...(extended?{beforeCompany:async row=>{
        if(attemptedCompanies++)await sleep(settings.delayMs);
        if(sizeTiming){
          need(!companyClock,"SIZE_TIMING_OVERLAP");
          companyClock={inn:row.inn,offset_ms:Math.round(performance.now()-started)};
          emitEvent({stage:"size_company_begin",...companyClock});
        }
      }}:{}),
      // Do not classify arbitrary message text. Only the production
      // typed company-local legal-name review from openCompany qualifies.
      ...(pilot?{
        priorDeferred:resume?.deferred||[],
        classifyCardError:async(error,{row,retried})=>{
          if(error instanceof SabyReview&&error.scope==="company"&&isSabyExportDeferredReason(error.code))return error.code;
          // A repeated failure of our own strict identity guard can be
          // deferred ONLY after a successful, quiet catalog reset.
          if(retried&&["SABY_EXPORT_OWNER_CHANGED","SABY_EXPORT_OWNER_UNVERIFIED",
            "SABY_EXPORT_KPP_OR_SCOPED_OWNER_UNVERIFIED","SABY_EXPORT_SERIAL_OWNER_CHANGED",
            "SABY_EXPORT_OWNER_READ_TIMEOUT"].includes(error?.message)){
            try{if(await adapter.resetPreSubmit(row))return error.message==="SABY_EXPORT_OWNER_READ_TIMEOUT"?
              "card_render_timeout":"export_owner_unverified";}catch{}
          }
          return null;
        },
        recoverPreSubmit:async({row,phase,error})=>{
          // Retry only specific pre-Save proof/selection failures.
          // An auth, transport, history or browser error stays systemic.
          const code=error?.message;
          const owner=["SABY_EXPORT_OWNER_CHANGED","SABY_EXPORT_OWNER_UNVERIFIED",
            "SABY_EXPORT_KPP_OR_SCOPED_OWNER_UNVERIFIED","SABY_EXPORT_SERIAL_OWNER_CHANGED",
            "SABY_EXPORT_UI_OWNER_CHANGED","SABY_EXPORT_OWNER_READ_TIMEOUT"].includes(code);
          const ui=phase==="selection"&&typeof code==="string"&&
            /^SABY_EXPORT_UI_(?:SELECTION_(?:UNVERIFIED|CHANGED)|DIALOG_ALREADY_OPEN|MENU_ALREADY_OPEN|ACTION_LIMIT|(?:DIALOG|CONTROL|SAVE|MENU|MENU_ITEM|EXPAND)_WAIT_TIMEOUT)$/.test(code);
          if(!owner&&!ui)return false;
          // Extended exports no longer execute active finance or drawer
          // probes on either attempt. Reset only the known quiet UI.
          return adapter.resetPreSubmit(row);
        },
        persistDeferred:async review=>atomicJson(dest,"review-"+review.inn+".json",{
          version:1,pilot_sha256:pilotSha,review,new_save:false
        },{exclusive:true})
      }:{}),
      ...(resume?{snapshot:resume.ledger,recoverDownload:resume.mode==="recover_download"&&!manual,
        ...(inline?{resumeTerminalSnapshot:true}:{})}:{}),
      ...(manual?{operatorRecovery:{...operatorRecovery,prepare:async t=>{
        const c=await openCard({inn:t.owner.inn,name:t.owner.name},{recoveryTicket:t});
        need(c.owner.inn===t.owner.inn&&c.owner.kpp===t.owner.kpp&&c.owner.source_url===t.owner.source_url&&
          await c.verifyOwner()===true,"OPERATOR_LIVE_OWNER");
      }}}:{}),
      ...(pilot?{parse:(bytes,owner,ticket)=>{
        const s=supplements.get(owner.inn);
        const pending=pendingFinance.get(ticket.id);
        pendingFinance.delete(ticket.id);
        if(s?.after)return parseSabyExportRecovered(bytes,owner,ticket,s.evidence);
        const parsed=parseSabyExportPilot(bytes,owner,ticket,s?.evidence);
        return pending?attachSabyPendingFinance(parsed,ticket,pending):parsed;
      }}:{}),
      persistLedger:async ledger=>{
        // Persist the pre-submit supplement BEFORE the reserved intent,
        // so it survives a transfer failure or subsequent process exit.
        if(pilot)for(const t of ledger.items.filter(x=>x.state==="reserved")){
          const s=supplements.get(t.owner.inn);
          need(s&&!s.after,"SUPPLEMENT_NOT_CAPTURED");
          await atomicJson(dest,"supplement-"+t.id+".json",s.evidence,{exclusive:true});
        }
        await atomicJson(dest,"ledger.json",ledger);
      },
      persistRejected:async(ticket,diagnostic)=>atomicJson(dest,"rejected-"+ticket.id+".json",{
        version:1,id:ticket.id,inn:ticket.owner.inn,receipt_key:ticket.receipt_key,...diagnostic
      },{exclusive:true}),
      persistObservation:async(ticket,o)=>{
        const summary={id:ticket.id,inn:ticket.owner.inn,file_sha256:o.file_sha256,
          selected_request:ticket.selected_request,identity:o.identity.status,
          ...(o.file_source?{file_source:o.file_source}:{}),
          phones:o.contacts.phones.length,emails:o.contacts.emails.length,
          employees:o.financials.employees,revenue_candidate:o.financials.revenue_candidate,
          fleet:{status:o.fleet.status,sheet_status:o.fleet.sheet_status,exported_rows:o.fleet.exported_rows,model_rows:o.fleet.model_rows}};
        // Counts and candidate evidence only. No raw contact values,
        // vehicle identifiers, workbook files or production CRM writes.
        if(pilot){
          summary.quality=summarizeSabyExportPilot(o,references.get(ticket.owner.inn));
          // Retain every original model/year row in a private file.
          // No VIN, GRZ, raw phone/email values or other workbook sheets.
          await atomicJson(dest,"vehicle-evidence-"+ticket.id+".json",{
            id:ticket.id,inn:ticket.owner.inn,file_sha256:o.file_sha256,
            ...(o.file_source?{file_source:o.file_source}:{}),
            live_evidence:o.live_evidence,fleet:o.fleet
          },{exclusive:true});
          if(extended){
            const comparison=projectSabyExportAcceptance(o,ticket,summary.quality,{availabilityAware:inline,crosscheckContacts:inline});
            if(inline){
              summary.vehicle_evidence_sha256=readSabyResumeFile(path.join(dest,"vehicle-evidence-"+ticket.id+".json")).sha;
              summary.supplement_sha256=readSabyResumeFile(path.join(dest,"supplement-"+ticket.id+".json")).sha;
            }
            summary.comparison_sha256=createHash("sha256").update(JSON.stringify(comparison,null,2)+"\n").digest("hex");
            await atomicJson(dest,"comparison-"+ticket.id+".json",comparison,{exclusive:true});
          }
          supplements.delete(ticket.owner.inn);
        }
        await atomicJson(dest,"observation-"+ticket.id+".json",summary,{exclusive:true});
        observations.push(summary);
      }
    });}finally{
      await overlapLookup?.drain();
      for(const stop of spareTrackers)stop?.();
    }
  },{env:{...process.env,SABY_SMOKE_ONLY:"true",SABY_HEADLESS:"false",SABY_STAGE12_ENABLED:"false",
    ...(pilot?{SABY_REUSE_CATALOG_HISTORY_ENABLED:"true",SABY_PUBLIC_IDENTITY_FALLBACK_ENABLED:"true"}:{}),
    ...(isolated?{SABY_PROFILE_DIR:isolatedProfile}:{})},
    autoLogin:!isolated,acceptDownloads:true,downloadsPath});
  }finally{
    // Do not touch the previous receipt, plan, or observations.
    // This directory was created exclusively for this browser session.
    await fs.rm(downloadsPath,{recursive:true,force:true}).catch(()=>{});
    // Temporary authenticated profile contains session secrets. Remove
    // only our own newly allocated directory after closing the context.
    // The original Saby profile is never removed or modified here.
    if(isolatedProfile)await fs.rm(isolatedProfile,{recursive:true,force:true}).catch(()=>{
      log({stage:"isolated_profile_cleanup_required"});
    });
  }
  // Include historical candidate comparisons for ALL durable exports,
  // not just new ones. Old observations and vehicle evidence remain
  // untouched. Never re-export a company to calculate this report.
  const candidateFleetComparisons=[];
  if(pilot)for(const o of observations){
    const e=readSabyResumeFile(path.join(dest,"vehicle-evidence-"+o.id+".json")).value;
    need(e.id===o.id&&e.inn===o.inn&&e.file_sha256===o.file_sha256&&
      (e.file_source??null)===(o.file_source??null),"CANDIDATE_EVIDENCE");
    candidateFleetComparisons.push({inn:o.inn,...compareSabyExportCandidateFleet(e.fleet,references.get(o.inn))});
  }
  const wall=Math.round(performance.now()-started);
  const report={version:1,commit:arg("expected-sha"),
    ...(resume?{origin_commit:resume.run.commit,previous_commit:resume.report.commit,
      resume_count:(resume.report.resume_count||0)+1,
      ...(!inline?{cumulative_wall_ms:(resume.report.cumulative_wall_ms||resume.report.wall_ms)+wall}:{})}:{}),
    ...(inline?{timing_complete:!resume||resume.report.timing_complete===true,
      cumulative_wall_ms:!resume?wall:resume.report.timing_complete===true?resume.report.cumulative_wall_ms+wall:null}:{}),
    ...(overlapRun?{lookup_overlap:SABY_LOOKUP_OVERLAP}:{}),
    wall_ms:wall,profile_mode:isolated?"new_isolated":"existing",
    max_pending:1,pilot_sha256:pilotSha,stopped:result.stopped,states:result.ledger.items.map(t=>({inn:t.owner.inn,state:t.state,reason:t.reason,...(t.file_source?{file_source:t.file_source}:{})})),
    review:result.review,unprocessed:result.unprocessed,observations,events,
    ...(pilot?{candidate_fleet_comparisons:candidateFleetComparisons}:{}),
    ...(inline?{strategy:SABY_SINGLE_VISIT,inline_repair:summarizeSabySingleVisit({
      ids:samples.map(x=>x.inn),ledger:result.ledger,review:result.review,unprocessed:result.unprocessed,
      stopped:result.stopped,rows:[...inlineRows.values()]})}:{}),
    production_sqlite_writes:0,openai_requests:0};
  await atomicJson(dest,"report.json",report,{exclusive:!resume});
  console.log("[SABY_EXPORT_SMOKE_RESULT] "+JSON.stringify(report));
  if(inline?!report.inline_repair.complete:
    result.stopped||observations.length!==samples.length||result.ledger.items.some(t=>t.state!=="parsed"))process.exitCode=2;
}
main().catch(e=>{console.error("[SABY_EXPORT_SMOKE_FAILED] "+
  (/^SABY_EXPORT_[A-Z_]+$/.test(e?.message||"")?e.message:"REDACTED_FAILURE"));process.exitCode=2;});
