// Diagnostic ONLY. Run as stdin ESM from the pinned isolated 186 checkout.
// Never import the research pipeline, write SQLite, or start OpenAI requests.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {withSabyBrowser,collectSabySections,sabyBrowserSettings,
  shouldUseSabyFleetTree,SabyReview} from "./src/sabyBrowser.js";
import {runSabyContactFirst} from "./src/sabyContactFirst.js";
import {sabyStage12Settings} from "./src/sabyStage12.js";
import {applySabyEnrichment,sabyEligibleRows,sabyStoredSectionCoverage,sabyStoredVehicleFleet,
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
const CANDIDATE="e1be632ff1daddb2cc1ddd448da9e3a940414e20";
const BASELINE_185="c285756e58988ff52046ce7e0f95c24c79e80f96";
const BASELINE_183="c7c52d4cf99dba407af55c9fdf952af1d5d57cde";
const targets=Object.freeze({
  "1681000049":"full",
  "0275009544":"full",
  "1657012290":"full",
  "1639057637":"full",
  "6234138397":"full",
  "7826705374":"finance"
});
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

function validatePlan(plan){
  const wanted=Object.keys(targets);
  need(plan.revision===PRODUCTION&&plan.baseline_revision===BASELINE_183&&plan.baseline_185_revision===BASELINE_185&&
    plan.candidate_revision===CANDIDATE&&plan.selected.length===wanted.length&&
    new Set(plan.selected.map(e=>e.inn)).size===wanted.length&&
    plan.selected.every(e=>Object.hasOwn(targets,e.inn)&&sabyInn(e.inn)===e.inn&&
      e.task===targets[e.inn]&&typeof e.name==="string"&&e.name.trim()&&
      sections.includes(e.sheet)&&e.baseline&&
      (e.task==="identity"||e.baseline.trusted===true)),"BAD_TARGETED_PLAN");
  const byInn=new Map(plan.selected.map(e=>[e.inn,e.baseline]));
  const tat=byInn.get("1681000049"),bash=byInn.get("0275009544"),agro=byInn.get("1657012290");
  need(tat.fleet===110&&tat.trucks===44&&tat.revenue_rub===23730700000&&tat.revenue_year===2025&&
    bash.phones===12&&bash.emails===2&&agro.revenue_rub===1121100000&&agro.employees===22&&
    byInn.get("1639057637").fleet===69&&byInn.get("6234138397").fleet===7,"WRONG_RECOVERY_BASELINE");
  return plan;
}
function fleetFacts(v){
  const groups=v.fleet!==null?v.fleet_groups:v.partial_groups;
  return {announced:v.fleet??v.partial_announced,
    status:v.fleet!==null?"complete":v.partial_announced!==null?"partial":"unknown",
    verified_rows:groups.reduce((n,g)=>n+g.count,0),groups};
}
function compareTarget(entry,observed){
  const b=entry.baseline,task=entry.task;
  const before=fleetFacts(b),after=fleetFacts(observed);
  const fields=[];
  if(task==="contacts"||task==="full")fields.push("phones","emails");
  if(task==="finance"||task==="full")fields.push("revenue_rub","revenue_year","employees");
  const values=Object.fromEntries(fields.map(k=>[k,{before:b[k],after:observed[k]}]));
  const fleet=task==="fleet"||task==="full"?{
    before,after,announced_changed:before.announced!==after.announced,
    verified_delta:after.verified_rows-before.verified_rows,
    lost_categories:before.groups.filter(g=>!after.groups.some(a=>a.category===g.category)).map(g=>g.category),
    changed_categories:before.groups.filter(g=>after.groups.some(a=>a.category===g.category&&
      (a.count!==g.count||a.inventory_sha256!==g.inventory_sha256))).map(g=>g.category)
  }:null;
  const missing=fields.filter(k=>["phones","emails"].includes(k)?
    b[k]>observed[k]:b[k]!==null&&observed[k]===null);
  const financialChanges=fields.filter(k=>["revenue_rub","revenue_year","employees"].includes(k)&&
    b[k]!==null&&observed[k]!==null&&b[k]!==observed[k]);
  return {inn:entry.inn,task,values,fleet,missing,financial_changes:financialChanges,
    baseline_sections:entry.baseline_sections,
    baseline_trusted:b.trusted,observed_trusted:observed.trusted};
}
async function execute(){
  const plan=validatePlan(JSON.parse(fs.readFileSync(path.join(dir,"plan.json"),"utf8")));
  const p=policy();
  need(p.profile!==plan.policy.profile&&p.profile===fs.realpathSync(path.join(dir,"profile")),
    "PROFILE_NOT_ISOLATED");
  for(const key of Object.keys(plan.policy))if(key!=="profile")need(p[key]===plan.policy[key],"PRODUCTION_POLICY_CHANGED");
  const result=newResult(plan.selected),visits=[],paired=[],phoneOwners=new Map();
  const byInn=new Map(sections.flatMap(s=>result[s]).map(r=>[sabyInn(r["ИНН"]),r]));
  let aborted=false;
  const persist=()=>atomic("checkpoint.json",{visits,paired,candidate_revision:CANDIDATE});
  log("TARGETED_ACCEPTANCE_BEGIN",{companies:plan.selected.length,openai_requests:0,policy:p});
  await withSabyBrowser(async({page,settings})=>{
    for(const entry of plan.selected){
      const row=byInn.get(entry.inn),task=entry.task;
      const wanted={contacts:task==="contacts"||task==="identity"||task==="full",
        financials:task==="finance"||task==="full",trucks:task==="fleet"||task==="full",
        optimized:true,combinedDetails:true,fullCard:true,
        ...(["fleet","full"].includes(task)?{allVehicleCategories:true}:{})};
      const start=performance.now();
      log("TARGETED_VISIT_BEGIN",{inn:entry.inn,task,sections:wanted});
      try{
        const record=await collectSabySections(page,row,settings,wanted);
        const fresh=freshRecord(record,row);
        const applied=applySabyEnrichment(row,record,{phoneOwners,transport:true});
        const observed=stored(row);
        const item={inn:entry.inn,task,elapsed_ms:Math.round(performance.now()-start),
          applied_status:applied.status,...fresh,stored:observed};
        const delta=compareTarget(entry,observed);
        visits.push(item);paired.push(delta);
        log("TARGETED_VISIT",item);log("TARGETED_DELTA",delta);
        if(!fresh.identity_verified||applied.status!=="ok"){
          aborted=true;persist();break;
        }
      }catch(e){
        const code=e instanceof SabyReview&&/^[a-z_]+$/.test(e.code||"")?e.code:"unexpected_error";
        const item={inn:entry.inn,task,elapsed_ms:Math.round(performance.now()-start),
          identity_verified:false,error_code:code,scope:e instanceof SabyReview?e.scope:"systemic"};
        visits.push(item);log("TARGETED_VISIT",item);
        if(item.scope==="systemic"){aborted=true;persist();break;}
      }
      persist();
      if(typeof global.gc==="function")global.gc();
      await new Promise(resolve=>setTimeout(resolve,1500));
    }
  },{env:{...process.env,SABY_MAX_COMPANIES:String(plan.selected.length)}});
  const fleet=paired.filter(r=>r.fleet!==null),stable=fleet.filter(r=>!r.fleet.announced_changed);
  const sum=(list,fn)=>list.reduce((n,r)=>n+fn(r),0);
  const stats={
    companies:plan.selected.length,visited:visits.length,
    identities:visits.filter(v=>v.identity_verified).length,
    stored_verified:visits.filter(v=>v.stored?.trusted).length,
    card_changed_visits:visits.filter(v=>v.error_code==="card_changed"||
      v.errors?.some(e=>e.endsWith(": card_changed"))).length,
    stable_fleet_companies:stable.length,
    stable_baseline_verified:sum(stable,r=>r.fleet.before.verified_rows),
    stable_candidate_verified:sum(stable,r=>r.fleet.after.verified_rows),
    new_complete_fleets:stable.filter(r=>r.fleet.before.status==="partial"&&r.fleet.after.status==="complete").length,
    lost_categories:sum(fleet,r=>r.fleet.lost_categories.length),
    changed_categories:sum(fleet,r=>r.fleet.changed_categories.length),
    missing_requested_fields:sum(paired,r=>r.missing.length),
    changed_financial_fields:sum(paired,r=>r.financial_changes.length),
    changed_announced_fleets:fleet.filter(r=>r.fleet.announced_changed).length,
    finance_gaps:visits.filter(v=>["finance","full"].includes(v.task)&&
      (v.revenue_rub==null||v.employees==null)).map(v=>({inn:v.inn,
      revenue_missing:v.revenue_rub==null,employees_missing:v.employees==null})),
    aborted,openai_requests:0
  };
  stats.recovery_acceptance_passed=!aborted&&stats.visited===stats.companies&&
    stats.identities===stats.companies&&stats.stored_verified===stats.companies&&
    !stats.card_changed_visits&&!stats.lost_categories&&!stats.changed_categories&&
    !stats.missing_requested_fields&&!stats.changed_financial_fields&&!stats.changed_announced_fleets;
  atomic("report.json",{stats,visits,paired,baseline_revision:BASELINE_183,
    baseline_185_revision:BASELINE_185,candidate_revision:CANDIDATE});
  log("TARGETED_SUMMARY",stats);
  if(!stats.recovery_acceptance_passed)process.exitCode=2;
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
  const known=stored(result.direct_buyers[0]);
  const lost=compareTarget({inn:sample[0].inn,task:"full",baseline:known},{
    ...known,phones:0,fleet:null,fleet_groups:[],partial_announced:null,partial_groups:[]
  });
  need(lost.missing.includes("phones")&&lost.fleet.lost_categories.length===1&&
    lost.fleet.announced_changed,"REGRESSION_GATE_CONTRACT_FAILED");
  log("ACCEPTANCE_SELFTEST_OK",{stage_attempts:2,recovery_gate:true});
}
try{
  if(mode==="selftest")await selftest();
  else if(mode==="plan_check"){
    const plan=validatePlan(JSON.parse(fs.readFileSync(path.join(dir,"plan.json"),"utf8")));
    const p=policy();
    for(const key of Object.keys(plan.policy))need(p[key]===plan.policy[key],"PRODUCTION_POLICY_CHANGED");
    log("TARGETED_PLAN_OK",{companies:plan.selected.length,candidate:CANDIDATE,
      tasks:plan.selected.map(e=>({inn:e.inn,task:e.task}))});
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
