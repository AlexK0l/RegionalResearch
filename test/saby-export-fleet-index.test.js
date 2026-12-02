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
