// An individual entrepreneur has a 12-digit INN and no KPP. A surname,
// initials or a brand is not a full legal name. No fuzzy matching,
// guessing a patronymic, or permuting the actual person's name.
import {verifiedInnChecksum} from "./sabyMissingInnRecovery.js";
const mark=/(?:индивидуальный предприниматель|ип|глава крестьянского \(фермерского\) хозяйства|глава кфх)/iu;
export function isSabyExplicitIp(name){
  return /^(?:ип|индивидуальный предприниматель|глава кфх|глава крестьянского \(фермерского\) хозяйства)(?=$|[\s,«"])/iu.test(String(name??"").trim());
}
function fullName(name){
  let s=String(name??"").normalize("NFKC").toLowerCase().replace(/ё/g,"е").replace(/\s+/gu," ").trim();
  // Only legal status decorations at the two ends are removed. A second
  // person, business alias, title or additional parenthesis is rejected.
  const start=new RegExp("^"+mark.source+"(?=$|[\\s,])","iu");
  const end=new RegExp("(?:\\s|,)+"+mark.source+"$","iu");
  for(let i=0;i<2;i++)s=s.replace(start,"").replace(/^[,\s]+/u,"").replace(end,"").trim();
  if(!/^[а-я]{2,}(?:-[а-я]{2,})? [а-я]{2,}(?:-[а-я]{2,})? [а-я]{2,}(?:-[а-я]{2,})?$/u.test(s))return null;
  return s;
}
export function sameSabyIpFullName(a,b){
  const x=fullName(a),y=fullName(b);
  return Boolean(x&&y&&x===y);
}
export function classifySabyIpOwner({inn,name,card,kpps=[]}={}){
  if(!/^\d{12}$/.test(inn||"")||!verifiedInnChecksum(inn))return "card_ip_inn_unverified";
  if(!card||card.inn!==inn)return "card_render_timeout";
  if(card.branch||card.headTab)return "card_branch_scope_unverified";
  if(kpps.length||card.kpp||card.pairReason!=="no_scoped_inn_kpp")return "card_kpp_conflict";
  if(!sameSabyIpFullName(name,card.title))return "card_legal_name_unverified";
  return card.ceased?"company_ceased":"verified";
}

// A read-only second visit cannot supply a missing source name or repair a
// contradictory identifier. This guard never verifies or completes a row.
export function sabyInputIssue(inn,name){
  if(/^\d{10}$/.test(inn)&&isSabyExplicitIp(name))return "card_identity_type_conflict";
  if(!/^\d{12}$/.test(inn))return "";
  if(!verifiedInnChecksum(inn))return "card_ip_inn_unverified";
  return name&&!sameSabyIpFullName(name,name)?"ip_source_name_incomplete":"";
}
export function matchingSabyInputIssue(row,proof){
  const inn=String(row?.["ИНН"]||"").trim(),name=String(row?.["Организация"]||"").trim();
  return Boolean(name&&proof?.kind==="saby_input_review_v1"&&proof.name===name&&
    proof.reason&&proof.reason===sabyInputIssue(inn,name));
}
