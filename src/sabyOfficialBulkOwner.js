// Reuse a previously accepted official GIR BO annual-report identity
// only as an independent anchor for the same exact bulk INN/KPP/OGRN.
// It is not a new tax-register lookup, a branch-to-head inference, or
// permission to import a field without the existing strict registry gate.
import {createHash} from "node:crypto";
import {normalizedOgrn,identityOgrns} from "./legalIdentity.js";
import {verifiedInnChecksum} from "./sabyMissingInnRecovery.js";
import {sameRegisteredName} from "./sabyIndependentNameBridge.js";
import {sameSabyExplicitLegalForm} from "./sabyOfficialHeadMatch.js";
import {mergedNumberedLegalNameConflict} from "./legalIdentity.js";
const date=x=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x));
const id=x=>Number.isSafeInteger(x)&&x>0;
const branch=/(?:филиал|представительств|обособленн|подразделени|группа компаний)/iu;
export function sabyOfficialBulkOwner(row,{now=Date.now()}={}){
  const inn=String(row?.["ИНН"]||"").trim(),name=String(row?.["Организация"]||"").trim();
  const e=row?.__evidence||{},v=e.girbo_finance_backfill,p=v?.projection;
  if(!/^\d{10}$/.test(inn)||!verifiedInnChecksum(inn)||!name||branch.test(name)||/[\/;]/u.test(name)||
    e.legal_identity_conflicts?.length||mergedNumberedLegalNameConflict(row)||
    e.identity_verification?.inn&&e.identity_verification.inn!==inn||
    v?.source!=="GIR_BO"||v.verification!=="matching_official_search_and_published_annual_report"||
    v.inn!==inn||!/^\d{4}01\d{3}$/.test(v.kpp||"")||!/^\d{13}$/.test(v.ogrn||"")||
    normalizedOgrn(v.ogrn)!==v.ogrn||identityOgrns(row).some(x=>x!==v.ogrn)||
    !p||p.inn!==inn||p.kpp!==v.kpp||p.ogrn!==v.ogrn||!id(p.organization_id)||
    !id(p.report_id)||!id(p.detail_id)||p.report_id!==v.report_id||p.detail_id!==v.detail_id||
    p.year!==v.revenue_year||!Number.isSafeInteger(p.year)||p.year<2019||p.year>=new Date(now).getUTCFullYear()||
    !["0710099","0710096"].includes(p.knd)||p.correction_number!==v.correction_number||
    !Number.isSafeInteger(p.correction_number)||p.correction_number<0||
    !date(p.published_date)||p.published_date!==v.published_date||
    v.row_code!=="2110"||v.unit!=="thousand_rubles"||
    !Number.isSafeInteger(p.current2110)||p.current2110<0||!Number.isSafeInteger(v.revenue_rub)||
    p.current2110*1000!==v.revenue_rub||
    !Number.isFinite(Date.parse(v.verified_at))||Date.parse(v.verified_at)>now||
    now-Date.parse(v.verified_at)>90*86400000||
    !/^[a-f0-9]{64}$/.test(v.projection_sha256||"")||
    createHash("sha256").update(JSON.stringify(p)).digest("hex")!==v.projection_sha256)return null;
  const s=p.search,r=p.report;
  if(!s||!r||String(s.period)!==String(p.year)||s.knd!==p.knd||s.isCb!==false||
    !Array.isArray(s.bfoPeriodTypes)||s.bfoPeriodTypes.length!==1||s.bfoPeriodTypes[0]!==12||
    s.gainSum!==p.current2110||r.gainSum!==p.current2110||
    s.actualCorrectionNumber!==p.correction_number||r.actualCorrectionNumber!==p.correction_number||
    !date(s.actualBfoDate)||!date(s.actualCorrectionDate)||
    s.actualBfoDate!==r.actualBfoDate||s.actualCorrectionDate!==r.actualCorrectionDate)return null;
  const base="https://bo.nalog.gov.ru",card=base+"/organizations-card/"+p.organization_id;
  if(v.source_url!==card||v.report_json_url!==base+"/nbo/organizations/"+p.organization_id+"/bfo/"||
    v.search_url!==base+"/advanced-search/organizations/search?query="+inn+"&page=0&size=20"||
    !Array.isArray(e.source_urls)||!e.source_urls.includes(card)||
    [row["КПП"],e.saby?.inn===inn?e.saby.kpp:null,e.saby_navigation_hint?.inn===inn?e.saby_navigation_hint.kpp:null]
      .some(x=>String(x||"").trim()&&String(x).trim()!==v.kpp))return null;
  const names=p.registered_names;
  if(names!==undefined&&(!names||typeof names.full_name!=="string"||typeof names.short_name!=="string"||
    !names.full_name.trim()||!names.short_name.trim()||names.full_name.length>1000||names.short_name.length>1000||
    branch.test(names.full_name)||branch.test(names.short_name)||
    !sameSabyExplicitLegalForm(names.full_name,names.short_name)||
    ![names.full_name,names.short_name].some(n=>sameRegisteredName(name,n))))return null;
  return {inn,kpp:v.kpp,ogrn:v.ogrn,projection_sha256:v.projection_sha256,
    ...(names?{registered_names:{full_name:names.full_name,short_name:names.short_name}}:{})};
}
