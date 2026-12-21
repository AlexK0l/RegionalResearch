// Only after the running cold worker has released both file locks.
// The only authenticated UI operations are opening/closing the filter
// panel, exact-INN searches, reading cards and returning to Companies.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {channel} from "node:diagnostics_channel";
import {runAudit} from "./saby-cold-live-audit.mjs";
import {reviewedResult} from "./saby-cold-reviewed-result.mjs";
import {describeStopped,inspectImports,stoppedReviewIssues,readEvents} from "./saby-cold-stopped.mjs";
import {fault,summarize} from "./saby-cold-diagnostics.mjs";
import {filterShape} from "./saby-cold-confirm.mjs";
import * as cold from "./saby-ryazan-cold.mjs";
import {readSabyPublicProfile} from "../src/sabyPublicRegisteredIdentity.js";
import {sabyRegistryAccount} from "../src/sabyCompanyRegistry.js";
import {catalogAccountPending} from "../src/sabyBulkCatalogAcquisition.js";
import {catalogRestorePending} from "../src/sabyBulkCatalogRuntime.js";
import {withSabyBrowser} from "../src/sabyBrowser.js";
import {readDirectSabyCatalog,waitDirectCatalog,clickDirectResult,DIRECT_CATALOG_INPUT} from "../src/sabyDirectSearchCatalog.js";
import {readCatalogState,captureCatalogBaseline,isCatalogRoute,openCatalogDocument} from "../src/sabyBulkCatalogUi.js";
import {openSabyCatalog,rememberSabyCatalogOrigin} from "../src/sabyCatalogNavigation.js";
import {submitSabyCompanySearch} from "../src/sabySearch.js";
import {observeSabySearchTransport} from "../src/sabySearchTransport.js";
import {directQueryProof,readSabyIndividualOwner,classifySabyIndividualOwner} from "../src/sabyIndividualLookup.js";
import {scanSabyPrivateRegistryOwner} from "../src/sabyPublicIdentityFallback.js";
import {checkSabyReportNames,compareSabyOwnerColumn} from "../src/sabyReportNameCheck.js";
import {projectSabyAtomicOwner} from "../src/sabyExportAtomicSnapshot.js";

const app="/opt/regionalresearch",root="9ea795f4-a439-466a-8358-a17dc1616502";
const revision="c704c1c01a23f52fd7e87a4fc3fe56a6a1d404f1";
const emit=(event,v)=>fs.writeSync(1,"POST_"+event+" "+JSON.stringify(v)+"\n");
const need=(v,code)=>{if(!v)throw Error("SABY_POST_"+code);};
const hash=x=>createHash("sha256").update(x).digest("hex");
const json=p=>JSON.parse(fs.readFileSync(p));
const elapsed=start=>Math.round(performance.now()-start);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

export function postflightSafe({cp,report,trace,orders,catalog,ledger}){
  return cp.phase==="completed"&&cp.saby_stats?.fullSweepCompleted===true&&!cp.saby_stats.xlsxBlocked&&
    report?.finished===true&&report.revision===revision&&report.prior_unchanged===true&&
    trace.unreadable===0&&!trace.ui.repeated&&!trace.ui.unattributed&&trace.ui.started===trace.ui.returned&&
    !catalog.pending&&!catalog.restore_pending&&orders.pending===0&&orders.duplicate_inns===0&&orders.missing_name_files===0&&
    orders.tickets===orders.acknowledged&&orders.tickets===orders.parsed+orders.rejected&&trace.ui.started===orders.tickets&&
    ledger.tickets===orders.tickets&&ledger.acknowledged===orders.tickets&&!ledger.changed_during_read&&!ledger.duplicate_receipts&&!ledger.duplicate_owners;
}
export function sampleNames(cases,receipts=[]){
  const ordered=new Set(receipts.map(r=>r.row));
  return [...new Set(cases.filter(c=>c.kind==="review"&&c.pass==="full"&&
    c.reason==="card_legal_name_unverified"&&(c.detail==="ambiguous_about_labels"||c.card==="ambiguous_about_labels")&&
    c.owner?.kpp_present===true&&!c.owner.ip&&!c.owner.ceased&&!c.owner.head_tab&&!c.owner.branch&&
    !ordered.has(c.row)&&Number.isInteger(c.row)&&c.row>0&&c.row<=413).map(c=>c.row))].slice(0,4);
}

async function probeFilter(page){
  const opened=await openCatalogDocument(page),before=await readCatalogState(page),direct=await readDirectSabyCatalog(page);
  need(before?.searchEmpty&&direct&&!direct.busy&&!direct.panelOpen,"CATALOG_NOT_READY");
  let proof,verdict="accepted";
  try{
    await captureCatalogBaseline(page,{emit:e=>{
      if(e.stage==="baseline_panel_proof")proof=e;
    }});
  }catch(e){
    if(!/^SABY_CATALOG_UI_BASELINE_[A-Z_]+$/.test(e?.message))throw e;
    verdict=e.message;
  }
  const after=await readCatalogState(page),d=await readDirectSabyCatalog(page);
  need(after?.searchEmpty&&d&&!d.panelOpen&&same(before.chips,after.chips)&&
    same(d.restrictions,direct.restrictions)&&after.statusChip===before.statusChip,"FILTER_CHANGED");
  emit("CATALOG",{verdict,matched:opened.matched,shape:before.shape,direct:filterShape(direct),proof,
    unchanged:true,filters_applied:0,new_orders:0});
  return before.chips;
}

async function exactCard(page,row){
  const inn=row["ИНН"],base=await waitDirectCatalog(page,inn,x=>!x.busy&&!x.panelOpen&&!x.serviceError,8000);
  need(base&&isCatalogRoute(page)&&!base.inputExact,"LIST");
  const field=page.locator(DIRECT_CATALOG_INPUT).filter({visible:true});
  need(await field.count()===1&&await field.isEditable()&&isCatalogRoute(page),"SEARCH_FIELD");
  const transport=observeSabySearchTransport(page,inn,{armed:false});
  const blocked=()=>{const t=transport.summary();return t.http_401||t.http_403||t.http_429||t.http_5xx;};
  let proof,state,origin;
  try{
    const submit=await submitSabyCompanySearch(page,inn,{isListRoute:()=>isCatalogRoute(page),
      findSearch:async()=>({field}),
      beforeFirstFill:()=>transport.arm(),dispatchSeen:()=>transport.hasExactInnEvidence()||blocked(),
      maxAttempts:1,timeoutMs:5000,actionTimeoutMs:5000});
    need(submit.ok&&!blocked(),"DISPATCH");
    state=await waitDirectCatalog(page,inn,x=>blocked()||x.serviceError||
      transport.hasExactInnEvidence()&&directQueryProof(base,x,transport.dispatch())!=="unconfirmed",15000);
    need(!blocked()&&!state?.serviceError,"SERVICE");
    if(!state||state.rows.length!==1||state.rows[0].branch)
      return {skip:!state?"no_stable_exact_result":state.rows.length!==1?"multiple_results":"branch",
        onList:!!state&&isCatalogRoute(page)};
    proof=directQueryProof(base,state,transport.dispatch());
    need(["http_completed","dispatched_and_changed"].includes(proof),"UNCONFIRMED_QUERY");
    origin=page.url();
    await clickDirectResult(page,inn,state,0);
  }finally{transport.stop();}
  const until=Date.now()+18000;
  while(Date.now()<until){
    const a=await readSabyIndividualOwner(page,inn);
    await delay(350);
    if(!a?.kpp||!same(a,await readSabyIndividualOwner(page,inn)))continue;
    const status=classifySabyIndividualOwner({inn,name:row["Организация"],card:a,kpps:row["КПП"]?[row["КПП"]]:[]});
    if(!["verified","card_legal_name_unverified"].includes(status)||a.ceased||a.headTab||a.branch)
      return {skip:"card_scope_refused"};
    const remembered=rememberSabyCatalogOrigin(page,origin,a.route,{stamp:state.documentStamp,listEntry:state.listEntry,inn});
    return {card:a,remembered,proof};
  }
  return {skip:"owner_not_stable"};
}

async function probeNames(page,targets,rows,guard,chips){
  for(const [i,n] of targets.entries()){
    await guard();
    const row=rows.get(n),inn=row["ИНН"],start=performance.now();
    const found=await exactCard(page,row);
    if(!found.card){
      emit("NAME",{row:n,skip:found.skip});
      if(found.onList&&same((await readCatalogState(page))?.chips,chips))continue;
      break;
    }
    const {route,title,kpp}=found.card;
    const x=await page.evaluate(scanSabyPrivateRegistryOwner,{inn});
    need(x&&x.title===title&&page.url()===route,"CARD_CHANGED");
    const shape={labels:compareSabyOwnerColumn(x,inn,kpp)};
    const tag=channel("regionalresearch.saby.test");
    const listener=e=>{
      if(e.inn!==inn)return;
      if(e.event==="about_label_check")for(const k of ["inn_label_count","kpp_label_count","inn_matches","kpp_matches","about_present"])shape[k]=e[k];
      if(e.event==="name_evidence"&&/^[a-z_]{1,60}$/.test(e.reason))shape.reason=e.reason;
    };
    let verdict;
    tag.subscribe(listener);
    try{verdict=await checkSabyReportNames({page,row,inn,kpp,title,route});}
    finally{tag.unsubscribe(listener);}
    const latest=await readSabyIndividualOwner(page,inn);
    const sameOwner=same(latest,found.card)&&page.url()===route;
    const owner=verdict.ok&&sameOwner&&projectSabyAtomicOwner({...x,kind:"registered_alias"},
      {inn,name:row["Организация"],route,identity:verdict.identity});
    const confirmed=owner?.inn===inn&&owner.kpp===kpp&&!!owner.registered_alias;
    emit("NAME",{row:n,query:found.proof,remembered:found.remembered,owners_header:x.ownersInnColumn===true,
      ...shape,confirmed,check:!sameOwner?"owner_changed":verdict.ok&&!confirmed?"alias_not_proved":verdict.reason,
      elapsed_ms:elapsed(start)});
    if(!sameOwner||["public_page_challenge","http_status_not_ok"].includes(shape.reason))break;
    if(!found.remembered||page.url()!==route)break;
    await guard();
    const next=rows.get(targets[i+1])?.["ИНН"]||[...rows.values()].find(r=>r["ИНН"]!==inn)["ИНН"];
    const t=performance.now(),events=[];
    const back=await openSabyCatalog(page,{inn:next,reuse:true,onReturn:e=>events.push(e)});
    const ready=await waitDirectCatalog(page,next,v=>!v.busy&&!v.panelOpen&&!v.serviceError,8000);
    const after=await readCatalogState(page);
    need(ready&&after&&same(chips,after.chips),"RETURN_UNCONFIRMED");
    emit("RETURN",{row:n,events,reused:back.historyHit,ready_ms:elapsed(t)});
  }
}

export async function inspectStoppedRun({dir,env,cp,plan,orders,catalog,report,trace,snapshot,announce=emit}){
  const events=readEvents(dir+"/events.jsonl");
  const audit=describeStopped({cp,plan,orders,events});
  announce("PASS",audit.progress);
  announce("QUEUE",audit.markers);
  announce("CAUSES",audit.counts);
  for(const row of audit.focus)announce("FOCUS",row);
  const issues=stoppedReviewIssues({cp,plan,report,trace,orders,catalog,events,
    result:json(dir+"/result.json"),input:json(dir+"/input.json"),snapshot:snapshot.snapshot,ledger:snapshot.ledger,revision});
  if(issues.length){announce("OFFLINE_ONLY",{issues,new_orders:0});return null;}
  const imports=await inspectImports({env,cp,plan,orders});
  need(imports.checked===orders.summary.parsed,"PARSED_TOTAL");
  announce("IMPORTS",imports);
  return audit.progress;
}

async function main(){
  const dataRoot=app+"/data",dir=dataRoot+"/saby-cold/ryazan-20261217-continued";
  const stopped=process.argv.length===4&&process.argv[3]==="--stopped-copy";
  need(process.cwd()===app&&process.getuid()!==0&&(process.argv.length===3||stopped)&&fs.realpathSync(dir)===dir,"INVOCATION");
  const sourcePin=()=>[".json","/progress.json","/events.jsonl","/input.json","/result.json","/result.xlsx",
    "/diagnostics.json","/resume-started.json","/pipeline.json"].map(s=>hash(fs.readFileSync(dir+s)));
  const initial=sourcePin();
  const snapshot=runAudit(dataRoot),meta=json(dir+".json"),cp=cold.readProgress(dir+"/progress.json");
  const report=json(dir+"/diagnostics.json"),trace=summarize(dir+"/events.jsonl");
  const cfg=cold.coldRuntime.readConfig(process.argv[2]),env=cold.settings(cfg,dir,root);
  const plan=json(dir+"/input.json").saby_deferred_inns,state=cp.saby_pass_state;
  cold.assertCursor(cp,root,plan);
  need(meta.account===sabyRegistryAccount(cfg.SABY_LOGIN)&&state.xlsx_pipeline_id===json(dir+"/resume-started.json").id&&
    state.xlsx_pipeline_id===json(dir+"/pipeline.json").id&&
    env.SABY_STAGE12_EXPORT_STATE_DIR===dataRoot+"/saby-native-exports","ACCOUNT");
  const account=env.SABY_STAGE12_EXPORT_STATE_DIR+"/"+meta.account,sweep=account+"/sweep-"+state.xlsx_pipeline_id;
  const pin=()=>[...sourcePin(),hash(fs.readFileSync(sweep+"/ledger.json"))];
  const before=pin();
  need(same(initial,before.slice(0,-1)),"SOURCE_CHANGED");
  const catalog=cold.coldRuntime.catalogInfo(env,state),orders=cold.inspectOrders(env,state,plan);
  const targets=sampleNames(trace.cases,orders.rows),ledger=snapshot.ledger;
  emit("STATE",{finished:report.finished,attempts:state.attempted.length,orders:orders.summary,ledger,targets,
    pending:orders.rows.filter(t=>!["parsed","fallback"].includes(t.state)).map(({row,state,acknowledged})=>({row,state,acknowledged}))});
  emit("TIMING",snapshot.excel);
  let partial;
  if(stopped){
    partial=await inspectStoppedRun({dir,env,cp,plan,orders,catalog,report,trace,snapshot});
    if(!partial)return;
  }else if(!postflightSafe({cp,report,trace,orders:orders.summary,catalog,ledger})){
    emit("OFFLINE_ONLY",{reason:"incomplete_or_unsafe",last:trace.cases.filter(c=>["exception","guard","stage12_recovery_blocked"].includes(c.kind))
      .slice(-5).map(c=>({row:c.row,reason:c.reason,kind:c.kind})),new_orders:0});return;
  }
  const guard=async()=>{
    await cold.coldRuntime.idle(cfg.API_ACCESS_TOKEN);
    need(!fs.existsSync(account+"/account.lock")&&!catalogRestorePending(cfg)&&
      !catalogAccountPending(path.resolve(cfg.SABY_CATALOG_AUTO_STATE_DIR||"data/saby-catalog-acquisition"),meta.account),"BUSY");
  };
  const check=async()=>{await guard();need(same(before,pin()),"SOURCE_CHANGED");};
  await check();
  const prior=cold.checkAccount(env,state.xlsx_pipeline_id);
  emit("MODE",{review_only:true,finished:report.finished,new_orders:0,pass_started:false});
  let browser;
  try{
    // Public Saby lookups use an empty non-persistent context. A blocked
    // profile never grants authority for a new download or an export.
    const readProfile=async(inn,kpp,name)=>{
      if(!browser){
        const {chromium}=await import("playwright");
        browser=await chromium.launch({headless:true,
          env:Object.fromEntries(["PATH","HOME","TMPDIR","LANG","XDG_CACHE_HOME"].filter(k=>process.env[k]).map(k=>[k,process.env[k]]))});
      }else await delay(1000);
      return readSabyPublicProfile(browser,inn,kpp,name,{timeoutMs:10000});
    };
    let result;
    try{result=await reviewedResult({dataRoot,sweep,cp,plan,trace,orders,guard:check,report:emit,readProfile,partial});}
    finally{if(browser)await browser.close();}
    emit("COPY",result);
    if(result.profiles_stopped||result.unresolved.some(x=>["public_page_challenge","profile_limit","http_status_not_ok"].includes(x.reason))){
      emit("UI_SKIPPED",{reason:"profile_unavailable"});return;
    }
    await check();
    const profile=fileURLToPath(new URL("../probe-profile",import.meta.url));
    need(!fs.existsSync(profile),"PROFILE");
    const ui={SABY_LOGIN:cfg.SABY_LOGIN,SABY_PASSWORD:cfg.SABY_PASSWORD,SABY_BROWSER_CHANNEL:cfg.SABY_BROWSER_CHANNEL,
      SABY_HEADLESS:"false",SABY_PROFILE_DIR:profile,SABY_REUSE_CATALOG_HISTORY_ENABLED:"true"};
    const rows=new Map(["direct_buyers","intermediaries","leasing"].flatMap(k=>cp.final_result[k])
      .map(row=>[plan.indexOf(row["ИНН"])+1,row]).filter(([n])=>n>0));
    await withSabyBrowser(async({page})=>{
      await check();
      const chips=await probeFilter(page);
      await probeNames(page,targets,rows,check,chips);
    },{env:ui,acceptDownloads:false});
    emit("DONE",{review_only:true,finished:report.finished,new_orders:0,new_downloads:0,pass_started:false});
  }finally{
    need(same(before,pin())&&cold.checkAccount(env,state.xlsx_pipeline_id)===prior,"SOURCE_CHANGED");
    emit("PRESERVED",{cursor:true,results:true,ledger:true,new_orders:0});
  }
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))
  main().catch(e=>{emit("STOP",fault(e));process.exitCode=1;});
