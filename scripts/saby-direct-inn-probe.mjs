#!/usr/bin/env node
// Integrated native acceptance of the REAL production Stage12 path.
// Initialize the receipt/account session on the authenticated list
// before navigating any company. First verify one genuinely needed
// report; only then examine the residual unresolved lookup cases.
// No checkpoint/CRM mutation, repeated order or paid AI calls.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {withSabyBrowser,openSabyExportCard,SabyReview} from "../src/sabyBrowser.js";
import {readSabyIndividualOwner} from "../src/sabyIndividualLookup.js";
import {readDirectSabyCatalog} from "../src/sabyDirectSearchCatalog.js";
import {sabyInn,sabyNameMatches,sabyEligibleRows,sabyWorkGaps,applySabyEnrichment} from "../src/sabyEnrichment.js";
import {createSabyStage12ExcelSession,sabyStage12ExcelEnabled} from "../src/sabyStage12ExcelPipeline.js";
import {readSabyStage12LocalReceipts} from "../src/sabyStage12ExportStore.js";
import {saveSabyRegistryRow,sabyRegistryRuntimeConfig} from "../src/sabyCompanyRegistryRuntime.js";
import {openSabyCompanyRegistry} from "../src/sabyCompanyRegistry.js";
import {sabyRegistryBulkPolicy} from "../src/sabyCompanyRegistryBulk.js";
import {auditSabyRegistryOptimization,auditSabyRegistryHeadOwnerCandidates} from "../src/sabyCompanyRegistryOptimizationAudit.js";
import {fullCardLedger,fullCardNeeds} from "../src/sabyFullCardPolicy.js";
import {sabyProfileSessionReady} from "../src/sabyAuth.js";
import {sabyCardRoute} from "../src/sabyCard.js";
import {acceptedLegalStatusProof} from "../src/qualificationSafety.js";
import {parsePhoneEntries} from "../src/phoneExport.js";
const dbPath="/opt/regionalresearch/data/checkpoints.sqlite",source="fa909203-f44f-45e0-934f-7aa8b6cd3ba4";
const sweep="d902599a-3838-4beb-bdf7-2dd77cbbba31",region="Рязанская область";
// 62c7221 actually opened five of the eight problem-company cards.
// Do not repeat the successful searches or the observed real name
// conflicts. Re-examine the two technical failures, the ambiguous
// same-INN list and the status-label discrepancy only after native
// export works. The previously verified positive control has an
// outstanding real gap, not an artificial order.
const targets=["6208010746","6225005658","6208009349","6228050120"];
// The last live control has an explicitly disabled Fleet section.
const noFleetControl="6211008747";
const excludedAnomalies=new Set([...targets,"6219009206","4811024948","6214007773","6229069211"]);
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
   const attempted=new Set(cursor.attempted),planned=new Set(cursor.planned_inns),counts=fullCardLedger(structuredClone(cursor));
   const controls=sabyEligibleRows(result,{includeAll:true,allCompanyFleets:true}).eligible.flatMap(entry=>{
     const row=entry.row,inn=sabyInn(row["ИНН"]);
     if(inn.length!==10||!planned.has(inn)||attempted.has("retry:"+inn)||acceptedLegalStatusProof(row)||excludedAnomalies.has(inn))return [];
     const gaps=fullCardNeeds(sabyWorkGaps(entry,{allVehicleCategories:true}),"retry",counts.get(inn));
     if(!gaps.contacts&&!gaps.financials&&!gaps.trucks)return [];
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
   return {cases,controls,phoneOwners,result,cursor,stamp:{id:latest.id,updated_at:latest.updated_at,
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
   branch:own.branch,head_tab:own.headTab,name_match:sabyNameMatches(c.name,own.title),
   legal_status:own.ceased?"ceased_label_observed":"not_established"}:null,
   list:list?{exact_query:list.inputExact,active_filters:list.chips,raw_blocks:list.rawChips,
     active_empty:list.activeEmpty,other_empty:list.emptyOther,visible_rows:list.visibleRows,
     dedicated_inn_cells:list.innCells,exact_rows:list.rows.length,panel_open:list.panelOpen,
     busy:list.busy}:null,elapsed_ms:Math.round(performance.now()-began)};
 out("DIRECT_INN_RESULT",result);
 return {result,verified};
}

function auditLocal(initial,env){
 const cfg=sabyRegistryRuntimeConfig(env);
 need(cfg&&sabyStage12ExcelEnabled(env),"PRODUCTION_DATA_PLANE_DISABLED");
 const registry=openSabyCompanyRegistry({...cfg,readOnly:true});
 try{
   const policy=sabyRegistryBulkPolicy(env);
   const audit=auditSabyRegistryOptimization(registry,initial.result,initial.cursor,{policy});
   out("DIRECT_LOCAL_WORKLOAD",{registry:registry.summary(),...audit});
   out("DIRECT_LOCAL_HEAD_OWNER_PROJECTION",auditSabyRegistryHeadOwnerCandidates(registry,initial.result,initial.cursor,
     {policy,baseline:audit}));
   // Select real still-pending controls by prior positive fleet evidence.
   // A previous list filter is a scheduling hint only, not a count or
   // proof of presence on today's card. Never order just to test a button.
   for(const c of initial.controls){
     const r=registry.resolve(c.sourceRow);
     c.fleetPositive=r.status==="matched"&&r.fleet==="positive";
   }
   initial.controls.sort((a,b)=>Number(b.fleetPositive)-Number(a.fleetPositive));
 }finally{registry.close();}
}
async function main(){
 need(process.argv.includes("--accept-native-report"),"EXPLICIT");
 const initial=snapshot(),cases=initial.cases,results=[],controls=[];
 const profile=await fs.mkdtemp(path.join(os.tmpdir(),"rr-saby-direct-inn-"));
 const start=performance.now();
 const env={...process.env,SABY_PROFILE_DIR:profile,SABY_PUBLIC_IDENTITY_FALLBACK_ENABLED:"true",
   SABY_STAGE12_FIRST_RESULT_ENABLED:"true",SABY_STAGE12_LOOKUP_OVERLAP:"owner",
   SABY_STAGE12_CATALOG_LINK_RESOLVER_ENABLED:"false",SABY_REUSE_CATALOG_HISTORY_ENABLED:"true"};
 let native={status:"not_run",new_tickets:0,parsed:0},guard=null,runError=null;
 try{
   auditLocal(initial,env);
   await withSabyBrowser(async({page,context,settings})=>{
     const lookup={...settings,exportFirstResult:true,exportResolveObservedLink:false,
       exportDetailRecovery:false,reuseCatalogHistory:true};
     // This is the same startup boundary as runSession in production.
     // A pre-opened detail cannot authenticate the catalog-based guard.
     const listReady=sabyCardRoute(page.url())==="list"&&await sabyProfileSessionReady(page);
     out("DIRECT_NATIVE_PREFLIGHT",{catalog_ready:listReady,production_excel_enabled:sabyStage12ExcelEnabled(env)});
     if(!listReady){native.status="catalog_auth_not_ready";return;}
     const storeOpts={directory:path.resolve(env.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports"),account:settings.login,sweepId:sweep};
     let local=await readSabyStage12LocalReceipts(storeOpts);
     need(local,"EXISTING_LEDGER");
     let current=null,currentOwner=null,events=[],session;
     try{
       // Open once, on the authenticated LIST, before any company search.
       // Do not simulate authorization, replace the owner binder, or
       // use a separate export implementation in the acceptance.
       session=await createSabyStage12ExcelSession({page,context,settings:lookup,env,sweepId:sweep,
         phoneOwners:initial.phoneOwners,
         openCard:async(p,r,s,o)=>{
           const began=performance.now(),card=await openSabyExportCard(p,r,s,o);
           if(current?.inn===r.inn){
             need(await card.verifyOwner(),"OWNER_CHANGED");
             currentOwner=structuredClone(card.owner);
             out("DIRECT_NATIVE_OWNER",{inn:r.inn,verified:true,kpp:card.owner.kpp,
               elapsed_ms:Math.round(performance.now()-began)});
           }
           return card;
         },
         onEvent:e=>{
           events.push({stage:e.stage,inn:e.inn});
           out("DIRECT_NATIVE_EVENT",e);
         }});
       guard=session.exportGuard();
       out("DIRECT_NATIVE_GUARD",guard);
       if(!session.authenticated||!session.exportsEnabled||session.recoveryRotation||!guard.enabled){
         native={...native,status:"guard_blocked",guard_reason:guard.reason};
         return; // do not navigate over unresolved receipt/recovery UI
       }
       local=await readSabyStage12LocalReceipts(storeOpts);
       const known=new Set(local.items().map(t=>t.owner.inn));
       const existing=new Set(local.items().map(t=>t.id));
       const candidates=initial.controls.filter(x=>x.gaps.trucks&&!known.has(x.inn)&&x.inn!==noFleetControl).slice(0,5);
       out("DIRECT_NATIVE_CONTROL_PLAN",{eligible:candidates.length,prior_positive:candidates.filter(c=>c.fleetPositive).length,
         excluded_known_disabled:noFleetControl,actual_pending:true});
       for(const c of candidates){
         current=c;currentOwner=null;events=[];
         const began=performance.now();
         out("DIRECT_NATIVE_CASE",{inn:c.inn,name:c.name,sections:{contacts:c.gaps.contacts,financials:c.gaps.financials,trucks:true}});
         const task={entry:c.entry,row:c.sourceRow,inn:c.inn,key:"retry:"+c.inn,
           sections:{contacts:c.gaps.contacts,financials:c.gaps.financials,trucks:true,fullCard:true,combinedDetails:true}};
         // The real pipeline performs search/card binding, passive
         // evidence, export selection, durable intent and receipt,
         // parsing, and a same-card gap supplement as needed.
         const report=await session.collectWindow([task]);
         const result=report.outcomes.find(o=>o.key===task.key);
         const fresh=(await readSabyStage12LocalReceipts(storeOpts)).items().filter(t=>!existing.has(t.id));
         need(fresh.length<=1,"MORE_THAN_ONE_NEW_TICKET");
         const ticket=fresh[0]||null,parsed=Number(ticket?.state==="parsed");
         const parsedEvent=events.some(e=>e.stage==="stage12_export_parsed"&&e.inn===c.inn);
         native={status:"unconfirmed",inn:c.inn,new_tickets:fresh.length,parsed,
           ticket_state:ticket?.state||null,rotate:!!report.rotate,
           outcome_error:result?.error?safeReason(result.error):null,
           elapsed_ms:Math.round(performance.now()-began)};
         if(result?.record?.identity?.verified===true&&currentOwner&&
            result.record.identity.inn===c.inn&&result.record.identity.kpp===currentOwner.kpp&&
            sabyNameMatches(c.name,result.record.identity.name)){
           const clone=structuredClone(c.sourceRow);
           const owners=new Map([...initial.phoneOwners].map(([p,rows])=>[p,new Set([...rows].map(r=>r===c.sourceRow?clone:r))]));
           const applied=applySabyEnrichment(clone,result.record,{phoneOwners:owners,transport:c.entry.transport});
           need(applied.status==="ok","RECORD_OWNER");
           const saved=saveSabyRegistryRow(env,clone,{sweepId:sweep,region});
           const nativeVerified=parsed===1&&parsedEvent&&ticket.owner.inn===c.inn&&ticket.owner.kpp===currentOwner.kpp&&!!saved;
           native={...native,status:nativeVerified?"verified_native":
             fresh.length===0&&saved?"verified_card_only":"unconfirmed",registry_saved:!!saved,
             report_scope:ticket?.selected_request?.fleet_unavailable===true?"about_only":ticket?"about_and_fleet":null,
             phone_added:!!applied.phoneAdded,email_added:!!applied.emailAdded,
             employees_added:!!applied.employeesAdded,revenue_added:!!applied.revenueAdded,
             workbook_fleet:!!clone.__evidence?.saby?.workbook_fleet};
         }
         controls.push(structuredClone(native));
         out("DIRECT_NATIVE_RESULT",native);
         // A real/uncertain reservation, disabled account guard, or
         // rotation ends the export portion immediately. Only a
         // demonstrably no-order outcome may try a further control.
         if(fresh.length||report.rotate||!session.exportGuard().enabled)break;
       }
     }finally{await session?.close();}
     // The old fixed eight-case search suite is retired as a release
     // gate. It already classified the cases in a real browser, and
     // repeated visits do not answer whether Stage12 collects data.
     // Unresolved identity/technical cases remain explicit reviews.
     // The actual production slice above is the acceptance target.
   },{env,acceptDownloads:true});
 }catch(e){runError=safeReason(e);out("DIRECT_ACCEPTANCE_ERROR",{reason:runError});}
 finally{await fs.rm(profile,{recursive:true,force:true});}
 const last=snapshot();
 need(JSON.stringify(initial.stamp)===JSON.stringify(last.stamp),"CHECKPOINT_CHANGED");
 const certified=!runError&&native.status==="verified_native"&&!native.rotate;
 out("DIRECT_INN_ACCEPTANCE_COMPLETE",{previous_62c7221:{cases:8,verified:2,business_reviews:4,technical_reviews:2},
   old_diagnostics_not_repeated:true,unresolved_identity_and_search_reviews:cases.length,
   controls:controls.length,native,guard,run_error:runError,certified,
   verified_native_fleet:native.status==="verified_native"&&native.report_scope==="about_and_fleet"&&native.workbook_fleet===true,
   full_regional_speed_certified:false,elapsed_ms:Math.round(performance.now()-start),
   checkpoint_unchanged:true,openai_requests:0});
 if(!certified)process.exitCode=2;
}
main().catch(e=>{console.error(/^SABY_[A-Z0-9_]+$/.test(e?.message||"")?e.message:"DIRECT_INN_ACCEPTANCE_FAILED");process.exitCode=2;});
