// Pilot-only atomic projection of the current rendered owner/card.
// Reuse the same own INN/name and strict labelled KPP parsers. No cache,
// navigation, hidden application state or additional server request.
// A missing positive proof falls back to the existing full reader.
import {scanSabyMarkupOwnerDOM} from "./sabyMarkupOwnerDOM.js";
import {scanSabyPrivateRegistryOwner,privateSabyOwnerPair} from "./sabyPublicIdentityFallback.js";
import {matchSabyVerifiedExportAlias} from "./sabyExportOwnerRecovery.js";
import {verifiedSabyNativeNames,isSabyAliasMethod} from "./sabyNativeRegisteredNames.js";
import {sabyNameMatches,sabyNameTokens,SABY_LEGAL_NAME_WORDS} from "./sabyEnrichment.js";
import {safeSabyNavigationUrl} from "./sabyVisitPolicy.js";
import {scanSabyFleetNavigationDOM} from "./sabyVehicleNavigation.js";
import {scanSabyVehicleSummaryDOM,validateSabyVehicleSummary} from "./sabyVehicleSummary.js";
import {verifiedSabyVehiclePartial} from "./sabyVehicleInventory.js";
import {scanSabyFinancialDOM,parseSabyFinancialSnapshot,validSabyFinancialEvidence} from "./sabyFinancials.js";

const kppValid=k=>typeof k==="string"&&/^\d{9}$/.test(k);
const positiveTotal=n=>Number.isSafeInteger(n)&&n>=1&&n<=35000;
const navTotal=x=>x?.status==="found"&&positiveTotal(x.total)?x.total:null;
const sameOwner=(a,b)=>a?.verified===true&&b?.verified===true&&a.inn===b.inn&&a.kpp===b.kpp&&
  a.source_url===b.source_url&&sabyNameMatches(a.name,b.name);
function inspectAtomicDOM(args,ownerScan,aliasScan,navScan,fleetScan,financeScan){
  // Identical root uniqueness and visibility gate as the strict export
  // binding. The same synchronous evaluation contains the requisites
  // and optional data; no stale Node-side DOM handle can be substituted.
  const roots=[...document.querySelectorAll('[data-qa="contractorCard-dialog-Stack"]')];
  if(roots.length!==1||!roots[0].isConnected)return null;
  const root=roots[0],r=root.getBoundingClientRect(),css=getComputedStyle(root);
  if(r.width<=0||r.height<=0||css.display==="none"||
    ["hidden","collapse"].includes(css.visibility)||css.opacity==="0")return null;
  const own=ownerScan(args);
  let title,text,kind,about;
  if(own&&own.root===root){
    title=own.name;text=String(root.innerText||"");kind="direct";
    if(root.querySelector('[data-qa="ContractorCard-About-КПП"]')){
      const fresh=aliasScan({inn:args.inn});
      if(!fresh||fresh.title!==title)return null;
      about=fresh.about;
    }
    if(!text||text.length>135000)return null;
  }else if(args.allowAlias){
    const aliased=aliasScan({inn:args.inn});
    if(!aliased)return null;
    title=aliased.title;text=aliased.text;kind="registered_alias";about=aliased.about;
  }else return null;
  const result={kind,title,text,...(about?{about}:{})};
  // Keep the existing unique, labelled navigation and category readers.
  // Optional data cannot authorize identity. Each observation is scoped
  // by the verified owner captured in THIS very same DOM evaluation.
  if(args.navigation){
    try{result.navigation=navScan();}catch{}
    if(args.summary&&result.navigation?.status==="found"&&result.navigation.total>0)
      try{result.summary=fleetScan();}catch{}
  }
  if(args.finance)try{result.financial=financeScan(root);}catch{}
  return result;
}
// Compose exclusively trusted local static reader source as in
// sabyMarkupSnapshot.js. Inputs are passed as structured data, never code.
export const scanSabyExportAtomicDOM=new Function("args",
  "return ("+inspectAtomicDOM.toString()+")(args,("+
  scanSabyMarkupOwnerDOM.toString()+"),("+scanSabyPrivateRegistryOwner.toString()+"),("+
  scanSabyFleetNavigationDOM.toString()+"),("+scanSabyVehicleSummaryDOM.toString()+"),("+
  scanSabyFinancialDOM.toString()+"));");

export function projectSabyAtomicOwner(raw,{inn,name,route,identity,expectedOwner=null,
  now=()=>new Date().toISOString()}={}){
  if(!/^\d{10}$/.test(inn||"")||!name||identity?.verified!==true||identity.inn!==inn||
    !sabyNameMatches(name,identity.name)||safeSabyNavigationUrl(route)!==route||
    !["direct","registered_alias"].includes(raw?.kind)||typeof raw.title!=="string"||
    raw.title.length<3||raw.title.length>180||typeof raw.text!=="string"||!raw.text||
    raw.text.length>(raw.kind==="direct"?135000:150000))return null;
  const pair=privateSabyOwnerPair(raw,inn);
  // A genuinely absent current KPP may use the old verified-identity
  // fallback. The atomic optimization MUST NOT accept it by copying.
  if(!kppValid(pair.kpp)||!["strict_private_block","audited_private_label_block","scoped_about_siblings"].includes(pair.basis)||
    identity.kpp&&identity.kpp!==pair.kpp)return null;
  let actual=raw.title;
  if(raw.kind==="registered_alias"){
    if(!matchSabyVerifiedExportAlias(identity,{inn,name,privateTitle:raw.title,pair}))return null;
    actual=identity.name;
  }else if(!sabyNameMatches(name,actual))return null;
  const alias=raw.kind==="registered_alias"?verifiedSabyNativeNames(identity,raw.title):null;
  const owner={inn,kpp:pair.kpp,name:actual,source_url:route,verified:true,verified_at:now(),
    ...(alias?{registered_alias:alias}:{})};
  if(!Number.isFinite(Date.parse(owner.verified_at))||expectedOwner&&!sameOwner(expectedOwner,owner))return null;
  return owner;
}
export async function readSabyExportAtomicSnapshot(page,{route,inn,name,identity,expectedOwner=null,
  navigation=false,summary=false,finance=false,
  readDom=(p,args)=>p.evaluate(scanSabyExportAtomicDOM,args),now=()=>new Date().toISOString()}={}){
  if(safeSabyNavigationUrl(route)!==route||page.url()!==route)return null;
  let raw;
  try{raw=await readDom(page,{inn,nameTokens:sabyNameTokens(name),legalWords:SABY_LEGAL_NAME_WORDS,
    allowAlias:isSabyAliasMethod(identity?.verification)&&kppValid(identity?.kpp),navigation,summary,finance});}
  catch{return null;}
  if(page.url()!==route)return null;
  const owner=projectSabyAtomicOwner(raw,{inn,name,route,identity,expectedOwner,now});
  if(!owner)return null;
  // Never return the raw requisite text or unprocessed page contents.
  const result={owner};
  if(navigation)result.navigation_total=navTotal(raw.navigation);
  if(summary)result.summary=validateSabyVehicleSummary(raw.summary);
  if(finance)result.financials=validSabyFinancialEvidence(parseSabyFinancialSnapshot(raw.financial||{}));
  return result;
}
export async function readSabyExportAtomicBundle(page,{owner,identity,readSnapshot=readSabyExportAtomicSnapshot,
  onEvent=()=>{}}={}){
  const route=owner?.source_url,started=performance.now();
  if(!owner?.verified||safeSabyNavigationUrl(route)!==route||page.url()!==route)return null;
  const opts={route,inn:owner.inn,name:owner.name,identity,expectedOwner:owner};
  const first=await readSnapshot(page,{...opts,navigation:true,summary:true,finance:true});
  if(!sameOwner(owner,first?.owner)||page.url()!==route)return null;
  let total=first.navigation_total,index=null,reads=1;
  if(positiveTotal(total)){
    // Retain two independently observed navigation counters. The first
    // summary itself was captured alongside its own labelled counter.
    const second=await readSnapshot(page,{...opts,navigation:true});reads++;
    if(!sameOwner(owner,second?.owner)||page.url()!==route)return null;
    const s=first.summary;
    const valid=s?verifiedSabyVehiclePartial({status:"partial",announced_count:s.count,
      categories:s.groups.map(g=>({category:g.category,count:g.count})),groups:[]}):null;
    if(second.navigation_total!==total||s&&(!valid||valid.announced_count!==total))total=null;
    else if(valid)index={count:valid.announced_count,categories:valid.categories};
  }else total=null;
  onEvent({stage:"export_atomic_passive",reads,index_count:index?.count??null,
    navigation_total:total,annual_revenue:first.financials?.revenue_rub!=null,
    elapsed_ms:Math.round(performance.now()-started)});
  return {index,navigation_total:total,financials:first.financials??null};
}
