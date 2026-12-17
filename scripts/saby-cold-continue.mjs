// One scoped handoff of the December 17 cold run. No generic "clear pending"
// operation. Rebuild and replay the seven receipts off-line BEFORE publishing.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {fileURLToPath} from "node:url";
import {createSabyExportQueue} from "../src/sabyExportQueue.js";
import {readSabyStage12LocalReceipts} from "../src/sabyStage12ExportStore.js";
import {sabyLocalReceiptDisposition} from "../src/sabyStage12LocalReplay.js";
import {sabyRegistryAccount} from "../src/sabyCompanyRegistry.js";
import {catalogAccountPending} from "../src/sabyBulkCatalogAcquisition.js";
import {catalogRestorePending} from "../src/sabyBulkCatalogRuntime.js";
import {sabyWholeRegionOwnerScope} from "../src/sabyWholeRegionOwner.js";
import {runSabyOnlyContinuation,validateSabyOnlySource} from "../src/sabyOnlyContinuation.js";
import {readRun} from "./saby-cold-confirm.mjs";
import {reviewBatch} from "./saby-cold-workbooks.mjs";
import {fullExcelTiming} from "./saby-cold-timing.mjs";
import {fault} from "./saby-cold-diagnostics.mjs";
import * as cold from "./saby-ryazan-cold.mjs";

const hash=x=>createHash("sha256").update(x).digest("hex");
const digest=x=>hash(JSON.stringify(x));
const need=(v,code)=>{if(!v)throw Error("COLD_HANDOFF_"+code);};
const emit=(event,x)=>fs.writeSync(1,"COLD_"+event+" "+JSON.stringify(x)+"\n");
const bytes=p=>{
  const st=fs.lstatSync(p);
  need(st.isFile()&&fs.realpathSync(p)===p&&st.size>0&&st.size<128*1024*1024,"FILE");
  return fs.readFileSync(p);
};
const read=p=>JSON.parse(bytes(p));
const exists=p=>fs.lstatSync(p,{throwIfNoEntry:false})!==undefined;
const once=(p,b)=>cold.write(p,b,{once:true});
const sameOrCreate=(p,b)=>{
  if(exists(p))need(bytes(p).equals(b),"FILE_CONFLICT");
  else once(p,b);
};
const observation=id=>"observation-"+id+".json";
const queue=snapshot=>createSabyExportQueue({snapshot,persist:async()=>{throw Error("COLD_READ_ONLY");}}).snapshot();
const sweepName=(meta,id)=>meta.account+"/sweep-"+id;
const pins=[13,26,29,34,96,108,110];
const sheets=["direct_buyers","intermediaries","leasing"];
const rows=cp=>sheets.flatMap(k=>cp.final_result[k]);
const key=cp=>rows(cp).map(r=>[r.__canonical_id,r["ИНН"],r["Организация"]]);
function imports(cp,items){
  const indexed=new Map(rows(cp).map(r=>[r["ИНН"],r]));
  return items.filter(t=>{
    const v=indexed.get(t.owner.inn)?.__evidence?.saby;
    return v?.workbook_import?.file_sha256===t.file_sha256&&v.inn===t.owner.inn&&v.kpp===t.owner.kpp;
  }).length;
}

function untouchedCatalog(env,s,folder){
  const c=cold.coldRuntime.catalogInfo(env,s);
  const x=s.xlsx_catalog_acquisition;
  const events=bytes(folder+"/events.jsonl").toString().split("\n").filter(x=>x.trim()).map(x=>JSON.parse(x));
  const finished=events.filter(x=>x.event==="SABY_CATALOG_AUTO_COMPLETE");
  need(x?.version===1&&x.finished===true&&c.status==="unavailable"&&
    c.reason==="SABY_CATALOG_UI_BASELINE_UNSUPPORTED"&&x.operation==="BASELINE"&&
    !c.tickets&&!c.pending&&!c.restore_pending&&!c.imported_fields_rows&&
    finished.length===1&&finished[0].code===c.reason&&finished[0].operation==="BASELINE"&&
    events.some(x=>x.event==="SABY_CATALOG_AUTO_BATCH"&&x.stage==="catalog_cycle_not_admitted")&&
    events.filter(x=>x.event==="SABY_CATALOG_AUTO_BATCH"&&x.stage==="catalog_operation")
      .every(x=>["NATIVE_RECEIPTS","OPEN_CATALOG","BASELINE"].includes(x.operation)),"CATALOG_NOT_EMPTY");
}

// Use the same reducer as the live continuation. It must persist evidence
// for every recovered receipt without any change to the visit cursor.
// Neither browser acquisition nor a session is possible in this preview.
async function replay({cfg,tmp,meta,plan,cp,repaired,previous,announce}){
  const env=cold.settings({...cfg,SABY_STAGE12_EXPORT_STATE_DIR:tmp+"/local"},tmp,meta.root);
  const candidate=structuredClone(cp),s=candidate.saby_pass_state;
  delete s.xlsx_catalog_acquisition;
  delete candidate.saby_stats.xlsxCatalogAcquisition;
  s.xlsx_metrics={...s.xlsx_metrics,acknowledged:68,parsed:68,rejected:0};
  candidate.saby_stats.xlsxMetrics={...s.xlsx_metrics};
  const done=Error("COLD_OFFLINE_BOUNDARY");
  let saved;
  const stop=async()=>{throw done;};
  try{
    await runSabyOnlyContinuation({checkpoint:candidate,sourceJobId:meta.root,env,
      contactFirst:true,memoryResume:true,sessionRunner:stop,acquireSabyBrowser:stop,
      persistCheckpoint:async x=>{
        cold.assertCursor(x,meta.root,plan,cp.saby_pass_state);
        need(digest(x.saby_pass_state.attempted)===digest(s.attempted)&&x.saby_pass_state.phase_index===0&&
          digest(key(x))===digest(key(cp)),"CURSOR_CHANGED");
        saved=x;
      }});
  }catch(e){if(e!==done)throw e;}
  const count=saved?imports(saved,repaired):0;
  if(count!==7&&saved){
    for(const t of repaired)if(!imports(saved,[t])){
      const row=rows(saved).find(r=>r["ИНН"]===t.owner.inn);
      announce("IMPORT_REFUSED",{row:plan.indexOf(t.owner.inn)+1,reason:sabyLocalReceiptDisposition(row,t)});
    }
  }
  need(count===7,"IMPORT_COUNT_"+count);
  const existing=previous.filter(t=>t.state==="parsed"&&imports(cp,[t]));
  need(imports(saved,existing)===existing.length,"PRIOR_IMPORT_LOST");
  need(saved.phase==="saby"&&!saved.saby_pass_state.xlsx_catalog_acquisition&&
    saved.saby_pass_state.xlsx_metrics?.parsed===68,"PREVIEW");
  return saved;
}

function registryCopy(folder,tmp){
  const src=folder+"/companies.sqlite",target=tmp+"/companies.sqlite";
  need(!exists(src+"-journal"),"REGISTRY_JOURNAL");
  if(!exists(src)){need(!exists(src+"-wal"),"REGISTRY_MISSING");return;}
  for(const suffix of ["","-wal"])if(exists(src+suffix)&&fs.statSync(src+suffix).size)
    once(target+suffix,bytes(src+suffix));
  const db=new DatabaseSync(target);
  try{
    need(db.prepare("PRAGMA quick_check").get().quick_check==="ok","REGISTRY");
    need(db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get().busy===0,"REGISTRY_BUSY");
  }finally{db.close();}
}

async function validateLocal(directory,account,sweepId,snapshot){
  const local=await readSabyStage12LocalReceipts({directory,account,sweepId});
  need(local&&digest(local.items())===digest(snapshot.items),"NATIVE_SNAPSHOT");
  for(const t of snapshot.items)need(await local.cached(t.owner.inn),"OBSERVATION");
}
function sourcePin(folder){
  return digest([".json","/progress.json","/input.json","/events.jsonl","/pipeline.json","/result.json",
    "/result.xlsx","/diagnostics.json","/companies.sqlite","/companies.sqlite-wal"].map(suffix=>{
    const file=folder+suffix;
    return exists(file)&&fs.statSync(file).size?hash(bytes(file)):null;
  }));
}
function listHashes(base,files){
  return Object.fromEntries(files.map(f=>[f,hash(bytes(base+"/"+f))]));
}
function evidencePin({dataRoot,sweep},tickets){
  const review=dataRoot+"/saby-verified-ryazan-20261217/";
  const staged=dataRoot+"/saby-staged-ryazan-20261217-row110/";
  const files=tickets.flatMap(t=>[
    review+t.id+".json",sweep+"/supplement-"+t.id+".json",
    ...(t.state==="fallback"?[sweep+"/name-review-"+t.id+".xlsx",sweep+"/rejected-"+t.id+".json"]:
      [staged+"receipt.json",staged+"original.xlsx",sweep+"/receipt-intent-"+t.id+".json",sweep+"/receipt-pending-"+t.id+".json"])
  ]);
  return digest(files.map(file=>hash(bytes(file))));
}
async function stage(ctx,tmp){
  const {folder,dataRoot,sweep,meta,id,plan,cp,cfg,revision,pin}=ctx;
  const before=bytes(sweep+"/ledger.json");
  const old=queue(JSON.parse(before)),next=structuredClone(old);
  const check=await reviewBatch({dataRoot,report:()=>{},verifyOnly:true});
  need(check.records.length===7&&check.cached===6&&!check.profiles&&!check.unresolved.length&&
    check.verified.sort((a,b)=>a-b).join()===pins.join(),"REVIEW_SET");
  const proof=evidencePin(ctx,old.items.filter(t=>t.state!=="parsed"));
  const local=tmp+"/local/"+sweepName(meta,id);
  fs.mkdirSync(local,{recursive:true,mode:0o700});
  once(tmp+"/ledger.before.json",before);
  const repaired=[];
  for(const t of next.items){
    const file=observation(t.id);
    if(t.state==="parsed"){
      once(local+"/"+file,bytes(sweep+"/"+file));
      continue;
    }
    const r=check.records.find(x=>x.ticket_id===t.id);
    const n=plan.indexOf(t.owner.inn)+1;
    need(r&&pins.includes(n)&&r.receipt_key===t.receipt_key&&r.source_sha256===r.observation.file_sha256&&
      (n===110?t.state==="uncertain"&&t.reason==="manual_review":t.state==="fallback"&&t.reason==="parse_failed"),
      "REVIEW_BINDING");
    once(local+"/"+file,{version:1,id:t.id,receipt_key:t.receipt_key,sha:digest(r.observation),observation:r.observation});
    Object.assign(t,{state:"parsed",file_sha256:r.source_sha256,updated_at:new Date().toISOString()});
    delete t.reason;
    repaired.push(t);
  }
  const validated=queue(next);
  need(repaired.length===7&&validated.items.length===68&&validated.items.every(t=>t.state==="parsed"&&!t.file_source)&&
    validated.items.every((t,i)=>old.items[i].state!=="parsed"||digest(old.items[i])===digest(t)),"TRANSITIONS");
  once(local+"/ledger.json",validated);
  await validateLocal(tmp+"/local",cfg.SABY_LOGIN,id,validated);
  registryCopy(folder,tmp);
  const saved=await replay({...ctx,tmp,repaired,previous:old.items});
  const files=["input.json","pipeline.json","events.jsonl"];
  for(const f of files)once(tmp+"/"+f,bytes(folder+"/"+f));
  once(tmp+"/progress.json",{hash:digest(saved),cp:saved});
  for(const f of ["companies.sqlite","companies.sqlite-wal"])if(exists(tmp+"/"+f)&&fs.statSync(tmp+"/"+f).size)files.push(f);
  const intent={version:1,revision,pin,proof,id,root:meta.root,before:hash(before),after:hash(bytes(local+"/ledger.json")),
    original_catalog:cp.saby_pass_state.xlsx_catalog_acquisition,changed:repaired.map(t=>t.id),
    initial:listHashes(tmp,[...files,"progress.json","ledger.before.json"])};
  once(tmp+"/intent.json",intent);
  need(bytes(sweep+"/ledger.json").equals(before)&&sourcePin(folder)===pin,"SOURCE_CHANGED");
}

// Same account lock and observation-before-ledger ordering as the live store.
// A retry after interruption may complete the exact prepared transaction.
// It cannot rewind a later ledger, replace a different observation or start twice.
async function publish(ctx,intent){
  const {dir,sweep,cfg,id,meta,folder,pin}=ctx;
  const local=dir+"/local/"+sweepName(meta,id);
  const old=queue(read(dir+"/ledger.before.json")),next=queue(read(local+"/ledger.json"));
  need(intent.before===hash(bytes(dir+"/ledger.before.json"))&&intent.after===hash(bytes(local+"/ledger.json"))&&
    next.items.length===68&&old.items.length===68&&intent.changed.length===7,"JOURNAL");
  await validateLocal(dir+"/local",cfg.SABY_LOGIN,id,next);
  const changed=next.items.filter(t=>intent.changed.includes(t.id));
  const preview=cold.readProgress(dir+"/progress.json");
  need(changed.length===7&&imports(preview,changed)===7,"LOCAL_ARTIFACTS");
  const live=sweep+"/ledger.json",lock=path.dirname(sweep)+"/account.lock";
  const fd=fs.openSync(lock,"wx",0o600);
  try{
    fs.writeFileSync(fd,JSON.stringify({version:1,pid:process.pid,sweepId:id}));fs.fsyncSync(fd);
    const current=hash(bytes(live));
    need(current===intent.before||current===intent.after,"JOURNAL_ADVANCED");
    need(sourcePin(folder)===pin&&evidencePin(ctx,old.items.filter(t=>t.state!=="parsed"))===intent.proof,
      "SOURCE_CHANGED");
    for(const [i,t] of next.items.entries()){
      const prior=old.items[i],file="/"+observation(t.id);
      need(t.state==="parsed"&&t.id===prior.id&&t.receipt_key===prior.receipt_key&&
        digest(t.owner)===digest(prior.owner)&&digest(t.selected_request)===digest(prior.selected_request),"SCOPE");
      if(prior.state==="parsed")need(!intent.changed.includes(t.id)&&digest(t)===digest(prior)&&
        bytes(local+file).equals(bytes(sweep+file)),"PRIOR_CHANGED");
      else{
        need(intent.changed.includes(t.id),"FOREIGN_CHANGE");
        if(exists(sweep+file))need(bytes(local+file).equals(bytes(sweep+file)),"FILE_CONFLICT");
      }
    }
    for(const t of changed){
      const file="/"+observation(t.id);
      sameOrCreate(sweep+file,bytes(local+file));
    }
    need(hash(bytes(live))===current,"JOURNAL_ADVANCED");
    if(current===intent.before)cold.write(live,bytes(local+"/ledger.json"));
    await validateLocal(ctx.env.SABY_STAGE12_EXPORT_STATE_DIR,cfg.SABY_LOGIN,id,next);
  }finally{fs.closeSync(fd);fs.unlinkSync(lock);}
  return next;
}

export async function continueCold({dataRoot,cfg,revision,checkIdle,announce=emit,sessionRunner}){
  const folder=dataRoot+"/saby-cold/ryazan-20261217",dir=folder+"-continued";
  need(!exists(dir+"/resume-started.json"),"ALREADY_LAUNCHED");
  const pin=sourcePin(folder);
  const {meta,plan,cp}=readRun(folder),s=cp.saby_pass_state,id=s.xlsx_pipeline_id;
  const env=cold.settings(cfg,dir,meta.root),input=read(folder+"/input.json");
  need(meta.account===sabyRegistryAccount(cfg.SABY_LOGIN)&&read(folder+"/pipeline.json").id===id&&
    env.SABY_STAGE12_EXPORT_STATE_DIR===dataRoot+"/saby-native-exports"&&digest(input)===meta.input_hash,"ACCOUNT");
  const sweep=env.SABY_STAGE12_EXPORT_STATE_DIR+"/"+sweepName(meta,id);
  const guard=async()=>{
    await checkIdle();
    need(!catalogRestorePending(cfg)&&!catalogAccountPending(path.resolve(cfg.SABY_CATALOG_AUTO_STATE_DIR||
      "data/saby-catalog-acquisition"),meta.account),"OTHER_CATALOG");
  };
  await guard();
  const prior=cold.checkAccount(env,id);
  untouchedCatalog(cold.settings(cfg,folder,meta.root),s,folder);
  const ctx={folder,dir,cfg,env,dataRoot,revision,meta,plan,cp,id,sweep,pin,announce};
  if(!exists(dir)){
    need(!exists(dir+".json"),"MISSING_COPY");
    const tmp=fs.mkdtempSync(dir+".stage-");
    try{
      announce("VERIFY_LOCAL",{files:7,cursor:109,network:false});
      await stage(ctx,tmp);
      fs.renameSync(tmp,dir);
    }finally{if(exists(tmp))fs.rmSync(tmp,{recursive:true});}
  }
  need(fs.realpathSync(dir)===dir&&!(fs.statSync(dir).mode&0o077)&&fs.statSync(dir).uid===process.getuid(),"DIRECTORY");
  const intent=read(dir+"/intent.json");
  need(intent.version===1&&intent.revision===revision&&intent.pin===pin&&intent.id===id&&intent.root===meta.root&&
    digest(listHashes(dir,Object.keys(intent.initial)))===digest(intent.initial),"COPY_CHANGED");
  const anchor={...meta,revision,previous_revision:meta.revision,handoff:digest(intent)};
  sameOrCreate(dir+".json",Buffer.from(JSON.stringify(anchor)));
  const saved=cold.stateStore(dir,env,meta.root,plan).read();
  cold.assertCursor(saved,meta.root,plan,s);
  const validated=validateSabyOnlySource(saved,{contactFirst:true,memoryResume:true,env});
  need(validated.ok&&validated.eligible===413&&digest(saved.saby_pass_state.attempted)===digest(s.attempted)&&
    sabyWholeRegionOwnerScope(env,saved,meta.root,{memoryResume:true})?.env.SABY_STAGE12_LOOKUP_OVERLAP==="owner",
    "VALIDATE_RESUME");
  announce("LOCAL_REPLAY",{verified:7,imported:7,attempts:109,prior_parsed:61,new_orders:0,catalog_retry:"before_admission_only"});
  await guard();
  need(cold.checkAccount(env,id)===prior,"OTHER_SWEEP_CHANGED");
  const next=await publish(ctx,intent);
  announce("RECONCILED",{parsed:68,pending:0,rejected:0,original_checkpoint_unchanged:true,
    backup:dir+"/ledger.before.json",new_orders:0});
  await guard();
  need(cold.checkAccount(env,id)===prior&&hash(bytes(sweep+"/ledger.json"))===intent.after,"CHANGED_AFTER_INSTALL");
  once(dir+"/resume-started.json",{revision,id,handoff:digest(intent),at:new Date().toISOString()});
  const offset=fs.statSync(dir+"/events.jsonl").size;
  let last=109;
  const monitor=(event,values)=>{
    announce(event,values);
    if(event==="AUDIT"||event==="PROGRESS"&&values.attempts-last>=20){
      if(event==="PROGRESS")last=values.attempts;
      // Analytics must not interrupt a Save or block a durable checkpoint.
      try{announce("NEW_EXCEL_MS",fullExcelTiming(bytes(dir+"/events.jsonl").subarray(offset).toString()));}
      catch(e){announce("TIMING_UNAVAILABLE",fault(e));}
    }
  };
  await cold.execute({cfg,dir,revision,input,announce:monitor,sessionRunner,checkIdle:async()=>{
    await guard();
    const current=queue(read(sweep+"/ledger.json")).items;
    need(digest(current.slice(0,68))===digest(next.items),"RECEIPTS_CHANGED");
    const progress=cold.readProgress(dir+"/progress.json");
    cold.assertCursor(progress,meta.root,plan,s);
  }});
}

async function main(){
  process.umask(0o077);
  const [pid,revision,action]=process.argv.slice(2);
  need(process.getuid()!==0&&process.cwd()==="/opt/regionalresearch"&&/^[a-f0-9]{40}$/.test(revision)&&
    action==="--resume-test"&&process.argv.length===5,"INVOCATION");
  const cfg=cold.coldRuntime.readConfig(pid);
  await continueCold({cfg,revision,dataRoot:process.cwd()+"/data",checkIdle:()=>cold.coldRuntime.idle(cfg.API_ACCESS_TOKEN)});
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))
  main().catch(e=>{emit("STOP",fault(e));process.exitCode=1;});
