import {channel} from "node:diagnostics_channel";
const trace=channel("regionalresearch.saby.test");
import {recoveredSabyOwner,sameSabyNativeDocumentName} from "./sabyNativeRegisteredNames.js";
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
import {stableSabyConcurrentWindow,selectSabyConcurrentReceipt} from "./sabyConcurrentReceipt.js";
import {collectRyazanLegacyReady,validRyazanLegacyIntent} from "./sabyLegacyReceiptRecovery.js";
import {selectSabySerialPending,stableSabySerialReadyWindow,selectSabySerialFastReady,validReadyWindow,
  validSabyUnknownIntent,validSabyReceiptNotice,validateSabyDurableReceiptProof,collectSabyUnknownReady} from "./sabySerialReceiptProof.js";
export {selectSabySerialPending,stableSabySerialReadyWindow,selectSabySerialFastReady} from "./sabySerialReceiptProof.js";
import {observeSabyDownloadNetwork,inspectChromiumDownload,classifySabyDownloadFailure,observeSabyTransferLifecycle}
  from "./sabyExportTransferDiagnostics.js";
export {classifySabyDownloadFailure} from "./sabyExportTransferDiagnostics.js";
// The workbook parser alone validates ZIP structure after a completed
// transfer. An invalid archive is a terminal parse failure, not evidence
// that Save needs to be retried.

const TITLE="Выгрузка: Экспорт сведений по контрагенту";
const HEADER='.controls-Header__caption[title="Выгрузка: Экспорт сведений по контрагенту"]';
const CLOSE='[data-qa="controls-stack-Button__close"][title="Закрыть"]';
const HISTORY_CLOSE='[data-qa="controls-StackTemplate__rightPanel"] '+CLOSE;
const MAX_FILE=32*1024*1024;
const hash=value=>createHash("sha256").update("saby-export-history-v1\0"+value).digest("hex");
const need=(ok,code)=>{if(!ok)throw Error("SABY_EXPORT_SERIAL_"+code);};
const visible=l=>l.filter({visible:true});
const sameOwner=(a,b)=>a?.inn===b?.inn&&a?.kpp===b?.kpp&&
  a?.source_url===b?.source_url&&sabyNameMatches(a?.name,b?.name);
const norm=v=>String(v??"").replace(/\s+/gu," ").trim();

// A Wasaby history/notification can remount between the completed
// reconciliation and the immediate quiet check. Only for a known
// terminal receipt on the original verified card, allow one bounded
// repeat of the SAME strict reconciliation. No pending notification
// is dismissed and no Save, download, navigation or new receipt occurs.
export async function settleSabyCompletedUi({reconcile,quiet,sameRoute,wait=sleep,onEvent=()=>{}}={}){
  need([reconcile,quiet,sameRoute,wait,onEvent].every(f=>typeof f==="function"),"INLINE_CONFIG");
  await reconcile();
  if(await quiet())return true;
  need(sameRoute()===true,"INLINE_HISTORY");
  onEvent({stage:"stage12_completed_ui_recheck"});
  await wait(150);
  need(sameRoute()===true,"INLINE_HISTORY");
  if(await quiet())return true;
  await reconcile();
  need(sameRoute()===true&&await quiet(),"INLINE_HISTORY");
  return true;
}

// The actual reduced XLSX filenames contain an explicit name and INN.
// Ready-row text is still subject to live acceptance: an unknown caption
// format is not guessed, and a filename alone never establishes freshness.
export function matchSabyExportDocumentOwner(text,owner){
  return sabyDocumentOwnerStatus(text,owner)==="matched";
}
export function sabyDocumentOwnerStatus(text,owner){
  const value=norm(text);
  if(!value||value.length>2400||!/^\d{10}$/.test(owner?.inn||""))return "document_invalid";
  const found=[...value.matchAll(/Сведения по контрагенту\s+(.{1,300}?)\s*\(ИНН\s*:?\s*(\d{10})\)/giu)];
  if(!found.length)return "document_caption_missing";
  if(found.some(m=>m[2]!==owner.inn))return "document_inn_mismatch";
  return found.every(m=>sameSabyNativeDocumentName(owner,m[1]))?"matched":"document_name_mismatch";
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

// Keep the classification separate from the public pending/ready gate.
// Only fixed codes and counts may leave the history reader.
export function sabyReceiptStatus(rows,key,allowedPendingKeys=[]){
  if(!Array.isArray(rows)||!Array.isArray(allowedPendingKeys))return "invalid_history";
  const matches=rows.filter(r=>r.receipt_key===key);
  if(matches.length>1)return "duplicate_key";
  if(rows.some(r=>r.receipt_key!==key&&r.pending&&!allowedPendingKeys.includes(r.receipt_key)))
    return "foreign_pending";
  if(!matches.length)return "missing_key";
  const r=matches[0];
  if(r.pending===true&&r.ready===false)return "pending";
  if(r.ready!==true||r.pending!==false)return "invalid_status";
  return r.owner_matched===true?"ready":"document_owner_unverified";
}
export function inspectSabySerialReady(rows,key,allowedPendingKeys=[]){
  const reason=sabyReceiptStatus(rows,key,allowedPendingKeys);
  return reason==="ready"||reason==="pending"?reason:"ambiguous";
}

// Wait only for the already durably recorded, exact pending key. The
// callback may read already mounted own-card facts once; it is not an
// export or navigation operation. A missing, foreign, or second pending
// receipt fails closed instead of being treated as an ordinary wait.
export async function inspectSabyDurablePendingReceipt({ticket,generation,read,
  observe=null,allowedPendingKeys=[],allowLateReady=false,now=()=>performance.now(),
  verifyRemount=null,wait=sleep,onDiagnostic=()=>{}}={}){
  need(ticket?.state==="submitted"&&/^[a-f0-9]{64}$/.test(ticket.receipt_key||"")&&
    generation?.key===ticket.receipt_key&&Number.isFinite(generation.deadline)&&
    typeof generation.observed==="boolean"&&typeof read==="function"&&
    (observe===null||typeof observe==="function"),"DURABLE_PENDING_CONFIG");
  need(allowLateReady||now()<generation.deadline,"RECEIPT_TIMEOUT");
  const key=ticket.receipt_key;
  let rows=await read(),status=sabyReceiptStatus(rows,key,allowedPendingKeys);
  const diag=()=>onDiagnostic({stage:"durable_receipt_state",reason:status,visible_exports:rows.length,
    pending:rows.filter(r=>r.pending).length,exact_visible:rows.some(r=>r.receipt_key===key)});
  if(status!=="pending"&&status!=="ready")diag();
  // A virtual grid may drop exactly the target while replacing the pending
  // row. Re-read only an otherwise unchanged subset of that handoff, once
  // per generation, with no peers. Require two positive samples and never
  // turn a disappearance, unknown key or contradictory owner into a wait.
  if(status==="missing_key"&&verifyRemount&&!generation.remountChecked&&
    !allowedPendingKeys.length&&generation.handoff?.some(r=>r.receipt_key===key&&r.pending)){
    generation.remountChecked=true;
    const known=new Set(generation.handoff.map(r=>r.receipt_key));
    const continuous=()=>rows.every(r=>known.has(r.receipt_key))&&rows.length>0&&
      new Set(rows.map(r=>r.receipt_key)).size===rows.length;
    let previous=null,stable=false;
    for(let n=0;n<3&&continuous()&&now()+200<generation.deadline;n++){
      await wait(200);
      need(await verifyRemount()===true,"PENDING_CARD_CHANGED");
      need(now()<generation.deadline,"RECEIPT_TIMEOUT");
      rows=await read();status=sabyReceiptStatus(rows,key);diag();
      if(!continuous()||now()>=generation.deadline||!["pending","ready","missing_key"].includes(status))break;
      if(status==="missing_key"){if(previous)break;continue;}
      if(previous===status){stable=true;break;}
      if(previous==="ready")break;
      previous=status;
    }
    need(stable&&await verifyRemount()===true,"RECEIPT_OR_OWNER_AMBIGUOUS");
  }
  need(status==="ready"||status==="pending","RECEIPT_OR_OWNER_AMBIGUOUS");
  // Local work may have outlasted the poll deadline. An exact READY
  // observation remains useful; never extend waiting for a pending key.
  need(now()<generation.deadline||allowLateReady&&status==="ready","RECEIPT_TIMEOUT");
  if(status==="pending"&&!generation.observed){
    generation.observed=true;
    if(observe)await observe();
    need(now()<generation.deadline,"RECEIPT_TIMEOUT");
  }
  return {status,rows};
}

// Keep every observed old receipt across virtualized history snapshots.
// An incomplete old row cannot become "cleared" merely by disappearing
// from the viewport. Only a positive READY observation clears that key.
// The optional previous completed baseline is also retained.
export function mergeSabySerialBaseline(previous,current){
  need(Array.isArray(previous)&&Array.isArray(current)&&previous.length<=1000&&current.length<=250,"BASELINE_SIZE");
  const valid=r=>/^[a-f0-9]{64}$/.test(r?.receipt_key||"")&&
    ((r.ready===true&&r.pending===false)||(r.ready===false&&r.pending===true));
  need(previous.every(valid)&&current.every(valid),"BASELINE_STATUS");
  const map=new Map(previous.map(r=>[r.receipt_key,r]));
  need(map.size===previous.length&&new Set(current.map(r=>r.receipt_key)).size===current.length,"BASELINE_DUPLICATE");
  if(previous.length&&current.length)
    need(current.some(r=>map.has(r.receipt_key)),"BASELINE_DISCONTINUITY");
  for(const row of current){
    const old=map.get(row.receipt_key);
    need(!(old?.ready===true&&row.pending===true),"BASELINE_REGRESSION");
    map.set(row.receipt_key,{...row,owner_matched:false});
  }
  need(map.size<=1000,"BASELINE_SIZE");
  return [...map.values()];
}
export function readySabySerialBaseline(entries,current){
  return Array.isArray(entries)&&entries.length>0&&Array.isArray(current)&&current.length>0&&
    entries.every(r=>r.ready===true&&r.pending===false)&&current.every(r=>r.ready===true&&r.pending===false)&&
    current.every(r=>entries.some(x=>x.receipt_key===r.receipt_key));
}
export function canReuseSabyCompletedHistory(previous,snapshots,key){
  if(!Array.isArray(previous)||!previous.length||!Array.isArray(snapshots)||snapshots.length<2||
    !/^[a-f0-9]{64}$/.test(key||"")||!previous.some(r=>r.receipt_key===key&&r.ready===true&&!r.pending)||
    previous.some(r=>!r.ready||r.pending))return false;
  const known=new Set(previous.map(r=>r.receipt_key));
  if(!snapshots.every(rows=>Array.isArray(rows)&&rows.every(r=>known.has(r.receipt_key)&&r.ready===true&&!r.pending)))return false;
  return snapshots.slice(-2).every(rows=>inspectSabySerialReady(rows,key)==="ready");
}
// After a session rebuild the UI may restore old exports after the first
// card check. Reconcile outside the dialog, using the existing history proof.
export async function settleRestoredExport({quiet,guard,hasPeer,reconcile,emit,wait=sleep}){
  for(let poll=0;poll<=30;poll++){
    if(hasPeer())throw Error("SABY_EXPORT_SERIAL_PARALLEL_UI_BUSY");
    if(!await quiet()){
      await guard();
      if(hasPeer())throw Error("SABY_EXPORT_SERIAL_PARALLEL_UI_BUSY");
      emit({stage:"restored_export_seen",poll});
      await reconcile();
      await guard();
      if(hasPeer()||!await quiet())throw Error("SABY_EXPORT_SERIAL_PREEXISTING_NOTIFICATION");
      return;
    }
    if(poll<30)await wait(500);
  }
  emit({stage:"restored_export_quiet"});
}
export async function closeUnsubmittedSabyExportDialog({page,dialog,timeout}){
  const dialogs=visible(page.locator(UI.dialog));
  need(await dialogs.count()===1,"LATE_DIALOG_AMBIGUOUS");
  const close=visible(dialog.locator('[data-qa="controls-stack-Button__close"][title="Закрыть"]'));
  need(await close.count()===1,"LATE_DIALOG_CLOSE_AMBIGUOUS");
  await close.click({timeout});
  await dialogs.waitFor({state:"hidden",timeout});
}
export function classifySabyExportNotice(evidence){
  if(evidence?.header_count!==1||evidence?.success===evidence?.secondary||
    typeof evidence?.ready_message!=="boolean")return "unknown";
  if(evidence.success===true&&evidence.ready_message===true)return "ready";
  if(evidence.secondary===true&&evidence.ready_message===false)return "pending";
  return "unknown";
}

// The reconciler is independently testable with a read-only history
// driver. No Save/Download operation is exposed to it. Require two
// consecutive nonempty ready snapshots and never forget an old pending
// key when the virtualized viewport changes.
export async function collectSabySerialBaseline({read,previous=[],timeout=12000,wait=sleep,onDiagnostic=()=>{}}={}){
  need(typeof read==="function"&&typeof wait==="function"&&typeof onDiagnostic==="function"&&
    Number.isInteger(timeout)&&timeout>=100&&timeout<=90000,"BASELINE_CONFIG");
  let known=previous,streak=0,reads=0;
  const until=Date.now()+timeout;
  do{
    const rows=await read();
    known=mergeSabySerialBaseline(known,rows);
    const ready=readySabySerialBaseline(known,rows);
    streak=ready?streak+1:0;
    onDiagnostic({stage:"baseline_state",visible_exports:rows.length,
      known_exports:known.length,pending:known.filter(r=>r.pending).length,
      ready:known.filter(r=>r.ready).length,stable:streak>=2});
    if(streak>=2)return known;
    if(++reads>=120||Date.now()>=until)break;
    await wait(250);
  }while(Date.now()<until);
  throw Error("SABY_EXPORT_SERIAL_BASELINE_UNRESOLVED");
}

// Recovery is independent of report generation: a persisted exact
// receipt may already be ready while opening the history is slow.
// Do not spend the old 15s generation/notification budget on navigation
// and then discard a positive first sample. Two fresh, consecutive
// exact owner-matched READY reads and the full known pending baseline
// remain mandatory. No download or Save is exposed to this helper.
export async function collectSabyRecoveryReady({key,read,timeout=60000,
  now=()=>performance.now(),wait=sleep,onDiagnostic=()=>{}}={}){
  need(/^[a-f0-9]{64}$/.test(key||"")&&typeof read==="function"&&
    typeof now==="function"&&typeof wait==="function"&&typeof onDiagnostic==="function"&&
    Number.isInteger(timeout)&&timeout>=1000&&timeout<=90000,"RECOVERY_CONFIG");
  const until=now()+timeout;
  let known=[],streak=0;
  for(let n=0;n<240;n++){
    if(now()>=until)break;
    const entries=await read();
    need(Array.isArray(entries),"RECOVERY_HISTORY_STATE");
    if(entries.length)known=mergeSabySerialBaseline(known,entries);
    const reason=sabyReceiptStatus(entries,key);
    const exact=reason==="ready"&&readySabySerialBaseline(known,entries);
    streak=exact?streak+1:0;
    onDiagnostic({stage:"recovery_history_state",reason:reason==="ready"&&!exact?"baseline_pending":reason,visible_exports:entries.length,exact_ready:exact,
      pending:known.filter(r=>r.pending).length,consecutive_ready:streak,
      remaining_ms:Math.max(0,Math.round(until-now()))});
    // A read already in flight is allowed to finish, never start another
    // after the bounded recovery window. Exact checks are not weakened.
    if(streak>=2)return known;
    if(now()>=until)break;
    await wait(250);
  }
  throw Error("SABY_EXPORT_SERIAL_RECOVERY_RECEIPT_UNAVAILABLE");
}

async function one(locator,code,timeout){
  const matches=visible(locator);
  try{await matches.first().waitFor({state:"visible",timeout});}
  catch(error){
    if(error?.name==="TimeoutError")throw Error("SABY_EXPORT_SERIAL_"+code+"_WAIT_TIMEOUT");
    throw error;
  }
  need(await matches.count()===1,code+"_AMBIGUOUS");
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
async function readHistory(page,owner,timeout,checkKey=null,onEvent=null){
  const raw=await rawHistory(page,timeout);
  const entries=projectSabySerialHistory(raw.rows,owner);
  if(checkKey&&onEvent){
    const row=raw.rows.find(r=>r.title===TITLE&&r.ready&&hash(r.key)===checkKey);
    if(row){
      const reason=sabyDocumentOwnerStatus(row.report,owner);
      if(reason!=="matched")onEvent({stage:"receipt_document_check",reason});
      need(reason!=="document_inn_mismatch","RECEIPT_OR_OWNER_AMBIGUOUS");
    }
  }
  return {history:raw.history,raw:raw.rows,entries};
}
const deadline=async (promise,ms,code)=>{
  let timer;
  try{return await Promise.race([promise,new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(Error("SABY_EXPORT_SERIAL_"+code)),ms);
  })]);}finally{clearTimeout(timer);}
};

// Playwright usually reports only "canceled" for an interrupted Chromium
// download. Preserve a safe diagnostic category, not an arbitrary message.
// No browser restrictions are changed and no network request is replayed.
// Distinguish transfer, path, filesystem and parsing failures without
// emitting an external URL, filename, raw Playwright error or file data.
export async function readSabyDownloadBytes(download,owner,timeout,{onDiagnostic=()=>{},openFile=open,onTransferFailure=async()=>{}}={}){
  let handle,phase="filename",completed=false;
  const mark=(next,fields={})=>{
    phase=next;onDiagnostic({stage:"download_detail",phase,...fields});
  };
  try{
    need(matchSabyExportFilename(download.suggestedFilename(),owner),"DOWNLOAD_FILENAME");
    mark("transfer");
    const failure=await deadline(download.failure(),timeout,"DOWNLOAD_TIMEOUT");
    if(failure!==null){
      onDiagnostic({stage:"download_transfer_status",status:classifySabyDownloadFailure(failure)});
      // Inspect current browser state before cancel/delete cleanup.
      try{await onTransferFailure(download);}catch{/* Keep the original failure. */}
    }
    need(failure===null,"DOWNLOAD_TRANSFER_FAILED");completed=true;
    mark("path");
    const file=await deadline(download.path(),timeout,"DOWNLOAD_TIMEOUT");
    need(typeof file==="string"&&file,"DOWNLOAD_PATH");
    mark("open");
    handle=await openFile(file,"r");
    const stat=await handle.stat();
    need(stat.isFile()&&Number.isSafeInteger(stat.size)&&stat.size>=0&&stat.size<=MAX_FILE,"DOWNLOAD_SIZE");
    mark("read",{bytes:stat.size});
    const buffer=Buffer.alloc(stat.size);
    let offset=0;
    while(offset<buffer.length){
      const r=await handle.read(buffer,offset,buffer.length-offset,offset);
      need(r.bytesRead>0,"DOWNLOAD_SHORT");offset+=r.bytesRead;
    }
    const extra=await handle.read(Buffer.alloc(1),0,1,offset);
    need(extra.bytesRead===0&&(await handle.stat()).size===buffer.length,"DOWNLOAD_CHANGED");
    // A completed, bounded byte buffer (even a broken ZIP) is returned to
    // the strict XLSX parser. Do not waive any workbook validation.
    mark("bytes_ready",{bytes:buffer.length});
    return buffer;
  }catch(error){
    const reason=safeSabyExportError(error);
    const safe=reason==="REDACTED_FAILURE"?
      "SABY_EXPORT_SERIAL_DOWNLOAD_"+phase.toUpperCase()+"_FAILED":reason;
    onDiagnostic({stage:"download_detail_failed",phase,reason:safe});
    throw Error(safe);
  }finally{
    await handle?.close().catch(()=>{});
    if(!completed)await deadline(Promise.resolve().then(()=>download.cancel()),2000,"CANCEL_TIMEOUT").catch(()=>{});
    await deadline(Promise.resolve().then(()=>download.delete()),2000,"DELETE_TIMEOUT").catch(()=>{});
  }
}

export function canRecoverSabyAcknowledgedDownload(ticket){
  return ["submitted","ready","uncertain"].includes(ticket?.state)&&
    /^[a-f0-9]{64}$/.test(ticket.receipt_key||"")&&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(ticket.id||"")&&
    /^\d{10}$/.test(ticket.owner?.inn||"")&&/^\d{9}$/.test(ticket.owner?.kpp||"")&&
    isSabyProfileUrl(ticket.owner.source_url)&&Boolean(ticket.owner.name);
}
export function canRecoverSabyDownload(ticket){
  return ticket?.state==="uncertain"&&ticket.reason==="download_failed"&&canRecoverSabyAcknowledgedDownload(ticket);
}

// openVerifiedCard must provide the freshly verified own card root,
// legal identity and read-only re-verifier. This function owns all
// subsequent ordinary export clicks. It never works on a shared session.
export function createSabySerialExportAdapter({page,openVerifiedCard,exclusiveSession=false,
  allowFirstUnbaselinedSmoke=false,excludedReceiptKeys=[],uiTimeout=6000,receiptTimeout=45000,downloadTimeout=45000,
  resetCardUi=null,retainCompletedCard=false,observePending=null,durablePending=false,takePrefetchedCard=null,
  persistReceiptIntent=null,persistFastReadyProof=null,persistReceiptNotice=null,persistPendingProof=null,
  onEvent=()=>{},parallel=null}={}){
  need(page&&typeof openVerifiedCard==="function"&&exclusiveSession===true&&typeof onEvent==="function"&&
    [uiTimeout,receiptTimeout,downloadTimeout].every(n=>Number.isInteger(n)&&n>=1000&&n<=90000)&&
    Array.isArray(excludedReceiptKeys)&&excludedReceiptKeys.length<=10000&&
    excludedReceiptKeys.every(k=>/^[a-f0-9]{64}$/.test(k||""))&&
    (resetCardUi===null||typeof resetCardUi==="function")&&typeof retainCompletedCard==="boolean"&&
    (observePending===null||retainCompletedCard&&typeof observePending==="function")&&
    typeof durablePending==="boolean"&&(!durablePending||retainCompletedCard)&&
    (takePrefetchedCard===null||durablePending&&retainCompletedCard&&typeof takePrefetchedCard==="function")&&
    (persistReceiptIntent===null&&persistFastReadyProof===null||durablePending&&
      typeof persistReceiptIntent==="function"&&typeof persistFastReadyProof==="function")&&
    (persistReceiptNotice===null||durablePending&&typeof persistReceiptIntent==="function"&&typeof persistReceiptNotice==="function")&&
    (persistPendingProof===null||durablePending&&typeof persistReceiptIntent==="function"&&typeof persistPendingProof==="function")&&
    (parallel===null||durablePending&&retainCompletedCard&&typeof persistReceiptIntent==="function"&&
      typeof persistFastReadyProof==="function"&&typeof parallel.otherKeys==="function"&&typeof parallel.peerWindow==="function"),"CONFIG");
  const browserContext=takePrefetchedCard?page.context():null;
  const excludedKeys=[...new Set(excludedReceiptKeys)];
  let card=null,prepared=null,active=null,lastHistory=null,lastWindow=null,first=true,poisoned=false,completedCard=null;
  const emit=(stage,started)=>onEvent({stage,elapsed_ms:Math.round(performance.now()-started)});
  const origin=()=>need(isSabyProfileUrl(page.url()),"ORIGIN");
  // Detect even an unfamiliar matching notification without title; the
  // exact observed header is required for interaction, not detection.
  const toasts=()=>visible(page.locator(UI.toast).filter({has:page.locator(".controls-Header__caption").filter({hasText:/^\s*Выгрузка: Экспорт сведений по контрагенту\s*$/u})}));
  const histories=()=>visible(page.locator(UI.history));
  const noticeEvidence=async(owner=null)=>{
    const observations=await toasts().evaluateAll((els,header)=>{
      const show=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);
        return r.width>0&&r.height>0&&s.display!=="none"&&!["hidden","collapse"].includes(s.visibility)&&s.opacity!=="0";};
      const text=e=>String(e?.textContent||"").replace(/\s+/gu," ").trim();
      return els.map(el=>{
        const reports=[...el.querySelectorAll("span,div")].filter(e=>show(e)&&
          /^Сформирована печатная форма /u.test(text(e))&&/Сведения по контрагенту/u.test(text(e)))
          .map(text).sort((a,b)=>a.length-b.length);
        return {
        report:reports[0]||"",
        header_count:[...el.querySelectorAll(header)].filter(e=>show(e)&&text(e)==="Выгрузка: Экспорт сведений по контрагенту").length,
        success:el.classList.contains("controls-Notification__success"),
        secondary:el.classList.contains("controls-Notification__secondary"),
        ready_message:reports.length>0
      };});
    },HEADER);
    // Raw document text never leaves this local adapter or reaches logs.
    return observations.map(({report,...e})=>({...e,owner_matched:!!owner&&matchSabyExportDocumentOwner(report,owner)}));
  };
  const captureAndCloseHistory=async(owner,onDiagnostic,completedKey=null)=>{
    origin();
    const history=await one(page.locator(UI.history),"BASELINE_HISTORY",uiTimeout);
    const previous=lastHistory||[],snapshots=[];
    lastHistory=await collectSabySerialBaseline({
      previous,timeout:Math.min(receiptTimeout,20000),onDiagnostic,
      read:async()=>{origin();const entries=(await readHistory(page,owner,uiTimeout)).entries;
        snapshots.push(entries);return entries;}
    });
    const close=await one(history.locator(HISTORY_CLOSE),"HISTORY_CLOSE",uiTimeout);
    origin();await close.click({timeout:uiTimeout});
    await histories().waitFor({state:"hidden",timeout:uiTimeout});
    origin();need(await histories().count()===0,"HISTORY_NOT_CLOSED");
    lastWindow=stableSabySerialReadyWindow(snapshots);
    if(lastWindow&&parallel?.publishBaseline)parallel.publishBaseline(lastWindow);
    onDiagnostic({stage:"baseline_history_closed",known_exports:lastHistory.length});
    const complete=Boolean(completedKey&&canReuseSabyCompletedHistory(previous,snapshots,completedKey));
    if(complete&&lastWindow&&parallel?.publishCompletion)
      parallel.publishCompletion({receipt_key:completedKey,owner:structuredClone(owner),window:structuredClone(lastWindow)});
    return complete;
  };
  // PREEXISTING_NOTIFICATION is not a new export. Use its observed header
  // to establish the old history BEFORE Save. Do not treat it as a new
  // receipt or close a still-running job. Only dismiss a positively
  // completed notification using the exact observed local Close control.
  const reconcileOldNotifications=async(owner,onDiagnostic,completedKey=null)=>{
    origin();
    const hcount=await histories().count();
    need(hcount<=1,"HISTORY_AMBIGUOUS");
    const reuse=hcount===1?await captureAndCloseHistory(owner,onDiagnostic,completedKey):false;
    // Only a recent exact terminal receipt from this exclusive context
    // can authorize skipping the redundant peer history read. Never
    // close a pending notice or infer a new receipt from this proof.
    const shared=!reuse&&hcount===0&&!otherKeys().length?parallel?.readCompletedNoticeProof?.():null;
    const peer=shared&&validReadyWindow(shared.window)&&shared.window.some(r=>r.receipt_key===shared.receipt_key)?shared:null;
    let initial=await noticeEvidence(peer?.owner??null);
    onDiagnostic({stage:"old_notifications",count:initial.length,
      states:initial.slice(0,8).map(classifySabyExportNotice),baseline_known:lastHistory!==null});
    if(initial.length===0)return;
    need(initial.length===1,"OLD_NOTIFICATION_AMBIGUOUS");
    need(classifySabyExportNotice(initial[0])!=="unknown","OLD_NOTIFICATION_STATE_UNKNOWN");
    // The just-closed history was positively reconciled with the exact
    // completed receipt twice, in the same exclusive session. Wait
    // briefly for its stale pending toast to become positively ready.
    // Unknown, ambiguous, or still-pending notices use the original
    // history path; no pending notification is ever dismissed.
    if((reuse||peer)&&classifySabyExportNotice(initial[0])==="pending"){
      for(let n=0;n<2;n++){
        await sleep(250);origin();
        initial=await noticeEvidence(peer?.owner??null);
        need(initial.length<=1,"OLD_NOTIFICATION_AMBIGUOUS");
        if(initial.length===0)return;
        need(classifySabyExportNotice(initial[0])!=="unknown","OLD_NOTIFICATION_STATE_UNKNOWN");
        if(classifySabyExportNotice(initial[0])==="ready")break;
      }
    }
    const peerReuse=Boolean(peer&&classifySabyExportNotice(initial[0])==="ready"&&initial[0].owner_matched===true&&
      await histories().count()===0);
    if(peerReuse){
      lastHistory=mergeSabySerialBaseline(lastHistory||[],peer.window);
      lastWindow=structuredClone(peer.window);
      onDiagnostic({stage:"peer_baseline_history_reused",known_exports:lastHistory.length,exact_completed_receipt:true});
    }else if(reuse&&classifySabyExportNotice(initial[0])==="ready"&&await histories().count()===0){
      onDiagnostic({stage:"baseline_history_reused",known_exports:lastHistory.length,exact_completed_receipt:true});
    }else{
      const toast=await one(toasts(),"OLD_NOTIFICATION",uiTimeout);
      const header=await one(toast.locator(HEADER),"OLD_NOTIFICATION_HEADER",uiTimeout);
      origin();await header.click({timeout:uiTimeout});
      await captureAndCloseHistory(owner,onDiagnostic);
    }
    // Opening history usually removes the toast naturally. If it stays,
    // a pending/unknown toast must not be closed. Re-read state and wait
    // for a completed state within a bounded quiet window.
    const until=Date.now()+Math.min(receiptTimeout,15000);
    let zero=0,closed=false;
    do{
      origin();
      const notices=await noticeEvidence();
      const states=notices.slice(0,8).map(classifySabyExportNotice);
      need(notices.length<=1,"OLD_NOTIFICATION_AMBIGUOUS");
      if(notices.length===0){
        if(++zero>=2){onDiagnostic({stage:"old_notifications_cleared",known_exports:lastHistory.length});return;}
      }else{
        zero=0;
        need(states[0]!=="unknown","OLD_NOTIFICATION_STATE_UNKNOWN");
        if(states[0]==="ready"&&!closed){
          const complete=toasts().and(page.locator(UI.toast+".controls-Notification__success"));
          const button=await one(complete.locator(CLOSE),"OLD_NOTIFICATION_CLOSE",uiTimeout);
          const again=await noticeEvidence(peerReuse?peer.owner:null);
          need(again.length===1&&classifySabyExportNotice(again[0])==="ready"&&(!peerReuse||again[0].owner_matched===true),"OLD_NOTIFICATION_CHANGED");
          origin();await button.click({timeout:uiTimeout});closed=true;
          onDiagnostic({stage:"old_notification_closed"});
        }
      }
      await sleep(250);
    }while(Date.now()<until);
    throw Error("SABY_EXPORT_SERIAL_OLD_NOTIFICATION_NOT_CLEARED");
  };
  const otherKeys=()=>parallel?parallel.otherKeys():[];
  const quiet=async()=>await toasts().count()===0&&await histories().count()===0;
  const guard=async()=>{origin();need(card&&await card.verifyOwner()===true,"OWNER_CHANGED");};
  const expectTicket=t=>need(active&&active.id===t?.id&&active.key===t.receipt_key&&sameOwner(active.owner,t.owner),"TICKET");
  // Shared read-only history opening path. No report controls or Save.
  const recoveryHistoryReader=(owner,diag,key=null)=>{
    let opened=false,noNoticeReported=false;
    return async()=>{
      origin();
      const count=await histories().count();
      need(count<=1,"RECOVERY_HISTORY_AMBIGUOUS");
      if(count===0){
        need(!opened,"RECOVERY_HISTORY_CLOSED");
        const notices=await noticeEvidence();
        need(notices.length<=1,"RECOVERY_NOTIFICATION_AMBIGUOUS");
        if(notices.length===0){
          if(!noNoticeReported)diag("recovery_no_notice");
          noNoticeReported=true;return [];
        }
        need(classifySabyExportNotice(notices[0])!=="unknown","RECOVERY_NOTIFICATION_STATE");
        const toast=await one(toasts(),"RECOVERY_NOTIFICATION",uiTimeout);
        const header=await one(toast.locator(HEADER),"RECOVERY_HEADER",uiTimeout);
        origin();await header.click({timeout:uiTimeout});opened=true;
        diag("recovery_history_open_requested");
        await one(histories(),"RECOVERY_HISTORY",uiTimeout);
      }
      opened=true;origin();
      return (await readHistory(page,owner,uiTimeout,key,onEvent)).entries;
    };
  };
  const adapter={
    maxPending:1,
    currentPage:()=>page,
    // The coordinator reads only the visible existing history of an
    // acknowledged peer. All UI actions are still serialized.
    async concurrentWindow(owner,keys){
      need(parallel&&active&&keys.includes(active.key)&&!poisoned,"PEER_SCOPE");
      const a=(await readHistory(page,owner,uiTimeout)).entries;
      await sleep(100);
      const b=(await readHistory(page,owner,uiTimeout)).entries;
      return stableSabyConcurrentWindow(a,b,keys);
    },
    async resetPreSubmit(row){
      need(!active&&!poisoned&&resetCardUi!==null,"RESET_UNAVAILABLE");
      origin();
      // Reconcile visible old notifications BEFORE navigating away.
      // No new Save is reachable here or in the caller's reset.
      await reconcileOldNotifications(row,onEvent);
      need(await toasts().count()===0&&await histories().count()===0,"RESET_NOT_QUIET");
      need(await resetCardUi(page)===true,"RESET_SESSION_UNVERIFIED");
      origin();
      await reconcileOldNotifications(row,onEvent);
      need(await toasts().count()===0&&await histories().count()===0&&
        await visible(page.locator(UI.dialog)).count()===0&&await visible(page.locator(UI.menu)).count()===0,
        "RESET_NOT_QUIET");
      card=null;prepared=null;
      onEvent({stage:"pre_submit_ui_reset",verified:true,new_save:false});
      return true;
    },
    async openVerified(row){
      need(!poisoned&&!active,"ACTIVE_OR_UNCERTAIN");
      completedCard=null;
      // Reconcile visible old history before navigation. The same check
      // runs again after verified-card hydration, since Saby can restore
      // a persistent notification only after the card opens.
      const prior=performance.now();
      if(otherKeys().length){
        need(await quiet(),"PARALLEL_UI_BUSY");
      }else await reconcileOldNotifications(row,e=>onEvent({...e,elapsed_ms:Math.round(performance.now()-prior)}));
      const started=performance.now();
      const prefetched=takePrefetchedCard?await takePrefetchedCard(row,page):null;
      if(prefetched){
        // No active or uncertain receipt can reach openVerified. The old
        // page has already reconciled its notifications. Only switch to
        // an independently verified card in this very browser context.
        need(prefetched.page&&prefetched.page!==page&&prefetched.page.context()===browserContext&&
          !prefetched.page.isClosed()&&prefetched.card?.root?.page()===prefetched.page,"PREFETCH_PAGE");
        page=prefetched.page;
        await page.bringToFront();origin();
        await reconcileOldNotifications(row,onEvent);
      }
      card=await openVerifiedCard(row,{page,prefetchedCard:prefetched?.card??null});prepared=null;
      const o=card?.owner;
      need(o?.verified===true&&sabyInn(o.inn)===row.inn&&sabyNameMatches(row.name,o.name)&&
        /^\d{9}$/.test(o.kpp||"")&&card.root&&typeof card.verifyOwner==="function","OWNER");
      await guard();emit("open_verified",started);return structuredClone(o);
    },
    // A card-only route consumes the verified, unsubmitted handoff.
    // It never opens a menu, reserves a receipt, or clicks Save.
    async takeUnsubmittedCard(owner,{disabledFleet=null}={}){
      // Only before reservation, for a fleet-only task with a positively
      // disabled fleet control. Discard the prepared Save capability
      // before closing the exact dialog. A failure goes to normal reset.
      if(disabledFleet){
        need(!poisoned&&!active&&!completedCard&&prepared&&!prepared.peers.length&&
          !otherKeys().length&&disabledFleet.fleet_unavailable===true&&
          sameOwner(card?.owner,owner)&&page.url()===owner.source_url&&
          await adapter.canSubmitPrepared(owner,disabledFleet),"DISABLED_FLEET_SCOPE");
        const {dialog}=prepared;
        prepared=null;
        await guard();
        need(page.url()===owner.source_url&&!otherKeys().length&&await quiet(),"DISABLED_FLEET_BUSY");
        await closeUnsubmittedSabyExportDialog({page,dialog,timeout:uiTimeout});
      }
      need(!poisoned&&!active&&!prepared&&!completedCard&&card&&sameOwner(card.owner,owner)&&
        page.url()===owner.source_url,"CARD_ONLY_SCOPE");
      await guard();
      need(page.url()===owner.source_url&&await toasts().count()===0&&await histories().count()===0&&
        await visible(page.locator(UI.dialog)).count()===0&&await visible(page.locator(UI.menu)).count()===0,
        "CARD_ONLY_NOT_QUIET");
      const current=card;card=null;return current;
    },
    // Explicit recovery of a previously acknowledged READY receipt.
    // No export dialog or Save action is reachable from this operation.
    // Across browser restarts we require the exact persisted hashed key
    // and owner; never substitute a newer same-company history entry.
    async recoverReady(ticket,{acknowledged=false}={}){
      need(!active&&!prepared&&!poisoned&&(acknowledged&&parallel?canRecoverSabyAcknowledgedDownload(ticket):canRecoverSabyDownload(ticket)),"RECOVERY_TICKET");
      const started=performance.now();
      const diag=(stage,fields={})=>onEvent({stage,elapsed_ms:Math.round(performance.now()-started),...fields});
      card=await openVerifiedCard({inn:ticket.owner.inn,name:ticket.owner.name},{recoveryTicket:ticket,page});
      need(card?.owner?.verified===true&&sameOwner(card.owner,ticket.owner),"RECOVERY_OWNER");
      await guard();
      // A fresh Saby-only proof may confirm an alternate caption. Bind it
      // to this download alone. Never overwrite an original registered pair.
      const {registered_alias,saby_display}=card.owner;
      const names=!ticket.owner.registered_alias&&!ticket.owner.saby_display&&
        (registered_alias||saby_display)&&card.owner.name===ticket.owner.name?
        {id:ticket.id,receipt_key:ticket.receipt_key,...(registered_alias?{registered_alias}:{}),
          ...(saby_display?{saby_display}:{})}:null;
      const documentOwner=recoveredSabyOwner(ticket,names);
      const known=await collectSabyRecoveryReady({
        key:ticket.receipt_key,timeout:Math.min(receiptTimeout,60000),
        onDiagnostic:({stage,...fields})=>diag(stage,fields),
        read:recoveryHistoryReader(documentOwner,diag,ticket.receipt_key)
      });
      await guard();
      need(page.url()===ticket.owner.source_url,"RECOVERY_ROUTE_CHANGED");
      active={id:ticket.id,key:ticket.receipt_key,owner:structuredClone(ticket.owner),recovered:true,documentOwner:structuredClone(documentOwner),names:structuredClone(names)};
      lastHistory=known;first=false;
      diag("recovery_exact_ready");
      return {status:"ready",receipt_key:ticket.receipt_key};
    },
    async recoverUnacknowledgedReady(ticket,{intent,notice}={}){
      need(!active&&!prepared&&!poisoned&&!otherKeys().length&&validSabyReceiptNotice(ticket,intent,notice),
        "UNKNOWN_RECOVERY_SCOPE");
      const started=performance.now(),diag=(stage,fields={})=>onEvent({stage,elapsed_ms:Math.round(performance.now()-started),...fields});
      card=await openVerifiedCard({inn:ticket.owner.inn,name:ticket.owner.name},{recoveryTicket:ticket,page});
      need(card?.owner?.verified===true&&sameOwner(card.owner,ticket.owner),"RECOVERY_OWNER");
      await guard();
      const proof=await collectSabyUnknownReady({ticket,intent,notice,timeout:Math.min(receiptTimeout,60000),
        read:recoveryHistoryReader(ticket.owner,diag),verifyOwner:async()=>{await guard();return true;},
        onDiagnostic:({stage,...fields})=>diag(stage,fields)});
      const key=proof.receipt_key;
      need(!excludedKeys.includes(key)&&!(parallel?.excludedKeys?.()||[]).includes(key),"UNKNOWN_RECOVERY_DUPLICATE");
      active={id:ticket.id,key,owner:structuredClone(ticket.owner)};
      lastHistory=mergeSabySerialBaseline(intent.known,proof.confirmed);first=false;excludedKeys.push(key);
      diag("unknown_recovery_exact_ready");
      // The store must durably persist/validate this proof before any
      // download can be authorized by a READY ledger ticket.
      return {status:"ready",receipt_key:key,proof};
    },
    // Explicit, one-incident history recovery. The journal's unclassified
    // notification is not converted into a fresh-notice attestation.
    // No menu, export dialog, or Save is reachable here.
    async recoverRyazanLegacyReady(ticket,{intent,journal}={}){
      need(!active&&!prepared&&!poisoned&&!otherKeys().length&&validRyazanLegacyIntent(ticket,intent),"LEGACY_RECOVERY_SCOPE");
      const started=performance.now(),diag=(stage,fields={})=>onEvent({stage,elapsed_ms:Math.round(performance.now()-started),...fields});
      card=await openVerifiedCard({inn:ticket.owner.inn,name:ticket.owner.name},{recoveryTicket:ticket,page});
      need(card?.owner?.verified===true&&sameOwner(card.owner,ticket.owner),"RECOVERY_OWNER");
      await guard();
      let opened=false;
      const proof=await collectRyazanLegacyReady({ticket,intent,journal,timeout:Math.min(receiptTimeout,90000),
        verifyOwner:async()=>{await guard();return true;},onEvent,
        read:async()=>{
          origin();const count=await histories().count();
          need(count<=1,"RECOVERY_HISTORY_AMBIGUOUS");
          if(!count){
            need(!opened,"RECOVERY_HISTORY_CLOSED");
            const notices=await noticeEvidence();
            need(notices.length<=1,"RECOVERY_NOTIFICATION_AMBIGUOUS");
            if(!notices.length)return [];
            need(classifySabyExportNotice(notices[0])!=="unknown","RECOVERY_NOTIFICATION_STATE");
            const toast=await one(toasts(),"RECOVERY_NOTIFICATION",uiTimeout);
            const header=await one(toast.locator(HEADER),"RECOVERY_HEADER",uiTimeout);
            origin();await header.click({timeout:uiTimeout});opened=true;
            diag("legacy_recovery_history_open_requested");
            await one(histories(),"RECOVERY_HISTORY",uiTimeout);
          }
          opened=true;origin();return (await readHistory(page,ticket.owner,uiTimeout)).entries;
        }});
      const key=proof.receipt_key;
      need(!excludedKeys.includes(key),"LEGACY_RECOVERY_DUPLICATE");
      active={id:ticket.id,key,owner:structuredClone(ticket.owner)};
      lastHistory=mergeSabySerialBaseline(intent.known,proof.confirmed);first=false;
      excludedKeys.push(key);diag("legacy_recovery_exact_ready");
      return {status:"ready",receipt_key:key,proof};
    },
    async prepareExport(owner,request){
      need(!active&&!poisoned&&card&&sameOwner(owner,card.owner)&&matchesSabyExportRequest(request),"PREPARE");
      await guard();
      const started=performance.now();
      const onDiagnostic=e=>onEvent({...e,elapsed_ms:Math.round(performance.now()-started)});
      const peers=otherKeys();
      let parallelBefore=null;
      if(peers.length){
        need(peers.length===1&&await quiet(),"PARALLEL_UI_BUSY");
        parallelBefore=await parallel.peerWindow(owner,peers);
        need(parallelBefore&&await quiet(),"PARALLEL_UI_BUSY");
      }else{
        const cold=first&&lastHistory===null;
        await reconcileOldNotifications(owner,onDiagnostic);
        if(cold&&lastHistory===null&&process.env.SABY_STAGE12_RESTORE_WAIT==="1"){
          await settleRestoredExport({quiet,guard,hasPeer:()=>otherKeys().length>0,
            reconcile:()=>reconcileOldNotifications(owner,onDiagnostic),emit:onDiagnostic});
        }
        const shared=parallel?.readBaseline?.();
        if(shared){
          lastHistory=mergeSabySerialBaseline(lastHistory||[],shared);
          need(lastHistory.every(r=>r.ready&&!r.pending),"BASELINE_UNAVAILABLE");
          lastWindow=structuredClone(shared);
        }
        need(lastHistory!==null||(first&&allowFirstUnbaselinedSmoke===true),"BASELINE_UNAVAILABLE");
      }
      await guard();
      need(await toasts().count()===0&&await histories().count()===0,"PREEXISTING_NOTIFICATION");
      for(let attempt=0;attempt<2;attempt++){
        const dialog=await openSabyExportDialog({page,card:card.root,verifyOwner:card.verifyOwner,timeout:uiTimeout,onDiagnostic});
        const selection=await configureSabyExportDialog({dialog,verifyOwner:card.verifyOwner,timeout:uiTimeout,onDiagnostic});
        if(await quiet()){
          prepared={dialog,selection,parallelBefore,peers:[...peers]};emit("prepare",started);return structuredClone(selection);
        }
        onDiagnostic({stage:"late_export_ui",history_count:await histories().count(),
          states:(await noticeEvidence()).slice(0,8).map(classifySabyExportNotice)});
        need(!peers.length&&!otherKeys().length,"PARALLEL_UI_BUSY");
        need(attempt===0&&!active&&!poisoned,"LATE_PREEXISTING_NOTIFICATION");
        // This path is before durable reservation or Save. Close only the
        // unique visible control inside the verified export dialog.
        await guard();
        await closeUnsubmittedSabyExportDialog({page,dialog,timeout:uiTimeout});
        await guard();
        need(!otherKeys().length,"PARALLEL_UI_BUSY");
        await reconcileOldNotifications(owner,onDiagnostic);
        await guard();
        need(!otherKeys().length&&await quiet()&&lastHistory!==null&&
          lastHistory.every(r=>r.ready&&!r.pending),"LATE_BASELINE_UNAVAILABLE");
        onDiagnostic({stage:"late_export_reconciled",new_save:false});
      }
      throw Error("SABY_EXPORT_SERIAL_LATE_PREEXISTING_NOTIFICATION");
    },
    async canSubmitPrepared(owner,request){
      const deny=(reason,error)=>{
        if(trace.hasSubscribers)trace.publish({event:"refused",operation:"attest_before_reserve",reason,error});
        return false;
      };
      if(!prepared)return deny("dialog_missing");
      if(active||poisoned)return deny(active?"active_receipt":"previous_submit_uncertain");
      if(!sameOwner(card?.owner,owner))return deny("prepared_owner_changed");
      if(!sameSabyExportSelection(prepared.selection,request))return deny("requested_sections_changed");
      try{
        await guard();
        if(await toasts().count()!==0)return deny("notification_reappeared");
        if(await histories().count()!==0)return deny("history_reappeared");
        return sameSabyExportSelection(attestSabyExportDialog(await readSabyExportDialog(prepared.dialog)),request)||
          deny("visible_sections_changed");
      }catch(error){return deny("owner_or_dialog_read_failed",error);}
    },
    async submit(ticket,request){
      need(!active&&!poisoned&&prepared&&ticket?.state==="reserved"&&sameOwner(ticket.owner,card.owner)&&
        sameSabyExportSelection(ticket.selected_request,request)&&sameSabyExportSelection(prepared.selection,request),"SUBMIT");
      const {dialog,parallelBefore,peers=[]}=prepared;
      // All of this occurs AFTER the pipeline's durable reservation.
      // Set poisoned before the click: any uncertain result forbids replay.
      await guard();
      const save=await one(dialog.locator(UI.save).filter({hasText:/^\s*Сохранить\s*$/u}),"SAVE",uiTimeout);
      need(await toasts().count()===0&&await histories().count()===0,"PREEXISTING_NOTIFICATION");
      need(sameSabyExportSelection(attestSabyExportDialog(await readSabyExportDialog(dialog)),request),"SELECTION_CHANGED");
      await guard();
      need(await toasts().count()===0&&await histories().count()===0,"PREEXISTING_NOTIFICATION");
      // Persist the precise pre-click history evidence before Save. The
      // earlier failed run never had this sidecar and cannot be upgraded
      // retrospectively to an acknowledged receipt.
      for(const k of parallel?.excludedKeys?.()||[]){
        need(/^[a-f0-9]{64}$/.test(k),"EXCLUDED_KEY");if(!excludedKeys.includes(k))excludedKeys.push(k);
      }
      need(excludedKeys.length<=10000,"EXCLUDED_LIMIT");
      const before=parallelBefore?structuredClone(parallelBefore):lastWindow?structuredClone(lastWindow):null,
        known=parallelBefore?structuredClone(parallelBefore):lastHistory?structuredClone(lastHistory):null;
      const intent=persistReceiptIntent?{version:1,ticket_id:ticket.id,inn:ticket.owner.inn,
        created_at:ticket.created_at,before,known,excluded_receipt_keys:[...excludedKeys],
        ...(parallelBefore?{mode:"known_peer_window_v1",peer_keys:peers}:{})}:null;
      if(intent){await persistReceiptIntent(ticket,intent);await guard();
        need(await toasts().count()===0&&await histories().count()===0,"PREEXISTING_NOTIFICATION");
        need(sameSabyExportSelection(attestSabyExportDialog(await readSabyExportDialog(dialog)),request),"SELECTION_CHANGED");}
      poisoned=true;prepared=null;
      const started=performance.now();
      const diag=(stage,fields={})=>onEvent({stage,elapsed_ms:Math.round(performance.now()-started),...fields});
      diag("save_click_start");
      await save.click({timeout:uiTimeout});
      diag("save_click_returned");
      const toast=await one(toasts(),"NEW_NOTIFICATION",uiTimeout);
      const header=await one(toast.locator(HEADER),"NOTIFICATION_HEADER",uiTimeout);
      const observedNotices=persistFastReadyProof?await noticeEvidence(ticket.owner):[];
      const notice=observedNotices.length===1?{state:classifySabyExportNotice(observedNotices[0]),
        owner_matched:observedNotices[0].owner_matched}:null;
      diag("new_notification_seen");
      if(persistReceiptNotice&&intent&&!parallelBefore){
        const observed={version:1,ticket_id:ticket.id,inn:ticket.owner.inn,created_at:ticket.created_at,
          observed_at:new Date().toISOString(),save_returned:true,notice};
        if(validSabyReceiptNotice(ticket,intent,observed))await persistReceiptNotice(ticket,observed);
      }
      origin();await header.click({timeout:uiTimeout});
      diag("new_history_open_requested");
      const until=Date.now()+receiptTimeout,monotonicDeadline=started+receiptTimeout;
      let key=null,lastState="",readyWindow=null;
      // A second Save requires the exact known peer to remain visible
      // and the new ordered first row to be positively attested twice.
      // This is a separate proof; never reinterpret an old serial intent.
      if(parallelBefore){
        let prior=null;
        while(Date.now()<until){
          origin();
          const entries=(await readHistory(page,ticket.owner,uiTimeout)).entries;
          const candidate=prior&&selectSabyConcurrentReceipt({before,after:prior,confirmation:entries,
            activeKeys:peers,excludedKeys:excludedKeys,notice});
          if(candidate){
            await guard();
            const confirmed=(await readHistory(page,ticket.owner,uiTimeout)).entries;
            need(selectSabyConcurrentReceipt({before,after:entries,confirmation:confirmed,
              activeKeys:peers,excludedKeys:excludedKeys,notice})===candidate&&performance.now()<monotonicDeadline,
              "PARALLEL_RECEIPT_CHANGED");
            await persistFastReadyProof(ticket,{version:1,mode:"known_peer_window_v1",ticket_id:ticket.id,
              inn:ticket.owner.inn,receipt_key:candidate,notice,first:prior,second:entries,confirmed,peer_keys:peers});
            active={id:ticket.id,key:candidate,owner:structuredClone(ticket.owner),
              ...(confirmed[0].pending?{generation:{key:candidate,started,deadline:monotonicDeadline,observed:false}}:{})};
            lastHistory=mergeSabySerialBaseline(known,confirmed);excludedKeys.push(candidate);
            poisoned=false;first=false;diag("parallel_receipt_verified",{known_peer_count:peers.length});
            return {status:"submitted",receipt_key:candidate,selected_request:structuredClone(request)};
          }
          prior=entries;await sleep(100);
        }
        throw Error("SABY_EXPORT_SERIAL_PARALLEL_RECEIPT_TIMEOUT");
      }
      while(Date.now()<until){
        origin();
        const {entries}=await readHistory(page,ticket.owner,uiTimeout);
        const info={visible_exports:entries.length,pending:entries.filter(r=>r.pending).length,
          ready:entries.filter(r=>r.ready).length,owner_ready:entries.filter(r=>r.owner_matched).length,
          baseline_overlap:lastHistory===null?null:entries.filter(r=>lastHistory.some(x=>x.receipt_key===r.receipt_key)).length,
          candidate_seen:key!==null,candidate_visible:key!==null&&entries.some(r=>r.receipt_key===key)};
        const state=JSON.stringify(info);
        if(state!==lastState){diag("receipt_history_state",info);lastState=state;}
        if(!key){
          key=selectSabySerialPending(lastHistory,entries,{
            allowNoBaseline:first&&allowFirstUnbaselinedSmoke&&(!parallel||notice?.state==="pending"),excludedReceiptKeys:excludedKeys
          });
          if(key){
            diag("new_pending_receipt_seen");
            if(durablePending){
              // Persist the actual positive pending-key proof BEFORE
              // returning it to the caller's separate ledger commit.
              const proof={version:1,mode:"pending_window_v1",ticket_id:ticket.id,inn:ticket.owner.inn,
                receipt_key:key,notice,after:entries};
              if(persistPendingProof&&validateSabyDurableReceiptProof(ticket,intent,proof)===key)
                await persistPendingProof(ticket,proof);
              // Reserve is already durable. Return the new positively
              // observed key NOW so SUBMITTED is saved before pending
              // work or readiness wait. Keep same card/history; one slot.
              active={id:ticket.id,key,owner:structuredClone(ticket.owner),
                generation:{key,started,deadline:monotonicDeadline,observed:false,handoff:entries}};
              excludedKeys.push(key);poisoned=false;
              diag("pending_receipt_handoff");
              return {status:"submitted",receipt_key:key,selected_request:structuredClone(request)};
            }
            // Only after the exact fresh pending key was actually seen.
            // One optional read of already mounted own-card finance.
            // It cannot close history, acknowledge a receipt or click
            // Save; the normal same-key ready loop remains mandatory.
            if(observePending&&page.url()===ticket.owner.source_url){
              const began=performance.now();
              let observed=false;
              try{observed=await observePending({ticket:structuredClone(ticket),receiptKey:key,card})===true;}
              catch{/* missing supplement; retain original polling path */}
              diag("pending_finance_read",{observed,read_ms:Math.round(performance.now()-began)});
            }
          }
          // If the pending transition was too brief, require the much
          // stronger ordered-window proof. A failed proof does not
          // extend the deadline, authorize another click, or select a
          // different existing same-company file.
          if(!key&&persistFastReadyProof){
            const candidate=readyWindow&&selectSabySerialFastReady({
              before,known,after:readyWindow,confirmation:entries,notice,excludedReceiptKeys:excludedKeys});
            if(candidate){
              await guard();
              const confirmed=(await readHistory(page,ticket.owner,uiTimeout)).entries;
              need(selectSabySerialFastReady({before,known,after:entries,confirmation:confirmed,
                notice,excludedReceiptKeys:excludedKeys})===candidate,"FAST_READY_CHANGED");
              need(performance.now()<monotonicDeadline,"RECEIPT_TIMEOUT");
              await persistFastReadyProof(ticket,{version:1,ticket_id:ticket.id,inn:ticket.owner.inn,
                receipt_key:candidate,notice,first:readyWindow,second:entries,confirmed});
              active={id:ticket.id,key:candidate,owner:structuredClone(ticket.owner)};
              lastHistory=mergeSabySerialBaseline(known,confirmed);first=false;poisoned=false;
              excludedKeys.push(candidate);
              diag("fast_ready_receipt_verified",{stable_windows:3});
              emit("save_to_ready",started);
              return {status:"submitted",receipt_key:candidate,selected_request:structuredClone(request)};
            }
            // Only consecutive positive windows may be used. Do not
            // bridge an empty/remounted or pending history snapshot.
            readyWindow=validReadyWindow(entries)?structuredClone(entries):null;
          }
        }else{
          const state=inspectSabySerialReady(entries,key);
          need(state!=="ambiguous","RECEIPT_OR_OWNER_AMBIGUOUS");
          if(state==="ready"){
            active={id:ticket.id,key,owner:structuredClone(ticket.owner)};
            lastHistory=mergeSabySerialBaseline(lastHistory||[],entries);first=false;poisoned=false;
            excludedKeys.push(key);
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
      need(ticket.state==="submitted","POLL_STATE");
      if(active.generation){
        const generation=active.generation;
        need(!poisoned&&page.url()===ticket.owner.source_url,"PENDING_CARD_CHANGED");
        const observed=await inspectSabyDurablePendingReceipt({ticket,generation,
          onDiagnostic:onEvent,verifyRemount:async()=>!otherKeys().length&&
            page.url()===ticket.owner.source_url&&await card.verifyOwner()===true&&page.url()===ticket.owner.source_url,
          allowedPendingKeys:otherKeys(),allowLateReady:parallel?.allowLateReady===true,
          read:async()=>{origin();return (await readHistory(page,ticket.owner,uiTimeout,ticket.receipt_key,onEvent)).entries;},
          observe:observePending?async()=>{
            const began=performance.now();let found=false;
            try{found=await observePending({ticket:structuredClone(ticket),receiptKey:active.key,card})===true;}
            catch{/* optional supplement; no receipt mutation */}
            onEvent({stage:"pending_finance_read",observed:found,
              receipt_durable:true,read_ms:Math.round(performance.now()-began)});
          }:null
        });
        need(page.url()===ticket.owner.source_url,"PENDING_CARD_CHANGED");
        if(observed.status==="pending")return {status:"pending",receipt_key:active.key};
        lastHistory=mergeSabySerialBaseline(lastHistory||[],observed.rows);
        active.generation=null;first=false;
        emit("save_to_ready",generation.started);
        return {status:"ready",receipt_key:active.key};
      }
      const {entries}=await readHistory(page,ticket.owner,uiTimeout);
      need(inspectSabySerialReady(entries,active.key,otherKeys())==="ready","READY_CHANGED");
      return {status:"ready",receipt_key:active.key};
    },
    async download(ticket){
      expectTicket(ticket);origin();
      need(ticket.state==="ready"&&!active.generation,"DOWNLOAD_NOT_READY");
      poisoned=true;
      const documentOwner=active.recovered?active.documentOwner:ticket.owner;
      const started=performance.now(),h=await readHistory(page,documentOwner,uiTimeout);
      need(inspectSabySerialReady(h.entries,active.key,otherKeys())==="ready","READY_CHANGED");
      const rows=h.raw.filter(r=>r.title===TITLE&&hash(r.key)===active.key&&r.ready&&r.downloads===1&&matchSabyExportDocumentOwner(r.report,documentOwner));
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
      if(active.recovered)await guard();
      const final=await readHistory(page,documentOwner,uiTimeout);
      if(active.recovered)need(page.url()===ticket.owner.source_url,"RECOVERY_ROUTE_CHANGED");
      need(inspectSabySerialReady(final.entries,active.key,otherKeys())==="ready"&&await row.getAttribute("item-key")===rows[0].key,"READY_CHANGED");
      const clickedAt=Date.now(),context=page.context();
      const network=observeSabyDownloadNetwork(context);
      const life=observeSabyTransferLifecycle(context);life.add(page);
      const received=[];
      const listener=d=>{received.push(d);if(received.length===1)network.identify(d);};
      page.on("download",listener);
      let bytes;
      try{
        const event=page.waitForEvent("download",{timeout:downloadTimeout});
        // Consume a possible rejection even if click itself throws.
        event.catch(()=>{});
        onEvent({stage:"download_detail",phase:"click_exact_receipt"});
        let download;
        try{[download]=await Promise.all([event,button.click({timeout:uiTimeout})]);}
        catch(error){
          const reason=safeSabyExportError(error);
          onEvent({stage:"download_detail_failed",phase:"click_or_event",reason});
          throw Error(reason==="REDACTED_FAILURE"?"SABY_EXPORT_SERIAL_DOWNLOAD_CLICK_OR_EVENT_FAILED":
            reason==="PLAYWRIGHT_TIMEOUT"?"SABY_EXPORT_SERIAL_DOWNLOAD_EVENT_TIMEOUT":reason);
        }
        bytes=await readSabyDownloadBytes(download,documentOwner,downloadTimeout,{
          onDiagnostic:onEvent,onTransferFailure:async d=>{
            onEvent({stage:"download_lifecycle",...life.snapshot(page)});
            onEvent(await inspectChromiumDownload(context,d,clickedAt));
          }
        });
        need(received.length===1&&received[0]===download,"MULTIPLE_DOWNLOADS");
      }finally{
        page.off("download",listener);
        onEvent(network.finish());
        onEvent({stage:"download_lifecycle_final",...life.snapshot(page)});
        life.stop();
        for(const d of received.slice(1)){
          await deadline(Promise.resolve().then(()=>d.cancel()),2000,"CANCEL_TIMEOUT").catch(()=>{});
          await deadline(Promise.resolve().then(()=>d.delete()),2000,"DELETE_TIMEOUT").catch(()=>{});
        }
      }
      const key=active.key,names=active.recovered&&active.names;
      if(retainCompletedCard)completedCard={id:ticket.id,key,owner:structuredClone(active.owner),card};
      active=null;card=null;poisoned=false;emit("download",started);
      return {receipt_key:key,bytes,...(names?{recovery_names:names}:{})};
    },
    // The pipeline invokes this only AFTER the exact receipt has reached
    // a durable terminal state. Clear known history/toast without Save,
    // verify the original current card, and consume the handoff once.
    async tryTakeCompletedCard(ticket){
      const peers=otherKeys();
      if(!peers.length)return {status:"taken",card:await adapter.takeCompletedCard(ticket)};
      // Do not dismiss a pending toast or close an unsettled history.
      // A peer may already be server-ready but not downloaded. Only in
      // that case can this lane be safely released early.
      if(await toasts().count()!==0||await histories().count()!==1)return {status:"blocked"};
      const a=(await readHistory(page,ticket.owner,uiTimeout)).entries;
      await sleep(100);
      const b=(await readHistory(page,ticket.owner,uiTimeout)).entries;
      if(!stableSabySerialReadyWindow([a,b])||!peers.every(k=>b.some(r=>r.receipt_key===k&&r.ready))||
        inspectSabySerialReady(b,ticket.receipt_key)!=="ready"||await toasts().count()!==0)return {status:"blocked"};
      return {status:"taken",card:await adapter.takeCompletedCard(ticket)};
    },
    async takeCompletedCard(ticket){
      need(retainCompletedCard&&!poisoned&&!active&&completedCard&&
        ["parsed","fallback"].includes(ticket?.state)&&completedCard.id===ticket.id&&
        completedCard.key===ticket.receipt_key&&sameOwner(completedCard.owner,ticket.owner),"INLINE_TICKET");
      const saved=completedCard;completedCard=null;
      origin();
      await settleSabyCompletedUi({
        reconcile:()=>reconcileOldNotifications(ticket.owner,onEvent,ticket.receipt_key),
        quiet,sameRoute:()=>page.url()===ticket.owner.source_url,onEvent
      });
      const c=saved.card;
      if(page.url()!==ticket.owner.source_url||!c||!sameOwner(c.owner,ticket.owner)||
        await c.verifyOwner()!==true||page.url()!==ticket.owner.source_url)return null;
      return c;
    }
  };
  // Preserve the pipeline's existing stop/replay rules. Diagnostic events
  // distinguish failures without copying browser errors, selectors, URLs,
  // raw keys or company/contact text into the operator log.
  for(const name of ["resetPreSubmit","openVerified","takeUnsubmittedCard","recoverReady","recoverUnacknowledgedReady","recoverRyazanLegacyReady","prepareExport","submit","poll","download","takeCompletedCard"]){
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

