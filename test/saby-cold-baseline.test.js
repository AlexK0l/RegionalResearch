import test from "node:test";
import assert from "node:assert/strict";
import {CATALOG,captureCatalogBaseline,readCatalogState,catalogFilterProof} from "../src/sabyBulkCatalogUi.js";

// Execute the production page.evaluate reader on a small in-memory filter bar.
function fixture(blocks,{region="",category="",lateReads=0}={}){
  const element=props=>({getBoundingClientRect:()=>({width:100,height:20}),
    getAttribute:()=>null,closest:()=>null,querySelector:()=>null,querySelectorAll:()=>[],...props});
  const list=element({parentElement:element()});
  const bar=blocks.map(({text="Все",name,title,cloud,nested,frequent=false,remove=false,wrappers=1,enabled=true})=>{
    const w=element({querySelectorAll:s=>frequent&&s===".controls-FilterView__text"?[element({innerText:text})]:[],
      getAttribute:key=>({name,title})[key],classList:{contains:c=>
      c==="controls-FilterView__text_state_enabled"?enabled:!!cloud}});
    return element({innerText:text,classList:{contains:c=>frequent&&c==="controls-FilterView__frequentFilter"},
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
function regionalList(){
  const region="Рязанская область",status="В любом статусе",log=[];
  let stamp=10,open=false,draft="",applied="",query="",marked=0,allMenu=false;
  const control=key=>({
    filter(){return this;},first(){return this;},nth(i){assert.equal(i,0);return this;},
    or(){return this;},getByRole(){return control("mark");},hover:async()=>{},
    count:async()=>Number(({popup:open,child:false,categorySelected:false,
      regionSelected:!!draft,remove:!!draft,menu:allMenu})[key]??true),
    inputValue:async()=>query,fill:async x=>{query=x;},
    getAttribute:async k=>key==="export"&&k==="title"?"Выгрузить":null,
    innerText:async()=>({find:"Найти",regionSelected:draft,option:region})[key],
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
        case "all":marked=77212;allMenu=false;break;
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
      chips:[status,...(applied?["Рязанская обл."]:[])],statusCandidates:[status],
      body:applied?"Найдено 77 212":"Найдено 34 674 492",
      counterText:marked?"Отмечено "+marked:"Отметить"}:stamp};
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
