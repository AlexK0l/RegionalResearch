// A catalog number is only a way to locate an independent record. Never
// derive either registered title or an identity from this hint. The live
// private card and independent names must both pass their normal checks.
import {identityOgrns,mergedNumberedLegalNameConflict,normalizedOgrn,numberedLegalNameConflict} from "./legalIdentity.js";
import {verifiedInnChecksum} from "./sabyMissingInnRecovery.js";
import {sameRegisteredName} from "./sabyIndependentNameBridge.js";
import {sameSabyExplicitLegalForm} from "./sabyOfficialHeadMatch.js";

export function eligibleRegistrationHint({row,inn,kpp,title,candidate}){
  const e=row?.__evidence||{},name=row?.["Организация"],v=e.identity_verification;
  if(!candidate||!/^\d{10}$/.test(inn)||!verifiedInnChecksum(inn)||row?.["ИНН"]!==inn||
     candidate.inn!==inn||candidate.kpp!==kpp||!/^\d{4}01\d{3}$/.test(kpp)||
     !/^[1-5]\d{12}$/.test(candidate.ogrn)||normalizedOgrn(candidate.ogrn)!==candidate.ogrn||
     !/^[a-f0-9]{64}$/.test(candidate.payload_hash)||typeof candidate.name!=="string"||
     !candidate.name.trim()||candidate.name.length>300||
     [name,title,candidate.name].some(x=>typeof x!=="string"||!x.trim()||
       /[\/;\r\n]|филиал|представительств|подразделени|обособленн/iu.test(x))||
     !sameSabyExplicitLegalForm(name,title)||!sameSabyExplicitLegalForm(name,candidate.name)||
     numberedLegalNameConflict(name,title)||mergedNumberedLegalNameConflict(row)||
     ![title,name].some(x=>sameRegisteredName(candidate.name,x))||
     Object.hasOwn(e,"girbo_finance_backfill")||e.legal_identity_conflicts?.length||
     [v,e.saby,e.saby_navigation_hint,e.saby_registry_bulk].some(x=>x?.inn&&x.inn!==inn)||
     [row["КПП"],v?.kpp,e.saby?.kpp,e.saby_registry_bulk?.kpp,e.saby_navigation_hint?.kpp]
       .some(x=>String(x??"").trim()&&String(x).trim()!==kpp)||
     [row["ОГРН"],v?.ogrn,e.saby?.ogrn,...identityOgrns(row)]
       .some(x=>String(x??"").trim()&&String(x).trim()!==candidate.ogrn))return null;
  return {inn,kpp,ogrn:candidate.ogrn,catalog_payload_sha256:candidate.payload_hash};
}

export async function lookupSabyRegistrationHint({env,login,inn}){
  const {openSabyCompanyRegistry,sabyRegistryPath,sabyRegistryAccount}=await import("./sabyCompanyRegistry.js");
  const registry=openSabyCompanyRegistry({filename:sabyRegistryPath(env),
    account:sabyRegistryAccount(login),readOnly:true});
  try{return registry.registrationHint(inn);}
  finally{registry.close();}
}
