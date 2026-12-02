import test from "node:test";
import assert from "node:assert/strict";
import {readSabyExportFleetIndex} from "../src/sabyExportFleetIndex.js";
const route="https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000001";
const summary={count:3,groups:[{category:"Коммерческие",count:1},{category:"Грузовые",count:2}]};
function setup(nav=[{status:"found",total:3},{status:"found",total:3}],heading=summary){
  const calls=[],events=[];
  const opts={route,verifyOwner:async()=>true,
    readNav:async()=>{calls.push("nav");return nav.shift();},
    readSummary:async()=>{calls.push("summary");return heading;},
    onEvent:e=>events.push(e)};
  // A passive helper must not even attempt to locate/click/scroll UI.
  const page={url:()=>route,locator:()=>{calls.push("forbidden");throw Error("interaction");},
    evaluate:()=>{calls.push("forbidden");throw Error("unexpected evaluate");}};
  return {page,opts,calls,events};
}
test("passive positive total and exact independent categories reconcile without scrolling",async()=>{
  const f=setup(),out=await readSabyExportFleetIndex(f.page,f.opts);
  assert.deepEqual(f.calls,["nav","summary","nav"]);
  assert.deepEqual(out,{index:{count:3,categories:summary.groups},navigation_total:3});
});
test("no positive total means no extra summary probe; count-only never proves fleet",async()=>{
  for(const nav of [{status:"missing",total:null},{status:"ambiguous",total:3},{status:"found",total:null}]){
    const f=setup([nav]);
    assert.deepEqual(await readSabyExportFleetIndex(f.page,f.opts),{index:null,navigation_total:null});
    assert.deepEqual(f.calls,["nav"]);
  }
  const f=setup(undefined,null);
  assert.deepEqual(await readSabyExportFleetIndex(f.page,f.opts),{index:null,navigation_total:3});
  assert.equal(f.events.at(-1).status,"total_only");
  assert.deepEqual(f.calls,["nav","summary","nav"]);
});
test("unstable counter or conflicting/invalid categories cannot prove index or total",async()=>{
  for(const f of [
    setup([{status:"found",total:3},{status:"found",total:4}]),
    setup([{status:"found",total:3},{status:"missing",total:null}]),
    setup(undefined,{...summary,count:4}),
    setup(undefined,{count:3,groups:[{category:"unknown",count:3}]}),
    setup(undefined,{count:3,groups:[{category:"Грузовые",count:1},{category:"Грузовые",count:2}]})
  ]){
    assert.deepEqual(await readSabyExportFleetIndex(f.page,f.opts),{index:null,navigation_total:null});
  }
});
test("route change or lost scoped owner blocks before any further probe",async()=>{
  const f=setup();let n=0;
  await assert.rejects(readSabyExportFleetIndex(f.page,{...f.opts,verifyOwner:async()=>++n<3}),/OWNER_CHANGED/);
  assert.deepEqual(f.calls,["nav","summary"]);
  const g=setup();let current=route;
  g.page.url=()=>current;
  const orig=g.opts.readSummary;
  await assert.rejects(readSabyExportFleetIndex(g.page,{...g.opts,readSummary:async()=>{
    const s=await orig();current=route+"&anchor=transport";return s;
  }}),/OWNER_CHANGED/);
  assert.deepEqual(g.calls,["nav","summary"]);
  assert.equal(g.events.at(-1).reason,"route_changed");
});

import {collectSabyExportDrawerIndex} from "../src/sabyExportFleetIndex.js";
const owner={verified:true,inn:"1001236956",name:"ООО Альфа",kpp:"100001001",
  source_url:route,verified_at:"2026-12-01T10:00:00Z"};
test("independent drawer count/categories require fresh exact owner and quiet original route before export",async()=>{
  let url=route,opens=0;
  const card={owner,verifyOwner:async()=>url===route},evidence={owner,index:null,navigation_total:3,
    observed_at:"2026-12-01T10:00:01Z",financials:{status:"collected",employees:4}};
  const result=await collectSabyExportDrawerIndex({url:()=>url},{card,evidence,row:{inn:owner.inn,name:"Альфа, ООО"},
    navigate:async(p,o)=>{assert.equal(o.maxPolls,6);url=route+"&anchor=transport";
      return {navigationAttempted:true,drawerOpened:true,summary};},
    reopen:async(r,opts)=>{opens++;assert.equal(opts.sourceRow.__evidence.saby_navigation_hint.source_url,route);
      assert.equal(opts.sourceRow.__evidence.saby_navigation_hint.name,r.name);
      url=route;return {...card,owner:{...owner,verified_at:new Date().toISOString()}};},
    readPassive:async()=>({index:null,navigation_total:3})});
  assert.equal(opens,1);assert.equal(result.evidence.index_basis,"drawer_index_reopened");
  assert.deepEqual(result.evidence.index,{count:3,categories:summary.groups});
  assert.deepEqual(result.evidence.financials,evidence.financials);
  assert.equal(result.evidence.reopened_from.owner.inn,owner.inn);
});
test("drawer cannot promote conflicting counts, invalid categories or a different company",async()=>{
  const card={owner,verifyOwner:async()=>true};
  const evidence={owner,index:null,navigation_total:3,observed_at:"2026-12-01T10:00:01Z"};
  let url=route;
  const opts={card,evidence,row:{inn:owner.inn,name:owner.name},
    navigate:async()=>({navigationAttempted:true,drawerOpened:true,summary}),
    reopen:async()=>card,readPassive:async()=>({index:null,navigation_total:2})};
  const r=await collectSabyExportDrawerIndex({url:()=>url},opts);
  assert.equal(r.evidence.index,null);assert.equal(r.evidence.navigation_total,2);
  await assert.rejects(collectSabyExportDrawerIndex({url:()=>url},{...opts,
    reopen:async()=>({...card,owner:{...owner,kpp:"100002001"}})}),/OWNER_CHANGED/);
  let opened=false;
  await assert.rejects(collectSabyExportDrawerIndex({url:()=>url},{...opts,
    navigate:async()=>{url=route.replace(/000000000001$/,"000000000002");return {navigationAttempted:true,summary};},
    reopen:async()=>{opened=true;return card;}}),/OWNER_CHANGED/);
  assert.equal(opened,false);
});
