// Diagnostic ONLY. Run as stdin ESM from the pinned isolated 183 checkout.
// Never import the research pipeline, write SQLite, or start OpenAI requests.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {withSabyBrowser,collectSabySections,sabyBrowserSettings,
  shouldUseSabyFleetTree,SabyReview} from "./src/sabyBrowser.js";
import {runSabyContactFirst} from "./src/sabyContactFirst.js";
import {sabyStage12Settings} from "./src/sabyStage12.js";
import {sabyEligibleRows,sabyStoredSectionCoverage,sabyStoredVehicleFleet,
  sabyStoredVehiclePartial,sabyInn,sabyNameMatches,verifiedTrucks} from "./src/sabyEnrichment.js";
import {verifiedSabyVehicleFleet,verifiedSabyVehiclePartial} from "./src/sabyVehicleInventory.js";
import {validSabyFinancialEvidence} from "./src/sabyFinancials.js";
import {sabyVisitStrategy,sabyVehicleCategoryScope,sabyFleetScope} from "./src/sabyVisitPolicy.js";
import {parsePhoneEntries} from "./src/phoneExport.js";
import {companyEmailCell} from "./src/emailContact.js";

const ROOT="/opt/regionalresearch";
const mode=process.env.RR_ACCEPTANCE_MODE;
const dir=process.env.RR_ACCEPTANCE_DIR;
const sections=["direct_buyers","intermediaries","leasing"];
const PRODUCTION="efc5b7c3c8ec4b429d3f014ebcbaac281d4d7ad9";
const CANDIDATE="c7c52d4cf99dba407af55c9fdf952af1d5d57cde";
const targets=[
  "4815007118","3666245506","0275009544","5260900725",
  "5948040525","1639057637","1627005779","1646027030",
  "7826705374","6234138397","1657012290","1681000049",
  "1000001542","6906012246"
];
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
function validatePlan(plan){
  const wanted=new Set(targets);
  need(plan.revision===PRODUCTION&&plan.candidate_revision===CANDIDATE&&
    plan.selected.length===targets.length&&
    new Set(plan.selected.map(e=>e.inn)).size===wanted.size&&
    plan.selected.every(e=>wanted.has(e.inn)&&sabyInn(e.inn)===e.inn&&
      typeof e.name==="string"&&e.name.trim()&&sections.includes(e.sheet)&&e.baseline?.trusted===true),
    "BAD_FOCUSED_PLAN");
  need(Array.isArray(plan.baseline_visits)&&plan.baseline_visits.length>targets.length&&
    plan.baseline_visits.every(v=>wanted.has(v.inn)&&Number.isFinite(v.elapsed_ms)&&v.elapsed_ms>=0),
    "BAD_FOCUSED_BASELINE");
  const partial=plan.selected.filter(e=>e.baseline.partial_announced!==null);
  need(partial.length===8&&partial.reduce((n,e)=>n+e.baseline.partial_announced,0)===2787&&
    partial.reduce((n,e)=>n+e.baseline.partial_groups.reduce((m,g)=>m+g.count,0),0)===628,
    "BAD_PARTIAL_BASELINE");
  return plan;
}
function fleetFacts(v){
  const groups=v.fleet!==null?v.fleet_groups:v.partial_groups;
  return {announced:v.fleet??v.partial_announced,
    status:v.fleet!==null?"complete":v.partial_announced!==null?"partial":"unknown",
    verified_rows:groups.reduce((n,g)=>n+g.count,0),
    known_years:groups.reduce((n,g)=>n+g.years_known,0),groups};
}
function pairedFleet(row,priorVisits,visits){
  const before=fleetFacts(row.baseline),after=fleetFacts(row.observed);
  const old=priorVisits.filter(v=>v.inn===row.inn),fresh=visits.filter(v=>v.inn===row.inn);
  const lost=before.groups.filter(g=>!after.groups.some(a=>a.category===g.category)).map(g=>g.category);
  const changed=before.groups.filter(g=>after.groups.some(a=>a.category===g.category&&
    (a.count!==g.count||a.inventory_sha256!==g.inventory_sha256))).map(g=>g.category);
  return {inn:row.inn,name:row.name,cohort:row.cohort,
    before,after,announced_changed:before.announced!==after.announced,
    verified_delta:after.verified_rows-before.verified_rows,
    lost_categories:lost,changed_categories:changed,
    baseline_visits:old.length,candidate_visits:fresh.length,
    baseline_ms:old.reduce((n,v)=>n+v.elapsed_ms,0),
    candidate_ms:fresh.reduce((n,v)=>n+v.elapsed_ms,0),
    other_sections:row.comparison};
}
async function execute(){
  const plan=validatePlan(JSON.parse(fs.readFileSync(path.join(dir,"plan.json"),"utf8")));
  const p=policy();
  need(p.profile!==plan.policy.profile&&p.profile===fs.realpathSync(path.join(dir,"profile")),
    "PROFILE_NOT_ISOLATED");
  need(plan.selected.length===targets.length,"BAD_PLAN");
  for(const key of Object.keys(plan.policy)){
    if(key!=="profile")need(p[key]===plan.policy[key],"PRODUCTION_POLICY_CHANGED");
  }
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
  const paired=rows.map(row=>pairedFleet(row,plan.baseline_visits,visits));
  const partial=paired.filter(r=>r.before.status==="partial");
  const stable=partial.filter(r=>!r.announced_changed);
  const sum=(list,fn)=>list.reduce((n,r)=>n+fn(r),0);
  const comparison={
    baseline_revision:PRODUCTION,candidate_revision:CANDIDATE,
    target_count:paired.length,
    baseline_partial_fleets:partial.length,
    stable_partial_fleets:stable.length,
    stable_announced:sum(stable,r=>r.before.announced),
    stable_baseline_verified:sum(stable,r=>r.before.verified_rows),
    stable_candidate_verified:sum(stable,r=>r.after.verified_rows),
    new_complete_from_partial:partial.filter(r=>r.after.status==="complete").length,
    announced_changed:paired.filter(r=>r.announced_changed).length,
    lost_categories:sum(paired,r=>r.lost_categories.length),
    changed_categories:sum(paired,r=>r.changed_categories.length),
    baseline_ms:sum(paired,r=>r.baseline_ms),
    candidate_ms:sum(paired,r=>r.candidate_ms)
  };
  for(const r of paired)log("CANDIDATE_FLEET_DELTA",r);
  atomic("report.json",{stats,rows,visits,stage:out.stats,comparison,paired});
  log("CANDIDATE_COMPARISON",comparison);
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
  log("ACCEPTANCE_SELFTEST_OK",{stage_attempts:2});
}
try{
  if(mode==="selftest")await selftest();
  else if(mode==="plan_check"){
    const plan=validatePlan(JSON.parse(fs.readFileSync(path.join(dir,"plan.json"),"utf8")));
    const p=policy();
    for(const key of Object.keys(plan.policy))need(p[key]===plan.policy[key],"PRODUCTION_POLICY_CHANGED");
    log("FOCUSED_PLAN_OK",{companies:plan.selected.length,baseline_partial_vehicles:2787,
      baseline_verified_rows:628,candidate:CANDIDATE});
  }
  else if(mode==="check")log("ACCEPTANCE_QUEUE_IDLE",await liveCheck());
  else if(mode==="run")await execute();
  else throw Error("BAD_ACCEPTANCE_MODE");
}catch(error){
  // Report only a fixed safe code; raw browser exceptions may contain private URLs.
  const message=String(error?.message||"");
  console.error("[ACCEPTANCE_ERROR] "+(/^[A-Z0-9_]+$/.test(message)?message:"UNEXPECTED_ERROR"));
  process.exitCode=1;
}
