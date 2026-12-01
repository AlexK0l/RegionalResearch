// Experimental ordinary-UI adapter. One exclusive serial session.
// No request interception, private RPC, direct download URL or retries of
// an uncertain click. No use in production Stage12 until live acceptance.
import {createHash} from "node:crypto";
import {open} from "node:fs/promises";
import {setTimeout as sleep} from "node:timers/promises";
import {sabyInn,sabyNameMatches,isSabyProfileUrl} from "./sabyEnrichment.js";
import {SABY_EXPORT_UI as UI,openSabyExportDialog,configureSabyExportDialog,
  readSabyExportDialog,attestSabyExportDialog,safeSabyExportError} from "./sabyExportVisibleUi.js";
import {matchesSabyExportRequest,sameSabyExportSelection} from "./sabyExportPolicy.js";
import {checkSabyExportZip} from "./sabyExportWorkbook.js";

const TITLE="Выгрузка: Экспорт сведений по контрагенту";
const MAX_FILE=32*1024*1024;
const hash=value=>createHash("sha256").update("saby-export-history-v1\0"+value).digest("hex");
const need=(ok,code)=>{if(!ok)throw Error("SABY_EXPORT_SERIAL_"+code);};
const visible=l=>l.filter({visible:true});
const sameOwner=(a,b)=>a?.inn===b?.inn&&a?.kpp===b?.kpp&&
  a?.source_url===b?.source_url&&sabyNameMatches(a?.name,b?.name);
const norm=v=>String(v??"").replace(/\s+/gu," ").trim();

// The actual reduced XLSX filenames contain an explicit name and INN.
// Ready-row text is still subject to live acceptance: an unknown caption
// format is not guessed, and a filename alone never establishes freshness.
export function matchSabyExportDocumentOwner(text,owner){
  const value=norm(text);
  if(!value||value.length>2400||!/^\d{10}$/.test(owner?.inn||""))return false;
  const found=[...value.matchAll(/Сведения по контрагенту\s+(.{1,300}?)\s*\(ИНН\s*:?\s*(\d{10})\)/giu)];
  if(!found.length)return false;
  return found.every(m=>m[2]===owner.inn&&sabyNameMatches(owner.name,m[1]));
}
export function matchSabyExportFilename(name,owner){
  const s=norm(name);
  return s.length<=400&&!/[\\/:*?"<>|]/u.test(s)&&
    /^Сведения по контрагенту\s+.{1,300}?\s*\(ИНН\s*:?\s*\d{10}\)\s*(?:\(\d+\)\s*)?\.xlsx$/iu.test(s)&&
    matchSabyExportDocumentOwner(s,owner);
}

// The history grid is virtualized. Its rendered row container may have
// zero height (display:contents); inspect its visible cells instead.
// Raw item-key and report labels never leave the adapter or enter logs.
export function projectSabySerialHistory(rows,owner){
  need(Array.isArray(rows)&&rows.length<=250,"HISTORY_SIZE");
  const seen=new Set(),out=[];
  for(const row of rows){
    if(row?.title!==TITLE)continue;
    need(typeof row.key==="string"&&row.key.length>0&&row.key.length<=200,"HISTORY_KEY");
    const receipt_key=hash(row.key);
    need(!seen.has(receipt_key),"HISTORY_DUPLICATE");seen.add(receipt_key);
    const ready=row.ready===true&&row.downloads===1;
    const pending=row.ready===false&&row.downloads===0;
    need(ready||pending,"HISTORY_AMBIGUOUS_STATUS");
    out.push({receipt_key,ready,pending,owner_matched:ready&&matchSabyExportDocumentOwner(row.report,owner)});
  }
  return out;
}

// A fresh notification and a unique newly observed incomplete row are
// required in the exclusive session. A remembered baseline may omit
// virtualized old READY rows, but must overlap and cannot contain pending
// rows. Without a baseline this is permitted ONLY in explicitly enabled
// isolated smoke, never a production receipt claim.
export function selectSabySerialPending(before,after,{allowNoBaseline=false}={}){
  if(!Array.isArray(after)||!after.length)return null;
  if(before!==null&&(!Array.isArray(before)||!before.length||before.some(r=>!r.ready)))return null;
  if(before===null&&!allowNoBaseline)return null;
  const keys=after.map(r=>r.receipt_key),old=(before||[]).map(r=>r.receipt_key);
  if([...keys,...old].some(k=>!/^[a-f0-9]{64}$/.test(k))||
    new Set(keys).size!==keys.length||new Set(old).size!==old.length)return null;
  if(before!==null&&!old.some(k=>keys.includes(k)))return null;
  const pending=after.filter(r=>r.pending&&!r.ready);
  return pending.length===1&&!old.includes(pending[0].receipt_key)?pending[0].receipt_key:null;
}

export function inspectSabySerialReady(rows,key){
  if(!Array.isArray(rows))return "ambiguous";
  const matches=rows.filter(r=>r.receipt_key===key);
  if(matches.length!==1||rows.some(r=>r.receipt_key!==key&&r.pending))return "ambiguous";
  const r=matches[0];
  return r.pending&&!r.ready?"pending":r.ready&&r.owner_matched===true?"ready":"ambiguous";
}

async function one(locator,code,timeout){
  const matches=visible(locator);
  await matches.first().waitFor({state:"visible",timeout});
  need(await matches.count()===1,code);
  return matches;
}

async function rawHistory(page,timeout){
  const history=await one(page.locator(UI.history),"HISTORY",timeout);
  const rows=await history.evaluate((root,s)=>{
    const text=el=>String(el?.textContent||"").replace(/\s+/gu," ").trim();
    const seen=el=>{const r=el.getBoundingClientRect(),c=getComputedStyle(el);
      return r.width>0&&r.height>0&&c.visibility!=="hidden"&&c.display!=="none";};
    return [...root.querySelectorAll(s.row)].filter(row=>[...row.querySelectorAll('[data-qa="cell"]')].some(seen)).map(row=>{
      const nodes=[...row.querySelectorAll("span,div")].filter(seen);
      const title=nodes.some(el=>text(el)==="Выгрузка: Экспорт сведений по контрагенту")?
        "Выгрузка: Экспорт сведений по контрагенту":null;
      const reports=nodes.map(text).filter(v=>/^Сформирована печатная форма\s/iu.test(v)&&/Сведения по контрагенту/iu.test(v));
      // Prefer shortest complete visible message, avoiding outer wrappers
      // that also contain unrelated action labels. Require owner evidence
      // on that same row, not elsewhere in the history or on the card.
      reports.sort((a,b)=>a.length-b.length);
      const buttons=[...row.querySelectorAll(s.download)].filter(el=>seen(el)&&text(el)==="Скачать");
      return {key:row.getAttribute("item-key"),title,report:reports[0]||"",
        ready:reports.length>0,downloads:buttons.length};
    });
  },UI);
  return {history,rows};
}
async function readHistory(page,owner,timeout){
  const raw=await rawHistory(page,timeout);
  return {history:raw.history,raw:raw.rows,entries:projectSabySerialHistory(raw.rows,owner)};
}
const deadline=async (promise,ms,code)=>{
  let timer;
  try{return await Promise.race([promise,new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(Error("SABY_EXPORT_SERIAL_"+code)),ms);
  })]);}finally{clearTimeout(timer);}
};

async function downloadBytes(download,owner,timeout){
  let handle;
  try{
    need(matchSabyExportFilename(download.suggestedFilename(),owner),"DOWNLOAD_FILENAME");
    const file=await deadline(download.path(),timeout,"DOWNLOAD_TIMEOUT");
    need(typeof file==="string"&&file,"DOWNLOAD_PATH");
    handle=await open(file,"r");
    const stat=await handle.stat();
    need(stat.isFile()&&stat.size>=22&&stat.size<=MAX_FILE,"DOWNLOAD_SIZE");
    const buffer=Buffer.alloc(stat.size);
    let offset=0;
    while(offset<buffer.length){
      const r=await handle.read(buffer,offset,buffer.length-offset,offset);
      need(r.bytesRead>0,"DOWNLOAD_SHORT");offset+=r.bytesRead;
    }
    const extra=await handle.read(Buffer.alloc(1),0,1,offset);
    need(extra.bytesRead===0&&(await handle.stat()).size===buffer.length,"DOWNLOAD_CHANGED");
    checkSabyExportZip(buffer);
    return buffer;
  }finally{
    await handle?.close().catch(()=>{});
    // A Playwright-managed temporary file, not any user-selected path.
    // Cancel unfinished transfers and clean up even on a validation error.
    await deadline(Promise.resolve().then(()=>download.cancel()),2000,"CANCEL_TIMEOUT").catch(()=>{});
    await deadline(Promise.resolve().then(()=>download.delete()),2000,"DELETE_TIMEOUT").catch(()=>{});
  }
}

// openVerifiedCard must provide the freshly verified own card root,
// legal identity and read-only re-verifier. This function owns all
// subsequent ordinary export clicks. It never works on a shared session.
export function createSabySerialExportAdapter({page,openVerifiedCard,exclusiveSession=false,
  allowFirstUnbaselinedSmoke=false,uiTimeout=6000,receiptTimeout=45000,downloadTimeout=45000,
  onEvent=()=>{}}={}){
  need(page&&typeof openVerifiedCard==="function"&&exclusiveSession===true&&typeof onEvent==="function"&&
    [uiTimeout,receiptTimeout,downloadTimeout].every(n=>Number.isInteger(n)&&n>=1000&&n<=90000),"CONFIG");
  let card=null,prepared=null,active=null,lastHistory=null,first=true,poisoned=false;
  const emit=(stage,started)=>onEvent({stage,elapsed_ms:Math.round(performance.now()-started)});
  const origin=()=>need(isSabyProfileUrl(page.url()),"ORIGIN");
  const toasts=()=>visible(page.locator(UI.toast).filter({has:page.locator(".controls-Header__caption").filter({hasText:/^\s*Выгрузка: Экспорт сведений по контрагенту\s*$/u})}));
  const guard=async()=>{origin();need(card&&await card.verifyOwner()===true,"OWNER_CHANGED");};
  const expectTicket=t=>need(active&&active.id===t?.id&&active.key===t.receipt_key&&sameOwner(active.owner,t.owner),"TICKET");
  const adapter={
    maxPending:1,
    async openVerified(row){
      need(!poisoned&&!active,"ACTIVE_OR_UNCERTAIN");
      // Capture the current ordinary history if open, then explicitly
      // dismiss it before searching another company. A history popup
      // that does not respond to Escape blocks rather than intercepting
      // a subsequent card/search click. No guessed close selector.
      origin();
      const histories=visible(page.locator(UI.history));
      const openCount=await histories.count();
      need(openCount<=1,"HISTORY_AMBIGUOUS");
      if(openCount===1){
        const {entries}=await readHistory(page,row,uiTimeout);
        need(entries.length>0&&entries.every(x=>x.ready),"BASELINE_PENDING");
        lastHistory=entries;
        await page.keyboard.press("Escape");
        await histories.waitFor({state:"hidden",timeout:uiTimeout});
        origin();
        need(await histories.count()===0,"HISTORY_NOT_CLOSED");
      }
      const started=performance.now();card=await openVerifiedCard(row);prepared=null;
      const o=card?.owner;
      need(o?.verified===true&&sabyInn(o.inn)===row.inn&&sabyNameMatches(row.name,o.name)&&
        /^\d{9}$/.test(o.kpp||"")&&card.root&&typeof card.verifyOwner==="function","OWNER");
      await guard();emit("open_verified",started);return structuredClone(o);
    },
    async prepareExport(owner,request){
      need(!active&&!poisoned&&card&&sameOwner(owner,card.owner)&&matchesSabyExportRequest(request),"PREPARE");
      need(lastHistory!==null||(first&&allowFirstUnbaselinedSmoke===true),"BASELINE_UNAVAILABLE");
      await guard();
      need(await toasts().count()===0,"PREEXISTING_NOTIFICATION");
      const started=performance.now();
      const onDiagnostic=e=>onEvent({...e,elapsed_ms:Math.round(performance.now()-started)});
      const dialog=await openSabyExportDialog({page,card:card.root,verifyOwner:card.verifyOwner,timeout:uiTimeout,onDiagnostic});
      const selection=await configureSabyExportDialog({dialog,verifyOwner:card.verifyOwner,timeout:uiTimeout,onDiagnostic});
      prepared={dialog,selection};emit("prepare",started);return structuredClone(selection);
    },
    async submit(ticket,request){
      need(!active&&!poisoned&&prepared&&ticket?.state==="reserved"&&sameOwner(ticket.owner,card.owner)&&
        sameSabyExportSelection(ticket.selected_request,request)&&sameSabyExportSelection(prepared.selection,request),"SUBMIT");
      const {dialog}=prepared;
      // All of this occurs AFTER the pipeline's durable reservation.
      // Set poisoned before the click: any uncertain result forbids replay.
      await guard();
      const save=await one(dialog.locator(UI.save).filter({hasText:/^\s*Сохранить\s*$/u}),"SAVE",uiTimeout);
      need(await toasts().count()===0,"PREEXISTING_NOTIFICATION");
      need(sameSabyExportSelection(attestSabyExportDialog(await readSabyExportDialog(dialog)),request),"SELECTION_CHANGED");
      await guard();poisoned=true;prepared=null;
      const started=performance.now();
      await save.click({timeout:uiTimeout});
      const toast=await one(toasts(),"NEW_NOTIFICATION",uiTimeout);
      const header=await one(toast.locator('.controls-Header__caption[title="Выгрузка: Экспорт сведений по контрагенту"]'),"NOTIFICATION_HEADER",uiTimeout);
      origin();await header.click({timeout:uiTimeout});
      const until=Date.now()+receiptTimeout;
      let key=null;
      while(Date.now()<until){
        origin();
        const {entries}=await readHistory(page,ticket.owner,uiTimeout);
        if(!key){
          key=selectSabySerialPending(lastHistory,entries,{allowNoBaseline:first&&allowFirstUnbaselinedSmoke});
          // An already-ready unknown row is never accepted as a fresh receipt.
          // Wait for grid hydration only; do not send another Save.
        }else{
          const state=inspectSabySerialReady(entries,key);
          need(state!=="ambiguous","RECEIPT_OR_OWNER_AMBIGUOUS");
          if(state==="ready"){
            active={id:ticket.id,key,owner:structuredClone(ticket.owner)};
            lastHistory=entries;first=false;poisoned=false;
            emit("save_to_ready",started);
            return {status:"submitted",receipt_key:key,selected_request:structuredClone(request)};
          }
        }
        await sleep(100);
      }
      throw Error("SABY_EXPORT_SERIAL_RECEIPT_TIMEOUT");
    },
    async poll(ticket){
      expectTicket(ticket);origin();
      const {entries}=await readHistory(page,ticket.owner,uiTimeout);
      need(inspectSabySerialReady(entries,active.key)==="ready","READY_CHANGED");
      return {status:"ready",receipt_key:active.key};
    },
    async download(ticket){
      expectTicket(ticket);origin();poisoned=true;
      const started=performance.now(),h=await readHistory(page,ticket.owner,uiTimeout);
      need(inspectSabySerialReady(h.entries,active.key)==="ready","READY_CHANGED");
      const rows=h.raw.filter(r=>r.title===TITLE&&hash(r.key)===active.key&&r.ready&&r.downloads===1&&matchSabyExportDocumentOwner(r.report,ticket.owner));
      need(rows.length===1,"DOWNLOAD_ROW");
      // Bind the locator itself to the key, not even a checked nth()
      // index: the virtualized grid may reorder during Playwright's
      // actionability wait. CSS.escape is a local browser built-in,
      // not code from Saby. Raw keys are never emitted or persisted.
      const rawKey=rows[0].key;
      need(!/[\u0000-\u001f\u007f]/u.test(rawKey),"DOWNLOAD_KEY");
      const escaped=await page.evaluate(key=>CSS.escape(key),rawKey);
      need(typeof escaped==="string"&&escaped.length>0&&escaped.length<=1500,"DOWNLOAD_KEY");
      const row=h.history.locator(UI.row+"[item-key="+escaped+"]");
      need(await row.count()===1,"DOWNLOAD_ROW");
      const button=await one(row.locator(UI.download).filter({hasText:/^\s*Скачать\s*$/u}),"DOWNLOAD_BUTTON",uiTimeout);
      need(await row.getAttribute("item-key")===rows[0].key,"DOWNLOAD_ROW_CHANGED");
      const final=await readHistory(page,ticket.owner,uiTimeout);
      need(inspectSabySerialReady(final.entries,active.key)==="ready"&&await row.getAttribute("item-key")===rows[0].key,"READY_CHANGED");
      const received=[];
      const listener=d=>received.push(d);
      page.on("download",listener);
      let bytes;
      try{
        const event=page.waitForEvent("download",{timeout:downloadTimeout});
        // Consume a possible rejection even if click itself throws.
        event.catch(()=>{});
        const [download]=await Promise.all([event,button.click({timeout:uiTimeout})]);
        bytes=await downloadBytes(download,ticket.owner,downloadTimeout);
        need(received.length===1&&received[0]===download,"MULTIPLE_DOWNLOADS");
      }finally{
        page.off("download",listener);
        for(const d of received.slice(1)){
          await deadline(Promise.resolve().then(()=>d.cancel()),2000,"CANCEL_TIMEOUT").catch(()=>{});
          await deadline(Promise.resolve().then(()=>d.delete()),2000,"DELETE_TIMEOUT").catch(()=>{});
        }
      }
      const key=active.key;active=null;card=null;poisoned=false;emit("download",started);
      return {receipt_key:key,bytes};
    }
  };
  // Preserve the pipeline's existing stop/replay rules. Diagnostic events
  // distinguish failures without copying browser errors, selectors, URLs,
  // raw keys or company/contact text into the operator log.
  for(const name of ["openVerified","prepareExport","submit","poll","download"]){
    const operation=adapter[name];
    adapter[name]=async(...args)=>{
      const started=performance.now();
      try{return await operation(...args);}
      catch(error){
        onEvent({stage:name+"_failed",reason:safeSabyExportError(error),
          elapsed_ms:Math.round(performance.now()-started)});
        throw error;
      }
    };
  }
  return adapter;
}
