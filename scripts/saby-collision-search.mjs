// Used only by the isolated read-only collision audit. A failed submit
// must distinguish a missing field, a render race and a possible send.
import {setTimeout as delay} from "node:timers/promises";
import {CATALOG} from "../src/sabyBulkCatalogUi.js";
import {DIRECT_CATALOG_INPUT as field,activateDirectInput,pinDirectInput,readDirectSabyCatalog,returnedCatalogReady} from "../src/sabyDirectSearchCatalog.js";
import {submitSabyCompanySearch} from "../src/sabySearch.js";
import {inspectCollisionRows,requireAudit as need} from "../src/sabyMarkCollisions.js";
import {safeSabyObservedAnchorUrl} from "../src/sabyCatalogLinkResolver.js";
import {sameRegisteredName} from "../src/sabyRegisteredName.js";
import {auditLegalForm} from "../src/sabyIdentityAudit.js";
import {sameSabyIpFullName} from "../src/sabyIpOwner.js";

export const scope=v=>[v.documentStamp,v.rawChips,v.defaults,v.restrictions];
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const blocked=tx=>{
  const n=tx.summary();
  return !!(n.http_401||n.http_403||n.http_429||n.http_5xx);
};
const failed=tx=>["http_failed","http_non_success"].includes(tx.dispatch().status);

export async function auditSearch({page,target,previous,before,tx,guard,report,wait=delay}){
  const {inn,position}=target,stamp=before.documentStamp,checks=[],timing={};
  let retry,refusal,lastCount,late=false,armed=false;
  const route=()=>page.url()===CATALOG;
  const diagnostics=()=>{
    const wire=tx.dispatch(),net=tx.summary();
    return {position,fields:lastCount,checks,timing,retry,refusal,late,
      sent:wire.exact_dispatch_observed,transport:wire.status,
      requests:net.exact_inn_async_requests,responses:net.exact_inn_successful_responses,
      failed:net.failed_requests,blocked:blocked(tx)};
  };
  // An absent input may be remounting. Two visible fields are ambiguous.
  const findSearch=async()=>{
    for(let i=0;i<21;i++){
      if(!route())return {reason:"route_changed"};
      const input=page.locator(field).filter({visible:true});
      lastCount=await input.count();
      if(lastCount>1)return {reason:"multiple_search_fields"};
      if(lastCount===1)return {field:input,method:"scoped_input"};
      if(i<20)await wait(250);
    }
    return {reason:"field_missing"};
  };
  // This guard is called on the second attempt, before the pinned input
  // is touched. The same observer remains armed across the entire retry.
  const canRefill=async()=>{
    const refuse=why=>{refusal=why;return false;};
    if(!tx.canRetryInput())return refuse("network_not_quiet");
    const v=await readDirectSabyCatalog(page,inn,previous);
    if(!returnedCatalogReady(v)||!v.filterVisible||v.documentStamp!==stamp||
       !same(scope(before),scope(v))||v.listEntry!==before.listEntry||v.gridStamp!==before.gridStamp)
      return refuse("list_changed");
    if(!(v.inputExact||v.inputEmpty||previous&&v.inputRestored))return refuse("unexpected_value");
    const value=v.inputExact?inn:v.inputEmpty?"":previous;
    const state=await page.evaluate(inspectCollisionRows,{field,inn:value});
    if(!state||state.blocked||state.doc!==stamp||state.visible!==before.visibleRows)
      return refuse("panel_or_render_changed");
    if(!route()||!tx.canRetryInput())return refuse("late_activity");
    return true;
  };
  const emit=({phase,action,focused,value,reason})=>checks.push({phase,action,focused,value,reason});
  const stop=()=>tx.hasExactInnEvidence()||blocked(tx);
  const focus=(handle,afterFill)=>activateDirectInput(handle,{stamp,expected:inn,
    previousInn:previous,afterFill,dispatchSeen:stop,emit});
  // The previous launcher tried the first real click as soon as the grid
  // existed. Wait for the unique input to receive pointer events while
  // the initial Wasaby overlay disappears. Trial never types or clicks.
  const prepareInput=async handle=>{
    if((!previous||retry?.stage==="activate")&&!stop()){
      const start=performance.now();
      try{await handle.click({trial:true,timeout:5000});}
      catch(error){
        checks.push({phase:"before_fill",action:"trial",reason:error?.name==="TimeoutError"?"not_actionable":"unavailable"});
        throw error;
      }finally{timing.trial_ms=(timing.trial_ms||0)+Math.round(performance.now()-start);}
    }
    if(stop())return;
    if(!route())throw Error("SABY_INPUT_document_changed");
    return focus(handle,false);
  };
  const sent=await submitSabyCompanySearch(page,inn,{
    isListRoute:route,findSearch,pinInput:f=>pinDirectInput(f,stamp),
    prepareInput,checkInput:async f=>(await focus(f,true))==="exact",
    beforeFirstFill:()=>{tx.arm();armed=true;},dispatchSeen:stop,
    maxAttempts:2,canRefill,
    onRetry:({stage,reason})=>{retry={stage,reason};report("REACQUIRE",{...diagnostics(),stage,reason});},
    onTiming:(key,ms)=>{timing[key]=(timing[key]||0)+ms;},
    wait:async ms=>{await wait(ms);await guard();}
  });
  // Enter may have reached Saby before Playwright reported a timeout.
  // Never send another key in that case, even if the request starts late.
  if(!sent.ok&&armed&&route()&&["press_uncertain","focus_lost","detached","field_changed",
      "action_timeout","search_action_timeout","value_cleared","previous_restored"].includes(sent.reason)){
    for(let i=0;i<12&&!stop()&&route();i++)await wait(250);
    late=route()&&tx.hasExactInnEvidence()&&!refusal;
  }
  if(!sent.ok||retry||blocked(tx)||failed(tx)){
    report("SEARCH",{...diagnostics(),stage:sent.stage,reason:sent.reason,attempts:sent.attempts,
      outcome:blocked(tx)||failed(tx)?"network_error":sent.ok?"reacquired":late?"observe_only":"stopped"});
  }
  need(route(),"ROUTE");
  need(!blocked(tx),"HTTP_BLOCK");
  need(!failed(tx),"HTTP_FAILED");
  need(sent.ok||late,"SEARCH_"+(sent.stage||"find").toUpperCase()+"_"+sent.reason?.toUpperCase());
  return {retried:!!retry,late,diagnostics};
}

// Counts only. A matching title link can provide a route for a future
// card check, but no list-only signal certifies a head office.
export function titleEvidence(target,observed,titles){
  if(!Array.isArray(titles)||titles.length!==observed.rows.length)return {binding:"unreadable"};
  const ids=new Map();
  let links=0,known=0,branchTitles=0,priorBlocked=false;
  for(const [i,t] of titles.entries()){
    if(!t)continue;
    const r=observed.rows[i],url=safeSabyObservedAnchorUrl(t.href);
    if(!url||t.caption!==r.caption||!r.names.includes(t.title)||r.links.length!==1||r.links[0]!==url)continue;
    const id=new URL(url).searchParams.get("id").toLowerCase();
    if(/^[-0]+$/.test(id))continue;
    links++;ids.set(id,(ids.get(id)||0)+1);
    if(r.branch)branchTitles++;
    if(target.route===id){
      known++;
      priorBlocked||=r.branch||r.inactive||r.head||r.kpps.length>1||
        !!(r.kpps.length&&target.kpp&&r.kpps[0]!==target.kpp);
    }
  }
  const full=observed.found===observed.visible;
  const binding=!links?"no_title_link":!full?"partial_list":
    links!==ids.size?"repeated_id":priorBlocked?"prior_warning":
    known===1?"prior_title_link":branchTitles&&links>branchTitles?"branch_and_other_links":"title_links_only";
  return {binding,title_links:links,distinct_ids:ids.size,prior_title_links:known,branch_title_links:branchTitles};
}

// Keep the intersection on the SAME rendered row. Separate counters for
// a label and a branch warning cannot tell whether they refer to one result.
export function namePattern(target,{rows,found,visible}){
  if(found!==visible)return "incomplete";
  if(rows.length<2)return "no_longer_multiple";
  const ip=target.inn.length===12,form=auditLegalForm(target.name);
  const matches=r=>r.names.some(n=>ip?sameSabyIpFullName(target.name,n):
    form&&form===auditLegalForm(n)&&sameRegisteredName(target.name,n));
  const named=rows.filter(matches);
  if(!named.length)return "no_name_match";
  if(ip)return named.length===1?"one_ip_name":"repeated_ip_name";
  const plausible=named.filter(r=>!r.inactive&&!r.branch&&!r.head&&r.kpps.length<2&&
    (!r.kpps.length||!target.kpp||r.kpps[0]===target.kpp));
  if(!plausible.length)return "name_with_warning";
  if(plausible.length>1)return "repeated_name";
  const [one]=plausible;
  if(rows.every(r=>r===one||r.branch))return "name_and_other_branches";
  if(one.kpps.length&&target.kpp)return "name_and_expected_kpp";
  return "name_and_unclassified_peers";
}
