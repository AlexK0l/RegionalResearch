import {returnToSabyList,returnViaCompanies} from "./sabyCatalogReturn.js";
// Reuse only browser-observed catalog/detail history, not guessed routes
// or a second persistent tab. Navigation hints NEVER establish ownership.
import {sabyCardRoute} from "./sabyCard.js";
import {safeSabyNavigationUrl} from "./sabyVisitPolicy.js";
import {compareSabyVerifiedFleetDetail} from "./sabyFleetRouteContinuity.js";
import {readSabySearchState} from "./sabySearchState.js";

export const SABY_CATALOG_URL="https://profile.saby.ru/page/company-list-prof";
const origins=new WeakMap(),misses=new WeakMap(),mountedMisses=new WeakMap();
const MAX_MISSES=3;
function listUrl(raw){
  try{
    const u=new URL(String(raw||""));
    return u.origin==="https://profile.saby.ru"&&!u.username&&!u.password&&
      u.pathname==="/page/company-list-prof"&&!u.search&&!u.hash?u.href:null;
  }catch{return null;}
}
// Known local=false is a NAVIGATION allowlist value only. Do not extend
// private-card identity/section route-continuity policy.
function sameHistoryCard(a,b){
  const first=safeSabyNavigationUrl(a),last=safeSabyNavigationUrl(b);
  if(!first||!last)return false;
  const x=new URL(first),y=new URL(last);
  x.searchParams.delete("local");y.searchParams.delete("local");
  return compareSabyVerifiedFleetDetail(x.href,y.href).ok;
}
export function rememberSabyCatalogOrigin(page,origin,verifiedDetail,{stamp,detailStamp=stamp,inn,listEntry}={}){
  origins.delete(page);
  const listing=listUrl(origin),detail=safeSabyNavigationUrl(verifiedDetail);
  if(!listing||!detail||page.url()!==verifiedDetail||sabyCardRoute(detail)!=="detail")return false;
  origins.set(page,{listing,detail,stamp,detailStamp,previousInn:inn,listEntry});
  return true;
}
// A saved link has no list history to traverse. Once the live card has
// passed the normal owner checks, allow only its native Companies link.
export function rememberSabyStandaloneCard(page,verifiedDetail,{inn,detailStamp}={}){
  origins.delete(page);
  const detail=safeSabyNavigationUrl(verifiedDetail);
  if(!detail||detail!==verifiedDetail||page.url()!==detail||!validInn(inn)||
      !Number.isFinite(detailStamp)||detailStamp<=0)return false;
  origins.set(page,{listing:SABY_CATALOG_URL,detail,detailStamp,standalone:true,previousInn:inn});
  return true;
}
export function rememberSabyEmptyCatalog(page){
  const listing=listUrl(page.url());
  if(!listing)return false;
  origins.set(page,{listing,empty:true});
  return true;
}
// A completed query can leave the authenticated catalog mounted even
// when no unique result was found. This is a navigation optimization,
// NOT evidence that the previous company does not exist. Reuse only
// the same document, exact old query, stable flags and idle transport.
const validInn=inn=>/^(?:\d{10}|\d{12})$/.test(inn||"");
// Consume this hint only in the lookup which returns from the actual
// detail. It can identify a restored previous input, never a new result.
export function previousSabyListInput(page){
  const prior=origins.get(page);
  if(!prior?.detail||prior.standalone||!validInn(prior.previousInn)||
     prior.stamp!==prior.detailStamp||!sameHistoryCard(prior.detail,page.url()))return "";
  return prior.previousInn;
}
async function documentStamp(page){
  try{
    const stamp=await page.evaluate(()=>performance.timeOrigin);
    return Number.isFinite(stamp)&&stamp>0?stamp:null;
  }catch{return null;}
}
export async function rememberSabySettledCatalog(page,{
  inn,observed,selection,beforeSearch,first,last,isSettled=()=>false
}={}){
  const listing=listUrl(page.url());
  if(!listing||!validInn(inn)||selection!=="not_found"||observed!==0||
     beforeSearch?.inputExact!==false||beforeSearch?.serviceError!==false||
     ![first,last].every(s=>s?.inputExact===true&&s.serviceError===false&&
       typeof s.explicitEmpty==="boolean"&&typeof s.spinnerVisible==="boolean")||
     first.explicitEmpty!==last.explicitEmpty||
     first.spinnerVisible!==last.spinnerVisible||
     (last.spinnerVisible&&beforeSearch.spinnerVisible!==true))return false;
  try{
    if(isSettled()!==true)return false;
    const stamp=await documentStamp(page);
    if(stamp===null||page.url()!==listing||isSettled()!==true)return false;
    origins.set(page,{listing,settled:true,previousInn:inn,stamp,
      empty:last.explicitEmpty,busy:last.spinnerVisible});
    return true;
  }catch{return false;}
}
// A positive result can leave the authenticated catalog mounted if its
// actual ordinary detail link is used in another page. No legal identity
// is carried across searches. The same one-use document/query checks
// already used for settled zero-result catalogs remain mandatory.
export async function rememberSabyResolvedCatalog(page,{
  inn,proof,beforeSearch,first,last,isSettled=()=>false
}={}){
  const listing=listUrl(page.url());
  if(!listing||!validInn(inn)||safeSabyNavigationUrl(proof?.route)!==proof?.route||
    !Number.isFinite(proof?.stamp)||proof.stamp<=0||
    beforeSearch?.inputExact!==false||beforeSearch?.serviceError!==false||
    ![first,last].every(s=>s?.inputExact===true&&s.serviceError===false&&
      s.explicitEmpty===false&&typeof s.spinnerVisible==="boolean")||
    first.spinnerVisible!==last.spinnerVisible||
    (last.spinnerVisible&&beforeSearch.spinnerVisible!==true))return false;
  try{
    if(isSettled()!==true)return false;
    const stamp=await documentStamp(page);
    if(stamp!==proof.stamp||page.url()!==listing||isSettled()!==true)return false;
    origins.set(page,{listing,settled:true,previousInn:inn,stamp,empty:false,busy:last.spinnerVisible});
    return true;
  }catch{return false;}
}
export function forgetSabyCatalogOrigin(page){origins.delete(page);}
export function noteSabyCatalogColdFallback(page,{mounted=false}={}){
  const budget=mounted?mountedMisses:misses;
  budget.set(page,Math.min(MAX_MISSES,(budget.get(page)||0)+1));
}
// Scheduler hint only: the actual navigation must still revalidate
// the same document, prior query and UI immediately before submission.
export function hasSabyMountedCatalogHint(page){
  const prior=page&&origins.get(page);
  return Boolean(prior?.settled&&(mountedMisses.get(page)||0)<MAX_MISSES&&page.url()===prior.listing);
}
// A single card may push several UI history entries. Return directly
// to the actual catalog entry observed at selection, only in the same
// document and only across an unbroken run of that very card's tabs.
// No URLs, entry keys or previous company data are emitted.
async function goToListEntry(page,prior,detail,timeoutMs){
  if(typeof prior.listEntry!=="string"||!prior.listEntry||!Number.isFinite(prior.stamp)||
     typeof page.evaluate!=="function"||typeof page.waitForURL!=="function")return "unavailable";
  const pin={detail,listing:prior.listing,key:prior.listEntry,stamp:prior.stamp};
  let attempted=false;
  try{
    const chain=await page.evaluate(({detail,listing,key,stamp})=>{
      const nav=globalThis.navigation;
      if(!nav?.currentEntry||typeof nav.traverseTo!=="function"||location.href!==detail||
         performance.timeOrigin!==stamp||nav.transition)return null;
      const entries=nav.entries(),start=entries.findIndex(e=>e.key===key),end=nav.currentEntry.index;
      if(start<0||end<=start||end-start>8||entries[start].url!==listing||entries[end].url!==detail)return [];
      const path=entries.slice(start,end+1);
      return path.every(e=>e.sameDocument&&e.url)?path.map(e=>({key:e.key,url:e.url})):[];
    },pin);
    if(!Array.isArray(chain))return "unavailable";
    if(chain.length<2||!chain.slice(1).every(e=>sameHistoryCard(prior.detail,e.url))||
       page.url()!==detail)return "miss";
    attempted=true;
    const issued=await page.evaluate(({pin,chain})=>{
      const nav=globalThis.navigation;
      if(nav.transition||performance.timeOrigin!==pin.stamp||location.href!==pin.detail||
        nav.currentEntry.key!==chain.at(-1).key)return false;
      const live=nav.entries().slice(nav.currentEntry.index+1-chain.length,nav.currentEntry.index+1);
      if(live.length!==chain.length||!live.every((e,i)=>e.sameDocument&&
        e.key===chain[i].key&&e.url===chain[i].url))return false;
      const move=nav.traverseTo(pin.key);
      move.committed.catch(()=>{});move.finished.catch(()=>{});
      return true;
    },{pin,chain});
    if(!issued)return "miss";
    await page.waitForURL(prior.listing,{waitUntil:"commit",timeout:Math.min(2200,timeoutMs)});
    return page.url()===prior.listing&&await page.evaluate(({key,stamp})=>
      performance.timeOrigin===stamp&&globalThis.navigation?.currentEntry?.key===key,pin)&&
      page.url()===prior.listing?"mounted":"miss";
  }catch{return attempted?"miss":"unavailable";}
}
export async function openSabyCatalog(page,{
  reuse=false,timeoutMs=45000,inn,readSearchState=readSabySearchState,onReturn=()=>{}
}={}){
  const prior=origins.get(page);
  origins.delete(page);
  const permitted=reuse===true&&!prior?.standalone&&(misses.get(page)||0)<MAX_MISSES;
  const reload=async reason=>{
    onReturn({stage:"catalog_reload",reason});
    await page.goto(SABY_CATALOG_URL,{waitUntil:"commit",timeout:timeoutMs});
  };
  // A failed back-navigation from a detail is not evidence that an
  // already mounted, independently proven catalog is unusable.
  if(reuse===true&&(mountedMisses.get(page)||0)<MAX_MISSES&&prior?.settled){
    // Consume this one-use observation before ANY new submission.
    // A changed document, repeated INN, or changed UI goes cold.
    try{
      if(validInn(inn)&&inn!==prior.previousInn&&page.url()===prior.listing&&
         await documentStamp(page)===prior.stamp){
        const state=await readSearchState(page,prior.previousInn);
        if(state?.inputExact===true&&state.serviceError===false&&
           state.explicitEmpty===prior.empty&&state.spinnerVisible===prior.busy&&
           await documentStamp(page)===prior.stamp&&page.url()===prior.listing)
          return {historyAttempted:true,historyHit:true,mountedAttempted:true,
            mountedReuse:true,mountedPreviousInn:prior.previousInn};
      }
    }catch{/* Cold fallback before sending any new query. */}
    noteSabyCatalogColdFallback(page,{mounted:true});
    await reload("settled_changed");
    return {historyAttempted:true,historyHit:false,mountedAttempted:true};
  }
  if(permitted&&prior?.empty&&page.url()===prior.listing)
    return {historyAttempted:true,historyHit:true};
  // Finance/fleet navigation may change a UI tab on the same verified
  // UUID. Use the same route allowlist as Back, then pin the exact CURRENT
  // URL and original document stamp for the one permitted close.
  const currentDetail=page.url();
  const continuity=!!prior?.detail&&sameHistoryCard(prior.detail,currentDetail);
  const freshTarget=reuse===true&&continuity&&validInn(inn)&&validInn(prior.previousInn)&&inn!==prior.previousInn;
  const sameDocument=continuity&&prior.stamp===prior.detailStamp;
  if(freshTarget&&sameDocument&&!prior.standalone){
    const close=await returnToSabyList(page,{...prior,detail:currentDetail},timeoutMs);
    onReturn({stage:"catalog_close",status:close,ui_changed:prior.detail!==currentDetail});
    if(close==="mounted")return {historyAttempted:false,historyHit:true,closedDetail:true};
    if(close==="new_document")return {historyAttempted:false,historyHit:false};
    if(close==="miss"){
      // A late close may already have popped the history entry.
      // No speculative second Back, and no search in an unknown scope.
      if(page.url()!==prior.listing)await reload("close_failed");
      return {historyAttempted:false,historyHit:false,closedDetail:false};
    }
  }
  // A directly mounted contractor can have no underlying list or
  // traversable list entry. The left navigation is a separate way back
  // and is independent of the three-miss Back budget.
  if(freshTarget){
    // Opening a company can replace the whole document. Bind the native
    // link to the document observed together with the live card's INN,
    // never to a stale stamp from the search results.
    let reason;
    const native=await returnViaCompanies(page,{...prior,detail:currentDetail,stamp:prior.detailStamp},timeoutMs,r=>{reason=r;});
    onReturn({stage:"catalog_companies",status:native,reason,standalone:!!prior.standalone,same_document:sameDocument});
    if(native==="mounted")return {historyAttempted:false,historyHit:true,companiesLink:true};
    if(native==="miss"||native==="new_document"){
      // A click was issued. Never traverse another entry after it.
      if(native==="miss"&&page.url()!==prior.listing)await reload("companies_failed");
      return {historyAttempted:false,historyHit:false,companiesLink:true};
    }
  }
  if(permitted&&freshTarget&&sameDocument){
    const status=await goToListEntry(page,prior,currentDetail,timeoutMs);
    onReturn({stage:"catalog_entry_return",status});
    if(status==="mounted")return {historyAttempted:true,historyHit:true,entryHit:true};
    if(status==="miss"){
      // A late traversal may still commit. Never send another Back.
      noteSabyCatalogColdFallback(page);
      if(page.url()!==prior.listing)await reload("entry_failed");
      return {historyAttempted:true,historyHit:false};
    }
  }
  const canReuse=permitted&&continuity&&sameDocument&&currentDetail===page.url()&&
    typeof page.goBack==="function";
  if(canReuse){
    const until=Date.now()+Math.min(2500,timeoutMs);
    try{
      // One history entry for the clicked card, plus at most one known
      // UI-only entry created by contact/finance/fleet navigation.
      for(let hop=0;hop<2&&Date.now()<until;hop++){
        const before=page.url();
        await page.goBack({waitUntil:"commit",timeout:Math.max(1,until-Date.now())});
        // Same-document history changes in Wasaby can be asynchronous.
        // Wait for this one traversal before deciding that it missed.
        if(page.url()===before&&typeof page.waitForURL==="function"&&Date.now()<until){
          await page.waitForURL(url=>url.href!==before,{waitUntil:"commit",
            timeout:Math.min(900,Math.max(1,until-Date.now()))}).catch(()=>{});
        }
        const current=page.url();
        if(current===prior.listing)return {historyAttempted:true,historyHit:true};
        if(current===before||!sameHistoryCard(prior.detail,current))break;
      }
    }catch{/* Cold fallback before submitting any new query. */}
    noteSabyCatalogColdFallback(page);
    if(page.url()===prior.listing)return {historyAttempted:true,historyHit:false};
  }
  await reload(reuse!==true?"disabled":!prior?"no_origin":!continuity?"detail_changed":
    prior.standalone?"standalone_no_link":!sameDocument?"new_card_no_link":
    !permitted?"history_budget":canReuse?"back_missed":"back_unavailable");
  return {historyAttempted:Boolean(canReuse),historyHit:false};
}
