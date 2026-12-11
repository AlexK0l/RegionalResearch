import test from "node:test";
import assert from "node:assert/strict";
import {chromium} from "playwright";
import {inspectDirectSabyCatalogDOM,prepareUnfilteredSabySearch,expandSabyAnyStatus,readDirectSabyCatalog} from "../src/sabyDirectSearchCatalog.js";
import {scanSabyResultDOM} from "../src/sabySearchRows.js";
import {inspectSabySearchDOM} from "../src/sabySearchState.js";
const enabled=process.env.SABY_CATALOG_BROWSER_FIXTURES==="1",URL="https://profile.saby.ru/page/company-list-prof";
const inn="0275009544";
const body=(variant="normal")=>'<!doctype html><meta charset="utf-8"><style>body{font:16px sans-serif}div,span{margin:2px;padding:2px}[hidden]{display:none!important}.company{width:500px;height:60px}</style>'+
 '<div data-name="sabyPage-MainLayout__searchTemplate"><div class="contractor-Main-SearchString__Input"><input type="text" id="query" value="'+inn+'"></div></div>'+
 '<div data-qa="ContractorCommon-filterCompany__view"><div class="controls-FilterView__cloud"><div id="chip" data-qa="FilterView__block"><span name="Region">Тестовый регион</span></div><div id="chip2" data-qa="FilterView__block"><span name="Status">Статус</span></div><span id="cloudReset" data-qa="FilterView__iconReset" hidden><span title="Сбросить">×</span></span></div><div id="filter" data-qa="FilterView__icon" title="Фильтр">Фильтр</div></div>'+
 '<div id="panel" data-name="controls-FilterPanelPopup" class="contractor-FilterCompany__PanelExt" hidden><div class="contractor-FilterAllPanel__Region-margin"><input type="text"><div id="region" data-qa="SelectedCollection__item">Тестовый регион</div></div><div class="contractor-ActivitiesChooseLookup"><input type="text"></div><div id="reset" data-qa="FilterPanel__resetButton">Сбросить</div><div id="find" data-qa="FilterPanel__filterButton">Найти</div></div>'+
 '<div class="controls-LoadingIndicator"><div class="controls-Scroll-Container"><div data-qa="contractorMain-listBrowser__list">'+
 '<div id="empty" data-qa="contractorMain-listBrowser__listTemplate"><div data-qa="hint-EmptyView__title">Не найдено ни одной записи</div><p>среди действующих компаний.</p><p>Показать компании в <span id="any" data-qa="hint-Template-Markup__link">любом</span> статусе.</p>'+
 (variant==="duplicate"?'<p><span data-qa="hint-Template-Markup__link">любом</span></p>':'')+'</div>'+
 '<div id="result" class="company" hidden>Фикстура, ООО Тестовый регион<br>ИНН '+inn+'</div>'+
 (variant==="busy"?'<div role="progressbar">Загрузка</div>':'')+'</div></div></div>'+
 '<span id="unrelated">любом</span><script>window.trace=[];const $=id=>document.getElementById(id);$("filter").onclick=()=>{trace.push("filter");$("panel").hidden=false};$("reset").onclick=()=>{trace.push("reset");$("region")?.remove()};$("find").onclick=()=>{trace.push("find");$("chip")?.remove();$("chip2")?.remove();$("panel").hidden=true};$("cloudReset").onclick=()=>trace.push("WRONG-cloud");$("any").onclick=()=>{trace.push("any");$("empty").hidden=true;$("result").hidden=false};$("unrelated").onclick=()=>trace.push("WRONG");</script>';
async function fixture(t,variant){
 const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
 t.after(()=>browser.close());
 const p=await browser.newPage();
 await p.route("**/*",r=>r.request().url()===URL?r.fulfill({contentType:"text/html; charset=utf-8",body:body(variant)}):r.abort());
 await p.goto(URL);
 return p;
}
test("actual catalog HTML: clear remembered regional chip, recognize active-only empty, then click exact any-status link",{skip:!enabled,timeout:30000},async t=>{
 const p=await fixture(t);
 const before=await readDirectSabyCatalog(p,inn);
 assert.equal(before.chips,2);assert.equal(before.activeEmpty,true);assert.equal(before.busy,false);
 assert.equal((await p.evaluate(inspectSabySearchDOM,{inn})).explicitEmpty,true);
 assert.deepEqual(await prepareUnfilteredSabySearch(p),{changed:true});
 assert.equal((await readDirectSabyCatalog(p,inn)).chips,0);
 assert.equal(await expandSabyAnyStatus(p,inn,{settled:()=>true}),true);
 assert.deepEqual(await prepareUnfilteredSabySearch(p),{changed:false});
 assert.deepEqual(await p.evaluate(()=>trace),["filter","reset","find","any"]);
 assert.equal((await readDirectSabyCatalog(p,inn)).explicitEmpty,false);
 assert.equal(await expandSabyAnyStatus(p,inn,{settled:()=>true}),false);
 const first=await p.evaluate(scanSabyResultDOM,{inn,includeInnOnly:true,includeBranches:false,branchSource:"филиал|подразделение",firstOnly:true});
 assert.equal(first.rows.length,1);assert.match(first.rows[0].text,/Фикстура/);
});
for(const variant of ["busy","duplicate"])test("actual catalog HTML: refuse "+variant+" any-status UI",{skip:!enabled,timeout:15000},async t=>{
 const p=await fixture(t,variant);
 assert.equal(await expandSabyAnyStatus(p,inn,{settled:()=>true}),false);
 assert.deepEqual(await p.evaluate(()=>trace),[]);
});
test("no click without completed current query",{skip:!enabled,timeout:15000},async t=>{
 const p=await fixture(t);
 assert.equal(await expandSabyAnyStatus(p,inn,{settled:()=>false}),false);
 assert.equal(await expandSabyAnyStatus(p,"1000002634",{settled:()=>true}),false);
 assert.deepEqual(await p.evaluate(()=>trace),[]);
});

test("filter reset requires the exact real panel reset control; no blind click",{skip:!enabled,timeout:30000},async t=>{
 const p=await fixture(t);
 await p.evaluate(()=>document.getElementById("reset").textContent="Другая операция");
 await assert.rejects(prepareUnfilteredSabySearch(p),/SABY_CATALOG_UI_RESET_CONTROL/);
 assert.deepEqual(await p.evaluate(()=>trace),["filter"]);
});
