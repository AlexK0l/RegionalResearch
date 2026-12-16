// One completed Ryazan sweep, public evidence only. No private Saby session,
// writes to the registry, workbook import, result mutation or job creation.
// Run the shell companion as the service user, with journal messages on stdin.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {createInterface} from "node:readline";
import {setTimeout as delay} from "node:timers/promises";
import {pathToFileURL} from "node:url";
import {chromium} from "playwright";
import {reviewLedger,reviewTimings} from "./saby-review-coverage.mjs";
import {openSabyCompanyRegistry,sabyRegistryAccount,sabyRegistryPath} from "../src/sabyCompanyRegistry.js";
import {sabyOfficialBulkOwner} from "../src/sabyOfficialBulkOwner.js";
import {eligibleRegistrationHint} from "../src/sabyRegistrationHint.js";
import {sameSabyExplicitLegalForm} from "../src/sabyOfficialHeadMatch.js";
import {normalizedSabyNativeNames} from "../src/sabyNativeRegisteredNames.js";
import {sabyPublicProfileRoute,canonicalSabyPublicRoute} from "../src/sabyPublicRegisteredIdentity.js";
import {independentRegistryRoute,canonicalIndependentRegistryRoute,extractIndependentRegistryIdentity,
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
    plan.push({kind:owner?"excel":"name",inn,kpp,ogrn,name,title:owner?owner.name:catalog,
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
export async function inspectPublicRoute(x,request=fetch){
  const url=sabyPublicProfileRoute(x.inn,x.kpp);
  check(url&&/^\d{10}$/.test(x.inn),"PUBLIC_URL");
  try{
    // Observe the first response only. Do not follow a login, changed
    // branch or an untrusted destination. No authentication or cookies.
    const r=await request(url,{method:"GET",redirect:"manual",credentials:"omit",signal:AbortSignal.timeout(8000)});
    await r.body?.cancel().catch(()=>{});
    return publicRouteStatus(url,r.status,r.headers.get("location"));
  }catch{return "unreachable";}
}

export function allowedPublicRequest(request,target){
  if(request.method()!=="GET")return false;
  if(request.isNavigationRequest())return request.url()===target&&!request.redirectedFrom();
  if(!["script","stylesheet","xhr","fetch"].includes(request.resourceType()))return false;
  try{
    const u=new URL(request.url());
    return u.protocol==="https:"&&!u.port&&!u.username&&!u.password&&
      /(^|\.)(tbank\.ru|tinkoff\.ru|tbankcdn\.ru)$/.test(u.hostname);
  }catch{return false;}
}

export async function probeRecord(browser,x){
  const url=independentRegistryRoute(x.ogrn);
  check(url,"LOOKUP_URL");
  const ctx=await browser.newContext({acceptDownloads:false,serviceWorkers:"block",locale:"ru-RU"});
  let reason="navigation_failed";
  try{
    await ctx.route("**/*",route=>allowedPublicRequest(route.request(),url)?route.continue():route.abort());
    const page=await ctx.newPage();
    page.on("popup",p=>p.close().catch(()=>{}));
    const response=await page.goto(url,{waitUntil:"commit",timeout:8000});
    const status=response?.status();
    if([401,403,429].includes(status))return "access_limited";
    if(!canonicalIndependentRegistryRoute(page.url(),x.ogrn)||response?.request().redirectedFrom())
      return "unexpected_route";
    if(status!==200)return status===404?"not_found":"http_error";
    reason="read_failed";
    let last="empty_page";
    for(let i=0;i<4;i++){
      if(i)await page.waitForTimeout(650);
      const text=await page.evaluate(()=>String(document.body?.innerText||"").slice(0,120000));
      if(!canonicalIndependentRegistryRoute(page.url(),x.ogrn))return "unexpected_route";
      if(/подтвердите,? что вы (?:не робот|человек)|captcha|доступ ограничен|слишком много запросов/iu.test(text))
        return "access_limited";
      const r=extractIndependentRegistryIdentity(text);
      if(r)return classifyRecord(x,r);
      if(text.trim())last=/Реквизиты/u.test(text)?"no_unique_record":"no_panel";
    }
    return last;
  }catch{return reason;}
  finally{await ctx.close();}
}

export async function measure(plan,{idle,probe,publicRoute,wait=delay,emit=log}){
  const groups={excel:{},name:{}},routes={};
  let done=0,streak=0,stop=null;
  const add=(g,key,id)=>(g[key]??=[]).push(id);
  for(const [index,x] of plan.entries()){
    await idle();
    if(index)await wait(1200);
    const key=await probe(x);
    add(groups[x.kind],key,index+1);
    done++;
    if(done%10===0)emit("PROGRESS",{done});
    if(key==="access_limited"){stop=key;break;}
    streak=["navigation_failed","read_failed","http_error","empty_page","unexpected_route","no_panel"]
      .includes(key)?streak+1:0;
    if(streak===3){stop="repeated_unavailable";break;}
  }
  // Sample the unrelated public-route problem, not the authenticated
  // account. Stop that sample immediately on a restriction or outage.
  for(const [index,x] of plan.entries()){
    if(x.kind!=="name")continue;
    await idle();
    await wait(1200);
    const key=await publicRoute(x);
    add(routes,key,index+1);
    if(["access_limited","unreachable"].includes(key)||Object.values(routes).flat().length===3)break;
  }
  return {groups,routes,done,remaining:plan.length-done,stop};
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
  let browser;
  try{
    // Never pass the site's secrets, systemd environment, profile or
    // credential store to the new, ephemeral browser.
    const env=Object.fromEntries(["HOME","PATH","LANG","TMPDIR"].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
    try{browser=await chromium.launch({headless:true,env,timeout:30000});}
    catch{throw Error("EVIDENCE_BROWSER");}
    const result=await measure(plan,{idle,probe:x=>probeRecord(browser,x),publicRoute:inspectPublicRoute});
    log("EXCEL",result.groups.excel);
    log("NAMES",result.groups.name);
    log("PUBLIC_HTTP",result.routes);
    log("RESULT",{checked:result.done,remaining:result.remaining,stop:result.stop,new_orders:0});
  }finally{
    await browser?.close().catch(()=>{});
    check((await observe(job)).digest===before.digest,"CHANGED_AFTER");
    log("PRESERVED",{cursor:true,result:true,ledger:true});
  }
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
  main().catch(e=>{console.error(/^EVIDENCE_[A-Z_]+$/.test(e?.message)?e.message:"EVIDENCE_FAILED");process.exitCode=1;});
