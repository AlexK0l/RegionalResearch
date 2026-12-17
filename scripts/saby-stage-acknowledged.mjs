// One isolated Saby recovery. The real queue, results, profile and checkpoint
// are read-only. Only a temporary clone may pass through READY -> PARSED.
// No continuation, company search, current service deployment or Save.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {channel} from "node:diagnostics_channel";
import {fileURLToPath} from "node:url";
import * as cold from "./saby-ryazan-cold.mjs";
import {readRun} from "./saby-cold-confirm.mjs";
import {fault} from "./saby-cold-diagnostics.mjs";
import {coldTiming,summarizeTiming} from "./saby-cold-timing.mjs";
import {sabyRegistryAccount} from "../src/sabyCompanyRegistry.js";
import {catalogAccountPending} from "../src/sabyBulkCatalogAcquisition.js";
import {catalogRestorePending} from "../src/sabyBulkCatalogRuntime.js";
import {readSabyStage12LocalReceipts,openSabyStage12ExportStore} from "../src/sabyStage12ExportStore.js";
import {matchesSabyAcknowledgedProof} from "../src/sabySerialReceiptProof.js";
import {acknowledgedOwnerBinding,openSabyAcknowledgedCard} from "../src/sabyAcknowledgedOwner.js";
import {createSabySerialExportAdapter} from "../src/sabyExportSerialAdapter.js";
import {runSabyTransferPreflight} from "../src/sabyExportTransferDiagnostics.js";
import {withSabyBrowser} from "../src/sabyBrowser.js";
import {sabyProfileSessionReady} from "../src/sabyAuth.js";
import {recoveredSabyOwner} from "../src/sabyNativeRegisteredNames.js";
import {parseSabyExportPilot} from "../src/sabyExportPilot.js";

const app="/opt/regionalresearch",folder=app+"/data/saby-cold/ryazan-20261217";
const work=fileURLToPath(new URL("../",import.meta.url));
const destination=app+"/data/saby-staged-ryazan-20261217-row110";
const check=(ok,code)=>{if(!ok)throw Error("COLD_STAGE_"+code);};
const hash=x=>createHash("sha256").update(x).digest("hex");
const tag=channel("regionalresearch.saby.test");
const out=(kind,obj)=>fs.writeSync(1,"ROW110_"+kind+" "+JSON.stringify(obj)+"\n");
const label=x=>typeof x==="string"&&/^[a-zA-Z][a-zA-Z0-9_]{0,80}$/.test(x)&&!/\d{6}/.test(x)?x:undefined;
const bytes=file=>{
  const st=fs.lstatSync(file);
  check(st.isFile()&&fs.realpathSync(file)===file&&st.size>0&&st.size<=128*1024*1024,"FILE");
  return fs.readFileSync(file);
};
const json=file=>JSON.parse(bytes(file));
const digest=x=>hash(JSON.stringify(x));
const terminal=t=>["parsed","fallback"].includes(t.state);

export function selectPending({cp,plan,trace,items}){
  const s=cp.saby_pass_state,pending=items.filter(t=>!terminal(t));
  check(plan.length===413&&s.phase_index===0&&cp.phase==="saby"&&cp.saby_stats?.xlsxBlocked===true&&
    s.attempted.length===109&&s.attempted.every(x=>x.startsWith("full:"))&&
    !s.attempted.includes("full:"+plan[109]),"POSITION");
  check(!trace.unreadable&&!trace.ui.repeated&&!trace.ui.unattributed&&trace.ui.started===68&&trace.ui.returned===68&&
    trace.saves.length===68&&new Set(trace.saves.map(x=>x.row)).size===68&&trace.saves.every(x=>x.started===1&&x.returned===1&&items.some(t=>t.owner.inn===plan[x.row-1])),"UI");
  check(items.length===68&&items.every(t=>/^[a-f0-9]{64}$/.test(t.receipt_key))&&
    new Set(items.map(t=>t.receipt_key)).size===68&&new Set(items.map(t=>t.owner.inn)).size===68&&
    items.filter(t=>t.state==="parsed").length===61&&items.filter(t=>t.state==="fallback").length===6&&
    pending.length===1&&pending[0].owner.inn===plan[109]&&pending[0].state==="uncertain"&&
    pending[0].reason==="manual_review","TICKETS");
  return pending[0];
}

// Output only predicate codes, no URLs, captions, identity numbers or keys.
export function priorEvents(text){
  return text.split("\n").filter(Boolean).map(line=>JSON.parse(line)).filter(e=>e.row===110&&
    (["alias_refused","owner_check","name_evidence","public_name_check"].includes(e.event)||
    ["report_name_check","registered_alias_outcome","registered_alias_verified","pending_receipt_handoff",
     "poll_failed","export_saved_card","export_owner_proof_missing"].includes(e.stage))).map(e=>({
    event:label(e.stage||e.event),op:label(e.op),status:label(e.status),reason:label(e.reason),
    pair:label(e.pair),public:label(e.public_verification?.reason),...(typeof e.name_match==="boolean"?{name_match:e.name_match}:{})
  })).slice(-24);
}
function reportEvents(text){
  out("ORIGINAL",priorEvents(text));
  const {visits}=coldTiming(text);
  const excel=visits.filter(r=>["parsed","rejected"].includes(r.kind));
  if(excel.length)out("EXCEL_MS",{complete:excel.length,mean_ms:Object.fromEntries(Object.entries(summarizeTiming(excel))
    .filter(([,v])=>Number.isFinite(v.mean_ms)).map(([k,v])=>[k,Math.round(v.mean_ms)]))});
}
function capture(){
  const seen=new Set();
  return e=>{
    if(e.event==="name_evidence"||e.event==="alias_refused")e={stage:e.event,reason:e.reason};
    if(!["recovery_owner_check","receipt_document_check","recovery_no_notice","recovery_history_open_requested",
      "recovery_history_state","recovery_exact_ready","download_detail_failed","recoverReady_failed",
      "download_failed","name_evidence","alias_refused"].includes(e.stage))return;
    const v={stage:e.stage,reason:label(e.reason),phase:label(e.phase)};
    for(const k of ["stored_alias","stored_display","accepted","exact_ready"])if(typeof e[k]==="boolean")v[k]=e[k];
    for(const k of ["pending","visible_exports","consecutive_ready"])
      if(Number.isInteger(e[k])&&e[k]>=0&&e[k]<=1000)v[k]=e[k];
    if(seen.has(digest(v)))return;
    seen.add(digest(v));out("CHECK",v);
  };
}
function privateDir(dir){
  if(!fs.existsSync(dir))fs.mkdirSync(dir,{mode:0o700});
  const st=fs.lstatSync(dir);
  check(st.isDirectory()&&st.uid===process.getuid()&&!(st.mode&0o077)&&fs.realpathSync(dir)===dir,"PRIVATE");
}
export function pinnedSidecars(sweep,t){
  const inputs=["supplement","receipt-intent","receipt-pending"].map(k=>sweep+"/"+k+"-"+t.id+".json");
  for(const [i,code] of ["MISSING_SUPPLEMENT","MISSING_INTENT","MISSING_PENDING_PROOF"].entries())
    check(fs.existsSync(inputs[i]),code);
  const [evidence,intent,pending]=inputs.map(json);
  check(["receipt-fast-ready","observation","rejected"].every(k=>!fs.existsSync(sweep+"/"+k+"-"+t.id+".json")),"COMPETING_FILES");
  check(matchesSabyAcknowledgedProof(t,intent,pending)&&pending.mode==="pending_window_v1","PENDING_PROOF");
  const {alias}=acknowledgedOwnerBinding(t,evidence);
  return {evidence,inputs,stored_alias:!!alias};
}

// Construct a real journal in an empty private sandbox. Only the clone's
// store writer is opened. Its acknowledgement must be durable before a
// download. An invalid workbook remains separate from the live ledger.
export async function recoverCopy({directory,account,sweepId,snapshot,ticket,evidence,openAdapter,guard,retain}){
  check(!fs.existsSync(directory),"NOT_EMPTY");
  const root=path.join(directory,sabyRegistryAccount(account)),d=path.join(root,"sweep-"+sweepId);
  check(/^[a-f0-9-]{36}$/.test(sweepId)&&/^[a-f0-9-]{36}$/.test(ticket.id),"ID");
  fs.mkdirSync(d,{recursive:true,mode:0o700});
  cold.write(d+"/ledger.json",snapshot,{once:true});
  cold.write(d+"/supplement-"+ticket.id+".json",evidence,{once:true});
  const store=await openSabyStage12ExportStore({directory,account,sweepId});
  check(store,"CLONE_LOCK");
  try{
    const list=store.recoverable(),ref=list[0];
    check(list.length===1&&digest(ref.ticket)===digest(ticket)&&!store.canSave()&&
      digest(await store.recoverySupplement(ref))===digest(evidence),"CLONE");
    const {recoverReady,download}=openAdapter();
    await guard();
    const proof=await recoverReady(structuredClone(ticket),{acknowledged:true});
    await guard();
    const ready=await store.reconcileRecoveredReady(ref,proof);
    check(ready.id===ticket.id&&ready.receipt_key===ticket.receipt_key&&ready.state==="ready","CLONE_READY");
    const result=await download(ready);
    check(result.receipt_key===ticket.receipt_key&&Buffer.isBuffer(result.bytes)&&
      result.bytes.length>0&&result.bytes.length<=32*1024*1024,"TRANSFER");
    await guard();
    const sha=hash(result.bytes);
    const names=result.recovery_names??null;
    const owner=recoveredSabyOwner(ticket,names);
    await retain(result.bytes,sha,names);
    const parsed=parseSabyExportPilot(result.bytes,owner,ticket,evidence);
    check(sha===parsed.file_sha256&&sha===hash(result.bytes),"PARSE_HASH");
    const terminal=await store.persistRecovered(ref,parsed);
    const local=await readSabyStage12LocalReceipts({directory,account,sweepId});
    check(terminal.id===ticket.id&&terminal.receipt_key===ticket.receipt_key&&terminal.state==="parsed"&&
      (await local.cached(ticket.owner.inn))?.observation?.file_sha256===sha&&
      digest(local.items().filter(x=>x.id!==ticket.id))===digest(snapshot.items.filter(x=>x.id!==ticket.id)),"CLONE_FINAL");
    return {parsed:true,receipt_unchanged:true,other_tickets_unchanged:true,new_orders:0};
  }finally{await store.close();}
}

export function restrictedAdapter({page,ticket,evidence,onEvent}){
  const forbidden=()=>{throw Error("COLD_STAGE_FORBIDDEN");};
  const adapter=createSabySerialExportAdapter({page,exclusiveSession:true,retainCompletedCard:true,durablePending:true,
    receiptTimeout:60000,onEvent,parallel:{otherKeys:()=>[],peerWindow:forbidden},
    persistReceiptIntent:forbidden,persistFastReadyProof:forbidden,
    openVerifiedCard:async(row,{recoveryTicket:t}={})=>{
      check(digest(t||null)===digest(ticket),"CARD_BINDING");
      return openSabyAcknowledgedCard({page,ticket:t,evidence,onEvent});
    }});
  return {recoverReady:adapter.recoverReady,download:adapter.download};
}

export function parseStaged({m,binding,data,ticket,evidence}){
  check(m.binding===binding&&m.sha256===hash(data),"EXISTING_FILE");
  const names=m.recovery_names??null;
  check(m.version===1&&m.recovery_names===undefined||
    m.version===2&&m.proof_hash===digest([binding,m.sha256,names]),"EXISTING_BINDING");
  return parseSabyExportPilot(data,recoveredSabyOwner(ticket,names),ticket,evidence);
}

async function main(){
  process.umask(0o077);
  check(process.cwd()===app&&process.getuid()!==0&&work.startsWith("/tmp/rr-row110."),"INVOCATION");
  const {meta,plan,cp,trace}=readRun(folder);
  reportEvents(bytes(folder+"/events.jsonl").toString("utf8"));
  const cfg=cold.readConfig(process.argv[2]),env=cold.settings(cfg,folder,meta.root);
  const account=cfg.SABY_LOGIN,directory=env.SABY_STAGE12_EXPORT_STATE_DIR;
  const state=cp.saby_pass_state,sweepId=state.xlsx_pipeline_id;
  check(meta.account===sabyRegistryAccount(account)&&directory===app+"/data/saby-native-exports","ACCOUNT");
  const sweep=path.join(directory,meta.account,"sweep-"+sweepId);
  const before=cold.checkAccount(env,sweepId);
  const local=await readSabyStage12LocalReceipts({directory,account,sweepId});
  check(local,"NO_LOCAL_LEDGER");
  const items=local.items(),ticket=selectPending({cp,plan,trace,items});
  const orders=cold.inspectOrders(env,state,plan).summary;
  out("PIN",{...orders,completed:state.attempted.length,row:110});
  check(orders.retained_name_files===6&&!orders.missing_name_files&&!orders.duplicate_inns,"REJECTED_FILES");
  out("FILES",Object.fromEntries(["receipt-intent","receipt-pending","receipt-fast-ready","receipt-notice","supplement"]
    .map(k=>[k,fs.existsSync(sweep+"/"+k+"-"+ticket.id+".json")])));
  const {inputs,evidence,stored_alias}=pinnedSidecars(sweep,ticket);
  out("BOUND",{stored_alias,pending_proof:true});
  const cat=cold.catalogInfo(env,state);
  check(!cat.pending&&!cat.restore_pending,"TEST_CATALOG");
  const files=[...[".json","/progress.json","/input.json","/events.jsonl","/result.json","/result.xlsx","/diagnostics.json"]
    .map(x=>folder+x),sweep+"/ledger.json",...inputs];
  const fingerprint=()=>digest(files.map(f=>hash(bytes(f))));
  const pin=fingerprint();
  const unchanged=()=>check(fingerprint()===pin&&cold.checkAccount(env,sweepId)===before&&
    cold.inspectOrders(env,state,plan).summary.retained_name_files===6,"SOURCE_CHANGED");
  const guard=async()=>{
    await cold.idle(cfg.API_ACCESS_TOKEN);
    check(!catalogRestorePending(cfg)&&!catalogAccountPending(path.resolve(cfg.SABY_CATALOG_AUTO_STATE_DIR||
      "data/saby-catalog-acquisition"),meta.account),"OTHER_CATALOG");
    unchanged();
  };
  await guard();
  const binding=digest([meta.root,meta.input_hash,sweepId,ticket,evidence,inputs.map(f=>hash(bytes(f)))]);
  const manifest=destination+"/receipt.json",file=destination+"/original.xlsx";
  if(fs.existsSync(destination)){
    privateDir(destination);
    check(fs.existsSync(manifest)&&fs.existsSync(file),"PARTIAL_STAGE");
    const m=json(manifest),data=bytes(file);
    const parsed=parseStaged({m,binding,data,ticket,evidence});
    check(parsed.file_sha256===m.sha256,"LOCAL_PARSE");
    unchanged();out("REUSED",{parsed:true,new_orders:0,downloads:0,source_unchanged:true});return;
  }
  const browser={SABY_LOGIN:account,SABY_PASSWORD:cfg.SABY_PASSWORD,SABY_HEADLESS:"false",
    SABY_BROWSER_CHANNEL:cfg.SABY_BROWSER_CHANNEL,SABY_PROFILE_DIR:work+"profile"};
  check(!fs.existsSync(browser.SABY_PROFILE_DIR),"FRESH_PROFILE");
  const onEvent=capture();tag.subscribe(onEvent);
  let result;
  try{
    out("START",{row:110,operation:"recover_existing_only"});
    result=await withSabyBrowser(async({page,context})=>{
      check(await sabyProfileSessionReady(page),"AUTH");
      const transfer=await runSabyTransferPreflight(context);
      check(transfer.ok&&context.pages().length===1,"PREFLIGHT");
      const snapshot=json(sweep+"/ledger.json");
      check(digest(snapshot.items)===digest(items),"SNAPSHOT");
      return recoverCopy({directory:work+"copy",account,sweepId,snapshot,ticket,evidence,guard,
        openAdapter:()=>restrictedAdapter({page,ticket,evidence,onEvent}),
        retain:async(data,sha256,names)=>{
          fs.mkdirSync(destination,{mode:0o700});
          cold.write(file,data,{once:true});
          cold.write(manifest,{version:2,binding,sha256,recovery_names:names,
            proof_hash:digest([binding,sha256,names])},{once:true});
          out("SAVED",{folder:destination,validated:false,source_unchanged:true});
        }});
    },{env:browser,acceptDownloads:true});
  }finally{
    tag.unsubscribe(onEvent);
    unchanged();
    out("PRESERVED",{cursor:true,results:true,ledgers:true,new_orders:0});
  }
  out("STAGED",{...result,folder:destination,live_applied:false,pass_started:false});
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))
  main().catch(e=>{out("STOP",fault(e));process.exitCode=1;});
