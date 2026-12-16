// One completed Ryazan sweep, public evidence only. No private Saby session,
// writes to the registry, workbook import, result mutation or job creation.
// Run as the service user with journal messages on stdin.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {createInterface} from "node:readline";
import {freshGirBoNames} from "../src/sabyGirBoNames.js";
import {createGirBoLookup} from "../src/girBoLookup.js";
import {pathToFileURL} from "node:url";
import {chromium} from "playwright";
import {reviewLedger,reviewTimings} from "./saby-review-coverage.mjs";
import {openSabyCompanyRegistry,sabyRegistryAccount,sabyRegistryPath} from "../src/sabyCompanyRegistry.js";
import {sabyOfficialBulkOwner} from "../src/sabyOfficialBulkOwner.js";
import {eligibleRegistrationHint} from "../src/sabyRegistrationHint.js";
import {sameSabyExplicitLegalForm} from "../src/sabyOfficialHeadMatch.js";
import {normalizedSabyNativeNames} from "../src/sabyNativeRegisteredNames.js";
import {sabyPublicProfileRoute,canonicalSabyPublicRoute} from "../src/sabyPublicRegisteredIdentity.js";
import {independentRegistryRoute,registryTransportCode,
  compareIndependentRegistryAlias,sameRegisteredName} from "../src/sabyIndependentNameBridge.js";

const sha=x=>createHash("sha256").update(x).digest("hex");
const check=(v,code)=>{if(!v)throw Error("EVIDENCE_"+code);};
const uuid=x=>typeof x==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const pinned="8635d3f8941eecbc4eed89e9e50d795d1180bdd39a452aac88b53d84e01877d5";
const log=(event,data)=>console.log("EVIDENCE_"+event,JSON.stringify(data));

export function reviewCandidates({rows,companies,tickets,registry}){
  const sources=new Map(),seen=new Set(),plan=[];
  for(const row of rows){
    const inn=String(row["ИНН"]??"").trim();
    if(/^\d{10}$/.test(inn))sources.set(inn,sources.has(inn)?null:row);
  }
  function add(inn,owner){
    const row=sources.get(inn);
    check(row&&!seen.has(inn),"AMBIGUOUS");
    seen.add(inn);
    const name=row["Организация"],report=sabyOfficialBulkOwner(row);
    const candidate=registry.registrationHint(inn);
    if(report&&owner&&(owner.kpp!==report.kpp||!sameSabyExplicitLegalForm(name,owner.name)))return;
    const hint=report||(candidate&&eligibleRegistrationHint({row,inn,kpp:owner?.kpp??candidate.kpp,
      title:owner?.name??candidate.name,candidate}));
    if(!hint)return;
    const {kpp,ogrn}=hint;
    const catalog=candidate?.kpp===kpp&&candidate?.ogrn===ogrn?candidate.name:null;
    plan.push({row,candidate,kind:owner?"excel":"name",inn,kpp,ogrn,name,title:owner?owner.name:catalog,
      annual:!!report,prior:report?.registered_names});
  }
  for(const t of tickets)if(t.state==="fallback"){
    check(t.reason==="parse_failed"&&!t.owner.registered_alias,"UNEXPECTED_RECEIPT");
    add(t.owner.inn,t.owner);
  }
  for(const inn of companies)add(inn,null);
  plan.sort((a,b)=>a.kind.localeCompare(b.kind)||a.inn.localeCompare(b.inn));
  return plan;
}
export function checkRoster(plan){
  const tuples=plan.map(x=>[x.kind,x.inn,x.kpp,x.ogrn,x.annual]);
  check(plan.length===57&&new Set(plan.map(x=>x.ogrn)).size===57&&
    sha(JSON.stringify(tuples))===pinned,"ROSTER_CHANGED");
}

// A catalog caption is never evidence of a private title. A historical
// ticket is not a new verification of a card or of the missing XLSX bytes.
export function classifyRecord(x,r){
  if(!r)return "no_requisites";
  const {inn,kpp,ogrn,name,title,prior}=x;
  if(r.inn!==inn||r.kpp!==kpp||r.ogrn!==ogrn)return "id_conflict";
  const {full_name:full,short_name:short}=r;
  if(!sameSabyExplicitLegalForm(full,short)||!sameSabyExplicitLegalForm(name,full))
    return "form_conflict";
  if(![full,short].some(n=>sameRegisteredName(n,name)))return "source_differs";
  if(prior&&(!sameRegisteredName(prior.full_name,full)||!sameRegisteredName(prior.short_name,short)))
    return "annual_conflict";
  if(!normalizedSabyNativeNames({name,registered_alias:{method:"registered_independent_private_requisites",
    full_name:full,visible_name:short}}))return "pair_ineligible";
  if(!title)return "source_only";
  const alias=compareIndependentRegistryAlias({expectedInn:inn,expectedKpp:kpp,expectedOgrn:ogrn,
    sourceName:name,sabyShortName:title,sabyPublicTitle:title,record:r});
  if(alias.status!=="verified"||!sameSabyExplicitLegalForm(name,title)||!sameRegisteredName(title,short))
    return x.kind==="excel"?"owner_differs":"catalog_differs";
  if(x.kind==="name")return "catalog_consistent";
  // With the ordinary matcher already agreeing, this registry spelling
  // would not itself explain the historical workbook rejection.
  return sameRegisteredName(full,short)?"owner_same_spelling":"owner_distinct_pair";
}

export function publicRouteStatus(url,status,location){
  if([401,403,429].includes(status))return "access_limited";
  if(status===200)return "http_200";
  if(status===404)return "not_found";
  if(status<300||status>=400||!location)return "other_http";
  try{
    const u=new URL(location,url),expected=new URL(url);
    const [inn,kpp]=expected.pathname.split("/").pop().split("-");
    if(canonicalSabyPublicRoute(u.href,inn,kpp))return "canonical_redirect";
    if(u.protocol!=="https:"||u.port||u.username||u.password)return "other_redirect";
    if(u.hostname==="saby.ru"&&u.pathname===expected.pathname+"/")return "trailing_slash";
    if(u.hostname==="saby.ru"&&u.pathname==="/profile/"+inn)return "inn_only";
    if(u.hostname==="saby.ru"&&/^\/profile\/\d{10}-\d{9}\/?$/.test(u.pathname))return "changed_pair";
    if(u.hostname==="profile.saby.ru")return "profile_host";
    if(u.hostname==="sbis.ru")return "sbis_host";
    if(u.hostname==="saby.ru")return "other_saby_path";
  }catch{}
  return "other_redirect";
}
const nodeCodes=new Set(["ENOTFOUND","EAI_AGAIN","ECONNRESET","ECONNREFUSED","ETIMEDOUT","EHOSTUNREACH",
  "ENETUNREACH","UND_ERR_CONNECT_TIMEOUT","UND_ERR_SOCKET","CERT_HAS_EXPIRED","UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY","ERR_TLS_CERT_ALTNAME_INVALID","EPROTO","ERR_SSL_WRONG_VERSION_NUMBER"]);
const briefCode=value=>nodeCodes.has(value)?value:"unknown";
export async function nodeStatus(url,request=fetch){
  try{
    const r=await request(url,{method:"GET",credentials:"omit",redirect:"manual",signal:AbortSignal.timeout(8000)});
    await r.body?.cancel().catch(()=>{});
    return {http:r.status};
  }catch(e){return {error:e?.name==="TimeoutError"?"timeout":briefCode(e?.cause?.code)};}
}

// Inspect a single exact route with an ephemeral profile. Report only
// first-party status, transport class and route family, never the URL.
export async function browserStatus(browser,x,site){
  const saby=site==="saby";
  const url=saby?sabyPublicProfileRoute(x.inn,x.kpp):independentRegistryRoute(x.ogrn);
  check(url&&["saby","tbank"].includes(site),"SITE");
  let ctx,phase="context",nav="none",status=null,denied=false,blocked=false;
  const classify=u=>saby?publicRouteStatus(url,302,u):"other_redirect";
  try{
    ctx=await browser.newContext({acceptDownloads:false,serviceWorkers:"block",locale:"ru-RU"});
    phase="route";
    await ctx.route("**/*",route=>{
      const r=route.request();
      if(r.isNavigationRequest()){
        if(!blocked&&r.method()==="GET"&&r.url()===url&&!r.redirectedFrom()){
          blocked=true;
          return route.continue();
        }
        try{if(r.frame()===page.mainFrame())nav=classify(r.url());}catch{}
        return route.abort();
      }
      let allowed=false;
      try{
        const u=new URL(r.url());
        allowed=r.method()==="GET"&&u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&
          ["script","stylesheet","xhr","fetch"].includes(r.resourceType())&&
          (saby?/(^|\.)saby\.ru$/.test(u.hostname):/(^|\.)(tbank\.ru|tinkoff\.ru|tbankcdn\.ru)$/.test(u.hostname));
      }catch{}
      return allowed?route.continue():route.abort();
    });
    phase="page";
    const page=await ctx.newPage();
    page.on("popup",p=>p.close().catch(()=>{}));
    page.on("response",r=>{
      try{if(!r.request().isNavigationRequest()||r.frame()!==page.mainFrame())return;}catch{return;}
      if(status===null)status=r.status();
      if([401,403,429].includes(r.status()))denied=true;
      if(r.url()!==url)nav=classify(r.url());
    });
    phase="navigate";
    const r=await page.goto(url,{waitUntil:saby?"domcontentloaded":"commit",timeout:10000});
    status??=r?.status();
    if([401,403,429].includes(status))denied=true;
    phase="document";
    if(!denied&&saby&&status===200)await page.waitForTimeout(1200);
    if(page.url()!==url)nav=classify(page.url());
    if(status===200&&nav==="none"&&!denied){
      const challenge=await page.evaluate(()=>/подтвердите,? что вы (?:не робот|человек)|captcha|доступ ограничен|слишком много запросов/iu
        .test(String(document.body?.innerText||"").slice(0,20000)));
      if(challenge===true)denied=true;
    }
    return {phase,http:status,redirect:nav,limited:denied};
  }catch(e){
    return {phase,http:status,redirect:nav,limited:denied,error:registryTransportCode(e)};
  }finally{await ctx?.close().catch(()=>{});}
}

async function diagnose(plan,idle){
  const env=Object.fromEntries(["HOME","PATH","LANG","TMPDIR"].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
  let browser;
  try{
    await idle();
    try{browser=await chromium.launch({headless:true,env,timeout:30000});}
    catch{log("BROWSER",{unavailable:true});return;}
    const tb=await browserStatus(browser,plan[0],"tbank");
    log("TBANK_CHROMIUM",tb);
    if(tb.phase==="navigate"&&tb.error&&tb.http===null&&!tb.limited&&tb.redirect==="none"){
      await idle();
      log("TBANK_NODE",await nodeStatus(independentRegistryRoute(plan[0].ogrn)));
    }
    await idle();
    log("SABY_CHROMIUM",await browserStatus(browser,plan[13],"saby"));
  }finally{await browser?.close().catch(()=>{});}
}

// Public comparison only, independent of Chromium. Do not retry blocked
// endpoints or persist titles. Slot numbers use the prior immutable roster.
export async function measureOfficial(plan,{idle,lookup,read=freshGirBoNames,emit=log}){
  const groups={excel:{},name:{}};
  let checked=0,pairs=0,stop=null;
  for(const [index,x] of plan.entries()){
    await idle();
    const result=await read({...x,lookup});
    if(!result.ok&&(/^(GIRBO_|JOB_CANCELLED)/.test(result.reason)||result.reason==="lookup_failed")){
      stop=result.reason;break;
    }
    if(result.ok)pairs++;
    const key=result.ok?classifyRecord(x,result.record):result.reason;
    (groups[x.kind][key]??=[]).push(index+1);
    checked++;
    if(checked%15===0)emit("PROGRESS",{checked,pairs});
  }
  return {groups,checked,pairs,remaining:plan.length-checked,stop,
    owner_pairs:groups.excel.owner_distinct_pair?.length??0,
    catalog_pairs:groups.name.catalog_consistent?.length??0};
}

export async function observe(job,env=process.env,request=fetch){
  check(uuid(job)&&env.API_ACCESS_TOKEN?.trim()&&env.SABY_LOGIN?.trim(),"CONFIG");
  async function get(s){
    const r=await request("http://127.0.0.1:10000/api/jobs"+s,{method:"GET",redirect:"error",
      signal:AbortSignal.timeout(25000),headers:{Authorization:"Bearer "+env.API_ACCESS_TOKEN.trim()}});
    check(r.ok,"LOCAL_API");
    return r.json();
  }
  const idle=async()=>{
    const {jobs,queue}=await get(""),j=jobs[0];
    check(queue.active===0&&queue.pending===0&&j?.id===job&&j.region==="Рязанская область"&&
      j.mode==="saby_only"&&j.state==="completed"&&jobs.every(x=>["completed","cancelled","canceled","failed"].includes(x.state)&&
      !(x.createdAt>j.createdAt)),"BUSY_OR_NEWER_JOB");
  };
  await idle();
  const cp=await get("/"+job+"/checkpoint"),s=cp.saby_pass_state,root=cp.saby_continuation_root_job_id;
  check(cp.source_mode==="saby"&&cp.phase==="completed"&&cp.saby_stats?.fullSweepCompleted===true&&
    !cp.saby_stats.xlsxBlocked&&!cp.saby_stats.circuitOpen&&uuid(s?.xlsx_pipeline_id)&&
    uuid(root)&&root===env.SABY_STAGE12_WHOLE_REGION_SOURCE_JOB_ID&&root===cp.saby_whole_region_run?.root_source_id&&
    uuid(cp.saby_continuation_source_job_id)&&!Object.keys(s.xlsx_owner_deferrals||{}).length&&
    s.attempted.length===604&&new Set(s.attempted).size===604&&s.planned_inns.length===413&&
    new Set(s.planned_inns).size===413&&s.attempted.filter(k=>k.startsWith("full:")).length===345&&
    s.attempted.filter(k=>k.startsWith("retry:")).length===259,"SCOPE");
  const account=sabyRegistryAccount(env.SABY_LOGIN);
  const dir=path.resolve(env.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports",account,"sweep-"+s.xlsx_pipeline_id);
  const ledger=path.join(dir,"ledger.json");
  check(fs.lstatSync(ledger).isFile()&&fs.statSync(ledger).size<64*1024*1024,"LEDGER");
  const bytes=fs.readFileSync(ledger);
  const digest=sha(JSON.stringify([root,cp.saby_continuation_source_job_id,s,cp.final_result])+sha(bytes));
  return {cp,account,dir,digest,idle,tickets:JSON.parse(bytes).items};
}

async function main(){
  const job=process.argv[2];
  const before=await observe(job);
  const {cp,account,dir,tickets,idle}=before;
  const {timing,companies}=await reviewTimings(createInterface({input:process.stdin,crlfDelay:Infinity}),
    [cp.saby_continuation_source_job_id,job],cp.saby_pass_state.attempted);
  check(timing.complete&&timing.visits===604&&timing.repeat_name_reviews===96&&companies.length===88,"JOURNAL");
  let plan;
  const registry=openSabyCompanyRegistry({filename:sabyRegistryPath(process.env),account,readOnly:true});
  try{
    const a=reviewLedger({dir,cp,registry,companies});
    check(a.orders===135&&a.parsed===117&&a.rejected===18&&a.xlsx_name_rejections.total===18,"COUNTS");
    const rows=["direct_buyers","intermediaries","leasing"].flatMap(k=>cp.final_result[k]);
    plan=reviewCandidates({rows,companies,tickets,registry});
    checkRoster(plan);
  }finally{registry.close();}
  check((await observe(job)).digest===before.digest,"CHANGED_BEFORE");
  log("PLAN",{excel:13,name:44,private_cards:0});
  try{
    await diagnose(plan,idle);
    const lookup=createGirBoLookup({maxRequests:plan.length*2,maxDurationMs:600000,
      metric:(_,m)=>log("FNS_HTTP",{step:m.stage,status:m.http_status??null,reason:m.reason,
        ...(m.transport_code?{error:briefCode(m.transport_code)}:{})})});
    const {groups,...totals}=await measureOfficial(plan,{idle,lookup});
    log("EXCEL",groups.excel);
    log("NAMES",groups.name);
    log("RESULT",{...totals,source:"gir_bo",requests:lookup.requests,new_orders:0});
  }finally{
    check((await observe(job)).digest===before.digest,"CHANGED_AFTER");
    log("PRESERVED",{cursor:true,result:true,ledger:true});
  }
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
  main().catch(e=>{console.error(/^EVIDENCE_[A-Z_]+$/.test(e?.message)?e.message:"EVIDENCE_FAILED");process.exitCode=1;});
