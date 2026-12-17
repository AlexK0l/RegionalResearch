import {returnToSabyList} from "./sabyCatalogReturn.js";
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
export function rememberSabyCatalogOrigin(page,origin,verifiedDetail,{stamp,inn}={}){
  origins.delete(page);
  const listing=listUrl(origin),detail=safeSabyNavigationUrl(verifiedDetail);
  if(!listing||!detail||page.url()!==verifiedDetail||sabyCardRoute(detail)!=="detail")return false;
  origins.set(page,{listing,detail,stamp,previousInn:inn});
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
export async function openSabyCatalog(page,{
  reuse=false,timeoutMs=45000,inn,readSearchState=readSabySearchState
}={}){
  const prior=origins.get(page);
  origins.delete(page);
  const permitted=reuse===true&&(misses.get(page)||0)<MAX_MISSES;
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
    await page.goto(SABY_CATALOG_URL,{waitUntil:"commit",timeout:timeoutMs});
    return {historyAttempted:true,historyHit:false,mountedAttempted:true};
  }
  if(permitted&&prior?.empty&&page.url()===prior.listing)
    return {historyAttempted:true,historyHit:true};
  if(reuse===true&&prior?.detail&&validInn(inn)&&validInn(prior.previousInn)&&
     inn!==prior.previousInn&&prior.detail===page.url()){
    const close=await returnToSabyList(page,prior,timeoutMs);
    if(close==="mounted")return {historyAttempted:false,historyHit:true,closedDetail:true};
    if(close==="miss"){
      // A late close may already have popped the history entry.
      // No speculative second Back, and no search in an unknown scope.
      await page.goto(SABY_CATALOG_URL,{waitUntil:"commit",timeout:timeoutMs});
      return {historyAttempted:false,historyHit:false,closedDetail:false};
    }
  }
  const canReuse=permitted&&prior?.detail&&sameHistoryCard(prior.detail,page.url())&&
    typeof page.goBack==="function";
  if(canReuse){
    const until=Date.now()+Math.min(2500,timeoutMs);
    try{
      // One history entry for the clicked card, plus at most one known
      // UI-only entry created by contact/finance/fleet navigation.
      for(let hop=0;hop<2&&Date.now()<until;hop++){
        const before=page.url();
        await page.goBack({waitUntil:"commit",timeout:Math.max(1,until-Date.now())});
        const current=page.url();
        if(current===prior.listing)return {historyAttempted:true,historyHit:true};
        if(current===before||!sameHistoryCard(prior.detail,current))break;
      }
    }catch{/* Cold fallback before submitting any new query. */}
    noteSabyCatalogColdFallback(page);
  }
  await page.goto(SABY_CATALOG_URL,{waitUntil:"commit",timeout:timeoutMs});
  return {historyAttempted:Boolean(canReuse),historyHit:false};
}
