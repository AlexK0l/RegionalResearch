// A verified annual report is a lookup hint only. Never copy a caption,
// contacts or an alias from a bulk row, a workbook or a previous visit.
// Only ask an independent registry for the names of this exact legal entity.
import {createHash} from "node:crypto";
import {sabyOfficialBulkOwner} from "./sabyOfficialBulkOwner.js";
import {sameSabyExplicitLegalForm} from "./sabyOfficialHeadMatch.js";
import {normalizedSabyNativeNames} from "./sabyNativeRegisteredNames.js";
import {freshGirBoNames} from "./sabyGirBoNames.js";
import {compareIndependentRegistryAlias,registryTransportUnavailable,sameRegisteredName,verifyIndependentRegistryAlias} from "./sabyIndependentNameBridge.js";
import {scanSabyPrivateRegistryOwner,recoverSabyDetailRequisitePair,
  extractSabyPrivateRegistryTriplet} from "./sabyPublicIdentityFallback.js";
import {eligibleRegistrationHint} from "./sabyRegistrationHint.js";
import {safeSabyNavigationUrl} from "./sabyVisitPolicy.js";

const method="registered_independent_private_requisites";
const invalid=s=>typeof s!=="string"||!s.trim()||s.length>300||
  /[\/;\r\n]|филиал|представительств|подразделени|обособленн/iu.test(s);
const reject=reason=>({ok:false,reason});
const mismatch="SABY_EXPORT_IDENTITY_MISMATCH_FULL_SHORT_NAME";
const digest=b=>createHash("sha256").update(b).digest("hex");

// Exact current private INN and KPP, unchanged heading and route across
// three scoped reads. Never replace a contradictory or malformed OGRN.
export async function checkSabyReportNames({page,row,inn,kpp,title,route,
  verify=verifyIndependentRegistryAlias,now=Date.now(),lookupRegistration,girBoLookup}={}){
  try{
    const name=String(row?.["Организация"]??"").trim();
    if(invalid(name)||invalid(title)||!sameSabyExplicitLegalForm(name,title)||
      !route||safeSabyNavigationUrl(route)!==route||route!==page.url())
      return reject("report_scope_unverified");
    let report=sabyOfficialBulkOwner(row,{now}),candidate;
    // A stale, invalid or conflicting annual report must never be
    // bypassed with a different source. No workbook title is consulted.
    if(!report&&typeof lookupRegistration==="function"&&
       !Object.hasOwn(row?.__evidence||{},"girbo_finance_backfill")){
      candidate=await lookupRegistration({inn});
      report=eligibleRegistrationHint({row,inn,kpp,title,candidate});
    }
    if(!report||report.inn!==inn||report.kpp!==kpp)return reject("report_anchor_missing");
    const {ogrn,registered_names:prior}=report;
    const read=async()=>{
      if(page.url()!==route)return false;
      const x=await page.evaluate(scanSabyPrivateRegistryOwner,{inn});
      if(!x||page.url()!==route||x.title!==title||!x.text||x.text.length>150000||
        /Деятельность прекращена/iu.test(x.text))return false;
      const pair=recoverSabyDetailRequisitePair(x.text,inn);
      if(pair.kpp!==kpp||!["strict_private_block","audited_private_label_block"].includes(pair.basis))return false;
      if(/ОГРН/iu.test(x.text)){
        if((x.text.match(/ОГРН/giu)||[]).length!==1||
          extractSabyPrivateRegistryTriplet(x.text,inn,kpp)?.ogrn!==ogrn)return false;
      }
      return true;
    };
    if(!await read())return reject("report_private_mismatch");
    await page.waitForTimeout(350);
    if(!await read())return reject("report_private_unstable");
    const expected={expectedInn:inn,expectedKpp:kpp,expectedOgrn:ogrn,
      sourceName:name,sabyShortName:title,sabyPublicTitle:title};
    let p=await verify(page,expected,{timeoutMs:8000,transportDiagnostics:typeof girBoLookup==="function"}),fresh;
    // Only on a navigation failure before any primary identity response.
    // No provider switch on access denial, redirects, absent fields or conflicts.
    if(typeof girBoLookup==="function"&&registryTransportUnavailable(p)){
      if(!await read())return reject("report_private_unstable");
      fresh=await freshGirBoNames({row,inn,kpp,ogrn,title,candidate,now,lookup:girBoLookup()});
      if(!fresh.ok)return reject("report_girbo_"+fresh.reason);
      p=compareIndependentRegistryAlias({...expected,record:fresh.record});
    }
    if(p?.status!=="verified"||p.inn!==inn||p.kpp!==kpp||p.ogrn!==ogrn)
      return reject("report_registry_unverified");
    const full=p.official_full_name,short=p.official_short_name;
    if(invalid(full)||invalid(short)||!sameSabyExplicitLegalForm(full,short)||
      !sameSabyExplicitLegalForm(name,full)||!sameRegisteredName(title,short)||
      ![short,full].some(s=>sameRegisteredName(s,name))||
      prior&&(!sameRegisteredName(prior.full_name,full)||!sameRegisteredName(prior.short_name,short)))
      return reject("report_alias_conflict");
    const alias=normalizedSabyNativeNames({name,registered_alias:{method,full_name:full,visible_name:short}});
    if(!alias||!await read())return reject("report_final_owner_mismatch");
    const catalog=report.catalog_payload_sha256;
    return {ok:true,reason:fresh?"report_girbo_verified":catalog?"catalog_registry_verified":"report_registry_verified",alias,ogrn,
      ...(fresh?{girbo_projection_sha256:fresh.projection_sha256}:{}),
      ...(catalog?{catalog_payload_sha256:catalog}:{projection:report.projection_sha256}),
      identity:{inn,kpp,name,verified:true,registered_name:full,public_title:title,
        verification:method,...(fresh?{name_provider:"gir_bo",girbo_projection_sha256:fresh.projection_sha256}:{}),
        private_pair_basis:catalog?
          "scoped_private_pair_independent_catalog":"scoped_private_pair_independent_report"}};
  }catch{return reject("report_verification_unavailable");}
}

// Only the first live download can enter this path. No access to Save,
// download controls, storage, recovery or a new ticket. Reparse the same
// immutable bytes once through the unmodified strict two-sheet parser.
export async function parseSabyReportOnce({bytes,ticket,evidence,row,page,parse,enabled=false,
  verify,lookupRegistration,girBoLookup,onCheck=()=>{}}){
  const owner=ticket.owner;
  try{return parse(bytes,owner,ticket,evidence);}
  catch(original){
    if(!enabled||original?.message!==mismatch||owner.registered_alias||
      ticket.state!=="submitted"||!/^[a-f0-9]{64}$/.test(ticket.receipt_key||"")||
      !Buffer.isBuffer(bytes))throw original;
    const hash=digest(bytes);
    const check=await checkSabyReportNames({page,row,inn:owner.inn,kpp:owner.kpp,
      route:owner.source_url,title:owner.name,verify,lookupRegistration,girBoLookup});
    onCheck(check.reason,original.nameReview);
    if(!check.ok||digest(bytes)!==hash)throw original;
    const expected={...owner,ogrn:check.ogrn,registered_alias:check.alias};
    const result=parse(bytes,expected,ticket,evidence);
    if(result?.file_sha256!==hash||result.identity?.basis!=="about_inn_kpp_independent_registered_names"||
      result.identity.inn!==owner.inn||result.identity.kpp!==owner.kpp||
      result.identity.ogrn!=null&&result.identity.ogrn!==check.ogrn)throw original;
    return {...result,registered_name_check:{provider:check.girbo_projection_sha256?"gir_bo":"tbank",ogrn:check.ogrn,
      ...(check.girbo_projection_sha256?{girbo_projection_sha256:check.girbo_projection_sha256}:{}),
      ...(check.catalog_payload_sha256?{catalog_payload_sha256:check.catalog_payload_sha256}:
        {report_projection_sha256:check.projection})}};
  }
}
