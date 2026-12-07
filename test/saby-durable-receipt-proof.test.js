import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {randomUUID} from "node:crypto";
import {validSabyUnknownIntent,validSabyReceiptNotice,validateSabyDurableReceiptProof,collectSabyUnknownReady} from "../src/sabySerialReceiptProof.js";
import {openSabyStage12ExportStore} from "../src/sabyStage12ExportStore.js";
import {SABY_EXPORT_REQUEST} from "../src/sabyExportPolicy.js";
const k=c=>c.repeat(64),candidate=k("a"),before=["b","c","d","e"].map(c=>({receipt_key:k(c),ready:true,pending:false,owner_matched:false}));
const ready={receipt_key:candidate,ready:true,pending:false,owner_matched:true},
  pending={receipt_key:candidate,ready:false,pending:true,owner_matched:false};
const after=[ready,...before.slice(0,3)],notice={state:"pending",owner_matched:false};
const owner={inn:"7707083893",name:"ООО Альфа",kpp:"770101001",verified:true,
  source_url:"https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000001",verified_at:new Date().toISOString()};
const ticket={id:randomUUID(),owner,state:"reserved",created_at:new Date().toISOString()};
const intentOf=t=>({version:1,ticket_id:t.id,inn:t.owner.inn,created_at:t.created_at,before,known:before,
  excluded_receipt_keys:before.map(r=>r.receipt_key)});
const proofOf=t=>({version:1,ticket_id:t.id,inn:t.owner.inn,receipt_key:candidate,notice,
  first:after,second:after,confirmed:after});
const noticeOf=t=>({version:1,ticket_id:t.id,inn:t.owner.inn,created_at:t.created_at,observed_at:t.created_at,
  save_returned:true,notice});
test("complete serial correlation proof can restore its exact key, never intent alone or competing owner",()=>{
  const intent=intentOf(ticket),proof=proofOf(ticket);
  assert.equal(validateSabyDurableReceiptProof(ticket,intent,proof),candidate);
  assert.equal(validateSabyDurableReceiptProof(ticket,intent,{...proof,mode:"pending_window_v1",
    after:[pending,...before.slice(0,3)]}),candidate);
  for(const p of [null,{...proof,inn:"7702070139"},{...proof,receipt_key:k("f")},
    {...proof,notice:{state:"unknown",owner_matched:false}},
    {...proof,confirmed:[{...ready,owner_matched:false},...before.slice(0,3)]},
    {...proof,peer_keys:[k("b")]}])assert.equal(validateSabyDurableReceiptProof(ticket,intent,p),null);
  assert.equal(validateSabyDurableReceiptProof(ticket,{...intent,excluded_receipt_keys:[candidate]},proof),null);
  assert.equal(validateSabyDurableReceiptProof(ticket,{...intent,before:null},proof),null);
  assert.equal(validSabyUnknownIntent(ticket,{...intent,mode:"known_peer_window_v1"}),false);
  assert.equal(validSabyReceiptNotice(ticket,intent,{...noticeOf(ticket),save_returned:false}),false);
});
test("new unknown-key recovery requires three exact fresh ready windows and no second novel key",async()=>{
  const intent=intentOf(ticket);let now=0,reads=0,guards=0;
  const samples=[[pending,...before.slice(0,3)],after,after,after];
  const p=await collectSabyUnknownReady({ticket,intent,notice:noticeOf(ticket),read:async()=>samples[reads++],
    verifyOwner:async()=>{guards++;return true;},now:()=>now,wait:async ms=>{now+=ms;}});
  assert.equal(p.receipt_key,candidate);assert.equal(reads,4);assert.equal(guards,1);
  reads=0;now=0;
  const competing=[[pending,...before.slice(0,3)],[{...ready,receipt_key:k("f")},...before.slice(0,3)]];
  await assert.rejects(collectSabyUnknownReady({ticket,intent,notice:noticeOf(ticket),read:async()=>competing[reads++],
    verifyOwner:async()=>true,now:()=>now,wait:async ms=>{now+=ms;}}),/MULTIPLE_NEW_KEYS/);
  await assert.rejects(collectSabyUnknownReady({ticket,intent,notice:null,read:async()=>after,verifyOwner:async()=>true}),/CONFIG/);
});
async function withStore(fn){
  const directory=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"rr-native-proof-recovery-"))),sweepId=randomUUID();
  let s;
  const reopen=async()=>{await s?.close();s=await openSabyStage12ExportStore({directory,account:"test",sweepId});return s;};
  try{await reopen();await fn({s,reopen,directory,sweepId});}finally{await s?.close();await fs.rm(directory,{recursive:true,force:true});}
}
test("fsynced positive ready or pending proof restores lost acknowledgement without a browser or new reservation",async()=>{
  for(const mode of ["ready","pending"])await withStore(async({s,reopen})=>{
    const t=await s.queue.reserve(owner,SABY_EXPORT_REQUEST);
    await s.persistIntent(t,intentOf(t));
    if(mode==="ready")await s.persistProof(t,proofOf(t));
    else await s.persistPendingProof(t,{...proofOf(t),mode:"pending_window_v1",after:[pending,...before.slice(0,3)]});
    await s.queue.uncertain(t.id,"submission_uncertain");
    s=await reopen();
    const [d]=s.recoverable();
    assert.equal(d.ticket.id,t.id);assert.equal(d.ticket.receipt_key,candidate);
    assert.equal(s.canSave(),false);assert.equal(s.localAcknowledgments().length,1);
    assert.equal(s.queue.snapshot().items.length,1);
    await s.reconcileRecoveredReady(d,{status:"ready",receipt_key:candidate});
    await s.persistRecovered(d,{identity:{status:"matched_export",inn:owner.inn,kpp:owner.kpp,name:owner.name},file_sha256:k("f")});
    assert.equal(s.canSave(),true);
  });
});
test("recognized durable notice only authorizes read-only history recovery, never a new Save",async()=>withStore(async({s,reopen})=>{
  const t=await s.queue.reserve(owner,SABY_EXPORT_REQUEST);
  await s.persistIntent(t,intentOf(t));await s.persistNotice(t,noticeOf(t));
  await s.queue.uncertain(t.id,"submission_uncertain");s=await reopen();
  assert.equal(s.recoverable().length,0);assert.equal(s.canSave(),false);
  const [d]=s.unknownRecoverable();
  assert.equal(d.ticket.id,t.id);
  await assert.rejects(s.reconcileRecoveredUnknown(d,{status:"ready",receipt_key:k("f"),proof:proofOf(t)}),/UNKNOWN_RECOVERY_PROOF/);
  const a=await s.reconcileRecoveredUnknown(d,{status:"ready",receipt_key:candidate,proof:proofOf(t)});
  assert.equal(a.ticket.receipt_key,candidate);assert.equal(s.unknownRecoverable().length,0);
  assert.equal(s.canSave(),false);assert.equal(s.queue.snapshot().items.length,1);
  await s.reconcileRecoveredReady(a,{status:"ready",receipt_key:candidate});
  await s.persistRecovered(a,{identity:{status:"matched_export",inn:owner.inn,kpp:owner.kpp,name:owner.name},file_sha256:k("f")});
  assert.equal(s.canSave(),true);
}));
test("pre-click intent alone and a corrupted correlation proof leave account blocked",async()=>{
  for(const corrupt of [false,true])await withStore(async({s,reopen})=>{
    const t=await s.queue.reserve(owner,SABY_EXPORT_REQUEST);await s.persistIntent(t,intentOf(t));
    if(corrupt)await s.persistProof(t,{...proofOf(t),receipt_key:k("f")});
    s=await reopen();
    assert.equal(s.canSave(),false);assert.equal(s.recoverable().length,0);assert.equal(s.unknownRecoverable().length,0);
  });
});
