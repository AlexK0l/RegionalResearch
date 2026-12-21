// A post-run diagnostic has no capability to issue, acknowledge, retry or
// close an order. Its result may only authorize a separate review copy.
// The caller owns both cold locks and rechecks the input hashes and idleness.
import fs from "node:fs";
import {createHash} from "node:crypto";
import {sabyLocalReceiptDisposition} from "../src/sabyStage12LocalReplay.js";
import {readSabyStage12LocalReceipts} from "../src/sabyStage12ExportStore.js";
import {sabyInn,sabyNameMatches,sabyStoredSectionCoverage} from "../src/sabyEnrichment.js";
import {compareSabyVerifiedFleetDetail} from "../src/sabyFleetRouteContinuity.js";

const digest=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const same=(a,b)=>a!==undefined&&b!==undefined&&digest(a)===digest(b);
const code=x=>typeof x==="string"&&/^[a-zA-Z][a-zA-Z0-9_]{0,88}$/.test(x)&&!/[0-9]{6}/.test(x)?x:"unknown";
const phases=["full","retry","completed"];
const sheets=["direct_buyers","intermediaries","leasing"];
const rows=x=>sheets.flatMap(k=>x.final_result[k]);
const key=(phase,inn)=>phase+":"+inn;
const valid=n=>Number.isSafeInteger(n)&&n>0&&n<=413;
const causes=new Set(["SABY_STAGE12_OWNER_QUEUE_DEFERRED","SABY_STAGE12_OWNER_QUEUE_HELD",
  "SABY_STAGE12_XLSX_BLOCKED","SABY_STAGE12_SESSION_LOST","SABY_SECTION_RECONNECT"]);
const details=new Set(["export_owner_proof_missing","stage12_owner_deferred","export_owner_guard",
  "openVerified_failed","stage12_recovery_blocked","lookup_action_failed","submit_failed",
  "report_name_check","stage12_report_name_check","registered_alias_outcome","card_unverified"]);

// Rows are ordinals of the frozen plan. Never infer them by subtracting
// attempts from the plan length or by taking the last exception in the log.
export function describeStopped({cp,plan,orders,events}){
  const state=cp.saby_pass_state,stats=cp.saby_stats||{},attempts=new Set(state.attempted);
  const receipts=new Map(orders.rows.map(t=>[t.row,t.state]));
  const unvisited=[],noFull=[],deferrals=[],retry=[],watch=new Set();
  const scope=ph=>plan.flatMap((id,i)=>attempts.has(key(ph,id))?[i+1]:[]);
  for(const [i,id] of plan.entries()){
    if(!attempts.has(key("full",id)))noFull.push(i+1);
    if(attempts.has(key("retry",id)))retry.push(i+1);
    else if(!attempts.has(key("full",id)))unvisited.push(i+1);
  }
  for(const [k,d] of Object.entries(state.xlsx_owner_deferrals||{})){
    const [pass,id]=k.split(":"),row=plan.indexOf(id)+1;
    if(!valid(row)||!["full","retry"].includes(pass)||k!==key(pass,id)||attempts.has(k)||
      !Number.isSafeInteger(d?.count)||d.count<1||!["prepare","submit","finish","release","repair","card"].includes(d.operation))
      throw Error("SABY_POST_DEFERRAL_BINDING");
    watch.add(row);deferrals.push({row,pass,count:d.count,operation:d.operation,receipt:receipts.get(row)||"none"});
  }
  for(const n of unvisited.slice(0,12))watch.add(n);
  // The earlier log named these rows, but a historical error doesn't
  // establish which tasks were still pending at the exit checkpoint.
  for(const n of [110,231,385])watch.add(n);
  const history=new Map(),markers=[],listed=new Set(),counts={};
  let held=false,lastPlan;
  for(const e of events){
    const row=e.row,stage=e.stage||e.event;
    if(e.event==="SABY_SECTION_PLAN"){
      lastPlan={phase:code(e.phase),scheduled:e.scheduled,visited:e.visited};
      held=false;
    }
    if(causes.has(e.event)){
      if(e.event==="SABY_STAGE12_OWNER_QUEUE_HELD")held=true;
      markers.push({event:e.event,...(valid(row)&&e.event==="SABY_STAGE12_OWNER_QUEUE_DEFERRED"?{row}:{}),
        ...(e.operation?{operation:code(e.operation)}:{}),...(e.reason?{reason:code(e.reason)}:{}),
        ...(Number.isInteger(e.consecutive)?{streak:e.consecutive}:{})});
    }
    if(!valid(row))continue;
    if(e.event==="SABY_SECTION_REVIEW"&&e.code==="card_legal_name_unverified")listed.add(row);
    if(e.event==="name_evidence"){
      const reason=(e.part==="xlsx"?"xlsx":"card")+"/"+code(e.reason);
      counts[reason]=(counts[reason]||0)+1;
    }
    if(!watch.has(row)||!(e.failure||details.has(stage)||["owner_check","SABY_SECTION_REVIEW","name_evidence"].includes(e.event)))continue;
    if(stage==="export_owner_guard"&&e.verified===true)continue;
    const a=history.get(row)||[];
    const item={step:code(e.operation||e.op||stage),event:code(stage),
      reason:code(e.failure?.code||e.code||e.reason||e.status),...(e.failure?.sites?.length?{site:
        /^saby[\w-]+\.m?js:\d+:\d+$/.test(e.failure.sites[0])?e.failure.sites[0]:"unknown"}:{})};
    if(e.event==="owner_check")Object.assign(item,{pair:code(e.pair),kpp:e.kpp_present===true,
      name:e.name_match===true,branch:e.branch===true,inactive:e.ceased===true});
    if(!a.length||!same(a.at(-1),item))a.push(item);
    history.set(row,a);
  }
  const pause=stats.xlsxBlocked?"receipt_guard":stats.xlsxOwnerDeferred?
    (held?"owner_retry_budget":"owner_deferred"):stats.browserError?"browser":
    stats.circuitOpen?"circuit_open":stats.fullSweepCompleted?"audit_incomplete":"undetermined";
  const progress={phase:cp.phase,pass:phases[state.phase_index],full:scope("full").length,retry:retry.length,
    unique:plan.length-unvisited.length,unvisited,without_full:noFull,deferrals,pass_done:stats.passProcessed,
    pass_total:stats.passTotal,circuit:!!stats.circuitOpen,blocked:!!stats.xlsxBlocked,owner_deferred:!!stats.xlsxOwnerDeferred,
    browser_error:!!stats.browserError,full_sweep_completed:stats.fullSweepCompleted===true,pause,last_plan:lastPlan,
    name_review_companies:listed.size};
  return {progress,markers:markers.slice(-10),counts,focus:[...watch].slice(0,14).map(row=>({row,
    receipt:receipts.get(row)||"none",full:attempts.has(key("full",plan[row-1])),retry:attempts.has(key("retry",plan[row-1])),
    trail:(history.get(row)||[]).slice(-9)}))};
}

// The live worker writes diagnostics and result only at its exit. Require
// them to describe exactly the checkpoint, source, and terminal tickets
// on disk. A matching total alone must never validate an interrupted Save.
export function stoppedReviewIssues({cp,plan,report,result,trace,orders,catalog,ledger,snapshot,revision,input,events}){
  const out=[],check=(v,c)=>{if(!v)out.push(c);};
  const q=orders.summary,s=cp.saby_pass_state,ui=trace.ui;
  check(report.revision===revision&&report.finished===false&&report.prior_unchanged===true,"exit_report");
  check(["saby","completed"].includes(cp.phase)&&report.progress?.phase===cp.phase&&
    report.progress.attempts===s.attempted.length&&report.progress.full===s.attempted.filter(k=>k.startsWith("full:")).length&&
    report.progress.retry===s.attempted.filter(k=>k.startsWith("retry:")).length,"cursor");
  check(cp.saby_stats?.xlsxBlocked!==true&&!report.progress?.blocked,"receipt_guard");
  check(plan.length===413&&new Set(plan).size===413&&same(s.planned_inns,plan),"plan");
  const index=x=>rows(x).map(r=>[r.__canonical_id,r["ИНН"],r["Организация"]]).map(r=>JSON.stringify(r)).sort();
  check(same(index(input),index(cp)),"roster");
  check(result.region===cp.region&&same(result.final_result,cp.final_result)&&same(result.saby_stats,cp.saby_stats),"result");
  check(report.unreadable_events===0&&trace.unreadable===0&&report.events===trace.events&&
    events.length===trace.events&&snapshot.partial_tail===false,"journal");
  check(same(report.orders,q)&&same(report.receipts,orders.rows)&&same(report.individual_save_clicks,ui),"report_receipts");
  check(q.pending===0&&q.tickets>0&&q.tickets===q.acknowledged&&q.tickets===q.parsed+q.rejected&&
    q.duplicate_inns===0&&q.missing_name_files===0&&q.rejected===q.retained_name_files,"nonterminal_or_missing");
  check(ledger.tickets===q.tickets&&ledger.acknowledged===q.tickets&&ledger.duplicate_receipts===0&&
    ledger.duplicate_owners===0&&ledger.changed_during_read===false,"ledger");
  check(ui.started===q.tickets&&ui.returned===ui.started&&ui.unattributed===0&&ui.repeated===0&&
    snapshot.save_starts_all===q.tickets&&snapshot.repeated_rows_all===0,"save_totals");
  const ticketRows=orders.rows.map(t=>t.row),clicked=new Set(),returned=new Set();
  let active=null,bad=false;
  for(const e of events){
    if(e.stage==="save_click_start"){
      if(active!==null||!valid(e.row)||clicked.has(e.row))bad=true;
      clicked.add(e.row);active=e.row;
    }else if(e.stage==="save_click_returned"){
      if(active!==e.row||!valid(e.row)||returned.has(e.row))bad=true;
      returned.add(e.row);active=null;
    }
  }
  check(!bad&&active===null&&ticketRows.length===q.tickets&&new Set(ticketRows).size===q.tickets&&
    clicked.size===q.tickets&&returned.size===q.tickets&&orders.rows.every(t=>valid(t.row)&&
      t.acknowledged===true&&["parsed","fallback"].includes(t.state)&&clicked.has(t.row)&&returned.has(t.row)),"save_rows");
  check(catalog.pending===false&&catalog.restore_pending===false&&report.catalog?.pending===false&&
    report.catalog.restore_pending===false,"catalog_pending");
  return out;
}

export function readEvents(path){
  const lines=fs.readFileSync(path,"utf8");
  if(!lines.endsWith("\n"))throw Error("SABY_POST_PARTIAL_JOURNAL");
  return lines.split("\n").filter(Boolean).map(s=>JSON.parse(s));
}

// Audit prior imports independently of the attempt cursor. A file in
// the parsed state need not have made it into the final row.
export async function inspectImports({env,cp,plan,orders}){
  const cache=await readSabyStage12LocalReceipts({directory:env.SABY_STAGE12_EXPORT_STATE_DIR,
    account:env.SABY_LOGIN,sweepId:cp.saby_pass_state.xlsx_pipeline_id});
  if(!cache)throw Error("SABY_POST_NO_RECEIPTS");
  const result={checked:0,applied:0,by_disposition:{},exceptions:[]};
  const index=new Map(rows(cp).map(r=>[sabyInn(r["ИНН"]),r]));
  for(const t of orders.rows.filter(t=>t.state==="parsed")){
    const id=plan[t.row-1],row=index.get(id),item=await cache.cached(id);
    if(!row||!item||item.ticket.owner.inn!==id)throw Error("SABY_POST_RECEIPT_MISSING");
    const {ticket}=item,owner=ticket.owner,old=row.__evidence?.saby;
    const disposition=sabyLocalReceiptDisposition(row,ticket);
    const bound=old?.workbook_import?.file_sha256===ticket.file_sha256&&old.inn===id&&old.kpp===owner.kpp;
    result.checked++;if(bound)result.applied++;
    result.by_disposition[disposition]=(result.by_disposition[disposition]||0)+1;
    if((!bound||disposition!=="already_applied"||t.row===110)&&result.exceptions.length<15){
      result.exceptions.push({row:t.row,disposition,bound,source_matches:sabyNameMatches(row["Организация"],owner.name),
        source_kpp_matches:!row["КПП"]||row["КПП"]===owner.kpp,has_prior:!!old,
        prior_trusted:sabyStoredSectionCoverage(row).trusted===true,prior_kpp_matches:old?.kpp===owner.kpp,
        route_matches:!!old?.source_url&&compareSabyVerifiedFleetDetail(old.source_url,owner.source_url).ok});
    }
  }
  return result;
}
