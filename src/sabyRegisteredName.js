// Pure comparisons shared with offline readers. No provider imports.
import {sabyNameMatches,sabyNameTokens} from "./sabyEnrichment.js";
import {auditLegalForm} from "./sabyIdentityAudit.js";

const compact=value=>String(value||"").normalize("NFKC")
  .replace(/\s+/gu," ").trim();
const legalTypes=[
  // The registered form "ЗАО работников" is not ordinary ЗАО.
  // Keep the entire registered name, except its explicit legal form.
  ["ЗАОР",/^(?:ЗАОР|ЗАКРЫТОЕ\s+АКЦИОНЕРНОЕ\s+ОБЩЕСТВО\s+РАБОТНИКОВ)(?=$|[\s"«„(])/iu],
  ["ФГУП",/^(?:ФГУП|ФЕДЕРАЛЬНОЕ\s+ГОСУДАРСТВЕННОЕ\s+УНИТАРНОЕ\s+ПРЕДПРИЯТИЕ)(?=$|[\s"«„(])/iu],
  ["ГУП",/^(?:ГУП|ГОСУДАРСТВЕННОЕ\s+УНИТАРНОЕ\s+ПРЕДПРИЯТИЕ)(?=$|[\s"«„(])/iu],
  ["МУП",/^(?:МУП|МУНИЦИПАЛЬНОЕ\s+УНИТАРНОЕ\s+ПРЕДПРИЯТИЕ)(?=$|[\s"«„(])/iu]
];
export function unitaryName(value){
  let name=compact(value),form="";
  for(const [code,pattern] of legalTypes){
    const found=pattern.exec(name);
    if(found){
      form=code;name=name.slice(found[0].length).trim();
      break;
    }
  }
  if(!form){
    const end=/,\s*(ФГУП|ГУП|МУП|ЗАОР)\s*$/iu.exec(name);
    if(end){
      form=end[1].toUpperCase();
      name=name.slice(0,end.index).trim();
    }
  }
  const tokens=sabyNameTokens(name);
  return {form,tokens};
}
// Explicit unitary company type is part of identity even when name tokens
// match. Other legal forms continue using the existing strict name policy.
export function sameRegisteredName(a,b){
  const left=unitaryName(a),right=unitaryName(b);
  if(left.form||right.form){
    return !!left.form&&left.form===right.form&&
      left.tokens.length>0&&left.tokens.length===right.tokens.length&&
      left.tokens.every((token,index)=>token===right.tokens[index]);
  }
  const formA=auditLegalForm(a),formB=auditLegalForm(b);
  if(formA&&formB&&formA!==formB)return false;
  return sabyNameMatches(a,b);
}

// One observed Saby DISPLAY decoration, not a general parenthesis
// stripper or an identity rule. Only call this after obtaining the exact
// registered INN/KPP/OGRN record. Never use it to normalize research
// names, registered requisite fields, branch selection or search rows.
export function sameRegisteredSabyDisplayName(display,registered){
  if(sameRegisteredName(display,registered))return true;
  if(auditLegalForm(registered)!=="ЗАОР")return false;
  const title=compact(display);
  const marker=/^(.+,\s*ЗАОР)\s*\(Бухгалтерия\s+Управления\)$/iu.exec(title);
  return Boolean(marker&&sameRegisteredName(marker[1],registered));
}

