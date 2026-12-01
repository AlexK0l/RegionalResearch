import test from "node:test";
import assert from "node:assert/strict";
import {decodeSabyExportCheckbox,attestSabyExportDialog,nextSabyExportSelectionAction,
  summarizeSabyExportHistory,freshSabyExportReceiptCandidate,SABY_EXPORT_UI,openSabyExportDialog} from "../src/sabyExportVisibleUi.js";

const evidence=(state,disabled=false)=>({visible:true,native_states:[],explicit_disabled:false,
  markers:[{visible:true,classes:["controls-CheckboxMarker","controls-CheckboxMarker__state-"+state],
    icon_qa:["controls-CheckboxMarker_state-"+state]}],
  wrappers:[{visible:true,classes:["controls-Checkbox__wrapper","controls-Checkbox__"+(disabled?"disabled":"enabled")]}]});
test("V3 custom checkbox marker decodes false/true/mixed and enabled/disabled, rejects unknown/conflicting evidence",()=>{
  assert.deepEqual(decodeSabyExportCheckbox(evidence("true")),{checked:true,disabled:false});
  assert.deepEqual(decodeSabyExportCheckbox(evidence("false",true)),{checked:false,disabled:true});
  assert.deepEqual(decodeSabyExportCheckbox(evidence("null")),{checked:"mixed",disabled:false});
  for(const mutate of [
    e=>e.markers[0].icon_qa=["controls-CheckboxMarker_state-false"],
    e=>e.markers[0].classes.push("controls-CheckboxMarker__state-null"),
    e=>e.native_states.push(false),
    e=>e.wrappers[0].classes.push("controls-Checkbox__disabled"),
    e=>e.markers.push(e.markers[0]),e=>e.markers[0].visible=false
  ]){const e=evidence("true");mutate(e);assert.equal(decodeSabyExportCheckbox(e).checked,null);}
});
const snapshot=(noFleet=false)=>({groups:2,group_counts:[16,19],all:"mixed",all_disabled:false,sections:[
  {name:"О компании",checked:true,disabled:false},
  {name:"Автопарк компании",checked:!noFleet,disabled:noFleet},
  {name:"Реквизиты",checked:false,disabled:false},
  {name:"Положение на рынке",checked:false,disabled:false},
  // V3 captured an unrelated repeated caption; it is harmless if neither is selected.
  ...Array.from({length:31},(_,i)=>({name:i<2?"Другое":"Раздел "+i,checked:false,disabled:i%2===0}))
],formats:[{name:"PDF",selected:false,disabled:false},{name:"XLS",selected:true,disabled:false}]});
test("V3 two enabled targets or About-only with positively disabled Fleet",()=>{
  assert.deepEqual(attestSabyExportDialog(snapshot()),{format:"xlsx",sections:["О компании","Автопарк компании"]});
  assert.deepEqual(attestSabyExportDialog(snapshot(true)),{format:"xlsx",sections:["О компании"],fleet_unavailable:true});
  for(const mutate of [
    s=>{s.all=null;},s=>{s.all=true;},s=>{s.groups=1;},s=>{s.group_counts[0]=15;},
    s=>{s.sections[2].checked=true;},s=>{s.sections[2].checked=null;},
    s=>{s.sections[1].checked=false;},s=>{s.sections[1].disabled=true;},
    s=>{s.formats[1].selected=null;},s=>{s.formats[0].selected=true;},
    s=>{s.sections[4].name="О компании";},s=>{s.sections.pop();}
  ]){const s=snapshot();mutate(s);assert.equal(attestSabyExportDialog(s),null);}
});
test("normal click plan selects only available targets, rejects ambiguous extra captions",()=>{
  const s=snapshot(true);s.sections[0].checked=false;s.all=false;
  assert.deepEqual(nextSabyExportSelectionAction(s),{type:"section",name:"О компании",checked:true});
  s.sections[0].checked=true;s.all="mixed";
  assert.deepEqual(nextSabyExportSelectionAction(s),{type:"done",request:{format:"xlsx",sections:["О компании"],fleet_unavailable:true}});
  const t=snapshot();t.sections[1].checked=false;
  assert.deepEqual(nextSabyExportSelectionAction(t),{type:"section",name:"Автопарк компании",checked:true});
  t.sections[2].checked=true;
  assert.deepEqual(nextSabyExportSelectionAction(t),{type:"section",name:"Реквизиты",checked:false});
  t.sections[2].checked=false;t.sections[5].checked=true;
  assert.equal(nextSabyExportSelectionAction(t),null);
});
test("stable row keys and fresh incomplete candidates are not owner proof",()=>{
  const title="Выгрузка: Экспорт сведений по контрагенту";
  const old={key:"fake-a",title,ready:true,download:true},pending={key:"fake-b",title,ready:false,download:false};
  const base=summarizeSabyExportHistory([old]);
  const r=summarizeSabyExportHistory([old,pending,{key:"other",title:"Другой отчёт",ready:true,download:true}]);
  assert.equal(r.length,2);assert.equal(r[0].ready,true);assert.equal(r[1].ready,false);
  assert.match(r[0].receipt_key,/^[a-f0-9]{64}$/);assert.notEqual(r[0].receipt_key,r[1].receipt_key);
  assert.deepEqual(freshSabyExportReceiptCandidate(base,r),{receipt_key:r[1].receipt_key,status:"candidate_only"});
  assert.equal(summarizeSabyExportHistory([{...pending,ready:true,download:true},old])[0].receipt_key,r[1].receipt_key);
  assert.equal(freshSabyExportReceiptCandidate(r,r),null);
  assert.equal(freshSabyExportReceiptCandidate([],r),null);
  assert.equal(freshSabyExportReceiptCandidate(base,[r[1]]),null);
  assert.equal(freshSabyExportReceiptCandidate(base,summarizeSabyExportHistory([old,pending,{...pending,key:"c"}])),null);
  assert.throws(()=>summarizeSabyExportHistory([old,old]),/HISTORY_DUPLICATE_KEY/);
  assert.throws(()=>summarizeSabyExportHistory([{...old,key:null}]),/HISTORY_KEY/);
  assert.ok(!JSON.stringify(r).includes("fake-"));
});
test("owner guard prevents any menu operation when identity changed",async()=>{
  let touched=0;
  const page={locator(){touched++;throw Error("unexpected");}};
  await assert.rejects(openSabyExportDialog({page,card:page,verifyOwner:async()=>false}),/OWNER_CHANGED/);
  assert.equal(touched,0);
  assert.equal(SABY_EXPORT_UI.save,'[data-qa="ContractorCard-SaveToFile__saveButton"]');
});
