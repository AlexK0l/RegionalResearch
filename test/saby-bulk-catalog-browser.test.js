// Real browser regression with a synthetic, local catalog. Network
// requests are intercepted; no Saby credentials, quota or external calls.
// The filter structure is reconstructed from the 8 December live log,
// whereas selection/download controls are fixtures, not live proof.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {chromium} from "playwright";
import XLSX from "xlsx";
import {prepareRegionalCatalogPilot,uniqueCatalogControl,CATALOG} from "../src/sabyBulkCatalogUi.js";
import {acquireCatalogBatch} from "../src/sabyBulkCatalogAcquisition.js";
import {SABY_BULK_COLUMNS} from "../src/sabyBulkCompanyWorkbook.js";

const region="Рязанская область",regionLabel="Рязанская обл";
const category="49.41 Деятельность автомобильного грузового транспорта";
const account="a".repeat(64),cycleId="fa909203-f44f-45e0-934f-7aa8b6cd3ba4";
const enabled=process.env.SABY_CATALOG_BROWSER_FIXTURES==="1";
function workbook(){
  const rows=[{"Название":"Fixture A","ИНН":"0275009544","КПП":"027501001"},{"Название":"Fixture B","ИНН":"1000002634","КПП":"100001001"}];
  const ws=XLSX.utils.aoa_to_sheet([SABY_BULK_COLUMNS,...rows.map(row=>SABY_BULK_COLUMNS.map(k=>row[k]??null))]);
  const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,"Таблица");
  return XLSX.write(wb,{type:"buffer",bookType:"xlsx"});
}
function fixture({initialFiltered=false,ambiguousAll=false,base64=""}={}){
  return '<!doctype html><meta charset="utf-8"><style>button,span,div,input{margin:2px; padding:2px;} [hidden]{display:none!important}</style>'+
    '<div data-qa="ContractorCommon-filterCompany__view"><div id="chips"><div data-qa="FilterView__block">'+regionLabel+'</div>'+
    (initialFiltered?'<div data-qa="FilterView__block">'+category+'</div>':'')+
    '</div><button data-qa="FilterView__icon" title="Фильтр">Фильтр</button></div>'+
    '<div id="found">Найдено '+(initialFiltered?'2':'77 160')+'</div><div id="selected"></div>'+
    '<div data-qa="contractorMain-listBrowser__list">Fixture rows only</div>'+
    '<button data-qa="toggleOperationsPanel" title="Отметить">Отметить</button>'+
    '<div id="filter" data-name="controls-FilterPanelPopup" class="contractor-FilterCompany__PanelExt" hidden>'+
    '<div class="contractor-FilterAllPanel__Region-margin"><div data-qa="SelectedCollection__item">'+regionLabel+'</div></div>'+
    '<div class="contractor-ActivitiesChooseLookup"><div id="categoryChip"></div><input type="text" id="query"></div>'+
    '<div role="option" id="opt" hidden>'+category+'</div>'+
    '<span data-qa="FilterPanel__filterButton" title="Найти" class="controls-Button_clickable"><span class="controls-BaseButton__wrapper"><span class="controls-BaseButton__text">Найти</span></span></span></div>'+
    '<div id="operations" hidden><span title="Отметить все" class="controls-Button_clickable" id="all"><span>Отметить все</span></span>'+
    (ambiguousAll?'<button title="Отметить все">Отметить все</button>':'')+
    '<span title="Выгрузить" id="export" hidden class="controls-Button_clickable"><span>Выгрузить</span></span></div>'+
    '<div id="menu" hidden><span title="Excel" id="excel" class="controls-Button_clickable"><span>Excel</span></span></div>'+
    '<script>'+
    'window.actions={find:0,select:0,export:0,excel:0};const $=id=>document.getElementById(id);'+
    'document.querySelector(\'[data-qa="FilterView__icon"]\').onclick=()=>$("filter").hidden=false;'+
    '$("query").oninput=()=>$("opt").hidden=$("query").value!=="49.41";'+
    '$("opt").onclick=()=>{$("categoryChip").innerHTML=\'<div data-qa="SelectedCollection__item">'+category+'</div>\';$("opt").hidden=true;};'+
    'document.querySelector(\'[data-qa="FilterPanel__filterButton"]\').onclick=()=>{actions.find++;$("chips").innerHTML=\'<div data-qa="FilterView__block">'+regionLabel+'</div><div data-qa="FilterView__block">'+category+'</div>\';$("found").textContent="Найдено 2";$("filter").hidden=true;};'+
    'document.querySelector(\'[data-qa="toggleOperationsPanel"]\').onclick=()=>$("operations").hidden=false;'+
    '$("all").onclick=()=>{actions.select++;$("selected").textContent="Отмечено 2";$("export").hidden=false;};'+
    '$("export").onclick=()=>{actions.export++;$("menu").hidden=false;};'+
    '$("excel").onclick=()=>{actions.excel++;const bytes=Uint8Array.from(atob("'+base64+'"),c=>c.charCodeAt(0));const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([bytes],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));a.download="Компании.xlsx";document.body.appendChild(a);a.click();};'+
    '</script>';
}
async function browserFixture(t,opts){
  const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
  t.after(()=>browser.close());
  const context=await browser.newContext({acceptDownloads:true});
  const page=await context.newPage();
  const bytes=workbook();
  await context.route("**/*",route=>{
    const url=route.request().url();
    if(url===CATALOG)return route.fulfill({contentType:"text/html; charset=utf-8",body:fixture({...opts,base64:bytes.toString("base64")})});
    if(url==="https://profile.saby.ru/fixture.xlsx")return route.fulfill({contentType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",headers:{"content-disposition":'attachment; filename="fixture.xlsx"'},body:bytes});
    return route.abort();
  });
  await page.goto(CATALOG);
  return page;
}
test("browser: nested Wasaby button is one logical control; independent siblings are not",{skip:!enabled},async t=>{
  const page=await browserFixture(t,{});
  await page.locator('[data-qa="FilterView__icon"]').click();
  const loc=page.locator('[title="Найти"]').or(page.getByText("Найти",{exact:true})).filter({visible:true});
  assert.equal(await loc.count(),2);
  assert.ok(await uniqueCatalogControl(loc));
  await page.evaluate(()=>{const b=document.createElement("button");b.textContent="Найти";document.body.appendChild(b);});
  assert.equal(await uniqueCatalogControl(loc),null);
});
for(const initialFiltered of [false,true])test("browser: full bounded native export, validation, import and resume; remembered filter="+initialFiltered,{skip:!enabled,timeout:90000},async t=>{
  const page=await browserFixture(t,{initialFiltered});
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rr-catalog-browser-fixture-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  let imports=0;
  const registry={importSource(x){imports++;assert.equal(x.rows.length,2);assert.equal(x.region,region);assert.equal(x.scope,"all");assert.ok(x.rows.every(r=>r.fleet_status==="unknown"));return {id:"fixture",inserted:2};}};
  const prepared=await prepareRegionalCatalogPilot(page,{region,regionLabel,maxRows:2000,emit:x=>console.log("FIXTURE_STAGE "+x.stage)});
  const opts={...prepared,account,cycleId,ledgerRoot:fs.realpathSync(dir),registry,allowNewExport:true};
  const r=await acquireCatalogBatch(opts);
  assert.equal(r.status,"imported");
  assert.equal(imports,1);
  assert.deepEqual(await page.evaluate(()=>actions),{find:initialFiltered?0:1,select:1,export:1,excel:1});
  assert.equal((await acquireCatalogBatch({...opts,adapter:null,allowNewExport:false})).status,"already_imported");
  assert.equal(imports,1);
  assert.deepEqual(await page.evaluate(()=>actions),{find:initialFiltered?0:1,select:1,export:1,excel:1});
});
test("browser: ambiguous independent select-all controls never start an export",{skip:!enabled,timeout:45000},async t=>{
  const page=await browserFixture(t,{initialFiltered:true,ambiguousAll:true});
  await assert.rejects(prepareRegionalCatalogPilot(page,{region,regionLabel,maxRows:2000}),/SELECT_ALL_CONTROL/);
  assert.deepEqual(await page.evaluate(()=>actions),{find:0,select:0,export:0,excel:0});
});
