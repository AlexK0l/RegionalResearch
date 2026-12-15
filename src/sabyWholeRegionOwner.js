// Explicit operator-pinned Saby-only whole-region sweep. The parent
// research is immutable, and no unrelated job changes its scheduler.
// This scope is deliberately separate from the historical one-pass
// acceptance and its first-pass stop boundary.
import {sabyEligibleRows,sabyWorkGaps,sabyFinancialGaps} from "./sabyEnrichment.js";
import {parsePhoneEntries} from "./phoneExport.js";
import {companyEmailCell} from "./emailContact.js";
import {validSabyPassCursor,SABY_FULL_CARD_STRATEGY,SABY_ALL_FLEETS_SCOPE,
  SABY_ALL_VEHICLE_CATEGORIES} from "./sabyVisitPolicy.js";
const uuid=x=>typeof x==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const flag=(env,k)=>String(env[k]??"false").toLowerCase()==="true";
const empty=x=>x==null||Array.isArray(x)&&x.length===0;
const counter=x=>x==null||Number(x)===0;
const need=(v,c)=>{if(!v)throw Error("SABY_WHOLE_REGION_"+c);};
const sheets=["direct_buyers","intermediaries","leasing"];
const version="owner_full_region_v1";
export function sabyWholeRegionBaseline(result){
  need(result&&sheets.every(k=>Array.isArray(result[k])),"RESULT");
  const commercial=sheets.reduce((n,k)=>n+result[k].length,0);
  const a=sabyEligibleRows(result,{includeAll:true,includeFinanceGaps:true,allCompanyFleets:true});
  const summary={commercial,eligible:a.eligible.length,invalid:a.invalid.length,duplicates:a.duplicates.length,
    unresolved:0,phones_missing:0,emails_missing:0,revenue_missing:0,employees_missing:0,
    fleet_missing:0,prior_saby_evidence:0};
  for(const entry of a.eligible){
    const row=entry.row,g=sabyWorkGaps(entry,{allVehicleCategories:true}),fin=sabyFinancialGaps(row);
    summary.unresolved+=Number(g.contacts||g.financials||g.trucks);
    summary.phones_missing+=Number(!parsePhoneEntries(row["Телефон"]).length);
    summary.emails_missing+=Number(!companyEmailCell(row));
    summary.revenue_missing+=Number(fin.revenue);
    summary.employees_missing+=Number(fin.employees);
    summary.fleet_missing+=Number(g.trucks);
    summary.prior_saby_evidence+=Number(Boolean(row.__evidence?.saby||row.__evidence?.saby_registry_bulk));
  }
  return summary;
}
export function sabyWholeRegionFreshSource(source){
  // Do not turn a completed or interrupted Saby sweep into a fresh
  // benchmark by deleting the cursor or its old facts. A full-research
  // checkpoint whose Saby stage never began is sufficient.
  return source&&String(source.source_mode||"full")==="full"&&["saby","completed"].includes(source.phase)&&
    (source.phase!=="completed"||source.saby_stats?.enabled!==true)&&
    source.saby_pass_state==null&&source.saby_whole_region_run==null&&
    empty(source.saby_attempted_inns)&&counter(source.saby_stats?.totalAttempts)&&
    counter(source.saby_stats?.processed)&&counter(source.saby_stats?.verified)&&
    counter(source.saby_stats?.review)&&counter(source.saby_stats?.phonesAdded)&&
    counter(source.saby_stats?.transportsAdded)&&counter(source.saby_stats?.xlsxMetrics?.sessions)&&
    counter(source.saby_stats?.xlsxMetrics?.acknowledged)&&
    counter(source.saby_stats?.xlsxMetrics?.parsed)&&
    source.saby_stats?.fullSweepCompleted!==true&&
    !source.saby_continuation_source_job_id&&!source.saby_continuation_root_job_id;
}
export function sabyWholeRegionOwnerScope(env,source,sourceJobId,{memoryResume=false,now=Date.now()}={}){
  const pin=String(env.SABY_STAGE12_WHOLE_REGION_SOURCE_JOB_ID||"").trim(),prior=source?.saby_whole_region_run;
  // A paused explicitly scoped job must not silently revert to poll
  // or start a fresh sweep after the operator changes the pin.
  if(prior&&source.phase==="saby"){
    need(prior.version===version&&uuid(prior.root_source_id)&&prior.root_source_id===pin&&
      prior.region===source.region&&source.source_mode==="saby"&&
      source.saby_continuation_root_job_id===pin&&Number.isFinite(Date.parse(prior.started_at))&&
      prior.baseline&&Number.isInteger(prior.baseline.eligible)&&prior.baseline.eligible>0,"PIN_CHANGED");
  }else if(!pin)return null;
  need(uuid(pin),"CONFIG");
  if(prior?.root_source_id===pin&&source.phase==="completed")need(false,"ALREADY_FINISHED");
  const continuing=Boolean(prior&&source.phase==="saby");
  if(!continuing&&sourceJobId!==pin)return null;
  need(!env.SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE,"CONFLICTING_ACCEPTANCE");
  need(flag(env,"SABY_STAGE12_ENABLED")&&flag(env,"SABY_STAGE12_XLSX_PIPELINE_ENABLED")&&
    flag(env,"SABY_COMPANY_REGISTRY_ENABLED")&&flag(env,"SABY_COMPANY_REGISTRY_BULK_ENABLED")&&
    flag(env,"SABY_STAGE12_FIRST_RESULT_ENABLED")&&flag(env,"SABY_STAGE12_FLEET_AVAILABILITY_RETRY_ENABLED")&&
    String(env.SABY_STAGE12_LOOKUP_OVERLAP||"poll").toLowerCase()==="poll"&&
    Number(env.SABY_MAX_COMPANIES||0)===0,"CONFIG");
  let marker;
  if(continuing){
    const s=source.saby_pass_state;
    // A crash before creating the first cursor is also resumable.
    if(s!=null)need(validSabyPassCursor(s)&&s.strategy===SABY_FULL_CARD_STRATEGY&&
      s.fleet_scope===SABY_ALL_FLEETS_SCOPE&&s.fleet_categories===SABY_ALL_VEHICLE_CATEGORIES&&
      uuid(s.xlsx_pipeline_id)&&[0,1,2].includes(s.phase_index),"CURSOR");
    marker=structuredClone(prior);
  }else{
    need(!memoryResume&&sabyWholeRegionFreshSource(source),"NOT_FRESH");
    const baseline=sabyWholeRegionBaseline(source.final_result);
    need(baseline.eligible>0&&baseline.unresolved>0,"NO_PENDING");
    marker={version,root_source_id:pin,region:source.region,started_at:new Date(now).toISOString(),baseline};
  }
  return {marker,env:{...env,SABY_STAGE12_LOOKUP_OVERLAP:"owner",
    SABY_STAGE12_EXPORT_MAX_PENDING:"1",SABY_STAGE12_XLSX_PROFILE_MODE:"isolated",
    SABY_STAGE12_CATALOG_LINK_RESOLVER_ENABLED:"false",
    SABY_INTERNAL_OWNER_ACCEPTANCE_FIRST_PASS:"false",SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE:"",
    SABY_FULL_CARD_PASS_ENABLED:"true",SABY_ALL_COMPANY_FLEETS_ENABLED:"true",
    SABY_ALL_VEHICLE_CATEGORIES_ENABLED:"true",SABY_MAX_COMPANIES:"0",
    GIRBO_STAGE_ENABLED:"false",STAGE13_AI_SABY_ONLY_ENABLED:"false"}};
}
