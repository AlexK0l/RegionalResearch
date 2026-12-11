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
import {prepareRegionalCatalogPilot,uniqueCatalogControl,openCatalogDocument,observeRegionalCatalogFilter,prepareVerifiedCatalogBatch,CATALOG} from "../src/sabyBulkCatalogUi.js";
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
function fixture({initialFiltered=false,ambiguousAll=false,base64="",liveTaxonomy=false,counterMenu=false,shortQuery=false}={}){
  const chosen=shortQuery?"Сельское хозяйство":liveTaxonomy?"Перевозки грузовые":category;
  const suggestions=liveTaxonomy?
    '<div id="opt" data-qa="controls-suggestPopup" hidden><div class="contractor-ActivitiesChooseLookup__suggestBox"><div data-qa="item" id="choice">'+chosen+'</div><div data-qa="item" id="decoy">49.41.1 Перевозки грузовые</div></div></div>':
    '<div role="option" id="opt" hidden>'+category+'</div>';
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
    (!liveTaxonomy?suggestions:"")+
    '<span data-qa="FilterPanel__filterButton" title="Найти" class="controls-Button_clickable"><span class="controls-BaseButton__wrapper"><span class="controls-BaseButton__text">Найти</span></span></span></div>'+
    (liveTaxonomy?suggestions:"")+
    '<div id="operations" hidden>'+
    (counterMenu?'<button data-qa="controls-Dropdown__content" id="counter">Отмечено 0</button>':"")+
    '<span '+(counterMenu?"hidden ":"")+'title="Отметить все" class="controls-Button_clickable" id="all"><span>Отметить все</span></span>'+
    (ambiguousAll?'<button title="Отметить все">Отметить все</button>':'')+
    '<span title="Выгрузить" id="export" hidden class="controls-Button_clickable"><span>Выгрузить</span></span></div>'+
    '<div id="menu" hidden><span title="Excel" id="excel" class="controls-Button_clickable"><span>Excel</span></span></div>'+
    '<script>'+
    'window.actions={find:0,select:0,export:0,excel:0};const $=id=>document.getElementById(id);'+
    'document.querySelector(\'[data-qa="FilterView__icon"]\').onclick=()=>$("filter").hidden=false;'+
    '$("query").oninput=()=>$("opt").hidden=$("query").value!=='+JSON.stringify(shortQuery?"Сельское хозяйство":"49.41")+';'+
    '$("'+(liveTaxonomy?"choice":"opt")+'").onclick=()=>{$("categoryChip").innerHTML=\'<div data-qa="SelectedCollection__item">'+chosen+'</div>\';$("opt").hidden=true;};'+
    (liveTaxonomy?'$("decoy").onclick=()=>{throw Error("wrong taxonomy selected");};':"")+
    'document.querySelector(\'[data-qa="FilterPanel__filterButton"]\').onclick=()=>{actions.find++;$("chips").innerHTML=\'<div data-qa="FilterView__block">'+regionLabel+'</div><div data-qa="FilterView__block">'+chosen+'</div>\';$("found").textContent="Найдено 2";$("filter").hidden=true;};'+
    'document.querySelector(\'[data-qa="toggleOperationsPanel"]\').onclick=()=>$("operations").hidden=false;'+
    (counterMenu?'$("counter").onclick=()=>$("all").hidden=false;':"")+
    '$("all").onclick=()=>{actions.select++;$("selected").textContent="Отмечено 2";if($("counter"))$("counter").hidden=true;$("export").hidden=false;};'+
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


// A distinct fixture with account-side remembered filters across full
// page reloads. Region change and crash recovery must not be masked by a
// static HTML fixture that resets itself on every navigation.
function persistentCatalog(bytes){
  const base64=bytes.toString("base64");
  return '<!doctype html><meta charset="utf-8"><style>button,span,div,input{margin:2px;padding:2px;}[hidden]{display:none!important}</style>'+
    '<div data-qa="ContractorCommon-filterCompany__view"><div id="chips"></div><button data-qa="FilterView__icon" title="Фильтр">Фильтр</button></div>'+
    '<div id="found"></div><div id="selected"></div><div data-qa="contractorMain-listBrowser__list"><div data-qa="cell" class="controls-Grid__row-cell-checkbox-default" id="persistentRow">□</div></div>'+
    '<button data-qa="toggleOperationsPanel" title="Отметить">Отметить</button>'+
    '<div id="filter" data-name="controls-FilterPanelPopup" class="contractor-FilterCompany__PanelExt" hidden>'+
    '<div class="contractor-FilterAllPanel__Region-margin"><div id="regionChip"></div><input id="regionInput" type="text"></div>'+
    '<div class="contractor-ActivitiesChooseLookup"><div id="persistentCategoryChip"></div><input id="persistentCategoryInput" type="text"></div>'+
    '<span data-qa="FilterPanel__filterButton" title="Найти"><span>Найти</span></span>'+
    '<span data-qa="FilterPanel__resetButton" title="Сбросить">Сбросить</span>'+
    '<button data-qa="controls-stack-Button__close" title="Закрыть">Закрыть</button></div>'+
    '<div data-qa="controls-suggestPopup" id="regionPopup" hidden><div class="controls-Suggest_list">'+
    '<div data-qa="cell" class="controls-GridReact__cell"><span data-qa="regions-RegionItem__name" id="regionOption"></span></div>'+
    '<div data-qa="cell" class="controls-Grid__row-cell__content_colspaned"><div data-qa="breadcrumbs_view"><div data-qa="breadcrumbs_item" id="regionBreadcrumb"></div></div></div>'+
    '<div data-qa="cell"><span data-qa="regions-RegionItem__name" id="regionChild"></span></div></div></div>'+
    '<div data-qa="controls-suggestPopup" id="persistentCategoryPopup" hidden><div class="contractor-ActivitiesChooseLookup__suggestBox"><div data-qa="item" id="persistentCategoryOption"></div></div></div>'+
    '<div data-qa="controls-operationsPanelV" id="operations" hidden><span data-qa="controls-operations__simpleMultiSelector" id="persistentCounter">Отметить</span><span data-qa="export" data-name="export" title="Выгрузить" id="export" hidden>Выгрузить</span></div>'+
    '<div templateforlog="Controls/menu:Popup" id="persistentMarkMenu" hidden><div class="controls-Menu__popup-list"><div id="all">Все</div><div>На странице</div></div></div>'+
    '<div templateforlog="Controls/menu:Popup" id="menu" hidden><div class="controls-Menu__popup-list"><span title="Excel" id="excel">Excel</span></div></div>'+
    '<script>'+
    'const $=id=>document.getElementById(id);const ry="Рязанская обл",tu="Тульская обл";'+
    'const saved=()=>localStorage.getItem("region")||ry,savedCategory=()=>localStorage.getItem("category")||"";let chosen=saved(),activity=savedCategory();'+
    'const chip=(label,qa)=>{const e=document.createElement("div");e.setAttribute("data-qa",qa);e.textContent=label;return e;};'+
    'const render=()=>{$("chips").replaceChildren(chip(saved(),"FilterView__block"));if(savedCategory())$("chips").appendChild(chip(savedCategory(),"FilterView__block"));$("found").textContent=saved()===tu||savedCategory()?"Найдено 2":"Найдено 77 160";};render();'+
    'const panel=()=>{$("regionChip").replaceChildren();if(chosen)$("regionChip").appendChild(chip(chosen,"SelectedCollection__item"));$("regionInput").value="";$("regionPopup").hidden=true;$("persistentCategoryChip").replaceChildren();if(activity){const e=chip(activity,"SelectedCollection__item"),x=chip("","SelectedCollection__item__cross");x.style.width="15px";x.style.height="15px";x.onclick=()=>{activity="";panel();localStorage.setItem("categoryClears",String(Number(localStorage.getItem("categoryClears")||0)+1));};e.appendChild(x);$("persistentCategoryChip").appendChild(e);}$("persistentCategoryInput").value="";$("persistentCategoryPopup").hidden=true;};'+
    'document.querySelector(\'[data-qa="FilterView__icon"]\').onclick=()=>{chosen=saved();activity=savedCategory();panel();$("filter").hidden=false;};'+
    'document.querySelector(\'[data-qa="controls-stack-Button__close"]\').onclick=()=>$("filter").hidden=true;'+
    'document.querySelector(\'[data-qa="FilterPanel__resetButton"]\').onclick=()=>{chosen="";activity="";panel();localStorage.setItem("resets",String(Number(localStorage.getItem("resets")||0)+1));};'+
    '$("regionInput").oninput=()=>{const v=$("regionInput").value,name=v.startsWith("Тульская")?tu:ry;$("regionOption").textContent=name;$("regionBreadcrumb").textContent=name;$("regionChild").textContent=name==="Тульская обл"?"Тула":"Рязань";$("regionPopup").hidden=!v;};'+
    '$("regionOption").onclick=()=>{chosen=$("regionOption").textContent;panel();};$("regionBreadcrumb").onclick=()=>{throw Error("breadcrumb must not be selected");};$("regionChild").onclick=()=>{throw Error("child region must not be selected");};'+
    '$("persistentCategoryInput").oninput=()=>{const v=$("persistentCategoryInput").value;$("persistentCategoryOption").textContent=v==="49.41"?"Перевозки грузовые":"Сельское хозяйство";$("persistentCategoryPopup").hidden=!v;};$("persistentCategoryOption").onclick=()=>{activity=$("persistentCategoryOption").textContent;panel();};'+
    'document.querySelector(\'[data-qa="FilterPanel__filterButton"]\').onclick=()=>{localStorage.setItem("region",chosen);localStorage.setItem("category",activity);localStorage.setItem("finds",String(Number(localStorage.getItem("finds")||0)+1));$("filter").hidden=true;render();};'+
    'document.querySelector(\'[data-qa="toggleOperationsPanel"]\').onclick=()=>$("operations").hidden=false;'+
    '$("persistentRow").onclick=()=>{$("operations").hidden=false;$("persistentCounter").textContent="Отмечено 1";};'+
    '$("persistentCounter").onclick=()=>$("persistentMarkMenu").hidden=false;'+
    '$("all").onclick=()=>{$("persistentCounter").textContent="Отмечено 2";$("persistentMarkMenu").hidden=true;$("export").hidden=false;};'+
    '$("export").onclick=()=>$("menu").hidden=false;'+
    '$("excel").onclick=()=>{localStorage.setItem("exports",String(Number(localStorage.getItem("exports")||0)+1));const bytes=Uint8Array.from(atob("'+base64+'"),c=>c.charCodeAt(0));const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([bytes],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));a.download="Компании.xlsx";document.body.appendChild(a);a.click();};'+
    '</script>';
}
for(const borrowed of [false,true])test("browser: cross-region acquisition, slow document resources, registry import and crash recovery; borrowed="+borrowed,{skip:!enabled,timeout:120000},async t=>{
  const {acquireSabyRegionalCatalog,catalogRestorePending}=await import("../src/sabyBulkCatalogRuntime.js");
  const {openSabyCompanyRegistry,sabyRegistryAccount}=await import("../src/sabyCompanyRegistry.js");
  const {reserveCatalogRestore}=await import("../src/sabyBulkCatalogAcquisition.js");
  const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rr-catalog-cross-region-")),root=fs.realpathSync(dir);
  t.after(async()=>{try{await browser.close();}finally{fs.rmSync(dir,{recursive:true,force:true});}});
  const context=await browser.newContext({acceptDownloads:true});
  const bytes=workbook();
  // A deferred script never completes: the useful DOM has already
  // rendered, but waiting for DOMContentLoaded would fail the entire
  // live acquisition, just as on a slow provider SPA. No external I/O.
  await context.route("**/*",route=>{
    const url=route.request().url();
    if(url===CATALOG)return route.fulfill({contentType:"text/html; charset=utf-8",
      body:persistentCatalog(bytes)+'<script defer src="/slow-catalog-fixture.js"></script>'});
    if(url==="https://profile.saby.ru/slow-catalog-fixture.js")return;
    return route.abort();
  });
  const page=await context.newPage();
  await openCatalogDocument(page);
  assert.notEqual(await page.evaluate(()=>document.readyState),"complete");
  const env={SABY_LOGIN:"fixture",SABY_COMPANY_REGISTRY_ENABLED:"true",SABY_COMPANY_REGISTRY_BULK_ENABLED:"true",
    SABY_CATALOG_AUTO_ENABLED:"true",SABY_CATALOG_AUTO_MIN_TARGETS:"1",
    SABY_COMPANY_REGISTRY_PATH:path.join(root,"registry.sqlite"),SABY_CATALOG_AUTO_STATE_DIR:path.join(root,"ledger"),
    SABY_STAGE12_EXPORT_STATE_DIR:path.join(root,"receipts")};
  const entries=[
    {row:{"Организация":"Fixture A","ИНН":"0275009544","КПП":"027501001"}},
    {row:{"Организация":"Fixture B","ИНН":"1000002634","КПП":"100001001"}}
  ];
  const result=await acquireSabyRegionalCatalog({context,...(borrowed?{page}:{}),env,region:"Тульская область",cycleId,entries,
    emit:x=>console.log("CROSS_REGION_STAGE "+x.stage)});
  assert.equal(result.status,"completed",JSON.stringify(result));assert.equal(result.ordered,1);assert.equal(result.rows,2);
  assert.equal(page.isClosed(),false);assert.equal(context.pages().length,1);
  assert.equal(catalogRestorePending(env),false);
  await openCatalogDocument(page,{reload:true});
  assert.equal(await page.locator('[data-qa="FilterView__block"]').innerText(),regionLabel);
  assert.equal(await page.evaluate(()=>localStorage.getItem("exports")),"1");
  const registry=openSabyCompanyRegistry({filename:env.SABY_COMPANY_REGISTRY_PATH,account:sabyRegistryAccount(env.SABY_LOGIN),readOnly:true});
  try{assert.equal(registry.summary().companies,2);}finally{registry.close();}
  // Emulate termination after the durable baseline was saved and the
  // account's normal search filter changed. Recovery needs no export
  // and works even after the auto feature has been disabled.
  reserveCatalogRestore(env.SABY_CATALOG_AUTO_STATE_DIR,sabyRegistryAccount(env.SABY_LOGIN),{region:regionLabel,chips:[regionLabel]});
  await page.evaluate(()=>localStorage.setItem("region","Тульская обл"));await openCatalogDocument(page,{reload:true});
  const restored=await acquireSabyRegionalCatalog({context,...(borrowed?{page}:{}),env:{...env,SABY_CATALOG_AUTO_ENABLED:"false"},restoreOnly:true});
  assert.equal(restored.status,"restored_only");
  assert.equal(catalogRestorePending(env),false);
  await openCatalogDocument(page,{reload:true});
  assert.equal(await page.locator('[data-qa="FilterView__block"]').innerText(),regionLabel);
  assert.equal(await page.evaluate(()=>localStorage.getItem("exports")),"1");
});


for(const shortQuery of [false,true])test("browser: real-shaped floating activity taxonomy and selected-count menu, full Excel import; short query="+shortQuery,{skip:!enabled,timeout:90000},async t=>{
  const page=await browserFixture(t,{liveTaxonomy:true,counterMenu:true,shortQuery});
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rr-catalog-activity-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const category=shortQuery?{code:"01"}:{code:"49.41",label:"Деятельность автомобильного грузового транспорта"};
  const o=await observeRegionalCatalogFilter(page,{region,regionLabel,category});
  assert.equal(o.count,2);
  assert.equal(o.category.providerMode,"provider_category");
  assert.ok(o.category.providerLabels.includes(shortQuery?"Сельское хозяйство":"Перевозки грузовые"));
  // The actual provider category survives the planner and is accepted
  // on a re-observation without a second filter mutation.
  const second=await observeRegionalCatalogFilter(page,{region,regionLabel,category:o.category});
  assert.equal(second.filterDigest,o.filterDigest);
  const prepared=await prepareVerifiedCatalogBatch(page,{observed:second,maxRows:10000});
  let imports=0;
  const registry={importSource(x){imports++;assert.equal(x.rows.length,2);return {id:"fixture",inserted:2};}};
  const result=await acquireCatalogBatch({...prepared,account,cycleId,ledgerRoot:fs.realpathSync(dir),registry,allowNewExport:true});
  assert.equal(result.status,"imported");
  assert.equal(imports,1);
  assert.deepEqual(await page.evaluate(()=>actions),{find:1,select:1,export:1,excel:1});
});


test("browser: same-region categories keep the region and a killed filtered catalog restores before full acquisition",{skip:!enabled,timeout:120000},async t=>{
  const {acquireSabyRegionalCatalog,catalogRestorePending}=await import("../src/sabyBulkCatalogRuntime.js");
  const {openSabyCompanyRegistry,sabyRegistryAccount}=await import("../src/sabyCompanyRegistry.js");
  const {reserveCatalogRestore}=await import("../src/sabyBulkCatalogAcquisition.js");
  const {restoreCatalogBaseline}=await import("../src/sabyBulkCatalogUi.js");
  const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rr-catalog-live-region-")),root=fs.realpathSync(dir);
  t.after(async()=>{try{await browser.close();}finally{fs.rmSync(dir,{recursive:true,force:true});}});
  const context=await browser.newContext({acceptDownloads:true});
  const bytes=workbook();
  await context.route("**/*",route=>route.request().url()===CATALOG?
    route.fulfill({contentType:"text/html; charset=utf-8",body:persistentCatalog(bytes)}):route.abort());
  const page=await context.newPage();await openCatalogDocument(page);
  const baseline={region:regionLabel,chips:[regionLabel]};
  const a=await observeRegionalCatalogFilter(page,{region,category:{code:"49.41"}});
  assert.equal(a.count,2);assert.ok(a.chips.includes("Перевозки грузовые"));
  const b=await observeRegionalCatalogFilter(page,{region,category:{code:"01"}});
  assert.equal(b.count,2);assert.ok(b.chips.includes("Сельское хозяйство"));
  assert.equal(await page.evaluate(()=>localStorage.getItem("resets")),null);
  await restoreCatalogBaseline(page,baseline);
  assert.deepEqual(await page.locator('[data-qa="FilterView__block"]').allInnerTexts(),[regionLabel]);
  assert.equal(await page.evaluate(()=>localStorage.getItem("categoryClears")),"2");
  const env={SABY_LOGIN:"fixture",SABY_COMPANY_REGISTRY_ENABLED:"true",SABY_COMPANY_REGISTRY_BULK_ENABLED:"true",
    SABY_CATALOG_AUTO_ENABLED:"true",SABY_CATALOG_AUTO_MIN_TARGETS:"1",SABY_CATALOG_AUTO_MAX_BATCHES:"1",
    SABY_COMPANY_REGISTRY_PATH:path.join(root,"registry.sqlite"),SABY_CATALOG_AUTO_STATE_DIR:path.join(root,"ledger"),
    SABY_STAGE12_EXPORT_STATE_DIR:path.join(root,"receipts")};
  fs.mkdirSync(env.SABY_CATALOG_AUTO_STATE_DIR);
  reserveCatalogRestore(env.SABY_CATALOG_AUTO_STATE_DIR,sabyRegistryAccount(env.SABY_LOGIN),baseline);
  // Reproduce the actual failure: the remembered account filter has
  // one region and one category, and the previous restore was pending.
  await page.evaluate(()=>localStorage.setItem("category","Перевозки грузовые"));
  await openCatalogDocument(page,{reload:true});
  const entries=[
    {row:{"Организация":"Fixture A","ИНН":"0275009544","КПП":"027501001","Основание":"Грузоперевозки"}},
    {row:{"Организация":"Fixture B","ИНН":"1000002634","КПП":"100001001","Основание":"Грузоперевозки"}}
  ];
  const events=[];
  const result=await acquireSabyRegionalCatalog({context,page,env,region,cycleId,entries,emit:x=>events.push(x)});
  assert.equal(result.status,"partial_region",JSON.stringify(result));assert.equal(result.ordered,1);assert.equal(result.rows,2);
  assert.equal(catalogRestorePending(env),false);
  assert.ok(events.some(e=>e.stage==="restored_previous_catalog"));
  assert.equal(events.filter(e=>e.stage==="regional_batch_complete").length,1);
  assert.equal(result.status,"partial_region");
  assert.equal(await page.evaluate(()=>localStorage.getItem("exports")),"1");
  assert.deepEqual(await page.locator('[data-qa="FilterView__block"]').allInnerTexts(),[regionLabel]);
  assert.equal(await page.evaluate(()=>localStorage.getItem("resets")),null);
  const registry=openSabyCompanyRegistry({filename:env.SABY_COMPANY_REGISTRY_PATH,account:sabyRegistryAccount(env.SABY_LOGIN),readOnly:true});
  try{assert.equal(registry.summary().companies,2);}finally{registry.close();}
});


// Fixture derived from the exact 9 December operations-panel log.
// Both real controls are unlabelled Wasaby div/span, with no role or
// title. A checked header may select just a page; it must never be
// treated as proof that the entire filtered list is marked.
function realOperationsFixture(base64,{mode,partial=false}){
  const total=partial?3:2;
  return '<!doctype html><meta charset="utf-8"><style>button,span,div{margin:2px;padding:2px}[hidden]{display:none!important}</style>'+
    '<div data-qa="ContractorCommon-filterCompany__view"><div data-qa="FilterView__block">'+regionLabel+'</div><div data-qa="FilterView__block">'+category+'</div></div>'+
    '<div>Найдено '+total+'</div><div data-qa="contractorMain-listBrowser__list"><div data-qa="cell" class="controls-Grid__row-cell-checkbox-default" id="row">□</div></div>'+
    '<div data-qa="toggleOperationsPanel" title="Отметить" id="toggle">Отметить</div>'+
    '<div data-qa="controls-operationsPanelV" id="operations" hidden>'+
    '<div class="controls-operationsPanelV__multiSelector"><div data-qa="controls-CheckboxMarker" class="controls-CheckboxMarker controls-MultiSelector__checkbox controls-CheckboxMarker__state-null" id="header">□</div>'+
    '<div class="controls-operationsPanelV__container"><span data-qa="controls-operations__simpleMultiSelector" class="controls-BaseButton controls-Button_clickable" id="counter"><span>Отмечено 1</span></span></div></div>'+
    '<div class="controls-operationsPanelV__actions"><div data-qa="export" data-name="export" title="Выгрузить" id="export"><span class="controls-Button_clickable"><span>Выгрузить</span></span></div></div></div>'+
    '<div id="selectionMenu" hidden><div role="menuitem" id="all">Отметить всё ('+total+')</div><div role="menuitem" id="none">Снять все отметки</div></div>'+
    '<div id="formatMenu" hidden><span title="Excel" id="excel"><span>Excel</span></span><span title="PDF" id="pdf">PDF</span></div>'+
    '<script>'+
    'window.actions={mark:0,counter:0,header:0,select:0,export:0,excel:0};const $=id=>document.getElementById(id);'+
    'const full=()=>{$("counter").textContent="Отмечено '+total+'";$("header").className="controls-CheckboxMarker controls-MultiSelector__checkbox controls-CheckboxMarker__state-true";$("selectionMenu").hidden=true;};'+
    '$("toggle").onclick=()=>{};$("row").onclick=()=>{actions.mark++;$("operations").hidden=false;};'+
    '$("counter").onclick=()=>{actions.counter++;'+(mode==="direct"?'full();':mode==="menu"?'$("selectionMenu").hidden=false;':'')+'};'+
    '$("header").onclick=()=>{actions.header++;'+(partial?'$("counter").textContent="Отмечено 2";$("header").className="controls-CheckboxMarker controls-MultiSelector__checkbox controls-CheckboxMarker__state-true";':'full();')+'};'+
    '$("all").onclick=()=>{actions.select++;full();};$("none").onclick=()=>{throw Error("unexpected unmark");};'+
    '$("export").onclick=()=>{actions.export++;$("formatMenu").hidden=false;};'+
    '$("excel").onclick=()=>{actions.excel++;const bytes=Uint8Array.from(atob("'+base64+'"),c=>c.charCodeAt(0));const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([bytes],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));a.download="Компании.xls";document.body.appendChild(a);a.click();};'+
    '$("pdf").onclick=()=>{throw Error("PDF is not a standard workbook");};</script>';
}
async function realOperationsPage(t,options){
  const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
  t.after(()=>browser.close());
  const context=await browser.newContext({acceptDownloads:true}),page=await context.newPage();
  const base64=workbook().toString("base64");
  await context.route("**/*",route=>route.request().url()===CATALOG?
    route.fulfill({contentType:"text/html; charset=utf-8",body:realOperationsFixture(base64,options)}):route.abort());
  await openCatalogDocument(page);return page;
}
for(const mode of ["direct","menu","header"])test("browser: real-shaped Wasaby operations count/checkbox, full selection and Excel acquisition; mode="+mode,{skip:!enabled,timeout:90000},async t=>{
  const page=await realOperationsPage(t,{mode});
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rr-real-operation-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const observed=await observeRegionalCatalogFilter(page,{region,regionLabel,category:{code:"49.41",label:"Деятельность автомобильного грузового транспорта"}});
  const prepared=await prepareVerifiedCatalogBatch(page,{observed,maxRows:10000});
  let imports=0;
  const result=await acquireCatalogBatch({...prepared,account,cycleId,ledgerRoot:fs.realpathSync(dir),allowNewExport:true,
    registry:{importSource(x){imports++;assert.equal(x.rows.length,2);return {id:"fixture",inserted:2};}}});
  assert.equal(result.status,"imported");assert.equal(imports,1);
  assert.deepEqual(await page.evaluate(()=>actions),{mark:1,counter:1,header:mode==="header"?1:0,select:mode==="menu"?1:0,export:1,excel:1});
});
test("browser: checked header with only a partial list count cannot order any Excel",{skip:!enabled,timeout:60000},async t=>{
  const page=await realOperationsPage(t,{mode:"header",partial:true});
  const observed=await observeRegionalCatalogFilter(page,{region,regionLabel,category:{code:"49.41",label:"Деятельность автомобильного грузового транспорта"}});
  await assert.rejects(prepareVerifiedCatalogBatch(page,{observed,maxRows:10000}),/SELECT_ALL_CONTROL/);
  const trace=await page.evaluate(()=>actions);assert.equal(trace.mark,1);assert.equal(trace.header,1);assert.equal(trace.export,0);assert.equal(trace.excel,0);
});


// The real 9 December popup occluded the header marker. Reconstruct the
// operator's exact "one mark -> Отмечено -> Все" path, including a
// blocking overlay. The older synthetic header shortcut is not used.
function directRegionFixture(base64,{allWord=false,delayed=false,matched=2,selected=2,markCaption="Отметить все",excelCaption="Excel",duplicate=false}={}){
  return '<!doctype html><meta charset="utf-8"><style>button,span,div{margin:2px;padding:2px}[hidden]{display:none!important}.popup{position:absolute;left:8px;top:100px;background:white;z-index:10;width:250px;min-height:110px;border:1px solid black}.row{height:50px;width:300px}</style>'+
   '<div data-qa="ContractorCommon-filterCompany__view"><div data-qa="FilterView__block">'+regionLabel+'</div></div>'+
   '<div>Найдено '+matched+'</div><div data-qa="contractorMain-listBrowser__list"><div class="row"><span data-qa="cell" class="controls-Grid__row-cell-checkbox-default" id="mark">□</span><span>ООО Фикстура А ИНН 0275009544</span></div></div>'+
   '<div data-qa="toggleOperationsPanel" title="Отметить" id="toggle">Отметить</div>'+
   '<div data-qa="controls-operationsPanelV" id="ops" hidden><div data-qa="controls-CheckboxMarker" class="controls-MultiSelector__checkbox" id="header">□</div>'+
   '<span data-qa="controls-operations__simpleMultiSelector" id="counter"><span>Отметить</span></span>'+
   '<div data-qa="export" data-name="export" title="Выгрузить" id="export" hidden><span class="controls-Button_clickable">⇩</span></div></div>'+
   '<div class="controls-Popup popup" id="markMenu" hidden><div templateforlog="Controls/menu:Popup" class="controls-Menu__popup"><span title="Отмечено 1">ОТМЕЧЕНО 1</span><div class="controls-Menu__popup-list">'+
   '<div data-qa="cell" data-name="menu" class="controls-GridReact__cell"><div data-qa="item" data-name="menu" class="controls-Menu__row" id="all"><div><div title="'+markCaption+'" class="controls-Menu__content"><div class="controls-Menu__content-wrapper_width">'+markCaption+'</div></div></div></div></div>'+
   (duplicate?'<div data-qa="item" data-name="menu" class="controls-Menu__row">'+markCaption+'</div>':'')+
   '<div data-qa="item" data-name="menu" id="none">Снять</div><div data-qa="item" data-name="menu" id="invert">Инвертировать</div><div data-qa="item" data-name="menu" id="pageOnly">Отобрать отмеченные</div></div></div></div>'+
   '<div class="controls-Popup popup" id="exportMenu" hidden><div templateforlog="Controls/menu:Popup"><div class="controls-Menu__popup-list"><div data-qa="item" data-name="menu" id="excel"><div title="'+excelCaption+'">'+excelCaption+'</div></div><div data-qa="item" data-name="menu">PDF</div><div data-qa="item" data-name="menu">+ Новый шаблон</div></div></div></div>'+
   '<div class="controls-Popup popup" id="processing" hidden><span class="LongOperations-Notifier__header__title" title=\'Выгрузка в Excel - "Компании"\'>Выгрузка в Excel - "Компании"</span><span data-qa="longOperations_notifier__abort" title="Прервать операцию"></span></div>'+
   '<script>const $=id=>document.getElementById(id);window.trace=[];'+
   'const download=()=>{const bytes=Uint8Array.from(atob("'+base64+'"),c=>c.charCodeAt(0));const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([bytes],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));a.download="Компании.xlsx";document.body.appendChild(a);a.click();};'+
   '$("toggle").onclick=()=>{trace.push("mode");$("ops").hidden=false;};'+
   '$("mark").onclick=()=>{trace.push("mark-one");$("counter").textContent="Отмечено 1";};'+
   '$("counter").onclick=()=>{if($("counter").textContent!=="Отмечено 1")throw Error("mark one first");trace.push("counter");$("markMenu").hidden=false;};'+
   '$("all").onclick=()=>{trace.push("all");$("counter").textContent='+JSON.stringify(allWord?"Отмечено все":"Отмечено "+selected)+';$("markMenu").hidden=true;$("export").hidden=false;};'+
   '$("header").onclick=()=>{trace.push("WRONG-header");};$("pageOnly").onclick=()=>trace.push("WRONG-page");$("none").onclick=()=>trace.push("WRONG-none");$("invert").onclick=()=>trace.push("WRONG-invert");'+
   '$("export").onclick=()=>{trace.push("export");$("exportMenu").hidden=false;};'+
   '$("excel").onclick=()=>{trace.push("excel");$("exportMenu").hidden=true;'+(delayed?'$("processing").hidden=false;setTimeout(()=>{$("processing").hidden=true;trace.push("download");download();},1200);':'download();')+'};</script>';
}
for(const [delayed,markCaption,excelCaption] of [[false,"Отметить все","Excel"],[true,"Отметить все","Excel"],[false,"Все","Excel"]])test("browser: operator sequence, real Wasaby menu "+markCaption+", standard "+excelCaption+"; delayed="+delayed,{skip:!enabled,timeout:60000},async t=>{
  const {prepareDirectRegionalBatch}=await import("../src/sabyRegionalCatalogUi.js");
  const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rr-direct-regional-"));
  t.after(async()=>{try{await browser.close();}finally{fs.rmSync(dir,{recursive:true,force:true});}});
  const context=await browser.newContext({acceptDownloads:true}),page=await context.newPage();
  const base64=workbook().toString("base64");
  await context.route("**/*",route=>route.request().url()===CATALOG?
    route.fulfill({contentType:"text/html; charset=utf-8",body:directRegionFixture(base64,{allWord:delayed,delayed,markCaption,excelCaption})}):route.abort());
  await openCatalogDocument(page);
  const observed=await observeRegionalCatalogFilter(page,{region,regionLabel,category:null});
  const p=await prepareDirectRegionalBatch(page,{observed});
  let imports=0;
  const r=await acquireCatalogBatch({...p,account,cycleId,ledgerRoot:fs.realpathSync(dir),allowNewExport:true,
    registry:{importSource(){throw Error("legacy importer");},async importRegionalBulkRows(x){imports++;assert.equal(x.rows.length,2);assert.equal(x.rowCount,2);return {id:"fixture",inserted:2};}}});
  assert.equal(r.status,"imported");assert.equal(imports,1);
  assert.deepEqual(await page.evaluate(()=>trace),["mode","mark-one","counter","all","export","excel",...(delayed?["download"]:[])]);
});
test("browser: first exact INN candidate fast path does not scan later cards, original scanner remains available",{skip:!enabled,timeout:15000},async t=>{
  const {scanSabyResultDOM}=await import("../src/sabySearchRows.js");
  const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.setContent('<div data-qa="contractorMain-listBrowser__list"><div style="width:400px;height:60px">ООО Первый<br>ИНН 0275009544</div><div style="width:400px;height:60px">ООО Второй<br>ИНН 0275009544</div></div>');
  const args={inn:"0275009544",includeInnOnly:true,includeBranches:false,branchSource:"филиал"};
  const first=await page.evaluate(scanSabyResultDOM,{...args,firstOnly:true});
  assert.equal(first.rows.length,1);assert.match(first.rows[0].text,/Первый/);
  const full=await page.evaluate(scanSabyResultDOM,args);
  assert.equal(full.rows.length,2);
});

test("browser: two independent mark-all rows stop before any export",{skip:!enabled,timeout:40000},async t=>{
  const {prepareDirectRegionalBatch}=await import("../src/sabyRegionalCatalogUi.js");
  const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
  t.after(()=>browser.close());
  const context=await browser.newContext({acceptDownloads:true}),page=await context.newPage();
  await context.route("**/*",route=>route.request().url()===CATALOG?
    route.fulfill({contentType:"text/html; charset=utf-8",body:directRegionFixture(workbook().toString("base64"),{duplicate:true})}):route.abort());
  await openCatalogDocument(page);
  const observed=await observeRegionalCatalogFilter(page,{region,regionLabel,category:null});
  await assert.rejects(prepareDirectRegionalBatch(page,{observed}),/SABY_DIRECT_CATALOG_ALL_MENU_ITEM/);
  assert.deepEqual(await page.evaluate(()=>trace),["mode","mark-one","counter"]);
});
