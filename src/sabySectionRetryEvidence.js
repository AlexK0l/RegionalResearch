// Same-sweep scheduling evidence, never a new CRM fact or proof that
// the business has no contact details. Only two stable, scoped positive
// contact-block observations without a disclosure control can qualify.
import {sabyInn,sabyNameMatches} from "./sabyEnrichment.js";
import {safeSabyNavigationUrl,storedSabyNavigationHint} from "./sabyVisitPolicy.js";
import {compareSabyVerifiedFleetDetail} from "./sabyFleetRouteContinuity.js";
import {parsePhoneEntries} from "./phoneExport.js";
import {companyEmailCell} from "./emailContact.js";
const keys=["phones","emails"];
const unique=v=>[...new Set(v)].sort();
const validList=v=>Array.isArray(v)&&v.length<=2000&&v.every(x=>typeof x==="string"&&x.length>0&&x.length<=400);
function contactView(v){
  if(v?.moreContacts!==false||!keys.every(k=>validList(v[k])))return null;
  const phones=unique(v.phones),emails=unique(v.emails);
  if(!phones.length&&!emails.length)return null;
  return {phones,emails};
}
export function stableSabyContactMissing(first,second,read,needs){
  const a=contactView(first),b=contactView(second);
  if(!a||!b||JSON.stringify(a)!==JSON.stringify(b)||read?.status!=="collected"||
    !keys.every(k=>validList(read[k])&&JSON.stringify(unique(read[k]))===JSON.stringify(a[k])))return null;
  const fields=Object.fromEntries(keys.map(k=>[k,needs?.[k]===true&&a[k].length===0]));
  return keys.some(k=>fields[k])?fields:null;
}
export function makeSabyContactRetryProof(record,owner){
  const fields=record?.retry_contact_fields;
  if(!fields||!keys.every(k=>typeof fields[k]==="boolean")||!keys.some(k=>fields[k])||
    owner?.verified!==true||!/^\d{10}$/.test(owner.inn||"")||!/^\d{9}$/.test(owner.kpp||"")||
    record.identity?.verified!==true||record.identity.inn!==owner.inn||record.identity.kpp!==owner.kpp||
    !sabyNameMatches(owner.name,record.identity.name)||safeSabyNavigationUrl(owner.source_url)!==owner.source_url||
    !compareSabyVerifiedFleetDetail(owner.source_url,record.source_url).ok||
    !Number.isFinite(Date.parse(record.collected_at))||
    (record.errors||[]).some(e=>/^(?:contacts:|.*card_changed)/.test(String(e)))||
    keys.some(k=>fields[k]&&(!Array.isArray(record.contacts?.[k])||record.contacts[k].length)))return null;
  return {version:1,kind:"stable_scoped_contact_block",inn:owner.inn,kpp:owner.kpp,name:owner.name,
    source_url:owner.source_url,observed_at:record.collected_at,fields:{...fields}};
}
// Reuse only on the retry of the SAME frozen sweep, with a committed
// full contact attempt and still matching independently verified owner.
// Keep the original data gaps intact for quality/coverage reporting.
export function sabyContactRetryProof(row,state,proof,{now=Date.now()}={}){
  const inn=sabyInn(row?.["ИНН"]),old=row?.__evidence?.saby,h=row?.__evidence?.saby_navigation_hint;
  const at=Date.parse(proof?.observed_at),fields=proof?.fields;
  if(proof?.version!==1||proof.kind!=="stable_scoped_contact_block"||proof.inn!==inn||
    !/^\d{10}$/.test(inn)||!/^\d{9}$/.test(proof.kpp||"")||
    !sabyNameMatches(row?.["Организация"],proof.name)||
    safeSabyNavigationUrl(proof.source_url)!==proof.source_url||
    !Number.isFinite(at)||at>now||now-at>72*3600000||
    !fields||!keys.every(k=>typeof fields[k]==="boolean")||!keys.some(k=>fields[k])||
    state?.full_card_attempts?.["full:"+inn]?.contacts!==true||
    !(state.attempted instanceof Set?state.attempted.has("full:"+inn):Array.isArray(state.attempted)&&state.attempted.includes("full:"+inn)))return null;
  const hint=storedSabyNavigationHint(row);
  if(!hint||h?.inn!==inn||h.kpp!==proof.kpp||!compareSabyVerifiedFleetDetail(proof.source_url,hint).ok||
    [row["КПП"],old?.inn===inn?old.kpp:null].some(k=>String(k||"").trim()&&String(k).trim()!==proof.kpp))return null;
  return proof;
}
export function applySabyContactRetryProof(row,sections,state,proof,options){
  if(!sections?.contacts||!sabyContactRetryProof(row,state,proof,options))return sections;
  const fields={phones:!parsePhoneEntries(row["Телефон"]).length&&!proof.fields.phones,
    emails:!companyEmailCell(row)&&!proof.fields.emails};
  return {...sections,contacts:fields.phones||fields.emails,freshContactFields:fields};
}
