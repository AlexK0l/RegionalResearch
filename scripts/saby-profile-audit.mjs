// Read-only follow-up for a completed run. The only external browser
// navigation here is to an observed INN+KPP at Saby, without login.
// The review never opens account history or a private contractor card.
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {createInterface} from "node:readline";
import {setTimeout as delay} from "node:timers/promises";
import {readSabyPublicProfile} from "../src/sabyPublicRegisteredIdentity.js";
import {sabyRegistryAccount,openSabyCompanyRegistry,sabyRegistryPath} from "../src/sabyCompanyRegistry.js";
import {sameRegisteredName} from "../src/sabyRegisteredName.js";
import {sameSabyExplicitLegalForm} from "../src/sabyOfficialHeadMatch.js";
import {eligibleRegistrationHint} from "../src/sabyRegistrationHint.js";
import {verifiedInnChecksum} from "../src/sabyMissingInnRecovery.js";
import {normalizedOgrn} from "../src/legalIdentity.js";
import {sabyStoredSectionCoverage,sabyStoredVehicleFleet} from "../src/sabyEnrichment.js";
import {compareSabyVerifiedFleetDetail} from "../src/sabyFleetRouteContinuity.js";
import {reviewLedger,reviewTimings} from "./saby-review-coverage.mjs";

const requireTrue=value=>{if(!value)throw Error("SCOPE");};
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const exact=(a,b)=>sameRegisteredName(a,b)&&sameSabyExplicitLegalForm(a,b);
const count=(o,k)=>{o[k]=(o[k]??0)+1;};

export function profilePlan({rows,companies,tickets,registry}){
  const sources=new Map(),seen=new Set(),plan=[],skipped={};
  const cards={same_owner:0,with_phone:0,with_email:0,verified_fleet:0};
  for(const row of rows){
    const inn=String(row["ИНН"]||"").trim();
    sources.set(inn,sources.has(inn)?null:row);
  }
  function add(inn,owner){
    const row=sources.get(inn),kind=owner?"xlsx":"names";
    requireTrue(row&&row["ИНН"]===inn&&/^\d{10}$/.test(inn)&&verifiedInnChecksum(inn)&&!seen.has(inn));
    seen.add(inn);
    const saved=row.__evidence?.saby;
    if(owner&&sabyStoredSectionCoverage(row).trusted&&saved.kpp===owner.kpp&&
      compareSabyVerifiedFleetDetail(saved.source_url,owner.source_url).ok){
      cards.same_owner++;
      if(saved.phones?.length)cards.with_phone++;
      if(saved.emails?.length)cards.with_email++;
      if(sabyStoredVehicleFleet(row))cards.verified_fleet++;
    }
    const candidate=registry.registrationHint(inn);
    if(!candidate){count(skipped,kind+"_missing_catalog");return;}
    const {kpp,ogrn}=candidate,title=owner?.name??candidate.name;
    const name=String(row["Организация"]||"").trim();
    if(owner&&(owner.inn!==inn||owner.kpp!==kpp||!exact(owner.name,candidate.name))||
      !eligibleRegistrationHint({row,inn,kpp,title,candidate})){
      count(skipped,kind+"_scope_conflict");return;
    }
    plan.push({kind,inn,kpp,ogrn,title,source:owner?title:name});
  }
  for(const ticket of tickets){
    if(ticket.state==="parsed")continue;
    requireTrue(ticket.state==="fallback"&&ticket.reason==="parse_failed"&&
      /^[a-f0-9]{64}$/.test(ticket.receipt_key)&&!ticket.owner.registered_alias);
    add(ticket.owner.inn,ticket.owner);
  }
  for(const inn of companies)add(inn,null);
  return {plan,skipped,cards};
}

const failures=new Set(["public_page_challenge","public_route_untrusted","http_status_not_ok",
  "public_identity_unstable","public_body_empty","requisites_section_not_rendered",
  "registered_name_not_rendered","requisites_unavailable","name_not_matched_to_registered_entity",
  "ambiguous_requisites","inn_kpp_conflict","legal_form_conflict","public_page_unavailable"]);
export function profileOutcome(target,record){
  if(record.status!=="verified")return failures.has(record.reason)?record.reason:"unavailable";
  if(record.official_inn!==target.inn||record.official_kpp!==target.kpp||
    !record.official_ogrn||record.official_ogrn!==target.ogrn||
    normalizedOgrn(target.ogrn)!==target.ogrn)return "registration_unconfirmed";
  const {public_short_name:short,official_name:full}=record;
  if(!short||!full||!sameSabyExplicitLegalForm(full,short)||
     [short,full].some(s=>/[\/;\r\n]|филиал|представительств|обособленн|подразделени/iu.test(s)))
    return "pair_unconfirmed";
  if(!exact(short,target.title)||![short,full].some(s=>exact(s,target.source)))return "caption_conflict";
  return exact(short,full)?"same_caption":"distinct_captions";
}

export async function inspectProfiles(plan,{check,read,wait=delay}){
  requireTrue(plan.length<=110&&new Set(plan.map(x=>x.inn)).size===plan.length);
  const out={names:{},xlsx:{},checked:0,remaining:plan.length,confirmed:0,stop:null,new_orders:0};
  let failuresInARow=0;
  for(const item of plan){
    requireTrue(["xlsx","names"].includes(item.kind));
    if(out.checked)await wait(1000);
    await check();
    const record=await read(item),status=record.diagnostic?.http_status;
    const code=profileOutcome(item,record);
    count(out[item.kind],code);
    out.checked++;out.remaining--;
    if(["distinct_captions","same_caption"].includes(code))out.confirmed++;
    if([401,403,429].includes(status)||code==="public_page_challenge"){out.stop="access_limited";break;}
    if(["public_route_untrusted","public_page_unavailable","public_body_empty","unavailable",
      "http_status_not_ok","requisites_section_not_rendered","registered_name_not_rendered","requisites_unavailable"].includes(code)){
      if(++failuresInARow>=3){out.stop="repeated_unavailable";break;}
    }else failuresInARow=0;
  }
  await check();
  return out;
}

async function main(){
  const job=process.argv[2],env=process.env;
  requireTrue(uuid(job)&&env.API_ACCESS_TOKEN?.trim()&&env.SABY_LOGIN?.trim());
  const get=async s=>{
    const response=await fetch("http://127.0.0.1:10000/api/jobs"+s,{redirect:"error",signal:AbortSignal.timeout(25000),
      headers:{Authorization:"Bearer "+env.API_ACCESS_TOKEN.trim()}});
    requireTrue(response.ok);
    return response.json();
  };
  const check=async()=>{
    const {queue,jobs}=await get("");
    requireTrue(!queue.active&&!queue.pending&&jobs[0]?.id===job&&jobs[0].state==="completed"&&
      jobs[0].mode==="saby_only"&&jobs.every(j=>["completed","failed","cancelled","canceled"].includes(j.state)));
  };
  await check();
  const cp=await get("/"+job+"/checkpoint"),s=cp.saby_pass_state,root=cp.saby_continuation_root_job_id;
  requireTrue(cp.phase==="completed"&&cp.source_mode==="saby"&&cp.saby_stats?.fullSweepCompleted===true&&
    !cp.saby_stats.xlsxBlocked&&uuid(s.xlsx_pipeline_id)&&uuid(root)&&root===env.SABY_STAGE12_WHOLE_REGION_SOURCE_JOB_ID&&
    root===cp.saby_whole_region_run?.root_source_id&&uuid(cp.saby_continuation_source_job_id));
  const account=sabyRegistryAccount(env.SABY_LOGIN);
  const dir=path.resolve(env.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports",account,"sweep-"+s.xlsx_pipeline_id);
  const {timing,companies}=await reviewTimings(createInterface({input:process.stdin,crlfDelay:Infinity}),
    [cp.saby_continuation_source_job_id,job],s.attempted);
  const registry=openSabyCompanyRegistry({filename:sabyRegistryPath(env),account,readOnly:true});
  let batch;
  try{
    const audit=reviewLedger({dir,cp,registry,companies});
    requireTrue(audit.xlsx_name_rejections.total===audit.rejected&&audit.new_saves===0);
    const rows=["direct_buyers","intermediaries","leasing"].flatMap(k=>cp.final_result[k]);
    const tickets=JSON.parse(fs.readFileSync(path.join(dir,"ledger.json"),"utf8")).items;
    batch=profilePlan({rows,companies,tickets,registry});
    console.log("SABY_PROFILE_PLAN",JSON.stringify({journal_complete:timing.complete,cards:batch.cards,
      eligible:batch.plan.length,skipped:batch.skipped}));
  }finally{registry.close();}
  if(process.argv[3]!=="--check-saby"||!batch.plan.length)return;
  const {chromium}=await import("playwright");
  const browser=await chromium.launch({headless:true,
    env:Object.fromEntries(["PATH","HOME","TMPDIR","LANG","XDG_CACHE_HOME"].filter(k=>env[k]).map(k=>[k,env[k]]))});
  try{
    const result=await inspectProfiles(batch.plan,{check,
      read:x=>readSabyPublicProfile(browser,x.inn,x.kpp,x.source,{timeoutMs:8000})});
    console.log("SABY_PROFILE_RESULT",JSON.stringify(result));
  }finally{await browser.close();}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
  main().catch(()=>{console.error("SABY_PROFILE_CHECK_STOP");process.exitCode=1;});
