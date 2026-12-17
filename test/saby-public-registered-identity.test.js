import test from "node:test";
import assert from "node:assert/strict";
import {
  sabyPublicProfileRoute,canonicalSabyPublicRoute,
  extractSabyPublicRequisites,compareSabyPublicRequisites,
  verifyPublicSabyIdentity as verifyIsolated,allowedSabyProfileRequest,safeSabyPublicLoadDiagnostic,
  safeSabyVisibleRequisitesText,diagnoseSabyPublicRequisiteLayout,
  selectSabyPublicOwnerTitle
} from "../src/sabyPublicRegisteredIdentity.js";

const inn="7725104641",kpp="504301001",ogrn="1027739058258";
const source="АО «ДСК «Автобан»";
const short='ДСК "Автобан", АО';
const full='АКЦИОНЕРНОЕ ОБЩЕСТВО "ДОРОЖНО-СТРОИТЕЛЬНАЯ КОМПАНИЯ "АВТОБАН"';
const route="https://saby.ru/profile/"+inn+"-"+kpp;
const text=[
  "Компания, ИНН или руководитель","Реквизиты:",
  "О компании","Название: "+short,
  "ИНН: "+inn,"КПП: "+kpp,
  "Контакты","Телефоны","Связанные компании",
  "Реквизиты","Название",full,
  "ИНН",inn,"КПП",kpp,"ОГРН",ogrn,
  "ОКПО","51115503","Регистрация компании"
].join("\n");

test("Saby public profile address uses only observed exact INN and KPP",()=>{
  assert.equal(sabyPublicProfileRoute(inn,kpp),route);
  assert.equal(sabyPublicProfileRoute(inn,"50430100"),"");
  assert.equal(canonicalSabyPublicRoute(route,inn,kpp),true);
  for(const url of [
    "http://saby.ru/profile/"+inn+"-"+kpp,
    "https://saby.ru.evil.test/profile/"+inn+"-"+kpp,
    "https://evil.test/profile/"+inn+"-"+kpp,
    "https://user:pw@saby.ru/profile/"+inn+"-"+kpp,
    "https://saby.ru/profile/"+inn+"-504301002",
    "https://saby.ru/profile/"+inn+"-"+kpp+"/related"
  ])assert.equal(canonicalSabyPublicRoute(url,inn,kpp),false,url);
});

test("public requisites extract full official name from labelled registered block",()=>{
  assert.deepEqual(extractSabyPublicRequisites(text),[
    {name:full,inn,kpp,ogrn}
  ]);
  assert.deepEqual(extractSabyPublicRequisites(
    "О компании\nНазвание: "+short+"\nРеквизиты:\n- ИНН: "+inn+
    "\n- КПП: "+kpp),[]);
  assert.deepEqual(extractSabyPublicRequisites(
    "Связанные компании\nНазвание\n"+full+"\nИНН\n"+inn+"\nКПП\n"+kpp),[]);
  assert.deepEqual(extractSabyPublicRequisites(
    "Реквизиты\nО компании\nНазвание\n"+short+
    "\nИНН\n"+inn+"\nКПП\n"+kpp),[]);
  assert.deepEqual(extractSabyPublicRequisites(
    "Реквизиты\nНазвание\n"+full+"\nИНН\n7700000000\nКПП\n"+kpp),
    [{name:full,inn:"7700000000",kpp,ogrn:""}]);
});

test("source shortened title can be verified only via same public registered record",()=>{
  const observed={
    expectedInn:inn,expectedKpp:kpp,expectedName:source,
    publicTitle:short,records:extractSabyPublicRequisites(text),url:route
  };
  const verified=compareSabyPublicRequisites(observed);
  assert.equal(verified.status,"verified");
  assert.equal(verified.match_type,"short_title_registered_alias");
  assert.equal(verified.official_name,full);
  assert.equal(verified.official_inn,inn);
  assert.equal(verified.official_kpp,kpp);
  assert.equal(compareSabyPublicRequisites({
    ...observed,expectedName:full,publicTitle:"не важно"
  }).match_type,"registered_full_name");
});

test("source display mismatch and legal-form conflict remain review",()=>{
  const basics={
    expectedInn:inn,expectedKpp:kpp,publicTitle:short,
    records:extractSabyPublicRequisites(text),url:route
  };
  assert.equal(compareSabyPublicRequisites({
    ...basics,expectedName:"ООО «НЕО ТРАНС»"
  }).reason,"legal_form_conflict");
  assert.equal(compareSabyPublicRequisites({
    ...basics,expectedName:"АО «Другая компания»"
  }).reason,"name_not_matched_to_registered_entity");
  assert.equal(compareSabyPublicRequisites({
    ...basics,expectedName:source,publicTitle:""
  }).status,"review");
  assert.equal(compareSabyPublicRequisites({
    ...basics,expectedName:source,
    records:[{...basics.records[0],kpp:"504301002"}]
  }).reason,"inn_kpp_conflict");
  assert.equal(compareSabyPublicRequisites({
    ...basics,expectedName:source,url:"https://evil.example"
  }).reason,"public_route_untrusted");
});

test("two public H1 headings: use only unique visible strict source-name match",()=>{
  const selected=selectSabyPublicOwnerTitle([
    "Компании и контрагенты",short
  ],source);
  assert.deepEqual(selected,{title:short,matched:true,visible:2});
  const accepted=compareSabyPublicRequisites({
    expectedInn:inn,expectedKpp:kpp,expectedName:source,
    publicTitle:selected.title,records:extractSabyPublicRequisites(text),
    url:route
  });
  assert.equal(accepted.status,"verified");
  assert.equal(accepted.match_type,"short_title_registered_alias");
  assert.deepEqual(selectSabyPublicOwnerTitle([
    "Компании и контрагенты","Другая организация, АО"
  ],source),{title:"",matched:false,visible:2});
  // Ambiguous distinct matching headings cannot be guessed.
  assert.equal(selectSabyPublicOwnerTitle([
    short,"АО ДСК Автобан"
  ],source).title,"");
  // Matching lexical tokens alone are insufficient with a conflicting form.
  const wrongForm=compareSabyPublicRequisites({
    expectedInn:inn,expectedKpp:kpp,expectedName:source,
    publicTitle:"ООО ДСК Автобан",
    records:extractSabyPublicRequisites(text),url:route
  });
  assert.equal(wrongForm.status,"review");
  assert.equal(wrongForm.reason,"name_not_matched_to_registered_entity");
});

function isolatedFixture(page,log=[]){
  let tab;
  const browser={async newContext(options){
    log.push(options);
    return {route:async()=>{},routeWebSocket:async()=>{},on:()=>{},
      newPage:async()=>tab=await page.context().newPage(),close:async()=>{log.push("closed");await tab?.close();}};
  }};
  return {context:()=>({browser:()=>browser,newPage:()=>assert.fail("private context")})};
}
const verifyPublicSabyIdentity=(page,...args)=>verifyIsolated(isolatedFixture(page),...args);

function fakeBrowser({
  body=text,title=short,titles=null,
  landed=route
}={}) {
  let opened=0,closed=0,requested="";
  return {
    page:{
      context:()=>({newPage:async()=>{
        opened++;
        return {
          goto:async url=>{requested=url;return {status:()=>200};},
          url:()=>landed,
          evaluate:async()=>({body,title,...(titles?{titles}:{})}),
          waitForTimeout:async()=>{},
          close:async()=>{closed++;}
        };
      }})
    },
    stats:()=>({opened,closed,requested})
  };
}

test("public verifier recovers company H1 after unrelated first H1 without guessing",async()=>{
  const {page,stats}=fakeBrowser({
    title:"Поиск компаний",titles:["Поиск компаний",short]
  });
  const result=await verifyPublicSabyIdentity(page,inn,kpp,source);
  assert.equal(result.status,"verified");
  assert.equal(result.public_short_name,short);
  assert.equal(result.diagnostic.public_source_h1_matched,true);
  assert.equal(result.diagnostic.public_visible_h1_count,2);
  assert.equal(result.diagnostic.name_vs_public_title,"normalized_equal");
  assert.equal(result.diagnostic.name_vs_registered,"partial_overlap");
  assert.equal(stats().closed,1);
});

test("public verifier cannot accept different company after unmatched H1s",async()=>{
  const {page,stats}=fakeBrowser({
    title:"Поиск компаний",titles:["Поиск компаний","Другая компания, ООО"]
  });
  const result=await verifyPublicSabyIdentity(page,inn,kpp,source);
  assert.equal(result.status,"review");
  assert.equal(result.reason,"name_not_matched_to_registered_entity");
  assert.equal(result.diagnostic.public_source_h1_matched,false);
  assert.equal(result.diagnostic.public_visible_h1_count,2);
  assert.equal(stats().closed,1);
});

test("unmatched Saby public names cannot call a secondary provider, even if injected",async()=>{
  for(const landed of [route,"https://saby.ru/","https://example.test/"]){
    let calls=0;
    const external=async()=>{calls++;return {status:"verified"};};
    const {page,stats}=fakeBrowser({landed});
    const result=await verifyPublicSabyIdentity(page,inn,kpp,"ООО Чужое Название",{
      verifyIndependent:external,verifyVbr:external});
    assert.equal(result.status,"review");
    assert.equal(calls,0);
    assert.deepEqual(stats(),{opened:1,closed:1,requested:route});
  }
});
test("only the exact Saby document and first-party GET resources are permitted",()=>{
  const allow=(url,method="GET",type="document",redirect=null)=>allowedSabyProfileRequest({
    url:()=>url,method:()=>method,resourceType:()=>type,isNavigationRequest:()=>type==="document",
    redirectedFrom:()=>redirect},route);
  assert.equal(allow(route),true);
  assert.equal(allow("https://cdn.saby.ru/x","GET","script"),true);
  for(const url of ["https://saby.ru.example.org/","https://example.org/","http://saby.ru/","https://login@saby.ru/","https://saby.ru/",route+"9"])
    assert.equal(allow(url),false);
  assert.equal(allow(route,"POST"),false);
  assert.equal(allow(route,"GET","document",{}),false);
  assert.equal(allow("https://other.invalid/x","GET","script"),false);
});
test("public verification creates an empty, download-disabled browser context and never borrows the private tab",async()=>{
  const log=[],fixture=fakeBrowser();
  assert.equal((await verifyIsolated(isolatedFixture(fixture.page,log),inn,kpp,source)).status,"verified");
  assert.deepEqual(log,[{acceptDownloads:false,serviceWorkers:"block",locale:"ru-RU",storageState:{cookies:[],origins:[]}},"closed"]);
  assert.equal((await verifyIsolated(fixture.page,inn,kpp,source)).reason,"browser_context_unavailable");
  assert.equal(fixture.stats().opened,1);
});
test("late change of the public record vetoes the first matching snapshot",async()=>{
  const fixture=fakeBrowser(),tab=await fixture.page.context().newPage();
  let n=0;
  tab.evaluate=async()=>({body:++n===1?text:text.replaceAll(kpp,"111101001"),title:short});
  const result=await verifyPublicSabyIdentity({context:()=>({newPage:async()=>tab})},inn,kpp,source);
  assert.equal(result.reason,"public_identity_unstable");
  assert.equal(n,2);
});
test("public browser verified request preserves original tab and closes child tab",async()=>{
  const {page,stats}=fakeBrowser();
  const result=await verifyPublicSabyIdentity(page,inn,kpp,source);
  assert.equal(result.status,"verified");
  assert.deepEqual(stats(),{opened:1,closed:1,requested:route});
});

test("public browser redirects and missing registered records never verify",async()=>{
  for(const obj of [
    {landed:"https://attacker.test/profile/"+inn+"-"+kpp},
    {body:"О компании\nНазвание: "+short+"\nИНН: "+inn,
      title:short}
  ]) {
    const {page,stats}=fakeBrowser(obj);
    const result=await verifyPublicSabyIdentity(page,inn,kpp,source);
    assert.equal(result.status,"review");
    assert.equal(stats().closed,1);
  }
});


test("safe public diagnostic exposes no arbitrary content and distinguishes missing UI",()=>{
  const metrics=safeSabyPublicLoadDiagnostic({
    body:"Тест\nИНН\n7725104641\nРеквизиты\nКонтакты\nemail@example.com",
    bodyChars:68,domTextChars:500,h1Count:1,title:"",
  },200);
  assert.equal(metrics.http_status,200);
  assert.equal(metrics.h1_has_text,false);
  assert.equal(metrics.requisites_heading_visible,true);
  assert.equal(metrics.registered_name_label_visible,false);
  assert.equal(metrics.inn_label_visible,true);
  assert.equal(metrics.kpp_label_visible,false);
  assert.equal(JSON.stringify(metrics).includes("7725104641"),false);
  assert.equal(JSON.stringify(metrics).includes("email@example.com"),false);
});

test("large Saby profile preserves terminal registered requisites instead of truncating",()=>{
  const huge="Статистика\n"+"Данные компании\n".repeat(18000)+text;
  assert.ok(huge.length>190000);
  assert.deepEqual(extractSabyPublicRequisites(
    safeSabyVisibleRequisitesText(huge)),[{name:full,inn,kpp,ogrn}]);
});

test("public Saby profile waits for lazy-loaded requisites after DOMContentLoaded",async()=>{
  let opened=0,closed=0,calls=0,waits=0;
  const page={context:()=>({newPage:async()=>{
    opened++;
    return {
      goto:async()=>({status:()=>200}),
      url:()=>route,
      evaluate:async()=>{
        calls++;
        return {
          body:calls<=2?"Загрузка данных компании\n":
            "ДСК Автобан\n"+text,
          title:calls<=2?"":short,
          bodyChars:calls<=2?23:500,
          h1Count:calls<=2?0:1
        };
      },
      waitForTimeout:async()=>{waits++;},
      close:async()=>{closed++;}
    };
  }})};
  const result=await verifyPublicSabyIdentity(page,inn,kpp,source);
  assert.equal(result.status,"verified");
  assert.equal(result.official_inn,inn);
  assert.equal(result.diagnostic.h1_has_text,true);
  assert.equal(calls,4);
  assert.equal(waits,3);
  assert.equal(opened,1);
  assert.equal(closed,1);
});

test("public Saby page lacking DOM text reports load failure with no false verification",async()=>{
  let closed=0;
  const page={context:()=>({newPage:async()=>({
    goto:async()=>({status:()=>200}),
    url:()=>route,
    evaluate:async()=>({body:"",title:"",bodyChars:0,
      domTextChars:300,h1Count:0}),
    waitForTimeout:async()=>{},
    close:async()=>{closed++;}
  })})};
  const result=await verifyPublicSabyIdentity(page,inn,kpp,source,
    {timeoutMs:3000});
  assert.equal(result.status,"review");
  assert.equal(result.reason,"public_body_empty");
  assert.equal(result.diagnostic.dom_text_chars,300);
  assert.equal(result.diagnostic.visible_text_chars,0);
  assert.equal(closed,1);
});

test("public Saby page with HTTP error or challenge never verifies",async()=>{
  for(const [status,body,reason] of [
    [403,"", "http_status_not_ok"],
    [200,"Проверка, что вы не робот. captcha","public_page_challenge"]
  ]) {
    let closed=0;
    const page={context:()=>({newPage:async()=>({
      goto:async()=>({status:()=>status}),
      url:()=>route,
      evaluate:async()=>({body,title:"",bodyChars:body.length}),
      waitForTimeout:async()=>{},
      close:async()=>{closed++;}
    })})};
    const result=await verifyPublicSabyIdentity(page,inn,kpp,source,
      {timeoutMs:3000});
    assert.equal(result.status,"review");
    assert.equal(result.reason,reason);
    assert.equal(closed,1);
  }
});

test("public Saby missing registered name label is reported separately",async()=>{
  let closed=0;
  const body="ДСК Автобан\nРеквизиты\nИНН\n"+inn+
    "\nКПП\n"+kpp+"\nОГРН\n"+ogrn;
  const page={context:()=>({newPage:async()=>({
    goto:async()=>({status:()=>200}),
    url:()=>route,
    evaluate:async()=>({body,title:short,bodyChars:body.length}),
    waitForTimeout:async()=>{},
    close:async()=>{closed++;}
  })})};
  const result=await verifyPublicSabyIdentity(page,inn,kpp,source,
    {timeoutMs:3000});
  assert.equal(result.status,"review");
  assert.equal(result.reason,"registered_name_not_rendered");
  assert.equal(result.diagnostic.requisites_heading_visible,true);
  assert.equal(result.diagnostic.inn_label_visible,true);
  assert.equal(result.diagnostic.kpp_label_visible,true);
  assert.equal(closed,1);
});


test("real-world public requisites with intervening sublabels and punctuation",()=>{
  const cases=[
    "Реквизиты\nОсновная информация\nПолное наименование: "+full+
      "\nИНН: "+inn+";\nКПП: "+kpp+";\nОГРН: "+ogrn+".\nРегистрация компании",
    "Реквизиты\nКПП\n"+kpp+"\nИНН\n"+inn+
      "\nНазвание\n"+full+"\nОГРН\n"+ogrn+"\nКонтакты",
    "Реквизиты:\nНаименование организации "+full+
      "\nИНН "+inn+"\nКПП "+kpp+"\nОГРН "+ogrn,
    "Реквизиты\nНазвание\n"+full+"\nИНН: "+inn+";\nКПП: "+kpp+";"
  ];
  for(const value of cases){
    const result=extractSabyPublicRequisites(value);
    assert.equal(result.length,1,value.slice(0,100));
    assert.equal(result[0].name,full);
    assert.equal(result[0].inn,inn);
    assert.equal(result[0].kpp,kpp);
  }
});

test("name and INN/KPP separated by unrelated company section never join",()=>{
  const cases=[
    "Реквизиты\nНазвание\n"+full+"\nКонтакты\nИНН\n"+inn+"\nКПП\n"+kpp,
    "Реквизиты\nНазвание\n"+full+"\nИНН\n"+inn+
      "\nСвязанные компании\nКПП\n"+kpp,
    "Реквизиты\nНазвание\n"+full+"\nИНН\n"+inn+
      "\nКПП\n"+kpp+"\nНазвание\nООО ЧУЖАЯ КОМПАНИЯ",
    "Реквизиты\nНазвание\n"+full+"\nИНН\n"+inn+
      "\nКПП\n"+kpp+"\nИНН\n7707083893",
    "Реквизиты\nО компании\nНазвание\n"+full+
      "\nИНН\n"+inn+"\nКПП\n"+kpp,
    "Реквизиты:\n- ИНН: "+inn+";\n- КПП: "+kpp+";\nО компании\nНазвание: "+full,
  ];
  for(const value of cases)
    assert.deepEqual(extractSabyPublicRequisites(value),[],value.slice(0,120));
});

test("requisite-layout diagnostics show field offsets, never INN or company name",()=>{
  const input="Меню\nРеквизиты\nО компании\nРеквизиты\n" +
    "Информация\nПолное наименование\n"+full+
    "\nИНН\n"+inn+"\nКПП\n"+kpp;
  const layout=diagnoseSabyPublicRequisiteLayout(input);
  assert.equal(layout.anchors,2);
  assert.equal(layout.field_layouts[0].name_values,0);
  assert.equal(layout.field_layouts[1].name_values,1);
  assert.equal(layout.field_layouts[1].inn_values,1);
  assert.equal(layout.field_layouts[1].kpp_values,1);
  assert.equal(JSON.stringify(layout).includes(full),false);
  assert.equal(JSON.stringify(layout).includes(inn),false);
  assert.equal(JSON.stringify(layout).includes(kpp),false);
});

test("public verifier embeds safe registered-label offsets on unavailable result",async()=>{
  let closed=0;
  const body="Реквизиты\nО компании\nНазвание: "+short+
    "\nИНН: "+inn+"\nКПП: "+kpp;
  const page={context:()=>({newPage:async()=>({
    goto:async()=>({status:()=>200}),
    url:()=>route,
    evaluate:async()=>({body,title:short,bodyChars:body.length}),
    waitForTimeout:async()=>{},
    close:async()=>{closed++;}
  })})};
  const result=await verifyPublicSabyIdentity(page,inn,kpp,source,{timeoutMs:3000});
  assert.equal(result.status,"review");
  assert.equal(result.diagnostic.requisite_layout.anchors,1);
  assert.equal(result.diagnostic.requisite_layout.field_layouts[0].name_values,0);
  assert.equal(closed,1);
});
test("persistent Saby profile remains separate from a real Chromium public tab, including cookies and redirects",
  {skip:process.env.SABY_CATALOG_BROWSER_FIXTURES!=="1"},async t=>{
  const {chromium}=await import("playwright");
  const ctx=await chromium.launchPersistentContext("",{headless:true});
  t.after(()=>ctx.close());
  await ctx.addCookies([{name:"private",value:"private",url:route}]);
  const privatePage=ctx.pages()[0],browser=ctx.browser();
  assert.ok(browser?.newContext);
  const original=browser.newContext.bind(browser);
  let redirect=false,loads=0,isolatedCookies,limit;
  browser.newContext=async opts=>{
    const isolated=await original(opts);
    isolatedCookies=await isolated.cookies(route);
    const install=isolated.route.bind(isolated);
    isolated.route=(pattern,handler)=>install(pattern,request=>handler({
      request:()=>request.request(),abort:()=>request.abort(),
      fetch:async options=>{
        limit=options.maxRedirects;loads++;
        return {status:()=>redirect?302:200,dispose:async()=>{}};
      },
      fulfill:()=>request.fulfill({status:200,contentType:"text/html; charset=utf-8",
        body:"<h1>"+short+"</h1><pre>"+text+"</pre>"})
    }));
    return isolated;
  };
  assert.equal((await verifyIsolated(privatePage,inn,kpp,source)).status,"verified");
  assert.deepEqual(isolatedCookies,[]);assert.equal(limit,0);
  assert.equal(privatePage.url(),"about:blank");
  redirect=true;
  assert.equal((await verifyIsolated(privatePage,inn,kpp,source)).reason,"public_route_untrusted");
  assert.equal(loads,2);assert.equal(browser.contexts().length,1);
});

test("late public H1 must bind to unchanged requisites and survive two positive snapshots on one tab",async()=>{
  const exercise=async frames=>{
    const f=fakeBrowser(),tab=await f.page.context().newPage();
    let seen=0;
    tab.evaluate=async()=>({body:text,...frames[seen++]});
    const result=await verifyPublicSabyIdentity({context:()=>({newPage:async()=>tab})},inn,kpp,source);
    return {reason:result.reason,seen,opened:f.stats().opened};
  };
  const blank={title:"",titles:[]},ok={title:short},foreign={title:"Иная компания, АО"};
  assert.deepEqual(await exercise([blank,ok,ok]),{reason:"same_public_profile_short_and_registered_name",seen:3,opened:1});
  assert.deepEqual(await exercise([foreign,ok]),{reason:"name_not_matched_to_registered_entity",seen:1,opened:1});
  assert.equal((await exercise([blank,ok,foreign])).reason,"public_identity_unstable");
  assert.equal((await exercise([blank,{...ok,body:text.replaceAll(kpp,"111101001")}])).reason,"public_identity_unstable");
  assert.equal((await exercise([blank,{...ok,body:""}])).reason,"public_identity_unstable");
  assert.equal((await exercise([blank,blank,ok])).reason,"name_not_matched_to_registered_entity");
});
test("public mismatch diagnostics carry both name relations without actual titles, credentials or identifiers",async t=>{
  const {observe,summarize}=await import("../scripts/saby-cold-diagnostics.mjs");
  const fs=await import("node:fs"),os=await import("node:os"),path=await import("node:path");
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rr-name-detail-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,"events"),stream=observe(file,[inn],()=>{});
  try{
    stream.record("begin",{key:"full:"+inn,operation:"prepare"});
    const f=fakeBrowser({title:"Другая компания, АО"});
    const result=await verifyPublicSabyIdentity(f.page,inn,kpp,source);
    assert.equal(result.reason,"name_not_matched_to_registered_entity");
    stream.record("alias_refused",{inn,reason:result.reason});
    stream.record("SABY_SECTION_REVIEW",{inn,phase:"full",scope:"company",code:"card_legal_name_unverified"});
  }finally{stream.close();}
  const raw=fs.readFileSync(file,"utf8");
  for(const s of [inn,kpp,ogrn,source,full,"Другая компания","https://"])assert.ok(!raw.includes(s));
  const result=summarize(file).cases.find(c=>c.kind==="review");
  assert.equal(result.detail,"name_not_matched_to_registered_entity");
  assert.equal(result.public_checks.length,1);
  assert.equal(result.public_checks[0].headings,1);
  assert.equal(result.public_checks[0].title,"different");
  assert.ok(result.public_checks[0].registered);
});
