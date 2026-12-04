import test from "node:test";
import assert from "node:assert/strict";
import {runSabyStage12RollingWindow} from "../src/sabyStage12RollingWindow.js";
import {inspectSabyDurablePendingReceipt} from "../src/sabyExportSerialAdapter.js";
const tasks=Array.from({length:7},(_,i)=>({key:String(i+1),inn:String(i+1),sections:{contacts:true,financials:true,trucks:true}}));
function harness(capacity=1){
  const events=[],delivered=[],pending=new Map();
  let peak=0;
  const opts={tasks,capacity,
    prepare:async(t,l,ctx)=>{events.push(["lookup",t.key,l,ctx.active.length]);
      return ctx.lookupOnly?{kind:"lookup"}:{kind:"export"};},
    submit:async(p,t,l)=>{events.push(["save",t.key]);const ticket={state:"submitted",receipt_key:t.key.repeat(64)};
      assert.ok(!pending.has(l));pending.set(l,ticket);peak=Math.max(peak,pending.size);return ticket;},
    finish:async x=>{events.push(["download",x.task.key]);assert.equal(pending.get(x.lane),x.ticket);
      pending.delete(x.lane);return {record:{inn:x.task.inn},plan:{fallback:{trucks:false}}};},
    release:async(x,{peers})=>{events.push(["release",x.task.key]);return peers.length?{status:"blocked"}:{status:"taken",card:{}};},
    repair:async x=>{events.push(["repair",x.task.key,pending.size]);return x.record;},
    canRepairWhilePending:x=>!x.plan.fallback.trucks,
    readCard:async()=>{throw Error("unexpected fallback");},onError:async e=>e,
    onOutcome:async x=>{events.push(["commit",x.key]);delivered.push(x.key);}};
  return {opts,events,delivered,peak:()=>peak};
}
test("one-slot rolling window overlaps lookup and prior repair across more than two owners",async()=>{
  const h=harness(),out=await runSabyStage12RollingWindow(h.opts);
  const at=(op,key)=>h.events.findIndex(x=>x[0]===op&&x[1]===key);
  assert.equal(out.rotate,false);assert.deepEqual(out.unprocessed,[]);assert.equal(h.peak(),1);
  assert.deepEqual(h.delivered,tasks.map(t=>t.key));
  for(let i=1;i<tasks.length;i++){
    assert.ok(at("lookup",String(i+1))<at("download",String(i)));
    assert.ok(at("save",String(i+1))<at("repair",String(i)));
    assert.ok(at("commit",String(i))<at("download",String(i+1)));
  }
  assert.ok(out.outcomes.every(x=>x.delivered&&!x.record));
});
test("two slots retain strict bounded server capacity and deliver every owner",async()=>{
  const h=harness(2),r=await runSabyStage12RollingWindow(h.opts);
  assert.equal(h.peak(),2);assert.equal(r.rotate,false);assert.equal(h.delivered.length,7);
  assert.equal(new Set(h.delivered).size,7);
});
test("full fleet repair drains peer; checkpoint interruption propagates without another Save",async()=>{
  const h=harness(),finish=h.opts.finish;
  h.opts.finish=async x=>({...await finish(x),plan:{fallback:{trucks:true}}});
  h.opts.onOutcome=async()=>{throw Error("checkpoint stopped");};
  await assert.rejects(runSabyStage12RollingWindow(h.opts),/checkpoint stopped/);
  assert.equal(h.events.filter(x=>x[0]==="save").length,1);
});
test("after a long local repair an exact READY key remains readable; pending is not granted a new deadline",async()=>{
  const key="a".repeat(64),args={ticket:{state:"submitted",receipt_key:key},
    generation:{key,deadline:10,observed:false},allowLateReady:true,now:()=>20};
  assert.equal((await inspectSabyDurablePendingReceipt({...args,read:async()=>[{receipt_key:key,ready:true,pending:false,owner_matched:true}]})).status,"ready");
  await assert.rejects(inspectSabyDurablePendingReceipt({...args,read:async()=>[{receipt_key:key,ready:false,pending:true}]}),/RECEIPT_TIMEOUT/);
});

test("failed lookups cannot starve the prior parsed workbook",async()=>{
  const h=harness(),prepare=h.opts.prepare;
  h.opts.tasks=tasks.slice(0,4);
  h.opts.prepare=async(t,l,ctx)=>{
    if(t.key==="2"||t.key==="3"){h.events.push(["lookup",t.key,l,ctx.active.length]);return {kind:"card",preError:Error("unconfirmed")};}
    return prepare(t,l,ctx);
  };
  h.opts.readCard=async(t,l,e)=>{throw e;};
  const out=await runSabyStage12RollingWindow(h.opts);
  assert.equal(out.rotate,false);
  assert.deepEqual(h.delivered,["1","2","3","4"]);
  assert.ok(h.events.findIndex(x=>x[0]==="commit"&&x[1]==="1")<
    h.events.findIndex(x=>x[0]==="lookup"&&x[1]==="3"));
  assert.deepEqual(h.events.filter(x=>x[0]==="save").map(x=>x[1]),["1","4"]);
});
test("complete parsed record is committed before history release without a second outcome",async()=>{
  const h=harness();
  h.opts.tasks=tasks.slice(0,2);h.opts.canDeliverParsed=()=>true;
  const out=await runSabyStage12RollingWindow(h.opts);
  assert.equal(out.rotate,false);assert.deepEqual(h.delivered,["1","2"]);
  const at=(op,key)=>h.events.findIndex(x=>x[0]===op&&x[1]===key);
  assert.ok(at("download","1")<at("commit","1"));
  assert.ok(at("commit","1")<at("release","1"));
  assert.ok(at("commit","1")<at("save","2"));
  assert.equal(h.events.filter(x=>x[0]==="repair").length,0);
});
test("complete parsed record remains committed if subsequent UI release fails",async()=>{
  const h=harness();h.opts.tasks=tasks.slice(0,2);h.opts.canDeliverParsed=()=>true;
  h.opts.release=async()=>{throw Error("history still open");};
  const out=await runSabyStage12RollingWindow(h.opts);
  assert.equal(out.rotate,true);assert.deepEqual(h.delivered,["1"]);
  assert.deepEqual(out.unprocessed,["2"]);
  assert.equal(h.events.filter(x=>x[0]==="save").length,1);
});
test("passive watcher is active during lookup and joined before serialized download",async()=>{
  const h=harness(),prepare=h.opts.prepare,finish=h.opts.finish;
  h.opts.tasks=tasks.slice(0,2);let running=false,started=false;
  h.opts.watchReady=async(x,stop)=>{
    assert.equal(x.task.key,"1");started=true;running=true;
    if(!stop.aborted)await new Promise(resolve=>stop.addEventListener("abort",resolve,{once:true}));
    running=false;
  };
  h.opts.prepare=async(t,l,ctx)=>{
    if(t.key==="2"&&ctx.lookupOnly){assert.ok(started&&running);}
    return prepare(t,l,ctx);
  };
  h.opts.finish=async x=>{assert.equal(running,false);return finish(x);};
  const out=await runSabyStage12RollingWindow(h.opts);
  assert.equal(out.rotate,false);assert.deepEqual(h.delivered,["1","2"]);assert.equal(h.peak(),1);
});
test("opt-in background transfer overlaps a read-only lookup but never a second Save",async()=>{
  const h=harness(),prepare=h.opts.prepare,finish=h.opts.finish;
  h.opts.tasks=tasks.slice(0,2);h.opts.finishWhileLookup=true;
  let enteredLookup,enteredFinish;
  const lookupStarted=new Promise(r=>enteredLookup=r),finishStarted=new Promise(r=>enteredFinish=r);
  h.opts.prepare=async(t,l,ctx)=>{
    if(t.key==="2"&&ctx.lookupOnly){enteredLookup();await finishStarted;}
    return prepare(t,l,ctx);
  };
  h.opts.finish=async(x,options)=>{
    if(x.task.key==="1"){assert.equal(options?.background,true);enteredFinish();await lookupStarted;}
    return finish(x);
  };
  const out=await runSabyStage12RollingWindow(h.opts);
  assert.equal(out.rotate,false);assert.deepEqual(h.delivered,["1","2"]);assert.equal(h.peak(),1);
});
test("failed overlapping transfer prevents the next Save even after successful lookup",async()=>{
  const h=harness();h.opts.tasks=tasks.slice(0,2);h.opts.finishWhileLookup=true;
  h.opts.finish=async()=>{throw Error("transfer failed");};
  const out=await runSabyStage12RollingWindow(h.opts);
  assert.equal(out.rotate,true);assert.deepEqual(h.delivered,["1"]);assert.deepEqual(out.unprocessed,["2"]);
  assert.equal(h.events.filter(x=>x[0]==="save").length,1);
});
test("overlap joins a pending transfer before propagating a fatal lookup error",async()=>{
  const h=harness(),prepare=h.opts.prepare,finish=h.opts.finish;
  h.opts.tasks=tasks.slice(0,2);h.opts.finishWhileLookup=true;let joined=false;
  h.opts.prepare=async(t,l,ctx)=>{
    if(t.key==="2")throw Error("fatal lookup");
    return prepare(t,l,ctx);
  };
  h.opts.finish=async x=>{const r=await finish(x);joined=true;return r;};
  h.opts.onError=async e=>{assert.equal(joined,true);throw e;};
  await assert.rejects(runSabyStage12RollingWindow(h.opts),/fatal lookup/);
  assert.equal(h.events.filter(x=>x[0]==="save").length,1);
});

test("idle scheduler prefers existing warm spare only under the memory guard",async()=>{
  for(const allowed of [true,false]){
    const h=harness();h.opts.tasks=tasks.slice(0,1);h.opts.preferSpare=()=>true;
    h.opts.canUseSpare=async()=>allowed;
    const out=await runSabyStage12RollingWindow(h.opts);
    assert.equal(out.rotate,false);assert.deepEqual(h.delivered,["1"]);
    assert.equal(h.events.find(x=>x[0]==="lookup")[2],allowed?1:0);
  }
});
