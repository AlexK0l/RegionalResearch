// An exact-INN query can return only related-company cards. Never click
// those rows. A single alternate name search is permitted on the verified
// catalog, with exact fresh input and two concordant strict candidates.
// The caller still performs the normal full legal card identity gate.
import {findSabyCompanySearch,submitSabyCompanySearch,safeSabyRegisteredNameQuery} from "./sabySearch.js";
import {sabyInn,sabyNameMatches} from "./sabyEnrichment.js";
import {selectSabyInnCandidate} from "./sabyPublicIdentityFallback.js";
import {sabySearchDisplayName} from "./sabySearchRows.js";
import {sabyCardRoute} from "./sabyCard.js";

export function eligibleSabyNameRecovery(selection,settled){
  return settled===true&&selection?.reason==="no_unambiguous_head"&&
    selection.observed>=1&&selection.primaryCandidates===0&&
    selection.branches===0&&selection.rawCapped!==true;
}
export async function recoverSabyExactNameCandidate(page,{inn,name,selection,settled,
  readRows,submit=submitSabyCompanySearch,findSearch=findSabyCompanySearch,
  wait=ms=>page.waitForTimeout(ms),now=()=>Date.now(),timeoutMs=9000
}={}){
  const fail=reason=>({row:null,reason});
  const query=safeSabyRegisteredNameQuery(name),expected=sabyInn(inn);
  const same=()=>sabyCardRoute(page?.url?.())==="list";
  if(!query||!expected||!eligibleSabyNameRecovery(selection,settled)||!same()||
     typeof readRows!=="function")return fail("name_recovery_not_authorized");
  const until=now()+Math.max(1000,Math.min(12000,Number(timeoutMs)||9000));
  const exactField=async()=>{
    if(!same()||now()>=until)return false;
    const field=await findSearch(page,{timeoutMs:Math.max(1,Math.min(1000,until-now()))});
    if(!field?.field||!same())return false;
    return await field.field.evaluate((el,value)=>el.value===value,query)===true&&same();
  };
  try{
    // Do not repeat a name already in the field or use a late accepted
    // INN search candidate as evidence for a new alternate query.
    if(await exactField())return fail("name_recovery_stale_query");
    const baseline=selectSabyInnCandidate(await readRows(),expected,name);
    if(!same()||!eligibleSabyNameRecovery(baseline,true))return fail("name_recovery_baseline_changed");
    const sent=await submit(page,query,{registeredNameQuery:true,isListRoute:same,
      timeoutMs:Math.max(1,Math.min(1500,until-now())),
      actionTimeoutMs:Math.max(1,Math.min(2500,until-now())),maxAttempts:1});
    if(!sent?.ok||!same())return fail("name_recovery_submit_failed");
    let previous=null;
    for(let i=0;i<12&&now()<until;i++){
      await wait(Math.min(450,Math.max(1,until-now())));
      if(!same()||now()>=until)return fail("name_recovery_route_or_deadline");
      const selected=selectSabyInnCandidate(await readRows(),expected,name);
      if(!same())return fail("name_recovery_route_or_deadline");
      if(["ambiguous","ambiguous_exact","result_window_full","primary_window_full"].includes(selected.reason))
        return fail("name_recovery_ambiguous");
      const row=selected.row;
      // Do not allow the alternate query to authorize an INN-only alias.
      if(row&&sabyNameMatches(name,sabySearchDisplayName(row.text,expected))&&await exactField()){
        const stable=previous&&previous.text===row.text&&
          ["x","y","w","h"].every(k=>Math.abs(previous.rect[k]-row.rect[k])<=3);
        if(stable)return {row,reason:"registered_name_query_requires_card_verification"};
        previous=row;
      }else previous=null;
    }
    return fail("name_recovery_unresolved");
  }catch{return fail("name_recovery_failed");}
}


// The existing alternate-name query need not wait for an entire 18s
// exact-INN window when the exact query has already settled twice.
// This is only permission to run the existing safe alternate search,
// not permission to accept a foreign row, absence, or an alias.
export function createSabySettledNameRecoveryGate(){
  let previous=null;
  return {reset(){previous=null;},observe({selection,state,beforeSearch,settled,
    onListRoute,elapsedMs,nowMs}={}){
    const safe=eligibleSabyNameRecovery(selection,settled)&&onListRoute===true&&
      elapsedMs>=3000&&Number.isFinite(nowMs)&&
      beforeSearch?.inputExact===false&&beforeSearch?.serviceError===false&&
      state?.inputExact===true&&state?.serviceError===false&&
      state?.explicitEmpty===false&&
      (state?.spinnerVisible===false||state?.spinnerVisible===true&&beforeSearch?.spinnerVisible===true);
    if(!safe){previous=null;return false;}
    const keys=["observed","foreignInnRows","notExact","primaryCandidates",
      "branches","rawCandidates","uniqueTitles","geometryDuplicates","rejectedFragments"];
    if(!keys.every(k=>Number.isSafeInteger(selection[k])&&selection[k]>=0)){
      previous=null;return false;
    }
    const signature=JSON.stringify([...keys.map(k=>selection[k]),state.spinnerVisible]);
    if(previous?.signature!==signature||nowMs<previous.at){
      previous={signature,at:nowMs};return false;
    }
    return nowMs-previous.at>=700;
  }};
}
