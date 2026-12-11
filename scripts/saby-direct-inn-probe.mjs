#!/usr/bin/env node
// Native acceptance: all eight reported cases, then ONE genuinely needed
// active-company report via the existing durable production receipt store.
// No checkpoint/CRM mutation, no repeated order, no paid AI calls.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {withSabyBrowser,openSabyExportCard,SabyReview} from "../src/sabyBrowser.js";
import {readSabyIndividualOwner} from "../src/sabyIndividualLookup.js";
import {readDirectSabyCatalog} from "../src/sabyDirectSearchCatalog.js";
import {sabyInn,sabyNameMatches,sabyEligibleRows,sabyWorkGaps,applySabyEnrichment} from "../src/sabyEnrichment.js";
import {createSabyStage12ExcelSession} from "../src/sabyStage12ExcelPipeline.js";
import {readSabyStage12LocalReceipts} from "../src/sabyStage12ExportStore.js";
import {saveSabyRegistryRow} from "../src/sabyCompanyRegistryRuntime.js";
import {acceptedLegalStatusProof} from "../src/qualificationSafety.js";
import {parsePhoneEntries} from "../src/phoneExport.js";
const dbPath="/opt/regionalresearch/data/checkpoints.sqlite",source="fa909203-f44f-45e0-934f-7aa8b6cd3ba4";
const sweep="d902599a-3838-4beb-bdf7-2dd77cbbba31",region="Рязанская область";
const targets=["6228050120","6219009206","4811024948","6208010746","6214007773","6225005658","6229069211","6208009349"];
const need=(x,c)=>{if(!x)throw Error("SABY_DIRECT_ACCEPTANCE_"+c);};
const out=(kind,value)=>console.log(kind+" "+JSON.stringify(value));
function snapshot(){
 const db=new DatabaseSync(dbPath,{readOnly:true});
 try{
   db.exec("PRAGMA query_only=ON;PRAGMA busy_timeout=5000;PRAGMA cache_size=-8192;");
   for(const table of ["queued_research_jobs","memory_paused_jobs"])need(db.prepare("SELECT count(*) n FROM "+table).get().n===0,"QUEUE");
   const original=db.prepare("SELECT region,phase,status,payload,updated_at FROM research_checkpoints WHERE id=?").get(source);
   need(original?.region===region&&original.phase==="saby"&&original.status==="resumable","SOURCE");
   const latest=db.prepare("SELECT id,region,phase,status,updated_at,payload FROM research_checkpoints WHERE region=? AND phase='saby' AND status='resumable' ORDER BY updated_at DESC,id DESC LIMIT 1").get(region);
   need(latest&&Buffer.byteLength(latest.payload)<=64*1024*1024,"LATEST");
   const p=JSON.parse(latest.payload),cursor=p.saby_pass_state;
   need(cursor?.xlsx_pipeline_id===sweep&&cursor.phase_index===1&&cursor.planned_inns?.length===413&&Array.isArray(cursor.attempted),"CURSOR");
   const result=p.final_result,all=["direct_buyers","intermediaries","leasing"].flatMap(k=>result?.[k]||[]);
   const cases=targets.map(inn=>{
     const rows=all.filter(r=>sabyInn(r["ИНН"])===inn);
     need(rows.length===1,"CASE_IDENTITY");const row=rows[0];
     return {inn,name:String(row["Организация"]||"").trim(),sourceRow:row};
   });
   const attempted=new Set(cursor.attempted),planned=new Set(cursor.planned_inns);
   const controls=sabyEligibleRows(result,{includeAll:true,allCompanyFleets:true}).eligible.flatMap(entry=>{
     const row=entry.row,inn=sabyInn(row["ИНН"]);
     const gaps=sabyWorkGaps(entry,{allVehicleCategories:true});
     if(inn.length!==10||!planned.has(inn)||attempted.has("retry:"+inn)||!gaps.trucks||acceptedLegalStatusProof(row)||targets.includes(inn))return [];
     return [{inn,name:String(row["Организация"]||"").trim(),sourceRow:row,entry,gaps}];
   });
   const phoneOwners=new Map();
   for(const row of all)for(const {phone} of parsePhoneEntries(row["Телефон"])){
     if(!phoneOwners.has(phone))phoneOwners.set(phone,new Set());phoneOwners.get(phone).add(row);
   }
   // Prefer pending positive controls whose source already has a
   // recent verified Saby navigation/identity, not another municipal
   // or ambiguous entity. The probe still performs an ordinary query.
   controls.sort((a,b)=>{
     const score=c=>Number(c.sourceRow.__evidence?.saby?.inn===c.inn)*4+
       Number(c.sourceRow.__evidence?.saby_navigation_hint?.inn===c.inn)*2+
       Number(/^\d{9}$/.test(String(c.sourceRow["КПП"]||"")));
     return score(b)-score(a);
   });
   return {cases,controls,phoneOwners,stamp:{id:latest.id,updated_at:latest.updated_at,
      sha256:createHash("sha256").update(latest.payload).digest("hex"),
      original_sha256:createHash("sha256").update(original.payload).digest("hex")}};
 }finally{db.close();}
}
const safeReason=e=>e instanceof SabyReview?e.code:/^SABY_[A-Z0-9_]+$/.test(e?.message||"")?e.message:"PROBE_FAILED";
const business=new Set(["card_legal_name_unverified","card_kpp_conflict","card_kpp_unverified","card_branch_scope_unverified","company_ceased","search_confirmed_empty","search_ambiguous"]);
async function probe(page,c,settings){
 const began=performance.now();let outcome,verified=null;
 out("DIRECT_INN_CASE",{inn:c.inn,expected_name:c.name});
 try{
   verified=await openSabyExportCard(page,c,settings,{sourceRow:{"ИНН":c.inn,"Организация":c.name,
     ...(c.sourceRow["КПП"]?{"КПП":c.sourceRow["КПП"]}:{})},onEvent:e=>out("DIRECT_INN_EVENT",e)});
   need(await verified.verifyOwner(),"OWNER_CHANGED");
   outcome={status:"verified",inn:c.inn};
 }catch(e){outcome={status:business.has(safeReason(e))?"business_review":"technical_review",inn:c.inn,reason:safeReason(e)};}
 const own=await readSabyIndividualOwner(page,c.inn);
 const list=await readDirectSabyCatalog(page,c.inn);
 const result={...outcome,card:own?{scoped_owner:true,title:own.title,kpp:own.kpp,ceased:own.ceased,
   branch:own.branch,head_tab:own.headTab,name_match:sabyNameMatches(c.name,own.title)}:null,
   list:list?{exact_query:list.inputExact,active_filters:list.chips,raw_blocks:list.rawChips,
     active_empty:list.activeEmpty,other_empty:list.emptyOther,visible_rows:list.visibleRows,
     dedicated_inn_cells:list.innCells,exact_rows:list.rows.length,panel_open:list.panelOpen,
     busy:list.busy}:null,elapsed_ms:Math.round(performance.now()-began)};
 out("DIRECT_INN_RESULT",result);
 return {result,verified};
}
async function main(){
 need(process.argv.includes("--accept-native-report"),"EXPLICIT");
 const initial=snapshot(),cases=initial.cases,results=[],controls=[];
 const profile=await fs.mkdtemp(path.join(os.tmpdir(),"rr-saby-direct-inn-"));
 const start=performance.now();
 const env={...process.env,SABY_PROFILE_DIR:profile,SABY_PUBLIC_IDENTITY_FALLBACK_ENABLED:"true",
   SABY_STAGE12_FIRST_RESULT_ENABLED:"true",SABY_STAGE12_LOOKUP_OVERLAP:"owner",
   SABY_STAGE12_CATALOG_LINK_RESOLVER_ENABLED:"false"};
 let native={status:"not_run",new_exports:0,parsed:0};
 try{
   await withSabyBrowser(async({page,context,settings})=>{
     const lookup={...settings,exportFirstResult:true,exportResolveObservedLink:false,
       exportDetailRecovery:false,reuseCatalogHistory:true};
     for(const c of cases){
       // Even a single-company failure does not hide the rest of the
       // batch. A shared authentication/browser loss ends the run only.
       const x=await probe(page,c,lookup);results.push(x.result);
       global.gc?.();
       if(page.isClosed())break;
     }
     // Complete the positive end-to-end control even if an isolated
     // diagnostic case remains unresolved. Do not mask failures:
     // final certification separately requires all eight cases.
     if(results.length!==cases.length||page.isClosed())return;
     const storeOpts={directory:path.resolve(env.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports"),account:settings.login,sweepId:sweep};
     const local=await readSabyStage12LocalReceipts(storeOpts);
     need(local,"EXISTING_LEDGER");
     const known=new Set(local.items().map(t=>t.owner.inn));
     // Prefer a truly unvisited pending active target, without a prior
     // native ticket. At most five read-only controls to locate one.
     for(const c of initial.controls.filter(x=>!known.has(x.inn)).slice(0,5)){
       const x=await probe(page,c,lookup);controls.push(x.result);
       if(x.result.status!=="verified"||x.result.card?.ceased!==false||x.result.card?.branch!==false)continue;
       const verified=x.verified;let parsed=0,orders=0;
       const session=await createSabyStage12ExcelSession({page,context,settings:lookup,env,sweepId:sweep,
         phoneOwners:initial.phoneOwners,
         // Reuse only the fresh independently checked actual control
         // card; the real owner/receipt pipeline controls every Save.
         openCard:async(p,r,s,o)=>{
           if(p===page&&r.inn===c.inn&&p.url()===verified.owner.source_url&&await verified.verifyOwner())return verified;
           return openSabyExportCard(p,r,s,o);
         },
         onEvent:e=>{
           if(e.stage==="stage12_export_in_flight")orders++;
           if(e.stage==="stage12_export_parsed")parsed++;
           out("DIRECT_NATIVE_EVENT",e);
         }});
       try{
         need(session.authenticated&&session.exportsEnabled&&!session.recoveryRotation,"EXPORT_GUARD");
         const task={entry:c.entry,row:c.sourceRow,inn:c.inn,key:"retry:"+c.inn,
           sections:{contacts:c.gaps.contacts,financials:c.gaps.financials,trucks:true,
             fullCard:true,combinedDetails:true}};
         const report=await session.collectWindow([task]);
         const result=report.outcomes.find(o=>o.key===task.key);
         native={status:"unconfirmed",inn:c.inn,new_exports:orders,parsed,rotate:!!report.rotate,
           outcome_error:result?.error?safeReason(result.error):null};
         if(result?.record?.identity?.verified===true&&result.record.identity.inn===c.inn&&
            result.record.identity.kpp===verified.owner.kpp&&sabyNameMatches(c.name,result.record.identity.name)){
           // Same strict importer and registry projection as production.
           // Write only the separate registry and the already durable
           // native receipt; the original checkpoint remains byte-identical.
           const clone=structuredClone(c.sourceRow);
           const applied=applySabyEnrichment(clone,result.record,{phoneOwners:initial.phoneOwners,transport:c.entry.transport});
           need(applied.status==="ok","RECORD_OWNER");
           const saved=saveSabyRegistryRow(env,clone,{sweepId:sweep,region});
           native={...native,status:parsed===1&&orders===1&&saved?"verified_native":
             orders===0&&saved?"verified_card_only":"unconfirmed",registry_saved:!!saved};
         }
       }finally{await session.close();}
       // A fully verified visible fleet may need no Excel. In that
       // case we may examine the next already-pending control. Any
       // potential native order, uncertainty or rotation ends the run.
       if(native.status!=="verified_card_only"||native.new_exports!==0||native.rotate)break;
     }
   },{env,acceptDownloads:true});
 }finally{await fs.rm(profile,{recursive:true,force:true});}
 const last=snapshot();
 need(JSON.stringify(initial.stamp)===JSON.stringify(last.stamp),"CHECKPOINT_CHANGED");
 const first=results.find(x=>x.inn==="6228050120"),conflict=results.find(x=>x.inn==="6219009206"),branch=results.find(x=>x.inn==="4811024948");
 const lookupCertified=results.length===cases.length&&first?.card?.ceased===true&&first.card.name_match===true&&
   conflict?.card?.scoped_owner===true&&!!branch?.card?.scoped_owner&&
   results.every(x=>x.status!=="technical_review");
 const certified=lookupCertified&&native.status==="verified_native";
 out("DIRECT_INN_ACCEPTANCE_COMPLETE",{cases:results.length,expected_cases:cases.length,
   verified:results.filter(x=>x.status==="verified").length,
   business_reviews:results.filter(x=>x.status==="business_review").length,
   technical_reviews:results.filter(x=>x.status==="technical_review").length,
   controls:controls.length,lookup_certified:lookupCertified,native,certified,
   elapsed_ms:Math.round(performance.now()-start),checkpoint_unchanged:true,openai_requests:0});
 if(!certified)process.exitCode=2;
}
main().catch(e=>{console.error(/^SABY_[A-Z0-9_]+$/.test(e?.message||"")?e.message:"DIRECT_INN_ACCEPTANCE_FAILED");process.exitCode=2;});
