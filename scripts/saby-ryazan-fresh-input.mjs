#!/usr/bin/env node
// Prepare a separate Stage12-only input, never modify the original
// completed study. Prefer a demonstrably untouched same-lineage Stage11
// snapshot with the same roster. Otherwise remove only old native Saby
// contributions on a copy; this is a derived, not exact historical, input.
import {DatabaseSync} from "node:sqlite";
import {createHash,randomUUID} from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {parsePhoneEntries,formatPhoneCell} from "../src/phoneExport.js";
import {parseEmailEntries,formatEmailCell,companyEmailCell} from "../src/emailContact.js";
import {sabyInn,sabyEligibleRows,sabyWorkGaps,sabyHasWork} from "../src/sabyEnrichment.js";
import {acceptedLegalStatusProof} from "../src/qualificationSafety.js";
import {validateSabyOnlySource,sabyOnlyConfigReady,sabyOwnerAcceptanceEnv} from "../src/sabyOnlyContinuation.js";
import {sabyWholeRegionOwnerScope,sabyWholeRegionBaseline,sabyWholeRegionFreshSource} from "../src/sabyWholeRegionOwner.js";

const sheets=["direct_buyers","intermediaries","leasing"];
const fields=["Телефон","Электронная почта","Выручка последнего подтвержденного года","Численность"];
const maxBytes=64*1024*1024;
const sha=x=>createHash("sha256").update(x).digest("hex");
const uid=x=>typeof x==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const need=(v,c)=>{if(!v)throw Error("SABY_FRESH_"+c);};
const list=x=>Array.isArray(x)?x:[];
const rows=x=>sheets.flatMap(k=>x[k]);
const key=(r,k)=>JSON.stringify([k,String(r.__canonical_id||""),String(r["ИНН"]||"").trim(),String(r["Организация"]||"").trim()]);
const roster=x=>sha(JSON.stringify(sheets.flatMap(k=>x[k].map(r=>key(r,k))).sort()));
const shape=x=>x&&[...sheets,"statistics"].every(k=>Array.isArray(x[k]));
const cleanComment=x=>String(x??"").split(/\r?\n/).filter(s=>!/^Saby:\s*/iu.test(s.trim())).join("\n");
const cleanTransport=x=>String(x??"").split(/\r?\n/).filter(s=>!/^Saby\s*\((?:грузовые|автопарк)\)\s*:/iu.test(s.trim())).join("\n").trim();
const numeric=x=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=0?x:
  typeof x==="string"&&/^\d+$/.test(x.trim())&&Number.isSafeInteger(Number(x))?Number(x):null;
const nativeUrl=x=>{try{return new URL(String(x||"")).hostname.toLowerCase()==="profile.saby.ru";}catch{return false;}};
const sourceUrl=x=>{try{const u=new URL(String(x||""));return ["http:","https:"].includes(u.protocol)&&!nativeUrl(x);}catch{return false;}};
const phoneSet=x=>new Set(parsePhoneEntries(x).map(v=>v.phone));
const emailSet=x=>new Set((Array.isArray(x)?x:[x]).flatMap(v=>parseEmailEntries(v)));
const add=(set,values)=>{for(const x of values)set.add(x);};
const output=(kind,value)=>console.error(kind+" "+JSON.stringify(value));

function independentEvidence(row){
  const e=row.__evidence||{},inn=sabyInn(row["ИНН"]),phones=new Set(),emails=new Set();
  const finance=Object.fromEntries(fields.slice(2).map(k=>[k,new Set()]));
  const valid=f=>inn&&String(f?.inn||"").trim()===inn&&sourceUrl(f?.source_url)&&
    !/saby/i.test(String(f?.method||""));
  const facts=[...list(e.identity_observed_facts),...list(e.public_contact_facts),
    ...list(e.pre_saby_financial_facts),...list(e.priority_recovery_facts)];
  for(const f of facts){
    if(!valid(f))continue;
    if(f.field==="Телефон")add(phones,phoneSet(f.value));
    if(["Email","email","Электронная почта"].includes(f.field))add(emails,emailSet(f.value));
    if(finance[f.field]&&numeric(f.value)!==null)finance[f.field].add(numeric(f.value));
  }
  if(valid(e.contact_verification))add(phones,phoneSet(e.contact_verification.phone));
  // Existing official FNS evidence was accepted before or independently
  // of native Saby. Keep its exact accepted amount, not a guessed value.
  const g=e.girbo_finance_backfill;
  if(g?.inn===inn&&g.source==="GIR_BO"&&g.verification==="matching_official_search_and_published_annual_report"&&
    sourceUrl(g.source_url)&&numeric(g.revenue_rub)!==null&&g.projection&&
    sha(JSON.stringify(g.projection))===g.projection_sha256&&g.projection.inn===inn)
    finance[fields[2]].add(numeric(g.revenue_rub));
  // The earlier Stage10 email evidence field is separate from the Saby
  // mergeCompanyEmail() path, which writes the visible cell instead.
  add(emails,emailSet(e.email));
  return {phones,emails,finance};
}

export function deriveFreshInput(original){
  need(shape(original),"RESULT_SHAPE");
  const result=structuredClone(original);
  const counts={rows:0,native_rows_removed:0,bulk_rows_removed:0,navigation_rows_removed:0,
    phones_removed:0,emails_removed:0,revenue_reset:0,employees_reset:0,transport_rows_reset:0,
    independently_retained_overlapping_phones:0,independently_retained_overlapping_emails:0};
  for(const r of rows(result)){
    counts.rows++;
    const e=r.__evidence||{},inn=sabyInn(r["ИНН"]),old=e.saby,bulk=e.saby_registry_bulk;
    if(old)need(inn&&old.inn===inn,"OLD_NATIVE_OWNER");
    if(bulk)need(inn&&bulk.inn===inn,"OLD_BULK_OWNER");
    const independent=independentEvidence(r);
    const oldPhones=phoneSet([...list(old?.phones),...list(old?.phone_details).map(x=>x?.phone),
      ...list(bulk?.added_phones)]);
    const oldEmails=emailSet([...list(old?.emails),...list(bulk?.added_emails)]);
    // Do not infer that every contact on a verified card was added by
    // Stage12. An exact independent same-owner observation wins.
    const beforePhones=parsePhoneEntries(r["Телефон"]);
    const retainedPhones=beforePhones.filter(v=>!oldPhones.has(v.phone)||independent.phones.has(v.phone));
    counts.phones_removed+=beforePhones.length-retainedPhones.length;
    counts.independently_retained_overlapping_phones+=retainedPhones.filter(v=>oldPhones.has(v.phone)).length;
    if(retainedPhones.length!==beforePhones.length)
      r["Телефон"]=formatPhoneCell(retainedPhones.map(v=>v.phone+(v.department?" ("+v.department+")":"")));
    const beforeEmails=parseEmailEntries(companyEmailCell(r));
    const retainedEmails=beforeEmails.filter(x=>!oldEmails.has(x)||independent.emails.has(x));
    counts.emails_removed+=beforeEmails.length-retainedEmails.length;
    counts.independently_retained_overlapping_emails+=retainedEmails.filter(x=>oldEmails.has(x)).length;
    if(old||bulk||retainedEmails.length!==beforeEmails.length){
      r["Электронная почта"]=formatEmailCell(retainedEmails);
      // Remove only the old email fallbacks that would resurrect an
      // excluded address. Preserve the independent email evidence.
      if(Object.hasOwn(r,"Email"))r.Email=formatEmailCell(parseEmailEntries(r.Email).filter(x=>retainedEmails.includes(x)));
      if(Object.hasOwn(e,"email"))e.email=formatEmailCell(parseEmailEntries(e.email).filter(x=>retainedEmails.includes(x)));
      r.__comment=cleanComment(r.__comment).replace(/^Email:[ \t]*[^\r\n]*$/gim,
        "Email: "+(retainedEmails.join("; ")||"не найден"));
    }else if(r.__comment!==undefined)r.__comment=cleanComment(r.__comment);
    const known={
      [fields[2]]:[numeric(old?.financials?.revenue_rub)],
      [fields[3]]:[numeric(old?.financials?.employees),numeric(bulk?.added_employees)]
    };
    for(const f of fields.slice(2)){
      const n=numeric(r[f]);
      if(n!==null&&known[f].includes(n)&&!independent.finance[f].has(n)){
        r[f]="";counts[f===fields[2]?"revenue_reset":"employees_reset"]++;
      }
    }
    for(const field of ["Наличие транспорта","TORGBOX"]){
      if(!Object.hasOwn(r,field))continue;
      const prior=String(r[field]??""),next=cleanTransport(prior);
      if(prior.trim()!==next){r[field]=next;counts.transport_rows_reset++;}
    }
    if(old)counts.native_rows_removed++;
    if(bulk)counts.bulk_rows_removed++;
    if(e.saby_navigation_hint)counts.navigation_rows_removed++;
    delete e.saby;delete e.saby_registry_bulk;delete e.saby_navigation_hint;
    if(Array.isArray(e.source_urls))e.source_urls=e.source_urls.filter(x=>!nativeUrl(x));
    r.__evidence=e;
  }
  need(roster(original)===roster(result),"ROSTER_CHANGED");
  return {result,counts};
}
function untouchedStage11(p,expectedRoster){
  if(!p||String(p.source_mode||"full")!=="full"||!["contacts","saby","completed"].includes(p.phase)||
    p.stage11_completed!==true&&!["saby","completed"].includes(p.phase)||!p.contact_stats||
    !shape(p.final_result)||roster(p.final_result)!==expectedRoster||
    p.saby_pass_state!=null||list(p.saby_attempted_inns).length||
    list(p.saby_completed_inns).length||p.saby_whole_region_run||
    p.saby_continuation_source_job_id||p.saby_continuation_root_job_id||
    p.saby_stats?.enabled===true||p.saby_stats?.fullSweepCompleted===true)return false;
  for(const k of ["totalAttempts","processed","verified","review","phonesAdded","transportsAdded"])
    if(Number(p.saby_stats?.[k]||0)!==0)return false;
  return rows(p.final_result).every(r=>!r.__evidence?.saby&&!r.__evidence?.saby_registry_bulk&&
    !r.__evidence?.saby_navigation_hint&&
    !String(r.__comment||"").split(/\r?\n/).some(x=>/^Saby:\s*/iu.test(x.trim()))&&
    cleanTransport(r["Наличие транспорта"])===String(r["Наличие транспорта"]??"").trim());
}
function openRead(){
  const db=new DatabaseSync(path.resolve(process.env.CHECKPOINT_DB_PATH||"data/checkpoints.sqlite"),{readOnly:true});
  db.exec("PRAGMA query_only=ON;PRAGMA busy_timeout=5000;PRAGMA cache_size=-8192;");
  return db;
}
function readPayload(db,id){
  const r=db.prepare("SELECT CASE WHEN length(CAST(payload AS BLOB))<=? THEN payload END AS payload FROM research_checkpoints WHERE id=?").get(maxBytes,id);
  need(r?.payload,"SOURCE_PAYLOAD");
  return {p:JSON.parse(r.payload),digest:sha(r.payload)};
}
function pending(result){
  return sabyEligibleRows(result,{includeAll:true,includeFinanceGaps:true,allCompanyFleets:true}).eligible
    .filter(e=>sabyHasWork(sabyWorkGaps(e,{allVehicleCategories:true})))
    .map(e=>sabyInn(e.row["ИНН"]));
}
function validatePrepared(p,id,env){
  const v={...env,SABY_STAGE12_WHOLE_REGION_SOURCE_JOB_ID:id,SABY_ALL_COMPANY_FLEETS_ENABLED:"true",SABY_ALL_VEHICLE_CATEGORIES_ENABLED:"true"};
  const checked=validateSabyOnlySource(p,{contactFirst:true,env:v});
  need(checked.ok&&sabyOnlyConfigReady(v)&&sabyWholeRegionFreshSource(checked.checkpoint),"SOURCE_VALIDATION");
  const effective=sabyOwnerAcceptanceEnv(v,checked.checkpoint,id);
  const scope=sabyWholeRegionOwnerScope(effective,checked.checkpoint,id);
  need(scope?.env.SABY_STAGE12_LOOKUP_OVERLAP==="owner"&&scope.env.SABY_INTERNAL_OWNER_ACCEPTANCE_FIRST_PASS==="false"&&
    scope.env.STAGE13_AI_SABY_ONLY_ENABLED==="false"&&scope.env.GIRBO_STAGE_ENABLED==="false"&&
    checked.pending===p.saby_deferred_inns.length,"SCOPED_CONFIG");
  return checked;
}
function selftest(){
  const r={"Организация":"ООО Альфа","ИНН":"7707083893","__canonical_id":"k1",
    "Телефон":"74951234567; 74951234568","Электронная почта":"public@example.org; old@example.org",
    "Выручка последнего подтвержденного года":1000,"Численность":17,"Наличие транспорта":"Сведения этапа 4\nSaby (автопарк): 10",
    __comment:"Email: public@example.org; old@example.org\nSaby: old record",
    __evidence:{contact_verification:{inn:"7707083893",phone:"74951234567",source_url:"https://example.org"},
      email:"public@example.org",saby:{inn:"7707083893",phones:["74951234567","74951234568"],emails:["old@example.org"],
        financials:{revenue_rub:1000,employees:17}}}};
  const original={direct_buyers:[r],intermediaries:[],leasing:[],statistics:[]},before=JSON.stringify(original);
  const a=deriveFreshInput(original),b=a.result.direct_buyers[0];
  need(JSON.stringify(original)===before&&b["Телефон"]==="74951234567"&&
    companyEmailCell(b)==="public@example.org"&&b["Численность"]===""&&
    b["Выручка последнего подтвержденного года"]===""&&b["Наличие транспорта"]==="Сведения этапа 4"&&
    !b.__evidence.saby&&!b.__comment.includes("Saby:"),"SELFTEST");
  output("SABY_FRESH_SELFTEST_OK",{original_unchanged:true});
}
async function prepare(sourceId,file){
  const db=openRead();
  try{
    const original=readPayload(db,sourceId),p=original.p;
    need(p.phase==="completed"&&p.saby_stats?.fullSweepCompleted===true&&
      p.saby_pass_state?.phase_index===2&&shape(p.final_result),"COMPLETED_SOURCE");
    const currentRoster=roster(p.final_result),root=String(p.saby_continuation_root_job_id||"");
    const family=uid(root)?db.prepare("SELECT created_at FROM research_checkpoints WHERE id=? AND region=?").get(root,p.region)?.created_at:null;
    const metadata=db.prepare("SELECT id,created_at FROM research_checkpoints WHERE region=? AND mode='full' AND phase IN ('contacts','saby','completed') ORDER BY updated_at DESC LIMIT 50").all(p.region);
    let exact=null;
    for(const m of metadata){
      if(m.id!==root&&(!family||m.created_at!==family))continue;
      output("SABY_FRESH_CHECK_ARCHIVE",{checkpoint_id:m.id});
      const v=db.prepare("SELECT CASE WHEN length(CAST(payload AS BLOB))<=? THEN payload END AS payload FROM research_checkpoints WHERE id=?").get(maxBytes,m.id);
      if(!v?.payload)continue;
      const q=JSON.parse(v.payload);
      if(untouchedStage11(q,currentRoster)){exact={id:m.id,digest:sha(v.payload),p:q};break;}
      if(typeof global.gc==="function")global.gc();
    }
    const derived=exact?null:deriveFreshInput(p.final_result),result=exact?exact.p.final_result:derived.result;
    const source=exact?exact.p:p;
    const id=randomUUID(),now=new Date().toISOString(),work=pending(result);
    const ceased=sabyEligibleRows(result,{includeAll:true,includeFinanceGaps:true,allCompanyFleets:true}).eligible.filter(e=>work.includes(sabyInn(e.row["ИНН"]))&&acceptedLegalStatusProof(e.row)).length;
    need(work.length>0&&roster(result)===currentRoster,"EMPTY_OR_CHANGED_PLAN");
    const summary={method:exact?"exact_saved_pre_saby":"derived_from_completed_result",
      exact_historical_input:Boolean(exact),previous_checkpoint_id:sourceId,previous_checkpoint_sha256:original.digest,
      ...(exact?{archived_input_id:exact.id,archived_input_sha256:exact.digest}:{}),
      roster_sha256:currentRoster,baseline:sabyWholeRegionBaseline(result),planned:work.length-ceased,legal_cessation_skipped:ceased,
      ...(derived?{removed_prior_contributions:derived.counts}:{}),
      preserved_registry:true,new_saby_attempts:0,new_openai_requests:0};
    const contactStats={...source.contact_stats};
    delete contactStats.final_phone_coverage;
    const cp={version:1,pipeline_version:p.pipeline_version,region:p.region,source_mode:"full",phase:"saby",
      stage11_completed:true,completed_stage:9,completed_final_batches:p.completed_final_batches||0,
      final_result:result,final_quality_gate:source.final_quality_gate||result.final_quality_gate||null,
      contact_stats:contactStats,api_usage:p.api_usage||null,
      saby_stats:{enabled:false,processed:0,totalAttempts:0},
      saby_completed_inns:[],saby_deferred_inns:work,saby_attempted_inns:[],
      saby_restart_input:{version:1,prepared_source_id:id,...summary},created_at:now,updated_at:now};
    // Prepare against the exact post-install scoped configuration, even
    // when the already installed target was set to global owner mode by
    // the earlier full-research installer. Register checks the real env.
    validatePrepared(cp,id,{...process.env,SABY_STAGE12_LOOKUP_OVERLAP:"poll",
      SABY_STAGE12_OWNER_ACCEPTANCE_SOURCE_JOB_ID:"",SABY_STAGE12_OWNER_ACCEPTANCE_SWEEP_ID:"",
      SABY_INTERNAL_OWNER_ACCEPTANCE_FIRST_PASS:"false",SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE:""});
    const bytes=JSON.stringify(cp);
    need(Buffer.byteLength(bytes)<=maxBytes,"PREPARED_SIZE");
    await fs.writeFile(file,bytes,{flag:"wx",mode:0o600});
    return {prepared_source_id:id,prepared_sha256:sha(bytes),...summary};
  }finally{db.close();}
}
async function register(sourceId,file,id,digest){
  const raw=await fs.readFile(file,"utf8"),cp=JSON.parse(raw);
  need(uid(id)&&sha(raw)===digest&&cp.saby_restart_input?.prepared_source_id===id&&
    cp.saby_restart_input?.previous_checkpoint_id===sourceId,"PREPARED_DIGEST");
  const db=openRead();
  try{
    const prev=readPayload(db,sourceId);
    need(prev.digest===cp.saby_restart_input.previous_checkpoint_sha256&&
      roster(prev.p.final_result)===roster(cp.final_result),"ORIGINAL_CHANGED");
    need(!db.prepare("SELECT 1 FROM research_checkpoints WHERE id=?").get(id),"ID_EXISTS");
    for(const t of ["queued_research_jobs","memory_paused_jobs"])
      need(db.prepare("SELECT count(*) n FROM "+t).get().n===0,"QUEUE_BUSY");
  }finally{db.close();}
  need(process.env.SABY_STAGE12_WHOLE_REGION_SOURCE_JOB_ID===id&&
    process.env.SABY_STAGE12_LOOKUP_OVERLAP==="poll"&&
    !process.env.SABY_STAGE12_OWNER_ACCEPTANCE_SOURCE_JOB_ID&&
    !process.env.SABY_STAGE12_OWNER_ACCEPTANCE_SWEEP_ID&&
    process.env.SABY_ALL_COMPANY_FLEETS_ENABLED==="true"&&process.env.SABY_ALL_VEHICLE_CATEGORIES_ENABLED==="true",
    "ACTUAL_CONFIG_MISMATCH");
  validatePrepared(cp,id,process.env);
  const {saveCheckpoint}=await import("../src/checkpointStore.js");
  const saved=await saveCheckpoint(id,cp);
  need(saved?.sqliteSaved===true,"SAVE_FAILED");
  const verify=openRead();
  try{
    const x=readPayload(verify,id);
    need(x.p.saby_restart_input?.prepared_source_id===id&&
      roster(x.p.final_result)===cp.saby_restart_input.roster_sha256&&
      readPayload(verify,sourceId).digest===cp.saby_restart_input.previous_checkpoint_sha256,"SAVED_PROOF");
    return {prepared_source_id:id,payload_sha256:x.digest,previous_checkpoint_unchanged:true};
  }finally{verify.close();}
}

async function rollback(sourceId,file,id,digest){
  const raw=await fs.readFile(file,"utf8"),cp=JSON.parse(raw);
  need(uid(id)&&sha(raw)===digest&&cp.saby_restart_input?.prepared_source_id===id&&
    cp.saby_restart_input?.previous_checkpoint_id===sourceId,"ROLLBACK_INPUT_DIGEST");
  // Run under the application's UID so SQLite WAL/SHM permissions
  // are not changed by a root rollback process.
  const db=new DatabaseSync(path.resolve(process.env.CHECKPOINT_DB_PATH||"data/checkpoints.sqlite"));
  try{
    db.exec("PRAGMA busy_timeout=10000;BEGIN IMMEDIATE;");
    try{
      for(const t of ["queued_research_jobs","memory_paused_jobs"])
        need(db.prepare("SELECT count(*) n FROM "+t).get().n===0,"ROLLBACK_QUEUE_BUSY");
      const prev=readPayload(db,sourceId);
      need(prev.digest===cp.saby_restart_input.previous_checkpoint_sha256,"ROLLBACK_ORIGINAL_CHANGED");
      const r=db.prepare("SELECT payload,phase,status FROM research_checkpoints WHERE id=?").get(id);
      if(r){
        need(sha(r.payload)===digest&&r.phase==="saby"&&r.status==="resumable","ROLLBACK_NEW_SOURCE_CHANGED");
        need(db.prepare("DELETE FROM research_checkpoints WHERE id=? AND payload=?").run(id,r.payload).changes===1,
          "ROLLBACK_DELETE");
      }
      db.exec("COMMIT");
      return {prepared_source_id:id,removed:Boolean(r),previous_checkpoint_unchanged:true};
    }catch(error){try{db.exec("ROLLBACK");}catch{}throw error;}
  }finally{db.close();}
}

if(process.argv[1]&&path.resolve(process.argv[1])===path.resolve(fileURLToPath(import.meta.url))){
  try{
    const [mode,sourceId,file,id,digest]=process.argv.slice(2);
    selftest();
    need(uid(sourceId)&&typeof file==="string"&&path.isAbsolute(file),"ARGUMENTS");
    const value=mode==="prepare"?await prepare(sourceId,file):
      mode==="register"?await register(sourceId,file,id,digest):
      mode==="rollback"?await rollback(sourceId,file,id,digest):null;
    need(value,"MODE");
    await new Promise((ok,fail)=>process.stdout.write(JSON.stringify(value)+"\n",e=>e?fail(e):ok()));
    process.exit(0);
  }catch(e){console.error(/^[A-Z][A-Z0-9_]{2,100}$/.test(e?.message||"")?e.message:"SABY_FRESH_INPUT_FAILED",e?.name||"Error");process.exit(2);}
}
