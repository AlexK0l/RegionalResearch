// Fresh public FNS evidence for the tightly scoped name check. The original
// report and catalog can locate the entity, but do not supply a new alias.
// Use both public endpoints. Never read a workbook, order, or write a row.
import {isDeepStrictEqual} from "node:util";
import {selectGirBoOrganization,selectGirBoAnnualReport,verifyGirBoStructuredReport} from "./girBoBackfill.js";
import {createGirBoLookup} from "./girBoLookup.js";
import {sabyOfficialBulkOwner} from "./sabyOfficialBulkOwner.js";
import {eligibleRegistrationHint} from "./sabyRegistrationHint.js";
import {sameRegisteredName} from "./sabyIndependentNameBridge.js";

const reject=reason=>({ok:false,reason});
const allowedErrors=new Set(["GIRBO_HTTP_UNAVAILABLE","GIRBO_RATE_LIMITED","GIRBO_HTTP_DENIED",
  "GIRBO_CIRCUIT_OPEN","GIRBO_REQUEST_BUDGET","GIRBO_DEADLINE","GIRBO_RESPONSE_UNPROVEN","JOB_CANCELLED"]);
export function newSabyNameLookup(signal){
  // The process-wide source rate limiter and cooldown are shared with finance.
  return createGirBoLookup({signal,maxRequests:2,maxDurationMs:18000,metric:()=>{}});
}

export async function freshGirBoNames({row,inn,kpp,ogrn,title,candidate,lookup,now=Date.now()}){
  const annual=sabyOfficialBulkOwner(row,{now});
  const anchor=annual||eligibleRegistrationHint({row,inn,kpp,title,candidate});
  if(!anchor||anchor.inn!==inn||anchor.kpp!==kpp||anchor.ogrn!==ogrn||
    row["ИНН"]!==inn||!lookup)return reject("anchor_conflict");
  try{
    const search=await lookup.search(inn);
    const org=selectGirBoOrganization(row,search);
    if(org.status!=="candidate")return reject(org.reason);
    if(org.ogrn!==ogrn||org.inn!==inn)return reject("search_identifier_conflict");
    if(org.status_code!=="ACTIVE")return reject("not_active");
    const prior=row.__evidence?.girbo_finance_backfill?.projection;
    if(annual&&prior.organization_id!==org.organization_id)return reject("organization_changed");
    const year=new Date(now).getUTCFullYear()-1;
    if(String(org.search_summary?.period)!==String(year))return reject("no_recent_report");
    const reports=await lookup.reports(org.organization_id);
    const item=selectGirBoAnnualReport(row,org,reports,{year});
    if(item.status!=="candidate")return reject(item.reason);
    if(item.year!==year||item.inn!==inn||item.ogrn!==ogrn||item.kpp!==kpp||
       Date.parse(item.published_date)>now)return reject("report_scope_conflict");
    const verified=verifyGirBoStructuredReport(item);
    if(verified.status!=="verified")return reject(verified.reason);
    const {registered_names:pair,...fresh}=verified.projection;
    if(annual){
      // A legacy projection may have omitted names only. Do not silently
      // switch the report, correction number, reporting entity or amount.
      const {registered_names:old,...saved}=prior;
      if(!isDeepStrictEqual(saved,fresh)||old&&(!sameRegisteredName(old.full_name,pair.full_name)||
        !sameRegisteredName(old.short_name,pair.short_name)))return reject("prior_report_changed");
    }
    if([pair.full_name,pair.short_name].some(v=>typeof v!=="string"||!v.trim()||v.length>300||
      /[<>\/;\r\n]|филиал|представительств|обособленн|подразделени/iu.test(v)))return reject("unsafe_title");
    return {ok:true,record:{inn,kpp,ogrn,...pair},projection_sha256:verified.projection_sha256};
  }catch(e){
    return reject(allowedErrors.has(e?.message)?e.message:"lookup_failed");
  }
}
