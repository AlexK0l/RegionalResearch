import test from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {planHeadSample,headSampleAudit} from "../scripts/saby-collision-heads.mjs";

const inn="0275009544",kpp="027501001",name="ООО Фикстура";
const url=n=>"https://profile.saby.ru/page/contractor-info?id=11111111-2222-4333-8444-"+String(n).padStart(12,"0");
const tx={hasSettledExactInnResponse:()=>true},guard=async()=>{};
const target={inn,name,kpp,route:url(2).split("=")[1]};
function fixture(){
  const titles=["Филиал Фикстура","Фикстура, ООО"].map((title,i)=>({title,caption:title,href:url(i+1)}));
  const rows=titles.map((t,i)=>({caption:t.caption,branch:i===0,head:false,inactive:false,kpps:[kpp],
    names:[t.title],links:[t.href]}));
  const grid={doc:1,found:2,visible:2,rows};
  const v={gridStamp:"a",restrictions:[],defaults:1,rawChips:1};
  const list={inn,grid,titles,scope:[v.gridStamp,v.restrictions,v.defaults,v.rawChips]};
  const result={v,observed:grid,titles};
  const cards=titles.map((t,i)=>({inn,kpp,title:t.title,route:t.href,pairReason:"unique_about_pair",
    branch:i===0,headTab:i===0,ceased:false,closed:false,branchCode:false,parentLabel:i===0,
    parent:i===0?url(2):null,documentStamp:51+i}));
  const opened=[];
  let reads=0;
  const page={};
  const io={readList:async()=>{reads++;return structuredClone(list);},
    readCard:async(p,href,n,check)=>{
      assert.equal(p,page);assert.equal(n,inn);assert.equal(check,guard);
      opened.push(href);return structuredClone(cards.find(c=>c.route===href));
    }};
  const run=async(t=target,transport=tx)=>headSampleAudit(page,io).run(t,result,transport,guard);
  return {list,result,rows,cards,titles,opened,io,page,run,reads:()=>reads};
}
test("a fresh directed Saby relationship identifies the one bound head, even with identical KPP",async()=>{
  const f=fixture(),audit=headSampleAudit(f.page,f.io);
  const x=await audit.run(target,f.result,tx,guard);
  assert.deepEqual(x,{reason:"head_verified",ordinal:2});
  assert.deepEqual(f.opened,[url(1),url(2)]);
  assert.equal(f.reads(),3);
  assert.deepEqual(audit.stats,{limit:3,pairs:1,opened:2,verified:1,outcomes:{head_verified:1}});
  assert.doesNotMatch(JSON.stringify([x,audit.stats]),/\d{9}|https|Фикстура|11111111/u);
});
test("a reversed list still visits the branch first, absent prior KPP is not guessed",async()=>{
  const f=fixture();
  f.rows.reverse();f.titles.reverse();
  assert.deepEqual(await f.run({inn,name,kpp:""}),{reason:"head_verified",ordinal:1});
  assert.deepEqual(f.opened,[url(1),url(2)]);
});
for(const [reason,alter] of [
  ["ip_separate",(f,t)=>t.inn="123456789012"],
  ["target_unverified",(f,t)=>t.inn="0275009545"],
  ["incomplete_list",f=>f.list.grid.found=40],
  ["incomplete_list",f=>f.list.grid.found=null],
  ["incomplete_list",f=>f.list.grid.blocked=true],
  ["filter_scope",f=>f.list.scope[1].push("restricted")],
  ["no_bound_links",f=>f.titles[0]=null],
  ["no_bound_links",f=>f.titles[1].href=url(1)],
  ["no_bound_links",f=>f.rows[1].links.push(url(3))],
  ["no_bound_links",f=>f.rows[0].links[0]=f.titles[0].href=url(1)+"&wrong=1"],
  ["no_bound_links",f=>f.rows[0].links[0]=f.titles[0].href=url(1).replace("profile.saby.ru","example.org")],
  ["repeated_id",f=>f.rows[0].links[0]=f.titles[0].href=url(2)],
  ["no_candidate",f=>f.rows[1].inactive=true],
  ["no_candidate",f=>f.rows[1].head=true],
  ["no_candidate",f=>f.rows[1].kpps=["027542001"]],
  ["no_candidate",(f,t)=>t.name="АО Фикстура"],
  ["no_explicit_branch",f=>f.rows[0].branch=false],
  ["prior_route_conflict",(f,t)=>t.route=url(1).split("=")[1]],
  ["multiple_candidates",f=>{
    f.rows.push({...f.rows[1],links:[url(3)]});f.titles.push({...f.titles[1],href:url(3)});
    f.list.grid.visible=f.list.grid.found=3;
  }]
]){
  test("skip before any visit: "+reason+" "+String(alter).slice(0,32),async()=>{
    const f=fixture(),t={...target};alter(f,t);
    assert.deepEqual(planHeadSample(t,f.list),{reason});
    assert.deepEqual(await f.run(t),{reason});
    assert.deepEqual(f.opened,[]);
  });
}
for(const [reason,alter,n] of [
  ["branch_binding_unproven",f=>f.cards[0].title="different",1],
  ["branch_binding_unproven",f=>f.cards[0].kpp="027532001",1],
  ["card_unverified",f=>f.cards[0].inn="1000002634",1],
  ["card_unverified",f=>f.cards[0].pairReason="unknown",1],
  ["different_parent",f=>f.cards[0].parent=url(3),1],
  ["no_verified_parent_link",f=>f.cards[0].parent=null,1],
  ["invalid_parent_link",f=>f.cards[0].parentLabel=false,1],
  ["parent_identity_conflict",f=>f.cards[1].kpp="027543001",2],
  ["parent_is_branch_or_ambiguous",f=>f.cards[1].branchCode=true,2],
  ["card_unverified",f=>f.cards[1].closed=true,2],
  ["parent_binding_unproven",f=>f.cards.pop(),2]
]){
  test("no speculative parent or result: "+reason+" "+String(alter).slice(0,32),async()=>{
    const f=fixture();alter(f);
    assert.deepEqual(await f.run(),{reason});assert.equal(f.opened.length,n);
  });
}
for(const n of [0,1,2])test("a changed list after "+n+" cards cannot give positive proof",async()=>{
  const f=fixture();
  f.io.readList=async()=>f.opened.length===n?{...f.list,scope:[]}:f.list;
  assert.deepEqual(await f.run(),{reason:"list_changed"});assert.equal(f.opened.length,n);
});
test("no visit when exact INN transport is unconfirmed",async()=>{
  const f=fixture();
  assert.deepEqual(await f.run(target,{hasSettledExactInnResponse:()=>false}),{reason:"list_changed"});
  assert.deepEqual(f.opened,[]);
});
test("a busy job guard aborts before any card",async()=>{
  const f=fixture(),audit=headSampleAudit(f.page,f.io);
  await assert.rejects(audit.run(target,f.result,tx,async()=>{throw Error("SABY_MARK_ACCOUNT_BUSY");}),/ACCOUNT_BUSY/);
  assert.deepEqual(f.opened,[]);
});
test("the optional sample is bounded, no more than six card reads",async()=>{
  const f=fixture(),audit=headSampleAudit(f.page,f.io);
  for(let i=0;i<3;i++)assert.equal((await audit.run(target,f.result,tx,guard)).reason,"head_verified");
  assert.deepEqual(await audit.run(target,f.result,tx,guard),{reason:"sample_limit"});
  assert.equal(f.opened.length,6);
});
for(const mode of ["wrong_route","download","popup","POST","http429","redirect"]){
  test("fresh tab is always closed, no parent read after "+mode,async()=>{
    const f=fixture(),tab=new EventEmitter();
    let closed=0,opened=0,where="about:blank";
    Object.assign(tab,{url:()=>where,mainFrame:()=>tab,close:async()=>{closed++;},
      goto:async href=>{
        assert.equal(href,url(1));where=mode==="wrong_route"?url(4):href;
        tab.emit("request",{isNavigationRequest:()=>true,frame:()=>tab,url:()=>href,
          method:()=>mode==="POST"?"POST":"GET",redirectedFrom:()=>mode==="redirect"?{}:null});
        if(mode==="popup"||mode==="download")tab.emit(mode,{cancel:async()=>{}});
        const resp={status:()=>mode==="http429"?429:200,url:()=>where};
        tab.emit("response",resp);return resp;
      }});
    f.page.context=()=>({newPage:async()=>{opened++;return tab;}});
    const audit=headSampleAudit(f.page,{readList:f.io.readList});
    await assert.rejects(audit.run(target,f.result,tx,guard),/AUDIT_CARD/);
    assert.equal(opened,1);assert.equal(closed,1);assert.equal(audit.stats.verified,0);
  });
}
