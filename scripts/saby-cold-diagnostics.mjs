// Test-only subscriber. Never serialize an Error, row, DOM, URL, cookie, login,
// title, notification key or downloaded workbook into the diagnostic package.
import fs from "node:fs";
import {channel} from "node:diagnostics_channel";
import {safeSabyTransferException} from "../src/sabyExportTransferDiagnostics.js";

const symbol=x=>typeof x==="string"&&/^[A-Za-z][A-Za-z0-9_]{0,100}$/.test(x)&&!/\d{6}/.test(x)?x:undefined;
const fields=new Set(("stage reason code status operation phase part pair scope route mode basis registered_relation title_relation "+
  "parse_code owner_match legal_status independent_reason private_pair_basis method error result "+
  "action state event type category source filter reason_code kind timeout_reason").split(" "));
const nested=new Set("list structure public_verification private_registry diagnostic export_guard ledger states private_diagnostic details layout selection about fleet".split(" "));
function project(o,depth=0){
  const out={};
  if(!o||typeof o!=="object"||depth>3)return out;
  for(const [k,v] of Object.entries(o)){
    if(!symbol(k)||/^(inn|kpp|ogrn|id|key|token|name|password|login|title|url|text|raw|account|html|email|phone|cookie|secret|authorization)$/i.test(k))continue;
    if(typeof v==="boolean")out[k]=v;
    else if(typeof v==="number"&&v>=0&&v<100000000&&
      (/(_ms|_rows|_count|_bytes|_attempts|_cells|_blocks|_exports|_restrictions|_polls)$/.test(k)||
       /^(elapsed|count|poll|attempts|attempted|http|rotations|rotation|byte_count|active|outstanding|pending|owner_ready|baseline_overlap|index|known_receipts|submitted|ready|reserved|uncertain|scheduled|visited|rows|matched|selected|ordered|partial|consecutive)$/.test(k)))out[k]=v;
    else if(fields.has(k)&&symbol(v))out[k]=v;
    else if(nested.has(k)&&v&&typeof v==="object")out[k]=project(v,depth+1);
  }
  return out;
}
export function fault(error){
  const m=String(error?.message||"");
  let code=/^(?:SABY_|COLD_|ERR_SQLITE_|ERR_MODULE_|ERR_INVALID_|JOB_CANCELLED)[A-Z0-9_]*$/.test(m)&&symbol(m)||
    symbol(error?.code)||symbol(error?.reason)||safeSabyTransferException(error);
  if(error?.name==="SabyAuthError")code=/подтверждени|captcha|sms/i.test(m)?"auth_challenge":
    /адрес|страниц/i.test(m)?"auth_page":/логин/i.test(m)?"auth_login":/парол/i.test(m)?"auth_password":"auth_not_verified";
  if(code==="unavailable")code=/X server|DISPLAY|xvfb/i.test(m)?"display_unavailable":
    /Executable doesn't exist/i.test(m)?"browser_binary_missing":/template missing/i.test(m)?"template_missing":
    /Strict XLSX export/i.test(m)?"workbook_export_failed":/Python export/i.test(m)?"python_unavailable":
    symbol(error?.name)||"unclassified";
  const sites=[...String(error?.stack||"").split("\n").slice(1).join("\n")
    .matchAll(/\/(?:src|scripts)\/((?:saby|priority|reference)[\w-]*\.m?js:\d+:\d+)/gi)].slice(0,4).map(x=>x[1]);
  return {code,sites};
}
const tag=channel("regionalresearch.saby.test");
export function observe(file,plan,emit){
  const ids=new Map(plan.map((inn,i)=>[inn,i+1]));
  const fd=fs.openSync(file,"a",0o600);
  // A killed process may leave one partial line. Keep it separate on restart.
  fs.writeSync(fd,"\n");
  const original={info:console.info,warn:console.warn,log:console.log,error:console.error};
  let active={},last=null,broken=false;
  function record(event,data={}){
    try{
      const now=Date.now();
      if(event==="session"||event==="SABY_SECTION_PLAN")active={};
      const [phase,inn]=String(data.key||"").split(":");
      const n=ids.get(data.inn||inn);
      if(event==="begin")active={row:n,pass:symbol(phase),operation:symbol(data.operation),since:now};
      const row=n||active.row;
      const item={at:now,event:symbol(event),row,pass:/^(full|retry)$/.test(data.phase)?data.phase:
        n&&n!==active.row?undefined:active.pass,op:active.operation,...project(data),
        ...(data.error instanceof Error?{failure:fault(data.error)}:{})};
      fs.writeSync(fd,JSON.stringify(item)+"\n");
      if(item.failure||item.event==="refused"||item.event==="name_evidence"||item.event==="alias_refused"||item.event==="SABY_SECTION_REVIEW"||item.stage==="stage12_export_rejected"||
          item.stage==="stage12_owner_deferred"||item.event==="SABY_STAGE12_XLSX_BLOCKED"||
          item.stage==="stage12_xlsx_session"&&item.export_guard?.enabled===false){
        fs.fsyncSync(fd);
        emit("ISSUE",{row,pass:item.pass,step:item.operation||item.op,event:item.stage||item.event,
          reason:item.failure?.code||item.parse_code||item.code||item.export_guard?.reason||item.reason,
          at:item.failure?.sites[0],last:last?.row===row?last.stage||last.event:undefined});
      }
      last=item;
    }catch{broken=true;} // Throw only at the durable boundary, never interrupt Save.
  }
  const receive=x=>record(x.event,x);
  tag.subscribe(receive);
  const capture=msg=>{
    if(typeof msg!=="string"||!msg.startsWith("[SABY_"))return;
    const match=/^\[(SABY_[A-Z0-9_]+)\] (.*)$/s.exec(msg);
    if(!match)return;
    const [,label,body]=match;
    if(/^(SABY_SECTION_DONE|SABY_WHOLE_REGION_RESULT|SABY_WHOLE_REGION_START)$/.test(label))return;
    if(body.startsWith("{")){
      try{record(label,JSON.parse(body));}catch{record(label,{code:"invalid_event"});}
    }else if(symbol(body))record(label,{status:body});
  };
  for(const k of Object.keys(original))console[k]=capture;
  return {record,check(){if(broken)throw Error("COLD_DIAGNOSTIC_WRITE");fs.fsyncSync(fd);},
    status:()=>({row:active.row,pass:active.pass,operation:active.operation,
      operation_sec:active.since?Math.floor((Date.now()-active.since)/1000):undefined,
      last:last?.stage||last?.event,silent_sec:last?Math.floor((Date.now()-last.at)/1000):undefined}),
    close(){tag.unsubscribe(receive);Object.assign(console,original);fs.closeSync(fd);}};
}

export function summarize(file){
  // Correlate by the frozen plan ordinal, pass and actual owner visit. A retry or
  // a new browser session cannot inherit the prior visit's reason.
  const cases=[],reasons=Object.create(null),steps=Object.create(null),slow=[],last=new Map();
  let unreadable=0,events=0;
  const clicks=new Map(),returned=new Map(),decisions=new Map();
  const inc=(m,k)=>m.set(k,(m.get(k)||0)+1);
  const count=key=>{reasons[key]=(reasons[key]||0)+1;};
  for(const line of fs.readFileSync(file,"utf8").split("\n")){
    if(!line)continue;
    let e;try{e=JSON.parse(line);}catch{unreadable++;continue;}
    events++;
    const {row,pass,at,event,stage}=e,key=row+"/"+pass;
    if(event==="session")last.clear();
    if(event==="begin"&&e.operation==="prepare")last.delete(key);
    const ctx=last.get(key)||{};
    if(row)last.set(key,ctx);
    if(stage==="save_click_start")inc(clicks,row);
    if(stage==="save_click_returned")inc(returned,row);
    if(row&&event==="card_only")decisions.set(key,{row,pass,reason:e.reason});
    if(row&&["stage12_visible_fleet","stage12_fleet_only_no_useful_export","stage12_export_layout_card_fallback",
      "stage12_card_fallback","stage12_export_cache_hit","stage12_local_receipt_reused"].includes(stage)&&
      !decisions.has(key))decisions.set(key,{row,pass,reason:stage});
    if(row&&event==="SABY_SECTION_REVIEW"&&!clicks.has(row)&&!decisions.has(key))decisions.set(key,{row,pass,reason:e.code});
    if(event==="public_name_check"){
      ctx.public_checks??=[];
      if(ctx.public_checks.length<4)ctx.public_checks.push({reason:e.reason,registered:e.registered_relation,
        title:e.title_relation,headings:e.heading_count,late_heading:e.late_heading,ogrn:e.ogrn_present});
    }
    if(event==="late_about")ctx.late_about=true;
    if(event==="name_sources")ctx.sources={compact:e.compact,full:e.full_label,short:e.short_label,
      ogrn:e.private_ogrn,catalog_found:e.catalog_found,catalog_eligible:e.catalog_eligible};
    if(event==="name_evidence"||event==="alias_refused")ctx[e.part==="xlsx"?"xlsx":"card"]=e.reason;
    if(event==="owner_check")ctx.owner={status:e.status,pair:e.pair,branch:e.branch,head_tab:e.head_tab,
      ip:e.ip,ceased:e.ceased,kpp_present:e.kpp_present,name_match:e.name_match};
    if(event==="SABY_INDIVIDUAL_LOOKUP"){
      if(stage==="ip_source_name_incomplete")ctx.card=stage;
      if(stage==="lookup_action_failed"||stage==="submit_failed")ctx.lookup={operation:e.operation,reason:e.reason,route:e.route};
      if(stage==="report_name_check")ctx.card_check=e.reason;
      if(stage==="registered_alias_outcome")ctx.alias={reason:e.reason,public:e.public_verification?.reason};
      if(stage==="no_result"||stage==="card_unverified"||stage==="query_result")ctx.search=e.list||e.structure;
      if(stage==="result_selected")ctx.exact_rows=e.exact_rows;
    }
    if(stage==="stage12_report_name_check"){ctx.xlsx_check=e.reason;ctx.labels=e.diagnostic;}
    if(stage==="stage12_owner_step"){
      const a=steps[e.operation]??=[];a.push(e.elapsed_ms);
      if(e.elapsed_ms>=15000)slow.push({row,pass,operation:e.operation,ms:e.elapsed_ms});
    }
    const add=(kind,reason,detail,extra={})=>{
      const primary=reason||"unknown";
      count([kind,primary,...(detail&&detail!==primary?[detail]:[])].join("/"));
      cases.push({at,row,pass,kind,reason:primary,detail,operation:e.operation||e.op,...extra});
    };
    if(e.failure)add("exception",e.failure.code,undefined,{sites:e.failure.sites,previous:ctx.previous,history:ctx.history});
    if(event==="refused")add("refused",e.reason);
    if(stage==="stage12_export_rejected")add("xlsx",e.parse_code,ctx.xlsx||ctx.xlsx_check,
      {check:ctx.xlsx_check,labels:ctx.labels,sources:ctx.sources,public_checks:ctx.public_checks,
        late_about:ctx.late_about,bytes:e.byte_count,recovery:e.recovery});
    if(event==="SABY_SECTION_REVIEW")add("review",e.code,
      e.code==="card_legal_name_unverified"?e.reason||ctx.card||ctx.alias?.public||ctx.card_check:
      e.code==="card_kpp_unverified"?ctx.owner?.pair:ctx.lookup?.reason,{scope:e.scope,...ctx});
    if(stage==="stage12_xlsx_session"&&e.export_guard?.enabled===false)add("guard",e.export_guard.reason,undefined,{guard:e.export_guard});
    if(event==="SABY_CATALOG_AUTO_COMPLETE"&&!["completed","fresh_region"].includes(e.status))
      add("catalog",e.status,e.code);
    if(event==="SABY_STAGE12_SESSION_LOST"||stage==="stage12_recovery_blocked"||
       stage==="download_detail_failed"||stage==="stage12_export_layout_card_fallback")
      add(stage||event,e.reason,e.phase,e.code?{code:e.code}:{});
    if(stage==="durable_receipt_state"||stage==="recovery_history_state")
      ctx.history={visible:e.visible_exports,pending:e.pending,reason:e.reason,exact_visible:e.exact_visible,exact_ready:e.exact_ready};
    if(stage==="receipt_history_state")ctx.history={visible:e.visible_exports,pending:e.pending,ready:e.ready,
      owner_ready:e.owner_ready,overlap:e.baseline_overlap,candidate_seen:e.candidate_seen,candidate_visible:e.candidate_visible};
    if(stage!=="stage12_owner_step"&&event!=="failed")ctx.previous=stage||event;
  }
  const latency={};
  for(const [k,a] of Object.entries(steps)){
    a.sort((x,y)=>x-y);
    latency[k]={n:a.length,total_ms:a.reduce((x,y)=>x+y,0),p50_ms:a[Math.ceil(a.length*.5)-1],
      p95_ms:a[Math.ceil(a.length*.95)-1],max_ms:a.at(-1)};
  }
  const saves=Array.from(clicks,([row,started])=>({row,started,returned:returned.get(row)||0}));
  const ui={started:saves.reduce((a,x)=>a+x.started,0),returned:saves.reduce((a,x)=>a+x.returned,0),
    repeated:saves.filter(x=>x.started>1).length,unattributed:clicks.get(undefined)||0};
  return {events,unreadable,reasons,cases,latency,ui,saves,card_paths:[...decisions.values()],slow:slow.sort((a,b)=>b.ms-a.ms).slice(0,30)};
}
