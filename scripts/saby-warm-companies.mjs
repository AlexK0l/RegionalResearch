// Exercise the production individual lookup with previously parsed Saby
// owners. No workbook, export adapter, order operation or cursor writer.
import {openSabyIndividualCard,SabyIndividualReview} from "../src/sabyIndividualLookup.js";
import {SABY_CATALOG_URL} from "../src/sabyCatalogNavigation.js";

const need=(ok,code)=>{if(!ok)throw Error("SABY_LIST_"+code);};
export function sampleOwners(items,plan){
  const found=new Set(),rows=[];
  for(const t of items){
    if(t.state!=="parsed"||!t.receipt_key)continue;
    const {inn,kpp,name}=t.owner;
    if(!/^\d{10}$/.test(inn)||!/^\d{9}$/.test(kpp)||typeof name!=="string"||!name.trim())continue;
    const row=plan.indexOf(inn)+1;
    need(row&&!found.has(inn),"ROSTER");
    found.add(inn);
    rows.push({row,source:{"ИНН":inn,"Организация":name,"КПП":kpp}});
  }
  need(rows.length>=8,"SAMPLE");
  return rows.sort((a,b)=>a.row-b.row).slice(0,8);
}

export async function testCompaniesList({page,settings,rows,check,announce}){
  let requests=0;
  const observe=r=>{
    if(r.isNavigationRequest()&&r.url().split(/[?#]/)[0]===SABY_CATALOG_URL)requests++;
  };
  page.on("request",observe);
  const samples=[];
  try{
    for(const {row,source} of rows){
      await check();
      const before=requests;
      const stats={row,verified:false,forced:0,sent:false,response:false,reacquired:0};
      const start=performance.now();
      const wire=e=>{
        // A failed lookup often exits before query_proof. Keep the
        // latest wire snapshot even when no card can be selected.
        if(e.status)stats.transport=e.status;
        if(e.exact_dispatch_observed===true)stats.sent=true;
        if(e.exact_response_settled!==undefined)stats.response=e.exact_response_settled===true;
        if(Number.isFinite(e.first_dispatch_ms))stats.dispatch_ms??=e.first_dispatch_ms;
      };
      const emit=e=>{
        switch(e.stage){
          case "catalog_ready":
            stats.reused=e.document_reused;stats.ms=e.catalog_ms;stats.mounted=e.mounted_at_entry;
            stats.entry_rows=e.list?.visible_rows;break;
          case "catalog_close":stats.close=e.status;break;
          case "catalog_companies":stats.companies=e.status;stats.refusal=e.reason;stats.same_document=e.same_document;break;
          case "catalog_entry_return":stats.entry=e.status;break;
          case "catalog_reload":stats.forced++;stats.cold_reason=e.reason;break;
          case "return_grid":stats.hydrated=e.ready;stats.ms+=e.elapsed_ms;break;
          case "input_check":
            (stats.input_checks??=[]).push({phase:e.phase,action:e.action,value:e.value,focused:e.focused,reason:e.reason});
            break;
          case "field_reacquire":stats.reacquired++;stats.retry_step=e.operation;stats.retry_reason=e.reason;break;
          case "query_dispatched":stats.sent=true;stats.dispatch_ms??=e.first_dispatch_ms;break;
          case "submit_failed":
          case "inn_submitted":
            if(e.stage==="submit_failed"){stats.action_failed=e.operation;stats.failure=e.reason;}
            else stats.attempts=(stats.attempts||0)+e.attempts;
            for(const k of ["field_find_ms","field_activate_ms","field_fill_ms","field_press_ms","field_retry_wait_ms"])
              if(Number.isFinite(e[k]))stats[k]=(stats[k]||0)+e[k];
            wire(e);break;
          case "silent_query_recovery":stats.recovery=e.mode;break;
          case "query_result":
            wire(e);
            stats.wait_ms=(stats.wait_ms||0)+e.elapsed_ms;
            stats.grid=e.list?(e.grid_unchanged?"same":"changed"):"missing";
            stats.grid_changed=e.grid_unchanged===false&&e.settled===true;
            stats.input=!e.list?"missing":e.list.exact_query?"exact":e.input_empty?"cleared":e.previous_input?"restored":"other";
            stats.target_cells=e.visible_target_cells;
            stats.visible=e.list?.visible_rows;stats.matches=e.list?.exact_rows;
            stats.empty=e.list?.explicit_empty;stats.busy=e.list?.busy;
            stats.requests=e.transport?.exact_inn_async_requests;
            stats.frames=e.transport?.exact_inn_ws_frames;
            break;
          case "query_proof":
            // Snapshot before opening the card. Do not treat a changed
            // grid or a sent WebSocket frame as a completed HTTP request.
            stats.query=e.basis;
            wire(e);
            break;
          case "result_selected":stats.exact_rows=e.exact_rows;break;
          case "own_card":stats.bound=e.history_origin_remembered;stats.card_same_document=e.card_same_document;break;
        }
      };
      try{
        const {identity}=await openSabyIndividualCard(page,source,
          {timeoutMs:settings.timeoutMs,reuseCatalogHistory:true,publicIdentityFallback:false},
          {emit,readOnlyScope:true});
        need(identity?.verified===true&&identity.inn===source["ИНН"]&&identity.kpp===source["КПП"],"OWNER_CHANGED");
        stats.verified=true;
      }catch(e){
        if(!(e instanceof SabyIndividualReview))throw e;
        stats.review=e.code;
        if(e.scope!=="company"){
          if(e.code==="search_input_failed")throw Error("SABY_LIST_SEARCH_INPUT_FAILED");
          if(e.code==="search_service_unavailable")throw Error("SABY_LIST_SEARCH_SERVICE_UNAVAILABLE");
          throw e;
        }
      }finally{
        stats.visit_ms=Math.round(performance.now()-start);
        stats.documents=requests-before;
        samples.push(stats);
        announce("LIST_VISIT",stats);
      }
    }
  }finally{page.off("request",observe);}
  const follow=samples.slice(1);
  const sum=k=>follow.reduce((a,x)=>a+x[k],0);
  const warm=follow.filter((x,i)=>samples[i].verified&&x.verified&&x.reused===true&&x.documents===0&&x.forced===0);
  const result={checked:samples.length,verified:samples.filter(x=>x.verified).length,
    returns:follow.length,verified_reuse:warm.length,document_requests:sum("documents"),forced_reloads:sum("forced"),
    catalog_mean_ms:follow.every(x=>Number.isFinite(x.ms))?Math.round(sum("ms")/follow.length):null,
    requests_observed:samples.filter(x=>x.sent).length,
    all_dispatches_observed:samples.every(x=>x.sent),
    http_completed:samples.filter(x=>x.response).length,
    unverified_sent:samples.filter(x=>!x.verified&&x.sent).length,
    unverified_unsent_unknown:samples.filter(x=>!x.verified&&!x.sent).length,
    multiple_http:samples.filter(x=>x.requests>1).length,
    changed_grids:samples.filter(x=>x.grid_changed).length,
    exact_results:samples.filter(x=>x.exact_rows>0).length,
    transport:samples.reduce((counts,x)=>{
      const state=x.transport??"no_selection_proof";
      counts[state]=(counts[state]||0)+1;
      return counts;
    },{}),new_orders:0};
  announce("LIST_RESULT",result);
  need(follow.length===7&&warm.length===7,"REUSE_NOT_CONFIRMED");
  return result;
}
