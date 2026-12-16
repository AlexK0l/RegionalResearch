import test from "node:test";
import assert from "node:assert/strict";
import {chromium} from "playwright";
import {SABY_EXPORT_UI,readSabyExportDialog,configureSabyExportDialog,
 attestSabyExportDialog,summarizeSabyExportSelectionState} from "../src/sabyExportVisibleUi.js";
const enabled=process.env.SABY_CATALOG_BROWSER_FIXTURES==="1";
function control(name,{checked=false,disabled=false,master=false}={}){
 return '<div class="controls-Checkbox" '+(master?'data-qa="ContractorCard-SaveToFile__allSections"':'')+'>'+
 '<div class="controls-Checkbox__wrapper controls-Checkbox__'+(disabled?'disabled':'enabled')+'">'+
 '<div data-qa="controls-CheckboxMarker" class="controls-CheckboxMarker controls-CheckboxMarker__state-'+String(checked)+'">'+
 '<svg data-qa="controls-CheckboxMarker_state-'+String(checked)+'" width="12" height="12"></svg></div>'+
 '<span class="controls-Checkbox__caption">'+name+'</span></div></div>';
}
async function fixture(t,{fleetDisabled=false,extra=false,n=17}={}){
 const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
 t.after(()=>browser.close());
 const p=await browser.newPage();
 const group=(qa,items)=>'<div data-qa="'+qa+'">'+items.join("")+'</div>';
 const names=Array.from({length:n-2},(_,i)=>control("Раздел "+i));
 const html='<!doctype html><meta charset="utf-8"><style>.controls-Checkbox{display:block;width:220px;height:20px}.controls-CheckboxMarker{display:inline-block;width:12px;height:12px}span{display:inline-block}body{font:13px sans-serif}</style>'+
 '<div templateforlog="ContractorCard/Cards/ToolBar/SaveToFile">'+control("Все",{master:true})+
 group("ContractorCard-SaveToFile__checkboxGroup",[control("О компании"),control("Автопарк компании",{disabled:fleetDisabled}),...names])+
 group("ContractorCard-SaveToFile__checkboxGroup_second",Array.from({length:19},(_,i)=>control("Данные "+i)))+
 (extra?control("Неучтённый раздел",{checked:true}):"")+
 '<div data-qa="ContractorCard-SaveToFile__tumbler"><span data-qa="controls-Tumbler__button" class="controls-Tumbler__button-unselected controls-Tumbler__button-enabled">PDF</span><span data-qa="controls-Tumbler__button" class="controls-Tumbler__button-selected controls-Tumbler__button-enabled">XLS</span></div>'+
 '<button data-qa="ContractorCard-SaveToFile__saveButton">Сохранить</button></div>'+
 '<script>window.trace=[];const master=document.querySelector(\'[data-qa="ContractorCard-SaveToFile__allSections"]\');function change(el,v){const m=el.querySelector("[data-qa=controls-CheckboxMarker]");m.className="controls-CheckboxMarker controls-CheckboxMarker__state-"+v;m.querySelector("svg").setAttribute("data-qa","controls-CheckboxMarker_state-"+v)}'+
 'for(const el of document.querySelectorAll(".controls-Checkbox")){if(el===master)continue;el.querySelector(".controls-Checkbox__caption").onclick=()=>{trace.push(el.innerText);const m=el.querySelector("[data-qa=controls-CheckboxMarker]");change(el,!m.classList.contains("controls-CheckboxMarker__state-true"));change(master,"null")}}document.querySelector("button").onclick=()=>trace.push("FORBIDDEN_SAVE");</script>';
 await p.setContent(html);
 return {p,dialog:p.locator(SABY_EXPORT_UI.dialog)};
}
for(const disabled of [true,false])test("real DOM complete enumeration, 17+19 sections, fleet disabled="+disabled,{skip:!enabled,timeout:30000},async t=>{
 const {p,dialog}=await fixture(t,{fleetDisabled:disabled});
 const initial=await readSabyExportDialog(dialog);
 assert.equal(initial.coverage.complete,true);assert.deepEqual(initial.group_counts,[17,19]);
 assert.equal(summarizeSabyExportSelectionState(initial).layout_valid,true);
 const result=await configureSabyExportDialog({dialog,verifyOwner:async()=>true,timeout:3000});
 assert.deepEqual(result,disabled?{format:"xlsx",sections:["О компании"],fleet_unavailable:true}:
   {format:"xlsx",sections:["О компании","Автопарк компании"]});
 assert.deepEqual(await p.evaluate(()=>trace),disabled?["О компании"]:["О компании","Автопарк компании"]);
 assert.deepEqual(attestSabyExportDialog(await readSabyExportDialog(dialog)),result);
});
test("unaccounted extra selected control cannot be ordered even with expected group counts",{skip:!enabled,timeout:30000},async t=>{
 const {p,dialog}=await fixture(t,{n:16,extra:true});
 const s=await readSabyExportDialog(dialog);
 assert.equal(s.coverage.complete,false);
 assert.equal(s.coverage.uncovered_controls,1);
 assert.equal(attestSabyExportDialog(s),null);
 await assert.rejects(configureSabyExportDialog({dialog,verifyOwner:async()=>true,timeout:300}),/STATE_UNVERIFIED/);
 assert.deepEqual(await p.evaluate(()=>trace),[]);
});


test("late export form closes only its own unique close button and never saves",{skip:!enabled,timeout:30000},async t=>{
 const {closeUnsubmittedSabyExportDialog}=await import("../src/sabyExportSerialAdapter.js");
 const {p,dialog}=await fixture(t);
 await dialog.evaluate(el=>{const b=document.createElement("button");b.setAttribute("data-qa","controls-stack-Button__close");b.title="Закрыть";b.textContent="×";b.onclick=()=>{window.trace.push("CLOSE");el.remove()};el.append(b)});
 await closeUnsubmittedSabyExportDialog({page:p,dialog,timeout:3000});
 assert.deepEqual(await p.evaluate(()=>trace),["CLOSE"]);
 assert.equal(await dialog.count(),0);
});
test("ambiguous export close does not click or save",{skip:!enabled,timeout:30000},async t=>{
 const {closeUnsubmittedSabyExportDialog}=await import("../src/sabyExportSerialAdapter.js");
 const {p,dialog}=await fixture(t);
 await dialog.evaluate(el=>{for(let i=0;i<2;i++){const b=document.createElement("button");b.setAttribute("data-qa","controls-stack-Button__close");b.title="Закрыть";b.textContent="×";b.onclick=()=>window.trace.push("CLOSE");el.append(b)}});
 await assert.rejects(closeUnsubmittedSabyExportDialog({page:p,dialog,timeout:3000}),/LATE_DIALOG_CLOSE_AMBIGUOUS/);
 assert.deepEqual(await p.evaluate(()=>trace),[]);
});
