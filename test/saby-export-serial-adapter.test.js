import test from "node:test";
import assert from "node:assert/strict";
import {matchSabyExportDocumentOwner,matchSabyExportFilename,projectSabySerialHistory,
  selectSabySerialPending,inspectSabySerialReady,createSabySerialExportAdapter,
  stableSabySerialReadyWindow,selectSabySerialFastReady,settleSabyCompletedUi,
  mergeSabySerialBaseline,readySabySerialBaseline,classifySabyExportNotice,collectSabySerialBaseline,collectSabyRecoveryReady,readSabyDownloadBytes,canRecoverSabyDownload,classifySabyDownloadFailure} from "../src/sabyExportSerialAdapter.js";
import {runSabyExportPipeline} from "../src/sabyExportPipeline.js";
const owner={inn:"7707083893",name:"ООО Альфа"};
const title="Выгрузка: Экспорт сведений по контрагенту";
const label="Сведения по контрагенту Альфа, ООО (ИНН 7707083893)";
const old={key:"old",title,ready:true,downloads:1,report:"Сформирована печатная форма "+label};
const pending={key:"new",title,ready:false,downloads:0,report:""};
const ready={...pending,ready:true,downloads:1,report:old.report};
test("document row and filename require the same exact INN and legal name",()=>{
  assert.equal(matchSabyExportDocumentOwner(old.report,owner),true);
  assert.equal(matchSabyExportFilename(label+".xlsx",owner),true);
  assert.equal(matchSabyExportFilename(label+" (1).xlsx",owner),true);
  for(const value of [label.replace("Альфа","Альфа-Трейд"),label.replace(owner.inn,"7702070139"),"Альфа",label+" "+label.replace(owner.inn,"7702070139")])
    assert.equal(matchSabyExportDocumentOwner(value,owner),false);
  for(const value of [label+".pdf","../"+label+".xlsx",label+".xlsm",label+".xlsx.exe"])
    assert.equal(matchSabyExportFilename(value,owner),false);
});
test("fresh incomplete row and same-key ready owner, not a stale ready report or foreign row",()=>{
  const base=projectSabySerialHistory([old],owner);
  const a=projectSabySerialHistory([pending,old],owner);
  const b=projectSabySerialHistory([ready,old],owner);
  const key=selectSabySerialPending(base,a);
  assert.equal(key,a[0].receipt_key);
  assert.equal(inspectSabySerialReady(a,key),"pending");
  assert.equal(inspectSabySerialReady(b,key),"ready");
  assert.equal(selectSabySerialPending(base,b),null);
  assert.equal(selectSabySerialPending(null,a),null);
  assert.equal(selectSabySerialPending(null,a,{allowNoBaseline:true}),key);
  assert.equal(selectSabySerialPending(base,[a[0]]),null);
  assert.equal(selectSabySerialPending(a,a),null);
  assert.equal(inspectSabySerialReady(projectSabySerialHistory([{...ready,report:old.report.replace(owner.inn,"7702070139")}],owner),key),"ambiguous");
  assert.equal(inspectSabySerialReady(projectSabySerialHistory([ready,{...pending,key:"other"}],owner),key),"ambiguous");
  assert.throws(()=>projectSabySerialHistory([old,old],owner),/HISTORY_DUPLICATE/);
  assert.throws(()=>projectSabySerialHistory([{...pending,downloads:2}],owner),/HISTORY_AMBIGUOUS_STATUS/);
  assert.ok(!JSON.stringify(b).includes(label));
});
test("exclusive session and serial capacity are mandatory before any browser action",async()=>{
  assert.throws(()=>createSabySerialExportAdapter({page:{},openVerifiedCard:async()=>{}}),/CONFIG/);
  let opened=0;
  const adapter=createSabySerialExportAdapter({page:{},exclusiveSession:true,openVerifiedCard:async()=>{opened++;}});
  assert.equal(adapter.maxPending,1);
  await assert.rejects(runSabyExportPipeline({companies:[owner],adapter,persistLedger:async()=>{},persistObservation:async()=>{}}),/ADAPTER_CAPACITY/);
  assert.equal(opened,0);
});

test("old notification state is classified from the actual V2 success/secondary classes and ready message",()=>{
  assert.equal(classifySabyExportNotice({header_count:1,success:true,secondary:false,ready_message:true}),"ready");
  assert.equal(classifySabyExportNotice({header_count:1,success:false,secondary:true,ready_message:false}),"pending");
  for(const e of [
    {header_count:0,success:true,secondary:false,ready_message:true},
    {header_count:2,success:true,secondary:false,ready_message:true},
    {header_count:1,success:true,secondary:true,ready_message:true},
    {header_count:1,success:true,secondary:false,ready_message:false},
    {header_count:1,success:false,secondary:true,ready_message:true}
  ])assert.equal(classifySabyExportNotice(e),"unknown");
});
test("virtualized preexisting pending receipt cannot disappear into a clean baseline",()=>{
  const base=projectSabySerialHistory([old,pending],owner);
  const clipped=projectSabySerialHistory([old],owner);
  const known=mergeSabySerialBaseline(base,clipped);
  assert.equal(known.length,2);
  assert.equal(readySabySerialBaseline(known,clipped),false);
  const done=projectSabySerialHistory([ready,old],owner);
  const all=mergeSabySerialBaseline(known,done);
  assert.equal(readySabySerialBaseline(all,done),true);
  assert.equal(selectSabySerialPending(all,base),null);
  assert.throws(()=>mergeSabySerialBaseline(all,base),/BASELINE_REGRESSION/);
  assert.throws(()=>mergeSabySerialBaseline(clipped,projectSabySerialHistory([{...old,key:"other"}],owner)),/BASELINE_DISCONTINUITY/);
});
test("preexisting history waits for stable positive ready state without any export operations",async()=>{
  const snapshots=[
    [],
    projectSabySerialHistory([old,pending],owner),
    projectSabySerialHistory([old],owner),
    projectSabySerialHistory([old,ready],owner),
    projectSabySerialHistory([old],owner)
  ];
  const events=[];
  let reads=0;
  const baseline=await collectSabySerialBaseline({
    read:async()=>snapshots[Math.min(reads++,snapshots.length-1)],
    timeout:10000,wait:async()=>{},onDiagnostic:e=>events.push(e)
  });
  assert.equal(reads,5);
  assert.equal(baseline.length,2);
  assert.equal(baseline.every(r=>r.ready),true);
  assert.equal(events.at(-1).stable,true);
  assert.equal(events[2].pending,1);
  assert.ok(!JSON.stringify(events).includes("receipt_key"));
  let count=0;
  await assert.rejects(collectSabySerialBaseline({
    read:async()=>{count++;return projectSabySerialHistory([old,pending],owner);},
    timeout:10000,wait:async()=>{}
  }),/BASELINE_UNRESOLVED/);
  assert.ok(count<=120);
});

test("completed bounded invalid ZIP reaches strict parser; transfer/path failures are safely classified",async()=>{
  const bytes=Buffer.from("not a zip"),events=[];
  let deleted=0,closed=0;
  const make=()=>({suggestedFilename:()=>label+".xlsx",failure:async()=>null,path:async()=>"/private/mock",
    cancel:async()=>{},delete:async()=>{deleted++;}});
  const file=()=>({stat:async()=>({isFile:()=>true,size:bytes.length}),close:async()=>{closed++;},
    read:async(dst,start,len,pos)=>{
      const n=Math.max(0,Math.min(len,bytes.length-pos));
      bytes.copy(dst,start,pos,pos+n);return {bytesRead:n};
    }});
  const result=await readSabyDownloadBytes(make(),owner,2000,{onDiagnostic:e=>events.push(e),openFile:async()=>file()});
  assert.deepEqual(result,bytes);assert.equal(deleted,1);assert.equal(closed,1);
  assert.equal(events.at(-1).phase,"bytes_ready");
  await assert.rejects(readSabyDownloadBytes({...make(),failure:async()=>"private URL"},owner,2000,
    {onDiagnostic:e=>events.push(e),openFile:async()=>{throw Error("must not open");}}),/DOWNLOAD_TRANSFER_FAILED/);
  await assert.rejects(readSabyDownloadBytes({...make(),path:async()=>{throw Error("private path");}},owner,2000,
    {onDiagnostic:e=>events.push(e)}),/DOWNLOAD_PATH_FAILED/);
  assert.ok(!JSON.stringify(events).includes("private"));
});
test("recovery requires a persisted failed-download receipt; no uncertain Save or missing key",async()=>{
  const ticket={id:"00000000-0000-4000-8000-000000000001",state:"uncertain",reason:"download_failed",
    receipt_key:"a".repeat(64),owner:{...owner,kpp:"770101001",source_url:"https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000001"}};
  assert.equal(canRecoverSabyDownload(ticket),true);
  assert.equal(canRecoverSabyDownload({...ticket,reason:"submission_uncertain"}),false);
  assert.equal(canRecoverSabyDownload({...ticket,receipt_key:null}),false);
  let opened=0;
  const adapter=createSabySerialExportAdapter({page:{},exclusiveSession:true,openVerifiedCard:async()=>{opened++;}});
  await assert.rejects(adapter.recoverReady({...ticket,reason:"submission_uncertain"}),/RECOVERY_TICKET/);
  assert.equal(opened,0);
});

test("transfer diagnostics preserve cancellation or an exact Chromium error code, not sensitive error text",()=>{
  assert.equal(classifySabyDownloadFailure(null),"none");
  assert.equal(classifySabyDownloadFailure("canceled"),"canceled");
  assert.equal(classifySabyDownloadFailure("net::ERR_CONNECTION_RESET"),"ERR_CONNECTION_RESET");
  for(const text of ["https://example.test/secret?token=private","net::ERR_FAILED private",{},undefined])
    assert.equal(classifySabyDownloadFailure(text),"unclassified");
});

test("known persisted receipt is excluded even on explicitly unbaselined isolated first Save",()=>{
  const rows=projectSabySerialHistory([old,pending],owner),key=rows.find(x=>x.pending).receipt_key;
  assert.equal(selectSabySerialPending(null,rows,{allowNoBaseline:true}),key);
  assert.equal(selectSabySerialPending(null,rows,{allowNoBaseline:true,excludedReceiptKeys:[key]}),null);
});

import {canReuseSabyCompletedHistory} from "../src/sabyExportSerialAdapter.js";
test("reuse only two freshly ready exact own completed receipts and no unknown/pending keys",()=>{
  const current=projectSabySerialHistory([old,ready],owner),key=current[1].receipt_key;
  const known=mergeSabySerialBaseline([],current);
  assert.equal(canReuseSabyCompletedHistory(known,[current,current],key),true);
  assert.equal(canReuseSabyCompletedHistory(known,[current],key),false);
  assert.equal(canReuseSabyCompletedHistory(known,[current,current.slice(0,1)],key),false);
  assert.equal(canReuseSabyCompletedHistory(known,[projectSabySerialHistory([old,pending],owner),current,current],key),false);
  const other=projectSabySerialHistory([old,ready,{...ready,key:"different"}],owner);
  assert.equal(canReuseSabyCompletedHistory(known,[other,current,current],key),false);
  const foreign=projectSabySerialHistory([old,{...ready,report:old.report.replace(owner.inn,"7702070139")}],owner);
  assert.equal(canReuseSabyCompletedHistory(known,[foreign,foreign],key),false);
});

import {inspectSabyDurablePendingReceipt} from "../src/sabyExportSerialAdapter.js";
test("durably recorded pending receipt permits one passive read, then only its own ready state",async()=>{
  const base=projectSabySerialHistory([old,pending],owner),key=base[1].receipt_key;
  const ticket={state:"submitted",receipt_key:key};
  const generation={key,deadline:1000,observed:false};let reads=0,observations=0,clock=100;
  const read=async()=>++reads<3?base:projectSabySerialHistory([old,ready],owner);
  const args={ticket,generation,read,observe:async()=>{observations++;},now:()=>clock};
  assert.equal((await inspectSabyDurablePendingReceipt(args)).status,"pending");
  assert.equal((await inspectSabyDurablePendingReceipt(args)).status,"pending");
  assert.equal((await inspectSabyDurablePendingReceipt(args)).status,"ready");
  assert.equal(observations,1);
  await assert.rejects(inspectSabyDurablePendingReceipt({...args,ticket:{...ticket,state:"reserved"}}),/DURABLE_PENDING_CONFIG/);
  await assert.rejects(inspectSabyDurablePendingReceipt({...args,read:async()=>projectSabySerialHistory([old],owner)}),/AMBIGUOUS/);
  await assert.rejects(inspectSabyDurablePendingReceipt({...args,read:async()=>projectSabySerialHistory([ready,{...pending,key:"other"}],owner)}),/AMBIGUOUS/);
  clock=1000;
  await assert.rejects(inspectSabyDurablePendingReceipt(args),/RECEIPT_TIMEOUT/);
});

test("fast READY requires exclusive fresh notice, stable single prepend and exact owner",()=>{
  const readyRow=(n,matched=false)=>({receipt_key:n.toString(16).padStart(64,"0"),ready:true,pending:false,owner_matched:matched});
  const before=[1,2,3,4].map(n=>readyRow(n)),known=[...before,readyRow(5)];
  const fresh=readyRow(9,true),after=[fresh,...before.slice(0,3)];
  const args={before,known,after,confirmation:structuredClone(after),notice:{state:"pending"}};
  assert.deepEqual(stableSabySerialReadyWindow([before,before]),before);
  assert.equal(stableSabySerialReadyWindow([before,[...before].reverse()]),null);
  assert.equal(selectSabySerialFastReady(args),fresh.receipt_key);
  assert.equal(selectSabySerialFastReady({...args,notice:{state:"ready",owner_matched:true}}),fresh.receipt_key);
  const variants=[
    {before:null},{known:null},{notice:null},{notice:{state:"unknown"}},
    {notice:{state:"ready",owner_matched:false}},
    {excludedReceiptKeys:[fresh.receipt_key]},{known:[...known,fresh]},
    {confirmation:[fresh,...before.slice(0,2),readyRow(5)]},
    {after:[fresh,readyRow(5),...before.slice(0,2)],confirmation:[fresh,readyRow(5),...before.slice(0,2)]},
    {after:[...before.slice(0,3),fresh],confirmation:[...before.slice(0,3),fresh]},
    {after:[{...fresh,owner_matched:false},...before.slice(0,3)]},
    {confirmation:[fresh,{...before[0],owner_matched:true},...before.slice(1,3)]},
    {confirmation:[fresh,{...before[0],pending:true,ready:false},...before.slice(1,3)]},
    {after:[fresh,...before.slice(0,2)],confirmation:[fresh,...before.slice(0,2)]}
  ];
  for(const v of variants)assert.equal(selectSabySerialFastReady({...args,...v}),null,JSON.stringify(v));
  assert.equal(selectSabySerialFastReady({...args,after:[fresh,...before],confirmation:[fresh,...before]}),fresh.receipt_key);
});

test("completed receipt with quiet UI does not incur an extra wait or reconciliation",async()=>{
  let reconciles=0;
  assert.equal(await settleSabyCompletedUi({reconcile:async()=>{reconciles++;},quiet:async()=>true,
    sameRoute:()=>true,wait:async()=>assert.fail("no wait on normal path")}),true);
  assert.equal(reconciles,1);
});
test("transient late notification or history remount may settle without another reconciliation",async()=>{
  let reads=0,reconciles=0;const events=[];
  assert.equal(await settleSabyCompletedUi({reconcile:async()=>{reconciles++;},
    quiet:async()=>++reads===2,sameRoute:()=>true,wait:async ms=>assert.equal(ms,150),
    onEvent:e=>events.push(e)}),true);
  assert.equal(reconciles,1);assert.equal(events[0].stage,"stage12_completed_ui_recheck");
});
test("known terminal UI may be reconciled once more, never loop or suppress an uncertain history",async()=>{
  for(const clears of [true,false]){
    let reconciles=0;
    const run=settleSabyCompletedUi({reconcile:async()=>{reconciles++;},
      quiet:async()=>clears&&reconciles===2,sameRoute:()=>true,wait:async()=>{}});
    if(clears)assert.equal(await run,true);
    else await assert.rejects(run,/INLINE_HISTORY/);
    assert.equal(reconciles,2);
  }
  let calls=0;
  await assert.rejects(settleSabyCompletedUi({reconcile:async()=>{if(++calls===2)throw Error("PENDING_RECEIPT");},
    quiet:async()=>false,sameRoute:()=>true,wait:async()=>{}}),/PENDING_RECEIPT/);
  assert.equal(calls,2);
});
test("late UI on a different card cannot authorize a repeated reconciliation",async()=>{
  let calls=0;
  await assert.rejects(settleSabyCompletedUi({reconcile:async()=>{calls++;},quiet:async()=>false,
    sameRoute:()=>false,wait:async()=>assert.fail("foreign route")}),/INLINE_HISTORY/);
  assert.equal(calls,1);
});

test("Ryazan restart regression: exact ready first observed after 23 seconds still receives a fresh second check",async()=>{
  const rows=projectSabySerialHistory([old,ready],owner),key=rows[1].receipt_key;
  let now=0,reads=0;const diagnostics=[];
  const known=await collectSabyRecoveryReady({key,now:()=>now,
    wait:async ms=>{now+=ms;},
    read:async()=>{now+=++reads===1?23287:9000;return rows;},
    onDiagnostic:d=>diagnostics.push(d)});
  assert.equal(reads,2);assert.ok(now>15000&&now<60000);
  assert.deepEqual(diagnostics.map(d=>d.consecutive_ready),[1,2]);
  assert.ok(known.some(r=>r.receipt_key===key&&r.ready));
});
test("recovery still fails closed on wrong owner, missing key and one unconfirmed positive snapshot",async()=>{
  const rows=projectSabySerialHistory([old,ready],owner),key=rows[1].receipt_key;
  for(const snapshots of [
    [rows.map(r=>({...r,owner_matched:false}))],
    [[rows[0]]],
    [rows,[rows[0]]]
  ]){
    let now=0,reads=0;
    await assert.rejects(collectSabyRecoveryReady({key,timeout:1000,now:()=>now,
      wait:async ms=>{now+=ms;},read:async()=>snapshots[Math.min(reads++,snapshots.length-1)]
    }),/RECOVERY_RECEIPT_UNAVAILABLE/);
    assert.ok(reads<=4);
  }
});
test("recovery must not forget a previously observed pending receipt when the viewport clips it",async()=>{
  const rows=projectSabySerialHistory([old,ready],owner),key=rows[1].receipt_key;
  const pendingPeer={receipt_key:"f".repeat(64),ready:false,pending:true,owner_matched:false};
  let now=0,reads=0;
  await assert.rejects(collectSabyRecoveryReady({key,timeout:1000,now:()=>now,
    wait:async ms=>{now+=ms;},
    read:async()=>++reads===1?[...rows,pendingPeer]:rows
  }),/RECOVERY_RECEIPT_UNAVAILABLE/);
});
