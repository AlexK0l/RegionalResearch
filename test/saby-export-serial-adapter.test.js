import test from "node:test";
import assert from "node:assert/strict";
import {matchSabyExportDocumentOwner,matchSabyExportFilename,projectSabySerialHistory,
  selectSabySerialPending,inspectSabySerialReady,createSabySerialExportAdapter} from "../src/sabyExportSerialAdapter.js";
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
