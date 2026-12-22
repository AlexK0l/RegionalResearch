import test from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {SABY_CATALOG_URL as list,rememberSabyCatalogOrigin,openSabyCatalog} from "../src/sabyCatalogNavigation.js";
import {findSabyDetailClose} from "../src/sabyCatalogReturn.js";
import {observeSabySearchTransport} from "../src/sabySearchTransport.js";
import {submitSabyCompanySearch} from "../src/sabySearch.js";
import {directQueryProof} from "../src/sabyIndividualLookup.js";
import {readSabyFinancials,awaitSabyAnnualGrid} from "../src/sabyFinancials.js";

const detail="https://profile.saby.ru/page/contractor-info?id=11111111-1111-4111-8111-111111111111";
const inn="7707083893",next="0275009544";
test("close only the topmost button of the unique card above the mounted list",t=>{
  const stack={},box=()=>({x:10,y:15,width:25,height:25});
  const el=()=>({isConnected:true,getBoundingClientRect:box,
    closest:s=>s===".controls-StackTemplate"?stack:null});
  const card={...el(),contains:()=>false};
  const button={...el(),contains:v=>v===button,
    getAttribute:key=>({title:"Закрыть",sbisname:"floatAreaCloseButton"})[key]};
  let blocker=false,controls=[button],cards=[card],listCount=1,hit=button;
  const doc={elementFromPoint:()=>hit,querySelectorAll:s=>
      s.includes("contractorCard-dialog")?cards:s.includes("listBrowser__list")?Array(listCount):
      s.includes("controls-stack-Button__close")?controls:blocker?[el()]:[]};
  for(const [k,v] of Object.entries({document:doc,location:{href:detail},
    getComputedStyle:()=>({display:"block",visibility:"visible",opacity:"1"})})){
    const old=Object.getOwnPropertyDescriptor(globalThis,k);
    Object.defineProperty(globalThis,k,{configurable:true,value:v});
    t.after(()=>{if(old)Object.defineProperty(globalThis,k,old);else delete globalThis[k];});
  }
  const probe=(stamp=performance.timeOrigin)=>findSabyDetailClose({detail,stamp});
  assert.equal(probe(),button);
  assert.equal(probe(0),null);
  controls.push(el());assert.equal(probe(),null);controls.pop();
  blocker=true;assert.equal(probe(),null);blocker=false;
  hit=el();assert.equal(probe(),null);hit=button;
  cards.push(el());assert.equal(probe(),null);cards.pop();
  listCount=0;assert.equal(probe(),null);listCount=1;
  button.closest=()=>null;assert.equal(probe(),null);
});

test("one verified return reuses the list; reload or late close never causes a second Back",async()=>{
  for(const mode of ["mounted","remounted","timeout","same","no_button"]){
    let url=detail;
    const actions=[];
    const page={url:()=>url,evaluateHandle:async(fn,proof)=>{
      assert.equal(fn,findSabyDetailClose);
      assert.deepEqual(proof,{detail,stamp:121});
      return {dispose:async()=>{},asElement:()=>mode==="no_button"?null:{click:async()=>{
        actions.push("close");url=list;if(mode==="timeout")throw Error("late");
      }}};
    },evaluate:async()=>mode==="remounted"?122:121,waitForURL:async()=>{},
    goto:async()=>{actions.push("reload");url=list;},goBack:async()=>{actions.push("back");url=list;}};
    assert(rememberSabyCatalogOrigin(page,list,detail,{stamp:121,inn}));
    const r=await openSabyCatalog(page,{reuse:true,inn:mode==="same"?inn:next});
    assert.deepEqual(actions,["mounted","remounted","timeout"].includes(mode)?["close"]:["back"]);
    assert.equal(r.closedDetail===true,mode==="mounted");
    await openSabyCatalog(page,{reuse:true,inn:next});
    assert.equal(actions.at(-1),"reload");
  }
});

const req={url:()=>"https://profile.saby.ru/search",resourceType:()=>"fetch",postData:()=>JSON.stringify({inn})};
test("an observed request survives an Enter exception and late dispatch cancels the retry",async()=>{
  for(const when of ["press","retry"]){
    const p=new EventEmitter(),observer=observeSabySearchTransport(p,inn,{armed:false});
    p.emit("request",req);
    assert.equal(observer.dispatch().method,"unobserved");
    const calls=[];
    const field={fill:async()=>calls.push("fill"),press:async()=>{
      calls.push("press");if(when==="press")p.emit("request",req);throw Error("timeout");
    }};
    const result=await submitSabyCompanySearch(p,inn,{isListRoute:()=>true,findSearch:async()=>({field}),
      beforeFirstFill:()=>observer.arm(),dispatchSeen:()=>observer.hasExactInnEvidence(),
      wait:async()=>{if(when==="retry")p.emit("request",req);}});
    assert.deepEqual(calls,["fill","press"]);assert.equal(result.method,"observed_dispatch");
    assert.equal(observer.dispatch().method,"http");
    p.emit("response",{request:()=>req,status:()=>200});
    assert.equal(observer.dispatch().exact_response_settled,false);
    p.emit("requestfinished",req);
    assert.equal(observer.dispatch().exact_response_settled,true);
    assert(Number.isFinite(observer.dispatch().first_dispatch_ms));
    assert(!JSON.stringify(observer.dispatch()).includes(inn));
    observer.stop();
  }
});

test("distinguish a changed local grid, a wire send, and a completed request; stale input alone fails",()=>{
  const page=new EventEmitter(),o=observeSabySearchTransport(page,inn,{armed:false});
  const socket=Object.assign(new EventEmitter(),{url:()=>"wss://online.saby.ru/ws"});
  page.emit("websocket",socket);o.arm();
  const a={documentStamp:11,gridStamp:"a",inputExact:false};
  const b={...a,busy:false,inputExact:true,rows:[{branch:false}]};
  const proof=()=>directQueryProof(a,b,o.dispatch());
  socket.emit("framereceived",{payload:inn});socket.emit("framesent",{payload:inn+"5"});
  assert.equal(proof(),"unconfirmed");
  b.gridStamp="b";assert.equal(proof(),"changed_grid_only");
  assert.equal(o.dispatch().exact_dispatch_observed,false);
  socket.emit("framesent",{payload:inn});assert.equal(proof(),"dispatched_and_changed");
  assert.equal(o.dispatch().method,"websocket");
  assert.equal(o.dispatch().exact_response_settled,false);
  o.arm();b.gridStamp="a";
  for(const code of [429,200]){
    o.arm();page.emit("request",req);page.emit("response",{request:()=>req,status:()=>code});
    assert.equal(proof(),"unconfirmed");page.emit("requestfinished",req);
    assert.equal(proof(),code===429?"unconfirmed":"http_completed");
  }
  for(const change of [{documentStamp:12},{busy:true},{rows:[]},{inputExact:false},{panelOpen:true},{capped:true}])
    assert.equal(directQueryProof(a,{...b,...change},o.dispatch()),"unconfirmed");
  o.stop();assert.equal(socket.listenerCount("framesent"),0);
});

const complete=()=>({dialogRoots:1,financeHeadings:1,reportFound:true,employeeTexts:["8"],
  years:[String(new Date().getUTCFullYear()-1)],reportScale:"млн ₽",
  revenueRows:[["460.3"]],banner:"Выручка: 460.3 млн ₽"});
test("fast finance requires two complete identical snapshots of the same annual report",async()=>{
  for(const mode of ["stable","drift","remount","timeout","partial","older","ambiguous","changing"]){
    let t=0,reads=0;
    const run=awaitSabyAnnualGrid({now:()=>t,wait:async ms=>{t+=ms;},ms:550,
      page:{waitForFunction:async()=>{if(mode==="timeout")throw Error("timeout");}},
      sameCard:()=>mode!=="drift"||t===0,inspect:async()=>{
        const a=complete();reads++;
        if(t===550)return a;
        if(mode==="remount")throw Error("remount");
        if(mode==="older")a.years=[String(new Date().getUTCFullYear()-2)];
        if(mode==="partial")a.employeeTexts=[];
        if(mode==="ambiguous")a.dialogRoots=2;
        if(mode==="changing"&&reads===2)a.employeeTexts=["9"];
        return a;
      }});
    if(mode==="drift"){await assert.rejects(run,/CARD_CHANGED/);continue;}
    assert.deepEqual(await run,complete());
    assert.equal(t,mode==="stable"?100:550,mode);
  }
});
test("a proven unique dialog avoids the missing profile selector with exactly the same finance data",async()=>{
  const run=async(proven,live=1)=>{
    let moved=false,missing=0;
    const page={waitForTimeout:async()=>{},evaluate:async()=>moved?complete():{
      dialogRoots:1,profileScrollNodes:proven?0:undefined,dialogScrollNodes:1,
      financeHeadings:0,years:[],revenueRows:[],employeeTexts:[]},
    locator:s=>({first(){return this;},
      count:async()=>s.includes("item-key")||s.includes("SlidingPanel")?0:live,
      evaluate:async(fn,arg,opts)=>{
        if(s.includes("SlidingPanel")){missing+=opts.timeout;throw Error("not mounted");}
        if(arg===undefined)return {top:0,max:800};
        moved=arg>0;
      }})};
    const result=await readSabyFinancials(page,{afterWorkbook:true,sameCard:()=>true});
    assert.equal(moved,false);
    return {result,missing};
  };
  const old=await run(false),fast=await run(true);
  assert.deepEqual(old.result,fast.result);
  assert.equal(old.result.revenue_rub,460300000);
  assert.equal(fast.result.employees,8);
  assert.equal(old.missing,2200);assert.equal(fast.missing,0);
  assert.equal((await run(true,2)).missing,2200);
});

test("query dispatch is emitted exactly once per armed query, even with multiple transports",()=>{
  const page=new EventEmitter(),events=[];
  const o=observeSabySearchTransport(page,inn,{armed:false,onDispatch:e=>events.push(e)});
  const ws=Object.assign(new EventEmitter(),{url:()=>"wss://profile.saby.ru/session"});
  page.emit("websocket",ws);
  ws.emit("framesent",{payload:inn});assert.equal(events.length,0);
  o.arm();ws.emit("framesent",{payload:inn});page.emit("request",req);
  o.arm();page.emit("request",req);page.emit("request",req);
  assert.deepEqual(events.map(x=>x.method),["websocket","http"]);
  assert(events.every(e=>Object.keys(e).sort().join()==="first_dispatch_ms,method"));
  o.stop();
});

test("a late profile wrapper preserves the full scroll recovery when early dialog reads were empty",async()=>{
  let t=0,profile=false,found=false;
  const page={waitForTimeout:async ms=>{t+=ms;if(t>=550)profile=true;},
    evaluate:async()=>found?complete():{dialogRoots:1,profileScrollNodes:+profile,dialogScrollNodes:1,
      financeHeadings:0,years:[],revenueRows:[],employeeTexts:[]},
    locator:s=>({first(){return this;},
      count:async()=>s.includes("item-key")?0:s.includes("SlidingPanel")?+profile:1,
      evaluate:async(fn,arg)=>{
        if(arg===undefined)return {top:0,max:800};
        if(arg>0&&s.includes("SlidingPanel")&&profile)found=true;
      }})};
  const r=await readSabyFinancials(page,{afterWorkbook:true,sameCard:()=>true});
  assert.equal(found,true);assert.equal(r.revenue_rub,460300000);
});

test("Chromium keeps one mounted document and observes one intercepted exact-token query",
 {skip:process.env.SABY_CATALOG_BROWSER_FIXTURES!=="1",timeout:30000},async t=>{
  const {chromium}=await import("playwright");
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({serviceWorkers:"block"});
  let loads=0,requests=0;
  await page.route("**/*",route=>{
    const url=route.request().url();
    if(url===list){
      loads++;
      return route.fulfill({contentType:"text/html; charset=utf-8",body:`
        <div data-qa="contractorMain-listBrowser__list"><input id="query"></div>
        <div id="stack" class="controls-StackTemplate">
          <div data-qa="contractorCard-dialog-Stack">Карточка</div>
          <button type="button" id="close" data-qa="controls-stack-Button__close"
            title="Закрыть" sbisname="floatAreaCloseButton">Закрыть</button>
        </div>
        <script>
          history.pushState({},"",${JSON.stringify(detail)});
          document.querySelector("#close").onclick=()=>{
            document.querySelector("#stack").remove();
            history.replaceState({},"",${JSON.stringify(list)});
          };
          const field=document.querySelector("#query");
          field.onkeydown=async e=>{
            if(e.key==="Enter")await fetch("/fixture-search",{method:"POST",body:field.value});
          };
        </script>`});
    }
    if(new URL(url).pathname==="/fixture-search"&&route.request().postData()===next){
      requests++;
      return route.fulfill({status:200,body:"ok"});
    }
    return route.abort();
  });
  await page.goto(list);
  const stamp=await page.evaluate(()=>performance.timeOrigin);
  assert(rememberSabyCatalogOrigin(page,list,detail,{stamp,inn}));
  assert.equal((await openSabyCatalog(page,{reuse:true,inn:next})).closedDetail,true);
  assert.equal(loads,1);assert.equal(page.url(),list);
  const observer=observeSabySearchTransport(page,next,{armed:false});
  const done=page.waitForEvent("requestfinished",r=>r.url().endsWith("/fixture-search"));
  await submitSabyCompanySearch(page,next,{isListRoute:()=>page.url()===list,
    findSearch:async()=>({field:page.locator("#query")}),beforeFirstFill:()=>observer.arm()});
  await done;assert.equal(requests,1);
  assert.equal(observer.dispatch().exact_response_settled,true);
  observer.stop();
});

test("return closes an attested UI tab of the same card only, with the live URL and original document",async()=>{
  for(const [suffix,allow] of [["&tab=contacts",true],["&local=false",true],["&unknown=test",false],["&id=x",false],["foreign",false]]){
    let url=suffix==="foreign"?detail.replace(/1$/,"2"):detail+suffix;
    const actions=[],events=[];
    const page={url:()=>url,waitForURL:async()=>{},evaluate:async()=>321,
      evaluateHandle:async(fn,proof)=>{
        assert.equal(fn,findSabyDetailClose);assert.deepEqual(proof,{detail:url,stamp:321});
        return {asElement:()=>({click:async()=>{actions.push("close");url=list;}}),dispose:async()=>{}};
      },goto:async()=>{actions.push("reload");url=list;}};
    const current=url;url=detail;
    assert(rememberSabyCatalogOrigin(page,list,detail,{stamp:321,inn}));
    url=current;
    const hit=await openSabyCatalog(page,{reuse:true,inn:next,onReturn:e=>events.push(e)});
    assert.equal(hit.historyHit,allow,suffix);
    assert.deepEqual(actions,allow?["close"]:["reload"]);
    assert.equal(events[0].stage,allow?"catalog_close":"catalog_reload");
    if(allow)assert.equal(events[0].ui_changed,true);
  }
});
test("a delayed same-document back is observed without another action",async()=>{
  const actions=[];let url=detail;
  const page={url:()=>url,goBack:async()=>actions.push("back"),
    waitForURL:async(predicate,opts)=>{
      actions.push("settle");assert(opts.timeout<=900);
      assert(!predicate(new URL(url)));url=list;assert(predicate(new URL(url)));
    },goto:async()=>actions.push("reload")};
  assert(rememberSabyCatalogOrigin(page,list,detail,{stamp:321,inn}));
  assert((await openSabyCatalog(page,{reuse:true,inn:next})).historyHit);
  assert.deepEqual(actions,["back","settle"]);
});
test("a virtualized employee badge can reuse only a known value from the same card, never ambiguous observations",async()=>{
  for(const [priorEmployees,employeeTexts,expected] of [[8,[],100],[0,[],100],[null,[],550],[8,["9"],550],
      [8,["8","9"],550],[8,["..."],550],[8,undefined,550]]){
    let elapsed=0;
    const read=await awaitSabyAnnualGrid({priorEmployees,inspect:async()=>({...complete(),employeeTexts}),
      sameCard:()=>true,ms:550,now:()=>elapsed,wait:async ms=>{elapsed+=ms;},
      page:{waitForFunction:async()=>{}}});
    assert.equal(elapsed,expected);
    assert.deepEqual(read.employeeTexts,employeeTexts);
  }
});
test("history entry return skips only UI states of the same document and never follows a late traversal with Back",async t=>{
  const stamp=performance.timeOrigin;
  for(const mode of ["same","late","foreign","replaced","new_document","wrong_key"]){
    const chain=[list,detail,detail+"&tab=all",detail+"&tab=contacts",detail+"&tab=about"]
      .map((url,index)=>({key:"x"+index,index,url,sameDocument:true}));
    if(mode==="foreign")chain[2].url=detail.replace(/1$/,"3");
    if(mode==="new_document")chain[0].sameDocument=false;
    const actions=[];let current=chain[1],reads=0;
    const nav={get currentEntry(){return current;},entries(){
      if(++reads===2&&mode==="replaced")chain[2].key="other";
      return chain;
    },traverseTo(key){
      actions.push("traverse");assert.equal(key,"x0");
      if(mode!=="late")current=chain[0];
      return {committed:Promise.resolve(),finished:Promise.resolve()};
    }};
    const page={url:()=>current.url,goBack:async()=>actions.push("unexpected_back"),waitForURL:async()=>{if(mode==="late")throw Error("late");},
      evaluate:async(fn,arg)=>{
        const prev=["location","navigation"].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]);
        try{
          for(const [k,v] of [["location",{href:current.url}],["navigation",nav]])
            Object.defineProperty(globalThis,k,{configurable:true,value:v});
          return fn(arg);
        }finally{for(const [k,v] of prev){if(v)Object.defineProperty(globalThis,k,v);else delete globalThis[k];}}
      },goto:async()=>{actions.push("reload");current=chain[0];}};
    assert(rememberSabyCatalogOrigin(page,list,detail,{stamp,inn,listEntry:mode==="wrong_key"?"other":"x0"}));
    current=chain.at(-1);
    const out=await openSabyCatalog(page,{reuse:true,inn:next});
    assert.deepEqual(actions,mode==="same"?["traverse"]:mode==="late"?["traverse","reload"]:["reload"],mode);
    assert.equal(out.historyHit,mode==="same");
  }
});
test("request diagnostics separate dispatch, settled HTTP, failures and WS-only frames",()=>{
  const p=new EventEmitter(),o=observeSabySearchTransport(p,inn);
  const sock=Object.assign(new EventEmitter(),{url:()=>"wss://profile.saby.ru/session"});
  p.emit("websocket",sock);o.arm();
  assert.equal(o.dispatch().status,"unobserved");
  sock.emit("framesent",{payload:inn});assert.equal(o.dispatch().status,"ws_sent");
  p.emit("request",req);assert.equal(o.dispatch().status,"http_in_flight");
  p.emit("requestfailed",req);assert.equal(o.dispatch().status,"http_failed");
  for(const code of [500,200]){
    o.arm();p.emit("request",req);p.emit("response",{request:()=>req,status:()=>code});
    p.emit("requestfinished",req);
    assert.equal(o.dispatch().status,code===200?"http_complete":"http_non_success");
    assert.equal(o.dispatch().exact_response_settled,code===200);
  }
  o.stop();
});

test("the observed Companies link stays usable when Back has exhausted its budget",async()=>{
  const {findSabyCompaniesLink}=await import("../src/sabyCatalogReturn.js");
  const {noteSabyCatalogColdFallback}=await import("../src/sabyCatalogNavigation.js");
  for(const mode of ["same","timeout","new","hidden","same_inn"]){
    let url=detail;
    const actions=[];
    const p={url:()=>url,waitForURL:async()=>{},evaluate:async()=>mode==="new"?37:33,
      evaluateHandle:async(fn,proof)=>{
        if(fn===findSabyDetailClose)return {asElement:()=>null,dispose:async()=>{}};
        assert.equal(fn,findSabyCompaniesLink);
        assert.deepEqual(proof,{detail,listing:list,stamp:33,explain:true});
        return {asElement:()=>mode==="hidden"?null:{click:async()=>{
          actions.push("companies");url=list;if(mode==="timeout")throw Error("late");
        }},dispose:async()=>{}};
      },goBack:async()=>actions.push("back"),goto:async()=>{actions.push("reload");url=list;}};
    for(let i=0;i<3;i++)noteSabyCatalogColdFallback(p);
    assert(rememberSabyCatalogOrigin(p,list,detail,{stamp:33,inn}));
    const result=await openSabyCatalog(p,{reuse:true,inn:mode==="same_inn"?inn:next});
    assert.deepEqual(actions,["hidden","same_inn"].includes(mode)?["reload"]:["companies"]);
    assert.equal(result.historyHit,mode==="same");
  }
});

test("Companies link requires exact visible native navigation with no covered, duplicated or foreign button",async t=>{
  const {findSabyCompaniesLink}=await import("../src/sabyCatalogReturn.js");
  let overlay=false,shadow=false,mounted=false,duplicate=false;
  const item=()=>({isConnected:true,getBoundingClientRect:()=>({x:1,y:1,width:88,height:24})});
  const title={...item(),innerText:"Компании"};
  const a={...item(),querySelectorAll:()=>[title],closest:()=>null,href:list,getAttribute:()=>"/page/company-list-prof",
    matches:()=>true,hasAttribute:()=>false,contains:el=>el===title};
  const doc={elementFromPoint:()=>shadow?null:title,querySelectorAll:s=>
    s.startsWith('a[')?duplicate?[a,a]:[a]:s.includes("contractorCard-dialog")?[item()]:
    s.includes("contractorMain-list")?mounted?[item()]:[]:overlay?[item()]:[]};
  for(const [k,v] of Object.entries({document:doc,location:{href:detail},
    getComputedStyle:()=>({visibility:"visible",opacity:"1",display:"block",pointerEvents:"auto"})})){
    const old=Object.getOwnPropertyDescriptor(globalThis,k);
    Object.defineProperty(globalThis,k,{configurable:true,value:v});
    t.after(()=>{if(old)Object.defineProperty(globalThis,k,old);else delete globalThis[k];});
  }
  const link=()=>findSabyCompaniesLink({detail,listing:list,stamp:performance.timeOrigin});
  assert.equal(link(),a);
  overlay=true;assert.equal(link(),null);
  assert.equal(findSabyCompaniesLink({detail,listing:list,stamp:performance.timeOrigin,explain:true}),"popup_present");
  overlay=false;
  shadow=true;assert.equal(link(),null);shadow=false;
  mounted=true;assert.equal(link(),null);mounted=false;
  duplicate=true;assert.equal(link(),null);duplicate=false;
  a.href=list+"?region=wrong";assert.equal(link(),null);a.href=list;
  title.innerText="Наши партнеры";assert.equal(link(),null);
});

test("early finance movement preserves the original scroll and employee proof, with a full fallback on failure",async()=>{
  for(const mode of ["success","changed","ambiguous","later"]){
    let moved=false,restore=0,read=0,changed=false;
    const initial={dialogRoots:1,profileScrollNodes:1,financeItemMounted:true,financeNodes:0,
      financeHeadings:0,reportFound:false,employeeTexts:["8"],years:[],revenueRows:[]};
    const p={evaluate:async()=>{
      if(!moved)return restore?complete():initial;
      if(mode==="changed")changed=true;
      return {...complete(),employeeTexts:mode==="ambiguous"?["9","8"]:[],
        ...(mode==="later"&&++read===1?{revenueRows:[]}:{} )};
    },locator:()=>({count:async()=>1,evaluate:async(fn,top)=>{
      if(top===undefined){moved=true;return 5;}
      assert.equal(top,5);restore++;moved=false;return true;
    }}),waitForTimeout:async()=>{}};
    const run=readSabyFinancials(p,{afterWorkbook:true,sameCard:()=>!changed});
    if(mode==="changed"){await assert.rejects(run,/CARD_CHANGED/);continue;}
    const r=await run;
    assert.equal(restore,1);assert.equal(r.revenue_rub,460300000);assert.equal(r.employees,8);
  }
});

test("Chromium: sidebar Companies remounts the absent list with one native click and no document reload",
 {skip:process.env.SABY_CATALOG_BROWSER_FIXTURES!=="1",timeout:30000},async t=>{
  const {chromium}=await import("playwright");
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage({serviceWorkers:"block"});
  let loads=0;
  await page.route("**/*",route=>{
    if(route.request().url()!==list)return route.abort();
    loads++;
    return route.fulfill({contentType:"text/html; charset=utf-8",body:`
      <a href="/page/company-list-prof" data-name="company-list-prof" data-qa="Компании"
        class="NavigationPanels-Accordion__item NavigationPanels-Accordion__item_level-1 NavigationPanels-Accordion__prevent-default">
        <span data-qa="NavigationPanels-Accordion__title">Компании</span></a>
      <div id="card" data-qa="contractorCard-dialog-Stack">Карточка</div>
      <script>
        history.replaceState({},"",${JSON.stringify(detail)});
        window.clicks=0;
        document.querySelector("a").onclick=e=>{
          e.preventDefault();
          window.clicks++;
          document.querySelector("#card").outerHTML='<div data-qa="contractorMain-listBrowser__list">Компании</div>';
          history.pushState({},"",${JSON.stringify(list)});
        };
      </script>`});
  });
  await page.goto(list);
  const stamp=await page.evaluate(()=>performance.timeOrigin);
  assert(rememberSabyCatalogOrigin(page,list,detail,{stamp,inn}));
  const r=await openSabyCatalog(page,{reuse:true,inn:next});
  assert.equal(r.companiesLink,true);assert.equal(r.historyHit,true);
  assert.equal(page.url(),list);assert.equal(loads,1);
  assert.deepEqual(await page.evaluate(()=>[window.clicks,performance.timeOrigin]),[1,stamp]);
});

test("230 verified cross-document returns keep the live detail stamp even after the history budget",async()=>{
  const {rememberSabyStandaloneCard,noteSabyCatalogColdFallback}=await import("../src/sabyCatalogNavigation.js");
  const {findSabyCompaniesLink}=await import("../src/sabyCatalogReturn.js");
  let url=detail,stamp=20,clicks=0,reloads=0,backs=0,probes=0;
  const p={url:()=>url,waitForURL:async()=>{},evaluate:async()=>stamp,
    evaluateHandle:async(fn,proof)=>{
      probes++;
      assert.equal(fn,findSabyCompaniesLink);
      assert.deepEqual(proof,{detail,listing:list,stamp,explain:true});
      return {asElement:()=>({click:async()=>{clicks++;url=list;}}),dispose:async()=>{}};
    },goBack:async()=>{backs++;},goto:async()=>{reloads++;url=list;}};
  for(let i=0;i<3;i++)noteSabyCatalogColdFallback(p);
  for(let i=0;i<230;i++){
    url=detail;stamp++;
    const options={inn:i%2?inn:next,detailStamp:stamp};
    assert(i%2?rememberSabyStandaloneCard(p,detail,options):
      rememberSabyCatalogOrigin(p,list,detail,{...options,stamp:stamp-1,listEntry:"old"}));
    const r=await openSabyCatalog(p,{reuse:true,inn:i%2?next:inn});
    assert.equal(r.companiesLink,true);assert.equal(r.historyHit,true);
  }
  assert.deepEqual({probes,clicks,reloads,backs},{probes:230,clicks:230,reloads:0,backs:0});
  url=detail;
  assert.equal(rememberSabyStandaloneCard(p,detail,{inn}),false);
  assert(rememberSabyStandaloneCard(p,detail,{inn,detailStamp:stamp}));
  url=detail.replace("11111111-","22222222-");
  await openSabyCatalog(p,{reuse:true,inn:next});
  assert.deepEqual([probes,backs,reloads],[230,0,1]);
});

test("a slow shell at the catalog URL is awaited before any forced navigation",async()=>{
  const {enterSabyLookupCatalog}=await import("../src/sabyIndividualLookup.js");
  const events=[];let reads=0,reloads=0;
  const p={url:()=>list,goto:async()=>{reloads++;},evaluate:async fn=>{
    if(fn.name!=="inspectDirectSabyCatalogDOM")return 400;
    if(++reads<3)return null;
    return {documentStamp:400,busy:false,panelOpen:false,rows:[],visibleRows:40};
  }};
  const baseline=await enterSabyLookupCatalog(p,next,{reuseCatalogHistory:true},e=>events.push(e));
  assert.equal(baseline.documentStamp,400);
  assert.equal(reloads,0);assert.equal(events.at(-1).document_reused,true);
  assert.equal(events.at(-1).mounted_at_entry,false);
  assert.equal(events.at(-1).forced_reload,false);
  assert.equal(reads,4);
});

test("a native list return may hydrate after 3.2s without goto or accepting a busy grid",async()=>{
  const {enterSabyLookupCatalog}=await import("../src/sabyIndividualLookup.js");
  let url=detail,reads=0,reloads=0;
  const events=[],p={url:()=>url,waitForURL:async()=>{},goto:async()=>{reloads++;url=list;},
    evaluateHandle:async()=>({asElement:()=>({click:async()=>{url=list;}}),dispose:async()=>{}}),
    evaluate:async fn=>fn.name!=="inspectDirectSabyCatalogDOM"?20:
      {documentStamp:20,busy:++reads<=15,panelOpen:false,rows:[],visibleRows:40}};
  assert(rememberSabyCatalogOrigin(p,list,detail,{inn,stamp:11,detailStamp:20}));
  const baseline=await enterSabyLookupCatalog(p,next,{reuseCatalogHistory:true},e=>events.push(e));
  assert.equal(baseline.busy,false);assert.equal(reloads,0);
  assert.equal(events.at(-1).companies_link,true);
  assert.equal(events.at(-1).document_reused,true);
});

test("eight production searches on one page bind each new INN and KPP without any document navigation",async()=>{
  const {sampleOwners,testCompaniesList}=await import("../scripts/saby-warm-companies.mjs");
  const {findSabyCompaniesLink}=await import("../src/sabyCatalogReturn.js");
  const plan=Array.from({length:8},(_,i)=>String(7700000000+i));
  const kpp="770101001",name="ООО Фикстура",title="Фикстура, ООО";
  const tickets=plan.map(inn=>({state:"parsed",receipt_key:"ok",owner:{inn,kpp,name}}));
  const rows=sampleOwners(tickets,plan);
  assert.throws(()=>sampleOwners(tickets.slice(0,7),plan),/SAMPLE/);
  assert.throws(()=>sampleOwners([...tickets,tickets[0]],plan),/ROSTER/);
  let url=list,typed="",target="",clicks=0,checks=0,shell=0;
  let activated=false,restored=false,refocused=false;
  const visits=[],searches=[];
  const loc={filter(){return this;},count:async()=>1,isEditable:async()=>true,
    elementHandle:async()=>({...loc,dispose:async()=>{},
      click:async()=>{activated=true;},focus:async()=>{refocused=true;},
      evaluate:async(fn,o)=>{
      assert.equal(fn.name,"liveDirectInput");
      assert.equal(o.stamp,88);
      if(o.inspect)return {focused:clicks!==1||(typed===o.expected?refocused:activated),
        value:typed===o.expected?"exact":"previous"};
      return !shell&&(!o.expected||typed===o.expected);
    }}),
    fill:async value=>{
      if(clicks===1&&!restored){restored=true;return;}
      typed=value;
    },press:async key=>{
      if(clicks===1)assert(activated&&refocused);
      assert.equal(key,"Enter");target=typed;searches.push(target);
      // Six complete responses, one request still in flight, one
      // changed grid with no observable transport event.
      if(searches.length<8){
        const request={isNavigationRequest:()=>false,resourceType:()=>"xhr",
          url:()=>"https://profile.saby.ru/fixture",postData:()=>JSON.stringify({inn:target})};
        page.emit("request",request);
        if(searches.length<=6){
          page.emit("response",{request:()=>request,status:()=>200});
          page.emit("requestfinished",request);
        }
      }
    },nth(){return this;},boundingBox:async()=>({width:200,height:28}),
    click:async()=>{url=detail.replace("11111111-",target.slice(2)+"-");}};
  const page=Object.assign(new EventEmitter(),{url:()=>url,locator:()=>loc,waitForURL:async()=>{},waitForTimeout:async()=>{},
    evaluate:async(fn,opts)=>{
      if(fn.name==="inspectDirectSabyCatalogDOM"&&shell>0){
        shell--;
        return {documentStamp:88,busy:false,panelOpen:false,visibleRows:0,innCells:0,rows:[]};
      }
      if(fn.name==="inspectDirectSabyCatalogDOM")return {documentStamp:88,busy:false,panelOpen:false,
        inputRestored:!!opts.previousInn&&opts.previousInn===typed,
        serviceError:false,inputExact:opts.inn===target,visibleRows:1,innCells:1,chips:0,capped:false,
        explicitEmpty:false,restrictions:[],gridStamp:target,rows:opts.inn===target?[{display:title,branch:false}]:[]};
      if(fn.name==="scanSabyPrivateRegistryOwner"){
        assert.equal(opts.inn,target);assert.equal(opts.includeDocument,true);
        return {title,documentStamp:88,text:["Реквизиты","ИНН",target,"КПП",kpp].join("\n")};
      }
      return 88;
    },
    evaluateHandle:async(fn,{stamp})=>({dispose:async()=>{},asElement:()=>fn===findSabyCompaniesLink?{
      click:async()=>{assert.equal(stamp,88);clicks++;url=list;shell=clicks%2?3:0;}
    }:null})});
  const result=await testCompaniesList({page,rows,settings:{timeoutMs:8000},check:async()=>{checks++;},
    announce:(k,o)=>visits.push([k,o])});
  assert.equal(checks,8);assert.equal(clicks,7);assert.equal(result.verified_reuse,7);
  assert.deepEqual(searches,plan);assert.equal(result.forced_reloads,0);
  assert.equal(page.listenerCount("request"),0);
  assert(!JSON.stringify(visits).includes("77000000"));
  assert.equal(result.requests_observed,7);
  assert.equal(result.all_dispatches_observed,false);
  assert.equal(visits[1][1].retry_step,"verify_input");
  assert.equal(visits[1][1].retry_reason,"previous_restored");
  assert.ok(visits[1][1].input_checks.some(e=>e.action==="refocus"&&e.focused&&e.value==="exact"));
  assert.equal(result.http_completed,6);
  assert.equal(visits.filter(([,v])=>v.hydrated).length,4);
  assert.equal(result.changed_grids,8);
  assert.equal(result.exact_results,8);
  assert.deepEqual(result.transport,{http_complete:6,http_in_flight:1,unobserved:1});
  assert.equal(visits[6][1].query,"dispatched_and_changed");
  assert.equal(visits[7][1].query,"changed_grid_only");
  assert.equal(visits.at(-1)[0],"LIST_RESULT");
});

test("return input is pinned across fill/Enter and a send during fill prevents a second submission",async()=>{
  for(const mode of ["success","remount","http","ws","late","lost_route"]){
    const p=new EventEmitter(),o=observeSabySearchTransport(p,inn,{armed:false});
    const socket=Object.assign(new EventEmitter(),{url:()=>"wss://profile.saby.ru/ws"});
    p.emit("websocket",socket);
    let acquired=0,disposed=0,pressed=0,filled=0,listRoute=true;
    const run=await submitSabyCompanySearch(p,inn,{
      findSearch:async()=>({field:{}}),isListRoute:()=>listRoute,wait:async()=>{},
      pinInput:async()=>{acquired++;return {
        fill:async()=>{filled++;
          if(mode==="http")p.emit("request",req);
          if(mode==="ws")socket.emit("framesent",{payload:inn});
        },press:async()=>{pressed++;},dispose:async()=>{disposed++;}
      };},
      checkInput:async()=>{
        if(mode==="late")p.emit("request",req);
        if(mode==="lost_route")listRoute=false;
        return mode!=="remount"||acquired===2;
      },beforeFirstFill:()=>o.arm(),dispatchSeen:()=>o.hasExactInnEvidence()
    });
    assert.equal(run.ok,mode!=="lost_route");
    assert.equal(acquired,mode==="remount"?2:1);
    assert.equal(disposed,acquired);assert.equal(filled,acquired);
    assert.equal(pressed,["success","remount"].includes(mode)?1:0);
    o.stop();
  }
});

test("return input: activation, lost focus, remount, restored value and uncertain Enter are separate outcomes",async t=>{
  const {activateDirectInput,DIRECT_CATALOG_INPUT,pinDirectInput}=await import("../src/sabyDirectSearchCatalog.js");
  const grid={isConnected:true,getBoundingClientRect:()=>({width:200,height:28})};
  let active,field,popup;
  const doc={get activeElement(){return active;},querySelectorAll:s=>
    s===DIRECT_CATALOG_INPUT?[field]:s.includes("listBrowser__list")?[grid]:popup?[grid]:[]};
  for(const [k,v] of Object.entries({document:doc,location:new URL(list),
    getComputedStyle:()=>({display:"block",visibility:"visible",opacity:"1"})})){
    const old=Object.getOwnPropertyDescriptor(globalThis,k);
    Object.defineProperty(globalThis,k,{configurable:true,value:v});
    t.after(()=>{if(old)Object.defineProperty(globalThis,k,old);else delete globalThis[k];});
  }
  for(const mode of ["blur","remount","reset","other","popup","late","changed","uncertain","no_focus","during_activation"]){
    const actions=[],checks=[],retries=[];
    let sent=false,fills=0;
    const make=value=>({...grid,value,closest:()=>null,
      async evaluate(fn,opts){return fn(this,opts);},async dispose(){},
      async click(){
        if(mode!=="no_focus"||!fills)active=this;
        actions.push("click");if(mode==="during_activation")sent=true;
      },
      async focus(){actions.push("focus");if(mode!=="no_focus")active=this;},
      async fill(value){
        assert.equal(active,this);
        assert.equal(sent,false);
        actions.push("fill");this.value=value;
        if(++fills===1){
          if(mode==="remount"){this.isConnected=false;field=make(value);}
          if(["reset","late","changed"].includes(mode))this.value=next;
          if(mode==="other")this.value="foreign text";
          if(mode==="popup")popup=true;
        }
        if(mode==="blur"||mode==="no_focus")active=grid;
      },
      async press(key){
        assert.equal(key,"Enter");assert.equal(this.value,inn);
        assert.equal(active,this);assert.equal(sent,false);
        actions.push("enter");
        if(mode==="uncertain")throw Error("sensitive content "+inn);
      }
    });
    active=grid;field=make(next);popup=false;
    const stamp=performance.timeOrigin;
    const use=(f,expected,dispatchSeen,afterFill)=>activateDirectInput(f,{stamp,expected,
      previousInn:next,afterFill,dispatchSeen,emit:e=>checks.push(e)});
    const run=await submitSabyCompanySearch({},inn,{isListRoute:()=>true,
      findSearch:async()=>({field:{elementHandle:async()=>field}}),
      pinInput:f=>pinDirectInput(f,stamp),
      prepareInput:(...args)=>use(...args,false),checkInput:async(...args)=>await use(...args,true)==="exact",
      dispatchSeen:()=>sent,wait:async()=>{},onRetry:e=>retries.push(e),
      canRefill:async()=>{if(mode==="late")sent=true;return mode!=="changed";}
    });
    assert(!JSON.stringify({checks,retries,run}).includes(inn));
    assert(!JSON.stringify({checks,retries,run}).includes(next));
    assert(!JSON.stringify({checks,retries,run}).includes("foreign text"));
    assert.equal(actions.filter(x=>x==="enter").length,+["blur","reset","remount","uncertain"].includes(mode),mode);
    assert.equal(fills,mode==="during_activation"?0:mode==="reset"?2:1,mode);
    assert.equal(run.ok,["blur","remount","reset","late","during_activation"].includes(mode),mode);
    if(mode==="blur")assert.deepEqual(actions,["click","fill","focus","enter"]);
    if(mode==="remount")assert.deepEqual(actions,["click","fill","click","enter"]);
    if(mode==="reset")assert.equal(retries[0].reason,"previous_restored");
    if(mode==="no_focus")assert.deepEqual([retries[0].stage,run.stage,run.reason],["verify_input","activate","focus_lost"]);
    if(mode==="changed")assert.equal(run.reason,"retry_scope_changed");
    if(mode==="uncertain")assert.deepEqual([run.stage,run.reason],["press","press_uncertain"]);
    if(mode==="other")assert.equal(run.reason,"other_value");
  }
});

test("cancel a silent retry if a late exact request arrives while rechecking the live grid",async()=>{
  const p=new EventEmitter(),o=observeSabySearchTransport(p,inn);
  assert(o.canRetryInput());
  const run=await submitSabyCompanySearch(p,inn,{isListRoute:()=>true,
    findSearch:async()=>({field:{fill:async()=>assert.fail("duplicate")}}),
    beforeFirstFill:async()=>{await Promise.resolve();p.emit("request",req);return o.canRetryInput();},
    dispatchSeen:()=>o.hasExactInnEvidence()});
  assert.equal(run.attempts,0);
  assert.equal(o.dispatch().status,"http_in_flight");
  p.emit("requestfailed",req);
  assert.equal(o.canRetryInput(),false);
  o.arm();
  const unknown={...req,postData:()=>"unrelated"};
  p.emit("request",unknown);assert.equal(o.canRetryInput(),false);
  p.emit("response",{request:()=>unknown,status:()=>429});p.emit("requestfinished",unknown);
  assert.equal(o.canRetryInput(),false);
  o.stop();assert.equal(o.canRetryInput(),false);
});

test("an unsuccessful selection reports the observed send separately from changed rows and exact results",async()=>{
  const {testCompaniesList}=await import("../scripts/saby-warm-companies.mjs");
  const events=[];
  let submitted=false;
  const loc={filter(){return this;},count:async()=>1,isEditable:async()=>true,fill:async()=>{},press:async()=>{
    submitted=true;
    p.emit("request",{...req,isNavigationRequest:()=>false});
  }};
  const p=Object.assign(new EventEmitter(),{url:()=>list,locator:()=>loc,
    evaluate:async()=>({documentStamp:88,busy:false,panelOpen:false,inputExact:submitted,
      visibleRows:7,innCells:7,explicitEmpty:false,gridStamp:"old",rows:[]})});
  await assert.rejects(testCompaniesList({page:p,settings:{timeoutMs:1},check:async()=>{},
    rows:[{row:4,source:{"ИНН":inn,"Организация":"Фикстура, ООО"}}],
    announce:(k,o)=>events.push([k,o])}),/REUSE_NOT_CONFIRMED/);
  const [[,visit],[,summary]]=events;
  assert.equal(visit.review,"search_zero_unconfirmed");
  assert.equal(visit.transport,"http_in_flight");
  assert.equal(visit.grid,"same");assert.equal(visit.input,"exact");
  assert.deepEqual([summary.requests_observed,summary.unverified_sent,summary.http_completed,summary.exact_results],[1,1,0,0]);
  assert(!JSON.stringify(events).includes(inn));
  assert.equal(p.listenerCount("request"),0);
});

test("hydrated annual grid in a unique dialog restores the scroll after two matching reads without a redundant third read",async()=>{
  for(const mode of ["dialog","profile","timeout","wrong_card"]){
    let moved=false,reads=0,restores=0,changed=false;
    const waits=[];
    const page={
      waitForFunction:async()=>{if(mode==="timeout")throw Error("timeout");},
      waitForTimeout:async ms=>waits.push(ms),
      evaluate:async()=>{
        if(!moved)return {dialogRoots:1,profileScrollNodes:+(mode==="profile"),dialogScrollNodes:1,
          financeItemMounted:true,financeNodes:0,financeHeadings:0,reportFound:false,
          employeeTexts:["8"],years:[],revenueRows:[]};
        reads++;
        if(mode==="wrong_card"&&reads===2)changed=true;
        return {...complete(),employeeTexts:[]};
      },
      locator:s=>({count:async()=>s.includes("SlidingPanel")?+(mode==="profile"):1,
        evaluate:async(fn,top)=>{
          if(top===undefined){moved=true;return 30;}
          assert.equal(top,30);moved=false;restores++;return true;
        }})
    };
    const run=readSabyFinancials(page,{afterWorkbook:true,sameCard:()=>!changed});
    if(mode==="wrong_card"){await assert.rejects(run,/CARD_CHANGED/);continue;}
    const r=await run;
    assert.equal(r.revenue_rub,460300000);assert.equal(r.employees,8);
    assert.deepEqual([restores,moved,reads],[1,false,2]);
    if(mode==="timeout")assert(waits[0]>=500);else assert.deepEqual(waits,[100]);
  }
});

test("returning Companies input cleared after Enter retries only the unchanged, silent, same-document search",async()=>{
  const {openSabyIndividualCard}=await import("../src/sabyIndividualLookup.js");
  const {findSabyCompaniesLink}=await import("../src/sabyCatalogReturn.js");
  const kpp="027501001",title="Фикстура, ООО";
  for(const mode of ["lost","restored","sent","service","changed_grid","changed_document"]){
    const recover=mode==="lost"||mode==="restored";
    let url=detail,cleared=false,presses=0,exact=false,issued=false;
    const steps=[];
    const loc={filter(){return this;},count:async()=>1,isEditable:async()=>true,
      elementHandle:async()=>({dispose:async()=>{},evaluate:async(fn,o)=>o.inspect?{focused:true,value:"exact"}:true,
        fill:async value=>{assert.equal(value,next);},press:async()=>{
          ++presses;cleared=true;
          if(mode==="sent"||mode==="service"||presses===2){
            assert.equal(issued,false);issued=true;
            const r={...req,postData:()=>next};
            p.emit("request",r);
            p.emit("response",{request:()=>r,status:()=>mode==="service"?503:200});
            p.emit("requestfinished",r);
            if(presses===2){exact=true;cleared=false;}
          }
        }}),
      nth(){return this;},boundingBox:async()=>({width:200,height:28}),
      click:async()=>{assert.equal(exact,true);url=detail;}};
    const p=Object.assign(new EventEmitter(),{url:()=>url,locator:()=>loc,waitForURL:async()=>{},
      evaluateHandle:async fn=>({dispose:async()=>{},asElement:()=>fn===findSabyCompaniesLink?
        {click:async()=>{url=list;}}:null}),
      evaluate:async (fn,opts)=>{
        if(fn.name==="inspectDirectSabyCatalogDOM")return {
          documentStamp:mode==="changed_document"&&cleared?79:78,busy:false,panelOpen:false,
          inputExact:exact,inputEmpty:!exact&&mode!=="restored",targetCells:+exact,
          inputRestored:!exact&&mode==="restored"&&opts.previousInn===inn,
          visibleRows:1,innCells:1,chips:0,capped:false,
          explicitEmpty:false,restrictions:[],gridStamp:exact?"result":
            mode==="changed_grid"&&cleared?"different":"initial",rows:exact?[{display:title,branch:false}]:[]};
        if(fn.name==="scanSabyPrivateRegistryOwner")return {
          title,documentStamp:78,text:["Реквизиты","ИНН",next,"КПП",kpp].join("\n")};
        return 78;
      }});
    assert(rememberSabyCatalogOrigin(p,list,detail,{stamp:78,inn}));
    const run=openSabyIndividualCard(p,{"ИНН":next,"Организация":title,"КПП":kpp},
      {timeoutMs:recover?9000:1,reuseCatalogHistory:true},{readOnlyScope:true,emit:e=>steps.push(e)});
    if(recover){
      const result=await run;
      assert.equal(result.identity.kpp,kpp);assert.equal(presses,2);
      assert.deepEqual(steps.filter(s=>s.stage==="silent_query_recovery").map(s=>s.mode),["same_document"]);
      assert.equal(steps.filter(s=>s.stage==="query_dispatched").length,1);
    }else{
      await assert.rejects(run,e=>e.code===(mode==="service"?"search_service_unavailable":"search_zero_unconfirmed"));
      assert.equal(presses,1);
    }
    assert.equal(steps.some(e=>e.stage==="catalog_reload"),false);
  }
});
