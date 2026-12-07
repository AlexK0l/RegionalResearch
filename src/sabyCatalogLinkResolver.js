// Optional ordinary-UI navigation experiment. A real anchor on the
// already selected exact result is the ONLY new navigation source.
// Never read hidden application state or construct a contractor UUID.
// This module cannot establish legal identity or authorize an export.
import {safeSabyNavigationUrl} from "./sabyVisitPolicy.js";
import {sabyNameMatches} from "./sabyEnrichment.js";
import {sabySearchDisplayName,overlappingSabyCard} from "./sabySearchRows.js";

const norm=x=>String(x||"").replace(/\s+/gu," ").trim();
export function safeSabyObservedAnchorUrl(raw){
  const u=safeSabyNavigationUrl(raw);
  if(!u||u!==raw)return null;
  const parsed=new URL(u);
  // Accept the ordinary authenticated detail route already verified in
  // the real export journal (anchor=about&tab=all&page=public&local=false).
  // Do not allow arbitrary widget/deep-link parameters or versioned routes.
  const allowed={source:"internal",local:"false",anchor:"about",tab:"all",page:"public"};
  return !parsed.hash&&[...parsed.searchParams].every(([k,v])=>k==="id"||
    Object.hasOwn(allowed,k)&&allowed[k]===v)?u:null;
}
// Serialized into page.evaluate. Require the actual currently hit
// ordinary anchor and the same visible result rectangle/text used by
// the existing candidate scanner. A DIV/onClick-only result is not
// a URL source; the existing click path remains available.
export function scanSabySelectedResultAnchor({rect,text}={}){
  const norm=x=>String(x||"").replace(/\s+/gu," ").trim();
  if(!rect||![rect.x,rect.y,rect.w,rect.h].every(Number.isFinite)||rect.w<190||rect.h<24||
    typeof text!=="string"||text.length>700)return null;
  const x=rect.x+Math.min(120,rect.w*.25),y=rect.y+Math.min(20,rect.h*.25);
  if(x<0||y<0||x>=innerWidth||y>=innerHeight)return null;
  const hit=document.elementFromPoint(x,y),anchor=hit?.closest("a[href]");
  if(!anchor||!anchor.isConnected||anchor.hasAttribute("download")||
    anchor.closest("[inert],[aria-disabled='true']"))return null;
  const ar=anchor.getBoundingClientRect(),as=getComputedStyle(anchor);
  if(ar.width<=0||ar.height<=0||as.visibility!=="visible"||as.display==="none"||
    as.pointerEvents==="none"||as.opacity==="0")return null;
  const expected=norm(text),scopes=[];
  for(let n=hit,depth=0;n&&depth<13;n=n.parentElement,depth++){
    const r=n.getBoundingClientRect();
    if(Math.abs(r.x-rect.x)<=2&&Math.abs(r.y-rect.y)<=2&&
      Math.abs(r.width-rect.w)<=2&&Math.abs(r.height-rect.h)<=2&&
      norm(n.innerText||n.textContent)===expected)scopes.push(n);
  }
  if(scopes.length!==1||!scopes[0].contains(anchor)&&!anchor.contains(scopes[0]))return null;
  const label=norm(anchor.innerText||anchor.textContent),href=String(anchor.href||"");
  if(!label||label.length>700||!href||href.length>800)return null;
  return {href,label,stamp:performance.timeOrigin};
}

// Two positive current observations, still the same unique exact
// candidate and idle query. The caller must independently verify the
// destination card's full scoped owner and KPP after navigation.
export function selectSabyStableObservedLink({inn,name,selection,original,fresh,first,last,
  firstState,lastState,settled=false}={}){
  if(!/^\d{10}$/.test(inn||"")||!["exact_name","strict_name","unique_primary_excluding_branches",
    "unique_primary_after_exclusions"].includes(selection)||!original||!fresh||
    norm(original.text)!==norm(fresh.text)||!overlappingSabyCard(original.rect,fresh.rect)||
    !sabyNameMatches(name,sabySearchDisplayName(original.text,inn))||
    ![firstState,lastState].every(s=>s?.inputExact===true&&s.explicitEmpty===false&&s.serviceError===false&&typeof s.spinnerVisible==="boolean")||
    firstState.spinnerVisible!==lastState.spinnerVisible||settled!==true||
    !first||!last||first.href!==last.href||first.label!==last.label||
    !Number.isFinite(first.stamp)||first.stamp<=0||first.stamp!==last.stamp||
    !sabyNameMatches(name,sabySearchDisplayName(first.label,inn)))return null;
  const route=safeSabyObservedAnchorUrl(first.href);
  return route?{route,stamp:first.stamp}:null;
}

// The catalog and detail pages are never operated concurrently. If the
// live result has no safe link, use the normal guarded click once and
// retire the catalog; do not make unsupported layouts a permanent cost.
export async function resolveSabyDetailFromCatalog({catalog,detail,inn,name,resolveCatalog,openDetail,retire,onEvent=()=>{}}={}){
  if(!catalog||catalog===detail||!detail||typeof resolveCatalog!=="function"||
    typeof openDetail!=="function"||typeof retire!=="function")throw Error("SABY_CATALOG_LINK_CONFIG");
  const started=performance.now();
  let selected,mode="unavailable";
  try{
    await catalog.bringToFront();
    try{selected=await resolveCatalog(catalog);}
    finally{await detail.bringToFront();}
    let route;
    if(selected?.observedCandidateRoute){
      route=safeSabyObservedAnchorUrl(selected.observedCandidateRoute);
      if(!route)throw Error("SABY_CATALOG_LINK_UNSAFE_ROUTE");
      mode="observed_link";
    }else{
      // This ordinary click already completed normal card verification.
      // Its route is only a navigation hint for the detail page.
      route=selected?.identity?.verified===true&&selected.identity.inn===inn&&
        sabyNameMatches(name,selected.identity.name)?safeSabyNavigationUrl(selected.verifiedRoute):null;
      await retire("link_unavailable");
      mode="ordinary_click";
    }
    const result=route?await openDetail(route):null;
    if(!result&&mode==="observed_link")await retire("destination_not_verified");
    onEvent({stage:"stage12_catalog_link_resolution",mode,verified:Boolean(result),
      elapsed_ms:Math.round(performance.now()-started)});
    return result;
  }catch(error){
    if(error?.name!=="SabyReview"||error.scope!=="company")await retire("resolver_failed");
    throw error;
  }
}
