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
    assert.deepEqual(actions,mode==="mounted"?["close"]:["same","no_button"].includes(mode)?["back"]:["close","reload"]);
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
