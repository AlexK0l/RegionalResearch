import test from "node:test";
import assert from "node:assert/strict";
import {attestSabyExportDialog,summarizeSabyExportHistory,SABY_EXPORT_UI,openSabyExportDialog} from "../src/sabyExportVisibleUi.js";
const snapshot=()=>({groups:2,all:false,sections:[
  {name:"О компании",checked:true},{name:"Автопарк компании",checked:true},
  {name:"Реквизиты",checked:false},{name:"Положение на рынке",checked:false}
],formats:[{name:"PDF",selected:false},{name:"XLS",selected:true}]});
test("observed XLS button maps to XLSX only with complete positively observed section state",()=>{
  assert.deepEqual(attestSabyExportDialog(snapshot()),{format:"xlsx",sections:["О компании","Автопарк компании"]});
  for(const mutate of [
    s=>{s.all=null;},s=>{s.all=true;},s=>{s.groups=1;},
    s=>{s.sections[2].checked=true;},s=>{s.sections[2].checked=null;},
    s=>{s.sections[1].checked=false;},s=>{s.sections[1].disabled=true;},
    s=>{s.formats[1].selected=null;},s=>{s.formats[0].selected=true;},
    s=>{s.sections.push(s.sections[0]);}
  ]){const s=snapshot();mutate(s);assert.equal(attestSabyExportDialog(s),null);}
});
test("history hashes stable keys, rejects ambiguous rows and never claims ownership",()=>{
  const title="Выгрузка: Экспорт сведений по контрагенту";
  const rows=[{key:"fake-a",title,ready:true,download:true},{key:"fake-b",title,ready:false,download:true},
    {key:"other",title:"Другой отчёт",ready:true,download:true}];
  const r=summarizeSabyExportHistory(rows);
  assert.equal(r.length,2);assert.equal(r[0].ready,true);assert.equal(r[1].ready,false);
  assert.match(r[0].receipt_key,/^[a-f0-9]{64}$/);assert.notEqual(r[0].receipt_key,r[1].receipt_key);
  assert.equal(summarizeSabyExportHistory([...rows].reverse())[1].receipt_key,r[0].receipt_key);
  assert.throws(()=>summarizeSabyExportHistory([rows[0],rows[0]]),/HISTORY_DUPLICATE_KEY/);
  assert.throws(()=>summarizeSabyExportHistory([{...rows[0],key:null}]),/HISTORY_KEY/);
  assert.ok(!JSON.stringify(r).includes("fake-"));
});
test("owner guard prevents any menu operation when identity changed",async()=>{
  let touched=0;
  const page={locator(){touched++;throw Error("unexpected");}};
  await assert.rejects(openSabyExportDialog({page,card:page,verifyOwner:async()=>false}),/OWNER_CHANGED/);
  assert.equal(touched,0);
  assert.equal(SABY_EXPORT_UI.save,'[data-qa="ContractorCard-SaveToFile__saveButton"]');
});
