// Run from the application directory as the service user. Pipe journalctl
// -o cat on stdin and pass the completed Saby job ID. Optional second
// argument: a folder of existing downloads. No Saby or registry requests,
// queue mutations, browser, automatic download, field import or new Save.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {createInterface} from "node:readline";
import {pathToFileURL} from "node:url";
import {openSabyCompanyRegistry,sabyRegistryAccount,sabyRegistryPath} from "../src/sabyCompanyRegistry.js";
import {sameSabyExplicitLegalForm} from "../src/sabyOfficialHeadMatch.js";
import {sabyOfficialBulkOwner} from "../src/sabyOfficialBulkOwner.js";
import {eligibleRegistrationHint} from "../src/sabyRegistrationHint.js";
import {parseSabyExportXlsx} from "../src/sabyExportWorkbook.js";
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

export async function reviewTimings(lines,jobs,attempts){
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
  const repeated=[...reviews].filter(k=>k.startsWith("retry:")&&reviews.has("full:"+k.slice(6)));
  const sum=list=>list.reduce((n,k)=>n+visits.get(k),0);
  return {timing:{complete:true,visits:visits.size,repeat_name_reviews:repeated.length,
    repeat_name_ms:sum(repeated),all_retry_ms:sum([...keys].filter(k=>k.startsWith("retry:")))},
    companies:[...new Set([...reviews].filter(k=>/^(?:full|retry):\d{10}$/.test(k)).map(k=>k.split(":")[1]))]};
}

// Only compare a local file with an already terminal exact rejection.
// Supplying a different XLSX for the same company never reaches the parser.
export function inspectRejectedCopy(bytes,ticket,artifact){
  need(Buffer.isBuffer(bytes)&&ticket?.state==="fallback"&&ticket.reason==="parse_failed"&&
    uuid(ticket.id)&&normalizeSabyExportSelection(ticket.selected_request)&&/^[a-f0-9]{64}$/.test(ticket.receipt_key)&&
    artifact?.reason===mismatch&&artifact.version===1&&artifact.id===ticket.id&&
    artifact.inn===ticket.owner.inn&&artifact.receipt_key===ticket.receipt_key&&
    artifact.byte_count===bytes.length&&artifact.file_sha256===sha(bytes),"FILE_BINDING");
  try{
    parseSabyExportXlsx(bytes,ticket.owner,{expectedSelection:ticket.selected_request});
  }catch(error){
    if(error.message===mismatch&&error.nameReview)return error.nameReview;
  }
  throw Error("REVIEW_REJECTION_CHANGED");
}

export function reviewLedger({dir,cp,registry,companies=[],copies=null}){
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
  const bucket=()=>({total:0,annual_report:0,catalog_candidate:0,unresolved:0});
  const names=bucket(),files=bucket(),rejections=new Map();
  const assess=(group,inn,owner)=>{
    group.total++;
    const row=sources.get(inn);
    need(row,"SOURCE");
    const report=sabyOfficialBulkOwner(row);
    if(report&&(!owner||owner.kpp===report.kpp&&sameSabyExplicitLegalForm(row["Организация"],owner.name))){group.annual_report++;return;}
    const candidate=registry?.registrationHint(inn);
    // For reviews the private heading is not recorded. This is only
    // potential coverage using the catalog caption, never a proof.
    if(candidate&&eligibleRegistrationHint({row,inn,kpp:owner?.kpp??candidate.kpp,
       title:owner?.name??candidate.name,candidate}))group.catalog_candidate++;
    else group.unresolved++;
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
  const matched=new Set(),diagnostics=[];
  if(copies){
    const folder=path.resolve(copies);
    need(fs.realpathSync(folder)===folder&&fs.lstatSync(folder).isDirectory(),"COPY_DIRECTORY");
    const sizes=new Set([...rejections.values()].map(x=>x.artifact.byte_count));
    const entries=fs.readdirSync(folder,{withFileTypes:true});
    need(entries.length<=1000,"DIRECTORY_LIMIT");
    for(const entry of entries){
      if(!entry.isFile()||!/[.]xlsx$/i.test(entry.name))continue;
      const file=path.join(folder,entry.name),st=fs.lstatSync(file);
      if(!st.isFile()||!sizes.has(st.size)||st.size>32*1024*1024)continue;
      const bytes=fs.readFileSync(file),key=sha(bytes),item=rejections.get(key);
      if(!item||matched.has(key))continue;
      const flags=inspectRejectedCopy(bytes,item.ticket,item.artifact);
      matched.add(key);diagnostics.push({hash_prefix:key.slice(0,12),...flags});
    }
  }
  return {orders:tickets.length,parsed:metrics.parsed,rejected:metrics.rejected,
    name_reviews:registry?names:null,xlsx_name_rejections:files,registry_available:!!registry,
    matching_files:matched.size,diagnostics,new_saves:0};
}

async function main(){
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
  const {timing,companies}=await reviewTimings(createInterface({input:process.stdin,crlfDelay:Infinity}),
    [cp.saby_continuation_source_job_id,job],s.attempted);
  const registry=openSabyCompanyRegistry({filename:sabyRegistryPath(env),account,readOnly:true});
  try{
    const totals=reviewLedger({dir,cp,registry,companies,copies});
    console.log("REVIEW_COVERAGE",JSON.stringify({timing,...totals}));
  }finally{registry.close();}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
  main().catch(e=>{console.error(/^REVIEW_[A-Z_]+$/.test(e.message)?e.message:"REVIEW_READ_FAILED");process.exitCode=1;});
