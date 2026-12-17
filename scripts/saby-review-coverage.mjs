// Run from the application directory as the service user. Pipe journalctl
// -o cat on stdin and pass the completed Saby job ID. Optional second
// argument: a folder of existing downloads. No Saby or registry requests,
// queue mutations, browser, automatic download, field import or new Save.
import fs from "node:fs";
import path from "node:path";
import {createHash,randomUUID} from "node:crypto";
import {createInterface} from "node:readline";
import {pathToFileURL} from "node:url";
import {openSabyCompanyRegistry,sabyRegistryAccount,sabyRegistryPath} from "../src/sabyCompanyRegistry.js";
import {sabyAnchoredHeadNames,sameSabyExplicitLegalForm} from "../src/sabyOfficialHeadMatch.js";
import {sameSabyIpFullName} from "../src/sabyIpOwner.js";
import {sameRegisteredName} from "../src/sabyRegisteredName.js";
import {eligibleRegistrationHint} from "../src/sabyRegistrationHint.js";
import {parseSabyExportPilot} from "../src/sabyExportPilot.js";
import {normalizedSabyNativeNames} from "../src/sabyNativeRegisteredNames.js";
import {safeSabyNavigationUrl} from "../src/sabyVisitPolicy.js";
import {parseSabyExportXlsx,takeSabyRejectedLabels} from "../src/sabyExportWorkbook.js";
import {normalizeSabyExportSelection} from "../src/sabyExportPolicy.js";
import {createSabyExportQueue} from "../src/sabyExportQueue.js";

const sha=b=>createHash("sha256").update(b).digest("hex");
const uuid=x=>typeof x==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const mismatch="SABY_EXPORT_IDENTITY_MISMATCH_FULL_SHORT_NAME";
const need=(v,code)=>{if(!v)throw Error("REVIEW_"+code);};
function readJSON(file){
  const s=fs.lstatSync(file);
  need(s.isFile()&&s.size<64*1024*1024,"ARTIFACT");
  return JSON.parse(fs.readFileSync(file,"utf8"));
}

export async function reviewTimings(lines,jobs,attempts,ipReviews=new Set()){
  const keys=new Set(attempts),visits=new Map(),reviews=new Set();
  let active=false,duplicate=false;
  for await(const line of lines){
    if(line.length>200000)continue;
    const m=/\[(JOB_START|JOB_FINISH|SABY_SECTION_REVIEW|SABY_SECTION_TIMING)\] (\{.*\})\s*$/.exec(line);
    if(!m)continue;
    let x;try{x=JSON.parse(m[2]);}catch{continue;}
    if(m[1]==="JOB_START"){active=jobs.includes(x.id)&&x.mode==="saby_only";continue;}
    if(m[1]==="JOB_FINISH"){active=false;continue;}
    if(!active)continue;
    const key=x.phase+":"+x.inn;
    if(!keys.has(key))continue;
    if(m[1]==="SABY_SECTION_REVIEW"){
      if(x.code==="card_legal_name_unverified")reviews.add(key);
    }else if(Number.isSafeInteger(x.visit_ms)&&x.visit_ms>=0){
      if(visits.has(key))duplicate=true;
      visits.set(key,x.visit_ms);
    }
  }
  if(duplicate||visits.size!==keys.size||keys.size!==attempts.length)
    return {timing:{complete:false},companies:[]};
  for(const key of reviews)if(/^(?:full|retry):\d{12}$/.test(key))ipReviews.add(key.split(":")[1]);
  const repeated=[...reviews].filter(k=>k.startsWith("retry:")&&reviews.has("full:"+k.slice(6)));
  const sum=list=>list.reduce((n,k)=>n+visits.get(k),0);
  return {timing:{complete:true,visits:visits.size,repeat_name_reviews:repeated.length,
    repeat_name_ms:sum(repeated),all_retry_ms:sum([...keys].filter(k=>k.startsWith("retry:")))},
    companies:[...new Set([...reviews].filter(k=>/^(?:full|retry):\d{10}$/.test(k)).map(k=>k.split(":")[1]))]};
}

// Only compare a local file with an already terminal exact rejection.
// Supplying a different XLSX for the same company never reaches the parser.
function rejectedCopy(bytes,ticket,artifact){
  need(Buffer.isBuffer(bytes)&&ticket?.state==="fallback"&&ticket.reason==="parse_failed"&&
    uuid(ticket.id)&&normalizeSabyExportSelection(ticket.selected_request)&&/^[a-f0-9]{64}$/.test(ticket.receipt_key)&&
    artifact?.reason===mismatch&&artifact.version===1&&artifact.id===ticket.id&&
    artifact.inn===ticket.owner.inn&&artifact.receipt_key===ticket.receipt_key&&
    artifact.byte_count===bytes.length&&artifact.file_sha256===sha(bytes),"FILE_BINDING");
  try{
    parseSabyExportXlsx(bytes,ticket.owner,{expectedSelection:ticket.selected_request});
  }catch(error){
    if(error.message===mismatch&&error.nameReview)return {flags:error.nameReview,labels:takeSabyRejectedLabels(error)};
  }
  throw Error("REVIEW_REJECTION_CHANGED");
}

export function inspectRejectedCopy(bytes,ticket,artifact){
  return rejectedCopy(bytes,ticket,artifact).flags;
}

// Historical tickets remain terminal. Reconstruct only a separate local
// observation from the ORIGINAL bytes, owner, pre-submit snapshot and
// account-scoped Saby catalog. No browser, fake live proof or state change.
export function recheckRejectedCopy({bytes,ticket,artifact,row,evidence,candidate}){
  const {labels}=rejectedCopy(bytes,ticket,artifact);
  const {owner}=ticket,{inn,kpp,name}=owner;
  if(!labels||owner.registered_alias||!safeSabyNavigationUrl(owner.source_url)||
    safeSabyNavigationUrl(owner.source_url)!==owner.source_url||
    evidence?.owner?.verified!==true||evidence.owner.name!==name||
    evidence.owner.registered_alias||!sameRegisteredName(row?.["Организация"],name)||
    !sameRegisteredName(name,labels.short)||!sameRegisteredName(candidate?.name,name)||
    labels.inn!==inn||labels.kpp!==kpp||!sabyAnchoredHeadNames(labels.full,labels.short))return null;
  const anchor=eligibleRegistrationHint({row,inn,kpp,title:name,candidate});
  if(!anchor||labels.ogrn!=null&&labels.ogrn!==anchor.ogrn)return null;
  const alias=normalizedSabyNativeNames({name,registered_alias:{method:"registered_saby_catalog_pair",
    full_name:labels.full,visible_name:labels.short}});
  if(!alias)return null;
  let observation;
  try{
    observation=parseSabyExportPilot(bytes,{...owner,ogrn:anchor.ogrn,registered_alias:alias},ticket,evidence);
  }catch{return null;}
  if(observation.file_sha256!==artifact.file_sha256||observation.identity?.inn!==inn||
    observation.identity.kpp!==kpp||observation.identity.ogrn!==labels.ogrn||
    observation.identity.basis!=="about_inn_kpp_independent_registered_names")return null;
  return {version:1,kind:"saby_archive_review",ticket_id:ticket.id,receipt_key:ticket.receipt_key,
    source_sha256:artifact.file_sha256,catalog_sha256:anchor.catalog_payload_sha256,
    supplement_sha256:sha(JSON.stringify(evidence)),observation};
}

// Separate from both the authoritative ledger and production observations.
// Refuse symlinks, conflicting copies and overwrites. Identical runs are idempotent.
export function stageSabyReview(folder,record){
  need(uuid(record.ticket_id)&&record.kind==="saby_archive_review","STAGING_RECORD");
  need(path.isAbsolute(folder)&&fs.realpathSync(path.dirname(folder))===path.dirname(folder),"STAGING_PATH");
  if(!fs.existsSync(folder))fs.mkdirSync(folder,{mode:0o700});
  const st=fs.lstatSync(folder);
  need(st.isDirectory()&&fs.realpathSync(folder)===folder&&!(st.mode&0o077),"STAGING_DIRECTORY");
  const file=path.join(folder,record.ticket_id+".json"),tmp=path.join(folder,"."+randomUUID()+".tmp");
  const data=JSON.stringify(record)+"\n";
  const fd=fs.openSync(tmp,"wx",0o600);
  try{
    try{fs.writeFileSync(fd,data);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    try{fs.linkSync(tmp,file);}
    catch(e){
      if(e.code!=="EEXIST")throw e;
      const dest=fs.lstatSync(file);
      need(dest.isFile()&&dest.size===Buffer.byteLength(data)&&fs.readFileSync(file,"utf8")===data,"STAGING_CONFLICT");
    }
  }finally{fs.unlinkSync(tmp);}
  const d=fs.openSync(folder,"r");
  try{fs.fsyncSync(d);}finally{fs.closeSync(d);}
}

export function reviewLedger({dir,cp,registry,companies=[],copies=null,staging=null}){
  const state=cp.saby_pass_state,metrics=state.xlsx_metrics;
  const snapshot=readJSON(path.join(dir,"ledger.json"));
  const queue=createSabyExportQueue({snapshot,maxPending:2,persist:()=>{throw Error("REVIEW_READ_ONLY");}});
  const tickets=queue.snapshot().items;
  need(!queue.pending()&&tickets.length===metrics.acknowledged&&
    tickets.filter(t=>t.state==="parsed").length===metrics.parsed&&
    tickets.filter(t=>t.state==="fallback").length===metrics.rejected,"COUNTS");
  const sources=new Map();
  for(const key of ["direct_buyers","intermediaries","leasing"])for(const r of cp.final_result[key]){
    const i=String(r["ИНН"]||"").trim();
    if(/^\d{10}$/.test(i))sources.set(i,sources.has(i)?null:r);
  }
  const bucket=()=>({total:0,exact_caption:0,abbreviation:0,other_caption:0,scope_conflict:0,no_unique_catalog_record:0});
  const names=bucket(),files=bucket(),rejections=new Map();
  const assess=(group,inn,owner)=>{
    group.total++;
    const row=sources.get(inn);
    need(row,"SOURCE");
    const c=registry?.registrationHint(inn);
    if(!c){group.no_unique_catalog_record++;return;}
    const name=row["Организация"],title=owner?.name??c.name;
    // This classifies saved captions only. It never simulates a live H1.
    if(!sameSabyExplicitLegalForm(name,title)||!eligibleRegistrationHint({row,inn,kpp:owner?.kpp??c.kpp,
       title,candidate:c})){group.scope_conflict++;return;}
    if(sameRegisteredName(name,c.name))group.exact_caption++;
    else if(sabyAnchoredHeadNames(name,c.name))group.abbreviation++;
    else group.other_caption++;
  };
  if(registry)for(const inn of companies)assess(names,inn);
  for(const t of tickets){
    const parsed=t.state==="parsed";
    const a=readJSON(path.join(dir,(parsed?"observation-":"rejected-")+t.id+".json"));
    need(a.version===1&&a.id===t.id&&a.receipt_key===t.receipt_key,"RECEIPT");
    if(parsed){
      const o=a.observation;
      need(o?.identity?.status==="matched_export"&&o.identity.inn===t.owner.inn&&
        o.identity.kpp===t.owner.kpp&&o.file_sha256===t.file_sha256&&sha(JSON.stringify(o))===a.sha,"OBSERVATION");
    }else{
      need(t.reason==="parse_failed"&&a.inn===t.owner.inn&&/^[a-f0-9]{64}$/.test(a.file_sha256)&&
        !rejections.has(a.file_sha256)&&Number.isSafeInteger(a.byte_count)&&a.byte_count>0,"REJECTION");
      if(a.reason!==mismatch)continue;
      rejections.set(a.file_sha256,{ticket:t,artifact:a});
      assess(files,a.inn,t.owner);
    }
  }
  const matched=new Set(),diagnostics=[],recovered=[];
  for(const folder of new Set([path.resolve(dir),...(copies?[path.resolve(copies)]:[])])){
    need(fs.realpathSync(folder)===folder&&fs.lstatSync(folder).isDirectory(),"COPY_DIRECTORY");
    const sizes=new Set([...rejections.values()].map(x=>x.artifact.byte_count));
    const entries=fs.readdirSync(folder,{withFileTypes:true}).filter(x=>x.isFile()&&/[.]xlsx$/i.test(x.name));
    need(entries.length<=1000,"DIRECTORY_LIMIT");
    for(const entry of entries){
      if(!entry.isFile()||!/[.]xlsx$/i.test(entry.name))continue;
      const file=path.join(folder,entry.name),st=fs.lstatSync(file);
      if(!st.isFile()||!sizes.has(st.size)||st.size>32*1024*1024)continue;
      const bytes=fs.readFileSync(file),key=sha(bytes),item=rejections.get(key);
      if(!item||matched.has(key))continue;
      const flags=inspectRejectedCopy(bytes,item.ticket,item.artifact);
      const {ticket,artifact}=item;
      const supplement=path.join(dir,"supplement-"+ticket.id+".json");
      const record=fs.existsSync(supplement)?recheckRejectedCopy({bytes,ticket,artifact,
        evidence:readJSON(supplement),row:sources.get(ticket.owner.inn),
        candidate:registry?.registrationHint(ticket.owner.inn)}):null;
      if(record)recovered.push(record);
      matched.add(key);diagnostics.push({hash_prefix:key.slice(0,12),...flags,reconciled:!!record});
    }
  }
  if(staging)for(const record of recovered)stageSabyReview(staging,record);
  return {reconciled:recovered.length,staged:staging?recovered.length:0,
    missing_originals:rejections.size-matched.size,orders:tickets.length,parsed:metrics.parsed,rejected:metrics.rejected,
    name_reviews:registry?names:null,xlsx_name_rejections:files,registry_available:!!registry,
    matching_files:matched.size,diagnostics,new_saves:0};
}

export async function reviewSabySources(){
  const [job,copies]=process.argv.slice(2),env=process.env;
  need(uuid(job)&&env.API_ACCESS_TOKEN?.trim()&&env.SABY_LOGIN?.trim(),"CONFIG");
  const r=await fetch("http://127.0.0.1:10000/api/jobs/"+job+"/checkpoint",{
    redirect:"error",signal:AbortSignal.timeout(30000),headers:{Authorization:"Bearer "+env.API_ACCESS_TOKEN.trim()}});
  need(r.ok,"CHECKPOINT");
  const cp=await r.json(),s=cp.saby_pass_state,root=cp.saby_continuation_root_job_id;
  need(cp.source_mode==="saby"&&cp.phase==="completed"&&cp.saby_stats?.fullSweepCompleted===true&&
    !cp.saby_stats.xlsxBlocked&&uuid(s?.xlsx_pipeline_id)&&Array.isArray(s.attempted)&&
    uuid(root)&&root===env.SABY_STAGE12_WHOLE_REGION_SOURCE_JOB_ID&&root===cp.saby_whole_region_run?.root_source_id&&
    uuid(cp.saby_continuation_source_job_id),"SCOPE");
  const account=sabyRegistryAccount(env.SABY_LOGIN);
  const dir=path.resolve(env.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports",account,"sweep-"+s.xlsx_pipeline_id);
  const people=new Set();
  const {timing,companies}=await reviewTimings(createInterface({input:process.stdin,crlfDelay:Infinity}),
    [cp.saby_continuation_source_job_id,job],s.attempted,people);
  const ipRows=["direct_buyers","intermediaries","leasing"].flatMap(k=>cp.final_result[k])
    .filter(r=>people.has(String(r["ИНН"]||"").trim()));
  const ip_reviews=timing.complete?{unique:people.size,rows:ipRows.length,incomplete_source:ipRows.filter(r=>
    !sameSabyIpFullName(r["Организация"],r["Организация"])).length}:null;
  const registry=openSabyCompanyRegistry({filename:sabyRegistryPath(env),account,readOnly:true});
  try{
    const parent=path.dirname(dir),inbox=path.join(parent,"copies-"+s.xlsx_pipeline_id);
    const staging=process.argv.includes("--stage-reviewed")?path.join(parent,"review-"+s.xlsx_pipeline_id):null;
    const source=copies&&copies!=="--stage-reviewed"?copies:fs.existsSync(inbox)?inbox:null;
    const totals=reviewLedger({dir,cp,registry,companies,copies:source,staging});
    console.log("REVIEW_COVERAGE",JSON.stringify({timing,ip_reviews,...totals}));
  }finally{registry.close();}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
  reviewSabySources().catch(e=>{console.error(/^REVIEW_[A-Z_]+$/.test(e.message)?e.message:"REVIEW_READ_FAILED");process.exitCode=1;});
