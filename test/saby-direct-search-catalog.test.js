import test from "node:test";
import assert from "node:assert/strict";
import {chromium} from "playwright";
import {prepareUnfilteredSabySearch,expandSabyAnyStatus,readDirectSabyCatalog,clickDirectResult} from "../src/sabyDirectSearchCatalog.js";
import {openSabyIndividualCard,classifySabyIndividualOwner,selectDirectInnRow} from "../src/sabyIndividualLookup.js";
const enabled=process.env.SABY_CATALOG_BROWSER_FIXTURES==="1",URL="https://profile.saby.ru/page/company-list-prof";
const inn="0275009544",foreign="1000002634",name="ООО Фикстура",kpp="027501001";
const settings={timeoutMs:15000,reuseCatalogHistory:true,publicIdentityFallback:false};
const card={inn,title:"Фикстура, ООО",kpp,ceased:false,branch:false};
test("classify actual own card, not search text; preserve legal name, KPP and branch boundaries",()=>{
 assert.equal(classifySabyIndividualOwner({inn,name,card}),"verified");
 assert.equal(classifySabyIndividualOwner({inn,name,card:{...card,ceased:true}}),"company_ceased");
 assert.equal(classifySabyIndividualOwner({inn,name,card:{...card,title:"Другая, ООО"}}),"card_legal_name_unverified");
 assert.equal(classifySabyIndividualOwner({inn,name,card:{...card,branch:true}}),"card_branch_scope_unverified");
 assert.equal(classifySabyIndividualOwner({inn,name,card,kpps:["027502001"]}),"card_kpp_conflict");
 assert.equal(classifySabyIndividualOwner({inn,name,card:{...card,inn:foreign}}),"card_render_timeout");
 assert.equal(selectDirectInnRow([{display:"Филиал",branch:true},{display:"Фикстура, ООО",branch:false}],name),0);
 assert.equal(selectDirectInnRow([{display:"A",branch:false},{display:"B",branch:false}],name),0);
 assert.equal(selectDirectInnRow([]),-1);
});
function fixtureBody(variant="active"){
 return '<!doctype html><meta charset="utf-8"><style>body{font:16px sans-serif}div,span{margin:2px;padding:2px}[hidden]{display:none!important}.company{width:500px;height:60px}</style>'+
 '<div id="catalog"><div data-name="sabyPage-MainLayout__searchTemplate"><div class="contractor-Main-SearchString__Input"><input type="text" id="query"></div></div>'+
 '<div data-qa="ContractorCommon-filterCompany__view"><div id="chipCloud" class="controls-FilterView__cloud"><div data-qa="FilterView__block"><div class="controls-FilterView__text-wrapper controls-FilterView__text_state_cloud" title="Тестовый регион" name="Region">Тестовый регион</div></div><div data-qa="FilterView__block"><span name="Status">Статус</span></div></div>'+
 '<div id="default" data-qa="FilterView__block" class="controls-FilterView__frequentFilter" hidden><div class="controls-FilterView__text-wrapper controls-FilterView__text_state_enabled"><div class="controls-FilterView__text">Все</div></div></div><div id="filter" data-qa="FilterView__icon" title="Фильтр">Фильтр</div></div>'+
 '<div id="panel" data-name="controls-FilterPanelPopup" class="contractor-FilterCompany__PanelExt" hidden><div class="contractor-FilterAllPanel__Region-margin"><input type="text"><div id="region" data-qa="SelectedCollection__item">Тестовый регион</div></div><div class="contractor-ActivitiesChooseLookup"><input type="text"></div><div id="reset" data-qa="FilterPanel__resetButton">Сбросить</div><div id="find" data-qa="FilterPanel__filterButton">Найти</div></div>'+
 '<div class="controls-LoadingIndicator"><div class="controls-Scroll-Container"><div data-qa="contractorMain-listBrowser__list"><div id="count">Найдено 77 212</div>'+
 '<div id="empty" data-qa="contractorMain-listBrowser__listTemplate" hidden><div data-qa="hint-EmptyView__title">Не найдено ни одной записи</div><p>среди действующих компаний.</p><p>Показать компании в <span id="any" data-qa="hint-Template-Markup__link">любом</span> статусе.</p>'+
 (variant==="duplicate"?'<p><span data-qa="hint-Template-Markup__link">любом</span></p>':'')+'</div>'+
 '<div id="result" class="company" data-qa="contractorMain-listBrowser__cellMain" hidden><div class="contractor-common-Templates__mainCell_line"><span>'+(variant==="branch"?"Фикстура, подразделение":"Фикстура, ООО")+' Тестовый регион </span><span class="contractor-common-Templates__mainCell_Inn"><mark>'+inn+'</mark></span></div></div>'+
 '<div id="other" class="company" data-qa="contractorMain-listBrowser__cellMain" hidden><div class="contractor-common-Templates__mainCell_line">Другая, ООО <span class="contractor-common-Templates__mainCell_Inn">'+foreign+'</span></div></div>'+
 '</div></div></div></div>'+
 '<div id="card" data-qa="contractorCard-dialog-Stack" hidden><div data-qa="headersNew-Content"><h1>'+(variant==="name_conflict"?"Другая, ООО":variant==="branch"?"Фикстура, подразделение":"Фикстура, ООО")+'</h1></div><div>Реквизиты</div><div data-qa="ContractorCard-About-ИНН"><div class="contractor-Dialog_About-publicINN_label">ИНН</div><div class="contractor-Dialog_INNKPP-pointer">'+inn+'</div></div><div>КПП</div><div>'+kpp+'</div>'+
 (variant==="ceased"?'<div>Деятельность прекращена с 12.12.2017</div>':'')+(variant==="branch"?'<div>Филиал</div><div>Головная компания</div>':'')+'</div>'+
 '<script>window.trace=[];const $=id=>document.getElementById(id);$("filter").onclick=()=>{trace.push("filter");$("panel").hidden=false};$("reset").onclick=()=>{trace.push("reset");$("region")?.remove()};$("find").onclick=()=>{trace.push("find");$("chipCloud").remove();$("default").hidden=false;$("count").textContent="Найдено 10 822 185";$("panel").hidden=true};'+
 '$("query").onkeydown=e=>{if(e.key!=="Enter")return;trace.push("search");$("count").textContent="Найдено 1 компания";$("other").hidden=false;'+
 (["ceased","duplicate"].includes(variant)?'$("empty").hidden=false;':'$("result").hidden=false;')+'};'+
 '$("any").onclick=()=>{trace.push("any");$("empty").hidden=true;$("result").hidden=false;const w=$("default").querySelector(".controls-FilterView__text-wrapper");w.className="controls-FilterView__text-wrapper controls-FilterView__text_state_cloud";w.setAttribute("name","Status");w.textContent="В любом статусе"};'+
 '$("result").onclick=()=>{trace.push("card");history.pushState({}, "", "/page/contractor-info?id=12345678-1234-1234-1234-123456789abc");$("catalog").hidden=true;$("card").hidden=false};$("other").onclick=()=>trace.push("WRONG");</script>';
}
async function fixture(t,variant){
 const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
 t.after(()=>browser.close());
 const p=await browser.newPage();
 await p.route("**/*",r=>r.request().url()===URL?r.fulfill({contentType:"text/html; charset=utf-8",body:fixtureBody(variant)}):r.abort());
 await p.goto(URL);return p;
}
test("live post-reset shape has one ordinary enabled block, but no applied restriction",{skip:!enabled,timeout:30000},async t=>{
 const p=await fixture(t);
 assert.equal((await readDirectSabyCatalog(p)).chips,2);
 assert.deepEqual(await prepareUnfilteredSabySearch(p),{changed:true,rawChips:1});
 const after=await readDirectSabyCatalog(p);
 assert.equal(after.chips,0);assert.equal(after.rawChips,1);assert.equal(after.defaults,1);
 assert.deepEqual(await prepareUnfilteredSabySearch(p),{changed:false,rawChips:1});
 assert.deepEqual(await p.evaluate(()=>trace),["filter","reset","find"]);
});
for(const [variant,expected] of [["active","verified"],["ceased","company_ceased"],["branch","card_branch_scope_unverified"],["name_conflict","card_legal_name_unverified"]]){
 test("individual route: "+variant+" -> "+expected,{skip:!enabled,timeout:45000},async t=>{
   const p=await fixture(t,variant),events=[];
   let status;
   try{
     const r=await openSabyIndividualCard(p,{"ИНН":inn,"Организация":name},settings,{emit:e=>events.push(e)});
     status=r.identity.verified?"verified":"unexpected";
   }catch(e){status=e.code||e.message;}
   assert.equal(status,expected,JSON.stringify(events));
   assert.deepEqual(await p.evaluate(()=>trace),variant==="branch"?
     ["search","filter","reset","find","search","card"]:
     ["search",...(variant==="ceased"?["any"]:[]),"card"]);
 });
}
test("a named applied region cannot masquerade as the default enabled block",{skip:!enabled,timeout:30000},async t=>{
 const p=await fixture(t);
 await p.evaluate(()=>{const w=document.querySelector('[name="Region"]');w.className="controls-FilterView__text-wrapper controls-FilterView__text_state_enabled";});
 assert.ok((await readDirectSabyCatalog(p)).chips>0);
});

test("duplicate any-status actions never receive a click",{skip:!enabled,timeout:30000},async t=>{
 const p=await fixture(t,"duplicate");
 await prepareUnfilteredSabySearch(p);
 const input=p.locator("#query");await input.fill(inn);await input.press("Enter");
 assert.equal(await expandSabyAnyStatus(p,inn,{settled:()=>true}),false);
 assert.deepEqual(await p.evaluate(()=>trace),["filter","reset","find","search"]);
});

// Reproduce the actual failed VPS precondition: one visible unknown
// default block, no available reset action. A positive result must
// still be reachable; the fixture deliberately disables every filter
// action so a future preflight regression cannot appear successful.
test("unknown one-block default never prevents submitting and opening exact INN",{skip:!enabled,timeout:30000},async t=>{
 const p=await fixture(t,"active");
 await p.evaluate(()=>{
   document.getElementById("chipCloud").remove();
   const b=document.getElementById("default");b.hidden=false;
   b.querySelector(".controls-FilterView__text-wrapper").setAttribute("title","Неизвестный стандартный фильтр");
   document.getElementById("reset").remove();
   document.getElementById("filter").onclick=()=>trace.push("FORBIDDEN_RESET");
 });
 assert.equal((await readDirectSabyCatalog(p)).chips,1);
 const r=await openSabyIndividualCard(p,{"ИНН":inn,"Организация":name},settings);
 assert.equal(r.identity.kpp,kpp);
 assert.deepEqual(await p.evaluate(()=>trace),["search","card"]);
});
test("filter view absent does not prevent positive exact-INN navigation",{skip:!enabled,timeout:30000},async t=>{
 const p=await fixture(t,"active");
 await p.evaluate(()=>document.querySelector('[data-qa="ContractorCommon-filterCompany__view"]').remove());
 const r=await openSabyIndividualCard(p,{"ИНН":inn,"Организация":name},settings);
 assert.equal(r.identity.verified,true);
 assert.deepEqual(await p.evaluate(()=>trace),["search","card"]);
});
test("active-only empty expands in place despite an unclassified current scope",{skip:!enabled,timeout:30000},async t=>{
 const p=await fixture(t,"ceased");
 await p.evaluate(()=>{
   document.getElementById("chipCloud").remove();
   const b=document.getElementById("default");b.hidden=false;
   b.querySelector(".controls-FilterView__text-wrapper").setAttribute("title","Неизвестный фильтр");
   document.getElementById("reset").remove();
 });
 await assert.rejects(openSabyIndividualCard(p,{"ИНН":inn,"Организация":name},settings),e=>e.code==="company_ceased");
 assert.deepEqual(await p.evaluate(()=>trace),["search","any","card"]);
});


test("silent input dispatch is recovered once by a fresh native catalog, without filter actions",{skip:!enabled,timeout:40000},async t=>{
 const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
 t.after(()=>browser.close());
 const p=await browser.newPage();let loads=0;
 await p.route("**/*",r=>{
   if(r.request().url()!==URL)return r.abort();
   loads++;
   const html=loads===1?fixtureBody("active").replace("</script>",
     '$("query").onkeydown=e=>{if(e.key==="Enter"){$("other").hidden=false;trace.push("silent")}};</script>'):fixtureBody("active");
   return r.fulfill({contentType:"text/html; charset=utf-8",body:html});
 });
 await p.goto(URL);
 const events=[];
 const verified=await openSabyIndividualCard(p,{"ИНН":inn,"Организация":name},settings,{emit:e=>events.push(e)});
 assert.equal(verified.identity.kpp,kpp);
 assert.equal(loads,2);
 assert.equal(events.filter(x=>x.stage==="silent_query_recovery").length,1);
 assert.deepEqual(await p.evaluate(()=>trace),["search","card"]);
});
test("multiple exact-INN list results open the first card and still require own strict identity",{skip:!enabled,timeout:30000},async t=>{
 const p=await fixture(t,"active");
 await p.evaluate(()=>{
   const row=document.getElementById("other");
   row.querySelector(".contractor-common-Templates__mainCell_Inn").textContent=
     document.querySelector("#result .contractor-common-Templates__mainCell_Inn").textContent;
 });
 const events=[];
 const result=await openSabyIndividualCard(p,{"ИНН":inn,"Организация":name},settings,{emit:e=>events.push(e)});
 assert.equal(result.identity.verified,true);
 assert.equal(events.find(x=>x.stage==="result_selected").exact_rows,2);
 assert.deepEqual(await p.evaluate(()=>trace),["search","card"]);
});

for(const interrupted of [false,true])test("two verified owners on a parked result grid use one Companies click and two fresh searches"+(interrupted?" after a restored query and lost focus":""),
 {skip:!enabled,timeout:35000},async t=>{
  const p=await fixture(t,"active");
  const events=[],options={emit:e=>events.push(e),readOnlyScope:true};
  const first=await openSabyIndividualCard(p,{"ИНН":inn,"Организация":name},settings,options);
  assert.equal(first.identity.inn,inn);
  let documents=0;
  p.on("request",r=>{if(r.isNavigationRequest())documents++;});
  await p.evaluate(({foreign,interrupted})=>{
    const a=document.createElement("a");
    a.dataset.qa="Компании";a.dataset.name="company-list-prof";a.href="/page/company-list-prof";
    a.className="NavigationPanels-Accordion__item NavigationPanels-Accordion__item_level-1 NavigationPanels-Accordion__prevent-default";
    a.innerHTML='<span data-qa="NavigationPanels-Accordion__icon" class="Company">Company</span><span hidden data-qa="NavigationPanels-Accordion__title">Компании</span>';
    document.body.prepend(a);
    a.onclick=e=>{
      e.preventDefault();window.trace.push("companies");
      history.replaceState({},"","/page/company-list-prof");
      setTimeout(()=>{document.querySelector("#card").hidden=true;document.querySelector("#catalog").hidden=false;},450);
    };
    const query=document.querySelector("#query");
    if(interrupted){
      const previous=query.value;
      let restored=false,activated=false;
      query.addEventListener("click",()=>{activated=true;});
      query.addEventListener("input",()=>{
        if(!activated)window.trace.push("not_activated");
        if(!restored){restored=true;query.value=previous;}
        query.blur();
      });
    }
    query.onkeydown=e=>{
      if(e.key!=="Enter"||e.target.value!==foreign)return;
      window.trace.push("search");
      document.querySelector("#result mark").textContent=foreign;
      document.querySelector("#other").hidden=true;
      document.querySelector("#card .contractor-Dialog_INNKPP-pointer").textContent=foreign;
    };
  },{foreign,interrupted});
  const second=await openSabyIndividualCard(p,{"ИНН":foreign,"Организация":name},settings,options);
  assert.equal(second.identity.inn,foreign);
  assert.equal(documents,0);
  assert.deepEqual(await p.evaluate(()=>trace),["search","card","companies","search","card"]);
  const ready=events.filter(e=>e.stage==="catalog_ready").at(-1);
  assert.ok(ready.companies_link&&ready.document_reused&&!ready.forced_reload);
  if(interrupted){
    const retry=events.filter(e=>e.stage==="field_reacquire");
    assert.deepEqual(retry.map(e=>[e.operation,e.reason]),[["verify_input","previous_restored"]]);
    assert.ok(events.some(e=>e.stage==="input_check"&&e.action==="refocus"&&e.focused&&e.value==="exact"));
  }
});

test("the read-only list probe never widens the account scope or opens an active-only empty result",
 {skip:!enabled,timeout:30000},async t=>{
  const p=await fixture(t,"ceased");
  await assert.rejects(openSabyIndividualCard(p,{"ИНН":inn,"Организация":name},settings,{readOnlyScope:true}),
    e=>e?.code==="search_zero_unconfirmed");
  assert.deepEqual(await p.evaluate(()=>trace),["search"]);
});

test("return from detail: a cleared input on a parked grid recovers in place and sends the INN once",
 {skip:!enabled,timeout:35000},async t=>{
  const {rememberSabyCatalogOrigin}=await import("../src/sabyCatalogNavigation.js");
  const p=await fixture(t,"active");
  const events=[],detail="https://profile.saby.ru/page/contractor-info?id=11111111-1111-4111-8111-111111111111";
  const stamp=await p.evaluate(({detail})=>{
    const a=document.createElement("a");
    a.dataset.qa="Компании";a.dataset.name="company-list-prof";a.href="/page/company-list-prof";
    a.className="NavigationPanels-Accordion__item NavigationPanels-Accordion__item_level-1 NavigationPanels-Accordion__prevent-default";
    a.innerHTML='<span data-qa="NavigationPanels-Accordion__title">Компании</span>';
    document.body.prepend(a);
    document.querySelector("#catalog").hidden=true;
    document.querySelector("#card").hidden=false;
    history.replaceState({},"",detail);
    a.onclick=e=>{
      e.preventDefault();window.trace.push("companies");
      history.replaceState({},"","/page/company-list-prof");
      document.querySelector("#card").hidden=true;
      document.querySelector("#catalog").hidden=false;
      // The URL and input are ready well before the first usable row.
      setTimeout(()=>{document.querySelector("#other").hidden=false;},950);
    };
    const q=document.querySelector("#query"),handler=q.onkeydown;
    q.onkeydown=e=>{
      if(e.key!=="Enter")return;
      if(document.querySelector("#other").hidden)window.trace.push("too_early");
      window.trace.push("lost");
      const replacement=q.cloneNode();replacement.value="";
      replacement.onkeydown=e=>{
        if(e.key!=="Enter")return;
        fetch("/fixture-search",{method:"POST",body:e.target.value}).then(()=>handler({key:"Enter"}));
      };
      q.replaceWith(replacement);
    };
    return performance.timeOrigin;
  },{detail});
  let sent=0,documents=0;
  p.on("request",r=>{if(r.isNavigationRequest())documents++;});
  await p.route("**/fixture-search",r=>{
    assert.equal(r.request().postData(),inn);sent++;
    return r.fulfill({body:"ok"});
  });
  assert(rememberSabyCatalogOrigin(p,URL,detail,{stamp,inn:foreign}));
  const r=await openSabyIndividualCard(p,{"ИНН":inn,"Организация":name,"КПП":kpp},settings,
    {readOnlyScope:true,emit:e=>events.push(e)});
  assert.equal(r.identity.kpp,kpp);
  assert.deepEqual([sent,documents],[1,0]);
  assert.deepEqual(await p.evaluate(()=>trace),["companies","lost","search","card"]);
  assert.deepEqual(events.filter(e=>e.stage==="silent_query_recovery").map(e=>e.mode),["same_document"]);
  assert.equal(events.filter(e=>e.stage==="query_dispatched").length,1);
  assert.equal(events.find(e=>e.stage==="query_proof").exact_dispatch_observed,true);
});
