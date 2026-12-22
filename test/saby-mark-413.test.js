import test from "node:test";
import assert from "node:assert/strict";
import {verifiedInnChecksum} from "../src/sabyMissingInnRecovery.js";
import {roster,validatePlan,verifyVisible,candidate,identity,auditMarks,gatedAudit,locateMark} from "../src/sabyMarkRoster.js";
import {createRosterUI} from "../src/sabyMarkRosterUI.js";
import {readMarkCount,tapMarkOnce} from "../src/sabyMarkControls.js";
import {CATALOG} from "../src/sabyBulkCatalogUi.js";

const ids=Array.from({length:413},(_,i)=>{
  for(let k=0;k<100;k++){
    const id=String((i+1)*100+k).padStart(i<400?10:12,"0");
    if(verifiedInnChecksum(id))return id;
  }
  throw Error("fixture");
});
const targets=ids.map((inn,i)=>({inn,kpp:"",position:i+1}));
test("413 text identifiers include 13 IPs and the unvisited positions",()=>{
  const rows=ids.map((inn,i)=>({"ИНН":inn,"Организация":"ООО Пример "+i}));
  const input={saby_deferred_inns:ids,final_result:{direct_buyers:rows,intermediaries:[],leasing:[]}};
  const cp={saby_pass_state:{planned_inns:ids,attempted:ids.filter((_,i)=>![230,384].includes(i))},
    final_result:{...input.final_result,direct_buyers:rows.slice().reverse()}};
  assert.deepEqual(roster(input,cp),targets);
});
for(const fault of ["duplicate","short","order","number","checksum","malformed"]){
  test("invalid plan: "+fault,()=>{
    const a=ids.slice();
    if(fault==="duplicate")a[10]=a[1];
    if(fault==="short")a.pop();
    if(fault==="order")a.reverse();
    if(fault==="number")a[0]=Number(a[0]);
    if(fault==="checksum")a[0]=a[0].slice(0,-1)+((Number(a[0].at(-1))+1)%10);
    if(fault==="malformed")a[0]+=" ";
    assert.throws(()=>validatePlan(a,fault==="order"?ids:a));
  });
}
const t={...targets[0],kpp:"620101001"};
const row={inn:t.inn,caption:"Образец, ООО",kpps:[],branch:false,head:false,checked:false};
test("ambiguous multiple exact INNs must never be resolved by picking the first",()=>{
  assert.equal(candidate(t,[row,row]).reason,"multiple_exact_inn");
  assert.equal(candidate(t,[row,{...row,branch:true}]).reason,"multiple_exact_inn");
  assert.equal(candidate(t,[{...row,branch:true}]).reason,"branch_only");
  assert.equal(candidate(t,[row,{...row,kpps:[t.kpp]}]).index,1);
  assert.equal(candidate(t,[{...row,branch:true},{...row,head:true}]).index,1);
  assert.equal(candidate(t,[{...row,kpps:["620199999"]}]).reason,"kpp_conflict");
  assert.equal(candidate(t,[{...row,checked:null}]).reason,"checkbox_unavailable");
});
test("do not infer a 12-digit owner by KPP or nearby row",()=>{
  const ip=targets.at(-1),r={...row,inn:ip.inn};
  assert.equal(candidate(ip,[r]).index,0);
  assert.equal(candidate(ip,[r,r]).reason,"multiple_ip");
  assert.equal(candidate(ip,[{...r,kpps:[t.kpp]}]).reason,"kpp_conflict");
  assert.equal(candidate(ip,[row]).reason,"row_unreadable");
});
test("foreign, duplicated and substituted visible marks stop a click",()=>{
  const known=new Map([[t.inn,identity(row)]]);
  verifyVisible([{...row,checked:true}],known);
  for(const rows of [[row,row],[{...row,caption:"другая"}],[{...row,inn:ids[1]}]])
    assert.throws(()=>verifyVisible(rows,known),/UNEXPECTED_MARK/);
});
test("numeric badge only, no mark-all shortcuts",()=>{
  assert.equal(readMarkCount("Отмечено 413"),413);
  assert.equal(readMarkCount("Отметить"),0);
  assert.equal(readMarkCount("Отмечено всё"),null);
  assert.equal(readMarkCount("Найдено 413"),null);
});
function mock(fault="",n=413){
  const events=[],held=new Set(),writes=[],verified=[],seen=[];
  let closed=false,cleared=false;
  const ui={
    async start(){if(fault==="occupied")throw Error("SABY_MARK_EXISTING_SELECTION");},
    async find(t,known,pending,phase){
      const p=t.position;
      if(phase==="collect"&&!known.has(t.inn)){
        seen.push(p);
        if(fault==="collision"&&p===4)throw Error("COLD_PRODUCTION_BUSY");
      }
      if(phase==="verify")verified.push([p,held.size,cleared]);
      const r={position:p,key:"owner-"+p,checked:held.has(p),count:held.size,sent:true,transport:"http_complete",matches:1};
      if(fault==="bad_count"&&p===3&&phase==="collect")r.count--;
      if(fault==="swapped"&&p===3&&phase==="verify")r.key="another owner";
      if(fault==="stale_verify"&&p===3&&phase==="verify")r.reason="stale_grid";
      if(fault==="flag"&&p===2&&phase==="verify")r.checked=false;
      if(fault==="skip"&&[2,231].includes(p)){r.reason="multiple_exact_inn";delete r.key;}
      if(fault==="skip"&&p===385)r.sent=false;
      if(fault==="no_dispatch"){r.sent=false;r.transport="unobserved";}
      if(fault==="prechecked"&&p===2&&phase==="collect")r.checked=true;
      return r;
    },
    async change(t,r,want,known,record){
      const p=t.position;
      assert.equal(held.has(p),!want);
      if(fault==="covered"&&want&&p===4)throw Error("SABY_MARK_SUGGESTIONS_PERSIST");
      record();
      writes.push([p,want]);
      if(fault==="undo"&&!want&&p===4)throw Error("SABY_MARK_CLICK_UNCONFIRMED");
      if(fault==="before"&&p===3&&want)throw Error("SABY_MARK_CLICK_UNCONFIRMED");
      if(want)held.add(p);else held.delete(p);
      if(fault==="after"&&p===3&&want)throw Error("SABY_MARK_CLICK_UNCONFIRMED");
      return {...r,checked:held.has(p),count:held.size};
    },
    async clear(){cleared=true;if(fault==="reset")held.clear();return {empty:true,count:held.size};},
    async close(){assert.equal(held.size,0);closed=true;}
  };
  return {ui,events,held,writes,seen,verified,closed:()=>closed,
    run:()=>auditMarks(targets.slice(0,n),ui,{emit:(k,v)=>events.push([k,v]),stop:()=>fault==="cancel"&&held.size===4})};
}
test("first two selectable roster rows are proved and fully undone before collecting all 413",async()=>{
  const x=mock(),gates=[];
  const r=await gatedAudit(targets,x.ui,{emit:(k,v)=>{
    if(k==="PILOT_OK")gates.push([v.removed,x.held.size,x.closed(),x.writes.length]);
  }});
  assert.deepEqual(gates,[[2,0,true,4]]);
  assert.equal(x.writes.length,830);
  assert.equal(r.all_retained,true);assert.equal(r.verified,413);
  assert.equal(x.held.size,0);
});
test("pilot cleanup error prevents every subsequent selection",async()=>{
  const x=mock(),change=x.ui.change;
  x.ui.change=async(t,r,w,...rest)=>{
    if(!w&&t.position===1)throw Error("SABY_MARK_CELL_NOT_ACTIONABLE");
    return change(t,r,w,...rest);
  };
  await assert.rejects(gatedAudit(targets,x.ui),/CELL_NOT_ACTIONABLE/);
  assert.deepEqual(x.seen,[1,2]);
  assert.deepEqual(x.writes,[[1,true],[2,true],[2,false]]);
});
test("pilot cannot consume pre-existing marks left by a previous session",async()=>{
  const x=mock("occupied");
  await assert.rejects(gatedAudit(targets,x.ui),/EXISTING_SELECTION/);
  assert.deepEqual(x.writes,[]);
});
test("a missing B result after A removal is re-read once via the empty query",async()=>{
  const x=mock("",3),find=x.ui.find,clear=x.ui.clear;
  let reset=false,misses=0;
  x.ui.clear=async(...args)=>{
    if(x.held.size===1&&misses)reset=true;
    return {...await clear(...args),visible:new Set([ids[0],ids[2]])};
  };
  x.ui.find=async(t,m,p,phase)=>{
    const r=await find(t,m,p,phase);
    if(t.position===2&&phase==="cleanup"&&!reset){
      assert.deepEqual([...x.held],[2]);
      misses++;
      return {...r,reason:"no_exact_inn",key:undefined,checked:undefined};
    }
    return r;
  };
  const r=await x.run();
  assert.equal(misses,1);assert.equal(r.cleanup,true);
  assert.deepEqual(x.writes.slice(-3),[[3,false],[1,false],[2,false]]);
  assert.equal(x.events.filter(([k])=>k==="RECOVERY").length,2);
});
test("unstable search retry is bounded and cannot itself perform a click",async()=>{
  let reads=0,clears=0;
  const ui={find:async()=>{reads++;throw Error("SABY_MARK_SEARCH_UNSTABLE");},
    clear:async()=>{clears++;return {empty:true,count:1};}};
  await assert.rejects(locateMark(ui,t,new Map([[t.inn,"x"]]),null,"cleanup",()=>{}),/UNSTABLE/);
  assert.deepEqual([reads,clears],[2,1]);
});
test("unknown mark, network block, route drift and a lost checkbox cannot trigger a new search",async()=>{
  let resets=0;
  const ui={clear:async()=>{resets++;}};
  for(const reason of ["UNEXPECTED_MARK","HTTP_BLOCKED","ROUTE","DOCUMENT_CHANGED"]){
    ui.find=async()=>{throw Error("SABY_MARK_"+reason);};
    await assert.rejects(locateMark(ui,t,new Map(),null,"verify",()=>{}),new RegExp(reason));
  }
  ui.find=async()=>({position:t.position,count:1,key:"x",checked:false});
  assert.equal((await locateMark(ui,t,new Map([[t.inn,"x"]]),null,"verify",()=>{})).checked,false);
  assert.equal(resets,0);
});
test("a changed count during the neutral reset blocks the second read",async()=>{
  let reads=0;
  const ui={find:async()=>{reads++;return {position:t.position,count:1,reason:"empty_result"};},
    clear:async()=>({empty:true,count:2})};
  await assert.rejects(locateMark(ui,t,new Map([[t.inn,"x"]]),null,"cleanup",()=>{}),/COUNT_ON_RESET/);
  assert.equal(reads,1);
});
for(const issued of [false,true]){
  test("covered unfiltered cell may switch to a scoped query only before dispatch: dispatched="+issued,async()=>{
    const x=mock("",2),{find,change}=x.ui;
    let queries=0;
    x.ui.find=async(t,m,p,phase,options)=>{
      const r=await find(t,m,p,phase);
      if(options?.forceQuery)queries++;
      else if(phase==="cleanup"&&t.position===1)r.visibleUndo=true;
      return r;
    };
    x.ui.change=async(t,r,w,...rest)=>{
      if(r.visibleUndo){
        if(issued)await change(t,r,w,...rest);
        throw Error("SABY_MARK_CELL_NOT_ACTIONABLE");
      }
      return change(t,r,w,...rest);
    };
    if(issued)await assert.rejects(x.run(),/CELL_NOT_ACTIONABLE/);
    else assert.equal((await x.run()).cleanup,true);
    assert.equal(queries,issued?0:1);
    assert.deepEqual(x.writes,[[1,true],[2,true],[2,false],[1,false]]);
  });
}
test("all 413 checked with peak held, then exactly 413 individual removals",async()=>{
  const x=mock(),r=await x.run();
  assert.equal(r.all_retained,true);assert.equal(r.peak,413);assert.equal(r.removed,413);
  assert.deepEqual(x.seen,targets.map(t=>t.position));
  assert.deepEqual(x.verified,targets.map(t=>[t.position,413,true]));
  assert.equal(x.writes.length,826);assert.equal(x.closed(),true);
  assert.equal(x.held.size,0);
  assert.ok(ids.every(id=>!JSON.stringify(x.events).includes(id)));
});
test("413 searches with ambiguous rows and no-send produce explicit partial coverage",async()=>{
  const x=mock("skip"),r=await x.run();
  assert.equal(r.scanned,413);assert.equal(r.peak,410);assert.equal(r.verified,410);
  assert.equal(r.all_retained,false);assert.equal(r.cleanup,true);
  assert.deepEqual(r.skipped,{multiple_exact_inn:2,no_dispatch:1});
  assert.ok(x.writes.every(([p])=>![2,231,385].includes(p)));
});
test("a locally covered cell before the click left untouched, next INNs still checked",async()=>{
  const x=mock("covered",8),r=await x.run();
  assert.equal(r.peak,7);assert.equal(r.scanned,8);assert.ok(!r.all_retained);
  assert.ok(x.writes.every(([p])=>p!==4));
});
for(const fault of ["prechecked","occupied","bad_count","swapped","stale_verify","flag","collision","before","after","reset","cancel","undo","no_dispatch"]){
  test("never report full retention after "+fault,async()=>{
    const x=mock(fault,8);
    await assert.rejects(x.run());
    assert.equal(x.events.at(-1)[1].all_retained,false);
    assert.equal(new Set(x.writes.map(v=>JSON.stringify(v))).size,x.writes.length);
    if(fault==="undo"){
      assert.deepEqual([...x.held],[4]);assert.equal(x.events.at(-1)[1].cleanup,false);
    }else assert.equal(x.held.size,0);
    if(["occupied","no_dispatch"].includes(fault))assert.equal(x.writes.length,0);
    if(fault==="prechecked")assert.ok(!x.writes.some(([p])=>p===2));
    if(fault==="before")assert.equal(x.writes.filter(([p])=>p===3).length,1);
    if(fault==="after")assert.equal(x.writes.filter(([p])=>p===3).length,2);
  });
}
test("a remount after dismissal rebinds the handle, a real timeout never repeats the click",async()=>{
  let tries=0,actual=0,recorded=0;
  const cell={scrollIntoViewIfNeeded:async()=>{},
    evaluate:async()=>tries===1?{hit:"suggestions",suggestion:"wasaby"}:{position:{x:4,y:5},hit:"cell"},
    click:async opts=>{assert.ok(!opts.force);if(!opts.trial){actual++;throw Object.assign(Error(),{name:"TimeoutError"});}}};
  await tapMarkOnce({acquire:async()=>{tries++;return {asElement:()=>cell,dispose:async()=>{}};},
    confirm:async()=>tries>=3,guard:async()=>{},record:()=>{recorded++;},
    readBack:async()=>({position:413,count:413,checked:true}),emit:()=>{},target:413,want:true,expected:412,
    wait:async()=>{},dismiss:async(c,m)=>{assert.equal(m,"blur");}});
  assert.equal(actual,1);assert.equal(recorded,1);
});
// Everything is fulfilled locally including the company search requests.
// Neither the app, the Saby login nor a user profile is used by this test.
test("browser: suggestions covering A and B, delayed search, redraw, selection, clear and undo",{
  skip:process.env.SABY_CATALOG_BROWSER_FIXTURES!=="1",timeout:80000
},async()=>{
  const {chromium}=await import("playwright");
  const browser=await chromium.launch();
  try{
    const ctx=await browser.newContext({acceptDownloads:false,serviceWorkers:"block"});
    const page=await ctx.newPage(),out=[];
    await ctx.route("**/*",route=>{
      const req=route.request();
      if(req.url()===CATALOG&&req.isNavigationRequest())
        return route.fulfill({contentType:"text/html",body:fixture});
      if(req.url()===new URL("/fixture",CATALOG).href&&req.method()==="POST")
        return route.fulfill({body:"ok"});
      out.push(req.resourceType());return route.abort();
    });
    await page.goto(CATALOG);
    const log=[];
    const plan=["0814131130","9705083130"].map((inn,i)=>({inn,position:i+1,kpp:""}));
    const emit=(k,v)=>log.push([k,v]);
    const ui=createRosterUI(page,plan,{timeout:6000,emit});
    const result=await auditMarks(plan,ui,{emit});
    assert.equal(result.all_retained,true);
    assert.equal(result.cleanup,true);
    assert.equal(result.verified,2);
    assert.ok(log.some(([k,v])=>k==="SUGGEST"&&v.position===1&&v.outcome==="blur"));
    assert.ok(log.some(([k,v])=>k==="SUGGEST"&&v.position===2&&v.outcome==="escape"));
    assert.deepEqual(log.filter(([k])=>k==="VISIBLE_UNDO").map(([,v])=>v.position),[2,1]);
    assert.deepEqual(out.filter(v=>v!=="other"),[]);
    assert.deepEqual(await page.evaluate(()=>window.actions),["open","A+","B+","B-","A-","close"]);
    assert.equal(await page.locator("input").inputValue(),"");
  }finally{await browser.close();}
});
const fixture=`<!doctype html><meta charset="utf-8">
<style>button,span,div{min-width:16px;min-height:16px} [hidden]{display:none}
[data-qa="controls-CheckboxMarker"]{display:inline-block}
[data-row="1"] [data-qa="controls-CheckboxMarker"]{pointer-events:none}
#suggest{position:fixed;top:52px;left:0;bottom:0;width:180px;z-index:90;background:white}
</style>
<div data-name="sabyPage-MainLayout__searchTemplate"><div class="contractor-Main-SearchString__Input"><input type="text"></div></div>
<div data-qa="ContractorCommon-filterCompany__view">Все</div>
<button id="toggle" data-qa="toggleOperationsPanel">Mode</button>
<div id="panel" data-qa="controls-operationsPanelV" hidden>
<button data-qa="controls-operations__simpleMultiSelector" id="counter"></button>
<button data-qa="export">Export</button><button>Favorites</button></div>
<div data-qa="contractorMain-listBrowser__list" id="grid"></div>
<div data-qa="controls-suggestPopup" id="suggest" role="listbox" hidden><div role="option">hint</div></div>
<script>
const input=document.querySelector("input"),mode=document.querySelector("#toggle");
const items=["0814131130","9705083130","4718000935"],marked=new Set();
let q="";
window.actions=[];
function draw(){
 const panel=document.querySelector("#panel"),grid=document.querySelector("#grid");
 document.querySelector("#counter").textContent=marked.size?"Отмечено "+marked.size:"Отметить";
 const rows=q===""?[0,1,2]:[2,items.indexOf(q)];
 grid.innerHTML=rows.map(i=>'<div data-qa="row">'+(panel.hidden?'':'<button data-qa="cell" class="controls-Grid__row-cell-checkbox-default" data-row="'+i+'"><span data-qa="controls-CheckboxMarker" class="controls-CheckboxMarker controls-CheckboxMarker__state-'+marked.has(i)+'">□</span></button>')+
 '<div data-qa="contractorMain-listBrowser__cellMain"><span>ООО Фикстура '+(i===2?"учредитель "+q:"")+'</span><span class="contractor-common-Templates__mainCell_Inn">'+items[i]+'</span></div></div>').join("");
}
draw();
document.onclick=e=>{
 const cell=e.target.closest("[data-row]");
 if(e.target===mode){
   const panel=document.querySelector("#panel");
   panel.hidden=!panel.hidden;actions.push(panel.hidden?"close":"open");draw();
 }else if(cell){
   const i=+cell.dataset.row;
   if(marked.has(i))marked.delete(i);else marked.add(i);
   actions.push("ABC"[i]+(marked.has(i)?"+":"-"));draw();
   if(i===1&&marked.has(i)){
     document.querySelector("#counter").textContent="Отмечено 1";
     setTimeout(draw,800);
   }
 }else if(e.target!==input)actions.push("UNEXPECTED");
};
const popup=document.querySelector("#suggest");
input.onblur=()=>{
 if(!popup.hidden&&q===items[0]){popup.hidden=true;setTimeout(draw,120);}
};
input.onkeydown=async e=>{
 if(e.key==="Escape"){
   if(q!==items[1]||popup.hidden)actions.push("UNEXPECTED_ESCAPE");
   popup.hidden=true;draw();return;
 }
 if(e.key!=="Enter")return;
 const query=input.value;
 if(query&&marked.size===1&&actions.some(x=>x.endsWith("-"))){
   actions.push("UNNECESSARY_CLEANUP_SEARCH");return;
 }
 await fetch("/fixture",{method:"POST",body:query});
 setTimeout(()=>{q=query;popup.hidden=!q;draw()},query&&q===""?850:90);
};
</script>`;
