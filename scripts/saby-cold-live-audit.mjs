// Passive audit of the continuation. No browser, profile, lock, network,
// checkpoint writer or job API. Concurrent appends are outside this snapshot.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {coldTiming,fullExcelTiming} from "./saby-cold-timing.mjs";
import {inspectFile} from "./saby-cold-receipt.mjs";
import {sameRegisteredName} from "../src/sabyRegisteredName.js";

const revision="c704c1c01a23f52fd7e87a4fc3fe56a6a1d404f1";
const root="9ea795f4-a439-466a-8358-a17dc1616502";
const hash=x=>createHash("sha256").update(x).digest("hex");
const need=(v,code)=>{if(!v)throw Error("PROBE_"+code);};
const uuid=x=>typeof x==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const read=file=>{
  need(fs.realpathSync(file)===file,"PATH");
  const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try{
    const st=fs.fstatSync(fd);
    need(st.isFile()&&st.size>0&&st.size<=128*1024*1024,"FILE");
    const buffer=Buffer.alloc(st.size);
    for(let i=0;i<st.size;){
      const n=fs.readSync(fd,buffer,i,st.size-i,i);
      need(n>0,"TRUNCATED");i+=n;
    }
    return buffer;
  }finally{fs.closeSync(fd);}
};
const json=file=>JSON.parse(read(file));
const code=(e,keys)=>keys.includes(e)?e:"other";
const emit=(k,v)=>console.log("PROBE_"+k+" "+JSON.stringify(v));
const inc=(x,k)=>{x[k]=(x[k]||0)+1;};
const n=v=>Number.isSafeInteger(v)&&v>=0;
const tags=["ambiguous_about_labels","no_requisite_block","missing_scoped_pair","invalid_label",
  "inactive_card","legal_form_not_proven","name_not_matched_to_registered_entity","private_kpp_mismatch",
  "ip_source_name_incomplete","legal_form_conflict","label_form_conflict","input_matches_neither",
  "title_matches_neither","saby_private_conflict","saby_scope_unsupported","public_page_unavailable"];
const truth=(v,keys)=>Object.fromEntries(keys.filter(k=>typeof v[k]==="boolean"||n(v[k])&&v[k]<1e8).map(k=>[k,v[k]]));
export function summarizeLive(before,combined){
  need(before.length&&before.at(-1)===10&&combined.subarray(0,before.length).equals(before),"PREFIX");
  const end=combined.lastIndexOf(10)+1;
  const text=combined.subarray(before.length,end).toString();
  const events=text.split("\n").filter(x=>x.trim()).map(x=>JSON.parse(x));
  const stats=coldTiming(combined.subarray(0,end).toString());
  need(!stats.unreadable,"INVALID_LOG");
  const base={},list={},requests={},names={card:{},xlsx:{}},counts={},ticks={};
  let start,visit;
  const samples={menu:[],expand_to_item:[],item_to_dialog:[],dialog_to_ready:[],finance_wait:[]};
  const pairs={ui_menu_open:["menu","ui_click_additional"],ui_click_export_item:["expand_to_item","ui_click_expand"],
    ui_dialog_open:["item_to_dialog","ui_click_export_item"],ui_dialog_state_ready:["dialog_to_ready","ui_dialog_open"]};
  for(const e of events){
    const k=e.stage||e.event;
    if(e.event==="SABY_CATALOG_AUTO_BATCH"&&["baseline_state","baseline_panel_proof"].includes(k)){
      Object.assign(base,truth(e,["filter_count","neutral_count","selected","matched","category_present","category_ambiguous",
        "region_present","region_ambiguous","region_matches_chip","status_preserved","search_empty","settled","all_label","enabled",
        "frequent","cloud","removable","wrapper_count","named_count","status_field","title_count","other_title","region_field"]));
    }
    if(e.event==="SABY_CATALOG_AUTO_COMPLETE")base.result=code(e.code,["SABY_CATALOG_UI_BASELINE_FILTER_MISMATCH",
      "SABY_CATALOG_UI_BASELINE_UNSUPPORTED","SABY_CATALOG_UI_BASELINE_CATEGORY_ACTIVE","SABY_CATALOG_UI_BASELINE_PANEL_UNSTABLE"]);
    if(e.event==="begin"&&e.operation==="prepare"){
      start=e.at;visit=e.row;for(const f of Object.keys(ticks))delete ticks[f];
    }
    if(!n(e.row)||e.row<1||e.row>413)continue;
    if(k==="name_evidence")inc(names[e.part==="xlsx"?"xlsx":"card"],code(e.reason,tags));
    if(k==="stage12_export_rejected")inc(counts,"rejected");
    if(k==="stage12_export_parsed")inc(counts,"parsed");
    if(e.pass!=="full")continue;
    if(k==="own_card")inc(list,e.history_enabled===true?e.history_origin_remembered===true?"remembered":"unbound":
      e.history_enabled===false?"disabled":"unknown");
    if(k==="catalog_reload")inc(list,"reload_"+code(e.reason,["disabled","no_origin","detail_changed",
      "standalone_no_link","new_card_no_link","history_budget","back_missed","back_unavailable",
      "mount_timeout","entry_failed","companies_failed","close_failed","silent_query_recovery","scope_widen"]));
    if(k==="catalog_ready")inc(list,e.history_hit===true?e.companies_link?"companies":e.closed_detail?"closed":"back_hit":
      e.history_attempted===true?"back_missed":e.history_hit===false?"cold_without_back":"mounted_at_entry");
    if(k==="catalog_return_not_ready")inc(list,"not_ready");
    if(k==="cold_catalog_probe")inc(list,e.ready?"early_ready":"slow_mount");
    if(k==="query_proof")inc(requests,code(e.basis,["http_completed","dispatched_and_changed","changed_grid_only",
      "prior_branch_review","unconfirmed"]));
    if(e.row!==visit||!n(e.at)||e.at<start)continue;
    if(k==="finance_wait"&&n(e.elapsed_ms))samples.finance_wait.push(e.elapsed_ms);
    if(Object.hasOwn(pairs,k)&&!Object.hasOwn(ticks,k)){
      const [to,from]=pairs[k];
      if(n(ticks[from])&&e.at>=ticks[from])samples[to].push(e.at-ticks[from]);
    }
    if(typeof k==="string"&&k.startsWith("ui_"))ticks[k]=e.at;
  }
  const spans=Object.fromEntries(Object.entries(samples).map(([k,a])=>[k,{n:a.length,
    mean_ms:a.length?Math.round(a.reduce((sum,v)=>sum+v,0)/a.length):null}]));
  return {snapshot:{events:events.length,partial_tail:end<combined.length,save_starts_all:stats.orders,
    repeated_rows_all:stats.repeated,...counts},base,list,requests,spans,names,excel:fullExcelTiming(text)};
}

export function inspectRejected({sweep,ticket,row,ordinal}){
  const t=ticket;
  need(uuid(t.id)&&t.owner.inn===row["ИНН"],"TICKET");
  const reject=json(sweep+"/rejected-"+t.id+".json");
  if(reject.reason!=="SABY_EXPORT_IDENTITY_MISMATCH_FULL_SHORT_NAME")return {row:ordinal,reason:"other_parse_failure"};
  const file=sweep+"/name-review-"+t.id+".xlsx";
  if(!fs.existsSync(file))return {row:ordinal,reason:"missing_archive"};
  const {sheet,flags}=inspectFile(t,reject,read(file),json(sweep+"/supplement-"+t.id+".json"));
  return {row:ordinal,reason:"full_short_mismatch_reproduced",hash_and_owner_checked:true,
    owner_match:code(flags.owner_match,["full","short","neither"]),
    source_matches_full:sameRegisteredName(row["Организация"],sheet.full),
    source_matches_short:sameRegisteredName(row["Организация"],sheet.short),
    ...truth(flags,["abbreviation_pattern","explicit_form_match","ogrn_present"])};
}
export function runAudit(data){
  const old=path.join(data,"saby-cold/ryazan-20261217"),dir=old+"-continued";
  const meta=json(dir+".json"),marker=json(dir+"/resume-started.json");
  need(meta.root===root&&meta.revision===revision&&marker.revision===revision&&meta.handoff===marker.handoff&&
    uuid(marker.id)&&/^[0-9a-f]{64}$/.test(meta.account),"SCOPE");
  const input=read(dir+"/input.json");
  need(hash(input)===meta.input_hash,"INPUT");
  const roster=JSON.parse(input),plan=roster.saby_deferred_inns;
  need(plan.length===413&&new Set(plan).size===413,"PLAN");
  const results=roster.final_result,rows=new Map(["direct_buyers","intermediaries","leasing"]
    .flatMap(k=>results[k]).map(x=>[x["ИНН"],x]));
  const sweep=path.join(data,"saby-native-exports",meta.account,"sweep-"+marker.id);
  const a=read(sweep+"/ledger.json");
  const report=summarizeLive(read(old+"/events.jsonl"),read(dir+"/events.jsonl"));
  const items=JSON.parse(a).items,books=[];
  for(const ticket of items){
    const inn=ticket.owner.inn,ordinal=plan.indexOf(inn)+1;
    need(ordinal>0&&rows.has(inn),"FOREIGN_ROW");
    if(ticket.state!=="fallback"||ticket.reason!=="parse_failed")continue;
    try{books.push(inspectRejected({sweep,ticket,row:rows.get(inn),ordinal}));}
    catch{books.push({row:ordinal,reason:"not_verified"});}
  }
  const keys=items.map(x=>x.receipt_key).filter(Boolean);
  return {...report,ledger:{tickets:items.length,acknowledged:keys.length,
    duplicate_receipts:keys.length-new Set(keys).size,duplicate_owners:items.length-new Set(items.map(x=>x.owner.inn)).size,
    changed_during_read:!a.equals(read(sweep+"/ledger.json"))},books};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    for(const [k,v] of Object.entries(runAudit("/opt/regionalresearch/data")))emit(k.toUpperCase(),v);
  }catch(e){
    emit("STOP",{reason:/^PROBE_[A-Z_]+$/.test(e?.message)?e.message:"SNAPSHOT_UNAVAILABLE"});process.exitCode=1;
  }
}
