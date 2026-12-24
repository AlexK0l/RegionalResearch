import {test} from "node:test";
import assert from "node:assert/strict";
import {priorCandidates,planRow,compareRow,visitCell,rowAudit,inspectPoint} from "../scripts/saby-row-owner.mjs";
import {CATALOG} from "../src/sabyBulkCatalogUi.js";
import {inspectSkipped} from "../scripts/saby-mark-collisions.mjs";
import {inspectDirectSabyCatalogDOM} from "../src/sabyDirectSearchCatalog.js";
import {inspectCollisionRows} from "../src/sabyMarkCollisions.js";
import {namePattern,titleEvidence} from "../scripts/saby-collision-search.mjs";

const inn="0275009544",kpp="027501001",title="Фикстура, ООО",child="Филиал Фикстура",name="ООО Фикстура";
const id=i=>"11111111-2222-4333-8444-"+String(i).padStart(12,"0");
const url=i=>"https://profile.saby.ru/page/contractor-info?id="+id(i);
const clear="name_and_other_branches",mixed="name_and_unclassified_peers";
function fixture(){
  const target={inn,kpp,name,position:23,route:id(2),priorRows:2,priorPattern:clear};
  const rows=[child,title].map((n,i)=>({names:[n+" Город",n],caption:n+" Город",
    kpps:[],links:[],branch:i===0,head:false,inactive:false}));
  const observed={doc:1,visible:2,found:2,rows};
  const v={documentStamp:1,inputExact:true,filterVisible:true,visibleRows:2,busy:false,
    gridStamp:"one",innCells:2,rawChips:1,defaults:1,restrictions:[],targetCells:2,
    rows:rows.map(r=>({display:r.caption,branch:r.branch}))};
  const result={v,observed,titles:[null,null]};
  const owner={inn,kpp,title,route:url(2),documentStamp:1,pairReason:"unique_about_pair",branch:false,
    headTab:false,branchCode:false,ceased:false,closed:false,parent:null,parentLabel:false};
  const branch={...owner,title:child,branch:true,headTab:true,route:url(1),parent:url(2),parentLabel:true};
  return {target,result,rows,owner,branch,v,observed};
}
function previous(){
  const work=Array.from({length:145},(_,i)=>({position:i+10,priorMatches:2,inn,secret:"local"}));
  const history=["COLLISION_TESTS_START 098be32bbd70ca7ac2af5cc21a4c9c536f5f350e","COLLISION_TESTS_PASS 202"];
  const emit=(k,x)=>history.push("COLLISION_"+k+" "+JSON.stringify(x));
  for(const [i,t] of work.entries())emit("ROW",{position:t.position,prior_matches:2,pattern:i<78?clear:i<86?mixed:"incomplete",
    binding:"no_title_link",coverage:"full",rows:2,by_name:1,transport:"http_complete",inn:"forged",route:"forged"});
  emit("PRESERVED",{cursor:true,results:true,receipts:310,pending_unchanged:true,retained_files:14});
  emit("DONE",{checked:145,total:145,unconfirmed:0,transport:{http_complete:145},new_orders:0,mark_actions:0,head_checks:{opened:0}});
  return {work,history};
}
test("use positions from the completed inspection, never take identity from the journal",()=>{
  const {work,history}=previous();
  const a=priorCandidates(history.join("\n"),work);
  assert.equal(a.length,86);assert.equal(a.filter(t=>t.priorPattern===clear).length,78);
  assert.ok(a.every(x=>x.inn===inn&&!x.route&&x.secret==="local"));
});
for(const [what,edit] of [
  ["missing row",h=>h.splice(35,1)],["repeat row",h=>h[4]=h[5]],
  ["failed run",h=>h.push("COLLISION_STOP {}")],["lost preservation",h=>h.splice(-2,1)],
  ["not settled",h=>h[3]=h[3].replace("http_complete","http_in_flight")],
  ["old journal",h=>h[0]+="x"],["extra terminal",h=>h.push(h.at(-1))],
  ["mixed scope",h=>h[3]=h[3].replace("full","window")],
  ["wrong position",h=>h[2]=h[2].replace('"position":10','"position":11')]]){
  test("no inspection on "+what,()=>{
    const {work,history}=previous();edit(history);
    assert.throws(()=>priorCandidates(history.join("\n"),work),/PRIOR/);
  });
}
test("no anchors in any row, real candidate comes second, identity alone is not head proof",()=>{
  const {target,result,owner,branch}=fixture();
  assert.equal(titleEvidence(target,result.observed,result.titles).binding,"no_title_link");
  assert.deepEqual(planRow(target,result),{reason:"inspect",index:1,child:0,group:clear});
  assert.equal(compareRow(target,result,owner),"prior_owner_match");
  assert.equal(compareRow(target,result,owner,branch),"linked_head");
  assert.equal(compareRow({...target,route:null},result,owner),"card_without_prior_pair");
  assert.equal(compareRow({...target,kpp:""},result,owner),"card_without_prior_pair");
});
test("row order changes before fresh search never select the first INN by default",()=>{
  const {target,result,rows,v}=fixture();rows.reverse();v.rows.reverse();
  assert.equal(planRow(target,result).index,0);assert.equal(planRow(target,result).child,1);
});
test("unclassified peers with a prior owner stay distinct",()=>{
  const {target,result,owner,rows,v}=fixture();
  target.priorPattern=mixed;rows[0].branch=v.rows[0].branch=false;
  rows[0].caption=v.rows[0].display="Другая, ООО";rows[0].names=["Другая, ООО"];
  assert.equal(namePattern(target,result.observed),mixed);
  assert.equal(compareRow(target,result,owner),"prior_owner_mixed_peers");
});
for(const [reason,alter] of [
  ["IP",x=>x.target.inn="000000000001"],["wrong checksum",x=>x.target.inn="0275009543"],
  ["virtualized window",x=>x.observed.found=46],["unknown count",x=>x.observed.found=null],
  ["changed document",x=>x.v.documentStamp++],["new result count",x=>x.target.priorRows++],
  ["fewer INNs",x=>x.v.innCells--],["wrong scope",x=>x.v.restrictions.push("extra")],
  ["unrecognised filter",x=>x.v.rawChips++],["inactive",x=>x.rows[1].inactive=true],
  ["ambiguous branch",x=>x.rows[1].branch=true],["control open",x=>x.observed.blocked=true],
  ["changed caption",x=>x.v.rows[1].display="Other"],["became an anchor",x=>x.rows[1].links.push(url(2))],
  ["repeated name",x=>{x.rows[0]=x.rows[1];x.v.rows[0]=x.v.rows[1];}],
  ["conflicting KPP",x=>x.rows[1].kpps=[kpp,"027501002"]],["new role",x=>x.rows[1].head=true],
  ["unsettled search",x=>x.v.busy=true],["no full name",x=>x.target.name=""]]){
  test("skip before any click: "+reason,async()=>{
    const x=fixture();alter(x);assert.notEqual(planRow(x.target,x.result).reason,"inspect");
    const a=rowAudit({},async()=>{},()=>{},{visit:()=>assert.fail()});
    await a.run(x.target,x.result,{},async()=>{});
    assert.equal(a.stats.opened,0);
  });
}
for(const [reason,alter] of [
  ["wrong inn",x=>x.owner.inn="1000002634"],["stale route",x=>x.target.route=id(3)],
  ["other KPP",x=>x.owner.kpp="027501002"],["unscoped pair",x=>x.owner.pairReason="unknown"],
  ["title",x=>x.owner.title="Другая, ООО"],["closed",x=>x.owner.ceased=true],
  ["office",x=>x.owner.headTab=true],["own branch code",x=>x.owner.branchCode=true],
  ["unlinked warning",x=>x.owner.parentLabel=true],["wrong origin",x=>x.owner.route=url(2).replace("saby.ru","example.org")],
  ["sibling is same",x=>x.branch.route=url(2)],["other parent",x=>x.branch.parent=url(5)],
  ["unscoped parent",x=>x.branch.parentLabel=false],["other document",x=>x.branch.documentStamp++],
  ["foreign branch",x=>x.branch.inn="1000002634"],["ceased child",x=>x.branch.closed=true],
  ["unverified child",x=>x.branch.branch=false],["no parent",x=>x.branch.parent=null],
  ["child title differs",x=>x.branch.title="Другой филиал"],["contradictory branch KPP",x=>x.rows[0].kpps=["555555555"]]]){
  test("never infer a head: "+reason,()=>{
    const x=fixture();alter(x);assert.notEqual(compareRow(x.target,x.result,x.owner,x.branch),"linked_head");
  });
}
const quiet={hasSettledExactInnResponse:()=>true};
function scenario(){
  const x=fixture(),events=[],visits=[];
  const page={url:()=>CATALOG,evaluate:async fn=>fn===inspectDirectSabyCatalogDOM?x.v:fn===inspectCollisionRows?x.observed:null};
  const audit=rowAudit(page,async()=>{},(k,x)=>events.push([k,x]),{
    visit:async(p,t,r,i,current)=>{assert.ok(await current());visits.push(i);return "clicked";},
    read:async()=>({via:"companies",restored:!x.empty,identical:!x.empty,card:visits.at(-1)===1?x.owner:x.branch})
  });
  return {x,events,visits,audit,run:()=>audit.run(x.target,x.result,quiet,async()=>{})};
}
test("bind a pair via real cells; aggregate report does not disclose titles or identifiers",async()=>{
  const {run,audit,events,visits}=scenario();
  assert.equal(await run(),inn);assert.deepEqual(visits,[1,0]);
  assert.equal(audit.stats.linked,1);
  assert.doesNotMatch(JSON.stringify([events,audit.stats]),/Фикстура|https|\d{9}/u);
});
test("cleared list is usable for the next search, never as proof for a branch",async()=>{
  const {x,run,visits,events}=scenario();x.empty=true;
  assert.equal(await run(),"");assert.deepEqual(visits,[1]);
  assert.equal(events.at(-1)[1].cross,"grid_not_restored");
});
test("stop spending branch visits when no explicit relationship exists",async()=>{
  const {x,run,audit}=scenario();x.branch.parent=null;
  for(let i=0;i<6;i++)await run();
  assert.equal(audit.stats.branches,3);assert.equal(audit.stats.owners,6);assert.equal(audit.stats.linked,0);
});
test("no retry on an uncertain card click",async()=>{
  const {target,result}=fixture();let calls=0;
  const a=rowAudit({},async()=>{},()=>{},{visit:()=>{calls++;throw Error("lost");}});
  await assert.rejects(a.run(target,result,quiet,async()=>{}),/lost/);assert.equal(calls,1);
});
test("trial click rechecks row identity before any real click",async()=>{
  const {target,result}=fixture();const actions=[];
  const cell={scrollIntoViewIfNeeded:async()=>{},evaluate:async()=>({position:{x:12,y:8}}),
    click:async o=>actions.push(o.trial||false),dispose:async()=>{}};
  const q={filter:()=>q,count:()=>2,nth:()=>q,elementHandle:async()=>cell};
  const page={locator:()=>q};
  const hit=ok=>visitCell(page,target,result,1,async()=>ok,async()=>{});
  assert.equal(await hit(false),"result_changed");assert.deepEqual(actions,[true]);
  assert.equal(await hit(true),"clicked");assert.deepEqual(actions,[true,true,false]);
});
test("fake DOM refuses markers, menus, copies and overlay hits",()=>{
  const {rows}=fixture();
  const num={innerText:inn,getBoundingClientRect:()=>({left:110})};
  const box=()=>({left:0,top:0,bottom:22,right:200,height:22});
  const line={innerText:rows[1].caption+" "+inn,contains:()=>true,getBoundingClientRect:box};
  const cell={isConnected:true,closest:()=>true,matches:()=>true,querySelector:()=>line,
    querySelectorAll:()=>[num],getBoundingClientRect:box,contains:()=>true,clientLeft:0,clientTop:0};
  const prev={};
  try{
    for(const [k,v] of Object.entries({innerWidth:1000,innerHeight:900,location:{href:CATALOG},
      document:{elementFromPoint:()=>({closest:()=>true})}})){
      prev[k]=globalThis[k];globalThis[k]=v;
    }
    const hit=()=>inspectPoint(cell,{inn,caption:rows[1].caption,doc:performance.timeOrigin});
    assert.equal(hit().reason,"not_actionable");
    globalThis.document.elementFromPoint=()=>({closest:()=>null});
    num.contains=()=>true;assert.equal(hit().reason,"not_actionable");
    num.contains=()=>false;assert.ok(hit().position);
    cell.contains=()=>false;assert.equal(hit().reason,"not_actionable");
  }finally{for(const [k,v] of Object.entries(prev))if(v===undefined)delete globalThis[k];else globalThis[k]=v;}
});

test("Chromium: no title links, candidate second, native return, branch links back, no selection or export",{
  skip:process.env.SABY_CATALOG_BROWSER_FIXTURES!=="1",timeout:70000
},async()=>{
  const {chromium}=await import("playwright"),browser=await chromium.launch();
  try{
    const context=await browser.newContext({acceptDownloads:false,serviceWorkers:"block"}),unexpected=[];
    await context.route("**/*",route=>{
      const r=route.request();
      if(r.url()===CATALOG&&r.isNavigationRequest())return route.fulfill({contentType:"text/html",body:html});
      if(r.url()===new URL("/fixture",CATALOG).href&&r.method()==="POST")return route.fulfill({body:"ok"});
      unexpected.push(r.resourceType());return route.abort();
    });
    const page=await context.newPage(),out=[];
    await page.goto(CATALOG);
    const stats=await inspectSkipped(page,[fixture().target],async()=>{},(k,x)=>out.push([k,x]),{cards:true});
    assert.equal(stats.cards.linked,1,JSON.stringify(out));
    assert.deepEqual(await page.evaluate(()=>window.seen),["owner","close","branch","close"]);
    assert.equal(page.url(),CATALOG);
    assert.deepEqual(unexpected.filter(x=>x!=="other"),[]);
    assert.equal(stats.cards.mark_actions,0);assert.equal(stats.cards.new_orders,0);
  }finally{await browser.close();}
});
const html=`<!doctype html><meta charset="utf-8"><style>div,span{min-height:18px;min-width:16px}</style>
<div data-name="sabyPage-MainLayout__searchTemplate"><div class="contractor-Main-SearchString__Input"><input type="text"></div></div>
<div data-qa="ContractorCommon-filterCompany__view">Все</div>
<button data-qa="toggleOperationsPanel" onclick="window.seen.push('mark')">Select</button>
<button data-qa="export" onclick="window.seen.push('export')">Excel</button>
<div>Найдено 2</div><div data-qa="contractorMain-listBrowser__list" id="grid"></div>
<div id="inside"></div>
<script>
const input=document.querySelector("input"),grid=document.querySelector("#grid"),inside=document.querySelector("#inside");
window.seen=[];
function render(id){
 grid.innerHTML=["${child}","${title}"].map((n,i)=>
   '<div data-qa="row"><button onclick="window.seen.push(0)">Mark</button><div data-qa="contractorMain-listBrowser__cellMain" onclick="details('+i+')"><div class="contractor-common-Templates__mainCell_line"><span>'+n+'</span> Город <span class="contractor-common-Templates__mainCell_Inn">'+id+'</span></div></div></div>').join("");
}
function details(i){
 window.seen.push(i?"owner":"branch");
 history.pushState({},"",i?"${url(2)}":"${url(1)}");
 inside.innerHTML='<div data-qa="contractorCard-dialog-Stack">'+
   '<span data-qa="controls-stack-Button__close" title="Закрыть" sbisname="floatAreaCloseButton" onclick="backToList()">Close</span>'+
   '<div data-qa="headersNew-Content"><h1>'+(i?"${title}":"${child}")+'</h1>'+
   (i?'':'<a href="${url(2)}">Головная компания</a>')+'</div>'+
   '<div class="contractor-Dialog_About"><div>Реквизиты</div>'+
   '<div data-qa="ContractorCard-About-ИНН"><span class="contractor-Dialog_About-publicINN_label">ИНН</span> <span class="contractor-Dialog_INNKPP-pointer">${inn}</span></div>'+
   '<div data-qa="ContractorCard-About-КПП"><span class="contractor-Dialog_About-publicINN_label">КПП</span> <span class="contractor-Dialog_INNKPP-pointer">${kpp}</span></div></div></div>';
}
function backToList(){
 window.seen.push("close");inside.innerHTML="";history.pushState({},"","${CATALOG}");
}
render("4718000935");
input.onkeydown=async e=>{
 if(e.key!=="Enter")return;
 const query=input.value;
 await fetch("/fixture",{method:"POST",body:query});
 setTimeout(()=>render(query),100);
};
</script>`;
