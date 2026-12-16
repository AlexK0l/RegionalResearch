// Production-native export journal, separate from experimental pilots.
// One account lock across all sweeps. A crash/unknown intent disables new
// Saves, not ordinary card reads. No stale lock is silently removed.
import fs from "node:fs/promises";
import path from "node:path";
import {createHash,randomUUID} from "node:crypto";
import {createSabyExportQueue} from "./sabyExportQueue.js";
import {RYAZAN_LEGACY_RECEIPT,isRyazanLegacyTicket,validRyazanLegacyIntent,validateRyazanLegacyProof} from "./sabyLegacyReceiptRecovery.js";
import {sabyNameMatches} from "./sabyEnrichment.js";
import {validSabyReceiptNotice,validateSabyDurableReceiptProof,validReadyWindow} from "./sabySerialReceiptProof.js";
const uuid=x=>typeof x==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const hash=x=>createHash("sha256").update(x).digest("hex");
const need=(ok,c)=>{if(!ok)throw Error("SABY_STAGE12_EXPORT_STORE_"+c);};
const terminal=t=>["parsed","fallback"].includes(t.state);
async function read(file){
  const s=await fs.lstat(file);
  need(s.isFile()&&s.size>0&&s.size<=64*1024*1024,"FILE");
  return JSON.parse(await fs.readFile(file,"utf8"));
}
async function syncDir(dir){
  if(process.platform==="win32")return;
  const h=await fs.open(dir,"r");try{await h.sync();}finally{await h.close();}
}
async function atomic(dir,name,value,{replace=false}={}){
  const file=path.join(dir,name),tmp=path.join(dir,"."+name+"."+randomUUID()+".tmp");
  const h=await fs.open(tmp,"wx",0o600);
  try{
    await h.writeFile(JSON.stringify(value)+"\n");await h.sync();
  }finally{await h.close();}
  if(replace)await fs.rename(tmp,file);
  else {await fs.link(tmp,file);await fs.unlink(tmp);}
  await syncDir(dir);
}
const rejectedCode=x=>typeof x==="string"&&/^(?:SABY_EXPORT_[A-Z_]{1,90}|REDACTED_FAILURE)$/.test(x);
function validRejected(t,r){
  return t?.state==="ready"&&/^[a-f0-9]{64}$/.test(t.receipt_key||"")&&r?.version===1&&
    r.id===t.id&&r.inn===t.owner.inn&&r.receipt_key===t.receipt_key&&rejectedCode(r.reason)&&
    /^[a-f0-9]{64}$/.test(r.file_sha256||"")&&Number.isSafeInteger(r.byte_count)&&r.byte_count>=0&&r.byte_count<=32*1024*1024;
}
async function optionalRead(dir,name){
  try{return await read(path.join(dir,name));}catch(e){if(e?.code==="ENOENT")return null;throw e;}
}
// Retain the original Saby bytes of a name rejection for local review.
// A copy never replaces the JSON receipt or becomes an import by itself.
async function retainNameReview(dir,r,bytes){
  if(r.reason!=="SABY_EXPORT_IDENTITY_MISMATCH_FULL_SHORT_NAME"||bytes===undefined)return;
  need(Buffer.isBuffer(bytes)&&uuid(r.id)&&bytes.length===r.byte_count&&
    hash(bytes)===r.file_sha256,"REVIEW_COPY_BINDING");
  const file=path.join(dir,"name-review-"+r.id+".xlsx");
  const tmp=file+"."+randomUUID()+".tmp";
  const h=await fs.open(tmp,"wx",0o600);
  try{
    try{await h.writeFile(bytes);await h.sync();}finally{await h.close();}
    try{await fs.link(tmp,file);}
    catch(e){
      if(e.code!=="EEXIST")throw e;
      const st=await fs.lstat(file);
      need(st.isFile()&&st.size===r.byte_count&&hash(await fs.readFile(file))===r.file_sha256,"REVIEW_COPY_CONFLICT");
    }
  }finally{await fs.unlink(tmp);}
  await syncDir(dir);
}
async function writeRejected(dir,t,d){
  const r={version:1,id:t.id,inn:t.owner.inn,receipt_key:t.receipt_key,reason:d.parse_code,
    file_sha256:d.file_sha256,byte_count:d.byte_count};
  need(d.reason==="parse_failed"&&validRejected(t,r),"REJECTED_PROOF");
  const name="rejected-"+t.id+".json",old=await optionalRead(dir,name);
  if(old?.version===1)need(validRejected(t,old)&&JSON.stringify(old)===JSON.stringify(r),"REJECTED_CONFLICT");
  await retainNameReview(dir,r,d.bytes);
  if(old){
    if(validRejected(t,old)){
      need(JSON.stringify(old)===JSON.stringify(r),"REJECTED_CONFLICT");return;
    }
    // A prior unversioned diagnostic may only be upgraded after the
    // exact receipt's bytes have been downloaded and hashed again.
    need(old.version===undefined&&old.id===t.id&&old.inn===t.owner.inn&&
      old.reason==="parse_failed"&&old.file_sha256===r.file_sha256,"REJECTED_LEGACY_CONFLICT");
    await atomic(dir,name,r,{replace:true});return;
  }
  await atomic(dir,name,r);
}
// The observation is immutable and fsynced BEFORE the atomic parsed
// ledger transition. Both the writer and the independent local reader
// use the identical receipt/hash/owner contract.
async function readParsedObservation(dir,t){
  need(t.state==="parsed","OBSERVATION_STATE");
  const x=await read(path.join(dir,"observation-"+t.id+".json")),o=x.observation;
  need(x.version===1&&x.id===t.id&&x.receipt_key===t.receipt_key&&x.sha===hash(JSON.stringify(o))&&
    o.file_sha256===t.file_sha256&&o.identity?.status==="matched_export"&&
    o.identity.inn===t.owner.inn&&o.identity.kpp===t.owner.kpp&&
    sabyNameMatches(o.identity.name,t.owner.name),"OBSERVATION_HASH");
  return {ticket:structuredClone(t),observation:o};
}

// Read one atomic ledger snapshot without creating directories, acquiring
// the account lock, or changing any ticket. Only its parsed immutable
// observations are exposed. A concurrent writer may add a new observation
// later; the next invocation/recovery reads that new snapshot. Never read
// a ready/uncertain observation as if it were already a parsed receipt.
export async function readSabyStage12LocalReceipts({directory,account,sweepId}={}){
  need(path.isAbsolute(directory||"")&&typeof account==="string"&&account.trim()&&uuid(sweepId),"CONFIG");
  const root=path.join(directory,hash(account.trim().toLowerCase()));
  const dir=path.join(root,"sweep-"+sweepId);
  for(const d of [directory,root,dir]){
    let stat;try{stat=await fs.lstat(d);}catch(e){if(e?.code==="ENOENT")return null;throw e;}
    need(stat.isDirectory()&&await fs.realpath(d)===d,"LOCAL_PATH");
  }
  const ledger=createSabyExportQueue({snapshot:await read(path.join(dir,"ledger.json")),
    maxPending:2,persist:async()=>{throw Error("SABY_STAGE12_EXPORT_STORE_READ_ONLY");}}).snapshot();
  const byInn=new Map(ledger.items.filter(t=>t.state==="parsed"&&!t.file_source).map(t=>[t.owner.inn,t]));
  return {
    items:()=>structuredClone(ledger.items),
    async cached(inn){
      const t=byInn.get(inn);
      return t?readParsedObservation(dir,t):null;
    }
  };
}

export async function openSabyStage12ExportStore({directory,account,sweepId}={}){
  need(path.isAbsolute(directory||"")&&typeof account==="string"&&account.trim()&&uuid(sweepId),"CONFIG");
  await fs.mkdir(directory,{recursive:true,mode:0o700});
  const root=path.join(directory,hash(account.trim().toLowerCase()));
  await fs.mkdir(root,{recursive:true,mode:0o700});
  need((await fs.lstat(root)).isDirectory()&&await fs.realpath(root)===root,"ROOT");
  const lock=path.join(root,"account.lock");
  let handle;
  try{handle=await fs.open(lock,"wx",0o600);}
  catch(e){if(e?.code==="EEXIST")return null;throw e;}
  let closed=false;
  async function close(){
    if(closed)return;closed=true;
    await handle.close();
    await fs.unlink(lock);await syncDir(root);
  }
  try{
    await handle.writeFile(JSON.stringify({version:1,pid:process.pid,sweepId}));await handle.sync();await syncDir(root);
    const dirs=(await fs.readdir(root,{withFileTypes:true})).filter(x=>x.name.startsWith("sweep-"));
    need(dirs.length<=1024&&dirs.every(x=>x.isDirectory()&&uuid(x.name.slice(6))),"SWEEP_LIMIT");
    let currentQueue=null,blocked=false;
    const excluded=new Set(),initialOutstanding=[];
    for(const entry of dirs){
      const d=path.join(root,entry.name),saved=await read(path.join(d,"ledger.json"));
      const priorQueue=createSabyExportQueue({snapshot:saved,maxPending:2,
        persist:ledger=>atomic(d,"ledger.json",ledger,{replace:true})});
      // If the process died between the fsynced exact-receipt observation
      // and the parsed ledger transition, finish that LOCAL transaction.
      // No new browser action or replay is authorized.
      for(const t of priorQueue.snapshot().items.filter(t=>t.state==="ready")){
        const x=await optionalRead(d,"observation-"+t.id+".json"),
          rejected=await optionalRead(d,"rejected-"+t.id+".json");
        need(!(x&&rejected),"CONFLICTING_TERMINAL_ARTIFACTS");
        if(!x){
          if(rejected?.version===1){
            need(validRejected(t,rejected),"RECOVERY_REJECTED_PROOF");
            await priorQueue.fallback(t.id,"parse_failed",{confirmedTerminal:true});
          }
          continue;
        }
        const o=x.observation;
        need(x.version===1&&x.id===t.id&&x.receipt_key===t.receipt_key&&
          x.sha===hash(JSON.stringify(o))&&o.identity?.status==="matched_export"&&
          o.identity.inn===t.owner.inn&&o.identity.kpp===t.owner.kpp,"RECOVERY_OBSERVATION");
        await priorQueue.parsed(t.id,t.receipt_key,o);
      }
      const checked=priorQueue.snapshot();
      for(const t of checked.items){
        if(!terminal(t))initialOutstanding.push({sweepId:entry.name.slice(6),dir:d,queue:priorQueue,id:t.id});
        if(t.receipt_key){need(!excluded.has(t.receipt_key),"DUPLICATE_RECEIPT");excluded.add(t.receipt_key);}
      }
      if(entry.name==="sweep-"+sweepId)currentQueue=priorQueue;
    }
    if(excluded.size>9000)blocked=true;
    const dir=path.join(root,"sweep-"+sweepId);
    if(!currentQueue){
      await fs.mkdir(dir,{mode:0o700});
      const initial=createSabyExportQueue({maxPending:2,persist:async()=>{}}).snapshot();
      await atomic(dir,"ledger.json",initial);await syncDir(root);
      currentQueue=createSabyExportQueue({snapshot:initial,maxPending:2,
        persist:ledger=>atomic(dir,"ledger.json",ledger,{replace:true})});
    }
    const queue=currentQueue;
    const outstandingTicket=r=>r.queue.snapshot().items.find(t=>t.id===r.id);
    // Inspect the entire account BEFORE restoring a lost acknowledgement:
    // another unresolved submission or a key already used by any sweep
    // makes the serial proof ineligible. Intent-only is never enough.
    const localAcknowledgments=[];
    let unknownEvidence=null;
    const optional=async(d,name)=>{
      try{return await read(path.join(d,name));}
      catch(e){if(e?.code==="ENOENT")return null;throw e;}
    };
    if(initialOutstanding.length===1){
      const r=initialOutstanding[0],t=outstandingTicket(r);
      if(!t.receipt_key&&(t.state==="reserved"||t.state==="uncertain"&&t.reason==="submission_uncertain")){
        const intent=await optional(r.dir,"receipt-intent-"+t.id+".json"),
          fast=await optional(r.dir,"receipt-fast-ready-"+t.id+".json"),
          pending=await optional(r.dir,"receipt-pending-"+t.id+".json");
        if(fast||pending){
          const proofs=[fast,pending].filter(Boolean),keys=proofs.map(p=>validateSabyDurableReceiptProof(t,intent,p));
          if(keys.every(k=>k&&k===keys[0])&&!excluded.has(keys[0])){
            const restored=await r.queue.reconcileUnacknowledgedReceipt(t.id,intent,proofs[0]);
            excluded.add(restored.receipt_key);
            localAcknowledgments.push({inn:t.owner.inn,mode:fast?"ready_window":"pending_window"});
          }
          // Invalid or competing persisted proof remains blocked.
        }else{
          const notice=await optional(r.dir,"receipt-notice-"+t.id+".json");
          if(validSabyReceiptNotice(t,intent,notice)&&validReadyWindow(intent.before))
            unknownEvidence={sweepId:r.sweepId,ticket:t,intent,notice};
        }
      }
    }
    const unknownRef=descriptor=>{
      const r=initialOutstanding.length===1?initialOutstanding[0]:null,t=r&&outstandingTicket(r);
      need(!closed&&unknownEvidence&&descriptor?.sweepId===unknownEvidence.sweepId&&
        descriptor?.ticket?.id===unknownEvidence.ticket.id&&t&&!t.receipt_key&&
        validSabyReceiptNotice(t,unknownEvidence.intent,unknownEvidence.notice),"UNKNOWN_RECOVERY_REF");
      return {r,t};
    };
    const legacyRef=()=>{
      const r=initialOutstanding.length===1?initialOutstanding[0]:null,t=r&&outstandingTicket(r);
      need(!closed&&r?.sweepId===RYAZAN_LEGACY_RECEIPT.sweepId&&isRyazanLegacyTicket(t)&&!terminal(t),"LEGACY_SCOPE");
      return {r,t};
    };
    const legacyIntent=async(r,t)=>{
      const intent=await read(path.join(r.dir,"receipt-intent-"+t.id+".json"));
      need(validRyazanLegacyIntent(t,intent),"LEGACY_INTENT");
      for(const name of ["receipt-fast-ready-","receipt-notice-","receipt-pending-"])
        need(await optional(r.dir,name+t.id+".json")===null,"LEGACY_COMPETING_PROOF");
      return intent;
    };
    const recoveryRef=(descriptor)=>{
      need(!closed&&descriptor?.ticket?.id&&descriptor.sweepId,"RECOVERY_REF");
      const r=initialOutstanding.find(x=>x.sweepId===descriptor.sweepId&&x.id===descriptor.ticket.id),t=r&&outstandingTicket(r);
      need(t&&!terminal(t)&&t.receipt_key===descriptor.ticket.receipt_key&&/^[a-f0-9]{64}$/.test(t.receipt_key||""),"RECOVERY_REF");
      return {r,t};
    };
    const writeObservation=async(d,t,o)=>{
      need(t.state==="ready"&&o.identity?.inn===t.owner.inn&&o.identity.kpp===t.owner.kpp,"OBSERVATION_OWNER");
      await atomic(d,"observation-"+t.id+".json",{version:1,id:t.id,receipt_key:t.receipt_key,sha:hash(JSON.stringify(o)),observation:o});
    };
    return {
      queue,close,canSave:()=>!closed&&!blocked&&excluded.size<=9000&&!queue.recoveryRequired()&&
        initialOutstanding.every(r=>terminal(outstandingTicket(r))),
      guardSummary:()=>{
        const pending=initialOutstanding.map(outstandingTicket).filter(t=>!terminal(t));
        const states={};
        for(const t of pending)states[t.state]=(states[t.state]||0)+1;
        return {closed,blocked,known_receipts:excluded.size,receipt_limit:excluded.size>9000,
          queue_recovery_required:queue.recoveryRequired(),outstanding:pending.length,states};
      },
      recoverable:()=>initialOutstanding.flatMap(r=>{
        const t=outstandingTicket(r);
        return !terminal(t)&&["submitted","ready","uncertain"].includes(t.state)&&/^[a-f0-9]{64}$/.test(t.receipt_key||"")?
          [{sweepId:r.sweepId,ticket:t}]:[];
      }),
      localAcknowledgments:()=>structuredClone(localAcknowledgments),
      unknownRecoverable:()=>unknownEvidence?[structuredClone(unknownEvidence)]:[],
      async reconcileRecoveredUnknown(descriptor,result){
        const {r,t}=unknownRef(descriptor),{intent,notice}=unknownEvidence,proof=result?.proof;
        const key=validateSabyDurableReceiptProof(t,intent,proof);
        need(key&&result.status==="ready"&&result.receipt_key===key&&!excluded.has(key)&&
          JSON.stringify(proof.notice)===JSON.stringify(notice.notice),"UNKNOWN_RECOVERY_PROOF");
        // Crash after this fsync can use the same local proof on restart.
        await atomic(r.dir,"receipt-fast-ready-"+t.id+".json",proof);
        const restored=await r.queue.reconcileUnacknowledgedReceipt(t.id,intent,proof);
        excluded.add(key);unknownEvidence=null;
        return {sweepId:r.sweepId,ticket:restored};
      },
      async ryazanLegacyRecovery(){
        const {r,t}=legacyRef();
        const evidence=await read(path.join(r.dir,"supplement-"+t.id+".json"));
        return {sweepId:r.sweepId,ticket:t,evidence,
          ...(t.receipt_key?{}:{intent:await legacyIntent(r,t)})};
      },
      async reconcileRyazanLegacyReady(result){
        const {r,t}=legacyRef(),intent=await legacyIntent(r,t);
        const key=validateRyazanLegacyProof(t,intent,result?.proof);
        need(key&&result.status==="ready"&&result.receipt_key===key&&!excluded.has(key),"LEGACY_PROOF");
        const filename="receipt-legacy-recovery-"+t.id+".json",old=await optional(r.dir,filename);
        if(old)need(validateRyazanLegacyProof(t,intent,old)===key,"LEGACY_PROOF_CONFLICT");
        else await atomic(r.dir,filename,result.proof);
        // Fsync the real ordered-window evidence BEFORE READY. A retry
        // after a crash must still freshly verify the same candidate.
        const ready=await r.queue.reconcileRyazanLegacyReady(t.id,intent,result.proof);
        excluded.add(key);
        return {sweepId:r.sweepId,ticket:ready};
      },
      async recoverySupplement(descriptor){
        const {r,t}=descriptor?.ticket?.receipt_key?recoveryRef(descriptor):unknownRef(descriptor);
        return read(path.join(r.dir,"supplement-"+t.id+".json"));
      },
      async reconcileRecoveredReady(descriptor,proof){
        const {r,t}=recoveryRef(descriptor);
        need(proof?.status==="ready"&&proof.receipt_key===t.receipt_key,"RECOVERY_PROOF");
        return r.queue.reconcileAcknowledgedReady(t.id,t.receipt_key,{verifiedReady:true});
      },
      async persistRecovered(descriptor,observation){
        const {r,t}=recoveryRef(descriptor);await writeObservation(r.dir,t,observation);
        return r.queue.parsed(t.id,t.receipt_key,observation);
      },
      async rejectRecovered(descriptor,diagnostic){
        const {r,t}=recoveryRef(descriptor);need(t.state==="ready","RECOVERY_REJECT");
        await writeRejected(r.dir,t,diagnostic);
        return r.queue.fallback(t.id,"parse_failed",{confirmedTerminal:true});
      },
      block:()=>{blocked=true;},excludedKeys:()=>[...excluded],
      rememberKey:key=>{need(!excluded.has(key),"DUPLICATE_RECEIPT");excluded.add(key);},
      ticketFor:inn=>queue.snapshot().items.find(t=>t.owner.inn===inn)??null,
      persistSupplement:(t,evidence)=>atomic(dir,"supplement-"+t.id+".json",evidence),
      persistIntent:(t,proof)=>atomic(dir,"receipt-intent-"+t.id+".json",proof),
      persistProof:(t,proof)=>atomic(dir,"receipt-fast-ready-"+t.id+".json",proof),
      persistNotice:(t,proof)=>atomic(dir,"receipt-notice-"+t.id+".json",proof),
      persistPendingProof:(t,proof)=>atomic(dir,"receipt-pending-"+t.id+".json",proof),
      persistRejected:(t,diagnostic)=>writeRejected(dir,t,diagnostic),
      persistObservation:(t,o)=>writeObservation(dir,t,o),
      async cached(inn){
        const t=queue.snapshot().items.find(x=>x.owner.inn===inn);
        if(t?.state!=="parsed")return null;
        return readParsedObservation(dir,t);
      }
    };
  }catch(error){await close();throw error;}
}
