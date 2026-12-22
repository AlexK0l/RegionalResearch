import test from "node:test";
import assert from "node:assert/strict";
import {CATALOG,captureCatalogBaseline,readCatalogState,catalogFilterProof} from "../src/sabyBulkCatalogUi.js";

// Execute the production page.evaluate reader on a small in-memory filter bar.
function fixture(blocks,{region="",category="",lateReads=0}={}){
  const element=props=>({getBoundingClientRect:()=>({width:100,height:20}),
    getAttribute:()=>null,closest:()=>null,querySelector:()=>null,querySelectorAll:()=>[],...props});
  const list=element({parentElement:element()});
  const bar=blocks.map(({text="Все",name,dataName,title,cloud,nested,arrow=false,frequent=false,remove=false,wrappers=1,enabled=true})=>{
    const w=element({querySelectorAll:s=>frequent&&s===".controls-FilterView__text"?[element({innerText:text})]:[],
      getAttribute:key=>({name,title,"data-name":dataName})[key],classList:{contains:c=>
      c==="controls-FilterView__text_state_enabled"?enabled:!!cloud}});
    return element({innerText:text,classList:{contains:c=>c==="controls-FilterView__block-withArrow"?arrow:frequent&&c==="controls-FilterView__frequentFilter"},
      querySelector:()=>remove?{}:null,
      querySelectorAll:s=>s==="[name]"&&nested?[element({getAttribute:k=>k==="name"?nested:null})]:Array(wrappers).fill(w),closest:()=>cloud?{}:null});
  });
  const doc={body:{innerText:"Найдено 77 212"},querySelectorAll:s=>
    s.includes("FilterView__block")?bar:s.includes("listBrowser__list")?[list]:
    s.includes("filterCompany__view")?[element()]:[]};
  const calls=[];
  let closed=false;
  const locator=key=>({
    filter(){return this;},
    count:async()=>key==="popup"?Number(!closed):key==="selectedRegion"?Number(!!region&&lateReads--<=0):
      key==="selectedCategory"?Number(!!category):1,
    locator:s=>locator(s.includes("SelectedCollection__item")?(key==="region"?"selectedRegion":"selectedCategory"):
      s.includes("Region-margin")?"region":s.includes("Button__close")?"close":
      s.includes("filterButton")?"find":"other"),
    innerText:async()=>key==="find"?"Найти":key==="selectedRegion"?region:category,
    click:async()=>{calls.push(key);assert.equal(key,"close");closed=true;}
  });
  const p={url:()=>CATALOG,frames:()=>[p],locator:()=>locator("popup"),
    evaluate:async(fn,args)=>{
      const original=globalThis.document,style=globalThis.getComputedStyle;
      try{
        globalThis.document=doc;globalThis.getComputedStyle=()=>({display:"block",visibility:"visible"});
        return fn(args);
      }finally{
        if(original===undefined)delete globalThis.document;else globalThis.document=original;
        if(style===undefined)delete globalThis.getComputedStyle;else globalThis.getComputedStyle=style;
      }
    }};
  return {p,calls};
}
test("a neutral Все presentation does not look like a selected region",async()=>{
  const {p,calls}=fixture([{}]);
  const s=await readCatalogState(p);
  assert.deepEqual(s.chips,[]);assert.equal(s.neutral,1);assert.equal(s.matchedCount,77212);
  assert.deepEqual(await captureCatalogBaseline(p),{region:"",chips:[]});
  assert.deepEqual(calls,["close"]);
});
test("an applied region remains bound during the snapshot, including a neutral block",async()=>{
  const region="Рязанская обл";
  const {p,calls}=fixture([{}, {text:region,name:"region",cloud:true}],{region});
  const s=await captureCatalogBaseline(p);
  assert.deepEqual(s,{region,chips:[region]});assert(catalogFilterProof(s.chips,region));
  assert.deepEqual(calls,["close"]);
});
test("unknown, titled, named, removable and cloud filters cannot vanish",async()=>{
  for(const x of [{text:"Действующие"},{text:""},{name:"companyType"},{name:"status"},
    {title:"Все"},{cloud:true},{remove:true},{wrappers:0},{wrappers:2},{enabled:false}]){
    const {p}=fixture([x]);
    assert.deepEqual((await readCatalogState(p)).chips,[x.text??"Все"]);
  }
  assert.equal(await readCatalogState(fixture([{},{}]).p),null);
});
test("ambiguous baseline remains blocked without clearing, selecting or ordering",async()=>{
  const {p,calls}=fixture([{text:"Все",cloud:true}]);
  await assert.rejects(captureCatalogBaseline(p),/BASELINE_FILTER_MISMATCH/);
  assert.deepEqual(calls,["close"]);
  const a=fixture([{}],{category:"49.41"});
  await assert.rejects(captureCatalogBaseline(a.p),/BASELINE_CATEGORY_ACTIVE/);
  assert.deepEqual(a.calls,["close"]);
});
test("panel verdict distinguishes an extra chip from a different selected region without printing either",async()=>{
  for(const region of ["","private region"]){
    const {p,calls}=fixture([{name:"unknown",text:"saved value"}],{region});
    p.mainFrame=()=>p;
    const events=[];
    await assert.rejects(captureCatalogBaseline(p,{emit:e=>events.push(e)}),/BASELINE_FILTER_MISMATCH/);
    const proof=events.find(e=>e.stage==="baseline_panel_proof");
    assert.equal(proof.region_present,!!region);
    assert.equal(proof.region_matches_chip,false);
    assert.equal(proof.filter_count,1);
    assert.doesNotMatch(JSON.stringify(proof),/saved value|private region/);
    assert.deepEqual(calls,["close"]);
  }
});

test("named all-status cloud persists through full and abbreviated region captions",async()=>{
  for(const name of ["Status","status"]){
    const statusChip="В любом статусе",region="Рязанская обл.";
    const {p,calls}=fixture([{name,text:statusChip,cloud:true,title:"Статус компании"},
      {name:"region",text:region,cloud:true}],{region:"Рязанская область"});
    assert.deepEqual(await captureCatalogBaseline(p),{statusChip,region,chips:[statusChip,region]});
    assert.deepEqual(calls,["close"]);
  }
});
test("status alone is preserved, active-only or foreign scopes cannot pass for any status",async()=>{
  const chip={name:"Status",text:"Все",cloud:true};
  const {p}=fixture([chip]);
  assert.deepEqual(await captureCatalogBaseline(p),{statusChip:"Все",chips:["Все"],region:""});
  for(const delta of [{name:"category"},{text:"Действующие"},{title:"Регион"}]){
    const f=fixture([{...chip,...delta}]);
    await assert.rejects(captureCatalogBaseline(f.p),/FILTER_MISMATCH/);
    assert.deepEqual(f.calls,["close"]);
  }
});

test("a nested named filter is not an anonymous default",async()=>{
  for(const name of ["Status","Region"]){
    const {p}=fixture([{nested:name}]);
    const state=await readCatalogState(p);
    assert.deepEqual(state.chips,["Все"]);
    assert.equal(state.statusChip,name==="Status"?"Все":undefined);
  }
  assert.equal((await readCatalogState(fixture([{title:"Статус компании",cloud:true}]).p)).statusChip,"Все");
});

// Model two independent surfaces: applying the panel changes the list,
// while merely closing the panel does not. Reload preserves the account
// filter and clears selection. No export or network method is supplied.
function regionalList({count=77212,download,status="В любом статусе",lag=0,latePanel=0,wrongPanel=false}={}){
  let listener;
  const region="Рязанская область",log=[];
  let stamp=10,open=false,draft="",applied="",query="",marked=0,allMenu=false;
  const control=key=>({
    filter(){return this;},first(){return this;},nth(i){assert.equal(i,0);return this;},
    or(){return this;},getByRole(){return control("mark");},hover:async()=>{},
    count:async()=>Number(({popup:open,child:false,categorySelected:false,
      regionSelected:!!draft&&!(stamp>10&&latePanel-- > 0),remove:!!draft,menu:allMenu})[key]??true),
    inputValue:async()=>query,fill:async x=>{query=x;},
    getAttribute:async k=>key==="export"&&k==="title"?"Выгрузить":null,
    innerText:async()=>({find:"Найти",regionSelected:wrongPanel&&stamp>10?"Другая область":draft,option:region})[key],
    evaluateAll:async(fn,allowed)=>fn([{innerText:region,closest:()=>null}],allowed),
    locator(s){
      if(s.includes("item__cross"))return control("remove");
      if(s.includes("SelectedCollection__item"))return control(key+"Selected");
      return resolve(s);
    },
    async click(){
      log.push(key);
      switch(key){
        case "filter":open=true;draft=applied;break;
        case "close":open=false;break;
        case "remove":draft="";break;
        case "option":draft=region;break;
        case "find":applied=draft;open=false;break;
        case "mark":marked=1;break;
        case "counter":allMenu=true;break;
        case "all":marked=count;allMenu=false;break;
        case "export":listener(download());break;
        default:throw Error("unexpected control "+key);
      }
    }
  });
  const resolve=s=>{
    for(const [text,key] of [
      ["FilterPanelPopup","popup"],["filterButton","find"],["Region-margin","region"],
      ["ActivitiesChooseLookup","category"],["Button__close","close"],["FilterView__icon","filter"],
      ["Button_clickable","child"],["suggestPopup","suggest"],["RegionItem","option"],["input","input"],
      ["row-cell-checkbox","cell"],["checkbox","mark"],["simpleMultiSelector","counter"],["export","export"],
      ["operationsPanelV","operations"],["popup-list","menu"],['data-qa="item"',"all"]
    ])if(s.includes(text))return control(key);
    throw Error("unknown selector "+s);
  };
  const page={url:()=>CATALOG,frames:()=>[page],bringToFront:async()=>{},locator:resolve,
    goto:async url=>{assert.equal(url,CATALOG);stamp++;marked=0;open=false;},
    evaluate:async(fn,args)=>args?.selectors?{documentStamp:stamp,settled:true,searchEmpty:true,
      chips:[...(status?[status]:[]),...(applied?["Рязанская обл."]:[])],statusCandidates:status?[status]:[],
      body:applied&&lag--<=0?"Найдено "+count:"Найдено 34 674 492",
      counterText:marked?"Отмечено "+marked:"Отметить"}:stamp};
  page.on=(event,fn)=>{assert.equal(event,"download");listener=fn;};
  page.off=(event,fn)=>{assert.equal(listener,fn);listener=null;};
  page.isClosed=()=>false;
  return {page,log,region,status};
}

test("all-status baseline → regional selection → durable restore after reload, without Save or Reset",async t=>{
  const {observeRegionalCatalogFilter,restoreCatalogBaseline}=await import("../src/sabyBulkCatalogUi.js");
  const {prepareDirectRegionalBatch}=await import("../src/sabyRegionalCatalogUi.js");
  const {readCatalogRestore,reserveCatalogRestore,clearCatalogRestore}=await import("../src/sabyBulkCatalogAcquisition.js");
  const fs=await import("node:fs"),os=await import("node:os"),path=await import("node:path");
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rr-scope-")),account="1".repeat(64);
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const {page,log,region,status}=regionalList();
  const old={chips:[],region:""};
  reserveCatalogRestore(dir,account,old);
  assert.deepEqual(readCatalogRestore(dir,account),old);
  clearCatalogRestore(dir,account,old);
  const baseline=await captureCatalogBaseline(page);
  assert.deepEqual(baseline,{statusChip:status,chips:[status],region:""});
  for(const statusChip of ["Действующие","",false,null])
    assert.throws(()=>reserveCatalogRestore(dir,account,{...baseline,statusChip}),/RESTORE_BASELINE/);
  const onBaselineVerified=verified=>{
    assert.deepEqual(log,["filter","close"]);
    reserveCatalogRestore(dir,account,verified);
  };
  await assert.rejects(observeRegionalCatalogFilter(page,{region,baseline:old,onBaselineVerified}),
    /BASELINE_CHANGED_BEFORE_APPLY/);
  assert.equal(readCatalogRestore(dir,account),null);
  const observed=await observeRegionalCatalogFilter(page,{region,baseline,onBaselineVerified});
  assert.equal(observed.count,77212);
  assert.equal(observed.statusChip,status);
  assert.deepEqual(observed.chips,[status,"Рязанская обл."]);
  const {adapter,batch}=await prepareDirectRegionalBatch(page,{observed});
  assert.equal((await adapter.attest(batch)).selectedCount,77212);
  assert.throws(()=>clearCatalogRestore(dir,account,old),/RESTORE_CHANGED/);
  const saved=readCatalogRestore(dir,account);
  assert.deepEqual(saved,baseline);
  assert.equal(await restoreCatalogBaseline(page,saved),true);
  assert.deepEqual(await captureCatalogBaseline(page),baseline);
  clearCatalogRestore(dir,account,saved);
  assert.equal(readCatalogRestore(dir,account),null);
  assert.deepEqual(log,["filter","close","filter","option","find","mark","counter","all",
    "filter","remove","find","filter","close"]);
});

test("Chromium: preserve a nested Status and restore the account's original filter after a new document",
 {skip:process.env.SABY_CATALOG_BROWSER_FIXTURES!=="1",timeout:60000},async t=>{
  const {chromium}=await import("playwright");
  const {observeRegionalCatalogFilter,restoreCatalogBaseline}=await import("../src/sabyBulkCatalogUi.js");
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const p=await browser.newPage({serviceWorkers:"block"});
  let documents=0;
  await p.route("**/*",route=>{
    if(route.request().url()!==CATALOG)return route.abort();
    documents++;
    return route.fulfill({contentType:"text/html; charset=utf-8",body:`
      <!doctype html><meta charset="utf-8">
      <style>body{font:16px sans-serif}button,input{padding:4px}</style>
      <div data-qa="ContractorCommon-filterCompany__view">
        <div data-qa="FilterView__block" class="controls-FilterView__cloud">
          <div class="controls-FilterView__text-wrapper"><span name="Status">В любом статусе</span></div>
        </div>
        <div id="chip" data-qa="FilterView__block" name="Region">Рязанская обл.</div>
        <button id="open" data-qa="FilterView__icon">Фильтр</button>
      </div>
      <div data-qa="contractorMain-listBrowser__list" id="list"></div>
      <div id="panel" data-name="controls-FilterPanelPopup" class="contractor-FilterCompany__PanelExt" hidden>
        <div class="contractor-FilterAllPanel__Region-margin">
          <input type="text" id="input">
          <div id="chosen" data-qa="SelectedCollection__item" hidden>Рязанская область<button
            id="remove" data-qa="SelectedCollection__item__cross" title="Удалить"></button></div>
        </div>
        <div class="contractor-ActivitiesChooseLookup"><input type="text"></div>
        <button id="find" data-qa="FilterPanel__filterButton">Найти</button>
        <button id="close" data-qa="controls-stack-Button__close">Закрыть</button>
      </div>
      <div id="suggest" data-qa="controls-suggestPopup" hidden>
        <button id="option" data-qa="regions-RegionItem__name">Рязанская область</button>
      </div>
      <script>
        const $=id=>document.getElementById(id);
        const render=()=>{
          $("chip").hidden=!localStorage.getItem("region");
          $("list").textContent=$("chip").hidden?"Найдено 34 674 492":"Найдено 77 212";
        };
        render();
        $("open").onclick=()=>{$("panel").hidden=false;$("chosen").hidden=$("chip").hidden;};
        $("close").onclick=()=>{$("panel").hidden=true;};
        $("input").oninput=()=>{$("suggest").hidden=false;};
        $("option").onclick=()=>{$("suggest").hidden=true;$("chosen").hidden=false;};
        $("remove").onclick=()=>{$("chosen").hidden=true;};
        $("find").onclick=()=>{
          if($("chosen").hidden)localStorage.removeItem("region");else localStorage.setItem("region","1");
          $("panel").hidden=true;render();
        };
      </script>`});
  });
  await p.goto(CATALOG);
  const baseline=await captureCatalogBaseline(p);
  assert.deepEqual(baseline,{statusChip:"В любом статусе",region:"",chips:["В любом статусе"]});
  const result=await observeRegionalCatalogFilter(p,{region:"Рязанская область",baseline});
  assert.equal(result.count,77212);
  assert.deepEqual(result.chips,["В любом статусе","Рязанская обл."]);
  await restoreCatalogBaseline(p,baseline);
  assert.deepEqual(await captureCatalogBaseline(p),baseline);
  assert.equal(documents,3);
  const {readDirectSabyCatalog}=await import("../src/sabyDirectSearchCatalog.js");
  await p.evaluate(()=>{
    document.body.insertAdjacentHTML("beforeend",'<div data-name="sabyPage-MainLayout__searchTemplate"><div class="contractor-Main-SearchString__Input"><input type="text"></div></div>');
    document.querySelector(".controls-FilterView__text-wrapper").setAttribute("data-name","CompanyStatus");
  });
  assert.equal((await readCatalogState(p)).statusChip,"В любом статусе");
  assert.equal((await readDirectSabyCatalog(p)).chips,0);
  await p.evaluate(()=>document.querySelector(".controls-FilterView__text-wrapper").setAttribute("data-name","Activity"));
  assert.equal((await readCatalogState(p)).statusChip,undefined);
  assert.equal((await readDirectSabyCatalog(p)).chips,1);
});

test("neutral tooltip needs a proven frequent filter, never a named/cloud/foreign scope",async()=>{
  const frequent={frequent:true,title:"Все"};
  const a=fixture([frequent]);
  assert.deepEqual(await captureCatalogBaseline(a.p),{region:"",chips:[]});
  for(const extra of [{frequent:false},{title:"Регион"},{name:"Region"},{cloud:true},{remove:true},{enabled:false}]){
    const s=await readCatalogState(fixture([{...frequent,...extra}]).p);
    assert.deepEqual(s.chips,["Все"]);
    assert.equal(s.statusChip,undefined);
  }
  for(const [title,ok] of [["Статус компании: Все",true],["Статус: Действующие",false],["Регион: Все",false]]){
    const s=await readCatalogState(fixture([{name:"Status",text:"Все",title,cloud:true}]).p);
    assert.equal(s.statusChip,ok?"Все":undefined);
  }
});
test("a named region can hydrate late, but cannot contradict the panel or reveal its caption in diagnostics",async()=>{
  const chip={text:"Рязанская обл.",name:"Region",cloud:true};
  for(const [region,ok] of [["Рязанская область",true],["Другая область",false]]){
    const {p,calls}=fixture([chip],{region,lateReads:2});
    const events=[];p.mainFrame=()=>p;
    const result=captureCatalogBaseline(p,{emit:e=>events.push(e)});
    if(ok)assert.equal((await result).region,chip.text);else await assert.rejects(result,/BASELINE_FILTER_MISMATCH/);
    const proof=events.find(e=>e.stage==="baseline_state");
    assert.equal(proof.region_field,true);assert.doesNotMatch(JSON.stringify(proof),/Рязанская|Другая/);
    assert.deepEqual(calls,["close"]);
  }
});

test("only the applied cloud's own explicit any-status caption can stand in for a missing field name",async()=>{
  const chip={text:"В любом статусе",cloud:true,frequent:true};
  const {p,calls}=fixture([chip]);
  assert.deepEqual(await captureCatalogBaseline(p),{region:"",statusChip:chip.text,chips:[chip.text]});
  assert.deepEqual(calls,["close"]);
  for(const delta of [{text:"Все"},{text:"Действующие"},{name:"Region"},{name:"Activity"},{wrappers:2},
    {title:"Мой фильтр"},{frequent:false},{cloud:false}]){
    const s=await readCatalogState(fixture([{...chip,...delta}]).p);
    assert.equal(s.statusChip,undefined,JSON.stringify(delta));
  }
});

test("Saby status field variants keep the exact original filter in the baseline",async()=>{
  for(const chip of [
    {dataName:"CompanyStatus",text:"Все",cloud:true},
    {title:"Статус компании: В любом статусе",text:"В любом статусе",cloud:true},
    {text:"В любом статусе",frequent:true,arrow:true}
  ]){
    const {p,calls}=fixture([chip]);
    assert.deepEqual(await captureCatalogBaseline(p),{region:"",statusChip:chip.text,chips:[chip.text]});
    assert.deepEqual(calls,["close"]);
  }
});
test("conflicting and unbound fields stay visible and fail before any change, with safe diagnostics",async()=>{
  for(const chip of [
    {name:"Status",dataName:"Category",text:"Все"},
    {dataName:"Region",text:"В любом статусе",frequent:true,arrow:true},
    {dataName:"Status",text:"Действующие"},
    {text:"В любом статусе",title:"Статус компании: Действующие"},
    {text:"Все",cloud:true,frequent:true,arrow:true},
    {text:"Secret business",dataName:"Private"}
  ]){
    const {p,calls}=fixture([chip]),events=[];
    p.mainFrame=()=>p;
    await assert.rejects(captureCatalogBaseline(p,{emit:e=>events.push(e)}),/FILTER_MISMATCH/);
    assert.deepEqual(calls,["close"]);
    assert.ok(events.some(e=>e.stage==="baseline_refusal"));
    assert.doesNotMatch(JSON.stringify(events),/Secret business|Private/);
  }
});

test("isolated batch: select once, validate workbook, import, restore original filters, replay entirely offline",async t=>{
  const {processBatch}=await import("../scripts/saby-regional-batch.mjs");
  const {settings}=await import("../scripts/saby-ryazan-cold.mjs");
  const {SABY_BULK_COLUMNS}=await import("../src/sabyBulkCompanyWorkbook.js");
  const {default:X}=await import("xlsx");
  const fs=await import("node:fs"),os=await import("node:os"),path=await import("node:path");
  const base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"rr-one-region-")));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const marker=base+".intent.json",cycleId="12345678-1234-4234-8234-123456789abc";
  t.after(()=>fs.rmSync(marker,{force:true}));
  const env=settings({SABY_LOGIN:"fixture",SABY_STAGE12_EXPORT_STATE_DIR:base+"/receipts"},base,cycleId);
  env.SABY_CATALOG_AUTO_DIAGNOSTICS="false";env.SABY_CATALOG_AUTO_MIN_TARGETS="1";
  fs.mkdirSync(env.SABY_CATALOG_AUTO_STATE_DIR);
  const rows=[{"Организация":"ООО Тест","ИНН":"0275009544","КПП":"027501001",__evidence:{}},
    {"Организация":"ООО Лес","ИНН":"1000002634","КПП":"100001001",__evidence:{}}];
  const input={final_result:{direct_buyers:rows,intermediaries:[],leasing:[]},saby_deferred_inns:rows.map(r=>r["ИНН"])};
  const source=structuredClone(input);
  const book=X.utils.book_new();
  const data=rows.map((r,i)=>({...r,"Название":r["Организация"],"Количество сотрудников":20+i,"Телефоны":"7491253050"+i,email:"ok"+i+"@example.org"}));
  const ws=X.utils.aoa_to_sheet([SABY_BULK_COLUMNS,...data.map(r=>SABY_BULK_COLUMNS.map(k=>r[k]??null))]);
  X.utils.book_append_sheet(book,ws,"Таблица");X.writeFile(book,base+"/companies.xlsx");
  const {page,log}=regionalList({count:2,download:()=>{
    assert.ok(fs.existsSync(marker));
    assert.ok(fs.readdirSync(env.SABY_CATALOG_AUTO_STATE_DIR).some(x=>x.startsWith("pending-")));
    return {path:async()=>base+"/companies.xlsx",failure:async()=>null,suggestedFilename:()=>"Компании.xlsx"};
  }});
  const context={};page.context=()=>context;
  const opts={env,cycleId,input,marker,check:async()=>{},session:async(fn,options)=>{
    assert.equal(options.acceptDownloads,true);return fn({page,context});
  }};
  const one=await processBatch(opts);
  assert.equal(one.orders,1);assert.equal(one.report.fields.applied,2);assert.equal(one.report.delta.fleet_sections_avoided,0);
  assert.equal(one.report.reuse,"fresh_region");assert.deepEqual(input,source);
  assert.equal(log.filter(v=>v==="export").length,1);assert.deepEqual(log.slice(-5),["filter","remove","find","filter","close"]);
  fs.unlinkSync(base+"/companies.xlsx");
  const offline={...opts,session:async()=>assert.fail("must not reopen Saby")};
  const two=await processBatch(offline);
  assert.equal(two.orders,0);assert.deepEqual(one.report,two.report);
  fs.rmSync(env.SABY_CATALOG_AUTO_STATE_DIR,{recursive:true});fs.mkdirSync(env.SABY_CATALOG_AUTO_STATE_DIR);
  await assert.rejects(processBatch(offline),/UNRESOLVED_INTENT/);
});

test("an empty list filter can set and remove one region without a global Reset button",async()=>{
  const {observeRegionalCatalogFilter,restoreCatalogBaseline}=await import("../src/sabyBulkCatalogUi.js");
  const {page,log,region}=regionalList({status:""});
  const baseline=await captureCatalogBaseline(page);
  assert.deepEqual(baseline,{region:"",chips:[]});
  const real=await observeRegionalCatalogFilter(page,{region,baseline});
  assert.equal(real.count,77212);
  await restoreCatalogBaseline(page,baseline);
  assert.deepEqual(log,["filter","close","filter","option","find","filter","remove","find"]);
});

test("late national count and delayed region selection hydrate before the irreversible boundary",async()=>{
  const {observeRegionalCatalogFilter,restoreCatalogBaseline}=await import("../src/sabyBulkCatalogUi.js");
  const {page,log,region}=regionalList({lag:4,latePanel:5});
  const baseline=await captureCatalogBaseline(page);
  const observed=await observeRegionalCatalogFilter(page,{region,baseline});
  assert.equal(observed.count,77212);
  await restoreCatalogBaseline(page,baseline,{expectedRegion:region});
  assert.deepEqual(log,["filter","close","filter","option","find","filter","remove","find","filter","close"]);
});

test("a foreign region or a conflicting popup retains the guard without a Reset, Find or Save",async()=>{
  const {observeRegionalCatalogFilter,restoreCatalogBaseline}=await import("../src/sabyBulkCatalogUi.js");
  const {page,log,region}=regionalList({wrongPanel:true});
  const baseline=await captureCatalogBaseline(page);
  await observeRegionalCatalogFilter(page,{region,baseline});
  log.length=0;
  await assert.rejects(restoreCatalogBaseline(page,baseline,{expectedRegion:"Московская область"}),/FOREIGN_SCOPE/);
  assert.deepEqual(log,[]);
  await assert.rejects(restoreCatalogBaseline(page,baseline,{expectedRegion:region}),/STATUS_PANEL_CHANGED/);
  assert.deepEqual(log,["filter","close"]);
});

test("the next isolated session restores the recorded status before allowing any individual search",async t=>{
  const {acquireSabyRegionalCatalog,catalogRestorePending}=await import("../src/sabyBulkCatalogRuntime.js");
  const {observeRegionalCatalogFilter}=await import("../src/sabyBulkCatalogUi.js");
  const {reserveCatalogRestore}=await import("../src/sabyBulkCatalogAcquisition.js");
  const {sabyRegistryAccount}=await import("../src/sabyCompanyRegistry.js");
  const fs=await import("node:fs"),os=await import("node:os"),path=await import("node:path");
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"rr-only-restore-")));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const env={SABY_LOGIN:"fixture",SABY_CATALOG_AUTO_STATE_DIR:root};
  const {page,log,region}=regionalList({latePanel:4});
  const context={};page.context=()=>context;
  const baseline=await captureCatalogBaseline(page);
  await observeRegionalCatalogFilter(page,{region,baseline,
    onBaselineVerified:b=>reserveCatalogRestore(root,sabyRegistryAccount(env.SABY_LOGIN),b)});
  assert.ok(catalogRestorePending(env));
  log.length=0;
  const opts={env,context,page,restoreOnly:true,beforeReserve:async()=>assert.fail("no order")};
  await assert.rejects(acquireSabyRegionalCatalog({...opts,region:"Тверская область"}),/RESTORE_REQUIRED/);
  assert.ok(catalogRestorePending(env));assert.deepEqual(log,[]);
  const result=await acquireSabyRegionalCatalog({...opts,region});
  assert.equal(result.status,"restored_only");
  assert.equal(catalogRestorePending(env),false);
  assert.deepEqual(log,["filter","remove","find","filter","close"]);
});

test("a stale preselection count is rechecked in the same scope before the first mark, never by repeating Find",async()=>{
  const {observeRegionalCatalogFilter}=await import("../src/sabyBulkCatalogUi.js");
  const {prepareDirectRegionalBatch}=await import("../src/sabyRegionalCatalogUi.js");
  const {page,log,region}=regionalList();
  const baseline=await captureCatalogBaseline(page);
  const actual=await observeRegionalCatalogFilter(page,{region,baseline});
  const observed={...actual,count:actual.count-1};
  log.length=0;
  await assert.rejects(prepareDirectRegionalBatch(page,{observed}),/UNCONFIRMED_COUNT_CHANGE/);
  assert.deepEqual(log,[]);
  let updates=0;
  const {batch}=await prepareDirectRegionalBatch(page,{observed,confirmCount:n=>{
    updates++;assert.equal(n,actual.count);assert.deepEqual(log,[]);return true;
  }});
  assert.equal(updates,1);assert.equal(batch.count,77212);assert.equal(batch.matchedCount,77212);
  assert.deepEqual(log,["mark","counter","all"]);
});

test("Ryazan 231993 and 231992 are refused before marking even with the large local reader",async()=>{
  const {observeRegionalCatalogFilter,restoreCatalogBaseline}=await import("../src/sabyBulkCatalogUi.js");
  const {prepareDirectRegionalBatch}=await import("../src/sabyRegionalCatalogUi.js");
  for(const count of [231993,231992]){
    const {page,log,region}=regionalList({count});
    const baseline=await captureCatalogBaseline(page);
    const observed=await observeRegionalCatalogFilter(page,{region,baseline});
    assert.equal(observed.count,count);
    log.length=0;
    for(const maxRows of [100000,300000]){
      const events=[];
      await assert.rejects(prepareDirectRegionalBatch(page,{observed,maxRows,emit:e=>events.push(e)}),
        {message:"SABY_DIRECT_CATALOG_PROVIDER_ROW_LIMIT"});
      assert.deepEqual(events,[{stage:"catalog_export_refused",code:"SABY_DIRECT_CATALOG_PROVIDER_ROW_LIMIT",
        requested:count,provider_limit:100000}]);
      assert.deepEqual(log,[]);
    }
    assert.equal(await restoreCatalogBaseline(page,baseline,{expectedRegion:region}),true);
    assert.deepEqual(log,["filter","remove","find","filter","close"]);
    assert.deepEqual(await captureCatalogBaseline(page),baseline);
  }
});

test("100000 can be attested on a simulated list without exporting and a lower local cap still applies",async()=>{
  const {observeRegionalCatalogFilter,restoreCatalogBaseline}=await import("../src/sabyBulkCatalogUi.js");
  const {prepareDirectRegionalBatch}=await import("../src/sabyRegionalCatalogUi.js");
  for(const maxRows of [100000,99999]){
    const {page,log,region}=regionalList({count:100000});
    const baseline=await captureCatalogBaseline(page);
    const observed=await observeRegionalCatalogFilter(page,{region,baseline});
    log.length=0;
    const prepared=prepareDirectRegionalBatch(page,{observed,maxRows});
    if(maxRows===100000){
      const {adapter,batch}=await prepared;
      assert.equal((await adapter.attest(batch)).selectedCount,100000);
      assert.equal(batch.matchedCount,100000);
      assert.deepEqual(log,["mark","counter","all"]);
    }else{
      await assert.rejects(prepared,{message:"SABY_DIRECT_CATALOG_LOCAL_ROW_LIMIT"});
    }
    assert.equal(await restoreCatalogBaseline(page,baseline,{expectedRegion:region}),true);
    assert.equal(log.includes("export"),false);
  }
});

test("a region growing from 100000 to 100001 cannot be re-admitted during selection",async()=>{
  const {observeRegionalCatalogFilter}=await import("../src/sabyBulkCatalogUi.js");
  const {prepareDirectRegionalBatch}=await import("../src/sabyRegionalCatalogUi.js");
  const {page,log,region}=regionalList({count:100001});
  const baseline=await captureCatalogBaseline(page);
  const actual=await observeRegionalCatalogFilter(page,{region,baseline});
  assert.equal(actual.count,100001);
  log.length=0;
  const events=[];
  await assert.rejects(prepareDirectRegionalBatch(page,{observed:{...actual,count:100000},maxRows:300000,
    emit:e=>events.push(e),confirmCount:()=>assert.fail("oversized count reached confirmation")}),
    {message:"SABY_DIRECT_CATALOG_PROVIDER_ROW_LIMIT"});
  assert.deepEqual(events.at(-1),{stage:"catalog_export_refused",code:"SABY_DIRECT_CATALOG_PROVIDER_ROW_LIMIT",
    requested:100001,provider_limit:100000});
  assert.deepEqual(log,[]);
});
