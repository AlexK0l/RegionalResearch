// One isolated, licensed company-list export. No individual order, cursor
// writer, workflow restart, history replay or external identity providers.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {acquireSabyRegionalCatalog,catalogRestorePending,catalogResumePlan,
  runCatalogAcquisitionCycle,sabyCatalogAutoPolicy} from "../src/sabyBulkCatalogRuntime.js";
import {SABY_REGION_LOCAL_MAX_ROWS,acquireCatalogBatch,catalogAccountPending,listCatalogAcquisitions} from "../src/sabyBulkCatalogAcquisition.js";
import {SABY_LIST_EXPORT_MAX_ROWS} from "../src/sabyRegionalLimits.js";
import {catalogErrorCode} from "../src/sabyBulkCatalogUi.js";
import {sabyBulkPython,requireSabyBulkPython} from "../src/sabyBulkWorkbookStream.js";
import {openSabyCompanyRegistry,sabyRegistryAccount,auditSabyRegistryCoverage} from "../src/sabyCompanyRegistry.js";
import {sabyRegistryBulkPolicy} from "../src/sabyCompanyRegistryBulk.js";
import {projectSabyRegistryOptimization} from "../src/sabyCompanyRegistryOptimizationAudit.js";
import {sabyWholeRegionBaseline} from "../src/sabyWholeRegionOwner.js";
import {sabyEligibleRows,sabyInn} from "../src/sabyEnrichment.js";
import {withSabyBrowser} from "../src/sabyBrowser.js";
import {readPreviousBatch,pinRegionalOrder,inspectExistingRegion} from "./saby-regional-receipt.mjs";
import {sampleOwners,testCompaniesList} from "./saby-warm-companies.mjs";
import {inspectHistoryAccess} from "../src/sabyRegionalReceipt.js";
import * as cold from "./saby-ryazan-cold.mjs";
import {runAudit} from "./saby-cold-live-audit.mjs";

const region="Рязанская область",root="9ea795f4-a439-466a-8358-a17dc1616502";
const revision="c704c1c01a23f52fd7e87a4fc3fe56a6a1d404f1";
const app="/opt/regionalresearch",original=app+"/data/saby-cold/ryazan-20261217";
const dir=original+"-continued",out=original+"-catalog";
const need=(ok,code)=>{if(!ok)throw Error("SABY_BATCH_"+code);};
const hash=x=>createHash("sha256").update(x).digest("hex");
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const json=p=>JSON.parse(fs.readFileSync(p));
const send=(kind,v)=>fs.writeSync(1,"BATCH_"+kind+" "+JSON.stringify(v)+"\n");
function privateDir(d){
  if(!fs.existsSync(d))fs.mkdirSync(d,{mode:0o700});
  const s=fs.lstatSync(d);
  need(s.isDirectory()&&s.uid===process.getuid()&&!(s.mode&0o077)&&fs.realpathSync(d)===d,"PRIVATE_DIR");
}
function ui(e){
  if(!["catalog_ready","baseline_state","baseline_panel_proof","baseline_refusal","catalog_operation","catalog_export_refused",
      "region_panel_check","region_count_check","region_confirmed","count_confirmed_before_mark","selection_state","restore_state",
      "first_company_marked","regional_selection","excel_requested","excel_processing","excel_browser_event","excel_wait","excel_downloaded","regional_file_verified","regional_import_progress","regional_batch_complete",
      "restored_previous_catalog","catalog_restore_pending","recovery_unavailable"].includes(e.stage))return;
  send("UI",Object.fromEntries(Object.entries(e).filter(([k,v])=>typeof v==="boolean"||Number.isFinite(v)||
    ["stage","mode","operation","reason","code","status"].includes(k)&&/^[a-zA-Z0-9_]{1,120}$/.test(v))));
}
export function batchBudget(records,{account,cycleId,pending,intent}){
  need(records.length<=1,"MULTIPLE_BATCHES");
  const x=records[0];
  if(!x){
    need(!pending&&!intent,"UNRESOLVED_INTENT");
    return "one_region";
  }
  need(x.account===account&&x.cycleId===cycleId&&x.regional===true&&x.region===region&&
    x.scope==="all"&&x.count===x.matchedCount&&x.count>0&&x.count<=SABY_REGION_LOCAL_MAX_ROWS,"FOREIGN_OR_PARTIAL_BATCH");
  need(intent?.cycleId===cycleId&&intent.account===account&&intent.count===x.count&&
    intent.filterDigest===x.filterDigest,"INTENT_MISMATCH");
  need(!pending||x.reserved,"RESERVATION_MISMATCH");
  need(["downloaded","imported"].includes(x.phase),"UNRESOLVED_ORDER");
  return "local_only";
}
function projectCatalog(registry,input,env){
    const plan=input.saby_deferred_inns;
    const cursor={version:1,strategy:"full_card_v3",fleet_scope:"all_commercial_v1",
      fleet_categories:"all_vehicle_categories_v1",planned_inns:plan,phase_index:0,
      attempted:[],combined_detail_attempts:{},full_card_attempts:{}};
    const coverage=auditSabyRegistryCoverage(registry,input.final_result,{plannedInns:plan});
    const {audit,result}=projectSabyRegistryOptimization(registry,input.final_result,cursor,{policy:sabyRegistryBulkPolicy(env)});
    need(coverage.rows===plan.length&&audit.planned===plan.length&&!audit.attempted&&
      !audit.delta.fleet_sections_avoided,"PLAN_CHANGED");
    return {result,audit,coverage};
}

export async function verifyBatch({env,cycleId,input,entries}){
  const root=env.SABY_CATALOG_AUTO_STATE_DIR,account=sabyRegistryAccount(env.SABY_LOGIN);
  const items=listCatalogAcquisitions(root,account),s=items[0];
  need(items.length===1&&s.phase==="imported"&&s.cycleId===cycleId&&s.regional===true&&s.region===region&&
    s.scope==="all"&&s.count===s.matchedCount&&!catalogAccountPending(root,account)&&!catalogRestorePending(env),"NOT_COMMITTED");
  const registry=openSabyCompanyRegistry({account,filename:env.SABY_COMPANY_REGISTRY_PATH,readOnly:true});
  try{
    // Reopen the original bytes and compare their hash, source ID, row
    // count, region and observation time against the durable SQLite source.
    const check=await acquireCatalogBatch({batch:s.batch,cycleId,account,ledgerRoot:root,registry,maxRows:SABY_REGION_LOCAL_MAX_ROWS});
    const summary=registry.summary(),stats=check.importStats;
    need(check.status==="already_imported"&&check.newExports===0&&summary.sources===1&&stats?.raw_rows===s.count&&
      stats.accepted_rows>0&&stats.accepted_rows===summary.observations,"IMPORT_MISMATCH");
    const policy=sabyCatalogAutoPolicy(env);
    const replay=await runCatalogAcquisitionCycle({region,cycleId,account,root,registry,entries,policy,
      provider:{observe(){throw Error("SABY_BATCH_UNEXPECTED_UI");}}});
    need(replay.status==="fresh_region"&&!replay.ordered&&!replay.observed,"REUSE_FAILED");
    const {result,audit,coverage}=projectCatalog(registry,input,env);
    return {result,report:{summary,stats,coverage,reuse:replay.status,fields:audit.fields,before:audit.before,
      after:audit.after,delta:audit.delta,sha256:s.digest,selected:s.count}};
  }finally{registry.close();}
}

async function recoverPendingFilter({env,check,session=withSabyBrowser}){
  // A killed worker can leave an account filter to restore. Never
  // release it by deleting the guard. Use the original inverse control.
  if(catalogRestorePending(env)){
    await session(async ctx=>{
      await check();
      await acquireSabyRegionalCatalog({env,page:ctx.page,context:ctx.context,region,restoreOnly:true,emit:ui});
    },{env,acceptDownloads:false});
    need(!catalogRestorePending(env),"RESTORE_REQUIRED");
  }
}

// The additional one-shot marker lives outside the output directory so
// losing the isolated catalog cannot silently authorize another order.
export async function processBatch({env,cycleId,input,check,marker,session=withSabyBrowser,announce=send}){
  const account=sabyRegistryAccount(env.SABY_LOGIN),ledger=env.SABY_CATALOG_AUTO_STATE_DIR;
  const entries=sabyEligibleRows(structuredClone(input.final_result),{includeAll:true,allCompanyFleets:true,includeFinanceGaps:true}).eligible;
  need(same(entries.map(e=>sabyInn(e.row["ИНН"])),input.saby_deferred_inns),"ROSTER");
  const budget=()=>batchBudget(listCatalogAcquisitions(ledger,account),{account,cycleId,
    pending:catalogAccountPending(ledger,account),intent:fs.existsSync(marker)?json(marker):null});
  await check();
  await recoverPendingFilter({env,check,session});
  const mode=budget(),local=mode==="local_only";
  announce("MODE",{mode,targets:entries.length,individual_orders:0,local_limit:sabyCatalogAutoPolicy(env).maxRows,
    provider_limit:SABY_LIST_EXPORT_MAX_ROWS});
  if(!local)requireSabyBulkPython(sabyBulkPython(env));
  const run=async({page,context}={})=>{
    await check();
    need(budget()===mode,"BUDGET_CHANGED");
    return acquireSabyRegionalCatalog({env,page,context,cycleId,region,entries,recoverOnly:local,emit:ui,
      beforeReserve:async b=>{
        need(!local&&b.regional===true&&b.region===region&&b.scope==="all"&&b.count===b.matchedCount&&
          b.count>0&&b.count<=SABY_LIST_EXPORT_MAX_ROWS,"PARTIAL_SELECTION");
        await check();
        need(budget()==="one_region","ALREADY_RESERVED");
        cold.write(marker,{account,cycleId,count:b.count,filterDigest:b.filterDigest},{once:true});
        announce("AUTHORIZED",{matched:b.matchedCount,selected:b.count,max_orders:1});
      }});
  };
  const acquired=local?await run():await session(run,{env,acceptDownloads:true});
  announce("ACQUIRED",acquired);
  need(acquired.status===(local?"local_recovery":"completed")&&acquired.ordered===Number(!local)&&budget()==="local_only","INCOMPLETE");
  await check();
  const verified=await verifyBatch({env,cycleId,input,entries});
  return {...verified,orders:acquired.ordered};
}

export function requireStoppedRun({orders,ledger,snapshot,state,catalog,baseline}){
  need(state.attempted.length===411&&state.planned_inns.length===413&&
    baseline.commercial===495&&baseline.eligible===413&&baseline.invalid===82&&!baseline.duplicates&&
    !baseline.prior_saby_evidence&&["unresolved","phones_missing","emails_missing","employees_missing",
      "revenue_missing","fleet_missing"].every(k=>baseline[k]===413),"BASELINE");
  need(orders.tickets===310&&orders.acknowledged===310&&orders.parsed===296&&orders.rejected===14&&
    !orders.pending&&!orders.duplicate_inns&&orders.retained_name_files===14&&!orders.missing_name_files&&
    ledger.tickets===310&&ledger.acknowledged===310&&!ledger.changed_during_read&&!ledger.duplicate_receipts&&
    !ledger.duplicate_owners&&snapshot.save_starts_all===310&&!snapshot.repeated_rows_all&&!snapshot.partial_tail,"LEDGER");
  need(catalog.status==="unavailable"&&catalog.reason==="SABY_CATALOG_UI_BASELINE_FILTER_MISMATCH"&&
    !catalog.tickets&&!catalog.imported_fields_rows&&!catalog.pending&&!catalog.restore_pending,"PREVIOUS_CATALOG");
}

async function main(){
  const option=process.argv[3];
  need(process.cwd()===app&&process.getuid()!==0&&process.argv.length===4&&
    ["--one-region","--restore-and-list","--check-both","--locate-and-list","--list-only"].includes(option),"INVOCATION");
  const cfg=cold.coldRuntime.readConfig(process.argv[2]),account=sabyRegistryAccount(cfg.SABY_LOGIN);
  const old=cold.settings(cfg,dir,root),env=cold.settings(cfg,out,root);
  env.SABY_PROFILE_DIR=fileURLToPath(new URL("../batch-profile",import.meta.url));
  const meta=json(dir+".json"),cycleId=json(dir+"/pipeline.json").id;
  need(meta.root===root&&meta.revision===revision&&meta.account===account&&
    old.SABY_STAGE12_EXPORT_STATE_DIR===app+"/data/saby-native-exports"&&
    /^[a-f0-9-]{36}$/.test(cycleId)&&cycleId===json(dir+"/resume-started.json").id,"ACCOUNT");
  const sweep=old.SABY_STAGE12_EXPORT_STATE_DIR+"/"+account+"/sweep-"+cycleId;
  const pin=()=>[...[".json","/progress.json","/events.jsonl","/input.json","/result.json","/result.xlsx",
    "/diagnostics.json","/resume-started.json","/pipeline.json"].map(s=>hash(fs.readFileSync(dir+s))),
    hash(fs.readFileSync(sweep+"/ledger.json"))];
  const before=pin();
  const {ledger,snapshot}=runAudit(app+"/data");
  const input=json(dir+"/input.json"),plan=input.saby_deferred_inns;
  const cp=cold.readProgress(dir+"/progress.json"),state=cp.saby_pass_state;
  cold.assertCursor(cp,root,plan);
  need(state.xlsx_pipeline_id===cycleId&&meta.input_hash===hash(fs.readFileSync(dir+"/input.json")),"CURSOR");
  const orders=cold.inspectOrders(old,state,plan).summary,baseline=sabyWholeRegionBaseline(input.final_result);
  const catalog=cold.coldRuntime.catalogInfo(old,state);
  requireStoppedRun({orders,ledger,snapshot,state,catalog,baseline});
  const prior=cold.checkAccount(old,cycleId);
  const check=async()=>{
    await cold.coldRuntime.idle(cfg.API_ACCESS_TOKEN);
    need(same(pin(),before),"SOURCE_CHANGED");
    need(catalogResumePlan(old,state,region)==="baseline_retry","NOT_PRE_SELECTION");
    const previous=cold.coldRuntime.catalogInfo(cold.settings(cfg,original,root),state);
    need(!previous.tickets&&!previous.pending&&!previous.restore_pending&&!catalogRestorePending(cfg)&&
      !catalogAccountPending(path.resolve(cfg.SABY_CATALOG_AUTO_STATE_DIR||"data/saby-catalog-acquisition"),account),"OTHER_CATALOG");
  };
  await check();
  const binding={version:1,account,root,cycleId,input:meta.input_hash,source:hash(JSON.stringify(before))};
  const file=out+"/binding.json",marker=out+".intent.json";
  // Follow-up checks must use the previous run's durable state. A
  // missing directory cannot serve as proof of an unused export.
  if(option!=="--one-region")need(fs.existsSync(file)&&fs.existsSync(env.SABY_CATALOG_AUTO_STATE_DIR),"PREVIOUS_RUN_MISSING");
  privateDir(out);privateDir(env.SABY_CATALOG_AUTO_STATE_DIR);
  if(!fs.existsSync(file))cold.write(file,binding,{once:true});
  need(same(binding,json(file)),"BINDING");
  send("PIN",{attempts:state.attempted.length,orders,baseline:catalog.reason,scope:region});
  let summary;
  // No export path in this mode, even if the previous state goes
  // missing. Only read an existing receipt and exercise lookup in a
  // different, download-disabled browser with filter edits disabled.
  const listOnly=option==="--list-only",lookupOnly=listOnly||option==="--locate-and-list";
  let verifyPending;
  try{
    if(lookupOnly){
      const pin=readPreviousBatch(fs.readFileSync(new URL("../previous.jsonl",import.meta.url),"utf8"));
      const ledger=env.SABY_CATALOG_AUTO_STATE_DIR;
      const snapshot=()=>{
        need(!catalogRestorePending(env)&&catalogAccountPending(ledger,account),"NOT_PENDING");
        return pinRegionalOrder({ledger,records:listCatalogAcquisitions(ledger,account),account,cycleId,marker,pin});
      };
      const bound=snapshot();
      verifyPending=async()=>{
        await check();
        need(snapshot()===bound&&cold.checkAccount(old,cycleId)===prior,"PENDING_CHANGED");
      };
      send("PREVIOUS",{selected:pin.count,requested_utc:new Date(pin.to).toISOString(),
        wait_ms:pin.wait_ms,timeout_window_reached:pin.timeout_window_reached,
        processing_seen:pin.processing_seen,downloaded_seen:pin.downloaded_seen,provider_key_saved:false});
      let observation={status:"skipped"};
      if(!listOnly){
        const folder=out+"/receipt-review";
        privateDir(folder);
        observation=await inspectExistingRegion({env,account,pin,binding:bound,folder,
          session:withSabyBrowser,check:verifyPending,announce:send,project:registry=>{
            const {result,audit,coverage}=projectCatalog(registry,input,env);
            return {result,coverage,delta:audit.delta,fields:audit.fields};
          }});
      }
      await verifyPending();
      summary={catalog:observation.status,pending_unchanged:true,new_catalog_orders:0,new_individual_orders:0,pass_started:false};
      need(!["running","access","limit","no_unique_download"].includes(observation.status),"LIST_DEFERRED");
    }else if(option==="--restore-and-list"){
      await recoverPendingFilter({env,check});
      summary={new_catalog_orders:0,new_individual_orders:0,pass_started:false};
    }else{
      const {report,result,orders:count}=await processBatch({env,cycleId,input,check,marker});
      await check();
      cold.write(out+"/projection.json",{kind:"isolated_catalog_projection",input_hash:meta.input_hash,report,result});
      send("IMPORT",{rows:report.selected,...report.summary,...report.stats,reuse:report.reuse});
      send("COVERAGE",report.coverage);
      send("EFFECT",{fields:report.fields,before:report.before,after:report.after,delta:report.delta});
      summary={folder:out,new_catalog_orders:count,new_individual_orders:0,pass_started:false,
        full_selection:true,original_verified:true,filter_restored:true,second_export:false};
      send("REGIONAL_VERIFIED",summary);
    }
    if(option!=="--one-region"){
      const safeList=lookupOnly?verifyPending:async()=>{
        await check();
        const ledgerRoot=env.SABY_CATALOG_AUTO_STATE_DIR;
        const mode=batchBudget(listCatalogAcquisitions(ledgerRoot,account),{account,cycleId,
          pending:catalogAccountPending(ledgerRoot,account),intent:fs.existsSync(marker)?json(marker):null});
        need(!catalogRestorePending(env)&&!catalogAccountPending(ledgerRoot,account)&&
          (mode==="one_region"||listCatalogAcquisitions(ledgerRoot,account)[0].phase==="imported")&&
          cold.checkAccount(old,cycleId)===prior,"UNSAFE_LIST_CHECK");
      };
      await safeList();
      const rows=sampleOwners(json(sweep+"/ledger.json").items,plan);
      send("LIST_START",{owners:rows.length,orders:0,filter_changes:false});
      summary.list=await withSabyBrowser(async({page,settings})=>{
        if(lookupOnly&&summary.catalog==="history_not_visible"){
          // Counts only on the fresh login landing page. Do not follow
          // generic notification links or start a second export.
          send("LOGIN_CONTROLS",await page.evaluate(inspectHistoryAccess));
        }
        return testCompaniesList({page,settings,rows,check:safeList,announce:send});
      },{env:{...env,SABY_REUSE_CATALOG_HISTORY_ENABLED:"true",
        SABY_PROFILE_DIR:fileURLToPath(new URL("../list-profile",import.meta.url))},acceptDownloads:false});
      await safeList();
    }
  }finally{
    if(verifyPending)await verifyPending();
    need(same(before,pin())&&cold.checkAccount(old,cycleId)===prior&&
      same(orders,cold.inspectOrders(old,state,plan).summary),"SOURCE_CHANGED");
    send("PRESERVED",{cursor:true,result:true,receipts:310,retained_files:14,
      intent:fs.existsSync(marker),pending:catalogAccountPending(env.SABY_CATALOG_AUTO_STATE_DIR,account),
      restore_pending:catalogRestorePending(env)});
  }
  if(lookupOnly)send("RECEIPT_RESULT",summary);
  else send("DONE",summary);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  process.umask(0o077);
  main().catch(e=>{
    const location=String(e?.stack||"").match(/[a-zA-Z0-9_-]+\.m?js:\d+:\d+/g)?.slice(0,4);
    send("STOP",{code:catalogErrorCode(e,"BATCH"),location});
    process.exitCode=1;
  });
}
