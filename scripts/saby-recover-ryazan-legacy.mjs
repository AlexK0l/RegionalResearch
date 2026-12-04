// Standalone incident recovery. Call only while regionalresearch.service
// is stopped and no other Saby user/session is placing exports.
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {RYAZAN_LEGACY_RECEIPT as incident,extractRyazanLegacyJournal,isRyazanLegacyTicket} from "../src/sabyLegacyReceiptRecovery.js";
import {openSabyStage12ExportStore} from "../src/sabyStage12ExportStore.js";
import {createSabySerialExportAdapter} from "../src/sabyExportSerialAdapter.js";
import {openSabyExportCard,withSabyBrowser} from "../src/sabyBrowser.js";
import {freshSabyExportSourceRow} from "../src/sabyExportOwnerRecovery.js";
import {parseSabyExportPilot} from "../src/sabyExportPilot.js";
import {sabyProfileSessionReady} from "../src/sabyAuth.js";
import {runSabyTransferPreflight} from "../src/sabyExportTransferDiagnostics.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_LEGACY_RUNNER_"+c);};
const emit=e=>console.log("[SABY_LEGACY_RECOVERY] "+JSON.stringify(e));
const forbidden=()=>{throw Error("SABY_LEGACY_RUNNER_NEW_SAVE_FORBIDDEN");};
let store,profile;
try{
  need(process.argv.length===3&&process.argv[2]==="--recover-existing-only","EXPLICIT_MODE");
  need(process.env.SABY_LOGIN&&process.env.SABY_PASSWORD,"AUTH");
  let raw="";
  for await(const chunk of process.stdin){raw+=chunk.toString();need(raw.length<=2*1024*1024,"JOURNAL_SIZE");}
  const journal=extractRyazanLegacyJournal(raw);
  raw="";emit({stage:"original_journal_verified",inn:incident.inn,new_save:false});
  const directory=path.resolve(process.env.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports");
  store=await openSabyStage12ExportStore({directory,account:process.env.SABY_LOGIN,sweepId:incident.sweepId});
  need(store,"ACCOUNT_LOCKED");
  const previous=store.ticketFor(incident.inn);
  need(isRyazanLegacyTicket(previous),"TICKET_CHANGED");
  if(previous.state==="parsed"){
    const cached=await store.cached(incident.inn);
    need(cached&&store.canSave(),"ALREADY_PARSED_BUT_ACCOUNT_BLOCKED");
    emit({stage:"already_parsed",inn:incident.inn,file_sha256:cached.observation.file_sha256,new_save:false});
  }else{
    let descriptor=await store.ryazanLegacyRecovery();
    const evidence=descriptor.evidence;
    profile=await fs.mkdtemp(path.join(os.tmpdir(),"rr-saby-legacy-receipt-"));
    await withSabyBrowser(async({page,context,settings})=>{
      need(await sabyProfileSessionReady(page),"SESSION_NOT_AUTHENTICATED");
      need((await runSabyTransferPreflight(context,{onDiagnostic:emit})).ok===true,"TRANSFER_PREFLIGHT");
      const adapter=createSabySerialExportAdapter({page,exclusiveSession:true,uiTimeout:12000,receiptTimeout:90000,
        downloadTimeout:90000,retainCompletedCard:true,durablePending:true,
        excludedReceiptKeys:store.excludedKeys(),
        persistReceiptIntent:forbidden,persistFastReadyProof:forbidden,
        parallel:{otherKeys:()=>[],peerWindow:forbidden},onEvent:emit,
        openVerifiedCard:async(row)=>{
          const owner={...descriptor.ticket.owner,verified:true};
          return openSabyExportCard(page,row,settings,{sourceRow:freshSabyExportSourceRow(row,owner),onEvent:emit});
        }});
      if(!descriptor.ticket.receipt_key){
        const result=await adapter.recoverRyazanLegacyReady(descriptor.ticket,{intent:descriptor.intent,journal});
        descriptor=await store.reconcileRyazanLegacyReady(result);
      }else{
        const proof=await adapter.recoverReady(descriptor.ticket,{acknowledged:true});
        descriptor={...descriptor,ticket:await store.reconcileRecoveredReady(descriptor,proof)};
      }
      const ready=descriptor.ticket;
      need(ready.state==="ready","NOT_READY");
      emit({stage:"exact_receipt_durable",inn:incident.inn,new_save:false});
      const d=await adapter.download(ready);
      need(d.receipt_key===ready.receipt_key&&Buffer.isBuffer(d.bytes),"WRONG_DOWNLOAD");
      // On parser rejection leave READY, retain the receipt and allow
      // exact download recovery. Never convert uncertain data to zero.
      const o=parseSabyExportPilot(d.bytes,ready.owner,ready,evidence);
      const terminal=await store.persistRecovered(descriptor,o);
      need(terminal.state==="parsed"&&store.canSave(),"ACCOUNT_STILL_BLOCKED");
      emit({stage:"receipt_recovered",inn:incident.inn,parsed:true,file_sha256:o.file_sha256,
        exported_rows:o.fleet?.exported_rows??null,new_save:false});
    },{env:{...process.env,SABY_PROFILE_DIR:profile},acceptDownloads:true});
  }
  console.log("LEGACY_RECEIPT_RECOVERY_COMPLETE");
}catch(e){
  console.error("LEGACY_RECEIPT_RECOVERY_FAILED",/^SABY_[A-Z0-9_]{1,100}$/.test(e?.message||"")?e.message:e?.name||"Error");
  process.exitCode=1;
}finally{
  await store?.close();
  if(profile)await fs.rm(profile,{recursive:true,force:true});
}
