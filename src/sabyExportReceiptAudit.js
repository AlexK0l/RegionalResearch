// Read-only validation of future fast-ready proof sidecars. Old journals
// lack these files and retain their original semantics. Never authorize
// a receipt replay or reinterpret an unknown-key ticket as terminal.
import path from "node:path";
import {selectSabySerialFastReady} from "./sabyExportSerialAdapter.js";
import {stableSabyConcurrentWindow,selectSabyConcurrentReceipt} from "./sabyConcurrentReceipt.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_RECEIPT_AUDIT_"+c);};
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const ready=r=>r?.ready===true&&r.pending===false&&hex(r.receipt_key);
const valid=(rows,max)=>Array.isArray(rows)&&rows.length<=max&&rows.every(ready)&&
  new Set(rows.map(r=>r.receipt_key)).size===rows.length;
export function validateSabyReceiptSidecars(dir,items,files,read){
  const intents=new Map(),proofs=new Map();
  for(const name of files.filter(n=>/^receipt-(?:intent|fast-ready)-/.test(n))){
    const m=/^receipt-(intent|fast-ready)-([a-f0-9-]{36})\.json$/.exec(name);
    const t=m&&items.find(x=>x.id===m[2]);
    need(t,"ORPHAN");
    const s=read(path.join(dir,name)).value;
    need(s?.version===1&&s.ticket_id===t.id&&s.inn===t.owner.inn,"OWNER");
    if(m[1]==="intent"){
      if(s.mode==="known_peer_window_v1"){
        need(s.created_at===t.created_at&&Array.isArray(s.peer_keys)&&s.peer_keys.length===1&&
          items.some(x=>x.id!==t.id&&x.receipt_key===s.peer_keys[0])&&
          stableSabyConcurrentWindow(s.before,s.before,s.peer_keys)&&JSON.stringify(s.before)===JSON.stringify(s.known)&&
          Array.isArray(s.excluded_receipt_keys)&&s.excluded_receipt_keys.length<=20000&&
          s.excluded_receipt_keys.every(hex)&&new Set(s.excluded_receipt_keys).size===s.excluded_receipt_keys.length,"PEER_INTENT");
        intents.set(t.id,s);continue;
      }
      need(s.mode===undefined&&s.created_at===t.created_at&&
        (s.before===null||valid(s.before,250)&&s.before.length>=3)&&
        (s.known===null||valid(s.known,1000))&&
        (s.before===null||s.known!==null&&s.before.every(r=>s.known.some(k=>k.receipt_key===r.receipt_key)))&&
        Array.isArray(s.excluded_receipt_keys)&&s.excluded_receipt_keys.length<=20000&&
        s.excluded_receipt_keys.every(hex)&&new Set(s.excluded_receipt_keys).size===s.excluded_receipt_keys.length,
        "INTENT");
      intents.set(t.id,s);
    }else proofs.set(t.id,s);
  }
  for(const [id,p] of proofs){
    const t=items.find(x=>x.id===id),s=intents.get(id);
    if(s?.mode==="known_peer_window_v1"){
      const args={before:s.before,activeKeys:s.peer_keys,excludedKeys:s.excluded_receipt_keys,notice:p.notice};
      need(p.mode===s.mode&&JSON.stringify(p.peer_keys)===JSON.stringify(s.peer_keys)&&hex(p.receipt_key)&&
        (t.receipt_key===p.receipt_key||!t.receipt_key&&["reserved","uncertain"].includes(t.state))&&
        selectSabyConcurrentReceipt({...args,after:p.first,confirmation:p.second})===p.receipt_key&&
        selectSabyConcurrentReceipt({...args,after:p.second,confirmation:p.confirmed})===p.receipt_key,"PEER_PROOF");
      continue;
    }
    need(s&&p.mode===undefined&&hex(p.receipt_key)&&
      // An interrupted ledger write may leave a proof but no acknowledged
      // key. Validate it for diagnosis only; do not mutate that ticket.
      (t.receipt_key===p.receipt_key||!t.receipt_key&&["reserved","uncertain"].includes(t.state))&&
      selectSabySerialFastReady({before:s.before,known:s.known,after:p.first,confirmation:p.second,
        notice:p.notice,excludedReceiptKeys:s.excluded_receipt_keys})===p.receipt_key&&
      selectSabySerialFastReady({before:s.before,known:s.known,after:p.second,confirmation:p.confirmed,
        notice:p.notice,excludedReceiptKeys:s.excluded_receipt_keys})===p.receipt_key,"PROOF");
  }
  return {intents:intents.size,fast_ready_proofs:proofs.size,receipt_replay_authorized:false};
}
