// Re-read 7 originals in the stopped Ryazan test. No service credentials,
// account session, export adapter, Save, transfer or writable source store.
// Optional corroboration reads only the previously unverified Saby profiles.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {createSabyExportQueue} from "../src/sabyExportQueue.js";
import {parseSabyExportPilot} from "../src/sabyExportPilot.js";
import {sameRegisteredName} from "../src/sabyRegisteredName.js";
import {sameSabyExplicitLegalForm} from "../src/sabyOfficialHeadMatch.js";
import {checkSabyProfilePair} from "../src/sabyReportNameCheck.js";
import {normalizedSabyNativeNames} from "../src/sabyNativeRegisteredNames.js";
import {verifiedInnChecksum} from "../src/sabyMissingInnRecovery.js";
import {readSabyPublicProfile} from "../src/sabyPublicRegisteredIdentity.js";
import {readRun,inspectFile} from "./saby-cold-confirm.mjs";
import {selectPending,pinnedSidecars,parseStaged} from "./saby-stage-acknowledged.mjs";
import {stageSabyReview} from "./saby-review-coverage.mjs";
import {fault} from "./saby-cold-diagnostics.mjs";

const hash=b=>createHash("sha256").update(b).digest("hex");
const digest=x=>hash(JSON.stringify(x));
const check=(v,code)=>{if(!v)throw Error("COLD_BOOKS_"+code);};
const emit=(event,values)=>fs.writeSync(1,"BOOKS_"+event+" "+JSON.stringify(values)+"\n");
const fileBytes=f=>{
  const st=fs.lstatSync(f);
  check(st.isFile()&&fs.realpathSync(f)===f&&st.size>0&&st.size<=128*1024*1024,"FILE");
  return fs.readFileSync(f);
};
const json=f=>JSON.parse(fileBytes(f));
const rows=[13,26,29,34,96,108];
const rawKey=x=>/^[a-f0-9]{64}$/.test(x||"");
const profileFailures=new Set(["public_page_challenge","public_route_untrusted","http_status_not_ok",
  "public_identity_unstable","public_body_empty","requisites_section_not_rendered","registered_name_not_rendered",
  "requisites_unavailable","name_not_matched_to_registered_entity","ambiguous_requisites","inn_kpp_conflict",
  "legal_form_conflict","public_page_unavailable","browser_context_unavailable","profile_disabled","profile_limit"]);
const decision=(ok,reason)=>({ok,reason});

// The first parse must reproduce the archived rejection in exactly the
// original bytes. Only then can independent Saby requisites be consulted.
export function archivedCandidate({ticket,rejection,data,evidence,row}){
  const {sheet}=inspectFile(ticket,rejection,data,evidence),o=ticket.owner;
  const {inn,kpp,name}=o;
  check(!o.registered_alias&&!o.saby_display&&evidence.owner?.verified===true&&
    sameRegisteredName(evidence.owner.name,name)&&row?.["ИНН"]===inn,"ARCHIVE_OWNER");
  const source=row["Организация"];
  if(!verifiedInnChecksum(inn)||!/^\d{4}01\d{3}$/.test(kpp)||
    (row["КПП"]&&row["КПП"]!==kpp))return decision(false,"source_identifiers");
  if(!sameRegisteredName(name,sheet.short)||![sheet.short,sheet.full].some(x=>sameRegisteredName(x,source)))
    return decision(false,"archive_title_conflict");
  if(!sameSabyExplicitLegalForm(name,sheet.short)||!sameSabyExplicitLegalForm(sheet.full,sheet.short))
    return decision(false,"archive_form_conflict");
  const pin=digest([ticket,rejection,evidence,row]);
  return {ok:true,inn,kpp,name,verify(record){
    check(pin===digest([ticket,rejection,evidence,row])&&hash(data)===rejection.file_sha256,"ARCHIVE_CHANGED");
    if(record?.status!=="verified")return decision(false,profileFailures.has(record?.reason)?record.reason:"unverified_profile");
    const result=checkSabyProfilePair({record,full:sheet.full,short:sheet.short,inn,kpp,row,sheet});
    if(!result.ok)return result;
    const alias=normalizedSabyNativeNames({name,registered_alias:{method:"registered_public_requisites",
      full_name:record.official_name,visible_name:record.public_short_name}});
    if(!alias)return decision(false,"conflicting_alias");
    const observation=parseSabyExportPilot(data,{...o,ogrn:result.ogrn,registered_alias:alias},ticket,evidence);
    const id=observation.identity;
    check(hash(data)===rejection.file_sha256&&observation.file_sha256===rejection.file_sha256&&
      id.basis==="about_inn_kpp_independent_registered_names"&&id.inn===inn&&id.kpp===kpp&&
      id.ogrn===sheet.ogrn&&id.reported_full_name===sheet.full&&id.reported_short_name===sheet.short,"REPARSE");
    const proof={status:"verified",official_inn:inn,official_kpp:kpp,official_ogrn:result.ogrn,
      official_name:record.official_name,public_short_name:record.public_short_name};
    return {ok:true,reason:result.reason,observation,proof};
  }};
}

// This queue exists only in memory. An invalid workbook does not move
// even the copy to a terminal state. No receipt is created or overwritten.
export async function replayStaged({snapshot,ticket,evidence,data,m,binding}){
  check(m?.version===2&&m.recovery_names?.saby_display&&ticket.state==="uncertain"&&
    ticket.reason==="manual_review"&&rawKey(ticket.receipt_key),"STAGED_SOURCE");
  const observation=parseStaged({m,binding,data,ticket,evidence});
  check(observation.file_sha256===m.sha256&&observation.identity?.basis==="about_inn_kpp_independent_registered_names",
    "STAGED_PARSE");
  const transitions=[];
  const queue=createSabyExportQueue({snapshot,persist:async s=>transitions.push(s.items.find(x=>x.id===ticket.id)?.state)});
  const before=queue.snapshot().items;
  check(digest(before.find(t=>t.id===ticket.id))===digest(ticket)&&queue.pending()===1,"QUEUE_BINDING");
  await queue.reconcileAcknowledgedReady(ticket.id,ticket.receipt_key,{verifiedReady:true});
  await queue.parsed(ticket.id,ticket.receipt_key,observation);
  const after=queue.snapshot().items,other=a=>a.filter(t=>t.id!==ticket.id);
  check(!queue.recoveryRequired()&&queue.pending()===0&&transitions.join(",")==="ready,parsed"&&
    digest(other(before))===digest(other(after))&&after.length===before.length&&
    after.every((t,i)=>t.receipt_key===before[i].receipt_key)&&
    after.find(t=>t.id===ticket.id).file_sha256===m.sha256,"REPLAY");
  return {observation,proof:{binding,proof_hash:m.proof_hash},simulation:{parsed:after.filter(t=>t.state==="parsed").length,
    fallback:after.filter(t=>t.state==="fallback").length,pending:queue.pending(),other_unchanged:other(after).length}};
}

function recordFor(t,e,result){
  return {version:1,kind:"saby_archive_review",ticket_id:t.id,receipt_key:t.receipt_key,
    source_sha256:result.observation.file_sha256,supplement_sha256:digest(e),proof:result.proof,
    observation:result.observation};
}
function writeReview(dir,t,e,result,records){
  const record=recordFor(t,e,result);
  if(records)records.push(record);
  else stageSabyReview(dir,record);
  check(digest(json(path.join(dir,t.id+".json")))===digest(record),"VERIFY_COPY");
}
function missing(pathname){
  try{fs.lstatSync(pathname);return false;}catch(e){if(e.code==="ENOENT")return true;throw e;}
}

export async function reviewBatch({dataRoot,readProfile,report=emit,verifyOnly=false}){
  const records=verifyOnly?[]:null;
  check(!verifyOnly||!readProfile,"OFFLINE_ONLY");
  const run=dataRoot+"/saby-cold/ryazan-20261217",stage=dataRoot+"/saby-staged-ryazan-20261217-row110";
  const reviews=dataRoot+"/saby-verified-ryazan-20261217";
  const {meta,plan,cp,trace,rowFor}=readRun(run);
  const pipeline=cp.saby_pass_state.xlsx_pipeline_id;
  check(rawKey(meta.account),"ACCOUNT");
  const account=dataRoot+"/saby-native-exports/"+meta.account,sweep=account+"/sweep-"+pipeline;
  check(fs.realpathSync(sweep)===sweep&&missing(account+"/account.lock"),"BUSY");
  for(const d of [stage,reviews]){
    if(d===reviews&&missing(d))continue;
    const stat=fs.lstatSync(d);
    check(fs.realpathSync(d)===d&&stat.isDirectory()&&stat.uid===process.getuid()&&!(stat.mode&0o077),"PRIVATE");
  }
  const sources=[...[".json","/progress.json","/input.json","/events.jsonl","/result.json","/result.xlsx","/diagnostics.json"]
    .map(x=>run+x),stage+"/receipt.json",stage+"/original.xlsx"];
  const tree=()=>fs.readdirSync(sweep).sort().map(f=>[f,hash(fileBytes(sweep+"/"+f))]);
  const fingerprint=()=>digest([sources.map(f=>hash(fileBytes(f))),tree()]);
  const before=fingerprint();
  const guard=()=>check(missing(account+"/account.lock")&&fingerprint()===before,"SOURCE_CHANGED");
  const snapshot=json(sweep+"/ledger.json");
  const items=createSabyExportQueue({snapshot,persist:async()=>{throw Error("COLD_BOOKS_READ_ONLY");}}).snapshot().items;
  const ticket=selectPending({cp,plan,trace,items});
  const rejected=items.filter(t=>t.state==="fallback").map(t=>({t,n:plan.indexOf(t.owner.inn)+1})).sort((a,b)=>a.n-b.n);
  check(rejected.map(x=>x.n).join(",")===rows.join(","),"REJECTED_SCOPE");
  const {evidence,inputs}=pinnedSidecars(sweep,ticket);
  const binding=digest([meta.root,meta.input_hash,pipeline,ticket,evidence,inputs.map(f=>hash(fileBytes(f)))]);
  const result=await replayStaged({snapshot,ticket,evidence,binding,
    m:json(stage+"/receipt.json"),data:fileBytes(stage+"/original.xlsx")});
  guard();
  writeReview(reviews,ticket,evidence,result,records);
  report("ROW110",{parsed:true,source:"saved_xlsx",new_downloads:0,queue_copy:result.simulation});
  let profiles=0,cached=0,stopped=false,failures=0;
  const verified=[110],unresolved=[];
  for(const {t,n} of rejected){
    const read=prefix=>json(sweep+"/"+prefix+"-"+t.id+".json");
    const e=read("supplement"),r=read("rejected");
    const candidate=archivedCandidate({ticket:t,rejection:r,evidence:e,row:rowFor(n),
      data:fileBytes(sweep+"/name-review-"+t.id+".xlsx")});
    const dest=reviews+"/"+t.id+".json";
    let verdict=candidate,source="local";
    if(candidate.ok){
      let response;
      if(!missing(dest)){
        const old=json(dest);
        check(old.ticket_id===t.id&&old.receipt_key===t.receipt_key&&old.source_sha256===r.file_sha256&&
          old.supplement_sha256===digest(e),"CACHE_BINDING");
        response=old.proof;source="verified_copy";cached++;
      }else if(!readProfile||stopped){
        response={reason:stopped?"profile_limit":"profile_disabled"};
      }else{
        check(missing(account+"/account.lock"),"BUSY");
        source="saby_profile";profiles++;
        response=await readProfile(candidate.inn,candidate.kpp,candidate.name);
        if([401,403,429].includes(response?.diagnostic?.http_status)||response?.reason==="public_page_challenge")stopped=true;
        if(["public_page_unavailable","http_status_not_ok","browser_context_unavailable"].includes(response?.reason)){
          if(++failures>=3)stopped=true;
        }else failures=0;
      }
      verdict=candidate.verify(response);
      if(verdict.ok){
        guard();writeReview(reviews,t,e,verdict,records);
      }else check(source!=="verified_copy","CACHE_INVALID");
    }
    (verdict.ok?verified:unresolved).push(n);
    report("FILE",{row:n,source,parsed:verdict.ok,reason:verdict.reason});
  }
  guard();
  const summary={verified,unresolved,profiles,cached,folder:reviews,cursor:cp.saby_pass_state.attempted.length,
    original_ledger_unchanged:true,results_unchanged:true,new_orders:0,new_downloads:0,pass_started:false};
  report("DONE",summary);
  return verifyOnly?{...summary,records}:summary;
}

async function main(){
  process.umask(0o077);
  check(process.cwd()==="/opt/regionalresearch"&&process.getuid()!==0&&
    ["--offline","--saby-profiles"].includes(process.argv[2])&&process.argv.length===3,"INVOCATION");
  let browser,attempted=false;
  async function readProfile(inn,kpp,name){
    if(!attempted){
      attempted=true;
      try{
        const {chromium}=await import("playwright");
        browser=await chromium.launch({headless:true,
          env:Object.fromEntries(["PATH","HOME","TMPDIR","LANG","XDG_CACHE_HOME"].filter(k=>process.env[k]).map(k=>[k,process.env[k]]))});
      }catch(e){emit("BROWSER",fault(e));}
    }else if(browser)await delay(1000);
    return readSabyPublicProfile(browser,inn,kpp,name,{timeoutMs:10000});
  }
  try{
    await reviewBatch({dataRoot:process.cwd()+"/data",readProfile:process.argv[2]==="--saby-profiles"?readProfile:null});
  }finally{if(browser)await browser.close();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))
  main().catch(e=>{emit("STOP",fault(e));process.exitCode=1;});
