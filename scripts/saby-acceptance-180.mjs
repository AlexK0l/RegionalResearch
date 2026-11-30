// Diagnostic ONLY. Run as stdin ESM from the pinned production checkout.
// Never import the research pipeline, write SQLite, or start OpenAI requests.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {createInterface} from "node:readline";
import {DatabaseSync} from "node:sqlite";
import {withSabyBrowser,collectSabySections,sabyBrowserSettings,
  shouldUseSabyFleetTree,SabyReview} from "./src/sabyBrowser.js";
import {runSabyContactFirst} from "./src/sabyContactFirst.js";
import {sabyStage12Settings} from "./src/sabyStage12.js";
import {sabyEligibleRows,sabyStoredSectionCoverage,sabyStoredVehicleFleet,
  sabyStoredVehiclePartial,sabyInn,sabyNameMatches,verifiedTrucks} from "./src/sabyEnrichment.js";
import {verifiedSabyVehicleFleet,verifiedSabyVehiclePartial} from "./src/sabyVehicleInventory.js";
import {validSabyFinancialEvidence} from "./src/sabyFinancials.js";
import {sabyVisitStrategy,sabyVehicleCategoryScope,sabyFleetScope} from "./src/sabyVisitPolicy.js";
import {acceptedLegalStatusProof} from "./src/qualificationSafety.js";
import {parsePhoneEntries} from "./src/phoneExport.js";
import {companyEmailCell} from "./src/emailContact.js";

const ROOT="/opt/regionalresearch";
const mode=process.env.RR_ACCEPTANCE_MODE;
const dir=process.env.RR_ACCEPTANCE_DIR;
const sections=["direct_buyers","intermediaries","leasing"];
const log=(event,data)=>console.log("["+event+"] "+JSON.stringify(data));
const need=(ok,code)=>{if(!ok)throw Error(code);};
const hash=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const number=x=>Number.isSafeInteger(x)&&x>=0?x:null;
const phoneCount=x=>parsePhoneEntries(x).length;
const emailCount=x=>new Set((Array.isArray(x)?x:[]).filter(y=>
  typeof y==="string"&&/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(y)).map(y=>y.toLowerCase())).size;
const intOrNull=x=>typeof x==="string"&&/^\d+$/.test(x)?number(Number(x)):number(x);
const safeErrors=r=>(r?.errors||[]).map(x=>
  typeof x==="string"&&/^(?:contacts|financials|trucks|vehicle_fleet): [a-z_]{1,60}$/.test(x)?
    x:"other_section_error");
const jobs=[
  ["Vologda","20ef7733-aabb-49f9-957d-3c76640492d3",false],
  ["Karelia","dd59f192-cf50-4148-90c3-2385a6eb0ebe",false],
  ["Tver","a0c94d8d-198a-41fd-a4c0-10ed87ee12c5",false],
  ["Tatarstan","153586e9-75f0-4379-90f1-ba0ba3953c0c",false],
  ["Lipetsk","dba9fa06-1fbb-4f19-b1e4-95fe756d064d",true],
  ["Voronezh","eb1ec820-bf66-4c8a-bdf1-a2ca8fd21e37",true],
  ["Bashkortostan","e0bd0a33-3a27-4e04-929d-f0c1f56817eb",true],
  ["Ryazan","5bce2398-00c9-4f36-8486-5b894a527b0e",true]
];
const manual=[
  {inn:"6234138397",name:"ООО «Авто Стиль»",trucks:5,fleet:7,employees:8,
    revenue:80795000,revenue_year:2025,min_phones:0,min_emails:0},
  {inn:"1657012290",name:"АО «Татагрохимсервис»",trucks:5,fleet:18,employees:22,
    min_phones:1,min_emails:1}
];
const negativeFleetInns=["1000002634","1000001542"];

function inventory(groups){
  return groups.map(g=>({
    category:g.category,count:g.count,rows:g.vehicles.length,
    years_known:g.vehicles.filter(v=>Number.isInteger(v.year)).length,
    inventory_sha256:hash(g.vehicles.map(v=>[v.model,v.year??null])
      .sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))))
  }));
}
function facts({contacts,financials,trucks,whole,partial}){
  const f=validSabyFinancialEvidence(financials);
  return {
    contact_status:contacts?.status==="collected"?"collected":"missing",
    phones:contacts?.status==="collected"?phoneCount(contacts.phones):0,
    emails:contacts?.status==="collected"?emailCount(contacts.emails):0,
    revenue_rub:f?.revenue_rub??null,revenue_year:f?.revenue_year??null,
    employees:f?.employees??null,
    trucks:trucks?.count??null,
    truck_years_known:trucks?trucks.vehicles.filter(v=>Number.isInteger(v.year)).length:null,
    truck_inventory_sha256:trucks?inventory([{category:"trucks",...trucks}])[0].inventory_sha256:null,
    fleet:whole?.count??null,fleet_groups:whole?inventory(whole.groups):[],
    partial_announced:partial?.announced_count??null,
    partial_categories:partial?.categories??[],
    partial_groups:partial?inventory(partial.groups):[]
  };
}
function stored(row){
  const c=sabyStoredSectionCoverage(row,{transport:true}),s=row.__evidence?.saby;
  const empty={};
  return {
    trusted:c.trusted,
    ...facts(c.trusted?{
      contacts:c.contacts?{status:"collected",phones:s.phones,emails:s.emails}:null,
      financials:s.financials,trucks:c.trucks?verifiedTrucks({trucks:{...s.trucks,status:"verified"}}):null,
      whole:sabyStoredVehicleFleet(row),partial:sabyStoredVehiclePartial(row)
    }:empty),
    crm_phones:phoneCount(row["Телефон"]),
    crm_emails:companyEmailCell(row).split("; ").filter(Boolean).length,
    crm_revenue:intOrNull(row["Выручка последнего подтвержденного года"]),
    crm_employees:intOrNull(row["Численность"]),
    phone_conflicts:c.trusted&&Array.isArray(s.phone_conflicts)?s.phone_conflicts.length:0
  };
}
function freshRecord(r,row){
  const verified=r?.identity?.verified===true&&sabyInn(r.identity.inn)===sabyInn(row["ИНН"])&&
    sabyNameMatches(row["Организация"],r.identity.name);
  return {
    identity_verified:verified,
    ...facts(verified?{
      contacts:r.contacts,financials:r.financials,trucks:verifiedTrucks(r),
      whole:verifiedSabyVehicleFleet(r.vehicle_fleet),
      partial:verifiedSabyVehiclePartial(r.vehicle_fleet_partial)
    }:{}),
    errors:safeErrors(r),timing:Object.fromEntries(Object.entries(r?.timing||{})
      .filter(([k,v])=>/^[a-z0-9_]+$/.test(k)&&(typeof v==="boolean"||
        typeof v==="number"&&Number.isFinite(v)&&v>=0||
        k==="saved_card"&&["hit","miss"].includes(v))))
  };
}
function atomic(name,value){
  const file=path.join(dir,name),tmp=file+".partial";
  fs.writeFileSync(tmp,JSON.stringify(value,null,2)+"\n",{mode:0o600});
  fs.renameSync(tmp,file);
}
function policy(){
  const env=process.env,b=sabyBrowserSettings(env),s=sabyStage12Settings(env);
  const p={profile:fs.realpathSync(b.profileDir),headless:b.headless,enabled:s.enabled,
    strategy:sabyVisitStrategy(env,null),fleet_scope:sabyFleetScope(env,null),
    vehicle_scope:sabyVehicleCategoryScope(env,null),fleet_tree:shouldUseSabyFleetTree(b),
    catalog_history:b.reuseCatalogHistory,markup:b.markupFastPath,
    shared_card:b.sharedCardReadiness,shared_fleet:b.sharedFleetHydration,
    scoped_empty:b.scopedSearchEmpty,configured_max:s.maxCompanies,delay_ms:s.delayMs,
    company_timeout_ms:b.timeoutMs,recycle_every:Number(env.SABY_BROWSER_RECYCLE_EVERY||25),
    circuit_after:s.consecutiveErrors};
  need(p.enabled&&!p.headless&&p.strategy==="full_card_v3"&&
    p.fleet_scope==="all_commercial_v1"&&p.vehicle_scope==="all_vehicle_categories_v1"&&
    p.fleet_tree&&p.markup&&p.shared_card&&p.shared_fleet&&p.catalog_history,
    "UNEXPECTED_PRODUCTION_SABY_POLICY");
  return p;
}
async function liveCheck(){
  const h=await fetch("http://127.0.0.1:10000/health",{signal:AbortSignal.timeout(10000)});
  need(h.ok,"HEALTH_HTTP");
  const health=await h.json(),db=health.checkpoints;
  need(health.ok===true&&db?.backend==="sqlite"&&db.ready===true&&!db.ephemeral_storage&&
    fs.realpathSync(db.path)===ROOT+"/data/checkpoints.sqlite","UNEXPECTED_DATABASE");
  const token=process.env.API_ACCESS_TOKEN;
  need(typeof token==="string"&&token.length>0,"API_AUTH_UNAVAILABLE");
  const q=await fetch("http://127.0.0.1:10000/api/jobs",{
    headers:{Authorization:"Bearer "+token},signal:AbortSignal.timeout(10000)});
  need(q.ok,"QUEUE_HTTP");
  const data=await q.json();
  need(data.queue?.active===0&&data.queue?.pending===0&&Array.isArray(data.jobs)&&
    data.jobs.every(j=>["completed","failed","cancelled","interrupted"].includes(j.state)),
    "QUEUE_NOT_IDLE");
  return {database:fs.realpathSync(db.path),policy:policy()};
}
async function priorFailures(id){
  const folder=ROOT+"/logs/jobs",found=new Set();
  if(!fs.existsSync(folder))return {found,files:0};
  const files=fs.readdirSync(folder,{withFileTypes:true}).filter(e=>e.isFile()&&
    e.name.includes(id)&&e.name.endsWith(".log"));
  for(const entry of files){
    const reader=createInterface({input:fs.createReadStream(path.join(folder,entry.name)),
      crlfDelay:Infinity});
    for await(const line of reader){
      const marker="[SABY_FLEET_OUTCOME] ";
      const i=line.indexOf(marker);
      if(i<0)continue;
      try{
        const event=JSON.parse(line.slice(i+marker.length));
        if(event.reason==="card_changed"&&sabyInn(event.inn))found.add(event.inn);
      }catch{}
    }
  }
  return {found,files:files.length};
}
function select(pool){
  const selected=[],used=new Set(),shortages=[];
  const ordered=[...pool].sort((a,b)=>hash([a.region,a.inn]).localeCompare(hash([b.region,b.inn])));
  const add=(e,cohort,expected=null)=>{
    if(!e||used.has(e.inn))return false;
    used.add(e.inn);selected.push({...e,cohort,...(expected?{expected}:{})});return true;
  };
  const pick=(count,predicate,cohort,sort=null)=>{
    const candidates=ordered.filter(e=>!used.has(e.inn)&&predicate(e));
    if(sort)candidates.sort(sort);
    let chosen=0;
    for(const e of candidates){
      if(chosen>=count)break;
      if(add(e,cohort))chosen++;
    }
    if(chosen<count)shortages.push({cohort,wanted:count,selected:chosen});
  };
  for(const m of manual){
    const matched=ordered.find(e=>e.inn===m.inn&&sabyNameMatches(m.name,e.name));
    add(matched||{inn:m.inn,name:m.name,grade:"A",sheet:"direct_buyers",
      region:"manual",checkpoint:null,baseline:null,prior_card_changed:false},
      "manual_control",m);
  }
  // These two cards were manually checked as having no fleet on Nov 26.
  // Never invent a legal name if the original result is not present.
  for(const inn of negativeFleetInns){
    const e=ordered.find(x=>x.inn===inn);
    if(e)add(e,"manual_no_fleet",{no_fleet_observed_20261126:true});
    else shortages.push({cohort:"manual_no_fleet",inn,wanted:1,selected:0});
  }
  for(const [region,,recent] of jobs){
    if(!recent)continue;
    pick(3,e=>e.region===region&&!e.baseline.trusted,
      "recent_"+region,(a,b)=>Number(b.prior_card_changed)-Number(a.prior_card_changed)||
      Number(["A","B"].includes(b.grade))-Number(["A","B"].includes(a.grade)));
  }
  const old=e=>!e.recent;
  pick(4,e=>old(e)&&e.baseline.fleet!==null&&e.baseline.fleet<=24,"full_fleet");
  pick(2,e=>old(e)&&e.baseline.fleet!==null&&
    e.baseline.fleet<=150&&(e.baseline.fleet>=25||e.baseline.fleet_groups.length>=3),"complex_fleet",
    (a,b)=>Number(b.baseline.fleet>=25)-Number(a.baseline.fleet>=25)||
      b.baseline.fleet_groups.length-a.baseline.fleet_groups.length);
  pick(4,e=>old(e)&&e.baseline.partial_announced!==null&&e.baseline.partial_groups.length>0,"partial_fleet");
  pick(3,e=>old(e)&&e.baseline.revenue_rub!==null&&e.baseline.employees!==null,"finance_control");
  pick(3,e=>old(e)&&e.baseline.phones>0&&e.baseline.emails>0,"contact_control");
  const target=30+selected.filter(e=>e.cohort==="manual_no_fleet").length;
  if(selected.length<target)pick(target-selected.length,e=>true,"additional_control");
  need(selected.length===target&&used.size===target,"SAMPLE_TOO_SMALL");
  return {selected,shortages};
}
async function prepare(){
  const live=await liveCheck();
  log("ACCEPTANCE_POLICY",live.policy);
  const db=new DatabaseSync(live.database,{readOnly:true});
  db.exec("PRAGMA query_only=ON;PRAGMA busy_timeout=10000;PRAGMA cache_size=-8192;");
  const statement=db.prepare("SELECT region,updated_at,json_extract(payload,'$.final_result') AS result FROM research_checkpoints WHERE id=?");
  const pool=[];
  try{
    for(const [region,id,recent] of jobs){
      const cp=statement.get(id);
      need(cp&&typeof cp.result==="string","MISSING_CHECKPOINT_"+region);
      const result=JSON.parse(cp.result);
      need(sections.every(s=>Array.isArray(result[s])),"BAD_RESULT_"+region);
      const {found,files}=recent?await priorFailures(id):{found:new Set(),files:0};
      const eligible=sabyEligibleRows(result,{includeAll:true,includeFinanceGaps:true,allCompanyFleets:true}).eligible;
      const sheetByRow=new Map(sections.flatMap(s=>result[s].map(row=>[row,s])));
      for(const {row} of eligible){
        if(acceptedLegalStatusProof(row))continue;
        const inn=sabyInn(row["ИНН"]);
        pool.push({inn,name:String(row["Организация"]).trim(),
          grade:String(row.__final_grade||row["Основание"]||"").trim().toUpperCase().slice(0,1),
          sheet:sheetByRow.get(row),region,checkpoint:id,recent,
          prior_card_changed:found.has(inn),baseline:stored(row)});
      }
      log("ACCEPTANCE_SOURCE",{region,checkpoint:id,updated_at:cp.updated_at,
        eligible:eligible.length,prior_card_changed:found.size,log_files:files});
      global.gc?.();
    }
  }finally{db.close();}
  const {selected,shortages}=select(pool);
  const plan={revision:"efc5b7c3c8ec4b429d3f014ebcbaac281d4d7ad9",
    ...live,selected,shortages};
  atomic("plan.json",plan);
  for(const e of selected)log("ACCEPTANCE_PLAN_ROW",e);
  log("ACCEPTANCE_PLAN_READY",{companies:selected.length,shortages,
    proven_prior_card_changed:selected.filter(e=>e.prior_card_changed).length});
}
function newResult(selected){
  const result={direct_buyers:[],intermediaries:[],leasing:[],statistics:[]};
  for(const e of selected){
    need(sections.includes(e.sheet)&&sabyInn(e.inn),"BAD_SAMPLE_ROW");
    // All fresh fields are empty. No historical phone, finance, inventory,
    // route hint or completion evidence can mask a failed new observation.
    result[e.sheet].push({"ИНН":e.inn,"Организация":e.name,
      __final_grade:e.grade,"Основание":e.grade,"Телефон":"",
      "Электронная почта":"","Выручка последнего подтвержденного года":"",
      "Численность":"","Наличие транспорта":""});
  }
  return result;
}
function compare(e,observed){
  const b=e.baseline,missing=[],changed=[];
  if(b?.trusted){
    for(const k of ["revenue_rub","employees","trucks","fleet"]){
      if(b[k]!==null&&observed[k]===null)missing.push(k);
      else if(b[k]!==null&&observed[k]!==null&&b[k]!==observed[k])changed.push(k);
    }
    for(const k of ["phones","emails"]){
      if(b[k]>0&&observed[k]===0)missing.push(k);
      else if(b[k]>observed[k])changed.push(k);
    }
    if(b.fleet!==null&&observed.fleet!==null&&
      JSON.stringify(b.fleet_groups)!==JSON.stringify(observed.fleet_groups))changed.push("fleet_inventory");
  }
  const expected=e.expected,manualDifferences=[];
  if(expected&&!expected.no_fleet_observed_20261126){
    const pairs={trucks:"trucks",fleet:"fleet",employees:"employees",revenue:"revenue_rub",revenue_year:"revenue_year"};
    for(const [k,v] of Object.entries(pairs)){
      if(Object.hasOwn(expected,k)&&expected[k]!==observed[v])manualDifferences.push(v);
    }
    if(observed.phones<(expected.min_phones||0))manualDifferences.push("phones");
    if(observed.emails<(expected.min_emails||0))manualDifferences.push("emails");
  }
  return {historical_missing:missing,historical_changed:changed,
    manual_differences:manualDifferences,
    prior_no_fleet_now_observed:expected?.no_fleet_observed_20261126===true&&
      (observed.fleet!==null||observed.partial_announced!==null||(observed.trucks??0)>0)};
}
async function execute(){
  const plan=JSON.parse(fs.readFileSync(path.join(dir,"plan.json"),"utf8"));
  const p=policy();
  need(p.profile!==plan.policy.profile&&p.profile===fs.realpathSync(path.join(dir,"profile")),
    "PROFILE_NOT_ISOLATED");
  need(plan.selected.length>=30&&plan.selected.length<=32,"BAD_PLAN");
  const env={...process.env,SABY_MAX_COMPANIES:String(plan.selected.length)};
  const result=newResult(plan.selected),visits=[];
  const byInn=new Map(plan.selected.map(e=>[e.inn,e]));
  const attempts=new Map();
  log("ACCEPTANCE_BEGIN",{companies:plan.selected.length,policy:p,openai_requests:0});
  const out=await runSabyContactFirst({
    result,env,
    collectSections:async(page,row,settings,wanted)=>{
      const inn=sabyInn(row["ИНН"]),n=(attempts.get(inn)||0)+1;
      attempts.set(inn,n);
      const start=performance.now();
      log("ACCEPTANCE_VISIT_BEGIN",{inn,attempt:n,sections:wanted});
      try{
        const record=await collectSabySections(page,row,settings,wanted);
        const item={inn,cohort:byInn.get(inn).cohort,attempt:n,sections:wanted,
          elapsed_ms:Math.round(performance.now()-start),...freshRecord(record,row)};
        visits.push(item);log("ACCEPTANCE_VISIT",item);
        return record;
      }catch(error){
        const code=error instanceof SabyReview&&/^[a-z_]+$/.test(error.code||"")?
          error.code:"unexpected_error";
        const item={inn,attempt:n,sections:wanted,elapsed_ms:Math.round(performance.now()-start),
          identity_verified:false,error_code:code,scope:error instanceof SabyReview?error.scope:"systemic"};
        visits.push(item);log("ACCEPTANCE_VISIT",item);
        throw error;
      }
    },
    persistCheckpoint:async(phase,data)=>{
      atomic("checkpoint.json",{phase,visits,stats:data.saby_stats,
        cursor:data.saby_pass_state,result:data.final_result});
    }
  });
  const rows=sections.flatMap(s=>result[s]).map(row=>{
    const e=byInn.get(sabyInn(row["ИНН"])),observed=stored(row);
    return {inn:e.inn,name:e.name,region:e.region,cohort:e.cohort,grade:e.grade,
      prior_card_changed:e.prior_card_changed,baseline:e.baseline,
      observed,comparison:compare(e,observed),attempts:attempts.get(e.inn)||0};
  });
  for(const row of rows)log("ACCEPTANCE_ROW",row);
  const stats={
    companies:rows.length,visited:out.stats.processed,visits:visits.length,
    identities:rows.filter(r=>visits.some(v=>v.inn===r.inn&&v.identity_verified)).length,
    companies_with_any_saby_evidence:rows.filter(r=>r.observed.trusted).length,
    phones:rows.filter(r=>r.observed.phones>0).length,
    emails:rows.filter(r=>r.observed.emails>0).length,
    revenue:rows.filter(r=>r.observed.revenue_rub!==null).length,
    employees:rows.filter(r=>r.observed.employees!==null).length,
    verified_trucks:rows.filter(r=>r.observed.trucks!==null).length,
    whole_fleets:rows.filter(r=>r.observed.fleet!==null).length,
    partial_fleets:rows.filter(r=>r.observed.partial_announced!==null).length,
    card_changed_visits:visits.filter(v=>v.error_code==="card_changed"||
      v.errors?.some(e=>e.endsWith(": card_changed"))).length,
    historical_missing:rows.filter(r=>r.comparison.historical_missing.length>0).length,
    manual_differences:rows.filter(r=>r.comparison.manual_differences.length>0).length,
    full_sweep:out.stats.fullSweepCompleted,systemic_errors:out.stats.systemicErrors,
    browser_restarts:out.stats.browserRestarts,browser_rotations:out.stats.browserRotations,
    circuit_open:out.stats.circuitOpen,browser_error:out.stats.browserError||null
  };
  atomic("report.json",{stats,rows,visits,stage:out.stats});
  log("ACCEPTANCE_SUMMARY",stats);
  // A diagnostic sweep may complete with genuine missing sections. Do not
  // confuse successful execution with a passed quality acceptance.
  if(!stats.full_sweep||stats.circuit_open||stats.browser_error)process.exitCode=2;
}
async function selftest(){
  const sample=[0,1].map(i=>({inn:String(7700000001+i),name:"Test Company "+i,grade:"A",
    sheet:"direct_buyers",region:"fixture",baseline:null,cohort:"fixture"}));
  const result=newResult(sample);
  const env={SABY_STAGE12_ENABLED:"true",SABY_MAX_COMPANIES:"2",
    SABY_ALL_COMPANY_FLEETS_ENABLED:"true",SABY_ALL_VEHICLE_CATEGORIES_ENABLED:"true",
    SABY_FULL_CARD_PASS_ENABLED:"true",SABY_DELAY_MS:"250",SABY_ADAPTIVE_DELAY_ENABLED:"false"};
  const masks=[];
  const out=await runSabyContactFirst({
    result,env,sessionRunner:async task=>task({page:{},settings:{}}),
    collectSections:async(_page,row,_settings,wanted)=>{
      masks.push(wanted);
      const vehicles=[{model:"КАМАЗ 5490",year:2020}];
      return {identity:{verified:true,inn:row["ИНН"],name:row["Организация"]},
        source_url:"https://profile.saby.ru/page/contractor-info?id=00000000-0000-0000-0000-000000000001",
        collected_at:new Date().toISOString(),errors:[],
        contacts:{status:"collected",phones:[row["ИНН"]===sample[0].inn?"79001234561":"79001234562"],
          emails:["fixture@example.org"]},
        financials:{status:"collected",revenue_rub:123000,revenue_year:2025,employees:5},
        trucks:{status:"verified",count:1,vehicles},
        vehicle_fleet:{status:"verified",count:1,groups:[{category:"Грузовые",count:1,vehicles}]},
        full_detail_attempts:{trucks:true,financials:true}};
    }
  });
  need(out.stats.fullSweepCompleted&&out.stats.totalAttempts===2&&masks.length===2&&
    masks.every(x=>x.contacts&&x.financials&&x.trucks&&x.fullCard&&x.allVehicleCategories),
    "OFFLINE_STAGE_CONTRACT_FAILED");
  for(const r of result.direct_buyers){
    const s=stored(r);
    need(s.trusted&&s.phones===1&&s.emails===1&&s.revenue_rub===123000&&s.employees===5&&
      s.trucks===1&&s.fleet===1,"OFFLINE_APPLY_CONTRACT_FAILED");
  }
  const pool=Array.from({length:50},(_,i)=>({inn:String(7700000000+i),name:"Fixture "+i,
    grade:i%2?"A":"B",sheet:"direct_buyers",region:jobs[i%jobs.length][0],
    recent:jobs[i%jobs.length][2],baseline:{trusted:false,fleet:null,partial_announced:null,
      revenue_rub:null,employees:null,phones:0,emails:0,fleet_groups:[]}}));
  const plan=select(pool);
  need(plan.selected.length===30&&new Set(plan.selected.map(x=>x.inn)).size===30,"OFFLINE_SELECTION_FAILED");
  log("ACCEPTANCE_SELFTEST_OK",{stage_attempts:2,unique_sample:30});
}
try{
  if(mode==="selftest")await selftest();
  else if(mode==="plan")await prepare();
  else if(mode==="check")log("ACCEPTANCE_QUEUE_IDLE",await liveCheck());
  else if(mode==="run")await execute();
  else throw Error("BAD_ACCEPTANCE_MODE");
}catch(error){
  // Report only a fixed safe code; raw browser exceptions may contain private URLs.
  const message=String(error?.message||"");
  console.error("[ACCEPTANCE_ERROR] "+(/^[A-Z0-9_]+$/.test(message)?message:"UNEXPECTED_ERROR"));
  process.exitCode=1;
}
