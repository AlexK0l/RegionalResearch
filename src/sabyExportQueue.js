// Durable ledger for one browser and a bounded number of ordinary
// server-side exports. No hidden API, authentication replay or guessed
// notification selectors. The future UI adapter must establish fresh
// submission/notification identity; filenames and timestamps alone are
// NOT sufficient to correlate a downloaded workbook.
import {randomUUID} from "node:crypto";
import {safeSabyNavigationUrl} from "./sabyVisitPolicy.js";
import {sabyInn,sabyNameMatches} from "./sabyEnrichment.js";
import {validateSabyDurableReceiptProof} from "./sabySerialReceiptProof.js";
import {validateRyazanLegacyProof} from "./sabyLegacyReceiptRecovery.js";
import {inspectSabyProfileDisplay} from "./sabyProfileDisplay.js";
import {normalizedSabyNativeNames,isSabyAliasMethod} from "./sabyNativeRegisteredNames.js";

import {SABY_EXPORT_REQUEST,matchesSabyExportRequest,normalizeSabyExportSelection} from "./sabyExportPolicy.js";

const VERSION=3,MAX_PENDING=2;
const active=new Set(["reserved","submitted","ready","uncertain"]);
const states=new Set([...active,"parsed","fallback"]);
const reasons=new Set(["submission_uncertain","service_limit","export_failed",
  "download_failed","file_mismatch","parse_failed","expired","manual_review"]);
const hex=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const date=v=>typeof v==="string"&&Number.isFinite(Date.parse(v));
const need=(ok,code)=>{if(!ok)throw Error("SABY_EXPORT_QUEUE_"+code);};

function ownerOf(raw){
  const inn=sabyInn(raw?.inn),name=String(raw?.name||"").trim(),kpp=String(raw?.kpp||"");
  const source_url=safeSabyNavigationUrl(raw?.source_url);
  need(inn&&inn.length===10&&name.length>0&&name.length<=300&&
    /^\d{9}$/.test(kpp)&&source_url&&date(raw.verified_at),"OWNER");
  const alias=raw.registered_alias===undefined?null:normalizedSabyNativeNames({name,registered_alias:raw.registered_alias});
  need(raw.registered_alias===undefined||alias,"REGISTERED_ALIAS");
  const display=raw.saby_display===undefined?null:inspectSabyProfileDisplay({...raw,name,inn,kpp}).display;
  need(raw.saby_display===undefined||display&&!alias,"PROFILE_DISPLAY");
  return {inn,name,kpp,source_url,verified_at:raw.verified_at,...(alias?{registered_alias:alias}:{}),
    ...(display?{saby_display:display}:{})};
}
function itemOf(raw){
  need(uuid(raw?.id)&&states.has(raw.state)&&date(raw.created_at)&&date(raw.updated_at),"ITEM");
  const owner=ownerOf(raw.owner),selected_request=normalizeSabyExportSelection(raw.selected_request);
  need(selected_request,"SELECTION_REQUIRED");
  const item={id:raw.id,state:raw.state,owner,selected_request,created_at:raw.created_at,updated_at:raw.updated_at};
  if(raw.receipt_key!==undefined){need(hex(raw.receipt_key),"RECEIPT");item.receipt_key=raw.receipt_key;}
  if(raw.file_sha256!==undefined){need(hex(raw.file_sha256),"FILE_HASH");item.file_sha256=raw.file_sha256;}
  if(raw.reason!==undefined){need(reasons.has(raw.reason),"REASON");item.reason=raw.reason;}
  if(raw.file_source!==undefined){
    need(item.state==="parsed"&&raw.file_source==="operator_supplied","FILE_SOURCE");
    item.file_source=raw.file_source;
  }
  if(["submitted","ready","parsed"].includes(item.state))need(item.receipt_key,"RECEIPT_REQUIRED");
  if(item.state==="reserved")need(!item.receipt_key&&!item.file_sha256&&!item.reason,"RESERVED_FIELDS");
  if(item.state==="parsed")need(item.file_sha256&&!item.reason,"PARSED_FIELDS");
  else need(!item.file_sha256,"EARLY_FILE_HASH");
  if(["fallback","uncertain"].includes(item.state))need(item.reason,"REASON_REQUIRED");
  else need(!item.reason,"UNEXPECTED_REASON");
  return item;
}

function restore(raw,maxPending){
  if(raw==null)return {version:VERSION,max_pending:maxPending,export_request:structuredClone(SABY_EXPORT_REQUEST),items:[]};
  // Experimental v1/v2 cursors lack per-ticket selection evidence.
  // Never reinterpret or replay an outstanding legacy export.
  need(raw.version===VERSION&&raw.max_pending===maxPending&&matchesSabyExportRequest(raw.export_request)&&
    Array.isArray(raw.items)&&raw.items.length<=10000,"CURSOR");
  const items=raw.items.map(itemOf);
  for(const key of ["id","receipt_key","file_sha256"]){
    const values=items.map(x=>x[key]).filter(Boolean);
    need(values.length===new Set(values).size,"DUPLICATE_"+key.toUpperCase());
  }
  need(new Set(items.map(x=>x.owner.inn)).size===items.length,"DUPLICATE_OWNER");
  need(items.filter(x=>active.has(x.state)).length<=maxPending,"CAPACITY");
  return {version:VERSION,max_pending:maxPending,export_request:structuredClone(SABY_EXPORT_REQUEST),items};
}

// persist(snapshot) must atomically save the isolated ledger before the
// caller performs the next UI action. Failed persistence leaves the
// previous in-memory state unchanged; operations are serialized.
export function createSabyExportQueue({snapshot=null,maxPending=MAX_PENDING,persist,now=()=>new Date().toISOString(),
  idFactory=randomUUID}={}){
  need(Number.isInteger(maxPending)&&maxPending>=1&&maxPending<=MAX_PENDING&&
    typeof persist==="function","CONFIG");
  let state=restore(snapshot,maxPending),tail=Promise.resolve();
  const transact=fn=>{
    const op=tail.then(async()=>{
      const next=structuredClone(state),value=fn(next);
      // Revalidate all invariants even after a transition.
      const checked=restore(next,maxPending);
      await persist(structuredClone(checked));
      state=checked;
      return structuredClone(value);
    });
    tail=op.catch(()=>{});
    return op;
  };
  const lookup=(s,id)=>{
    const item=s.items.find(x=>x.id===id);
    need(item,"UNKNOWN_ID");return item;
  };
  const changed=(item,status,fields={})=>{
    const updated=now();need(date(updated),"CLOCK");
    item.state=status;item.updated_at=updated;
    delete item.reason;
    Object.assign(item,fields);
    return item;
  };
  return {
    snapshot:()=>structuredClone(state),
    pending:()=>state.items.filter(x=>active.has(x.state)).length,
    // Any unresolved intent after a process restart may already have
    // caused a server export. Never replay a reserved click blindly.
    recoveryRequired:()=>state.items.some(x=>["reserved","uncertain"].includes(x.state)),
    reserve(owner,selection){return transact(s=>{
      need(!s.items.some(x=>["reserved","uncertain"].includes(x.state)),"RECONCILE_FIRST");
      need(s.items.filter(x=>active.has(x.state)).length<maxPending,"CAPACITY");
      need(owner?.verified===true,"FRESH_OWNER_REQUIRED");
      const verified=ownerOf(owner);
      need(!verified.registered_alias||isSabyAliasMethod(verified.registered_alias.method),"SABY_ALIAS_REQUIRED");
      need(!s.items.some(x=>x.owner.inn===verified.inn),"DUPLICATE_OWNER");
      const selected_request=normalizeSabyExportSelection(selection);
      need(selected_request,"SELECTION_REQUIRED");
      const at=now(),item=itemOf({id:idFactory(),state:"reserved",owner:verified,selected_request,created_at:at,updated_at:at});
      s.items.push(item);return item;
    });},
    // Adapter must provide a stable observed notification identifier
    // hash for the NEW request, not the filename or card name hash.
    submitted(id,receiptKey){return transact(s=>{
      const item=lookup(s,id);
      need(item.state==="reserved"&&hex(receiptKey)&&!s.items.some(x=>x.receipt_key===receiptKey),"SUBMISSION");
      return changed(item,"submitted",{receipt_key:receiptKey});
    });},
    // A complete, independently revalidated durable correlation proof
    // can restore an acknowledged key lost before its ledger commit.
    // Unknown-key intent alone, operator guess and duplicate key cannot.
    reconcileUnacknowledgedReceipt(id,intent,proof){return transact(s=>{
      const item=lookup(s,id),key=validateSabyDurableReceiptProof(item,intent,proof);
      need(key&&!s.items.some(x=>x.receipt_key===key),"UNKNOWN_RECEIPT_PROOF");
      return changed(item,"submitted",{receipt_key:key});
    });},
    // Isolated operator recovery of the one pinned legacy incident.
    // The usual unknown-key guard is not changed for other tickets.
    reconcileRyazanLegacyReady(id,intent,proof){return transact(s=>{
      const item=lookup(s,id),key=validateRyazanLegacyProof(item,intent,proof);
      need(key&&!s.items.some(x=>x.receipt_key===key),"LEGACY_RECEIPT_PROOF");
      return changed(item,"ready",{receipt_key:key});
    });},
    uncertain(id,reason="submission_uncertain"){return transact(s=>{
      const item=lookup(s,id);
      need(["reserved","submitted","ready","uncertain"].includes(item.state)&&reasons.has(reason),"UNCERTAIN");
      return changed(item,"uncertain",{reason});
    });},
    // Only an acknowledged ready receipt whose transfer failed can be
    // reconciled automatically by the explicit recovery adapter.
    // A reserved click or uncertain submission is NEVER replayable.
    reconcileDownloadReady(id,receiptKey,{verifiedReady=false}={}){return transact(s=>{
      const item=lookup(s,id);
      need(verifiedReady===true&&item.state==="uncertain"&&item.reason==="download_failed"&&
        hex(item.receipt_key)&&receiptKey===item.receipt_key,"RECOVERY_READY_PROOF");
      return changed(item,"ready");
    });},
    // A restart may interrupt a durably acknowledged generation or
    // transfer. Only an independently observed exact READY row permits
    // resuming that receipt. Reserved/unknown-key intents never qualify.
    reconcileAcknowledgedReady(id,receiptKey,{verifiedReady=false}={}){return transact(s=>{
      const item=lookup(s,id);
      need(verifiedReady===true&&["submitted","ready","uncertain"].includes(item.state)&&
        hex(item.receipt_key)&&receiptKey===item.receipt_key,"ACKNOWLEDGED_READY_PROOF");
      return changed(item,"ready");
    });},
    ready(id,receiptKey){return transact(s=>{
      const item=lookup(s,id);
      need(item.state==="submitted"&&receiptKey===item.receipt_key,"READY_RECEIPT");
      return changed(item,"ready");
    });},
    parsed(id,receiptKey,observation){return transact(s=>{
      const item=lookup(s,id);
      need(item.state==="ready"&&receiptKey===item.receipt_key&&hex(observation?.file_sha256)&&
        !s.items.some(x=>x.file_sha256===observation.file_sha256),"PARSE_RECEIPT");
      const identity=observation?.identity;
      need(identity?.status==="matched_export"&&identity.inn===item.owner.inn&&
        identity.kpp===item.owner.kpp&&sabyNameMatches(item.owner.name,identity.name),"FILE_OWNER");
      return changed(item,"parsed",{file_sha256:observation.file_sha256});
    });},
    // Explicit, audited operator handoff. This does not claim that a
    // browser proved the file's receipt association. Only a previously
    // acknowledged receipt with a failed transfer is eligible.
    parsedFromOperatorFile(id,receiptKey,observation,{operatorConfirmed=false,expectedSha256}={}){return transact(s=>{
      const item=lookup(s,id);
      need(operatorConfirmed===true&&item.state==="uncertain"&&item.reason==="download_failed"&&
        item.receipt_key===receiptKey&&hex(receiptKey)&&hex(expectedSha256)&&
        observation?.file_sha256===expectedSha256&&observation.file_source==="operator_supplied"&&
        !s.items.some(x=>x.file_sha256===expectedSha256),"OPERATOR_FILE_PROOF");
      const identity=observation.identity;
      need(identity?.status==="matched_export"&&identity.inn===item.owner.inn&&identity.kpp===item.owner.kpp&&
        sabyNameMatches(item.owner.name,identity.name),"FILE_OWNER");
      return changed(item,"parsed",{file_sha256:expectedSha256,file_source:"operator_supplied"});
    });},
    // Only definitive failed exports can enter fallback directly.
    // Unknown outcome blocks the ledger pending explicit reconciliation,
    // not another click. No new export is attempted for the same INN.
    fallback(id,reason,{confirmedTerminal=false}={}){return transact(s=>{
      const item=lookup(s,id);
      need(active.has(item.state)&&confirmedTerminal===true&&reasons.has(reason),"FALLBACK_PROOF");
      return changed(item,"fallback",{reason});
    });}
  };
}

