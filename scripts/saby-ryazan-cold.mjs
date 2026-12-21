// One authorized Ryazan Stage 12 experiment. No production checkpoint writes,
// no research API POST, no reuse of prior observations or historical routes.
// The standard account-wide export lock and receipt exclusion list stay live.
import fs from "node:fs";
import path from "node:path";
import {DatabaseSync} from "node:sqlite";
import {parseEnv} from "node:util";
import {fileURLToPath} from "node:url";
import {randomUUID,createHash} from "node:crypto";
import {gzipSync} from "node:zlib";
import XLSX from "xlsx";
import {sabyWholeRegionBaseline,sabyWholeRegionFreshSource,sabyWholeRegionOwnerScope} from "../src/sabyWholeRegionOwner.js";
import {sabyOnlyConfigReady,runSabyOnlyContinuation,validateSabyOnlySource} from "../src/sabyOnlyContinuation.js";
import {sabyEligibleRows,sabyInn,sabyWorkGaps,sabyFinancialGaps} from "../src/sabyEnrichment.js";
import {companyEmailCell} from "../src/emailContact.js";
import {parsePhoneEntries} from "../src/phoneExport.js";
import {sabyRegistryAccount} from "../src/sabyCompanyRegistry.js";
import {catalogAccountPending,listCatalogAcquisitions} from "../src/sabyBulkCatalogAcquisition.js";
import {catalogRestorePending,sabyCatalogAutoPolicy} from "../src/sabyBulkCatalogRuntime.js";
import {sabyRegistryBulkPolicy} from "../src/sabyCompanyRegistryBulk.js";
import {sabyCredentials} from "../src/sabyAuth.js";
import {withSabyBrowser} from "../src/sabyBrowser.js";
import {openSabyStage12ExportStore} from "../src/sabyStage12ExportStore.js";
import {createSabyExportQueue} from "../src/sabyExportQueue.js";
import {observe,summarize,fault} from "./saby-cold-diagnostics.mjs";

const region="Рязанская область",sheets=["direct_buyers","intermediaries","leasing"];
const sourceId="7f153671-0d9a-4ed0-acdf-30a79753d31c";
const rosterHash="9934545e518bc04764091048ef10722eef37a0fef395d6ba67fc8872d3f68b75";
const app="/opt/regionalresearch",base=app+"/data/saby-cold",test=base+"/ryazan-20261217";
const digest=x=>createHash("sha256").update(x).digest("hex");
const uid=x=>typeof x==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const need=(v,c)=>{if(!v)throw Error("COLD_"+c);};
const emit=(name,o)=>fs.writeSync(1,"COLD_"+name+" "+JSON.stringify(o)+"\n");
const load=file=>{
  const st=fs.lstatSync(file);
  need(st.isFile()&&st.size>0&&st.size<128*1024*1024,"FILE");
  return JSON.parse(fs.readFileSync(file,"utf8"));
};
export function write(file,data,{once=false}={}){
  const tmp=file+"."+randomUUID(),fd=fs.openSync(tmp,"wx",0o600);
  try{fs.writeFileSync(fd,Buffer.isBuffer(data)?data:JSON.stringify(data));fs.fsyncSync(fd);}
  finally{fs.closeSync(fd);}
  if(once){fs.linkSync(tmp,file);fs.unlinkSync(tmp);}else fs.renameSync(tmp,file);
  const dir=fs.openSync(path.dirname(file),"r");
  try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}
}
function roster(result){
  return digest(JSON.stringify(sheets.flatMap(k=>result[k].map(r=>JSON.stringify([k,String(r.__canonical_id||""),
    String(r["ИНН"]||"").trim(),String(r["Организация"]||"").trim()]))).sort()));
}
export function coldInput(original){
  // Deliberate allowlist. Even evidence from earlier non-Saby stages is
  // excluded, so all five measured fields really start empty.
  const final_result={statistics:[]};
  for(const k of sheets)final_result[k]=original[k].map(r=>({
    __canonical_id:String(r.__canonical_id||""),"ИНН":String(r["ИНН"]??"").trim(),
    "Организация":String(r["Организация"]??"").trim(),
    ...(String(r["КПП"]??"").trim()?{"КПП":String(r["КПП"]).trim()}:{}),
    __evidence:{}
  }));
  const items=sabyEligibleRows(final_result,{includeAll:true,allCompanyFleets:true}).eligible;
  return {version:1,pipeline_version:1,region,source_mode:"full",phase:"saby",
    stage11_completed:true,completed_stage:9,contact_stats:{},final_result,
    saby_completed_inns:[],saby_deferred_inns:items.map(x=>sabyInn(x.row["ИНН"])),saby_attempted_inns:[]};
}
export function readRoster(file){
  const db=new DatabaseSync(file,{readOnly:true});
  try{
    db.exec("PRAGMA query_only=ON;PRAGMA busy_timeout=5000");
    const q=db.prepare("SELECT payload FROM research_checkpoints WHERE id=? AND region=? AND length(CAST(payload AS BLOB))<=67108864").get(sourceId,region);
    need(q?.payload,"SOURCE_MISSING");
    const p=JSON.parse(q.payload);
    need(p.version===1&&p.pipeline_version===1&&p.region===region&&p.phase==="saby"&&p.stage11_completed===true&&
      p.source_mode==="full"&&p.saby_restart_input?.prepared_source_id===sourceId&&sabyWholeRegionFreshSource(p),"SOURCE_NOT_PRE_STAGE");
    const cp=coldInput(p.final_result);
    need(roster(cp.final_result)===rosterHash,"ROSTER_CHANGED");
    const b=sabyWholeRegionBaseline(cp.final_result);
    need(b.commercial===495&&b.eligible===413&&b.invalid===82&&!b.duplicates&&!b.prior_saby_evidence&&
      ["unresolved","phones_missing","emails_missing","employees_missing","revenue_missing","fleet_missing"].every(k=>b[k]===413),"BASELINE");
    return cp;
  }finally{db.close();}
}
export function settings(cfg,dir,root){
  const env={SABY_LOGIN:cfg.SABY_LOGIN,SABY_PASSWORD:cfg.SABY_PASSWORD,
    SABY_STAGE12_WHOLE_REGION_SOURCE_JOB_ID:root,SABY_STAGE12_LOOKUP_OVERLAP:"poll",
    SABY_STAGE12_EXPORT_STATE_DIR:path.resolve(cfg.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports"),
    SABY_PROFILE_DIR:dir+"/profile",SABY_COMPANY_REGISTRY_PATH:dir+"/companies.sqlite",
    SABY_CATALOG_AUTO_STATE_DIR:dir+"/catalog",SABY_CATALOG_PYTHON:app+"/.venv/bin/python",
    SABY_CATALOG_AUTO_MAX_ROWS:"100000",SABY_CATALOG_AUTO_BUDGET_MS:"300000",
    SABY_MAX_COMPANIES:"0",SABY_CHECKPOINT_EVERY:"1",SABY_STAGE12_EXPORT_MAX_PENDING:"1",
    SABY_STAGE12_XLSX_PROFILE_MODE:"isolated",SABY_COMPANY_REGISTRY_RECEIPT_MAX_AGE_DAYS:"0",
    SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE:"",SABY_STAGE12_OWNER_ACCEPTANCE_SOURCE_JOB_ID:"",
    SABY_STAGE12_OWNER_ACCEPTANCE_SWEEP_ID:"",GIRBO_STAGE_ENABLED:"false",STAGE13_AI_SABY_ONLY_ENABLED:"false"};
  for(const k of ["BROWSER_CHANNEL","COMPANY_TIMEOUT_MS","BROWSER_RECYCLE_EVERY","DELAY_MS","CIRCUIT_AFTER",
    "GC_EVERY","ADAPTIVE_DELAY_ENABLED","ADAPTIVE_DELAY_MIN_MS","STAGE12_DETAIL_RECOVERY_ENABLED",
    "STAGE12_DEFER_DISABLED_FLEET","STAGE12_RESTORE_WAIT"])if(cfg["SABY_"+k])env["SABY_"+k]=cfg["SABY_"+k];
  for(const k of ["STAGE12_ENABLED","STAGE12_XLSX_PIPELINE_ENABLED","COMPANY_REGISTRY_ENABLED",
    "COMPANY_REGISTRY_BULK_ENABLED","CATALOG_AUTO_ENABLED","STAGE12_FIRST_RESULT_ENABLED",
    "STAGE12_FLEET_AVAILABILITY_RETRY_ENABLED","FULL_CARD_PASS_ENABLED","ALL_COMPANY_FLEETS_ENABLED",
    "ALL_VEHICLE_CATEGORIES_ENABLED","PUBLIC_IDENTITY_FALLBACK_ENABLED","FLEET_TREE_PRODUCTION_ENABLED",
    "STAGE12_REPORT_NAME_CHECK_ENABLED","STAGE12_REVIEW_NAVIGATION_ENABLED","CATALOG_AUTO_DIAGNOSTICS"])
    env["SABY_"+k]="true";
  for(const k of ["STAGE12_HISTORY_NAVIGATION_ENABLED","STAGE12_CATALOG_LINK_RESOLVER_ENABLED",
    "HEADLESS","SMOKE_ONLY","INTERNAL_OWNER_ACCEPTANCE_FIRST_PASS","INN_RECOVERY_ENABLED","STAGE12_GIRBO_NAMES_ENABLED"])
    env["SABY_"+k]="false";
  return env;
}
export function assertCursor(cp,root,plan,prior){
  const s=cp.saby_pass_state;
  need(cp.region===region&&cp.source_mode==="saby"&&cp.saby_whole_region_run?.root_source_id===root&&
    cp.saby_continuation_source_job_id===root&&cp.saby_continuation_root_job_id===root&&
    ["completed","saby"].includes(cp.phase),"PIN_CHANGED");
  if(!s){
    need(!prior&&cp.phase==="saby"&&sabyWholeRegionBaseline(cp.final_result).prior_saby_evidence===0&&
      !cp.saby_attempted_inns?.length,"LOST_CURSOR");
    return;
  }
  need(uid(s.xlsx_pipeline_id)&&s.version===1&&s.strategy==="full_card_v3"&&[0,1,2].includes(s.phase_index)&&
    JSON.stringify(s.planned_inns)===JSON.stringify(plan)&&Array.isArray(s.attempted)&&
    !s.xlsx_registry_receipt_imports&&!s.xlsx_native_navigation&&!s.xlsx_navigation,"CURSOR");
  const allowed=new Set(plan),seen=new Set(s.attempted);
  need(seen.size===s.attempted.length&&s.attempted.every(key=>/^(full|retry):[0-9]+$/.test(key)&&allowed.has(key.split(":")[1])),"ATTEMPTS");
  need(!prior||prior.xlsx_pipeline_id===s.xlsx_pipeline_id&&prior.phase_index<=s.phase_index&&
    prior.attempted.every(x=>seen.has(x)),"CURSOR_REGRESSION");
  if(cp.phase==="completed")need(s.phase_index===2&&cp.saby_stats?.fullSweepCompleted===true&&!cp.saby_stats.xlsxBlocked,"FALSE_FINISH");
}
const accountDir=env=>path.join(env.SABY_STAGE12_EXPORT_STATE_DIR,sabyRegistryAccount(env.SABY_LOGIN));
const sweepDir=(env,id)=>path.join(accountDir(env),"sweep-"+id);
const ledger=dir=>{
  need(fs.realpathSync(dir)===dir,"LEDGER_PATH");
  const snapshot=load(dir+"/ledger.json");
  need(Array.isArray(snapshot?.items),"LEDGER_MISSING");
  return createSabyExportQueue({snapshot,persist:async()=>{throw Error("COLD_READ_ONLY");}}).snapshot().items;
};
export function checkAccount(env,sweep){
  const dir=accountDir(env);
  need(!fs.existsSync(dir+"/account.lock"),"ACCOUNT_LOCKED");
  const previous={};
  if(fs.existsSync(dir))for(const sub of fs.readdirSync(dir).filter(v=>v.startsWith("sweep-"))){
    if(sub==="sweep-"+sweep)continue;
    const items=ledger(dir+"/"+sub);
    need(items.every(t=>["parsed","fallback"].includes(t.state)),"OTHER_RECEIPT_PENDING");
    previous[sub]=digest(JSON.stringify(items));
  }
  if(sweep)ledger(sweepDir(env,sweep));
  return digest(JSON.stringify(Object.entries(previous).sort()));
}
export function inspectOrders(env,s,plan){
  const byInn=new Map(plan.map((inn,i)=>[inn,i+1])),directory=sweepDir(env,s.xlsx_pipeline_id);
  const items=ledger(directory);
  const rows=items.map(t=>{
    const row=byInn.get(t.owner.inn);
    need(row,"FOREIGN_OWNER");
    let reason=t.reason,retained;
    if(t.state==="fallback"&&t.reason==="parse_failed"){
      const rejected=load(directory+"/rejected-"+t.id+".json");
      need(rejected.id===t.id&&rejected.receipt_key===t.receipt_key&&rejected.inn===t.owner.inn,"REJECTED_RECEIPT");
      reason=rejected.reason;
      if(reason==="SABY_EXPORT_IDENTITY_MISMATCH_FULL_SHORT_NAME"){
        const file=directory+"/name-review-"+t.id+".xlsx";
        retained=fs.existsSync(file)&&fs.lstatSync(file).isFile()&&fs.statSync(file).size===rejected.byte_count&&
          digest(fs.readFileSync(file))===rejected.file_sha256;
      }
    }
    return {row,state:t.state,acknowledged:!!t.receipt_key,reason,retained};
  });
  const count=fn=>rows.filter(fn).length;
  return {summary:{tickets:rows.length,acknowledged:count(x=>x.acknowledged),parsed:count(x=>x.state==="parsed"),
    rejected:count(x=>x.state==="fallback"),pending:count(x=>!["parsed","fallback"].includes(x.state)),
    missing_name_files:count(x=>x.retained===false),retained_name_files:count(x=>x.retained===true),
    duplicate_inns:rows.length-new Set(rows.map(x=>x.row)).size},rows};
}
function catalogInfo(env,s){
  const dir=env.SABY_CATALOG_AUTO_STATE_DIR,account=sabyRegistryAccount(env.SABY_LOGIN);
  const items=fs.existsSync(dir)?listCatalogAcquisitions(dir,account):[];
  need(items.length<=1&&items.every(x=>x.cycleId===s?.xlsx_pipeline_id&&x.region===region),"CATALOG_SCOPE");
  const c=s?.xlsx_catalog_acquisition;
  return {status:c?.status||"waiting",reason:c?.code,matched:c?.matched,selected:c?.selected,rows:c?.rows,
    phase:items[0]?.phase,tickets:items.length,imported_fields_rows:s?.xlsx_registry_bulk_imports||0,
    pending:catalogAccountPending(dir,account),restore_pending:catalogRestorePending(env)};
}
function stats(cp){
  const s=cp?.saby_pass_state,v=s?.attempted||[],a=cp?.saby_stats||{},m=a.xlsxMetrics||{};
  return {phase:cp?.phase,pass:a.phase,done:a.passProcessed,total:a.passTotal,attempts:v.length,
    full:v.filter(x=>x.startsWith("full:")).length,retry:v.filter(x=>x.startsWith("retry:")).length,
    unique:new Set(v.map(x=>x.split(":")[1])).size,reviews:a.review,ack:m.acknowledged,parsed:m.parsed,
    rejected:m.rejected,blocked:a.xlsxBlocked,circuit:a.circuitOpen,browser:a.browserError||undefined,
    deferred:a.xlsxOwnerPendingDeferrals,finished:a.fullSweepCompleted===true};
}
function signed(file,cp){
  const hash=digest(JSON.stringify(cp));
  write(file,{hash,cp});
}
export function readProgress(file){
  const {hash,cp}=load(file);
  need(hash===digest(JSON.stringify(cp)),"CHECKPOINT_CHECKSUM");
  return cp;
}
export function stateStore(dir,env,root,plan,progress=()=>{}){
  const file=dir+"/progress.json",binding=dir+"/pipeline.json";
  let prior=null;
  if(fs.existsSync(file)){
    const cp=readProgress(file);
    assertCursor(cp,root,plan);
    prior=cp.saby_pass_state;
  }
  need(prior?load(binding).id===prior.xlsx_pipeline_id:!fs.existsSync(binding),"LOST_PIPELINE");
  const save=async cp=>{
    assertCursor(cp,root,plan,prior);
    const s=cp.saby_pass_state;
    if(s&&!prior){
      // Bind the new production-generated UUID and provision an empty native
      // journal BEFORE the first browser action. A missing journal on resume
      // must never be treated as permission to start with an empty ledger.
      need(!s.attempted.length&&!fs.existsSync(sweepDir(env,s.xlsx_pipeline_id)),"NONEMPTY_SWEEP");
      checkAccount(env);
      const store=await openSabyStage12ExportStore({directory:env.SABY_STAGE12_EXPORT_STATE_DIR,
        account:env.SABY_LOGIN,sweepId:s.xlsx_pipeline_id});
      need(store,"ACCOUNT_LOCKED");
      try{need(store.canSave()&&!store.queue.snapshot().items.length,"ACCOUNT_GUARD");}
      finally{await store.close();}
      write(binding,{id:s.xlsx_pipeline_id},{once:true});
    }
    if(s)need(fs.existsSync(sweepDir(env,s.xlsx_pipeline_id)+"/ledger.json"),"LEDGER_LOST");
    signed(file,cp);
    prior=s?{xlsx_pipeline_id:s.xlsx_pipeline_id,attempted:[...s.attempted],phase_index:s.phase_index}:null;
    progress(cp);
  };
  return {save,read:()=>fs.existsSync(file)?readProgress(file):null};
}
export function buildAudit(cp,plan,orders,trace){
  const byInn=new Map(plan.map((inn,i)=>[inn,i+1]));
  const attempts=new Set(cp.saby_pass_state?.attempted||[]);
  const rows=sabyEligibleRows(cp.final_result,{includeAll:true,allCompanyFleets:true}).eligible.map(entry=>{
    const r=entry.row,id=sabyInn(r["ИНН"]),row=byInn.get(id),g=sabyWorkGaps(entry,{allVehicleCategories:true});
    const f=sabyFinancialGaps(r),ticket=orders.rows.find(x=>x.row===row);
    need(row,"ROSTER_LOST");
    return {row,full:attempts.has("full:"+id),retry:attempts.has("retry:"+id),
      phone:!!parsePhoneEntries(r["Телефон"]).length,email:!!companyEmailCell(r),employees:!f.employees,
      revenue:!f.revenue,fleet:!g.trucks,xlsx:ticket?.state||"no_ticket",xlsx_reason:ticket?.reason,
      bulk:!!r.__evidence?.saby_registry_bulk,native:!!r.__evidence?.saby};
  }).sort((a,b)=>a.row-b.row);
  need(rows.length===plan.length&&rows.every((r,i)=>r.row===i+1),"PLAN_LOST");
  const missing=rows.filter(x=>!x.full&&!x.retry);
  const omitted=missing.filter(x=>!x.fleet||!x.phone||!x.email||!x.employees||!x.revenue);
  const reviews=trace.cases.filter(x=>x.kind==="review"),names=reviews.filter(x=>x.reason==="card_legal_name_unverified");
  const n=xs=>new Set(xs.map(x=>x.row).filter(Boolean)).size;
  return {rows,coverage:{eligible:plan.length,without_visits:missing.length,unvisited_with_gaps:omitted.length,
    review_visits:reviews.length,review_companies:n(reviews),name_review_visits:names.length,
    name_review_companies:n(names),name_review_retries:names.filter(x=>x.pass==="retry").length,
    no_individual_ticket:rows.filter(x=>x.xlsx==="no_ticket").length,
    filled:Object.fromEntries(["phone","email","employees","revenue","fleet"].map(k=>[k,rows.filter(x=>x[k]).length]))}};
}
export function workbook(cp,plan,report){
  const index=new Map(plan.map((x,i)=>[x,i+1]));
  const book=XLSX.utils.book_new();
  const add=(name,rows)=>XLSX.utils.book_append_sheet(book,XLSX.utils.json_to_sheet(rows),name);
  add("Результаты Saby",sheets.flatMap(k=>cp.final_result[k].map(r=>{
    const n=index.get(sabyInn(r["ИНН"])),a=report.rows[n-1];
    return {"Номер проверки":n||"","Группа":k,"Организация":r["Организация"],"ИНН":r["ИНН"],
      "КПП":r.__evidence?.saby?.kpp||r["КПП"]||"","Телефон":r["Телефон"]||"","Почта":companyEmailCell(r)||"",
      "Численность":r["Численность"]??"","Выручка":r["Выручка последнего подтвержденного года"]??"",
      "Автопарк подтверждён":a?.fleet?"да":"","Транспорт":String(r["Наличие транспорта"]||"").slice(0,32000),
      "Выгрузка":a?.xlsx||"invalid_inn_or_name","Причина отказа":a?.xlsx_reason||"",
      "Основной визит":a?.full?"да":"","Повторный визит":a?.retry?"да":""};
  })));
  add("Диагностика",report.cases.map(x=>({"Номер проверки":x.row||"","Время UTC":new Date(x.at).toISOString(),
    "Проход":x.pass,"Операция":x.operation,"Тип":x.kind,"Причина":x.reason,"Подробность":x.detail,
    "Место в коде":x.sites?.[0]})));
  if(report.review){
    const {pass,verified,imported,unresolved,orders}=report.review;
    const summary=[
      ["Статус","Промежуточная копия. Проход Saby не завершён."],
      ["Компаний в плане",plan.length],["Компаний с учтённым визитом",pass.unique],
      ["Без учтённого визита",pass.unvisited.join(", ")||"нет"],
      ["Подтверждённых заказов",orders.acknowledged],["Разобрано ранее",orders.parsed],
      ["Отклонено ранее",orders.rejected],["Подтверждено по данным Saby",verified.length],
      ["Добавлено в копию",imported.length],["Осталось на проверке",unresolved.length],
      ["Новых заказов при сверке",0]
    ];
    add("Статус прохода",summary.map(([field,value])=>({"Показатель":field,"Значение":value})));
    book.Sheets["Статус прохода"]["!cols"]=[{wch:40},{wch:65}];
    add("Проверка выгрузок",[...imported,...unresolved.map(v=>v.row)].sort((a,b)=>a-b).map(n=>({
      "Номер проверки":n,"ИНН":plan[n-1],"Название подтверждено":verified.includes(n)?"да":"нет",
      "Добавлено в копию":imported.includes(n)?"да":"нет",
      "Причина пропуска":unresolved.find(v=>v.row===n)?.reason||""})));
    book.Sheets["Проверка выгрузок"]["!cols"]=[18,18,26,23,48].map(wch=>({wch}));
  }
  return XLSX.write(book,{type:"buffer",bookType:"xlsx",compression:true});
}
async function idle(token){
  const r=await fetch("http://127.0.0.1:10000/api/jobs",{headers:{Authorization:"Bearer "+token.trim()},
    redirect:"error",signal:AbortSignal.timeout(20000)});
  need(r.ok,"API_HTTP_"+r.status);
  const x=await r.json();
  need(x.queue?.active===0&&x.queue.pending===0&&x.jobs.every(j=>["completed","failed","cancelled","canceled","interrupted"]
    .includes(j.state)&&!j.memoryPauseRequested),"PRODUCTION_BUSY");
}
function readConfig(pid){
  need(/^[1-9]\d+$/.test(pid)&&fs.statSync("/proc/"+pid).uid===process.getuid(),"SERVICE_PID");
  const cfg=parseEnv(fs.readFileSync(".env","utf8"));
  for(const entry of fs.readFileSync("/proc/"+pid+"/environ","utf8").split("\0")){
    const i=entry.indexOf("="),k=entry.slice(0,i);
    if(/^(?:SABY_[A-Z0-9_]+|CHECKPOINT_DB_PATH|API_ACCESS_TOKEN)$/.test(k))cfg[k]=entry.slice(i+1);
    if(["DISPLAY","XAUTHORITY","PLAYWRIGHT_BROWSERS_PATH","XDG_RUNTIME_DIR"].includes(k)&&!process.env[k])
      process.env[k]=entry.slice(i+1);
  }
  need(sabyCredentials(cfg).configured&&cfg.API_ACCESS_TOKEN?.trim(),"CONFIG_CREDENTIALS");
  need(process.env.DISPLAY,"DISPLAY");
  return cfg;
}
function privateDir(dir){
  if(!fs.existsSync(dir))fs.mkdirSync(dir,{mode:0o700});
  const st=fs.lstatSync(dir);
  need(st.isDirectory()&&st.uid===process.getuid()&&!(st.mode&0o077)&&fs.realpathSync(dir)===dir,"PRIVATE_DIRECTORY");
}
export async function execute({cfg,dir,revision,input,checkIdle,sessionRunner=withSabyBrowser,announce=emit}){
  const plan=input.saby_deferred_inns.slice(),account=sabyRegistryAccount(cfg.SABY_LOGIN);
  const anchor=dir+".json";
  if(!fs.existsSync(anchor)){
    need(!fs.existsSync(dir),"RUN_METADATA_LOST");
    write(anchor,{root:randomUUID(),account,revision,input_hash:digest(JSON.stringify(input)),
      started_at:new Date().toISOString()},{once:true});
    privateDir(dir);
    write(dir+"/input.json",input,{once:true});
  }
  const meta=load(anchor),root=meta.root;
  need(uid(root)&&root!==sourceId&&meta.revision===revision&&meta.account===account&&
    meta.input_hash===digest(JSON.stringify(input))&&meta.input_hash===digest(fs.readFileSync(dir+"/input.json")),"IDENTITY_CHANGED");
  privateDir(dir);
  const env=settings(cfg,dir,root);
  const file=dir+"/events.jsonl";
  let lastCount=-1,lastPass="",lastCatalog="",lastStats={},active=false;
  const store=stateStore(dir,env,root,plan,cp=>{
    if(!active)return;
    stream.check();
    const p=stats(cp);lastStats=p;
    if(lastCount<0||p.attempts-lastCount>=5||p.pass!==lastPass){
      announce("PROGRESS",p);lastCount=p.attempts;lastPass=p.pass;
    }
    const cat=cp.saby_pass_state?.xlsx_catalog_acquisition;
    if(cat&&cat.status!==lastCatalog){
      const info=catalogInfo(env,cp.saby_pass_state);
      announce("CATALOG",info);lastCatalog=cat.status;
      need(!info.pending&&!info.restore_pending,"CATALOG_UNCERTAIN");
    }
  });
  const saved=store.read(),source=saved||input,memoryResume=!!saved;
  const originalCheck=checkAccount(env,saved?.saby_pass_state?.xlsx_pipeline_id);
  const initialCatalog=catalogInfo(env,saved?.saby_pass_state);
  if(!saved?.saby_pass_state)need(!fs.existsSync(env.SABY_COMPANY_REGISTRY_PATH)&&!fs.existsSync(env.SABY_CATALOG_AUTO_STATE_DIR),"NOT_EMPTY");
  const complete=saved?.phase==="completed";
  const stream=observe(file,plan,announce);
  const heartbeat=setInterval(()=>announce("HEARTBEAT",{attempts:lastStats.attempts,...stream.status()}),90000);
  heartbeat.unref();
  let failed;
  try{
    if(!complete){
      need(!initialCatalog.pending,"CATALOG_UNCERTAIN");
      const checked=validateSabyOnlySource(source,{contactFirst:true,memoryResume,env});
      need(checked.ok&&checked.eligible===plan.length&&sabyOnlyConfigReady(env)&&
        (memoryResume||checked.pending===plan.length&&sabyWholeRegionFreshSource(input)),"SOURCE_VALIDATION");
      const scoped=sabyWholeRegionOwnerScope(env,source,root,{memoryResume})?.env;
      need(scoped?.SABY_STAGE12_LOOKUP_OVERLAP==="owner"&&sabyCatalogAutoPolicy(scoped)&&sabyRegistryBulkPolicy(scoped),"SCOPE");
      await checkIdle();
      announce(saved?"RESUME":"START",{root,baseline:sabyWholeRegionBaseline(input.final_result),
        ...stats(source),new_registry:!saved,old_receipt_imports:false,folder:dir});
      active=true;
      await runSabyOnlyContinuation({checkpoint:source,sourceJobId:root,memoryResume,contactFirst:true,env,
        checkpointWritesSynchronous:true,persistCheckpoint:store.save,
        sessionRunner:async(fn,opts)=>{
          await checkIdle();
          stream.check();
          stream.record("session");
          try{return await sessionRunner(fn,opts);}
          catch(error){stream.record("failed",{operation:"browser_session",error});throw error;}
        }});
    }else announce("ALREADY_FINISHED",{new_orders:0});
  }catch(error){failed=error;stream.record("failed",{operation:"run",error});}
  finally{clearInterval(heartbeat);stream.close();}
  const cp=store.read()||input,s=cp.saby_pass_state;
  const trace=summarize(file);
  write(dir+"/incidents.json",trace);
  const orders=s?inspectOrders(env,s,plan):{summary:{tickets:0,pending:0},rows:[]};
  const catalog=catalogInfo(env,s);
  const prior_unchanged=checkAccount(env,s?.xlsx_pipeline_id)===originalCheck;
  const audit=buildAudit(cp,plan,orders,trace);
  const summary={revision,started:meta.started_at,observed:new Date().toISOString(),progress:stats(cp),
    baseline:sabyWholeRegionBaseline(input.final_result),after:sabyWholeRegionBaseline(cp.final_result),
    coverage:audit.coverage,orders:orders.summary,individual_save_clicks:trace.ui,catalog,prior_unchanged,unreadable_events:trace.unreadable};
  const finished=!failed&&cp.phase==="completed"&&summary.progress.finished&&prior_unchanged&&
    !catalog.pending&&!catalog.restore_pending&&!orders.summary.pending&&!orders.summary.missing_name_files&&
    !audit.coverage.unvisited_with_gaps&&!trace.unreadable&&!trace.ui.repeated&&!trace.ui.unattributed;
  const report={...summary,finished,...trace,rows:audit.rows,receipts:orders.rows};
  write(dir+"/diagnostics.json",report);
  write(dir+"/diagnostics.json.gz",gzipSync(Buffer.from(JSON.stringify(report))));
  write(dir+"/events.jsonl.gz",gzipSync(fs.readFileSync(file)));
  announce("AUDIT",summary);
  announce("REASONS",trace.reasons);
  announce("TIMES",trace.latency);
  write(dir+"/result.json",{region,final_result:cp.final_result,saby_stats:cp.saby_stats});
  write(dir+"/result.xlsx",workbook(cp,plan,report));
  if(failed)throw failed;
  if(!finished){
    announce("PAUSED",{folder:dir,...stats(cp)});
    throw Error("COLD_INCOMPLETE");
  }
  announce("DONE",{folder:dir,companies:plan.length,orders:orders.summary.acknowledged,catalog:catalog.status});
  return report;
}
export const coldRuntime=Object.freeze({readConfig,idle,catalogInfo});

async function main(){
  process.umask(0o077);
  const [pid,revision]=process.argv.slice(2);
  need(process.getuid()!==0&&process.cwd()===app&&/^[a-f0-9]{40}$/.test(revision),"INVOCATION");
  const cfg=readConfig(pid);
  const db=path.resolve(cfg.CHECKPOINT_DB_PATH||"data/checkpoints.sqlite");
  need(db===app+"/data/checkpoints.sqlite"&&path.resolve(cfg.SABY_STAGE12_EXPORT_STATE_DIR||
    "data/saby-native-exports")===app+"/data/saby-native-exports","LIVE_PATH");
  const account=sabyRegistryAccount(cfg.SABY_LOGIN);
  need(!catalogRestorePending(cfg)&&!catalogAccountPending(path.resolve(cfg.SABY_CATALOG_AUTO_STATE_DIR||
    "data/saby-catalog-acquisition"),account),"OTHER_CATALOG_PENDING");
  await idle(cfg.API_ACCESS_TOKEN);
  const input=readRoster(db);
  privateDir(base);
  await execute({cfg,dir:test,revision,input,checkIdle:()=>idle(cfg.API_ACCESS_TOKEN)});
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))
  main().catch(e=>{emit("STOP",fault(e));process.exitCode=1;});
