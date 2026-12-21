// Offline only. Accept an events.jsonl snapshot from the single-lane owner
// runner. A cycle includes the gap to the NEXT prepare, a visit does not.
// Wall clock boundaries are mutually exclusive. elapsed_ms is often cumulative,
// and checkpoint_ms is already included in the observed visit.
const stage=e=>e.stage??e.event;
const ms=n=>Number.isSafeInteger(n)&&n>=0;
const start=e=>e.event==="begin"&&e.operation==="prepare";
export const fields=["catalog","query","owner","dialog","ready","download","parse","release","supplement","other"];
const reasons=new Set(["ambiguous_about_labels","no_requisite_block","inactive_card","legal_form_not_proven","source_name_invalid",
  "ip_source_name_incomplete","name_not_matched_to_registered_entity","company_ceased","card_legal_name_unverified",
  "legal_form_conflict","review","saby_private_conflict","search_no_unique_result"]);
function measure(events){
  const first=events[0],{pass,row}=first;
  const all=k=>events.filter(e=>stage(e)===k);
  const mark=k=>events.find(e=>stage(e)===k)?.at;
  const step=operation=>events.find(e=>stage(e)==="stage12_owner_step"&&e.operation===operation)?.at;
  const timing=all("SABY_SECTION_TIMING");
  if(timing.length!==1||!["full","retry"].includes(pass)||!Number.isSafeInteger(row)||row<1||row>100000||
    events.some((e,i)=>!ms(e.at)||i&&e.at<events[i-1].at||
      e.row!=null&&e.row!==row||e.pass!=null&&e.pass!==pass))return;
  const saves=all("save_click_start").length;
  const parsed=mark("stage12_export_parsed")!=null,rejected=mark("stage12_export_rejected")!=null;
  const reviewed=all("SABY_SECTION_REVIEW")[0],repair=all("stage12_same_card_supplement")[0];
  const early=mark("stage12_parsed_delivered")!=null;
  if(step("prepare")==null||saves>1||parsed&&rejected||saves&&(!parsed&&!rejected||
    step("release")==null||!early&&step("repair")==null))return;
  const end=Math.max(timing[0].at,step("release")??0,step("repair")??0);
  const kind=saves?(parsed?"parsed":"rejected"):reviewed?"review":"other";
  const reason=[...all("name_evidence").map(e=>e.reason),mark("ip_source_name_incomplete")!=null?
    "ip_source_name_incomplete":null,reviewed?.code].find(v=>reasons.has(v))??null;
  const data={pass,row,kind,reason,visit:end-first.at,gap:null,rotation:false,
    cold:mark("cold_catalog_probe")!=null,recovered:mark("silent_query_recovery")!=null,
    checkpoint:ms(timing[0].checkpoint_ms)?timing[0].checkpoint_ms:null,
    mask:repair?["contacts","financials","fleet"].filter(k=>repair[k]===true):[],
    budget:all("SABY_FULL_CARD_READY").filter(e=>e.status==="budget_exhausted").length};
  // Expose only named child metrics. They are never added to parent times.
  const detail={};
  for(const [k,keys] of [
    ["catalog_ready",["navigation_ms","catalog_ms"]],
    ["inn_submitted",["field_find_ms","field_fill_ms","field_press_ms","field_retry_wait_ms"]],
    ["own_card",["result_click_ms","owner_wait_ms"]],
    ["supplement_timing",["repair_owner_ms","markup_ms","ready_contacts_ms","ready_financials_ms",
      "ready_fleet_ms","contacts_ms","financials_ms","fleet_ms"]]
  ]){
    for(const item of all(k))for(const key of keys)
      if(ms(item[key]))detail[key]=(detail[key]??0)+item[key];
  }
  for(const [k,keys] of [
    ["catalog_ready",["history_attempted","history_hit","companies_link","document_reused","forced_reload"]],
    ["own_card",["history_enabled","history_origin_remembered"]],
    ["query_result",["exact_dispatch_observed","exact_response_settled"]]
  ]){
    // Widening or a late HTTP completion can change the evidence.
    // Attribute the result actually selected, never the first grid.
    const observation=k==="query_result"?all("query_proof").at(-1)??all(k).at(-1):all(k)[0];
    for(const key of keys)if(typeof observation?.[key]==="boolean")detail[key]=observation[key];
  }
  if(Object.keys(detail).length)data.detail=detail;
  const t=Object.fromEntries(fields.map(k=>[k,0]));
  let cursor=first.at;
  function to(key,at){
    if(!ms(at)||at<cursor||at>end)throw Error("INCOMPLETE_BOUNDARY");
    t[key]+=at-cursor;
    cursor=at;
  }
  try{
    if(mark("catalog_ready")!=null&&mark("result_selected")!=null){
      to("catalog",mark("catalog_ready"));
      to("query",mark("result_selected"));
      to("owner",saves?mark("open_verified"):mark("lookup_complete"));
      data.search=true;
      const submit=mark("inn_submitted");
      if(submit>=mark("catalog_ready")&&submit<=mark("result_selected")){
        data.input=submit-mark("catalog_ready");
        data.result=mark("result_selected")-submit;
      }
    }else if(saves)to("owner",mark("open_verified"));
    if(saves){
      to("dialog",mark("save_click_start"));
      to("ready",mark("save_to_ready"));
      to("download",mark("download"));
      to("parse",step("finish"));
      // A sufficient workbook can be committed before cleanup.
      const beginRelease=events.find(e=>e.event==="begin"&&e.operation==="release");
      if(early&&beginRelease)to("other",beginRelease.at);
      to("release",step("release"));
      if(step("repair")!=null)to("supplement",step("repair"));
    }else if(step("card")!=null&&data.search)to("supplement",step("card"));
    to("other",end);
  }catch{return;}
  return {...data,...t};
}
export function coldTiming(text){
  let group=[],bad=false,rotated=false,session=false,lastAt=null;
  const out={visits:[],incomplete:0,unreadable:0,orders:0,repeated:0};
  const saved=new Set();
  function flush(next){
    if(group.length){
      const v=!bad&&measure(group);
      if(v){
        const dt=next?.at-group[0].at-v.visit;
        if(ms(dt)&&next?.pass===v.pass&&(!session||rotated)){
          v.gap=dt;v.rotation=rotated;
        }
        out.visits.push(v);
      }else out.incomplete++;
    }
    group=[];bad=false;rotated=false;session=false;
  }
  for(const line of text.split(/\r?\n/)){
    if(!line.trim())continue;
    let e;
    try{e=JSON.parse(line);}catch{}
    if(!e||!ms(e.at)||typeof e.event!=="string"){out.unreadable++;bad=true;continue;}
    if(stage(e)==="save_click_start"){
      out.orders++;
      if(Number.isSafeInteger(e.row)){
        if(saved.has(e.row))out.repeated++;
        saved.add(e.row);
      }
    }
    if(start(e)){
      if(e.at<lastAt)bad=true;
      flush(e);
      group=[e];lastAt=e.at;continue;
    }
    if(!group.length)continue;
    if(e.at<lastAt)bad=true;
    lastAt=e.at;
    if(e.event==="SABY_BROWSER_ROTATED")rotated=true;
    if(e.event==="session"||e.event==="SABY_SECTION_PLAN")session=true;
    if(!session&&!rotated)group.push(e);
  }
  flush(null);
  return out;
}
export function summarizeTiming(rows){
  const stats={};
  for(const key of ["visit",...fields,"gap","checkpoint"]){
    const values=rows.map(r=>r[key]).filter(ms).sort((a,b)=>a-b),n=values.length;
    if(!n)continue;
    const total=values.reduce((a,b)=>a+b,0);
    stats[key]={n,total_ms:total,mean_ms:total/n,
      median_ms:(values[Math.floor((n-1)/2)]+values[Math.floor(n/2)])/2,
      p95_ms:values[Math.ceil(.95*n)-1]};
  }
  return stats;
}

// Pass only the suffix appended after a continuation. A cached receipt,
// unfinished visit or retry must not dilute first-pass Excel latency.
export function fullExcelTiming(text){
  const report=coldTiming(text);
  const x=report.visits.filter(v=>v.pass==="full"&&["parsed","rejected"].includes(v.kind));
  const stats=summarizeTiming(x);
  const flags=key=>({yes:x.filter(v=>v.detail?.[key]===true).length,
    observed:x.filter(v=>typeof v.detail?.[key]==="boolean").length});
  const finance=x.map(v=>v.detail?.financials_ms).filter(ms);
  return {complete:x.length,parsed:x.filter(v=>v.kind==="parsed").length,
    mean_ms:Object.fromEntries(Object.entries(stats).filter(([k])=>k!=="gap"&&k!=="checkpoint")
      .map(([k,v])=>[k,Math.round(v.mean_ms)])),median_ms:stats.visit?.median_ms,p95_ms:stats.visit?.p95_ms,
    list_reuse:flags("history_hit"),document_reuse:flags("document_reused"),forced_reload:flags("forced_reload"),
    companies_link:flags("companies_link"),dispatch:flags("exact_dispatch_observed"),response:flags("exact_response_settled"),
    finance_samples:finance.length,finance_mean_ms:finance.length?Math.round(finance.reduce((a,b)=>a+b,0)/finance.length):null,
    partial_visits:report.incomplete,unreadable:report.unreadable};
}
