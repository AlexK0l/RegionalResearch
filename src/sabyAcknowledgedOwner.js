// A recovery is a visit to one previously verified Saby detail. It is
// never a company search, an export preparation or a new proof of Save.
import {setTimeout as sleep} from "node:timers/promises";
import {safeSabyNavigationUrl} from "./sabyVisitPolicy.js";
import {readSabyIndividualOwner,classifySabyIndividualOwner} from "./sabyIndividualLookup.js";
import {canRecoverSabyAcknowledgedDownload} from "./sabyExportSerialAdapter.js";
import {normalizedSabyNativeNames,isSabyAliasMethod,sameSabyNativeDocumentName,verifiedSabyNativeNames} from "./sabyNativeRegisteredNames.js";
import {verifySabyPublicNameFallback} from "./sabyPublicIdentityFallback.js";
import {checkSabyReportNames} from "./sabyReportNameCheck.js";
import {sameRegisteredName} from "./sabyRegisteredName.js";

const need=(ok,code)=>{if(!ok)throw Error("SABY_RECOVERY_OWNER_"+code);};
export function acknowledgedOwnerBinding(ticket,evidence){
  need(canRecoverSabyAcknowledgedDownload(ticket),"TICKET");
  const a=ticket.owner,b=evidence?.owner;
  need(safeSabyNavigationUrl(a.source_url)===a.source_url,"ROUTE");
  need(b?.verified===true&&b.inn===a.inn&&b.kpp===a.kpp&&b.source_url===a.source_url&&
    b.verified_at===a.verified_at&&sameRegisteredName(b.name,a.name),"SUPPLEMENT");
  const at=Date.parse(evidence.observed_at),created=Date.parse(ticket.created_at);
  need(Date.parse(a.verified_at)<=at&&at<=created&&created-at<=180000,"TIME");
  const alias=normalizedSabyNativeNames(a);
  if(a.registered_alias!==undefined||b.registered_alias!==undefined)
    need(alias&&isSabyAliasMethod(alias.method)&&
      JSON.stringify(alias)===JSON.stringify(normalizedSabyNativeNames(b)),"ALIAS");
  return {inn:a.inn,kpp:a.kpp,name:a.name,route:a.source_url,alias};
}

export async function openSabyAcknowledgedCard({page,ticket,evidence,onEvent=()=>{},
  wait=sleep,read=readSabyIndividualOwner,confirm=checkSabyReportNames,publicCheck=verifySabyPublicNameFallback,now=()=>performance.now()}){
  const {inn,kpp,name,route,alias}=acknowledgedOwnerBinding(ticket,evidence);
  const event=(reason,extra={})=>onEvent({stage:"recovery_owner_check",reason,new_save:false,...extra});
  event("original_binding",{stored_alias:!!alias});
  await page.goto(route,{waitUntil:"domcontentloaded",timeout:30000});
  const readOne=async()=>{
    need(page.url()===route,"ROUTE_CHANGED");
    const c=await read(page,inn);
    need(page.url()===route&&(!c||c.route===route),"ROUTE_CHANGED");
    if(!c)return null;
    need(c.inn===inn,"INN_CHANGED");
    need(!c.branch&&!c.headTab&&!c.ceased,"SCOPE");
    if(!c.kpp){
      need(!/conflict|ambiguous|multiple|invalid/.test(c.pairReason||""),"PAIR_CONFLICT");
      return null;
    }
    need(c.kpp===kpp,"KPP_CHANGED");
    need(classifySabyIndividualOwner({inn,name:c.title,kpps:[kpp],card:c})==="verified","SCOPE");
    return c;
  };
  const end=now()+15000;
  let previous=null,stable=null;
  for(let n=0;n<50&&now()<end;n++){
    const c=await readOne();
    if(c&&previous&&previous.title===c.title){stable=c;break;}
    previous=c;
    await wait(300);
  }
  need(stable,"NO_STABLE_PAIR");
  let basis="exact_caption",liveAlias=null;
  if(!sameRegisteredName(name,stable.title)){
    if(alias){
      need(sameSabyNativeDocumentName(ticket.owner,stable.title),"CAPTION_CHANGED");
      basis="stored_saby_pair";
    }else{
      // A new equivalence needs independent, live Saby proof. Never take
      // either half of the name pair from the notification or workbook.
      let result=await confirm({page,row:{"ИНН":inn,"КПП":kpp,"Организация":name},
        inn,kpp,title:stable.title,route});
      event(result.reason,{accepted:result.ok===true});
      if(!result.ok&&["saby_pair_missing","saby_pair_unproven","saby_scope_unsupported"].includes(result.reason)){
        need((await readOne())?.title===stable.title,"UNSTABLE");
        result=await publicCheck(page,inn,name,{reason:"legal_name_not_verified",
          detail:{hasScopedInn:true,route:"detail",detailContentPresent:true}},
          {selectedSearchTitle:stable.title,maxHydrationPolls:1});
        event(result.public_verification?.reason||result.reason,{accepted:result.ok===true});
      }
      liveAlias=result.alias||verifiedSabyNativeNames(result.identity,stable.title);
      need(result.ok&&result.identity?.verified===true&&result.identity.inn===inn&&result.identity.kpp===kpp&&
        sameRegisteredName(result.identity.name,name)&&
        sameSabyNativeDocumentName({name,registered_alias:liveAlias},stable.title),"NAME_UNVERIFIED");
      basis="fresh_saby_pair";
    }
  }
  const verifyOwner=async()=>{const c=await readOne();return !!c&&c.title===stable.title;};
  need(await verifyOwner(),"UNSTABLE");
  event(basis,{accepted:true});
  // The ticket and supplement keep their original timestamps. Only this
  // card proof is fresh. No new alias is written into the receipt.
  return {owner:{...structuredClone(ticket.owner),verified:true,verified_at:new Date().toISOString(),
    ...(liveAlias?{registered_alias:liveAlias}:{})},verifyOwner};
}
