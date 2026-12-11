#!/usr/bin/env node
// One bounded native acceptance of the actual user-reported individual
// search failures, not another full retry sweep. No export button,
// source import, checkpoint write or paid request. The individual
// catalog filter is intentionally cleared by the new search workflow.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {withSabyBrowser,openSabyExportCard,SabyReview} from "../src/sabyBrowser.js";
import {scanSabyPrivateRegistryOwner,recoverSabyDetailRequisitePair} from "../src/sabyPublicIdentityFallback.js";
import {readDirectSabyCatalog} from "../src/sabyDirectSearchCatalog.js";
import {sabyCardRoute} from "../src/sabyCard.js";
import {sabyInn,sabyNameMatches} from "../src/sabyEnrichment.js";
const dbPath="/opt/regionalresearch/data/checkpoints.sqlite";
const source="fa909203-f44f-45e0-934f-7aa8b6cd3ba4";
const targets=["6228050120","6219009206","4811024948","6208010746","6214007773","6225005658","6229069211","6208009349"];
const need=(x,c)=>{if(!x)throw Error("SABY_DIRECT_PROBE_"+c);};
const out=(kind,value)=>console.log(kind+" "+JSON.stringify(value));
function snapshot(){
 const db=new DatabaseSync(dbPath,{readOnly:true});
 try{
   db.exec("PRAGMA query_only=ON;PRAGMA busy_timeout=5000;PRAGMA cache_size=-8192;");
   for(const table of ["queued_research_jobs","memory_paused_jobs"])need(db.prepare("SELECT count(*) n FROM "+table).get().n===0,"QUEUE");
   const row=db.prepare("SELECT region,phase,status,payload,updated_at FROM research_checkpoints WHERE id=?").get(source);
   need(row?.region==="Рязанская область"&&row.phase==="saby"&&row.status==="resumable"&&Buffer.byteLength(row.payload)<=64*1024*1024,"SOURCE");
   const latest=db.prepare("SELECT id,updated_at,length(CAST(payload AS BLOB)) bytes FROM research_checkpoints WHERE region=? ORDER BY updated_at DESC,id DESC LIMIT 1").get(row.region);
   const p=JSON.parse(row.payload);
   const all=["direct_buyers","intermediaries","leasing"].flatMap(k=>p.final_result?.[k]||[]);
   const cases=targets.map(inn=>{
     const rows=all.filter(r=>sabyInn(r["ИНН"])===inn);
     const names=[...new Set(rows.map(r=>String(r["Организация"]||"").trim()).filter(Boolean))];
     const kpps=[...new Set(rows.map(r=>String(r["КПП"]||"").trim()).filter(k=>/^\d{9}$/.test(k)))];
     need(names.length===1&&kpps.length<=1,"CASE_IDENTITY");
     return {inn,name:names[0],sourceRow:{"ИНН":inn,"Организация":names[0],...(kpps.length?{"КПП":kpps[0]}:{})}};
   });
   return {cases,stamp:{updated_at:row.updated_at,sha256:createHash("sha256").update(row.payload).digest("hex"),latest}};
 }finally{db.close();}
}
async function cardEvidence(page,inn,name){
 if(sabyCardRoute(page.url())!=="detail")return null;
 const scoped=await page.evaluate(scanSabyPrivateRegistryOwner,{inn}).catch(()=>null);
 if(!scoped)return {scoped_owner:false};
 const pair=recoverSabyDetailRequisitePair(scoped.text,inn);
 // Exact own card title and KPP only; no director, contacts, raw body,
 // URLs, account metadata, or unrelated organization values.
 return {scoped_owner:true,title:scoped.title,name_match:sabyNameMatches(name,scoped.title),
   kpp:pair.kpp||null,pair_reason:pair.reason||null,
   ceased_label:/(?:^|\n)\s*Деятельность прекращена\s*(?:\n|$)/u.test(scoped.text),
   head_tab_visible:/(?:^|\n)\s*Головная компания\s*(?:\n|$)/u.test(scoped.text)};
}
async function main(){
 need(process.argv.includes("--read-only-probe"),"EXPLICIT");
 const initial=snapshot(),cases=initial.cases;
 const profile=await fs.mkdtemp(path.join(os.tmpdir(),"rr-saby-direct-inn-"));
 const start=performance.now(),results=[];
 const env={...process.env,SABY_PROFILE_DIR:profile,SABY_PUBLIC_IDENTITY_FALLBACK_ENABLED:"true"};
 try{
   await withSabyBrowser(async({page,settings})=>{
     const lookup={...settings,exportFirstResult:true,exportResolveObservedLink:false,
       exportDetailRecovery:false,directSearchDiagnostics:true};
     for(const c of cases){
       const began=performance.now();
       out("DIRECT_INN_CASE",{inn:c.inn,expected_name:c.name,expected_kpp:c.sourceRow["КПП"]||null});
       let outcome;
       try{
         const card=await openSabyExportCard(page,c,lookup,{sourceRow:c.sourceRow,onEvent:e=>out("DIRECT_INN_EVENT",e)});
         need(await card.verifyOwner(),"OWNER_CHANGED");
         outcome={status:"verified",inn:c.inn,kpp:card.owner.kpp,name:card.owner.name};
       }catch(e){
         outcome={status:"review",inn:c.inn,reason:e instanceof SabyReview?e.code:
           /^SABY_[A-Z0-9_]+$/.test(e?.message||"")?e.message:"PROBE_FAILED"};
       }
       const card=await cardEvidence(page,c.inn,c.name);
       const list=await readDirectSabyCatalog(page,c.inn);
       const result={...outcome,card,list:list?{inputExact:list.inputExact,filter_chips:list.chips,
         active_empty:list.activeEmpty,other_empty:list.emptyOther,busy:list.busy}:null,
         elapsed_ms:Math.round(performance.now()-began)};
       results.push(result);out("DIRECT_INN_RESULT",result);
       // A failed shared catalog preflight is systemic, not eight
       // independent company failures. Do not repeat the same action.
       if(result.reason==="search_input_failed"&&!result.card&&!result.list?.inputExact){
         out("DIRECT_INN_SYSTEMIC_STOP",{reason:result.reason,remaining:cases.length-results.length});
         break;
       }
       global.gc?.();
     }
   },{env,acceptDownloads:false});
 }finally{await fs.rm(profile,{recursive:true,force:true});}
 const last=snapshot();
 need(JSON.stringify(initial.stamp)===JSON.stringify(last.stamp),"CHECKPOINT_CHANGED");
 const first=results.find(x=>x.inn==="6228050120"),nameConflict=results.find(x=>x.inn==="6219009206");
 const complete=results.length===cases.length&&first?.status==="verified"&&first.card?.ceased_label===true&&
   (nameConflict?.status==="verified"||nameConflict?.card?.scoped_owner===true&&nameConflict.card.name_match===false)&&
   !results.some(x=>["search_input_failed","search_scan_error","search_loading_stalled","search_service_unavailable","PROBE_FAILED"].includes(x.reason));
 out("DIRECT_INN_PROBE_COMPLETE",{cases:results.length,expected_cases:cases.length,
   verified:results.filter(x=>x.status==="verified").length,reviews:results.filter(x=>x.status==="review").length,
   ceased_case_verified:first?.status==="verified"&&first.card?.ceased_label===true,
   name_conflict_examined:!!nameConflict?.card?.scoped_owner,
   certified:complete,elapsed_ms:Math.round(performance.now()-start),checkpoint_unchanged:true,exports:0,openai_requests:0});
 if(!complete){console.log("DIRECT_INN_PROBE_NOT_CERTIFIED");process.exitCode=2;}
}
main().catch(e=>{console.error(/^SABY_[A-Z0-9_]+$/.test(e?.message||"")?e.message:"DIRECT_INN_PROBE_FAILED");process.exitCode=2;});
