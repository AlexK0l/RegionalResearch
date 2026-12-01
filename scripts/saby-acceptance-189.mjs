// Diagnostic ONLY. Run as stdin ESM from the pinned isolated integrated 187 checkout.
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
const BASELINE_187="fcc849f05bfc4089fcdd4775ff34dd72041269e0";
const BASELINE_188="d84e7b3ecba0d055c79ef6e1b57893533cec86d2";
const CANDIDATE="97d2e1a6a7b79b92250c6b684efcbb5305bad906";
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

const groupsOf=v=>v.fleet!==null?v.fleet_groups:v.partial_groups;
const sumVehicles=v=>groupsOf(v).reduce((n,g)=>n+g.count,0);
function compare(e,observed){
  const b=e.baseline,missing=[],changed=[],manualDifferences=[];
  if(b.trusted){
    if(!observed.trusted)missing.push("identity_evidence");
    for(const k of ["phones","emails","crm_phones","crm_emails"])
      if(b[k]>observed[k])missing.push(k);
    for(const k of ["revenue_rub","revenue_year","employees","trucks"]){
      if(b[k]!==null&&observed[k]===null)missing.push(k);
      else if(b[k]!==null&&observed[k]!==null&&b[k]!==observed[k])changed.push(k);
    }
    if(b.truck_inventory_sha256&&b.truck_inventory_sha256!==observed.truck_inventory_sha256)
      changed.push("truck_inventory");
    if(b.fleet!==null&&observed.fleet===null)missing.push("whole_fleet");
    const a=b.fleet??b.partial_announced,v=observed.fleet??observed.partial_announced;
    if(a!==null&&v===null)missing.push("announced_fleet");
    else if(a!==null&&v!==a)changed.push("announced_fleet");
    for(const g of groupsOf(b)){
      const match=groupsOf(observed).find(x=>x.category===g.category);
      if(!match)missing.push("category:"+g.category);
      else if(match.count!==g.count||match.inventory_sha256!==g.inventory_sha256||
        match.years_known!==g.years_known)changed.push("category:"+g.category);
    }
  }
  const expected=e.expected;
  if(expected&&!expected.no_fleet_observed_20261126){
    const pairs={trucks:"trucks",fleet:"fleet",employees:"employees",revenue:"revenue_rub",revenue_year:"revenue_year"};
    for(const [k,v] of Object.entries(pairs)){
      if(Object.hasOwn(expected,k)&&expected[k]!==observed[v])manualDifferences.push(v);
    }
    if(observed.phones<(expected.min_phones||0))manualDifferences.push("phones");
    if(observed.emails<(expected.min_emails||0))manualDifferences.push("emails");
  }
  return {historical_missing:[...new Set(missing)],historical_changed:[...new Set(changed)],
    manual_differences:manualDifferences,
    prior_no_fleet_now_observed:expected?.no_fleet_observed_20261126===true&&
      (observed.fleet!==null||observed.partial_announced!==null||(observed.trucks??0)>0),
    verified_vehicle_delta:sumVehicles(observed)-sumVehicles(b)};
}
function validatePlan(plan){
  need(plan.revision===PRODUCTION&&plan.candidate_revision===CANDIDATE&&
    plan.reference_revisions?.join(",")==="180,183,185"&&plan.baseline_187_revision===BASELINE_187&&
    plan.baseline_187_visit_ms===2415144&&plan.baseline_187_elapsed_ms===2517803&&
    plan.baseline_188_revision===BASELINE_188&&plan.baseline_188_visit_ms===2315758&&
    plan.baseline_188_elapsed_ms===2426934&&
    plan.selected.filter(e=>e.baseline_188?.trusted===true).length===31&&
    plan.selected.every(e=>e.baseline_188&&typeof e.baseline_188==="object")&&
    plan.selected.filter(e=>e.baseline_187?.trusted===true).length===31&&
    plan.selected.every(e=>e.baseline_187&&typeof e.baseline_187==="object")&&plan.selected.length===32&&
    new Set(plan.selected.map(e=>e.inn)).size===32&&plan.selected.every(e=>
      sabyInn(e.inn)===e.inn&&typeof e.name==="string"&&e.name.trim()&&sections.includes(e.sheet)&&
      e.baseline&&Array.isArray(e.baseline.fleet_groups)&&Array.isArray(e.baseline.partial_groups)),
    "BAD_INTEGRATED_PLAN");
  const rows=new Map(plan.selected.map(e=>[e.inn,e.baseline]));
  need(plan.selected.filter(e=>e.baseline.trusted).length===30&&
    rows.get("1681000049")?.fleet===110&&rows.get("1681000049")?.revenue_rub===23730700000&&
    rows.get("0275009544")?.phones===12&&rows.get("0275009544")?.emails===2&&
    rows.get("1657012290")?.revenue_rub===1121100000&&
    rows.get("5948040525")?.fleet===740&&rows.get("1639057637")?.fleet===69&&
    rows.get("1646027030")?.fleet===33&&rows.get("6234138397")?.fleet===7,
    "INTEGRATED_REFERENCE_MISMATCH");
  return plan;
}
async function execute(){
  const plan=validatePlan(JSON.parse(fs.readFileSync(path.join(dir,"plan.json"),"utf8")));
  const p=policy();
  need(p.profile!==plan.policy.profile&&p.profile===fs.realpathSync(path.join(dir,"profile")),
    "PROFILE_NOT_ISOLATED");
  for(const key of Object.keys(plan.policy))if(key!=="profile")need(p[key]===plan.policy[key],"PRODUCTION_POLICY_CHANGED");
  const env={...process.env,SABY_MAX_COMPANIES:String(plan.selected.length),SABY_EVIDENCE_RETRY_ENABLED:"true"};
  const result=newResult(plan.selected),visits=[];
  const byInn=new Map(plan.selected.map(e=>[e.inn,e]));
  const attempts=new Map();
  log("ACCEPTANCE_BEGIN",{companies:plan.selected.length,policy:p,retry_policy:"observed_sections_v1",openai_requests:0});
  const sweepStart=performance.now();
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
      prior_card_changed:e.prior_card_changed,baseline:e.baseline,reference_sources:e.reference_sources,
      observed,comparison:compare(e,observed),baseline_187:e.baseline_187,
      comparison_187:compare({...e,baseline:e.baseline_187},observed),
      baseline_188:e.baseline_188,comparison_188:compare({...e,baseline:e.baseline_188},observed),
      attempts:attempts.get(e.inn)||0};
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
    historical_changed:rows.filter(r=>r.comparison.historical_changed.length>0).length,
    prior_no_fleet_changed:rows.filter(r=>r.comparison.prior_no_fleet_now_observed).length,
    baseline_verified_vehicles:rows.reduce((n,r)=>n+sumVehicles(r.baseline),0),
    candidate_verified_vehicles:rows.reduce((n,r)=>n+sumVehicles(r.observed),0),
    baseline_verified_phones:rows.reduce((n,r)=>n+r.baseline.phones,0),
    candidate_verified_phones:rows.reduce((n,r)=>n+r.observed.phones,0),
    baseline_verified_emails:rows.reduce((n,r)=>n+r.baseline.emails,0),
    candidate_verified_emails:rows.reduce((n,r)=>n+r.observed.emails,0),
    unresolved_identity_inns:rows.filter(r=>!visits.some(v=>v.inn===r.inn&&v.identity_verified)).map(r=>r.inn),
    elapsed_ms:Math.round(performance.now()-sweepStart),
    visit_ms:visits.reduce((n,v)=>n+v.elapsed_ms,0),baseline_180_visit_ms:plan.baseline_180_visit_ms,
    manual_differences:rows.filter(r=>r.comparison.manual_differences.length>0).length,
    full_sweep:out.stats.fullSweepCompleted,systemic_errors:out.stats.systemicErrors,
    browser_restarts:out.stats.browserRestarts,browser_rotations:out.stats.browserRotations,
    circuit_open:out.stats.circuitOpen,browser_error:out.stats.browserError||null
  };
  stats.historical_quality_passed=stats.full_sweep&&stats.visited===32&&stats.identities>=30&&
    !stats.card_changed_visits&&!stats.historical_missing&&!stats.historical_changed&&
    !stats.manual_differences&&!stats.prior_no_fleet_changed&&!stats.systemic_errors&&
    !stats.circuit_open&&!stats.browser_error&&stats.unresolved_identity_inns.every(i=>["1000002634","1660248360"].includes(i));
  stats.baseline_187_elapsed_ms=plan.baseline_187_elapsed_ms;
  stats.baseline_187_visit_ms=plan.baseline_187_visit_ms;
  stats.wall_reduction_pct=Math.round((1-stats.elapsed_ms/stats.baseline_187_elapsed_ms)*1000)/10;
  stats.visit_reduction_pct=Math.round((1-stats.visit_ms/stats.baseline_187_visit_ms)*1000)/10;
  stats.missing_vs_187=rows.reduce((n,r)=>n+(r.comparison_187.historical_missing.length),0);
  stats.changed_vs_187=rows.reduce((n,r)=>n+(r.comparison_187.historical_changed.length),0);
  stats.quality_vs_187_passed=stats.full_sweep&&stats.visited===32&&stats.identities>=31&&
    !stats.missing_vs_187&&!stats.changed_vs_187&&!stats.card_changed_visits&&
    !stats.manual_differences&&!stats.prior_no_fleet_changed&&!stats.systemic_errors&&
    !stats.circuit_open&&!stats.browser_error&&stats.unresolved_identity_inns.every(i=>i==="1660248360");
  stats.baseline_188_elapsed_ms=plan.baseline_188_elapsed_ms;
  stats.baseline_188_visit_ms=plan.baseline_188_visit_ms;
  stats.wall_reduction_vs_188_pct=Math.round((1-stats.elapsed_ms/stats.baseline_188_elapsed_ms)*1000)/10;
  stats.visit_reduction_vs_188_pct=Math.round((1-stats.visit_ms/stats.baseline_188_visit_ms)*1000)/10;
  stats.missing_vs_188=rows.reduce((n,r)=>n+r.comparison_188.historical_missing.length,0);
  stats.changed_vs_188=rows.reduce((n,r)=>n+r.comparison_188.historical_changed.length,0);
  stats.quality_vs_188_passed=stats.quality_vs_187_passed&&
    stats.missing_vs_188===0&&stats.changed_vs_188===0;
  stats.first_visit_ms=visits.filter(v=>v.attempt===1).reduce((n,v)=>n+v.elapsed_ms,0);
  stats.retry_visit_ms=visits.filter(v=>v.attempt===2).reduce((n,v)=>n+v.elapsed_ms,0);
  stats.retry_visits=visits.filter(v=>v.attempt===2).length;
  stats.evidence_retry_active=out.passState.retry_policy==="observed_sections_v1"&&
    out.stats.retryEvidenceCompanies>0;
  stats.performance_target_met=stats.wall_reduction_pct>=30;
  stats.release_candidate_accepted=stats.historical_quality_passed&&stats.quality_vs_187_passed&&
    stats.quality_vs_188_passed&&stats.evidence_retry_active&&stats.performance_target_met;
  atomic("report.json",{stats,rows,visits,stage:out.stats,candidate_revision:CANDIDATE,
    reference_revisions:plan.reference_revisions,baseline_187_revision:BASELINE_187,baseline_188_revision:BASELINE_188});
  log("ACCEPTANCE_SUMMARY",stats);
  // A diagnostic sweep may complete with genuine missing sections. Do not
  // confuse successful execution with a passed quality acceptance.
  if(!stats.release_candidate_accepted)process.exitCode=2;
}
async function selftest(){
  const sample=[0,1].map(i=>({inn:String(7700000001+i),name:"Test Company "+i,grade:"A",
    sheet:"direct_buyers",region:"fixture",baseline:null,cohort:"fixture"}));
  const result=newResult(sample);
  const env={SABY_STAGE12_ENABLED:"true",SABY_MAX_COMPANIES:"2",
    SABY_ALL_COMPANY_FLEETS_ENABLED:"true",SABY_ALL_VEHICLE_CATEGORIES_ENABLED:"true",
    SABY_FULL_CARD_PASS_ENABLED:"true",SABY_DELAY_MS:"250",SABY_ADAPTIVE_DELAY_ENABLED:"false",
    SABY_EVIDENCE_RETRY_ENABLED:"true"};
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
  const known=stored(result.direct_buyers[0]);
  const loss=compare({baseline:known},{...known,phones:0,fleet:null,fleet_groups:[],partial_announced:null,partial_groups:[]});
  need(loss.historical_missing.includes("phones")&&loss.historical_missing.includes("whole_fleet")&&
    loss.historical_missing.some(k=>k.startsWith("category:")),"OFFLINE_LOSS_GATE_FAILED");
  log("ACCEPTANCE_SELFTEST_OK",{stage_attempts:2,loss_gate:true});
}
try{
  if(mode==="selftest")await selftest();
  else if(mode==="plan_check"){
    const plan=validatePlan(JSON.parse(fs.readFileSync(path.join(dir,"plan.json"),"utf8")));
    const p=policy();for(const key of Object.keys(plan.policy))need(p[key]===plan.policy[key],"PRODUCTION_POLICY_CHANGED");
    log("INTEGRATED_PLAN_OK",{companies:32,reference_companies:30,candidate:CANDIDATE});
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
