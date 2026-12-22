import {channel} from "node:diagnostics_channel";
const trace=channel("regionalresearch.saby.test");
import {sameRegisteredName} from "./sabyRegisteredName.js";
// One direct individual company lookup. The existing card owner binder
// and durable native export/receipt/SQLite pipeline remain authoritative.
// A result-list name is only navigation; verified own card identity is
// the admission boundary. One ordinary search first; at most one
// scope widening and one status expansion per lookup. No guessed
// routes, full-body candidate scans, or second browser tab.
import {setTimeout as sleep} from "node:timers/promises";
import {openSabyCatalog,rememberSabyCatalogOrigin,rememberSabyStandaloneCard,previousSabyListInput} from "./sabyCatalogNavigation.js";
import {sabyCardRoute} from "./sabyCard.js";
import {sabyInn} from "./sabyEnrichment.js";
import {safeSabyNavigationUrl} from "./sabyVisitPolicy.js";
import {scanSabyPrivateRegistryOwner,privateSabyOwnerPair,
 verifySabyPublicNameFallback,safeSabyAliasDiagnostic,SABY_BRANCH_MARKER_SOURCE} from "./sabyPublicIdentityFallback.js";
import {readDirectSabyCatalog,waitDirectCatalog,widenDirectSabyCatalog,returnedCatalogReady,pinDirectInput,activateDirectInput,
 expandSabyAnyStatus,clickDirectResult,directResultScope,DIRECT_CATALOG_INPUT} from "./sabyDirectSearchCatalog.js";
import {submitSabyCompanySearch} from "./sabySearch.js";
import {observeSabySearchTransport,shouldRecoverSilentSabySearch} from "./sabySearchTransport.js";
import {diagnoseSabyPrivateOwnerStructure} from "./sabyPrivateOwnerDiagnostic.js";
import {classifySabyIpOwner,sabyInputIssue} from "./sabyIpOwner.js";
import {checkSabyReportNames} from "./sabyReportNameCheck.js";
import {trySabyReviewRoute} from "./sabyReviewNavigation.js";
const branchRE=new RegExp(SABY_BRANCH_MARKER_SOURCE,"iu");
export class SabyIndividualReview extends Error{
 constructor(code,scope="company"){super(code);this.code=code;this.scope=scope;
   this.scopedEmptyVerified=scope==="company"&&code==="search_confirmed_empty";}
}
const fail=(code,scope)=>{throw new SabyIndividualReview(code,scope);};
const list=p=>sabyCardRoute(p.url())==="list";
const detail=p=>sabyCardRoute(p.url())==="detail";
const widenedScopes=new WeakMap();
function scopeKey(s){
 return JSON.stringify({visible:s.filterVisible,blocks:s.rawChips,restrictions:s.restrictions});
}
function safeListDiag(s){
 return s?{exact_query:s.inputExact,busy:s.busy,filter_present:s.filterVisible,
   raw_blocks:s.rawChips,reported_restrictions:s.chips,panel_open:s.panelOpen,
   explicit_empty:s.explicitEmpty,active_empty:s.activeEmpty,visible_rows:s.visibleRows,
   dedicated_inn_cells:s.innCells,exact_rows:s.rows.length,capped:s.capped}:null;
}
function actionReason(e){
 return /^SABY_[A-Z0-9_]+$/.test(e?.message||"")?e.message:"ui_action_failed";
}
function priorKpps(row,inn){
 return [row["КПП"],row.__evidence?.saby?.inn===inn?row.__evidence.saby.kpp:"",
   row.__evidence?.saby_navigation_hint?.inn===inn?row.__evidence.saby_navigation_hint.kpp:""]
   .map(x=>String(x??"").trim()).filter(Boolean);
}
export function classifySabyIndividualOwner({inn,name,kpps=[],card,branch=false}={}){
 if(!card||card.inn!==inn)return "card_render_timeout";
 if(branch||card.branch||branchRE.test(card.title))return "card_branch_scope_unverified";
 if(inn?.length===12)return classifySabyIpOwner({inn,name,card,kpps});
 // A ceased label is a review only, not official liquidation proof.
 // Do not wait for missing KPP or order an irrelevant report from a
 // visibly inactive own card whose name and INN already agree.
 if(card.ceased&&sameRegisteredName(name,card.title)&&(!card.kpp||!kpps.some(x=>x!==card.kpp)))return "company_ceased";
 if(!/^\d{9}$/.test(card.kpp||""))return "card_kpp_unverified";
 if(kpps.some(x=>x!==card.kpp))return "card_kpp_conflict";
 if(!sameRegisteredName(name,card.title))return "card_legal_name_unverified";
 if(card.ceased)return "company_ceased";
 return "verified";
}
export async function readSabyIndividualOwner(p,inn){
 const url=p.url();
 if(!detail(p)||safeSabyNavigationUrl(url)!==url||new URL(url).searchParams.has("v"))return null;
 const x=await p.evaluate(scanSabyPrivateRegistryOwner,{inn,includeDocument:true}).catch(()=>null);
 if(!x||p.url()!==url)return null;
 const pair=privateSabyOwnerPair(x,inn);
 // Read only the header/requisites area, prior to contact/related panels.
 // Inactive status on some other company is not own legal status.
 const top=x.text.split(/(?:^|\n)\s*(?:Контакты(?: и телефоны)?|Контакты связанных компаний|Владельцы|Связанные компании|Автопарк компании)\s*(?:\n|$)/u,1)[0].slice(0,4500);
 return {inn,title:x.title,kpp:pair.kpp||null,pairReason:pair.reason,
   ceased:!x.relatedOnly&&/(?:^|\n)[ \t]*Деятельность прекращена(?:[ \t]+(?:с[ \t]+)?\d[^\r\n]{0,80})?[ \t]*(?:\n|$)/u.test(top),
   branch:branchRE.test(x.title),
   headTab:/(?:^|\n)\s*Головная компания\s*(?:\n|$)/u.test(top),
   route:url,...(Number.isFinite(x.documentStamp)?{documentStamp:x.documentStamp}:{})};
}
async function waitOwner(p,inn,ms){
 const end=Date.now()+ms;let last=null;
 do{
   const a=await readSabyIndividualOwner(p,inn);
   if(a){
     await sleep(300);
     const b=await readSabyIndividualOwner(p,inn);
     if(b&&JSON.stringify(a)===JSON.stringify(b)){
       if(inn.length===12||b.kpp||b.branch||b.ceased)return b;
       last=b; // incomplete requisites can hydrate later
     }
   }
   if(Date.now()>=end)return last;
   await sleep(250);
 }while(true);
}
export function selectDirectInnRow(rows){
 // The operator confirmed that the intended INN appears first.
 // Navigate to the first actual exact-INN cell, even with multiple
 // branches. This is not a legal-name/KPP/owner proof; a conflicting
 // first card remains a review. Never copy data from another row.
 return Array.isArray(rows)&&rows.length?0:-1;
}
export function directQueryProof(before,now,dispatch){
 if(!before||!directResultScope(now)||!now.rows?.length||before.documentStamp!==now.documentStamp)
   return "unconfirmed";
 if(["http_failed","http_non_success","http_unconfirmed"].includes(dispatch?.status))return "unconfirmed";
 if(dispatch?.exact_response_settled===true)return "http_completed";
 const changed=typeof now.gridStamp==="string"&&typeof before.gridStamp==="string"&&now.gridStamp!==before.gridStamp;
 if(changed)return dispatch?.exact_dispatch_observed?"dispatched_and_changed":"changed_grid_only";
 return "unconfirmed";
}
const usable=s=>!s.busy&&!s.panelOpen;
async function settledCatalog(p,inn,emit){
 const s=await waitDirectCatalog(p,inn,usable,8000);
 if(!s||s.serviceError){
   emit({stage:"catalog_not_ready",list:safeListDiag(s||await readDirectSabyCatalog(p,inn))});
   fail("search_input_failed","systemic");
 }
 return s;
}

// A committed list URL may precede the grid by several seconds. Let the
// application finish mounting before deciding whether to reload. This
// routine runs only BEFORE submission. A return never proves a result.
export async function enterSabyLookupCatalog(p,inn,settings,emit=()=>{}){
 const navStart=performance.now(),reuse=settings.reuseCatalogHistory===true;
 const atList=list(p);
 const mounted=atList?await readDirectSabyCatalog(p,inn):null;
 let before=mounted?.documentStamp;
 if(reuse&&!Number.isFinite(before)){
   try{before=await p.evaluate(()=>performance.timeOrigin);}catch{/* unobserved document */}
 }
 let forced=false,navigation=null,baseline=null;
 const navigate=async(allow,reason)=>{
   const n=await openSabyCatalog(p,{reuse:allow,timeoutMs:settings.timeoutMs,inn,onReturn:e=>{
     if(e.stage==="catalog_reload"){forced=true;emit({...e,reason:reason||e.reason});}
     else emit(e);
   }});
   navigation={history_attempted:!!n.historyAttempted,history_hit:!!n.historyHit,
     closed_detail:n.closedDetail===true,companies_link:n.companiesLink===true,entry_hit:n.entryHit===true,
     navigation_ms:Math.round(performance.now()-navStart)};
 };
 if(!atList||mounted?.panelOpen||(!mounted&&!reuse))await navigate(reuse);
 if(!list(p))fail("search_input_failed","systemic");
 if(!forced){
   baseline=await waitDirectCatalog(p,inn,usable,8000);
   if(!baseline){
     if(!list(p))fail("search_input_failed","systemic");
     emit({stage:"catalog_return_not_ready"});
     const previous=navigation;
     await navigate(false,"mount_timeout");
     if(previous)navigation={...previous,history_hit:false};
   }
 }
 if(forced){
   if(!list(p))fail("search_input_failed","systemic");
   const coldStart=performance.now();
   if(settings.reviewNav){
     baseline=await waitDirectCatalog(p,inn,s=>usable(s)&&!s.capped&&
       !s.serviceError&&!s.explicitEmpty&&s.visibleRows>0&&s.innCells>0,1000);
     if(baseline){
       const field=p.locator(DIRECT_CATALOG_INPUT).filter({visible:true});
       if(await field.count()!==1||!await field.isEditable({timeout:300}).catch(()=>false)||!list(p))baseline=null;
     }
   }
   if(!baseline)await sleep(Math.max(0,1400-(performance.now()-coldStart)));
   if(settings.reviewNav)emit({stage:"cold_catalog_probe",ready:!!baseline,elapsed_ms:Math.round(performance.now()-coldStart)});
   baseline??=await settledCatalog(p,inn,emit);
 }
 if(baseline.serviceError||!list(p))fail("search_input_failed","systemic");
 const known=Number.isFinite(before)&&before>0&&Number.isFinite(baseline.documentStamp);
 const reused=known&&!forced&&before===baseline.documentStamp;
 if(navigation&&known&&!reused)navigation.history_hit=false;
 emit({stage:"catalog_ready",list:safeListDiag(baseline),...navigation,mounted_at_entry:!!mounted&&!mounted.panelOpen,
   forced_reload:forced,document_reused:known?reused:undefined,catalog_ms:Math.round(performance.now()-navStart)});
 return baseline;
}
export async function openSabyIndividualCard(p,row,settings,{emit=()=>{},timing=null,readOnlyScope=false}={}){
 const inn=sabyInn(row?.["ИНН"]),name=String(row?.["Организация"]||"").trim(),kpps=priorKpps(row,inn);
 if(!inn||!name)fail("search_no_unique_result");
 const issue=sabyInputIssue(inn,name);
 const inputFailure=()=>{
   const code=issue==="ip_source_name_incomplete"?"card_legal_name_unverified":issue;
   const error=new SabyIndividualReview(code);
   error.inputIssue=issue;
   throw error;
 };
 if(issue&&issue!=="ip_source_name_incomplete")inputFailure();
 if(inn.length===12?kpps.length>0:kpps.some(k=>!/^\d{9}$/.test(k))||new Set(kpps).size>1)fail("card_kpp_conflict");
 // An incomplete source cannot match any card under the full-name rule.
 // Keep the same company review and avoid a pointless search or reopen.
 if(issue==="ip_source_name_incomplete"){
   emit({stage:issue});
   inputFailure();
 }
 const started=performance.now();let submitted=false,stage="catalog",silentRecovered=false;
 const verifyAlias=async(card,unique)=>{
   // Reuse the current Saby detail before opening even a Saby public tab.
   // A contradiction is final. A missing pair can still be checked on Saby.
   let alias;
   if(settings.reportNameCheck===true&&!card.headTab){
     alias=await checkSabyReportNames({page:p,row,inn,kpp:card.kpp,title:card.title,route:card.route,
       lookupRegistration:settings.lookupRegistration});
     emit({stage:"report_name_check",reason:alias.reason,accepted:alias.ok});
     if(!alias.ok&&!["saby_pair_missing","saby_pair_unproven","saby_scope_unsupported"].includes(alias.reason))
       fail("card_legal_name_unverified");
   }
   if(!alias?.ok&&p.url()===card.route){
     alias=await verifySabyPublicNameFallback(p,inn,name,{
       reason:"legal_name_not_verified",detail:{hasScopedInn:true,route:"detail",detailContentPresent:true}
     },{selectedSearchTitle:card.title,maxHydrationPolls:1});
     emit({stage:"registered_alias_outcome",...safeSabyAliasDiagnostic(alias)});
     if(!alias?.ok&&unique&&p.url()===card.route&&
        ["public_route_untrusted","public_page_unavailable","requisites_unavailable","registered_name_not_rendered"]
          .includes(alias?.public_verification?.reason)&&settings.reviewNav?.remember?.(row,card))
       emit({stage:"name_retry_route_recorded"});
   }
   if(alias?.ok&&alias.identity?.kpp===card.kpp&&p.url()===card.route){
     const current=await readSabyIndividualOwner(p,inn);
     if(current&&JSON.stringify(current)===JSON.stringify(card)){
       emit({stage:"registered_alias_verified"});
       return {identity:alias.identity,verifiedRoute:card.route};
     }
   }
   if(trace.hasSubscribers)trace.publish({event:"alias_refused",inn,
     reason:!alias?.ok?alias?.public_verification?.reason||alias?.reason||"alias_unproven":
       alias.identity?.kpp!==card.kpp?"alias_kpp_mismatch":p.url()!==card.route?"alias_route_changed":"alias_owner_changed"});
   fail("card_legal_name_unverified");
 };
 // Observe only request counts before navigation.
 // inn_submitted is the legacy UI timing boundary only. An outgoing
 // first-party request with this exact token has its own timestamp.
 const transport=observeSabySearchTransport(p,inn,{armed:false,
   onDispatch:e=>emit({stage:"query_dispatched",...e})});
 try{
   const retry=settings.reportNameCheck===true&&settings.publicIdentityFallback===true&&
     settings.reviewNav?.take?.(row);
   if(retry){
     stage="retry_navigation";
     const probe=await trySabyReviewRoute(p,retry,waitOwner,settings.timeoutMs||45000);
     if(probe?.blocked)fail("search_service_unavailable","systemic");
     const hit=Boolean(probe?.card&&retry.inn===inn&&retry.name===row["Организация"]&&
       classifySabyIndividualOwner({inn,name,kpps,card:probe.card})==="card_legal_name_unverified");
     emit({stage:"name_retry_route",hit,elapsed_ms:Math.round(performance.now()-started)});
     if(hit){
       if(settings.reuseCatalogHistory===true)
         rememberSabyStandaloneCard(p,probe.card.route,{inn,detailStamp:probe.card.documentStamp});
       transport.stop();
       if(timing)timing.search_ms=Math.round(performance.now()-started);
       stage="registered_alias";
       return await verifyAlias(probe.card,false);
     }
   }
   stage="catalog";
   const ready=()=>settledCatalog(p,inn,emit);
   const returning=settings.reuseCatalogHistory===true&&detail(p);
   const priorInput=returning?previousSabyListInput(p):"";
   const readList=()=>readDirectSabyCatalog(p,inn,priorInput);
   let baseline=await enterSabyLookupCatalog(p,inn,settings,emit);
   const returnStamp=baseline.documentStamp;
   if(returning&&!returnedCatalogReady(baseline)){
     const since=performance.now();
     const hydrated=await waitDirectCatalog(p,inn,s=>s.serviceError||s.documentStamp!==returnStamp||
       returnedCatalogReady(s),8000);
     emit({stage:"return_grid",ready:!!hydrated&&hydrated.documentStamp===returnStamp&&returnedCatalogReady(hydrated),
       elapsed_ms:Math.round(performance.now()-since),list:safeListDiag(hydrated)});
     if(hydrated?.serviceError)fail("search_service_unavailable","systemic");
     if(!hydrated||hydrated.documentStamp!==returnStamp)fail("search_input_failed","systemic");
     baseline=hydrated;
   }
   const findSearch=async(page,{timeoutMs=5000}={})=>{
     const field=page.locator(DIRECT_CATALOG_INPUT).filter({visible:true});
     const until=Date.now()+Math.min(8000,timeoutMs);
     do{
       if(!list(page))return {field:null,reason:"route_changed"};
       if(await field.count()===1&&await field.isEditable())return {field,method:"scoped_native_search"};
       await sleep(250);
     }while(Date.now()<until);
     return {field:null,reason:"scoped_search_field_unavailable"};
   };
   let queryStarted=0,fieldAttempts=0;
   const submit=async(recover=false)=>{
     stage="submit";
     const fields={};
     const activate=(field,expected,dispatchSeen,afterFill)=>activateDirectInput(field,{
       stamp:baseline.documentStamp,expected,previousInn:priorInput,afterFill,dispatchSeen,emit});
     const r=await submitSabyCompanySearch(p,inn,{isListRoute:()=>list(p),findSearch,
       ...(returning?{
         pinInput:field=>pinDirectInput(field,baseline.documentStamp),
         prepareInput:(field,expected,sent)=>activate(field,expected,sent,false),
         checkInput:async(field,expected,sent)=>await activate(field,expected,sent,true)==="exact",
         canRefill:async()=>{
           const s=await readList();
           return returnedCatalogReady(s)&&s.documentStamp===baseline.documentStamp&&
             s.listEntry===baseline.listEntry&&s.gridStamp===baseline.gridStamp&&scopeKey(s)===scopeKey(baseline)&&
             (s.inputExact||s.inputEmpty||s.inputRestored)&&transport.canRetryInput();
         }
       }:{}),
       beforeFirstFill:async()=>{
         // A late send during reacquisition supersedes the recovery.
         // Keep the original observer and its counters across this race.
         if(recover)return silent(await readList(),true);
         transport.arm();
       },dispatchSeen:()=>transport.hasExactInnEvidence()||blocked(),
       onRetry:e=>emit({stage:"field_reacquire",operation:e.stage,reason:e.reason}),
       onTiming:(key,ms)=>{fields[key]=(fields[key]??0)+ms;},
       timeoutMs:5000,actionTimeoutMs:5000,maxAttempts:recover?1:2});
     if(!r.ok){
       emit({stage:"submit_failed",operation:r.stage||"find",reason:r.reason,...fields,...transport.dispatch()});
       fail("search_input_failed","systemic");
     }
     if(blocked())fail("search_service_unavailable","systemic");
     fieldAttempts=r.attempts;
     submitted=true;queryStarted=Date.now();
     emit({stage:"inn_submitted",attempts:r.attempts,recovery:recover,...fields,...transport.dispatch()});
   };
   // An exact row may still be the old grid while the request is in
   // flight. Keep observing it instead of failing before completion.
   const available=s=>s.inputExact&&!s.busy&&!s.panelOpen&&(s.serviceError||s.capped||
     s.rows.length>0&&(s.gridStamp!==baseline.gridStamp||!transport.hasExactInnEvidence()||
       transport.hasSettledExactInnResponse()||blocked())||
     s.explicitEmpty&&Date.now()-queryStarted>=1200&&(!returning||transport.hasSettledExactInnResponse()));
   const blocked=()=>{
     const x=transport.summary();
     return Boolean(x.http_401||x.http_403||x.http_429||x.http_5xx);
   };
   const silent=(s,recheck=false)=>s&&(s.inputExact||returning&&(s.inputEmpty===true||s.inputRestored===true))&&
     !s.busy&&!s.panelOpen&&!s.explicitEmpty&&!s.serviceError&&!s.capped&&
     (!returning||fieldAttempts===1&&returnedCatalogReady(s)&&s.targetCells===0&&
       s.documentStamp===returnStamp&&s.listEntry===baseline.listEntry&&
       s.gridStamp===baseline.gridStamp&&scopeKey(s)===scopeKey(baseline)&&transport.canRetryInput())&&
     shouldRecoverSilentSabySearch({route:list(p)?"list":"other",reason:"not_found",
       observed:s.rows.length,elapsedMs:Date.now()-queryStarted,alreadyRecovered:!recheck&&silentRecovered,
       exactTransportEvidence:transport.hasExactInnEvidence(),serviceBlocked:blocked()});
   const waitResult=async(predicate=available)=>{
     stage="results";
     const s=await waitDirectCatalog(p,inn,predicate,Math.min(18000,settings.timeoutMs||45000),priorInput);
     const latest=s||await readList();
     emit({stage:"query_result",list:safeListDiag(latest),settled:!!s&&available(s),
       elapsed_ms:Date.now()-queryStarted,input_empty:latest?.inputEmpty,
       previous_input:latest?.inputRestored,visible_target_cells:latest?.targetCells,
       same_document:!!latest&&latest.documentStamp===baseline.documentStamp,
       grid_unchanged:!!latest&&latest.gridStamp===baseline.gridStamp,
       ...transport.dispatch(),
       transport:transport.summary()});
     if(latest?.serviceError||blocked())fail("search_service_unavailable","systemic");
     return s;
   };
   await submit();
   let state=await waitResult(s=>available(s)||silent(s)),expanded=false,widened=false;
   // A warm list can restore its empty search input after Enter. Recover
   // only an unchanged grid in the same scope, and only before any send.
   if(silent(state||await readList())){
     // One last read before recovery. A delayed
     // response, positive row, changed input or blocked session wins.
     const fresh=await readList();
     if(blocked()||fresh?.serviceError)fail("search_service_unavailable","systemic");
     if(!silent(fresh)){
       state=await waitResult();
     }else if(returning){
       silentRecovered=true;stage="silent_query_recovery";
       emit({stage:"silent_query_recovery",mode:"same_document",input_empty:fresh.inputEmpty,new_export:false});
       await submit(true);
       state=await waitResult();
     }else{
       silentRecovered=true;stage="silent_query_recovery";
       emit({stage:"silent_query_recovery",mode:"fresh_catalog",new_export:false});
       await openSabyCatalog(p,{reuse:false,timeoutMs:settings.timeoutMs,inn,onReturn:e=>emit({...e,reason:stage})});
       await sleep(1400);baseline=await ready();
       if(blocked())fail("search_service_unavailable","systemic");
       if(transport.hasExactInnEvidence())fail("search_zero_unconfirmed");
       await submit();state=await waitResult();
     }
   }
   const expand=async()=>{
     if(readOnlyScope||expanded||!state?.activeEmpty)return;
     // This is the exact current query's visible ordinary status
     // link. A regional chip is not a reason to block it.
     stage="status";
     try{
       expanded=await expandSabyAnyStatus(p,inn,{settled:()=>!blocked(),beforeClick:()=>transport.arm()});
       emit({stage:"any_status_action",applied:expanded});
     }catch(e){emit({stage:"any_status_action",applied:false,reason:actionReason(e)});}
     if(expanded){
       queryStarted=Date.now();
       state=await waitResult(s=>available(s)&&!s.activeEmpty);
     }
   };
   await expand();
   // Only a missing main company can justify expanding the catalogue.
   // Try one normal filter reset for a previously unseen observed
   // restricted scope. Do not retry the same unrecognized default
   // filter for every company or require a zero-chip postcondition.
   const current=state||await readDirectSabyCatalog(p,inn);
   const onlyBranches=!!current?.rows.length&&current.rows.every(r=>r.branch);
   const priorBranch=onlyBranches&&current===state&&
     directQueryProof(baseline,state,transport.dispatch())!=="unconfirmed"?state:null;
   if(!readOnlyScope&&current?.inputExact&&!current.serviceError&&!current.capped&&
      (current.explicitEmpty||onlyBranches)&&current.chips>0){
     let tried=widenedScopes.get(p);
     if(!tried){tried=new Set();widenedScopes.set(p,tried);}
     const key=scopeKey(current);
     if(!tried.has(key)){
       tried.add(key);
       if(tried.size>8)tried.delete(tried.values().next().value);
       stage="scope_widen";
       const result=await widenDirectSabyCatalog(p);
       emit({stage:"scope_widen",...result});
       let after=await readDirectSabyCatalog(p,inn);
       if(result.applied||after?.panelOpen||!after){
         // The filter can remount its search control, clear the INN
         // or leave a dialog open after an unsupported action.
         if(!after||after.panelOpen){
           await openSabyCatalog(p,{reuse:false,timeoutMs:settings.timeoutMs,inn,onReturn:e=>emit({...e,reason:stage})});
           await sleep(1400);
         }
         baseline=await ready();
         tried.add(scopeKey(baseline));
         widened=true;
         // A reset may restore active-only status. Permit the same
         // explicit expansion once in the new scope, not a loop.
         expanded=false;
         await submit();
         state=await waitResult();
         await expand();
       }
     }
   }
   if(state?.serviceError||blocked())fail("search_service_unavailable","systemic");
   if(state?.capped)fail("search_ambiguous");
   if(!state?.rows.length){
     emit({stage:"no_result",explicit:!!state?.explicitEmpty,expanded,widened,
       scope_verified:state?.chips===0&&state?.filterVisible===true});
     // Never convert an active-only, filtered, or otherwise unknown
     // absence into a durable company absence. No zero-fleet inference.
     fail(transport.hasSettledExactInnResponse()&&state?.emptyOther&&expanded&&state.chips===0&&state.filterVisible===true?
       "search_confirmed_empty":"search_zero_unconfirmed");
   }
   if(!directResultScope(state))fail("search_scan_error","systemic");
   // A local cache can serve a fresh visible result without a network
   // event. An unchanged grid cannot be attributed to an unobserved
   // request. Neither kind of evidence proves legal ownership.
   let proof=directQueryProof(baseline,state,transport.dispatch());
   // Widening may keep the exact same branch-only results on screen.
   // Preserve the review path only. This cannot authorize a head office.
   if(proof==="unconfirmed"&&widened&&priorBranch&&state.documentStamp===priorBranch.documentStamp&&
      state.gridStamp===priorBranch.gridStamp&&JSON.stringify(state.rows)===JSON.stringify(priorBranch.rows)&&
      state.rows.every(r=>r.branch===true))proof="prior_branch_review";
   emit({stage:"query_proof",basis:proof,...transport.dispatch()});
   if(proof==="unconfirmed")fail("search_zero_unconfirmed");
   const index=selectDirectInnRow(state.rows);
   if(index<0)fail("search_ambiguous");
   const selected=state.rows[index],origin=p.url();
   stage="click_result";
   emit({stage:"result_selected",exact_rows:state.rows.length,branch:selected.branch,index});
   const clickStart=performance.now();
   await clickDirectResult(p,inn,state,index);
   transport.stop();
   if(timing)timing.search_ms=Math.round(performance.now()-started);
   stage="card";
   const cardStarted=performance.now();
   const card=await waitOwner(p,inn,Math.min(18000,settings.timeoutMs||45000));
   const cardTiming={result_click_ms:Math.round(cardStarted-clickStart),
     owner_wait_ms:Math.round(performance.now()-cardStarted)};
   if(timing)timing.identity_ms=Math.round(performance.now()-cardStarted);
   if(!card){
     emit({stage:"card_unverified",...cardTiming,route:detail(p)?"detail":list(p)?"list":"other",
       ...(detail(p)?{structure:await diagnoseSabyPrivateOwnerStructure(p,inn,selected.display).catch(()=>null)}:
         {list:safeListDiag(await readDirectSabyCatalog(p,inn))})});
     fail("card_render_timeout");
   }
   const code=classifySabyIndividualOwner({inn,name,kpps,card,branch:selected.branch});
   if(trace.hasSubscribers)trace.publish({event:"owner_check",inn,status:code,pair:card.pairReason,
     head_tab:card.headTab,branch:card.branch||selected.branch,ceased:card.ceased,ip:inn.length===12,
     name_match:sameRegisteredName(name,card.title),kpp_present:!!card.kpp});
   const remembered=settings.reuseCatalogHistory===true&&rememberSabyCatalogOrigin(p,origin,card.route,{
     stamp:state.documentStamp,detailStamp:card.documentStamp,inn,listEntry:state.listEntry});
   emit({stage:"own_card",...cardTiming,history_enabled:settings.reuseCatalogHistory===true,
     card_same_document:Number.isFinite(card.documentStamp)?state.documentStamp===card.documentStamp:undefined,
     history_origin_remembered:remembered,status:code,kpp_present:!!card.kpp,
     legal_status:card.ceased?"ceased_label_observed":"not_established",branch:card.branch});
   if(code==="verified")return {identity:inn.length===12?
     {inn,name,verified:true,verification:"scoped_ip_exact_full_name",private_title:card.title}:
     {inn,name:card.title,kpp:card.kpp,verified:true},verifiedRoute:card.route};
   // Preserve the established independent registered full/short-name
   // proof for genuine aliases, once only after the actual card has
   // settled. A different name is never accepted just because INN matches.
   // Inactive or branch cards are reviews, not exportable leads.
   if(inn.length===10&&code==="card_legal_name_unverified"&&!card.ceased&&!card.branch&&!selected.branch&&
      settings.publicIdentityFallback===true){
     stage="registered_alias";
     return await verifyAlias(card,state.rows.length===1);
   }
   fail(code);
 }catch(e){
   if(e instanceof SabyIndividualReview)throw e;
   emit({stage:"lookup_action_failed",operation:stage,reason:actionReason(e),
     route:list(p)?"list":detail(p)?"detail":"other"});
   fail(submitted?"search_scan_error":"search_input_failed","systemic");
 }finally{
   transport.stop();
   emit({stage:"lookup_complete",elapsed_ms:Math.round(performance.now()-started)});
 }
}
