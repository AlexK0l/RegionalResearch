import test from "node:test";
import assert from "node:assert/strict";
import {decodeSabyExportCheckbox,attestSabyExportDialog,nextSabyExportSelectionAction,
  summarizeSabyExportHistory,freshSabyExportReceiptCandidate,SABY_EXPORT_UI,openSabyExportDialog,
  summarizeSabyExportSelectionState,safeSabyExportError} from "../src/sabyExportVisibleUi.js";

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

test("selection diagnostic exposes only bounded states, not unknown labels",()=>{
  const s=snapshot();
  s.sections[2].name="private-string";
  s.sections[2].checked=true;
  s.sections[3].disabled=null;
  const d=summarizeSabyExportSelectionState(s);
  assert.equal(d.extra_selected,1);
  assert.equal(d.unknown_disabled,1);
  assert.equal(d.layout_valid,false);
  assert.equal(d.selection_valid,false);
  assert.deepEqual(d.about,[{checked:true,disabled:false}]);
  assert.ok(!JSON.stringify(d).includes("private-string"));
  assert.equal(safeSabyExportError(Error("SABY_EXPORT_UI_MENU_WAIT_TIMEOUT")),"SABY_EXPORT_UI_MENU_WAIT_TIMEOUT");
  assert.equal(safeSabyExportError(Error("password=private-string")),"REDACTED_FAILURE");
  assert.equal(safeSabyExportError({name:"TimeoutError",message:"private-string"}),"PLAYWRIGHT_TIMEOUT");
});
test("missing scoped toolbar button produces specific diagnostic before any click",async()=>{
  let clicks=0;
  const events=[];
  class Locator{
    constructor(count=0){this.n=count;}
    filter(){return this;}
    first(){return this;}
    async count(){return this.n;}
    locator(selector){return new Locator(selector===SABY_EXPORT_UI.additional?0:0);}
    async waitFor(){if(this.n===0){const e=Error("private-url");e.name="TimeoutError";throw e;}}
    async click(){clicks++;}
  }
  const page={locator(selector){return new Locator(selector===SABY_EXPORT_UI.additional?1:0);}};
  await assert.rejects(openSabyExportDialog({page,card:new Locator(1),verifyOwner:async()=>true,
    onDiagnostic:e=>events.push(e)}),/ADDITIONAL_BUTTON_WAIT_TIMEOUT/);
  assert.equal(clicks,0);
  assert.deepEqual(events.find(e=>e.stage==="ui_toolbar"),{stage:"ui_toolbar",page_wrappers:1,scoped_wrappers:0,scoped_buttons:0});
  assert.ok(!JSON.stringify(events).includes("private-url"));
});
