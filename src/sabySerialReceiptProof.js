// Pure ordinary-UI receipt correlation. The original serial selection
// predicates are retained. The recovery path validates their fsynced
// input/output evidence, rather than inventing a key from a filename.
import {setTimeout as sleep} from "node:timers/promises";
// A fresh notification and a unique newly observed incomplete row are
// required in the exclusive session. A remembered baseline may omit
// virtualized old READY rows, but must overlap and cannot contain pending
// rows. Without a baseline this is permitted ONLY in explicitly enabled
// isolated smoke, never a production receipt claim.
export function selectSabySerialPending(before,after,{allowNoBaseline=false,excludedReceiptKeys=[]}={}){
  if(!Array.isArray(after)||!after.length)return null;
  if(before!==null&&(!Array.isArray(before)||!before.length||before.some(r=>!r.ready)))return null;
  if(before===null&&!allowNoBaseline)return null;
  const keys=after.map(r=>r.receipt_key),old=(before||[]).map(r=>r.receipt_key);
  if([...keys,...old].some(k=>!/^[a-f0-9]{64}$/.test(k))||
    new Set(keys).size!==keys.length||new Set(old).size!==old.length)return null;
  if(before!==null&&!old.some(k=>keys.includes(k)))return null;
  if(!Array.isArray(excludedReceiptKeys)||excludedReceiptKeys.some(k=>!/^[a-f0-9]{64}$/.test(k||"")))return null;
  const pending=after.filter(r=>r.pending&&!r.ready);
  return pending.length===1&&!old.includes(pending[0].receipt_key)&&!excludedReceiptKeys.includes(pending[0].receipt_key)?
    pending[0].receipt_key:null;
}

// An export can finish before the first hydrated history read. Do not
// infer its receipt from a filename or a lone unfamiliar READY row.
// The previous settled ordered window and exclusive one-Save session
// must establish exactly one prepend, with at least three unchanged
// older keys, followed by two identical positive READY observations.
export const validReadyWindow=rows=>Array.isArray(rows)&&rows.length>=3&&rows.length<=250&&
  rows.every(r=>r?.ready===true&&r.pending===false&&/^[a-f0-9]{64}$/.test(r.receipt_key||""))&&
  new Set(rows.map(r=>r.receipt_key)).size===rows.length;
const sameWindow=(a,b)=>a.length===b.length&&a.every((r,i)=>r.receipt_key===b[i].receipt_key);
export function stableSabySerialReadyWindow(snapshots){
  if(!Array.isArray(snapshots)||snapshots.length<2)return null;
  const [a,b]=snapshots.slice(-2);
  return validReadyWindow(a)&&validReadyWindow(b)&&sameWindow(a,b)?
    b.map(r=>({...r,owner_matched:false})):null;
}
export function selectSabySerialFastReady({before,known,after,confirmation,notice,excludedReceiptKeys=[]}={}){
  if(!validReadyWindow(before)||!validReadyWindow(after)||!validReadyWindow(confirmation)||
    !sameWindow(after,confirmation)||!Array.isArray(known)||known.length<before.length||known.length>1000||
    known.some(r=>r.ready!==true||r.pending!==false||!/^[a-f0-9]{64}$/.test(r.receipt_key||""))||
    new Set(known.map(r=>r.receipt_key)).size!==known.length||
    !Array.isArray(excludedReceiptKeys)||excludedReceiptKeys.some(k=>!/^[a-f0-9]{64}$/.test(k||""))||
    !(notice?.state==="pending"||notice?.state==="ready"&&notice.owner_matched===true))return null;
  const keys=new Set(known.map(r=>r.receipt_key)),candidate=after[0].receipt_key;
  const tail=after.slice(1);
  if(!before.every(r=>keys.has(r.receipt_key))||keys.has(candidate)||excludedReceiptKeys.includes(candidate)||
    after[0].owner_matched!==true||confirmation[0].owner_matched!==true||
    after.filter(r=>r.owner_matched===true).length!==1||confirmation.filter(r=>r.owner_matched===true).length!==1||
    tail.length<3||![before.length,before.length+1].includes(after.length)||
    tail.some((r,i)=>r.receipt_key!==before[i]?.receipt_key||!keys.has(r.receipt_key)))return null;
  return candidate;
}


const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const date=x=>typeof x==="string"&&Number.isFinite(Date.parse(x));
const unknown=t=>!t?.receipt_key&&(t?.state==="reserved"||
  t?.state==="uncertain"&&t.reason==="submission_uncertain");
const windowOf=(rows,max=250)=>Array.isArray(rows)&&rows.length<=max&&
  rows.every(r=>hex(r?.receipt_key)&&typeof r.ready==="boolean"&&typeof r.pending==="boolean"&&
    r.ready!==r.pending&&typeof r.owner_matched==="boolean")&&
  new Set(rows.map(r=>r.receipt_key)).size===rows.length;
const noticeOf=n=>Boolean(n&&typeof n.owner_matched==="boolean"&&
  (n.state==="pending"||n.state==="ready"&&n.owner_matched));
const identityOf=(t,p)=>p?.version===1&&p.ticket_id===t?.id&&p.inn===t?.owner?.inn;

export function validSabyUnknownIntent(ticket,intent){
  return unknown(ticket)&&validIntentBinding(ticket,intent);
}
function validIntentBinding(ticket,intent){
  return Boolean(identityOf(ticket,intent)&&intent.mode===undefined&&intent.peer_keys===undefined&&
    date(ticket.created_at)&&intent.created_at===ticket.created_at&&
    windowOf(intent.known,1000)&&intent.known.length>0&&intent.known.every(r=>r.ready&&!r.pending)&&
    (intent.before===null||validReadyWindow(intent.before)&&
      intent.before.every(r=>intent.known.some(x=>x.receipt_key===r.receipt_key)))&&
    Array.isArray(intent.excluded_receipt_keys)&&intent.excluded_receipt_keys.length<=10000&&
    intent.excluded_receipt_keys.every(hex)&&new Set(intent.excluded_receipt_keys).size===intent.excluded_receipt_keys.length);
}
export function validSabyReceiptNotice(ticket,intent,notice){
  return Boolean(validSabyUnknownIntent(ticket,intent)&&identityOf(ticket,notice)&&notice.save_returned===true&&
    notice.created_at===ticket.created_at&&date(notice.observed_at)&&
    Date.parse(notice.observed_at)>=Date.parse(ticket.created_at)&&
    Date.parse(notice.observed_at)-Date.parse(ticket.created_at)<=180000&&noticeOf(notice.notice));
}

// Only a previously fsynced complete proof may recover the narrow
// crash window between adapter acknowledgement and ledger commit.
// A pre-click intent (even a correct one) cannot do so by itself.
export function validateSabyDurableReceiptProof(ticket,intent,proof){
  return unknown(ticket)?receiptFromProof(ticket,intent,proof):null;
}

// A read-only audit of a known key must never mint or substitute a receipt.
// The crash-window entry point above still accepts unknown tickets only.
export function matchesSabyAcknowledgedProof(ticket,intent,proof){
  return ["uncertain","submitted","ready"].includes(ticket?.state)&&hex(ticket.receipt_key)&&
    receiptFromProof(ticket,intent,proof)===ticket.receipt_key;
}
function receiptFromProof(ticket,intent,proof){
  if(!validIntentBinding(ticket,intent)||!identityOf(ticket,proof)||!hex(proof.receipt_key)||
    !noticeOf(proof.notice)||proof.peer_keys!==undefined)return null;
  let key=null;
  if(proof.mode==="pending_window_v1"){
    if(proof.notice.state!=="pending"||!windowOf(proof.after))return null;
    key=selectSabySerialPending(intent.known,proof.after,{excludedReceiptKeys:intent.excluded_receipt_keys});
  }else if(proof.mode===undefined){
    const args={before:intent.before,known:intent.known,notice:proof.notice,excludedReceiptKeys:intent.excluded_receipt_keys};
    if(!windowOf(proof.first)||!windowOf(proof.second)||!windowOf(proof.confirmed))return null;
    const first=selectSabySerialFastReady({...args,after:proof.first,confirmation:proof.second});
    const second=selectSabySerialFastReady({...args,after:proof.second,confirmation:proof.confirmed});
    if(first&&first===second)key=first;
  }
  return key&&key===proof.receipt_key?key:null;
}

// After an interrupted Save with a durably observed fresh notification,
// a NEW read-only exclusive recovery may prove the same single prepend
// against the original settled history. Require three fresh exact owner
// READY windows; any different novel key or old pending row fails closed.
// No Save, download or guessed receipt is exposed to this collector.
export async function collectSabyUnknownReady({ticket,intent,notice,read,verifyOwner,
  timeout=60000,now=()=>performance.now(),wait=sleep,onDiagnostic=()=>{}}={}){
  const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_SERIAL_UNKNOWN_"+c);};
  need(validSabyReceiptNotice(ticket,intent,notice)&&validReadyWindow(intent.before)&&
    typeof read==="function"&&typeof verifyOwner==="function"&&typeof now==="function"&&
    typeof wait==="function"&&Number.isInteger(timeout)&&timeout>=1000&&timeout<=90000,"CONFIG");
  const until=now()+timeout,known=new Set(intent.known.map(r=>r.receipt_key)),
    excluded=new Set(intent.excluded_receipt_keys),novel=new Set();
  let previous=null;
  const observe=entries=>{
    need(windowOf(entries),"HISTORY");
    for(const r of entries){
      if(r.pending)need(!known.has(r.receipt_key)&&!excluded.has(r.receipt_key),"OLD_PENDING");
      if(!known.has(r.receipt_key)&&!excluded.has(r.receipt_key))novel.add(r.receipt_key);
    }
    need(novel.size<=1,"MULTIPLE_NEW_KEYS");
    return entries;
  };
  for(let n=0;n<240&&now()<until;n++){
    const entries=observe(await read());
    const key=previous&&selectSabySerialFastReady({before:intent.before,known:intent.known,
      after:previous,confirmation:entries,notice:notice.notice,excludedReceiptKeys:intent.excluded_receipt_keys});
    onDiagnostic({stage:"unknown_recovery_history_state",visible_exports:entries.length,
      novel_keys:novel.size,ready_candidate:!!key,remaining_ms:Math.max(0,Math.round(until-now()))});
    if(key){
      need(novel.size===1&&novel.has(key)&&now()<until&&await verifyOwner()===true&&now()<until,"OWNER_OR_BUDGET");
      const confirmed=observe(await read());
      const proof={version:1,ticket_id:ticket.id,inn:ticket.owner.inn,receipt_key:key,
        notice:notice.notice,first:previous,second:entries,confirmed};
      need(validateSabyDurableReceiptProof(ticket,intent,proof)===key&&novel.size===1&&novel.has(key),"PROOF_CHANGED");
      return proof;
    }
    previous=validReadyWindow(entries)?structuredClone(entries):null;
    if(now()>=until)break;
    await wait(250);
  }
  throw Error("SABY_EXPORT_SERIAL_UNKNOWN_RECEIPT_UNAVAILABLE");
}
