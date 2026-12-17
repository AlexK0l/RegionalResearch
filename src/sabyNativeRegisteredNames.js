// The durable export owner keeps the exact registered name pair already
// verified by the independent public/private identity path. This does
// NOT infer aliases from a workbook, title, filename, or INN alone.
import {readSabyProfileDisplay,inspectSabyProfileDisplay,matchesSabyProfileCaption,matchesSabyProfileReport,matchesSabyProfileLegalName} from "./sabyProfileDisplay.js";
import {sameRegisteredName} from "./sabyRegisteredName.js";
import {sameSabyExplicitLegalForm} from "./sabyOfficialHeadMatch.js";
import {numberedLegalNameConflict} from "./legalIdentity.js";
// Decode completed legacy receipts without letting old provider aliases
// establish a new card proof, identify a new download or authorize a Save.
const liveMethods=new Set(["registered_public_requisites","registered_saby_private_requisites","registered_saby_catalog_pair"]);
export const isSabyAliasMethod=method=>liveMethods.has(method);
const methods=new Set([...liveMethods,"registered_independent_private_requisites"]);
const safeName=x=>typeof x==="string"&&x.trim()===x&&x.length>=3&&x.length<=300&&
  !/[\/;\r\n]/u.test(x)&&!/(?:филиал|представительств|подразделени|обособленн)/iu.test(x);
export function normalizedSabyNativeNames(owner){
  const a=owner?.registered_alias;
  if(!a||!methods.has(a.method)||!safeName(owner.name)||!safeName(a.full_name)||!safeName(a.visible_name)||
    !sameSabyExplicitLegalForm(a.full_name,a.visible_name)||numberedLegalNameConflict(a.full_name,a.visible_name)||
    ![a.full_name,a.visible_name].some(x=>sameRegisteredName(owner.name,x)))return null;
  return {method:a.method,full_name:a.full_name,visible_name:a.visible_name};
}
export function verifiedSabyNativeNames(identity,visibleTitle){
  if(identity?.verified!==true||!isSabyAliasMethod(identity.verification)||
    !/^\d{10}$/.test(identity.inn||"")||!/^\d{9}$/.test(identity.kpp||"")||
    !safeName(visibleTitle)||![identity.registered_name,identity.public_title].some(x=>sameRegisteredName(x,visibleTitle)))
    return null;
  return normalizedSabyNativeNames({name:identity.name,registered_alias:{method:identity.verification,
    full_name:String(identity.registered_name||"").trim(),visible_name:identity.verification==="registered_saby_private_requisites"||
      identity.private_pair_basis==="saby_scoped_public"?identity.public_title:visibleTitle}});
}
export function verifiedSabyOwnerNames(identity,title){
  const alias=verifiedSabyNativeNames(identity,title);
  if(alias)return {registered_alias:alias};
  const {display}=readSabyProfileDisplay(identity,title);
  if(display)return {saby_display:display};
  // A distinct heading that cannot survive reservation would be
  // unrecognizable after Save. Refuse the order while it is still free.
  return sameRegisteredName(identity?.name,title)?{}:null;
}
export function sameSabyNativeDocumentName(owner,title){
  if(owner?.saby_display)return matchesSabyProfileCaption(owner,title)||matchesSabyProfileLegalName(owner,title);
  if(sameRegisteredName(owner?.name,title))return true;
  const a=normalizedSabyNativeNames(owner);
  return Boolean(a&&isSabyAliasMethod(a.method)&&[a.full_name,a.visible_name].some(x=>sameRegisteredName(x,title)));
}
export function matchedSabyNativeReportNames(owner,full,short){
  if(owner?.saby_display&&matchesSabyProfileReport(owner,full,short))return true;
  const a=normalizedSabyNativeNames(owner);
  return Boolean(a&&isSabyAliasMethod(a.method)&&sameSabyExplicitLegalForm(full,short)&&
    sameRegisteredName(full,a.full_name)&&
    sameRegisteredName(short,a.visible_name)&&
    [full,short].some(x=>sameRegisteredName(owner.name,x)));
}


// Transfer only the independently proved names (never another timestamp,
// route, identifier or ticket state) through an acknowledged recovery.
export function recoveredSabyOwner(ticket,proof){
  const original=ticket.owner;
  if(proof==null)return original;
  if(!/^[a-f0-9]{64}$/.test(ticket.receipt_key||"")||proof.receipt_key!==ticket.receipt_key||
    proof.id!==ticket.id||original.registered_alias||original.saby_display||
    Boolean(proof.registered_alias)===Boolean(proof.saby_display))throw Error("SABY_RECOVERY_OWNER_PROOF_BINDING");
  if(proof.registered_alias){
    const alias=normalizedSabyNativeNames({...original,registered_alias:proof.registered_alias});
    if(!alias||!isSabyAliasMethod(alias.method))throw Error("SABY_RECOVERY_OWNER_PROOF_ALIAS");
    return {...original,registered_alias:alias};
  }
  const {display}=inspectSabyProfileDisplay({...original,saby_display:proof.saby_display});
  if(!display)throw Error("SABY_RECOVERY_OWNER_PROOF_DISPLAY");
  return {...original,saby_display:display};
}
