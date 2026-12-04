import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import XLSX from "xlsx";
import {parseSabyExportXlsx} from "../src/sabyExportWorkbook.js";
import {createSabyExportQueue} from "../src/sabyExportQueue.js";
import {runSabyExportPipeline} from "../src/sabyExportPipeline.js";
import {SABY_EXPORT_REQUEST,matchesSabyExportRequest} from "../src/sabyExportPolicy.js";

const hash=x=>createHash("sha256").update(x).digest("hex");
const companies=[{inn:"7707083893",name:"ООО Альфа"},{inn:"7702070139",name:"ООО Бета"},
  {inn:"1000002634",name:"ООО Гамма"}];
const owner=row=>({...row,verified:true,kpp:"770101001",verified_at:"2026-12-01T10:00:00Z",
  source_url:"https://profile.saby.ru/page/contractor-info?id=12345678-1234-1234-1234-"+row.inn.padStart(12,"0")});
const observation=(bytes,o)=>({identity:{status:"matched_export",inn:o.inn,kpp:o.kpp,name:o.name},file_sha256:hash(bytes)});

test("ledger persists intent before submit, rejects duplicate receipt, caps pending exports and blocks replay",async()=>{
  let saved=null;
  const q=createSabyExportQueue({persist:async s=>{saved=s;}});
  await assert.rejects(q.reserve({...owner(companies[0]),verified:false},SABY_EXPORT_REQUEST),/FRESH_OWNER_REQUIRED/);
  const a=await q.reserve(owner(companies[0]),SABY_EXPORT_REQUEST);
  assert.equal(saved.items[0].state,"reserved");
  await assert.rejects(q.reserve(owner(companies[1]),SABY_EXPORT_REQUEST),/RECONCILE_FIRST/);
  await q.submitted(a.id,hash("a"));
  const b=await q.reserve(owner(companies[1]),SABY_EXPORT_REQUEST);
  await assert.rejects(q.submitted(b.id,hash("a")),/SUBMISSION/);
  await q.submitted(b.id,hash("b"));
  await assert.rejects(q.reserve(owner(companies[2]),SABY_EXPORT_REQUEST),/CAPACITY/);
  await assert.rejects(q.ready(b.id,hash("a")),/READY_RECEIPT/);
  await q.ready(b.id,hash("b"));
  await assert.rejects(q.parsed(b.id,hash("b"),observation(Buffer.from("a"),a.owner)),/FILE_OWNER/);
  await q.parsed(b.id,hash("b"),observation(Buffer.from("b"),b.owner));
  assert.equal(q.pending(),1);
  const c=await q.reserve(owner(companies[2]),SABY_EXPORT_REQUEST);
  const resumed=createSabyExportQueue({snapshot:saved,persist:async()=>{}});
  assert.equal(resumed.recoveryRequired(),true);
  assert.equal(c.state,"reserved");
  await assert.rejects(resumed.fallback(c.id,"expired"),/FALLBACK_PROOF/);
});

test("failed checkpoint persistence never authorizes next UI action",async()=>{
  const q=createSabyExportQueue({persist:async()=>{throw Error("disk");}});
  await assert.rejects(q.reserve(owner(companies[0]),SABY_EXPORT_REQUEST),/disk/);
  assert.deepEqual(q.snapshot().items,[]);
});

function harness(){
  let saved=null,operations=0,peak=0;
  const calls=[],parsed=[],pending=new Map();
  const adapterCall=fn=>async(...args)=>{
    operations++;peak=Math.max(peak,operations);
    try{return await fn(...args);}finally{operations--;}
  };
  const adapter={
    openVerified:adapterCall(async row=>{calls.push("open:"+row.inn);return owner(row);}),
    prepareExport:adapterCall(async (o,request)=>{
      assert.deepEqual(request,SABY_EXPORT_REQUEST);
      calls.push("prepare:"+o.inn);
      return structuredClone(request);
    }),
    submit:adapterCall(async (t,request)=>{
      assert.deepEqual(request,SABY_EXPORT_REQUEST);
      assert.deepEqual(saved.export_request,SABY_EXPORT_REQUEST);
      assert.equal(saved.items.find(x=>x.id===t.id).state,"reserved");
      calls.push("submit:"+t.owner.inn);
      const receipt=hash(t.owner.inn);
      pending.set(receipt,0);assert.ok(pending.size<=2);
      return {status:"submitted",receipt_key:receipt,selected_request:structuredClone(request)};
    }),
    poll:adapterCall(async t=>{
      const n=pending.get(t.receipt_key)+1;pending.set(t.receipt_key,n);
      const first=t.owner.inn===companies[0].inn;
      return {status:n>=(first?3:1)?"ready":"pending",receipt_key:t.receipt_key};
    }),
    download:adapterCall(async t=>{
      assert.equal(saved.items.find(x=>x.id===t.id).state,"ready");
      pending.delete(t.receipt_key);
      calls.push("download:"+t.owner.inn);
      return {receipt_key:t.receipt_key,bytes:Buffer.from(t.owner.inn)};
    })
  };
  const opts={companies,adapter,parse:observation,
    persistLedger:async s=>{saved=s;},
    persistObservation:async(t,o)=>parsed.push([t.owner.inn,o.identity.inn]),
    wait:async()=>{}};
  return {opts,calls,parsed,get saved(){return saved;},get peak(){return peak;}};
}
test("asynchronous conveyor submits second export before first is ready; out-of-order results bind to their own ticket",async()=>{
  const h=harness(),out=await runSabyExportPipeline(h.opts);
  assert.equal(out.stopped,null);assert.deepEqual(out.unprocessed,[]);
  assert.equal(h.peak,1); // only one UI operation at once
  assert.ok(h.calls.indexOf("submit:"+companies[1].inn)<h.calls.indexOf("download:"+companies[0].inn));
  assert.equal(h.parsed[0][0],companies[1].inn);
  assert.ok(h.parsed.every(([a,b])=>a===b));
  assert.ok(out.ledger.items.every(x=>x.state==="parsed"));
});
test("uncertain submit and mismatched notification stop without another export; resume does not replay",async()=>{
  for(const mode of ["submit","poll","download"]){
    const h=harness();
    if(mode==="submit")h.opts.adapter.submit=async()=>{throw Error("timeout after click");};
    if(mode==="poll")h.opts.adapter.poll=async()=>({status:"ready",receipt_key:hash("foreign")});
    if(mode==="download")h.opts.adapter.download=async()=>({receipt_key:hash("foreign"),bytes:Buffer.from("x")});
    const out=await runSabyExportPipeline(h.opts);
    assert.ok(out.stopped);
    assert.ok(out.ledger.items.some(x=>x.state==="uncertain"));
    assert.deepEqual(h.parsed,[]);
    const calls=h.calls.length;
    const resumed=await runSabyExportPipeline({...h.opts,snapshot:out.ledger});
    assert.equal(resumed.stopped,"reconciliation_required");assert.equal(h.calls.length,calls);
  }
});
test("definitive parse failure remains fallback, not data or an extra submission",async()=>{
  const h=harness(),out=await runSabyExportPipeline({...h.opts,parse:()=>{throw Error("wrong workbook");}});
  assert.equal(out.stopped,null);assert.deepEqual(h.parsed,[]);
  assert.equal(h.calls.filter(c=>c.startsWith("submit:")).length,3);
  assert.ok(out.ledger.items.every(x=>x.state==="fallback"&&x.reason==="parse_failed"));
});
test("known submitted receipt can resume without repeating an export",async()=>{
  const h=harness();
  const out=await runSabyExportPipeline({...h.opts,maxIdlePolls:1,
    adapter:{...h.opts.adapter,poll:async t=>({status:"pending",receipt_key:t.receipt_key})}});
  assert.equal(out.stopped,"poll_budget_exhausted");
  assert.equal(out.ledger.items.filter(x=>x.state==="submitted").length,2);
  const resumed=await runSabyExportPipeline({...h.opts,snapshot:out.ledger});
  assert.equal(resumed.stopped,null);
  assert.equal(h.calls.filter(c=>c.startsWith("submit:")).length,3);
  assert.ok(resumed.ledger.items.every(x=>x.state==="parsed"));
});

test("exact two-section policy rejects extra, missing or duplicated sections and non-XLSX formats before submission",async()=>{
  for(const selection of [
    {format:"xlsx",sections:["О компании","Автопарк компании","Реквизиты"]},
    {format:"xlsx",sections:["О компании"]},
    {format:"xlsx",sections:["О компании","О компании"]},
    {format:"pdf",sections:[...SABY_EXPORT_REQUEST.sections]},
    null
  ]){
    const h=harness();
    h.opts.adapter.prepareExport=async()=>selection;
    const out=await runSabyExportPipeline(h.opts);
    assert.equal(out.stopped,"selection_unverified");
    assert.deepEqual(out.ledger.items,[]);
    assert.equal(h.calls.some(c=>c.startsWith("submit:")),false);
    assert.equal(matchesSabyExportRequest(selection),false);
  }
  assert.equal(matchesSabyExportRequest({format:"xlsx",sections:[...SABY_EXPORT_REQUEST.sections].reverse()}),true);
});
test("unattested selection after a submit is uncertain and cannot be replayed",async()=>{
  const h=harness();
  h.opts.adapter.submit=async()=>({status:"submitted",receipt_key:hash("unattested")});
  const out=await runSabyExportPipeline(h.opts);
  assert.equal(out.stopped,"submission_uncertain");
  assert.equal(out.ledger.items.length,1);
  assert.equal(out.ledger.items[0].state,"uncertain");
  assert.deepEqual(h.parsed,[]);
  const resumed=await runSabyExportPipeline({...h.opts,snapshot:out.ledger});
  assert.equal(resumed.stopped,"reconciliation_required");
});
test("ledger version and fixed request prevent reinterpreting a legacy four-section cursor",()=>{
  const q=createSabyExportQueue({persist:async()=>{}});
  assert.equal(q.snapshot().version,3);
  assert.deepEqual(q.snapshot().export_request,SABY_EXPORT_REQUEST);
  for(const version of [1,2])assert.throws(()=>createSabyExportQueue({snapshot:{...q.snapshot(),version},persist:async()=>{}}),/CURSOR/);
  assert.throws(()=>createSabyExportQueue({snapshot:{...q.snapshot(),export_request:{format:"xlsx",
    sections:[...SABY_EXPORT_REQUEST.sections,"Реквизиты"]}},persist:async()=>{}}),/CURSOR/);
});

test("disabled fleet selection is durable per ticket, and cannot change after submission",async()=>{
  const onlyAbout={format:"xlsx",sections:["О компании"],fleet_unavailable:true};
  const h=harness();
  const originalSubmit=h.opts.adapter.submit;
  h.opts.adapter.prepareExport=async o=>o.inn===companies[2].inn?onlyAbout:structuredClone(SABY_EXPORT_REQUEST);
  h.opts.adapter.submit=async(t,r)=>{
    if(t.owner.inn!==companies[2].inn)return originalSubmit(t,r);
    assert.deepEqual(t.selected_request,onlyAbout);
    assert.deepEqual(h.saved.items.find(i=>i.id===t.id).selected_request,onlyAbout);
    return {status:"submitted",receipt_key:hash(t.owner.inn),selected_request:SABY_EXPORT_REQUEST};
  };
  const out=await runSabyExportPipeline(h.opts);
  assert.equal(out.stopped,"submission_uncertain");
  assert.deepEqual(out.ledger.items.find(i=>i.owner.inn===companies[2].inn).selected_request,onlyAbout);
  const q=createSabyExportQueue({persist:async()=>{}});
  await assert.rejects(q.reserve(owner(companies[0]),{format:"xlsx",sections:["О компании"]}),/SELECTION_REQUIRED/);
  const t=await q.reserve(owner(companies[0]),onlyAbout);
  assert.deepEqual(t.selected_request,onlyAbout);
  const restored=createSabyExportQueue({snapshot:q.snapshot(),persist:async()=>{}});
  assert.deepEqual(restored.snapshot().items[0].selected_request,onlyAbout);
  assert.equal(restored.recoveryRequired(),true);
});
test("about-only export completes and does not block the rest of the plan",async()=>{
  const onlyAbout={format:"xlsx",sections:["О компании"],fleet_unavailable:true};
  const h=harness();
  const opts={...h.opts,companies:[companies[2]],adapter:{
    ...h.opts.adapter,prepareExport:async()=>onlyAbout,
    submit:async(t,r)=>{assert.deepEqual(r,onlyAbout);return {status:"submitted",receipt_key:hash("about"),selected_request:r};},
    poll:async t=>({status:"ready",receipt_key:t.receipt_key}),
    download:async t=>({receipt_key:t.receipt_key,bytes:Buffer.from(t.owner.inn)})
  }};
  const out=await runSabyExportPipeline(opts);
  assert.equal(out.stopped,null);
  assert.equal(out.ledger.items[0].state,"parsed");
  assert.deepEqual(out.ledger.items[0].selected_request,onlyAbout);
  assert.equal(h.parsed.length,1);
});

test("explicit recovery reuses only the acknowledged failed download, never Save, then continues the original plan",async()=>{
  const h=harness();
  const initial=await runSabyExportPipeline({...h.opts,maxPending:1,adapter:{
    ...h.opts.adapter,poll:async t=>({status:"ready",receipt_key:t.receipt_key}),
    download:async()=>{throw Error("transfer");}
  }});
  assert.equal(initial.stopped,"download_failed");
  const ticket=initial.ledger.items[0];
  assert.equal(ticket.state,"uncertain");
  assert.ok(ticket.receipt_key);
  let recovered=0;
  const adapter={...h.opts.adapter,
    recoverReady:async t=>{recovered++;assert.equal(t.id,ticket.id);return {status:"ready",receipt_key:t.receipt_key};},
    poll:async t=>({status:"ready",receipt_key:t.receipt_key})};
  const out=await runSabyExportPipeline({...h.opts,maxPending:1,adapter,snapshot:initial.ledger,recoverDownload:true});
  assert.equal(recovered,1);
  assert.equal(out.stopped,null);
  assert.ok(out.ledger.items.every(t=>t.state==="parsed"));
  assert.equal(h.calls.filter(c=>c==="submit:"+ticket.owner.inn).length,1);
  assert.equal(h.calls.filter(c=>c.startsWith("submit:")).length,3);
  assert.equal(out.ledger.items[0].id,ticket.id);
});
test("no recovery on a missing or foreign receipt, or an uncertain Save, even with explicit opt-in",async()=>{
  const h=harness();
  const initial=await runSabyExportPipeline({...h.opts,maxPending:1,adapter:{...h.opts.adapter,
    poll:async t=>({status:"ready",receipt_key:t.receipt_key}),download:async()=>{throw Error("transfer");}}});
  const calls=h.calls.length;
  const adapter={...h.opts.adapter,recoverReady:async()=>({status:"ready",receipt_key:hash("foreign")})};
  const blocked=await runSabyExportPipeline({...h.opts,maxPending:1,adapter,snapshot:initial.ledger,recoverDownload:true});
  assert.equal(blocked.stopped,"reconciliation_required");assert.deepEqual(blocked.ledger,initial.ledger);
  assert.equal(h.calls.length,calls);
  const bad=structuredClone(initial.ledger);bad.items[0].reason="submission_uncertain";
  let invoked=false;
  const out=await runSabyExportPipeline({...h.opts,maxPending:1,adapter:{...adapter,recoverReady:async()=>{invoked=true;}},
    snapshot:bad,recoverDownload:true});
  assert.equal(out.stopped,"reconciliation_required");assert.equal(invoked,false);
});

function manualFixture(ticket){
  const b=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([
    ["Наименование поля","Значение"],["Полное название",ticket.owner.name],
    ["Краткое название",ticket.owner.name],["ИНН",ticket.owner.inn],["КПП",ticket.owner.kpp],
    ["Численность сотрудников","12 чел."],["Телефоны","+7 (495) 123-45-67"]]),"О компании");
  XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([
    ["Категория","Марка","Модель","Год выпуска","VIN номер","Данные опубликованы"],
    ["Грузовые","КАМАЗ","5490","2020","","16.08.2026"]]),"Автопарк компании");
  return Buffer.from(XLSX.write(b,{type:"buffer",bookType:"xlsx"}));
}
test("operator handoff records provenance and never replays the acknowledged receipt",async()=>{
  const h=harness();
  const initial=await runSabyExportPipeline({...h.opts,maxPending:1,adapter:{...h.opts.adapter,
    poll:async t=>({status:"ready",receipt_key:t.receipt_key}),download:async()=>{throw Error("transfer");}}});
  const t=initial.ledger.items[0],bytes=manualFixture(t),sha=hash(bytes),events=[],sources=[];
  let prepared=0;
  const out=await runSabyExportPipeline({...h.opts,maxPending:1,snapshot:initial.ledger,
    adapter:{...h.opts.adapter,recoverReady:async()=>{throw Error("must not recover via UI");},
      poll:async x=>({status:"ready",receipt_key:x.receipt_key})},
    parse:(b,o,x)=>x.id===t.id?parseSabyExportXlsx(b,o,{expectedSelection:x.selected_request}):observation(b,o),
    operatorRecovery:{confirmed:true,bytes,expected_sha256:sha,receipt_key:t.receipt_key,
      prepare:async x=>{assert.equal(x.id,t.id);prepared++;}},
    persistObservation:async(x,o)=>{sources.push([x.owner.inn,o.file_source]);},
    onDiagnostic:e=>events.push(e)
  });
  assert.equal(out.stopped,null);
  assert.equal(prepared,1);
  assert.equal(out.ledger.items[0].file_source,"operator_supplied");
  assert.equal(out.ledger.items[0].file_sha256,sha);
  assert.equal(out.ledger.items[0].receipt_key,t.receipt_key);
  assert.equal(out.ledger.items[0].id,t.id);
  assert.ok(out.ledger.items.slice(1).every(x=>x.state==="parsed"&&!x.file_source));
  assert.equal(h.calls.filter(c=>c==="submit:"+t.owner.inn).length,1);
  assert.equal(h.calls.filter(c=>c==="download:"+t.owner.inn).length,0);
  assert.deepEqual(sources[0],[t.owner.inn,"operator_supplied"]);
  assert.equal(events.find(x=>x.stage==="operator_file_reconciled").automated_download,false);
  assert.equal(createSabyExportQueue({snapshot:out.ledger,maxPending:1,persist:async()=>{}}).snapshot().items[0].file_source,"operator_supplied");
});
test("manual handoff with wrong hash, receipt, workbook owner or uncertain Save cannot authorize another action",async()=>{
  const h=harness(),initial=await runSabyExportPipeline({...h.opts,maxPending:1,adapter:{...h.opts.adapter,
    poll:async t=>({status:"ready",receipt_key:t.receipt_key}),download:async()=>{throw Error("transfer");}}});
  const t=initial.ledger.items[0],bytes=manualFixture(t),badBytes=manualFixture({...t,owner:{...t.owner,inn:"7702070139"}});
  const calls=h.calls.length;
  let prepared=0;
  const proof={confirmed:true,bytes,expected_sha256:hash(bytes),receipt_key:t.receipt_key,prepare:async()=>{prepared++;}};
  for(const changed of [{expected_sha256:hash("wrong")},{receipt_key:hash("wrong")},
    {bytes:badBytes,expected_sha256:hash(badBytes)}]){
    const x=await runSabyExportPipeline({...h.opts,maxPending:1,snapshot:initial.ledger,
      operatorRecovery:{...proof,...changed}});
    assert.equal(x.stopped,"reconciliation_required");assert.deepEqual(x.ledger,initial.ledger);
  }
  const bad=structuredClone(initial.ledger);bad.items[0].reason="submission_uncertain";
  const x=await runSabyExportPipeline({...h.opts,maxPending:1,snapshot:bad,operatorRecovery:proof});
  assert.equal(x.stopped,"reconciliation_required");
  assert.equal(prepared,0);assert.equal(h.calls.length,calls);
});

test("continuing a parsed prefix after card_open_error submits only the original unsubmitted suffix",async()=>{
  const h=harness(),open=h.opts.adapter.openVerified;
  const first=await runSabyExportPipeline({...h.opts,maxPending:1,adapter:{
    ...h.opts.adapter,openVerified:async row=>{
      if(row.inn===companies[1].inn)throw Error("SABY_EXPORT_OWNER_CHANGED");
      return open(row);
    }
  }});
  assert.equal(first.stopped,"card_open_error");
  assert.deepEqual(first.review,[{inn:companies[1].inn,reason:"card_unavailable"}]);
  assert.deepEqual(first.unprocessed,[companies[2].inn]);
  assert.equal(first.ledger.items.length,1);
  assert.equal(first.ledger.items[0].state,"parsed");
  const prior=structuredClone(first.ledger.items[0]);
  const result=await runSabyExportPipeline({...h.opts,maxPending:1,snapshot:first.ledger});
  assert.equal(result.stopped,null);
  assert.deepEqual(result.review,[]);
  assert.deepEqual(result.unprocessed,[]);
  assert.deepEqual(result.ledger.items[0],prior);
  assert.ok(result.ledger.items.every(t=>t.state==="parsed"));
  for(const company of companies){
    assert.equal(h.calls.filter(c=>c==="submit:"+company.inn).length,1);
    assert.equal(h.calls.filter(c=>c==="download:"+company.inn).length,1);
  }
});

test("pilot defers only classified company-local pre-submit error and proceeds without its Save",async()=>{
  const h=harness(),open=h.opts.adapter.openVerified,records=[];
  const opts={...h.opts,maxPending:1,adapter:{...h.opts.adapter,
    openVerified:async row=>{
      if(row.inn===companies[1].inn)throw Error("company-only");
      return open(row);
    }
  },classifyCardError:e=>e.message==="company-only"?"card_legal_name_unverified":null,
    persistDeferred:async r=>records.push(r)};
  const result=await runSabyExportPipeline(opts);
  assert.equal(result.stopped,null);
  assert.deepEqual(result.unprocessed,[]);
  assert.deepEqual(result.review,[{inn:companies[1].inn,reason:"card_legal_name_unverified"}]);
  assert.deepEqual(records,result.review);
  assert.deepEqual(result.ledger.items.map(t=>t.owner.inn),[companies[0].inn,companies[2].inn]);
  assert.ok(!h.calls.includes("submit:"+companies[1].inn));
  assert.ok(h.calls.includes("download:"+companies[2].inn));
  const before=h.calls.length;
  const again=await runSabyExportPipeline({...opts,snapshot:result.ledger,priorDeferred:records});
  assert.equal(again.stopped,null);assert.deepEqual(again.review,records);assert.equal(h.calls.length,before);
});
test("failed durable deferral and unknown/systemic open errors stop before any next Save",async()=>{
  for(const writeFails of [false,true]){
    const h=harness(),open=h.opts.adapter.openVerified;
    const opts={...h.opts,maxPending:1,adapter:{...h.opts.adapter,
      openVerified:async row=>{
        if(row.inn===companies[1].inn)throw Error("failure");
        return open(row);
      }
    },classifyCardError:()=>writeFails?"card_legal_name_unverified":null,
      persistDeferred:async()=>{throw Error("disk");}};
    if(writeFails)await assert.rejects(runSabyExportPipeline(opts),/disk/);
    else assert.equal((await runSabyExportPipeline(opts)).stopped,"card_open_error");
    assert.equal(h.calls.filter(c=>c.startsWith("submit:")).length,1);
    assert.ok(!h.calls.includes("open:"+companies[2].inn));
  }
});

test("pre-reservation recovery repeats only the unsaved row, preserves prior receipts and never retries uncertain Save",async()=>{
  const h=harness(),open=h.opts.adapter.openVerified,prepare=h.opts.adapter.prepareExport;
  let resets=0,opens=0;
  const result=await runSabyExportPipeline({...h.opts,maxPending:1,adapter:{
    ...h.opts.adapter,openVerified:async row=>{if(row.inn===companies[1].inn)opens++;return open(row);},
    prepareExport:async (o,r)=>{if(o.inn===companies[1].inn&&opens===1)throw Error("pre-select");return prepare(o,r);}
  },recoverPreSubmit:async ({phase,error})=>{assert.equal(phase,"selection");assert.equal(error.message,"pre-select");resets++;return true;}});
  assert.equal(result.stopped,null);assert.equal(resets,1);assert.equal(opens,2);
  assert.ok(result.ledger.items.every(t=>t.state==="parsed"));
  for(const c of companies)assert.equal(h.calls.filter(x=>x==="submit:"+c.inn).length,1);
  const x=harness();let retried=0;
  const bad=await runSabyExportPipeline({...x.opts,maxPending:1,adapter:{...x.opts.adapter,submit:async()=>{throw Error("ambiguous");}},
    recoverPreSubmit:async()=>{retried++;return true;}});
  assert.equal(bad.stopped,"submission_uncertain");assert.equal(retried,0);
});
test("three consecutive company-local deferrals stop the circuit, retain every durable review",async()=>{
  const h=harness(),deferred=[];
  const result=await runSabyExportPipeline({...h.opts,maxPending:1,adapter:{
    ...h.opts.adapter,openVerified:async()=>{throw Error("company");}
  },classifyCardError:()=>"search_confirmed_empty",persistDeferred:async r=>deferred.push(r)});
  assert.equal(result.stopped,"company_review_circuit");assert.equal(result.ledger.items.length,0);
  assert.deepEqual(result.review,deferred);assert.equal(deferred.length,3);assert.equal(h.calls.length,0);
});

test("rejected exact receipt is durably diagnosed before terminal fallback and never replayed",async()=>{
  const h=harness(),rejected=[];
  const r=await runSabyExportPipeline({...h.opts,maxPending:1,
    parse:(bytes,o)=>{if(o.inn===companies[0].inn)throw Error("SABY_EXPORT_IDENTITY_MISMATCH_KPP");return observation(bytes,o);},
    persistRejected:async(t,d)=>{assert.equal(t.state,"ready");rejected.push({id:t.id,...d});}});
  assert.equal(r.stopped,null);
  assert.equal(r.ledger.items[0].state,"fallback");
  assert.equal(r.ledger.items[0].reason,"parse_failed");
  assert.equal(rejected.length,1);assert.equal(rejected[0].reason,"SABY_EXPORT_IDENTITY_MISMATCH_KPP");
  assert.match(rejected[0].file_sha256,/^[a-f0-9]{64}$/);
  assert.equal(h.calls.filter(c=>c==="submit:"+companies[0].inn).length,1);
});

test("single-visit callback is after durable terminal receipt, before next card, never on failed transfer",async()=>{
  for(const rejection of [false,true]){
    const h=harness();
    if(rejection)h.opts.parse=(bytes,o)=>{if(o.inn===companies[0].inn)throw Error("SABY_EXPORT_IDENTITY_MISMATCH_KPP");return observation(bytes,o);};
    const out=await runSabyExportPipeline({...h.opts,maxPending:1,afterTerminal:async(t,o)=>{
      assert.equal(h.saved.items.find(x=>x.id===t.id).state,t.state);
      assert.equal(t.state,o?"parsed":"fallback");
      h.calls.push("supplement:"+t.owner.inn);
    }});
    assert.equal(out.stopped,null);
    assert.ok(h.calls.indexOf("supplement:"+companies[0].inn)<h.calls.indexOf("open:"+companies[1].inn));
    assert.equal(h.calls.filter(x=>x.startsWith("submit:")).length,3);
  }
  const h=harness();h.opts.adapter.download=async()=>{throw Error("transfer");};
  let used=0;const stopped=await runSabyExportPipeline({...h.opts,maxPending:1,afterTerminal:async()=>used++});
  assert.equal(used,0);assert.equal(stopped.stopped,"download_failed");
});
test("failed same-visit supplement preserves exact parsed receipt and prevents another Save",async()=>{
  const h=harness();
  const out=await runSabyExportPipeline({...h.opts,maxPending:1,afterTerminal:async()=>{throw Error("disk");}});
  assert.equal(out.stopped,"post_terminal_error");assert.equal(out.ledger.items[0].state,"parsed");
  assert.equal(h.calls.filter(x=>x.startsWith("submit:")).length,1);
  assert.deepEqual(out.unprocessed,companies.slice(1).map(r=>r.inn));
  await assert.rejects(runSabyExportPipeline({...h.opts,afterTerminal:async()=>{}}),/INLINE_CONFIG/);
  await assert.rejects(runSabyExportPipeline({...h.opts,maxPending:1,snapshot:out.ledger,afterTerminal:async()=>{}}),/INLINE_CONFIG/);
});

test("explicit validated-terminal continuation never reopens or submits earlier receipts",async()=>{
  const h=harness();
  const first=await runSabyExportPipeline({...h.opts,companies:companies.slice(0,1),maxPending:1,
    afterTerminal:async()=>{}});
  const resumed=harness(),called=[];
  const out=await runSabyExportPipeline({...resumed.opts,maxPending:1,snapshot:first.ledger,
    resumeTerminalSnapshot:true,afterTerminal:async t=>called.push(t.owner.inn)});
  assert.equal(out.stopped,null);
  assert.deepEqual(called,companies.slice(1).map(r=>r.inn));
  assert.ok(!resumed.calls.includes("open:"+companies[0].inn));
  assert.equal(resumed.calls.filter(x=>x.startsWith("submit:")).length,2);
  const bad=structuredClone(first.ledger);bad.items[0].state="ready";delete bad.items[0].file_sha256;
  await assert.rejects(runSabyExportPipeline({...resumed.opts,maxPending:1,snapshot:bad,
    resumeTerminalSnapshot:true,afterTerminal:async()=>{}}),/INLINE_RESUME_RECEIPT/);
});

test("serial pending receipt is durable before polling, and no next company opens before terminal state",async()=>{
  const h=harness();h.opts.adapter.maxPending=1;
  const poll=h.opts.adapter.poll,open=h.opts.adapter.openVerified;
  let polls=0;
  h.opts.adapter.poll=async t=>{
    polls++;
    assert.equal(h.saved.items.find(x=>x.id===t.id).state,"submitted");
    assert.equal(h.saved.items.find(x=>x.id===t.id).receipt_key,t.receipt_key);
    return poll(t);
  };
  h.opts.adapter.openVerified=async row=>{
    assert.ok((h.saved?.items||[]).every(x=>x.state==="parsed"));
    return open(row);
  };
  const out=await runSabyExportPipeline({...h.opts,maxPending:1});
  assert.equal(out.stopped,null);assert.ok(polls>3);
  assert.ok(out.ledger.items.every(x=>x.state==="parsed"));
  const broken=harness();broken.opts.adapter.maxPending=1;
  broken.opts.adapter.poll=async t=>{
    assert.equal(broken.saved.items[0].receipt_key,t.receipt_key);
    throw Error("missing pending key");
  };
  const failed=await runSabyExportPipeline({...broken.opts,maxPending:1});
  assert.equal(failed.stopped,"manual_review");assert.equal(failed.ledger.items[0].state,"uncertain");
  assert.equal(failed.ledger.items[0].receipt_key,hash(companies[0].inn));
  assert.equal(broken.calls.filter(x=>x.startsWith("submit:")).length,1);
});

test("read-only overlap starts only after durable submitted receipt, and retains serial Save/terminal ordering",async()=>{
  const h=harness(),events=[];
  const out=await runSabyExportPipeline({...h.opts,maxPending:1,
    afterSubmitted:async(t,next)=>{
      assert.equal(h.saved.items.find(i=>i.id===t.id).state,"submitted");
      assert.equal(h.saved.items.filter(i=>i.state==="submitted").length,1);
      events.push(["submitted",t.owner.inn,next?.inn??null]);
    },
    afterTerminal:async t=>{
      assert.equal(h.saved.items.find(i=>i.id===t.id).state,"parsed");
      events.push(["terminal",t.owner.inn]);
    }});
  assert.equal(out.stopped,null);
  assert.deepEqual(events,companies.flatMap((r,i)=>[
    ["submitted",r.inn,companies[i+1]?.inn??null],["terminal",r.inn]
  ]));
  assert.equal(h.peak,1);
});
test("overlap hook failure drains acknowledged receipt and prevents later Save",async()=>{
  const h=harness();
  const out=await runSabyExportPipeline({...h.opts,maxPending:1,afterTerminal:async()=>{},
    afterSubmitted:()=>{throw Error("overlap unavailable");}});
  assert.equal(out.stopped,"post_terminal_error");
  assert.equal(out.ledger.items.length,1);
  assert.equal(out.ledger.items[0].state,"parsed");
  assert.equal(h.calls.filter(c=>c.startsWith("submit:")).length,1);
});
test("overlap never starts for an uncertain or unpersisted submit",async()=>{
  for(const kind of ["submit","disk"]){
    const h=harness();let starts=0;
    if(kind==="submit")h.opts.adapter.submit=async()=>{throw Error("uncertain");};
    else {
      const persist=h.opts.persistLedger;
      h.opts.persistLedger=async state=>{
        if(state.items.some(t=>t.state==="submitted"))throw Error("disk");
        await persist(state);
      };
    }
    const out=await runSabyExportPipeline({...h.opts,maxPending:1,afterTerminal:async()=>{},
      afterSubmitted:()=>{starts++;}});
    assert.equal(starts,0);assert.equal(out.stopped,"submission_uncertain");
  }
});
