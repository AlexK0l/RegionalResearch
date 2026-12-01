import test from "node:test";
import assert from "node:assert/strict";
import {recoverSabyExportFleetIndex} from "../src/sabyExportFleetIndex.js";
const route="https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000001";
const summary={count:3,groups:[{category:"Грузовые",count:2},{category:"Коммерческие",count:1}]};
function setup(nav=[{status:"found",total:3},{status:"found",total:3}],heading=summary){
  const calls=[],events=[];
  const opts={route,verifyOwner:async()=>true,
    readNav:async()=>{calls.push("nav");return nav.shift();},
    readSummary:async()=>{calls.push("summary");return heading;},
    recover:async(p,o)=>{calls.push("recover");return {heading:await o.readHeading(),scrollSteps:1};},
    onEvent:e=>events.push(e)};
  return {page:{url:()=>route},opts,calls,events};
}
test("positive navigation total recovers exact category summary through existing bounded scroll",async()=>{
  const f=setup(),out=await recoverSabyExportFleetIndex(f.page,f.opts);
  assert.deepEqual(f.calls,["nav","recover","summary","nav"]);
  assert.deepEqual(out,{index:{count:3,categories:summary.groups},navigation_total:3});
});
test("no positive total means no extra scrolling; count-only never proves fleet",async()=>{
  for(const nav of [{status:"missing",total:null},{status:"ambiguous",total:3},{status:"found",total:null}]){
    const f=setup([nav]);
    assert.deepEqual(await recoverSabyExportFleetIndex(f.page,f.opts),{index:null,navigation_total:null});
    assert.deepEqual(f.calls,["nav"]);
  }
  const f=setup(undefined,null);
  assert.deepEqual(await recoverSabyExportFleetIndex(f.page,f.opts),{index:null,navigation_total:3});
});
test("changed navigation total, conflicting summary count or lost owner cannot prove index",async()=>{
  for(const f of [setup([{status:"found",total:3},{status:"found",total:4}]),setup(undefined,{...summary,count:4})]){
    const out=await recoverSabyExportFleetIndex(f.page,f.opts);
    assert.equal(out.index,null);
  }
  const f=setup();let n=0;
  await assert.rejects(recoverSabyExportFleetIndex(f.page,{...f.opts,verifyOwner:async()=>++n<3}),/OWNER_CHANGED/);
});
