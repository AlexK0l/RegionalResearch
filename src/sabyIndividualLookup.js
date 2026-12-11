// One direct individual company lookup. The existing card owner binder
// and durable native export/receipt/SQLite pipeline remain authoritative.
// A result-list name is only navigation; verified own card identity is
// the admission boundary. No repeat search, no guessed routes, no
// full-body candidate scans, no second browser tab.
import {setTimeout as sleep} from "node:timers/promises";
import {openSabyCatalog,rememberSabyCatalogOrigin} from "./sabyCatalogNavigation.js";
import {sabyCardRoute} from "./sabyCard.js";
import {sabyInn,sabyNameMatches} from "./sabyEnrichment.js";
import {safeSabyNavigationUrl} from "./sabyVisitPolicy.js";
import {scanSabyPrivateRegistryOwner,recoverSabyDetailRequisitePair,
 verifySabyPublicNameFallback,SABY_BRANCH_MARKER_SOURCE} from "./sabyPublicIdentityFallback.js";
import {readDirectSabyCatalog,waitDirectCatalog,prepareUnfilteredSabySearch,
 expandSabyAnyStatus,clickDirectResult,directResultScope,DIRECT_CATALOG_INPUT} from "./sabyDirectSearchCatalog.js";
const branchRE=new RegExp(SABY_BRANCH_MARKER_SOURCE,"iu");
export class SabyIndividualReview extends Error{
 constructor(code,scope="company"){super(code);this.code=code;this.scope=scope;}
}
const fail=(code,scope)=>{throw new SabyIndividualReview(code,scope);};
const list=p=>sabyCardRoute(p.url())==="list";
const detail=p=>sabyCardRoute(p.url())==="detail";
function priorKpps(row,inn){
 return [row["КПП"],row.__evidence?.saby?.inn===inn?row.__evidence.saby.kpp:"",
   row.__evidence?.saby_navigation_hint?.inn===inn?row.__evidence.saby_navigation_hint.kpp:""]
   .map(x=>String(x??"").trim()).filter(k=>/^\d{9}$/.test(k));
}
export function classifySabyIndividualOwner({inn,name,kpps=[],card,branch=false}={}){
 if(!card||card.inn!==inn)return "card_render_timeout";
 if(branch||card.branch||branchRE.test(card.title))return "card_branch_scope_unverified";
 // A ceased label is a review only, not official liquidation proof.
 // Do not wait for missing KPP or order an irrelevant report from a
 // visibly inactive own card whose name and INN already agree.
 if(card.ceased&&sabyNameMatches(name,card.title)&&(!card.kpp||!kpps.some(x=>x!==card.kpp)))return "company_ceased";
 if(!/^\d{9}$/.test(card.kpp||""))return "card_kpp_unverified";
 if(kpps.some(x=>x!==card.kpp))return "card_kpp_conflict";
 if(!sabyNameMatches(name,card.title))return "card_legal_name_unverified";
 if(card.ceased)return "company_ceased";
 return "verified";
}
export async function readSabyIndividualOwner(p,inn){
 const url=p.url();
 if(!detail(p)||safeSabyNavigationUrl(url)!==url||new URL(url).searchParams.has("v"))return null;
 const x=await p.evaluate(scanSabyPrivateRegistryOwner,{inn}).catch(()=>null);
 if(!x||p.url()!==url)return null;
 const pair=recoverSabyDetailRequisitePair(x.text,inn);
 // Read only the header/requisites area, prior to contact/related panels.
 // Inactive status on some other company is not own legal status.
 const top=x.text.split(/(?:^|\n)\s*(?:Контакты(?: и телефоны)?|Контакты связанных компаний|Владельцы|Связанные компании|Автопарк компании)\s*(?:\n|$)/u,1)[0].slice(0,4500);
 return {inn,title:x.title,kpp:pair.kpp||null,pairReason:pair.reason,
   ceased:/(?:^|\n)\s*Деятельность прекращена\s*(?:\n|$)/u.test(top),
   branch:branchRE.test(x.title),
   headTab:/(?:^|\n)\s*Головная компания\s*(?:\n|$)/u.test(top),
   route:url};
}
async function waitOwner(p,inn,ms){
 const end=Date.now()+ms;let last=null;
 do{
   const a=await readSabyIndividualOwner(p,inn);
   if(a){
     await sleep(300);
     const b=await readSabyIndividualOwner(p,inn);
     if(b&&JSON.stringify(a)===JSON.stringify(b)){
       if(b.kpp||b.branch||b.ceased)return b;
       last=b; // incomplete requisites can hydrate later
     }
   }
   if(Date.now()>=end)return last;
   await sleep(250);
 }while(true);
}
export function selectDirectInnRow(rows,name){
 if(!Array.isArray(rows)||!rows.length)return -1;
 const primary=rows.flatMap((r,i)=>!r.branch?[i]:[]);
 if(primary.length===1)return primary[0];
 if(primary.length>1){
   const exact=primary.filter(i=>sabyNameMatches(name,rows[i].display));
   return exact.length===1?exact[0]:-1;
 }
 // Navigate to the first actual same-INN branch for diagnosis only.
 return 0;
}
export async function openSabyIndividualCard(p,row,settings,{emit=()=>{},timing=null}={}){
 const inn=sabyInn(row?.["ИНН"]),name=String(row?.["Организация"]||"").trim(),kpps=priorKpps(row,inn);
 if(inn.length!==10||!name)fail("search_no_unique_result");
 if(kpps.some(k=>!/^\d{9}$/.test(k))||new Set(kpps).size>1)fail("card_kpp_conflict");
 const started=performance.now();let submitted=false;
 try{
   // Use an already mounted list or verified ordinary browser history.
   // Always prove the actual scope and current query, never reuse data.
   let mounted=list(p)?await readDirectSabyCatalog(p,inn):null;
   if(!mounted||mounted.inputExact){
     const n=await openSabyCatalog(p,{reuse:settings.reuseCatalogHistory===true,timeoutMs:settings.timeoutMs,inn});
     if(!n.historyHit)await sleep(1400);
   }
   if(!list(p))fail("search_input_failed","systemic");
   let scope;
   try{scope=await prepareUnfilteredSabySearch(p);}
   catch{fail("search_input_failed","systemic");}
   emit({stage:"catalog_ready",reset:scope.changed,default_blocks:scope.rawChips});
   const baseline=await waitDirectCatalog(p,inn,s=>!s.busy&&!s.chips);
   if(!baseline||baseline.serviceError)fail("search_input_failed","systemic");
   // Exact input only. Reject the old same-INN render rather than
   // attributing it to a new query. No generic visible-field fallback.
   const field=p.locator(DIRECT_CATALOG_INPUT).filter({visible:true});
   if(await field.count()!==1||!await field.isEditable())fail("search_input_failed","systemic");
   if(baseline.inputExact){
     await field.fill("",{timeout:5000});
     await field.press("Enter",{timeout:5000});
     if(!await waitDirectCatalog(p,inn,s=>!s.inputExact&&!s.busy&&!s.chips))fail("search_input_failed","systemic");
   }
   if(await field.count()!==1||!list(p))fail("search_input_failed","systemic");
   await field.fill(inn,{timeout:5000});await field.press("Enter",{timeout:5000});
   submitted=true;emit({stage:"inn_submitted"});
   const queryStarted=Date.now();
   // An exact own-INN cell is positive navigation evidence. A blank
   // banner can be an old render after input.fill, so do not act on it
   // until the ordinary UI has had a bounded hydration interval.
   const available=s=>s.inputExact&&!s.busy&&(s.rows.length>0||s.serviceError||s.capped||
     s.explicitEmpty&&Date.now()-queryStarted>=1200);
   let state=await waitDirectCatalog(p,inn,available,Math.min(18000,settings.timeoutMs||45000));
   if(!state)fail("search_zero_unconfirmed");
   if(state.serviceError)fail("search_service_unavailable","systemic");
   let expanded=false;
   if(state.activeEmpty){
     expanded=await expandSabyAnyStatus(p,inn,{settled:()=>true});
     if(!expanded)fail("search_zero_unconfirmed");
     emit({stage:"any_status_expanded"});
     state=await waitDirectCatalog(p,inn,s=>available(s)&&!s.activeEmpty,Math.min(18000,settings.timeoutMs||45000));
     if(!state)fail("search_zero_unconfirmed");
   }
   if(state.serviceError)fail("search_service_unavailable","systemic");
   if(state.capped)fail("search_ambiguous");
   if(!state.rows.length){
     emit({stage:"no_result",explicit:state.explicitEmpty,expanded});
     // Review only: even a genuine explicit empty result is not proof
     // of cessation or a zero fleet, and cannot suppress future work.
     fail(state.explicitEmpty&&!state.activeEmpty?"search_confirmed_empty":"search_zero_unconfirmed");
   }
   if(!directResultScope(state,expanded))fail("search_input_failed","systemic");
   const index=selectDirectInnRow(state.rows,name);
   if(index<0)fail("search_ambiguous");
   const selected=state.rows[index],origin=p.url();
   emit({stage:"result_selected",exact_rows:state.rows.length,branch: selected.branch,index});
   await clickDirectResult(p,inn,state,index,{expanded});
   if(timing)timing.search_ms=Math.round(performance.now()-started);
   const cardStarted=performance.now();
   const card=await waitOwner(p,inn,Math.min(18000,settings.timeoutMs||45000));
   if(timing)timing.identity_ms=Math.round(performance.now()-cardStarted);
   if(!card)fail("card_render_timeout");
   const code=classifySabyIndividualOwner({inn,name,kpps,card,branch:selected.branch});
   emit({stage:"own_card",status:code,kpp_present:!!card.kpp,ceased:card.ceased,branch:card.branch});
   if(settings.reuseCatalogHistory===true)rememberSabyCatalogOrigin(p,origin,card.route);
   if(code==="verified")return {identity:{inn,name:card.title,kpp:card.kpp,verified:true},verifiedRoute:card.route};
   // Preserve the established independent registered full/short-name
   // proof for genuine aliases, once only after the actual card has
   // settled. A different name is never accepted just because INN matches.
   // Inactive or branch cards are reviews, not exportable leads.
   if(code==="card_legal_name_unverified"&&!card.ceased&&!card.branch&&!selected.branch&&
      settings.publicIdentityFallback===true){
     const alias=await verifySabyPublicNameFallback(p,inn,name,{
       reason:"legal_name_not_verified",detail:{hasScopedInn:true,route:"detail",detailContentPresent:true}
     },{selectedSearchTitle:selected.display,maxHydrationPolls:1});
     if(alias?.ok&&alias.identity?.kpp===card.kpp&&p.url()===card.route){
       const current=await readSabyIndividualOwner(p,inn);
       if(current&&JSON.stringify(current)===JSON.stringify(card)){
         emit({stage:"registered_alias_verified"});
         return {identity:alias.identity,verifiedRoute:card.route};
       }
     }
   }
   fail(code);
 }catch(e){
   if(e instanceof SabyIndividualReview)throw e;
   fail(submitted?"search_scan_error":"search_input_failed","systemic");
 }finally{emit({stage:"lookup_complete",elapsed_ms:Math.round(performance.now()-started)});}
}
