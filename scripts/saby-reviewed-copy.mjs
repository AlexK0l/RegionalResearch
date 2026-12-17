// Saby-only recovery for the completed Ryazan run. No queue writes, profile
// login, contractor downloads, Save, or mutation of the application result.
import fs from "node:fs";
import path from "node:path";
import {createHash,randomUUID} from "node:crypto";
import {pathToFileURL} from "node:url";
import {createInterface} from "node:readline";
import XLSX from "xlsx";
import {reviewLedger,reviewTimings} from "./saby-review-coverage.mjs";
import {profilePlan,inspectProfiles,profileOutcome} from "./saby-profile-audit.mjs";
import {readSabyPublicProfile,sabyPublicProfileRoute} from "../src/sabyPublicRegisteredIdentity.js";
import {openSabyCompanyRegistry,sabyRegistryAccount,sabyRegistryPath} from "../src/sabyCompanyRegistry.js";
import {sabyRegistryBulkPolicy,planSabyRegistryBulkFields,applySabyRegistryBulkPlan} from "../src/sabyCompanyRegistryBulk.js";
import {storedSabyBulkEvidence} from "../src/sabyCompanyRegistryBulkEvidence.js";
import {createSabyStage12PhoneClaims} from "../src/sabyStage12PhoneClaims.js";
import {eligibleRegistrationHint} from "../src/sabyRegistrationHint.js";
import {sameRegisteredName} from "../src/sabyRegisteredName.js";
import {sameSabyExplicitLegalForm} from "../src/sabyOfficialHeadMatch.js";
import {sameSabyIpFullName} from "../src/sabyIpOwner.js";
import {numberedLegalNameConflict} from "../src/legalIdentity.js";
import {sabyStoredSectionCoverage,sabyStoredVehicleFleet} from "../src/sabyEnrichment.js";
import {compareSabyVerifiedFleetDetail} from "../src/sabyFleetRouteContinuity.js";
import {companyEmailCell,parseEmailEntries} from "../src/emailContact.js";
import {parsePhoneEntries} from "../src/phoneExport.js";
import {buildReferenceWorkbookBuffer} from "../src/referenceWorkbookExport.js";

const job="02c6905f-33c9-4473-a68a-1d35ed426904",parent="4bbaf71d-e413-4a15-9512-2ca6cb68ded4";
const pipeline="82bc3dce-5c89-4528-8a3a-afa2a7b00c01",root="7f153671-0d9a-4ed0-acdf-30a79753d31c";
const keys={direct_buyers:"Прямые покупатели",intermediaries:"Посредники",leasing:"Лизинг"};
const all=result=>Object.keys(keys).flatMap(k=>result[k]);
const fields=["Телефон","Электронная почта","Численность"];
const blank=x=>x==null||typeof x==="string"&&!x.trim();
const same=(a,b)=>sameRegisteredName(a,b)&&sameSabyExplicitLegalForm(a,b);
const sha=x=>createHash("sha256").update(x).digest("hex");
const digest=x=>sha(JSON.stringify(x));
const need=(ok,code)=>{if(!ok)throw Error("COPY_"+code);};
const log=(k,v)=>console.log("COPY_"+k,JSON.stringify(v));
const inc=(o,k)=>{o[k]=(o[k]||0)+1;};

// A plan is just a preview; it conveys no proof. Only Saby's exact
// registered captions can link a research name to a catalog caption.
function preview(row,t,registry,policy,claims,now){
  const skip=reason=>({reason});
  const {inn,kpp,ogrn,title}=t,c=registry.registrationHint(inn);
  if(!row||row.__evidence?.saby_profile_review||row.__evidence?.saby_registry_bulk)return skip("already_enriched");
  if(!eligibleRegistrationHint({row,inn,kpp,title,candidate:c})||c.ogrn!==ogrn||!same(c.name,title)||
     !same(t.source,row["Организация"])||!sameSabyExplicitLegalForm(t.source,title))return skip("identity_conflict");
  // A read-only catalog projection. The original CRM name and identifiers
  // are never replaced, including in the output.
  const projected={...row,"Организация":c.name,"КПП":c.kpp,"ОГРН":c.ogrn};
  const p=planSabyRegistryBulkFields({row:projected,registry,phoneOwners:claims,policy,now});
  if(p.disposition!=="apply")return skip(p.disposition);
  if(p.inn!==inn||p.kpp!==kpp||!p.sources.some(s=>s.payload_hash===c.payload_hash))return skip("source_mismatch");
  for(const s of p.sources){
    const body=registry.observation({sourceId:s.id,payloadHash:s.payload_hash});
    if(!body||body.inn!==inn||body.kpp!==kpp||body.ogrn!==ogrn||body.name!==c.name||
       String(body.raw?.["Код филиала"]||"").trim())return skip("source_mismatch");
  }
  if(!blank(row["Телефон"]))p.phones=[];
  if(!blank(row["Электронная почта"])||companyEmailCell(row))p.emails=[];
  if(!blank(row["Численность"])||p.employees===0||p.employees>10000000)p.employees=null;
  if(!p.phones.length&&!p.emails.length&&p.employees===null)return skip("no_empty_fields");
  return {p,c};
}

export function assertPreserved(source,output,changes){
  const restored=structuredClone(output),m=new Map(changes.map(x=>[x.inn,x]));
  need(m.size===changes.length,"DUPLICATE");
  for(const k of Object.keys(keys)){
    need(source[k].length===restored[k].length,"COUNT");
    for(const [i,row] of restored[k].entries()){
      const old=source[k][i],entry=m.get(old["ИНН"]);
      if(!entry)continue;
      need(entry.fields.length&&row.__evidence?.saby_profile_review&&storedSabyBulkEvidence(row)&&
        !Object.hasOwn(old.__evidence||{},"saby_profile_review")&&!Object.hasOwn(old.__evidence||{},"saby_registry_bulk"),"PROOF");
      for(const field of entry.fields){
        need(fields.includes(field)&&blank(old[field])&&!blank(row[field]),"OVERWRITE");
        if(Object.hasOwn(old,field))row[field]=old[field];else delete row[field];
      }
      delete row.__evidence.saby_profile_review;
      delete row.__evidence.saby_registry_bulk;
      if(!Object.hasOwn(old,"__evidence"))delete row.__evidence;
      m.delete(old["ИНН"]);
    }
  }
  need(!m.size&&digest(restored)===digest(source),"PRIOR_DATA_CHANGED");
}

export async function makeCopy({source,targets,registry,policy,check,read,wait,now=Date.now,progress=()=>{}}){
  const original=digest(source),output=structuredClone(source),rows=all(output);
  const claims=new Map(),mailOwners=new Map(),byInn=new Map(),work=[],changes=[],reviews=[];
  createSabyStage12PhoneClaims({result:output,owners:claims});
  const claim=(key,inn)=>{
    if(!mailOwners.has(key))mailOwners.set(key,new Set());
    mailOwners.get(key).add(inn);
  };
  for(const r of rows){
    const inn=r["ИНН"];
    byInn.set(inn,byInn.has(inn)?null:r);
    for(const e of parseEmailEntries(companyEmailCell(r)))claim(e,inn);
  }
  need(policy&&new Set(targets.map(t=>t.inn)).size===targets.length,"INPUT");
  const skips={},proofs=new Map();
  for(const t of targets){
    const row=byInn.get(t.inn);
    need(row&&["names","xlsx"].includes(t.kind),"ROSTER");
    const {p,reason,c}=preview(row,t,registry,policy,claims,now());
    if(!p){inc(skips,reason);reviews.push({inn:t.inn,kind:t.kind,status:reason});continue;}
    for(const e of p.emails)claim(e,t.inn);
    work.push({t,p,c});
  }
  const plan=work.filter(({p,t})=>{
    p.emails=p.emails.filter(e=>mailOwners.get(e).size===1);
    if(p.phones.length||p.emails.length||p.employees!==null)return true;
    inc(skips,"shared_email");reviews.push({inn:t.inn,kind:t.kind,status:"shared_email"});return false;
  });
  progress({scheduled:plan.length,skips});
  const checked=await inspectProfiles(plan.map(x=>x.t),{check,wait,read:async t=>{
    const record=await read(t);
    const status=profileOutcome(t,record);
    const review={inn:t.inn,kind:t.kind,status};
    reviews.push(review);
    if(["distinct_captions","same_caption"].includes(status)&&
       !numberedLegalNameConflict(record.official_name,record.public_short_name)){
      const proof={provider:"saby",inn:t.inn,kpp:t.kpp,ogrn:t.ogrn,url:sabyPublicProfileRoute(t.inn,t.kpp),
        full_name:record.official_name,short_name:record.public_short_name,observed_at:new Date(now()).toISOString()};
      proofs.set(t.inn,proof);review.proof=proof;
    }
    const done=reviews.length-Object.values(skips).reduce((a,b)=>a+b,0);
    if(done%5===0||done===plan.length)progress({checked:done,total:plan.length,confirmed:proofs.size});
    return record;
  }});
  const added={phone:0,email:0,employees:0};
  for(const {t,p,c} of plan){
    const proof=proofs.get(t.inn);
    if(!proof)continue;
    const row=byInn.get(t.inn);
    need([proof.full_name,proof.short_name].some(n=>same(n,row["Организация"]))&&
      same(proof.short_name,c.name)&&same(c.name,t.title),"ALIAS");
    // Reject changes in the account catalog or a newly competing claim
    // between the initial local preview and the public Saby confirmation.
    const again=preview(row,t,registry,policy,claims,now());
    need(again.p&&digest(again.c)===digest(c),"CATALOG_CHANGED");
    again.p.emails=again.p.emails.filter(e=>mailOwners.get(e)?.size===1);
    need(digest(again.p)===digest(p),"FIELDS_CHANGED");
    const target={...row,"КПП":t.kpp};
    const applied=applySabyRegistryBulkPlan(target,{...p,name:row["Организация"].trim()});
    need(applied,"APPLICATION");
    const entry={inn:t.inn,kind:t.kind,fields:[]};
    for(const [key,flag,i] of [["phone","phoneAdded",0],["email","emailAdded",1],["employees","employeesAdded",2]]){
      if(!applied[flag])continue;
      const field=fields[i];
      need(blank(row[field])&&!blank(target[field]),"FIELD");
      row[field]=target[field];entry.fields.push(field);added[key]++;
    }
    row.__evidence={...target.__evidence,saby_profile_review:{...proof,catalog_payload_sha256:c.payload_hash}};
    changes.push(entry);
  }
  need(digest(source)===original,"SOURCE");
  assertPreserved(source,output,changes);
  return {output,changes,reviews,summary:{candidates:targets.length,skips,checked,added,changed_rows:changes.length,new_orders:0}};
}

const jsonFile="SAT_Рязанская_область_Saby.json",bookFile="SAT_Рязанская_область_Saby.xlsx";
function verifyWorkbook(bytes,output,changes){
  const wb=XLSX.read(bytes,{type:"buffer",cellFormula:true,cellHTML:false});
  need(wb.SheetNames.length===5,"WORKBOOK");
  const changed=new Map(changes.map(r=>[r.inn,r.fields]));
  for(const [key,name] of Object.entries(keys)){
    const sheet=wb.Sheets[name];
    need(sheet,"SHEET");
    const headers=XLSX.utils.sheet_to_json(sheet,{header:1,range:0,defval:"",blankrows:true})[0];
    const column=h=>headers.indexOf(h);
    for(const [index,row] of output[key].entries()){
      const cell=h=>sheet[XLSX.utils.encode_cell({r:index+1,c:column(h)})];
      need(column("ИНН")>=0&&String(cell("ИНН")?.v??"").trim()===String(row["ИНН"]??"").trim(),"XLSX_ROSTER");
      if(!changed.has(row["ИНН"]))continue;
      for(const field of changed.get(row["ИНН"])){
        const v=cell(field);
        need(column(field)>=0&&v&&!v.f,"XLSX_CELL");
        const norm=field===fields[0]?x=>parsePhoneEntries(x).map(y=>y.phone):
          field===fields[1]?parseEmailEntries:x=>x;
        need(digest(norm(v.v))===digest(norm(row[field])),"XLSX_CONTENT");
      }
      changed.delete(row["ИНН"]);
    }
  }
  need(!changed.size,"XLSX_MISSING");
}
export async function makeFiles(cp,copy,report,render=buildReferenceWorkbookBuffer){
  assertPreserved(cp.final_result,copy.output,copy.changes);
  const bytes=await render(copy.output);
  verifyWorkbook(bytes,copy.output,copy.changes);
  const file=Buffer.from(JSON.stringify({region:"Рязанская область",final_quality_gate:cp.final_quality_gate??null,
    final_result:copy.output,saby_review:{job,original_result_sha256:digest(cp.final_result),summary:copy.summary}},null,2));
  need(digest(JSON.parse(file).final_result)===digest(copy.output),"RESULT_FILE");
  const manifest={...report,job,root,pipeline,summary:copy.summary,changes:copy.changes,reviews:copy.reviews,
    files:{[jsonFile]:sha(file),[bookFile]:sha(bytes)}};
  return {[bookFile]:bytes,[jsonFile]:file,"saby-review.json":Buffer.from(JSON.stringify(manifest,null,2))};
}
function syncDir(dir){
  const fd=fs.openSync(dir,"r");
  try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
}
export function publishFiles(dir,dest,files){
  need(fs.realpathSync(dir)===dir&&!fs.existsSync(dest)&&path.dirname(dest)===dir,"DEST");
  const temp=path.join(dir,".pending-"+randomUUID());
  fs.mkdirSync(temp,{mode:0o700});
  try{
    for(const [name,bytes] of Object.entries(files)){
      need([bookFile,jsonFile,"saby-review.json"].includes(name),"FILE");
      const file=path.join(temp,name);
      fs.writeFileSync(file,bytes,{flag:"wx",mode:0o600,flush:true});
      need(sha(fs.readFileSync(file))===sha(bytes),"WRITE_VERIFY");
    }
    syncDir(temp);fs.renameSync(temp,dest);syncDir(dir);
  }finally{if(fs.existsSync(temp))fs.rmSync(temp,{recursive:true});}
}

function ledgerHash(dir){
  const names=fs.readdirSync(dir).filter(v=>v==="ledger.json"||/^(observation|supplement|rejected|name-review)-/.test(v)).sort();
  return digest(names.map(n=>{
    const f=path.join(dir,n),st=fs.lstatSync(f);
    need(st.isFile()&&st.size<=64*1024*1024,"ARTIFACT");
    return [n,sha(fs.readFileSync(f))];
  }));
}

async function main(){
  const env=process.env;
  need(process.argv[2]===job&&env.SABY_LOGIN?.trim()&&env.API_ACCESS_TOKEN?.trim()&&
    env.SABY_STAGE12_WHOLE_REGION_SOURCE_JOB_ID===root,"CONFIG");
  process.umask(0o077);
  const get=async suffix=>{
    const r=await fetch("http://127.0.0.1:10000/api/jobs"+suffix,{method:"GET",redirect:"error",signal:AbortSignal.timeout(25000),
      headers:{Authorization:"Bearer "+env.API_ACCESS_TOKEN.trim()}});
    need(r.ok,"LOCAL_API");return r.json();
  };
  const check=async()=>{
    const {queue,jobs}=await get(""),j=jobs[0];
    need(queue.active===0&&queue.pending===0&&j?.id===job&&j.region==="Рязанская область"&&j.mode==="saby_only"&&
      j.state==="completed"&&jobs.every(x=>x.createdAt<=j.createdAt&&["completed","failed","cancelled","canceled"].includes(x.state)),"BUSY");
  };
  await check();
  const cp=await get("/"+job+"/checkpoint"),s=cp.saby_pass_state;
  need(cp.phase==="completed"&&cp.source_mode==="saby"&&cp.saby_continuation_source_job_id===parent&&
    cp.saby_continuation_root_job_id===root&&cp.saby_whole_region_run?.root_source_id===root&&
    cp.saby_stats?.fullSweepCompleted===true&&!cp.saby_stats.xlsxBlocked&&!cp.saby_stats.circuitOpen&&
    s.xlsx_pipeline_id===pipeline&&s.attempted.length===604&&new Set(s.attempted).size===604&&
    s.attempted.filter(v=>v.startsWith("full:")).length===345&&s.planned_inns.length===413&&
    new Set(s.planned_inns).size===413&&all(cp.final_result).length===495,"CHECKPOINT");
  const account=sabyRegistryAccount(env.SABY_LOGIN);
  const dir=path.resolve(env.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports",account,"sweep-"+pipeline);
  need(fs.realpathSync(dir)===dir,"SWEEP_DIRECTORY");
  const before=ledgerHash(dir),checkpointHash=digest(cp);
  const cert=()=>check().then(async()=>{
    need(before===ledgerHash(dir)&&digest(await get("/"+job+"/checkpoint"))===checkpointHash,"SAVED_STATE_CHANGED");
  });
  const ips=new Set();
  const {timing,companies}=await reviewTimings(createInterface({input:process.stdin,crlfDelay:Infinity}),[parent,job],s.attempted,ips);
  need(timing.complete&&companies.length===88&&ips.size===8,"JOURNAL");
  const output=path.resolve("data/saby-reviewed");
  if(!fs.existsSync(output))fs.mkdirSync(output,{mode:0o700});
  need(fs.realpathSync(output)===output&&!(fs.statSync(output).mode&0o077),"OUTPUT_DIR");
  const target=path.join(output,job+"-"+checkpointHash.slice(0,12));
  if(fs.existsSync(target)){
    need(fs.realpathSync(target)===target,"EXISTING");
    const report=JSON.parse(fs.readFileSync(path.join(target,"saby-review.json")));
    need(report.checkpointHash===checkpointHash&&report.before===before&&[bookFile,jsonFile].every(n=>
      report.files[n]===sha(fs.readFileSync(path.join(target,n)))),"EXISTING");
    await cert();log("REUSED",{target,added:report.summary.added,new_orders:0});return;
  }
  const settings={...env};
  const pid=process.argv[3];
  if(pid){
    need(/^[1-9]\d+$/.test(pid),"PID");
    const allowed=new Set(["SABY_COMPANY_REGISTRY_ENABLED","SABY_COMPANY_REGISTRY_BULK_ENABLED",
      "SABY_COMPANY_REGISTRY_UNDATED_BULK_SHA256","SABY_COMPANY_REGISTRY_BULK_MAX_AGE_DAYS",
      "SABY_COMPANY_REGISTRY_UNDATED_BULK_VALID_UNTIL"]);
    for(const entry of fs.readFileSync("/proc/"+pid+"/environ","utf8").split("\0")){
      const i=entry.indexOf("="),key=entry.slice(0,i);
      if(allowed.has(key))settings[key]=entry.slice(i+1);
    }
  }
  const policy=sabyRegistryBulkPolicy(settings);
  need(policy,"REGISTRY_DISABLED");
  const db=openSabyCompanyRegistry({filename:sabyRegistryPath(env),account,readOnly:true});
  let browser,copy,report;
  try{
    const audit=reviewLedger({dir,cp,registry:db,companies});
    need(audit.orders===135&&audit.parsed===117&&audit.rejected===18&&audit.xlsx_name_rejections.total===18,"LEDGER");
    const tickets=JSON.parse(fs.readFileSync(path.join(dir,"ledger.json"))).items,rows=all(cp.final_result);
    const batch=profilePlan({rows,companies,tickets,registry:db});
    need(batch.cards.same_owner===18&&batch.plan.every(t=>s.planned_inns.includes(t.inn)),"OWNER");
    const rejected=tickets.filter(t=>t.state==="fallback").map(t=>{
      const row=rows.find(x=>x["ИНН"]===t.owner.inn),saved=row.__evidence.saby;
      need(sabyStoredSectionCoverage(row).trusted&&saved.kpp===t.owner.kpp&&
        compareSabyVerifiedFleetDetail(saved.source_url,t.owner.source_url).ok,"OWNER");
      return {inn:t.owner.inn,name:row["Организация"],ticket:t.id,card_phone:Boolean(saved.phones?.length),
        card_email:Boolean(saved.emails?.length),verified_fleet:Boolean(sabyStoredVehicleFleet(row)),xlsx_recovered:false};
    });
    const planned=new Set(batch.plan.map(x=>x.inn));
    const excluded=[];
    for(const inn of [...companies,...ips,...rejected.map(x=>x.inn)]){
      if(planned.has(inn))continue;
      const name=rows.find(x=>x["ИНН"]===inn)?.["Организация"];
      const type=ips.has(inn)?"ip":companies.includes(inn)?"names":"xlsx";
      const reason=type==="ip"?(sameSabyIpFullName(name,name)?"ip_not_verified":"ip_incomplete_source"):
        db.registrationHint(inn)?"scope_conflict":"no_unique_catalog_record";
      excluded.push({inn,name,type,reason});
    }
    need(excluded.length+batch.plan.length===114,"COVERAGE");
    report={before,checkpointHash,cards:batch.cards,rejected,excluded,unverified_ip:ips.size};
    log("VERIFIED",{attempts:s.attempted.length,orders:audit.orders,parsed:audit.parsed,rejected:audit.rejected,cards:batch.cards});
    copy=await makeCopy({source:cp.final_result,targets:batch.plan,registry:db,policy,check,progress:v=>log("PROGRESS",v),
      read:async t=>{
        if(!browser){
          const {chromium}=await import("playwright");
          browser=await chromium.launch({headless:true,
            env:Object.fromEntries(["PATH","HOME","TMPDIR","LANG","XDG_CACHE_HOME"].filter(k=>env[k]).map(k=>[k,env[k]]))});
        }
        return readSabyPublicProfile(browser,t.inn,t.kpp,t.source,{timeoutMs:8000});
      }});
  }finally{db.close();if(browser)await browser.close();}
  need(digest(cp)===checkpointHash,"MEMORY_CHANGED");
  log("STATS",copy.summary);
  need(!copy.summary.checked.stop,"PROFILE_STOP");
  await cert();
  const files=await makeFiles(cp,copy,report).catch(e=>{
    if(/^COPY_/.test(e?.message))throw e;
    throw Error("COPY_WORKBOOK_EXPORT");
  });
  await cert();
  publishFiles(output,target,files);
  log("OK",{target,source_unchanged:true,ledger_unchanged:true,changed_rows:copy.changes.length,added:copy.summary.added,
    xlsx_restored:0,new_orders:0});
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
  main().catch(e=>{console.error(/^COPY_[A-Z_]+$/.test(e?.message)?e.message:"COPY_RUN_FAILED");process.exitCode=1;});
