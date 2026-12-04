// Deliberately incident-scoped repair, not a relaxed production receipt
// policy. The 2026-12-04 cycle failure predates durable notice proofs.
// Its OS journal proves a single Save and a notification, but NOT the
// notice classification. Keep this provenance separate and require the
// complete original ordered history plus three new exact-owner windows.
import {createHash} from "node:crypto";
import {setTimeout as sleep} from "node:timers/promises";
export const RYAZAN_LEGACY_RECEIPT=Object.freeze({
  sweepId:"d902599a-3838-4beb-bdf7-2dd77cbbba31",
  id:"f893ad86-592b-494f-b51d-54ccf7c34616",inn:"6221003459",kpp:"622101001",
  name:"Имени Куйбышева, АО",
  source_url:"https://profile.saby.ru/page/contractor-info?anchor=about&tab=all&page=public&local=false&id=07a74800-ce94-11e0-a2df-00bf8f912283",
  verified_at:"2026-12-04T10:43:58.466Z",created_at:"2026-12-04T10:44:25.602Z",
  updated_at:"2026-12-04T10:44:36.977Z",job:"21a1b37d-71a1-4341-b556-82672f1a98ba",
  intent_sha256:"348bd4ccdd7e3c187805ed0cddcbfbcd1add4e9d33f5439bcc5fbde4dd2864b3"
});
const scope=RYAZAN_LEGACY_RECEIPT;
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const sha=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const need=(ok,c)=>{if(!ok)throw Error("SABY_LEGACY_RECEIPT_"+c);};
const readyWindow=rows=>Array.isArray(rows)&&rows.length>=3&&rows.length<=250&&
  rows.every(r=>hex(r?.receipt_key)&&r.ready===true&&r.pending===false&&typeof r.owner_matched==="boolean")&&
  new Set(rows.map(r=>r.receipt_key)).size===rows.length;
const validWindow=rows=>Array.isArray(rows)&&rows.length<=250&&rows.every(r=>
  hex(r?.receipt_key)&&typeof r.ready==="boolean"&&typeof r.pending==="boolean"&&r.ready!==r.pending&&
  typeof r.owner_matched==="boolean")&&new Set(rows.map(r=>r.receipt_key)).size===rows.length;
export function isRyazanLegacyTicket(t){
  return t?.id===scope.id&&t.created_at===scope.created_at&&
    ["inn","kpp","name","source_url","verified_at"].every(k=>t.owner?.[k]===scope[k])&&
    t.selected_request?.format==="xlsx"&&JSON.stringify(t.selected_request.sections)===JSON.stringify(["О компании","Автопарк компании"])&&
    t.selected_request.fleet_unavailable===undefined;
}
export function validRyazanLegacyIntent(t,intent){
  return Boolean(isRyazanLegacyTicket(t)&&t.state==="uncertain"&&t.reason==="submission_uncertain"&&
    t.updated_at===scope.updated_at&&!t.receipt_key&&intent?.version===1&&intent.ticket_id===t.id&&
    intent.inn===scope.inn&&intent.created_at===t.created_at&&sha(intent)===scope.intent_sha256);
}

// The journal excerpt is read from the VPS at execution time. Only
// fixed expected events are retained in the proof (no arbitrary DOM,
// credentials or raw response payloads). Require the exact sequence,
// same process, timestamps, and no competing Save in that interval.
const expected=[
  ["2026-12-04T10:44:00.000Z","SABY_STAGE12_XLSX",{stage:"stage12_cycle_lookup_started",inn:"6206002556",lane:1}],
  ["2026-12-04T10:44:00.000Z","SABY_STAGE12_XLSX",{stage:"stage12_lookup_reused",inn:scope.inn}],
  ["2026-12-04T10:44:00.000Z","SABY_STAGE12_XLSX",{stage:"old_notifications",count:0,baseline_known:true,elapsed_ms:195}],
  ["2026-12-04T10:44:00.000Z","SABY_STAGE12_XLSX",{stage:"stage12_lookup_reused",inn:scope.inn}],
  ["2026-12-04T10:44:00.000Z","SABY_STAGE12_XLSX",{stage:"open_verified",elapsed_ms:110}],
  ["2026-12-04T10:44:00.000Z","SABY_STAGE12_XLSX",{stage:"old_notifications",count:0,baseline_known:true,elapsed_ms:105}],
  ["2026-12-04T10:44:25.000Z","SABY_STAGE12_XLSX",{stage:"ui_final_selection",selection_valid:true,selected:2,extra_selected:0,selected_disabled:0}],
  ["2026-12-04T10:44:26.000Z","SABY_STAGE12_XLSX",{stage:"save_click_start",elapsed_ms:0}],
  ["2026-12-04T10:44:26.000Z","SABY_STAGE12_XLSX",{stage:"save_click_returned",elapsed_ms:149}],
  ["2026-12-04T10:44:29.000Z","SABY_STAGE12_XLSX",{stage:"new_notification_seen",elapsed_ms:3734}],
  ["2026-12-04T10:44:30.000Z","SABY_STAGE12_XLSX",{stage:"new_history_open_requested",elapsed_ms:4204}],
  ["2026-12-04T10:44:36.000Z","SABY_STAGE12_XLSX",{stage:"submit_failed",reason:"PLAYWRIGHT_TIMEOUT",elapsed_ms:11301}],
  ["2026-12-04T10:44:37.000Z","SABY_SECTION_REVIEW",{inn:scope.inn,phase:"full",scope:"systemic"}],
  ["2026-12-04T10:44:54.000Z","SABY_STAGE12_XLSX",{stage:"stage12_cycle_join",inn:scope.inn,next_inn:"6206002556"}],
  ["2026-12-04T10:45:35.000Z","SABY_STAGE12_XLSX_BLOCKED",{reason:"account_export_journal_not_ready",attempted:364,new_save:false,card_only_pass:false}],
  ["2026-12-04T10:45:39.000Z","JOB_FINISH",{id:scope.job,mode:"saby_only",state:"completed"}]
];
const journalProof=()=>({version:1,source:"systemd_journal",pid:254719,events:structuredClone(expected)});
export function extractRyazanLegacyJournal(raw){
  need(typeof raw==="string"&&raw.length>0&&raw.length<=2*1024*1024,"JOURNAL_SIZE");
  const events=[];
  for(const line of raw.split(/\r?\n/)){
    const m=line.match(/^(\S+)\s+\S+\s+node\[(\d+)\]: \[([A-Z0-9_]+)\] (\{.*\})$/);
    if(!m)continue;
    const at=new Date(m[1]);
    if(!Number.isFinite(at.getTime()))continue;
    let data;try{data=JSON.parse(m[4]);}catch{continue;}
    const ts=at.toISOString(),type=m[3],pid=Number(m[2]);
    if(ts<expected[0][0]||ts>expected.at(-1)[0])continue;
    events.push({ts,type,pid,data});
  }
  let position=-1;
  for(const [ts,type,fields] of expected){
    const hits=events.flatMap((e,i)=>e.ts===ts&&e.type===type&&e.pid===254719&&
      Object.entries(fields).every(([k,v])=>e.data[k]===v)?[i]:[]);
    const repetitions=expected.filter(x=>JSON.stringify(x)===JSON.stringify([ts,type,fields])).length;
    const next=hits.find(i=>i>position);
    need(hits.length===repetitions&&next!==undefined,"JOURNAL_SEQUENCE");position=next;
  }
  const saves=events.filter(e=>e.type==="SABY_STAGE12_XLSX"&&e.data.stage==="save_click_start");
  need(saves.length===1&&saves[0].pid===254719,"JOURNAL_COMPETING_SAVE");
  return journalProof();
}
function validJournal(j){return JSON.stringify(j)===JSON.stringify(journalProof());}

// The old live fast-ready policy demands a classified notification.
// Here the explicitly pinned old journal is checked independently. This
// is only ordered history comparison; it cannot manufacture a notice.
export function selectLegacyOrderedReady(intent,first,last){
  const before=intent?.before,known=intent?.known,excluded=intent?.excluded_receipt_keys;
  if(!readyWindow(before)||!readyWindow(known)||!readyWindow(first)||!readyWindow(last)||
    !Array.isArray(excluded)||!excluded.every(hex)||
    new Set(excluded).size!==excluded.length||first.length!==last.length||
    !first.every((r,i)=>r.receipt_key===last[i].receipt_key&&r.owner_matched===last[i].owner_matched))return null;
  const old=new Set(known.map(r=>r.receipt_key)),used=new Set(excluded),key=first[0].receipt_key;
  if(!before.every(r=>old.has(r.receipt_key))||old.has(key)||used.has(key)||
    !first[0].owner_matched||first.filter(r=>r.owner_matched).length!==1||
    ![before.length,before.length+1].includes(first.length)||
    first.slice(1).length<3||
    first.slice(1).some((r,i)=>r.receipt_key!==before[i]?.receipt_key))return null;
  return key;
}
export function validateRyazanLegacyProof(ticket,intent,proof){
  if(!validRyazanLegacyIntent(ticket,intent)||!proof||proof.version!==1||
    proof.mode!=="ryazan_legacy_journal_ready_v1"||proof.ticket_id!==ticket.id||
    proof.inn!==scope.inn||proof.intent_sha256!==scope.intent_sha256||
    !validJournal(proof.journal)||!hex(proof.receipt_key))return null;
  const a=selectLegacyOrderedReady(intent,proof.first,proof.second),
    b=selectLegacyOrderedReady(intent,proof.second,proof.confirmed);
  return a&&a===b&&a===proof.receipt_key?a:null;
}
export async function collectRyazanLegacyReady({ticket,intent,journal,read,verifyOwner,
  timeout=60000,now=()=>performance.now(),wait=sleep,onEvent=()=>{}}={}){
  need(validRyazanLegacyIntent(ticket,intent)&&validJournal(journal)&&
    typeof read==="function"&&typeof verifyOwner==="function"&&Number.isInteger(timeout)&&
    timeout>=1000&&timeout<=90000,"CONFIG");
  const deadline=now()+timeout,known=new Set(intent.known.map(r=>r.receipt_key)),
    excluded=new Set(intent.excluded_receipt_keys),novel=new Set();
  const observe=rows=>{
    need(validWindow(rows),"HISTORY");
    for(const r of rows){
      const prior=known.has(r.receipt_key)||excluded.has(r.receipt_key);
      if(r.pending)need(!prior,"OLD_PENDING");
      if(!prior)novel.add(r.receipt_key);
    }
    need(novel.size<=1,"COMPETING_RECEIPTS");return rows;
  };
  let previous=null;
  for(let n=0;n<240&&now()<deadline;n++){
    const current=observe(await read());
    const key=previous&&selectLegacyOrderedReady(intent,previous,current);
    onEvent({stage:"legacy_history_state",visible:current.length,novel:novel.size,
      ready_candidate:!!key,remaining_ms:Math.max(0,Math.round(deadline-now()))});
    if(key){
      need(now()<deadline&&novel.size===1&&novel.has(key)&&await verifyOwner()===true&&now()<deadline,"OWNER");
      const confirmed=observe(await read());
      const proof={version:1,mode:"ryazan_legacy_journal_ready_v1",ticket_id:ticket.id,inn:scope.inn,
        intent_sha256:scope.intent_sha256,journal,receipt_key:key,first:previous,second:current,confirmed};
      need(validateRyazanLegacyProof(ticket,intent,proof)===key,"PROOF_CHANGED");return proof;
    }
    previous=readyWindow(current)?structuredClone(current):null;
    if(now()>=deadline)break;
    await wait(250);
  }
  throw Error("SABY_LEGACY_RECEIPT_EXACT_REPORT_NOT_FOUND");
}
