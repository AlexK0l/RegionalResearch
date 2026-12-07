import test from "node:test";
import assert from "node:assert/strict";
import {runSabyStage12OwnerWindow} from "../src/sabyStage12OwnerWindow.js";
const tasks=[{key:"full:1",inn:"1",sections:{trucks:true}},{key:"full:2",inn:"2",sections:{trucks:true}}];
function fixture(){
  const calls=[],events=[],delivered=[];
  let outstanding=false;
  const opts={tasks,capacity:1,prepare:async(t,l,ctx)=>{
    assert.equal(l,0);assert.deepEqual(ctx.active,[]);assert.equal(outstanding,false);
    calls.push("prepare:"+t.inn);return {kind:"export"};},
    submit:async(p,t,l)=>{assert.equal(l,0);assert.equal(outstanding,false);outstanding=true;
      calls.push("save:"+t.inn);return {state:"submitted",receipt_key:t.inn.repeat(64)};},
    finish:async x=>{assert.equal(outstanding,true);calls.push("download:"+x.task.inn);
      outstanding=false;return {record:{inn:x.task.inn},plan:{fallback:{trucks:false}}};},
    release:async x=>{assert.equal(outstanding,false);calls.push("release:"+x.task.inn);return {status:"taken",card:{}};},
    repair:async x=>{calls.push("repair:"+x.task.inn);return x.record;},
    readCard:async()=>assert.fail("unexpected card traversal"),onError:async e=>e,
    onOutcome:async out=>{delivered.push(out.key);calls.push("commit:"+out.key);},
    onEvent:e=>events.push(e)};
  return {opts,calls,events,delivered};
}
test("owner queue uses one foreground, commits and releases before next owner",async()=>{
  const h=fixture();h.opts.canDeliverParsed=()=>true;
  const r=await runSabyStage12OwnerWindow(h.opts);
  assert.deepEqual(h.calls,["prepare:1","save:1","download:1","commit:full:1","release:1",
    "prepare:2","save:2","download:2","commit:full:2","release:2"]);
  assert.deepEqual(r.unprocessed,[]);assert.equal(r.rotate,false);
});
test("unknown Save consumes no visit and never opens next company",async()=>{
  const h=fixture();h.opts.submit=async()=>{h.calls.push("unknown-save");throw Error("timeout");};
  const r=await runSabyStage12OwnerWindow(h.opts);
  assert.deepEqual(h.calls,["prepare:1","unknown-save"]);
  assert.deepEqual(r.outcomes,[]);assert.deepEqual(r.unprocessed,tasks.map(t=>t.key));
  assert.equal(r.recoveryRotation,true);
});
test("unsubmitted modal and systemic search failure preserve cursor",async()=>{
  for(const stage of ["prepare","submit"]){
    const h=fixture();
    if(stage==="prepare")h.opts.prepare=async()=>{throw Error("systemic");};
    else h.opts.submit=async()=>null;
    const r=await runSabyStage12OwnerWindow(h.opts);
    assert.deepEqual(r.outcomes,[]);assert.equal(r.stoppedByPolicy,false);
    assert.equal(r.rotate,true);assert.equal(r.recoveryRotation,true);
    assert.deepEqual(r.deferredTasks,[{key:"full:1",operation:"prepare"}]);
    assert.deepEqual(r.unprocessed,tasks.map(t=>t.key));
  }
});
test("local observation needs no new Save; failure releasing next report preserves already parsed record",async()=>{
  const h=fixture(),original=h.opts.prepare;
  h.opts.prepare=async(t,l,c)=>t.inn==="1"?{kind:"record",record:{inn:"1"}}:original(t,l,c);
  h.opts.release=async()=>{throw Error("history remount");};
  const r=await runSabyStage12OwnerWindow(h.opts);
  assert.deepEqual(h.delivered,["full:1","full:2"]);assert.equal(r.rotate,true);
  assert.equal(h.calls.filter(c=>c.startsWith("save:")).length,1);
});
test("company review differs from systemic error and retains independent remaining owners",async()=>{
  const h=fixture(),original=h.opts.prepare;
  h.opts.prepare=async(t,l,c)=>{
    if(t.inn==="1")throw Object.assign(Error("owner ambiguous"),{name:"SabyReview",scope:"company"});
    return original(t,l,c);
  };
  const r=await runSabyStage12OwnerWindow(h.opts);
  assert.deepEqual(h.delivered,["full:1","full:2"]);assert.equal(r.rotate,false);
  assert.deepEqual(h.calls.filter(c=>c.startsWith("save:")),["save:2"]);
});
test("durable cursor write failure is fatal, not converted to browser retry",async()=>{
  const h=fixture();h.opts.canDeliverParsed=()=>true;
  h.opts.onOutcome=async()=>{throw Error("checkpoint write failed");};
  await assert.rejects(runSabyStage12OwnerWindow(h.opts),/checkpoint write failed/);
  assert.ok(!h.calls.includes("prepare:2"));
});

test("missing repair result leaves a terminal receipt's owner pending, not completed",async()=>{
  const h=fixture(),finish=h.opts.finish;
  h.opts.finish=async x=>{await finish(x);return {record:null,plan:null,terminal:{state:"fallback"}};};
  h.opts.repair=async()=>null;
  const r=await runSabyStage12OwnerWindow(h.opts);
  assert.deepEqual(r.outcomes,[]);assert.deepEqual(r.deferredTasks,[{key:"full:1",operation:"repair"}]);
  assert.deepEqual(r.unprocessed,tasks.map(t=>t.key));assert.equal(r.rotate,true);
});
