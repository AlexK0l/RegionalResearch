import test from "node:test";
import assert from "node:assert/strict";
import {RYAZAN_LEGACY_RECEIPT as incident,extractRyazanLegacyJournal,isRyazanLegacyTicket,validRyazanLegacyIntent,
  selectLegacyOrderedReady,validateRyazanLegacyProof} from "../src/sabyLegacyReceiptRecovery.js";
const row=(k,matched=false)=>({receipt_key:k.repeat(64),ready:true,pending:false,owner_matched:matched});
const before=["b","c","d","e"].map(k=>row(k)),intent={before,known:[...before,row("f")],excluded_receipt_keys:before.map(r=>r.receipt_key)};
const after=[row("a",true),...before.slice(0,3)];
test("legacy history requires exact ordered prepend and unique positive owner, never a guess by filename",()=>{
  assert.equal(selectLegacyOrderedReady(intent,after,after),"a".repeat(64));
  for(const other of [[row("a",true),before[1],before[0],before[2]],
    [row("a"),...before.slice(0,3)],[row("a",true),row("b",true),...before.slice(1,3)],
    [row("a",true),row("f"),...before.slice(0,2)],[row("a",true),...before.slice(0,2)],
    [{...row("a",true),ready:false,pending:true},...before.slice(0,3)]]){
    assert.equal(selectLegacyOrderedReady(intent,other,other),null);
  }
  assert.equal(selectLegacyOrderedReady({...intent,excluded_receipt_keys:["a".repeat(64)]},after,after),null);
  assert.equal(selectLegacyOrderedReady(intent,after,[row("a",true),...before]),null);
});
const events=[
["12:44:00","SABY_STAGE12_XLSX",{stage:"stage12_cycle_lookup_started",inn:"6206002556",lane:1}],
["12:44:00","SABY_STAGE12_XLSX",{stage:"stage12_lookup_reused",inn:incident.inn}],
["12:44:00","SABY_STAGE12_XLSX",{stage:"old_notifications",count:0,baseline_known:true,elapsed_ms:195}],
["12:44:00","SABY_STAGE12_XLSX",{stage:"stage12_lookup_reused",inn:incident.inn}],
["12:44:00","SABY_STAGE12_XLSX",{stage:"open_verified",elapsed_ms:110}],
["12:44:00","SABY_STAGE12_XLSX",{stage:"old_notifications",count:0,baseline_known:true,elapsed_ms:105}],
["12:44:25","SABY_STAGE12_XLSX",{stage:"ui_final_selection",selection_valid:true,selected:2,extra_selected:0,selected_disabled:0}],
["12:44:26","SABY_STAGE12_XLSX",{stage:"save_click_start",elapsed_ms:0}],
["12:44:26","SABY_STAGE12_XLSX",{stage:"save_click_returned",elapsed_ms:149}],
["12:44:29","SABY_STAGE12_XLSX",{stage:"new_notification_seen",elapsed_ms:3734}],
["12:44:30","SABY_STAGE12_XLSX",{stage:"new_history_open_requested",elapsed_ms:4204}],
["12:44:36","SABY_STAGE12_XLSX",{stage:"submit_failed",reason:"PLAYWRIGHT_TIMEOUT",elapsed_ms:11301}],
["12:44:37","SABY_SECTION_REVIEW",{inn:incident.inn,phase:"full",scope:"systemic"}],
["12:44:54","SABY_STAGE12_XLSX",{stage:"stage12_cycle_join",inn:incident.inn,next_inn:"6206002556"}],
["12:45:35","SABY_STAGE12_XLSX_BLOCKED",{reason:"account_export_journal_not_ready",attempted:364,new_save:false,card_only_pass:false}],
["12:45:39","JOB_FINISH",{id:incident.job,mode:"saby_only",state:"completed"}]];
const logs=events.map(([t,e,d])=>"2026-12-04T"+t+"+02:00 host node[254719]: ["+e+"] "+JSON.stringify(d));
test("only exact recorded incident journal is eligible; missing notification, extra Save or another process blocks",()=>{
  assert.equal(extractRyazanLegacyJournal(logs.join("\n")).source,"systemd_journal");
  for(const lines of [logs.filter(l=>!l.includes("new_notification_seen")),
    [...logs,logs.find(l=>l.includes("save_click_start"))],logs.map(l=>l.replace("254719","254720")),[...logs].reverse()]){
    assert.throws(()=>extractRyazanLegacyJournal(lines.join("\n")),/JOURNAL_/);
  }
});
test("no arbitrary or fabricated intent can use the incident transition",()=>{
  const t={id:incident.id,created_at:incident.created_at,updated_at:incident.updated_at,state:"uncertain",
    reason:"submission_uncertain",owner:Object.fromEntries(["inn","kpp","name","source_url","verified_at"].map(k=>[k,incident[k]])),
    selected_request:{format:"xlsx",sections:["О компании","Автопарк компании"]}};
  assert.equal(isRyazanLegacyTicket(t),true);
  assert.equal(isRyazanLegacyTicket({...t,id:"other"}),false);
  assert.equal(validRyazanLegacyIntent(t,{...intent,version:1,ticket_id:t.id,inn:incident.inn,created_at:t.created_at}),false);
  assert.equal(validateRyazanLegacyProof(t,intent,{receipt_key:"a".repeat(64)}),null);
});
