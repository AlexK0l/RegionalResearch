#!/usr/bin/env node
// One end-to-end real-data acceptance of the integrated automatic catalog
// preflight. The already stopped Ryazan checkpoint is strictly read-only.
// Only validated additive registry sources and durable acquisition/receipt
// ledgers may be written. No paid requests, card visits or new research.
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {createHash} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {withSabyBrowser} from "../src/sabyBrowser.js";
import {openSabyCompanyRegistry} from "../src/sabyCompanyRegistry.js";
import {sabyRegistryRuntimeConfig} from "../src/sabyCompanyRegistryRuntime.js";
import {sabyRegistryBulkPolicy} from "../src/sabyCompanyRegistryBulk.js";
import {auditSabyRegistryOptimization} from "../src/sabyCompanyRegistryOptimizationAudit.js";
import {acquireSabyRegionalCatalog,catalogRestorePending,catalogTargetPlan,sabyCatalogAutoPolicy} from "../src/sabyBulkCatalogRuntime.js";
import {sabyEligibleRows,sabyInn,sabyWorkGaps,sabyHasWork,reconcileStoredSabyPhones} from "../src/sabyEnrichment.js";
import {createSabyStage12PhoneClaims} from "../src/sabyStage12PhoneClaims.js";
import {parsePhoneEntries} from "../src/phoneExport.js";
import {sabyFleetScope,sabyVehicleCategoryScope,SABY_ALL_FLEETS_SCOPE,SABY_ALL_VEHICLE_CATEGORIES,validSabyPassCursor} from "../src/sabyVisitPolicy.js";
import {fullCardLedger,fullCardNeeds} from "../src/sabyFullCardPolicy.js";
import {SABY_FULL_CARD_STRATEGY} from "../src/sabyPassCursor.js";
import {acceptedLegalStatusProof} from "../src/qualificationSafety.js";
const region="Рязанская область",child="fa909203-f44f-45e0-934f-7aa8b6cd3ba4";
const env={...process.env,SABY_CATALOG_AUTO_ENABLED:"true",SABY_CATALOG_AUTO_MAX_ROWS:"100000",
  SABY_CATALOG_AUTO_ROW_BUDGET:"100000",SABY_CATALOG_AUTO_MAX_BATCHES:"1",
  SABY_CATALOG_AUTO_MIN_TARGETS:"12",SABY_CATALOG_AUTO_BUDGET_MS:"180000",
  SABY_INTERNAL_OWNER_ACCEPTANCE_FIRST_PASS:"false",SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE:"",
  SABY_CATALOG_AUTO_STATE_DIR:"/opt/regionalresearch/data/saby-catalog-acquisition",
  SABY_REUSE_CATALOG_HISTORY_ENABLED:"false",SABY_CATALOG_AUTO_DIAGNOSTICS:"true"};
const need=(ok,c)=>{if(!ok)throw Error("SABY_CATALOG_ACCEPTANCE_"+c);};
const out=(kind,value)=>console.log(kind+" "+JSON.stringify(value));
function load(){
  const db=new DatabaseSync("/opt/regionalresearch/data/checkpoints.sqlite",{readOnly:true});
  try{
    db.exec("PRAGMA query_only=ON;PRAGMA busy_timeout=5000;PRAGMA cache_size=-8192;");
    const m=db.prepare("SELECT region,phase,status,updated_at,length(CAST(payload AS BLOB)) bytes FROM research_checkpoints WHERE id=?").get(child);
    need(m?.region===region&&m.phase==="saby"&&m.status==="resumable"&&m.bytes<=64*1024*1024,"CHECKPOINT");
    const payload=db.prepare("SELECT payload FROM research_checkpoints WHERE id=?").get(child).payload;
    const cp=JSON.parse(payload),state=cp.saby_pass_state;
    need(validSabyPassCursor(state)&&state.strategy===SABY_FULL_CARD_STRATEGY&&state.planned_inns.length===413&&
      state.phase_index===1&&state.attempted.filter(x=>x.startsWith("full:")).length===413&&
      state.attempted.filter(x=>x.startsWith("retry:")).length===50,"CURSOR");
    return {cp,stamp:{updated_at:m.updated_at,sha256:createHash("sha256").update(payload).digest("hex")}};
  }finally{db.close();}
}
function pending(cp){
  const state=structuredClone(cp.saby_pass_state),result=structuredClone(cp.final_result),planned=new Set(state.planned_inns),attempted=new Set(state.attempted);
  // Identical in-memory phone reconciliation to the read-only audit;
  // never edit the durable checkpoint or infer new company attempts.
  const restoredFrom=new Map(["direct_buyers","intermediaries","leasing"].flatMap(k=>result[k]||[])
    .map(row=>[row,new Set(parsePhoneEntries(row["Телефон"]).map(x=>x.phone))]));
  reconcileStoredSabyPhones(result);
  createSabyStage12PhoneClaims({result,tracked:state.xlsx_phone_additions,restoredFrom}).initialReconciliation();
  const counts=fullCardLedger(state),allVehicleCategories=sabyVehicleCategoryScope({},state)===SABY_ALL_VEHICLE_CATEGORIES;
  return sabyEligibleRows(result,{includeAll:true,includeFinanceGaps:true,
    allCompanyFleets:sabyFleetScope({},state)===SABY_ALL_FLEETS_SCOPE}).eligible.filter(e=>{
      const inn=sabyInn(e.row["ИНН"]),proof=state.scoped_empty_searches?.[inn];
      if(!planned.has(inn)||attempted.has("retry:"+inn)||acceptedLegalStatusProof(e.row))return false;
      if(proof?.kind==="scoped_exact_query_empty_v1"&&proof.name===String(e.row["Организация"]||"").trim()&&
         attempted.has("full:"+inn)&&Object.hasOwn(state.full_card_attempts,"full:"+inn))return false;
      return sabyHasWork(fullCardNeeds(sabyWorkGaps(e,{allVehicleCategories}),"retry",counts.get(inn)));
    });
}
function measure(cfg,policy,cp){
  const registry=openSabyCompanyRegistry({...cfg,readOnly:true});
  try{return {registry:registry.summary(),audit:auditSabyRegistryOptimization(registry,cp.final_result,cp.saby_pass_state,{policy})};}
  finally{registry.close();}
}
async function main(){
  need(process.argv.includes("--accept-native-export"),"EXPLICIT_EXPORT");
  const cfg=sabyRegistryRuntimeConfig(env),policy=sabyRegistryBulkPolicy(env),auto=sabyCatalogAutoPolicy(env);
  need(cfg?.filename==="/opt/regionalresearch/data/saby_companies.sqlite"&&policy&&auto,"CONFIG");
  let {cp,stamp}=load();
  const before=measure(cfg,policy,cp),entries=pending(cp),cycleId=cp.saby_pass_state.xlsx_pipeline_id;
  need(entries.length===before.audit.before.visits&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(cycleId),"PLAN");
  out("CATALOG_ACCEPTANCE_BEFORE",before);
  const reader=openSabyCompanyRegistry({...cfg,readOnly:true});
  try{
    const plan=catalogTargetPlan(entries,reader,auto);
    out("CATALOG_ACCEPTANCE_PLAN",{pending:entries.length,general_field_targets:plan.pendingInns.length,
      groups:plan.groups.map(g=>({code:g.category.code,targets:g.targetInns.length})),
      max_rows:auto.maxRows,row_budget:auto.rowBudget,max_batches:auto.maxBatches});
  }finally{reader.close();}
  cp=null;global.gc?.();
  let result,error;
  const profile=await fs.mkdtemp(path.join(os.tmpdir(),"rr-saby-catalog-acceptance-"));
  const started=performance.now();
  try{
    result=await withSabyBrowser(async({context,page})=>acquireSabyRegionalCatalog({context,page,env,region,cycleId,entries,
      emit:x=>out("CATALOG_ACCEPTANCE_EVENT",x)}),{env:{...env,SABY_PROFILE_DIR:profile},acceptDownloads:true});
  }catch(e){error=/^SABY_[A-Z0-9_]+$/.test(e?.message||"")?e.message:"CATALOG_ACCEPTANCE_BROWSER_FAILED";}
  finally{await fs.rm(profile,{recursive:true,force:true});}
  out("CATALOG_ACCEPTANCE_RESULT",{...result,...(error?{error}:{}),elapsed_ms:Math.round(performance.now()-started)});
  global.gc?.();
  const latest=load();
  need(JSON.stringify(stamp)===JSON.stringify(latest.stamp),"CHECKPOINT_CHANGED");
  const after=measure(cfg,policy,latest.cp);
  out("CATALOG_ACCEPTANCE_AFTER",after);
  out("CATALOG_ACCEPTANCE_EFFECT",{visits_avoided:before.audit.after.visits-after.audit.after.visits,
    searches_avoided:before.audit.after.search_required-after.audit.after.search_required,
    contacts_avoided:before.audit.after.contacts-after.audit.after.contacts,
    financials_avoided:before.audit.after.financials-after.audit.after.financials,
    fleet_avoided:before.audit.after.trucks-after.audit.after.trucks,
    new_sources:after.registry.sources-before.registry.sources,new_observations:after.registry.observations-before.registry.observations,
    new_companies:after.registry.companies-before.registry.companies,
    checkpoint_unchanged:true,openai_requests:0,browser_card_visits:0,restore_pending:catalogRestorePending(env)});
  need(after.audit.after.trucks===before.audit.after.trucks,"FLEET_CHANGED");
  need(!catalogRestorePending(env),"RESTORE_REQUIRED");
  if(error||!result||!["completed","partial_region"].includes(result.status)||!(result.ordered>0||result.restored>0)){
    console.log("CATALOG_ACCEPTANCE_NOT_CERTIFIED");
    process.exitCode=2;
  }else console.log("CATALOG_ACCEPTANCE_NATIVE_IMPORTED");
}
main().catch(e=>{console.error(/^SABY_[A-Z0-9_]+$/.test(e?.message||"")?e.message:"CATALOG_ACCEPTANCE_FAILED");process.exitCode=2;});
