// Derive a separate result from existing Saby bytes and exact public Saby
// requisites. No resume, queue publication, Save, transfer or production write.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {archivedCandidate} from "./saby-cold-workbooks.mjs";
import {stageSabyReview} from "./saby-review-coverage.mjs";
import {buildAudit,workbook,write} from "./saby-ryazan-cold.mjs";
import {createSabyExportQueue} from "../src/sabyExportQueue.js";
import {applySabyEnrichment,sabyEligibleRows,sabyInn} from "../src/sabyEnrichment.js";
import {acceptedLegalStatusProof} from "../src/qualificationSafety.js";
import {planSabyLocalReceiptImport} from "../src/sabyStage12LocalReplay.js";
import {createSabyStage12PhoneClaims} from "../src/sabyStage12PhoneClaims.js";
import {parsePhoneEntries} from "../src/phoneExport.js";
import {companyEmailCell} from "../src/emailContact.js";
import {read as readWorkbook} from "xlsx";

const hash=b=>createHash("sha256").update(b).digest("hex");
const digest=x=>hash(JSON.stringify(x));
const need=(ok,c)=>{if(!ok)throw Error("SABY_COPY_"+c);};
const mismatch="SABY_EXPORT_IDENTITY_MISMATCH_FULL_SHORT_NAME";
const read=p=>{
  const st=fs.lstatSync(p);
  need(st.isFile()&&fs.realpathSync(p)===p&&st.size>0&&st.size<=128*1024*1024,"FILE");
  return fs.readFileSync(p);
};
const json=p=>JSON.parse(read(p));
const exists=p=>fs.lstatSync(p,{throwIfNoEntry:false})!==undefined;
const queue=snapshot=>createSabyExportQueue({snapshot,persist:async()=>{throw Error("SABY_COPY_READ_ONLY");}}).snapshot();
const phones=r=>parsePhoneEntries(r["Телефон"]).map(x=>x.phone);
const fields=["Численность","Выручка последнего подтвержденного года","Наличие транспорта"];
const present=v=>v!==null&&v!==undefined&&v!=="";
const unchanged=(a,b)=>a["ИНН"]===b["ИНН"]&&a["Организация"]===b["Организация"]&&
  phones(a).every(v=>phones(b).includes(v))&&(!companyEmailCell(a)||companyEmailCell(a)===companyEmailCell(b))&&
  fields.every(k=>!present(a[k])||a[k]===b[k]);
const sheets=["direct_buyers","intermediaries","leasing"];
const rows=x=>sheets.flatMap(k=>x.final_result[k]);
const entries=x=>new Map(sabyEligibleRows(x.final_result,{includeAll:true,allCompanyFleets:true}).eligible
  .map(e=>[sabyInn(e.row["ИНН"]),e]));

// Work on a fresh isolated copy. An earlier card value, another
// workbook or a newer owner timestamp must never be replaced silently.
function applyOne(copy,t,observation,importedAt){
  const trial=structuredClone(copy),entry=entries(trial).get(t.owner.inn);
  if(!entry||acceptedLegalStatusProof(entry.row))return {reason:"ineligible"};
  const claims=createSabyStage12PhoneClaims({result:trial.final_result});
  const p=planSabyLocalReceiptImport({row:entry.row,ticket:t,observation,importedAt,
    transport:entry.transport,phoneOwners:claims.owners});
  if(!p.record)return {reason:p.disposition};
  const before=phones(entry.row);
  claims.observe(entry.row,p.record);
  const applied=applySabyEnrichment(entry.row,p.record,{phoneOwners:claims.owners,transport:entry.transport});
  if(applied.status!=="ok")return {reason:"import_refused"};
  if(p.preserveVerifiedAt)entry.row.__evidence.saby.verified_at=p.preserveVerifiedAt;
  claims.reconcile(entry.row,before);
  const next=rows(trial),prev=rows(copy);
  if(next.length!==prev.length||!prev.every((r,i)=>next[i]===entry.row?unchanged(r,next[i]):digest(r)===digest(next[i])))
    return {reason:"existing_value_conflict"};
  const evidence=entry.row.__evidence?.saby;
  need(evidence?.workbook_import?.file_sha256===t.file_sha256&&evidence.inn===t.owner.inn&&
    evidence.kpp===t.owner.kpp,"IMPORT_BINDING");
  return {trial,reason:"imported"};
}

export async function reviewedResult({dataRoot,sweep,cp,plan,trace,orders,readProfile,guard,report=()=>{},partial=null}){
  const original=digest(cp),ledger=read(sweep+"/ledger.json"),snapshot=queue(JSON.parse(ledger));
  const owners=entries(cp),ordinal=new Map(plan.map((inn,i)=>[inn,i+1]));
  const keys=snapshot.items.map(t=>t.receipt_key);
  need(plan.length===413&&ordinal.size===413&&owners.size===413&&plan.every(i=>owners.has(i))&&
    snapshot.items.length===orders.summary.tickets&&keys.every(Boolean)&&new Set(keys).size===keys.length&&
    new Set(snapshot.items.map(t=>t.owner.inn)).size===keys.length&&
    snapshot.items.every(t=>["parsed","fallback"].includes(t.state)&&ordinal.has(t.owner.inn)),"INCOMPLETE");
  const check=async()=>{
    await guard();
    need(read(sweep+"/ledger.json").equals(ledger)&&digest(cp)===original,"SOURCE_CHANGED");
  };
  await check();
  const dir=path.join(dataRoot,"saby-reviewed-cold-"+cp.saby_pass_state.xlsx_pipeline_id);
  const verified=[],unresolved=[],pending=[];
  let stopped=false,failures=0,profiles=0;
  for(const t of snapshot.items){
    if(t.state!=="fallback"||t.reason!=="parse_failed")continue;
    const n=ordinal.get(t.owner.inn),row=owners.get(t.owner.inn).row;
    const r=json(sweep+"/rejected-"+t.id+".json");
    if(r.reason!==mismatch)continue;
    const side=sweep+"/supplement-"+t.id+".json",file=sweep+"/name-review-"+t.id+".xlsx";
    if(!exists(file)||!exists(side)){unresolved.push({row:n,reason:"original_missing"});continue;}
    const e=json(side),data=read(file);
    if(acceptedLegalStatusProof(row)||t.owner.registered_alias||t.owner.saby_display){
      unresolved.push({row:n,reason:"owner_not_eligible"});continue;
    }
    const candidate=archivedCandidate({ticket:t,rejection:r,evidence:e,row,data});
    if(!candidate.ok){unresolved.push({row:n,reason:candidate.reason});continue;}
    const saved=dir+"/"+t.id+".json";
    const cached=exists(saved)?json(saved):null;
    let proof;
    if(cached){
      need(cached.ticket_id===t.id&&cached.receipt_key===t.receipt_key&&cached.source_sha256===r.file_sha256&&
        cached.supplement_sha256===digest(e),"CACHED_BINDING");
      proof=cached.proof;
    }else{
      if(stopped){unresolved.push({row:n,reason:"profile_limit"});continue;}
      await check();
      profiles++;
      proof=await readProfile(candidate.inn,candidate.kpp,candidate.name);
      if([401,403,429].includes(proof?.diagnostic?.http_status)||proof?.reason==="public_page_challenge")stopped=true;
      failures=["public_page_unavailable","http_status_not_ok","browser_context_unavailable"].includes(proof?.reason)?failures+1:0;
      if(failures>=3)stopped=true;
    }
    const v=candidate.verify(proof);
    report("FILE",{row:n,source:cached?"verified_copy":"saby_profile",verified:v.ok,reason:v.reason});
    if(!v.ok){
      need(!cached,"CACHE_INVALID");
      unresolved.push({row:n,reason:v.reason});continue;
    }
    await check();
    need(hash(read(file))===r.file_sha256&&digest(json(side))===digest(e)&&
      digest(json(sweep+"/rejected-"+t.id+".json"))===digest(r),"ARCHIVE_CHANGED");
    const importedAt=cached?cached.reviewed_at:new Date().toISOString();
    need(Number.isFinite(Date.parse(importedAt))&&Date.parse(importedAt)>=Date.parse(t.owner.verified_at)&&
      Date.parse(importedAt)<=Date.now(),"REVIEW_TIME");
    const record={version:1,reviewed_at:importedAt,kind:"saby_archive_review",ticket_id:t.id,receipt_key:t.receipt_key,
      source_sha256:r.file_sha256,supplement_sha256:digest(e),proof:v.proof,observation:v.observation};
    stageSabyReview(dir,record);
    need(digest(json(saved))===digest(record),"CACHE_CHANGED");
    verified.push(n);
    const parsed={...t,state:"parsed",file_sha256:r.file_sha256};
    delete parsed.reason;
    pending.push({n,parsed,observation:v.observation,importedAt});
  }
  let copy={final_result:structuredClone(cp.final_result)};
  const imported=[],copies=structuredClone(orders);
  // Register all candidate telephone claims before appending any number.
  // Never give the first row an advantage over a later competing claim.
  const competing=new Map();
  for(const {parsed,observation} of pending)for(const value of observation.contacts?.phones||[]){
    for(const {phone} of parsePhoneEntries(value)){
      if(!competing.has(phone))competing.set(phone,new Set());
      competing.get(phone).add(parsed.owner.inn);
    }
  }
  for(const {n,parsed,observation,importedAt} of pending){
    const checked=queue({...snapshot,items:snapshot.items.map(t=>t.id===parsed.id?parsed:t)}).items.find(t=>t.id===parsed.id);
    const result=applyOne(copy,checked,observation,importedAt);
    if(!result.trial){unresolved.push({row:n,reason:result.reason});continue;}
    const after=entries(result.trial).get(checked.owner.inn).row;
    if(phones(after).some(p=>competing.get(p)?.size>1&&!phones(owners.get(checked.owner.inn).row).includes(p))){
      unresolved.push({row:n,reason:"phone_conflict"});continue;
    }
    copy=result.trial;imported.push(n);
    const x=copies.rows.find(x=>x.row===n);
    need(x?.state==="fallback"&&x.reason===mismatch,"ORDER");
    x.state="parsed";delete x.reason;
  }
  await check();
  const result={verified,imported,unresolved,profiles,profiles_stopped:stopped,new_orders:0,new_downloads:0};
  if(partial){
    const accounted=[...imported,...unresolved.map(v=>v.row)];
    need(accounted.length===orders.summary.rejected&&new Set(accounted).size===accounted.length&&
      orders.rows.filter(t=>t.state==="fallback").every(t=>accounted.includes(t.row)),"MISSING_DECISION");
    result.partial=true;
    if(!exists(dir))fs.mkdirSync(dir,{mode:0o700});
    const st=fs.lstatSync(dir);
    need(st.isDirectory()&&st.uid===process.getuid()&&fs.realpathSync(dir)===dir&&!(st.mode&0o077),"DIRECTORY");
  }else if(!imported.length)return result;
  const before=buildAudit(cp,plan,orders,trace),after=buildAudit({...cp,...copy},plan,copies,trace);
  const delta=Object.fromEntries(Object.keys(before.coverage.filled).map(k=>[k,after.coverage.filled[k]-before.coverage.filled[k]]));
  need(Object.values(delta).every(x=>x>=0),"COVERAGE_LOST");
  const status=partial?{partial:true,pass_finished:false,pass:partial}:null;
  const folder=path.join(dir,(partial?"partial-":"result-")+digest([original,hash(ledger),verified,imported,unresolved,
    ...(partial?[status]:[])]).slice(0,20));
  const document={region:cp.region,...copy,review:{...status,verified,imported,unresolved,delta,source_sha256:original,ledger_sha256:hash(ledger)}};
  if(!exists(folder)){
    const tmp=fs.mkdtempSync(path.join(dir,".tmp-"));
    try{
      write(tmp+"/result.json",document,{once:true});
      const b=workbook({...cp,...copy},plan,{...after,cases:trace.cases,
        ...(partial?{review:{pass:partial,verified,imported,unresolved,orders:orders.summary}}:{})});
      write(tmp+"/result.xlsx",b,{once:true});
      write(tmp+"/manifest.json",{json:hash(read(tmp+"/result.json")),xlsx:hash(b)},{once:true});
      await check();
      fs.renameSync(tmp,folder);
    }finally{if(exists(tmp))fs.rmSync(tmp,{force:true,recursive:true});}
  }
  const m=json(folder+"/manifest.json"),book=read(folder+"/result.xlsx");
  need(m.json===hash(read(folder+"/result.json"))&&m.xlsx===hash(book)&&
    digest(json(folder+"/result.json"))===digest(document)&&
    readWorkbook(book,{type:"buffer",bookSheets:true}).SheetNames[0]==="Результаты Saby","OUTPUT");
  return {...result,folder,delta};
}
