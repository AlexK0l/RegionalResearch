import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {inspectSabyDurablePendingReceipt,sabyReceiptStatus,sabyDocumentOwnerStatus,
  collectSabyRecoveryReady} from "../src/sabyExportSerialAdapter.js";
import {matchesSabyAcknowledgedProof,validateSabyDurableReceiptProof} from "../src/sabySerialReceiptProof.js";
import {openSabyAcknowledgedCard,acknowledgedOwnerBinding} from "../src/sabyAcknowledgedOwner.js";
const a="a".repeat(64),b="b".repeat(64),c="c".repeat(64);
const old={receipt_key:b,ready:true,pending:false,owner_matched:false};
const pending={receipt_key:a,ready:false,pending:true,owner_matched:false};
const ready={...old,receipt_key:a,owner_matched:true};
const route="https://profile.saby.ru/page/contractor-info?id="+randomUUID();
const alias={full_name:"ООО Альфа Транспорт",visible_name:"ООО АТ",method:"registered_saby_private_requisites"};
function fixture(){
  const stamp=new Date().toISOString();
  const owner={inn:"7707083893",kpp:"770101001",name:alias.full_name,registered_alias:{...alias},
    source_url:route,verified_at:stamp};
  const ticket={id:randomUUID(),owner,created_at:stamp,state:"uncertain",receipt_key:a,reason:"manual_review"};
  const evidence={owner:{...structuredClone(owner),verified:true},observed_at:stamp};
  const card={inn:owner.inn,kpp:owner.kpp,title:alias.visible_name,route};
  const calls=[],events=[];
  const page={url:()=>route,goto:async url=>calls.push(url)};
  return {page,ticket,evidence,card,calls,events,read:async()=>({...card}),wait:async()=>{},onEvent:x=>events.push(x)};
}
test("a submitted receipt is audited against both sidecars without granting a new acknowledgement",()=>{
  const {ticket:t}=fixture(),identity={version:1,ticket_id:t.id,inn:t.owner.inn};
  const intent={...identity,created_at:t.created_at,before:null,known:[old],excluded_receipt_keys:[b]};
  const proof={...identity,mode:"pending_window_v1",after:[pending,old],receipt_key:a,
    notice:{state:"pending",owner_matched:false}};
  assert(matchesSabyAcknowledgedProof(t,intent,proof));
  assert.equal(validateSabyDurableReceiptProof(t,intent,proof),null);
  for(const mutation of [{receipt_key:c},{state:"reserved"},{state:"parsed"},{id:randomUUID()}])
    assert(!matchesSabyAcknowledgedProof({...t,...mutation},intent,proof));
  assert(!matchesSabyAcknowledgedProof(t,intent,{...proof,after:[pending]}));
  assert(!matchesSabyAcknowledgedProof(t,{...intent,excluded_receipt_keys:[a]},proof));
  assert(!matchesSabyAcknowledgedProof(t,intent,{...proof,inn:"7702070139"}));
});
test("an original Saby pair is bound to the exact route with fresh title and labelled KPP",async()=>{
  const f=fixture(),snapshot=JSON.stringify(f.ticket);
  f.confirm=async()=>assert.fail("no second lookup");
  const current=await openSabyAcknowledgedCard(f);
  assert.deepEqual(f.calls,[route]);assert(await current.verifyOwner());
  assert.equal(f.events.at(-1).reason,"stored_saby_pair");
  assert.equal(JSON.stringify(f.ticket),snapshot);
  assert(!JSON.stringify(f.events).includes(f.ticket.owner.inn));
  f.card.title="АО АТ";assert.equal(await current.verifyOwner(),false);
  f.card.kpp="770201001";await assert.rejects(current.verifyOwner,/KPP_CHANGED/);
});
test("absence of an original alias does not authorize a shortened name",async()=>{
  const f=fixture();delete f.ticket.owner.registered_alias;delete f.evidence.owner.registered_alias;
  f.confirm=async()=>({ok:false,reason:"saby_private_conflict"});
  await assert.rejects(openSabyAcknowledgedCard(f),/NAME_UNVERIFIED/);
  f.confirm=async()=>({ok:true,alias,identity:{...f.evidence.owner}});
  assert.equal((await openSabyAcknowledgedCard(f)).owner.registered_alias.visible_name,alias.visible_name);
  assert.equal(f.ticket.owner.registered_alias,undefined);
  f.card.title=alias.full_name;
  f.confirm=async()=>assert.fail("direct");
  await openSabyAcknowledgedCard(f);
});
test("do not navigate on a foreign, unknown or mismatched pre-Save proof",async()=>{
  for(const change of [f=>delete f.ticket.receipt_key,f=>f.ticket.state="reserved",
    f=>f.evidence.owner.kpp="770201001",f=>f.evidence.owner.verified=false,f=>delete f.evidence.owner.registered_alias,
    f=>f.evidence.owner.registered_alias.visible_name="ООО ХХ",f=>f.evidence.observed_at="2020-01-01",
    f=>f.ticket.owner.source_url="https://example.invalid/",f=>f.ticket.owner.registered_alias.method="registered_independent_private_requisites"]){
    const f=fixture();change(f);
    assert.throws(()=>acknowledgedOwnerBinding(f.ticket,f.evidence),/RECOVERY_OWNER/);
    await assert.rejects(openSabyAcknowledgedCard(f),/RECOVERY_OWNER/);
    assert.deepEqual(f.calls,[]);
  }
});
test("current private owner conflicts stop recovery even for an original registered pair",async()=>{
  for(const fields of [{inn:"7702070139"},{kpp:"770201001"},{kpp:null},{title:"ООО Другая"},{ceased:true},
    {route:route+"#fleet"},{branch:true},{headTab:true},{kpp:null,pairReason:"multiple_requisites"}]){
    const f=fixture();Object.assign(f.card,fields);
    await assert.rejects(openSabyAcknowledgedCard(f),/RECOVERY_OWNER/);
  }
  const f=fixture();let i=0;
  f.read=async()=>({...f.card,title:++i%2?alias.visible_name:alias.full_name});
  await assert.rejects(openSabyAcknowledgedCard(f),/NO_STABLE_PAIR/);
  f.page.url=()=>route+"#fleet";await assert.rejects(openSabyAcknowledgedCard(f),/ROUTE_CHANGED/);
});
test("missing, duplicate, peer, status and document failures are disjoint and redacted",()=>{
  assert.equal(sabyReceiptStatus([old],a),"missing_key");
  assert.equal(sabyReceiptStatus([ready,ready],a),"duplicate_key");
  assert.equal(sabyReceiptStatus([ready,{...pending,receipt_key:b}],a),"foreign_pending");
  assert.equal(sabyReceiptStatus([{...ready,pending:true}],a),"invalid_status");
  assert.equal(sabyReceiptStatus([{...ready,owner_matched:false}],a),"document_owner_unverified");
  const o=fixture().ticket.owner;
  const text="Сведения по контрагенту АТ, ООО (ИНН "+o.inn+")";
  assert.equal(sabyDocumentOwnerStatus(text,o),"matched");
  assert.equal(sabyDocumentOwnerStatus(text.replace("АТ","КТ"),o),"document_name_mismatch");
  assert.equal(sabyDocumentOwnerStatus(text.replace(o.inn,"7702070139"),o),"document_inn_mismatch");
  assert.equal(sabyDocumentOwnerStatus("Файл сформирован",o),"document_caption_missing");
});
function poll(samples,guard=async()=>true){
  let n=0,clock=0;
  const args={ticket:{state:"submitted",receipt_key:a},generation:{key:a,observed:false,deadline:1000,handoff:[pending,old]},
    read:async()=>samples[Math.min(n++,samples.length-1)],now:()=>clock,wait:ms=>{clock+=ms;},verifyRemount:guard};
  return {args,count:()=>n,run:()=>inspectSabyDurablePendingReceipt(args)};
}
test("a clipped row may settle once with two positive same-key snapshots, within the original deadline",async()=>{
  const p=poll([[old],[pending,old],[ready,old],[ready,old]]);
  assert.equal((await p.run()).status,"ready");assert.equal(p.count(),4);
  p.args.read=async()=>[old];await assert.rejects(p.run(),/AMBIGUOUS/);
  const late=poll([[old],[ready,old]]);late.args.generation.deadline=300;
  await assert.rejects(late.run(),/AMBIGUOUS/);
});
test("clipping never authorizes other keys, regression, wrong owner, lost scope or a single positive",async()=>{
  for(const samples of [[[old]],[[old],[ready,old],[old]],[[old],[{...old,receipt_key:c},ready]],
    [[old],[ready,old],[pending,old]],[[old],[{...ready,owner_matched:false},old]],
    [[old],[{...pending,receipt_key:c},ready]],[[{...old,receipt_key:c}],[ready,old]]]){
    await assert.rejects(poll(samples).run(),/AMBIGUOUS/);
  }
  await assert.rejects(poll([[old],[ready,old]],async()=>false).run(),/CARD_CHANGED/);
});
test("an old pending notification cannot be forgotten when clipped after a restart",async()=>{
  let t=0;const logs=[];
  await assert.rejects(collectSabyRecoveryReady({key:a,now:()=>t,timeout:1000,wait:ms=>{t+=ms;},
    read:async()=>t?[ready]:[ready,{...pending,receipt_key:c}],onDiagnostic:x=>logs.push(x)}),/UNAVAILABLE/);
  assert.equal(logs[0].reason,"foreign_pending");assert.equal(logs.at(-1).reason,"baseline_pending");
});

import {mkdtempSync,rmSync} from "node:fs";
import path from "node:path";
import {tmpdir} from "node:os";
import {createHash} from "node:crypto";
import XLSX from "xlsx";
import {createSabyStage12ExcelSession} from "../src/sabyStage12ExcelPipeline.js";
import {openSabyStage12ExportStore} from "../src/sabyStage12ExportStore.js";
import {createSabySerialExportAdapter} from "../src/sabyExportSerialAdapter.js";

test("session restart binds the original pair before history, rejects a changed KPP, then parses once without Save",async t=>{
  const directory=mkdtempSync(path.join(tmpdir(),"saby-recovery-"));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const cfg={directory,account:"fixture",sweepId:randomUUID()},f=fixture(),owner=f.evidence.owner;
  const before=await openSabyStage12ExportStore(cfg);
  const x=await before.queue.reserve(owner,{format:"xlsx",sections:["О компании"],fleet_unavailable:true});
  const key=createHash("sha256").update("saby-export-history-v1\0original").digest("hex");
  await before.persistSupplement(x,{...f.evidence,index:null,mode:"export_first_passive",navigation_total:null});
  await before.queue.submitted(x.id,key);await before.queue.uncertain(x.id,"manual_review");await before.close();
  const book=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([["Наименование поля","Значение"],[],
    ["Полное название",alias.full_name],["Краткое название",alias.visible_name],["ИНН",owner.inn],
    ["КПП",owner.kpp],["Численность сотрудников","12 чел."]]),"О компании");
  const bytes=XLSX.write(book,{type:"buffer",bookType:"xlsx",compression:true});
  let kpp="770201001",history=0,downloads=0,forbidden=0;
  const fail=()=>{forbidden++;assert.fail("no lookup, preparation or submission");};
  const page={...f.page,bringToFront:async()=>{},
    evaluate:async()=>({title:alias.visible_name,text:"Реквизиты\nИНН\n"+owner.inn+"\nКПП\n"+kpp}),
    locator:()=>({filter(){return this;},first(){return this;},count:async()=>1,waitFor:async()=>{},
      evaluate:async()=>{history++;return [{key:"original",title:"Выгрузка: Экспорт сведений по контрагенту",
        ready:true,downloads:1,report:"Сведения по контрагенту АТ, ООО (ИНН "+owner.inn+")"}];}})};
  const events=[];
  const attempt=()=>createSabyStage12ExcelSession({page,context:{},settings:{login:cfg.account},
    sweepId:cfg.sweepId,env:{SABY_STAGE12_EXPORT_STATE_DIR:directory,SABY_STAGE12_LOOKUP_OVERLAP:"owner"},
    onEvent:e=>events.push(e),sessionReady:async()=>true,transferPreflight:async()=>({ok:true}),
    openCard:fail,readEvidence:fail,makeAdapter:opts=>{
      const a=createSabySerialExportAdapter(opts);
      return {recoverReady:a.recoverReady,download:async t=>{
        assert.equal(t.id,x.id);assert.equal(t.receipt_key,key);assert.equal(t.state,"ready");
        downloads++;return {bytes,receipt_key:key};
      },takeCompletedCard:async()=>{},prepareExport:fail,submit:fail};
    }});
  const bad=await attempt();assert(!bad.exportsEnabled);await bad.close();
  assert.equal(events.find(e=>e.stage==="stage12_recovery_blocked")?.phase,"owner");
  assert.equal(history,0);assert.equal(downloads,0);
  kpp=owner.kpp;
  const good=await attempt();await good.close();
  assert.equal(history,2,JSON.stringify(events.map(e=>e.code||e.stage)));
  assert.equal(downloads,1);
  const last=await attempt();await last.close();
  assert.equal(history,2);assert.equal(downloads,1);assert.equal(forbidden,0);
  const saved=await openSabyStage12ExportStore(cfg);
  try{
    const rows=saved.queue.snapshot().items;assert.equal(rows.length,1);
    assert.equal(rows[0].state,"parsed",JSON.stringify(events.map(e=>e.parse_code||e.stage)));
    assert.equal(rows[0].id,x.id);assert.equal(rows[0].receipt_key,key);
    await assert.rejects(saved.queue.reserve(owner,x.selected_request),/DUPLICATE_OWNER/);
  }finally{await saved.close();}
});
