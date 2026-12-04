import test from "node:test";
import assert from "node:assert/strict";
import {runSabyStage12CycleWindow} from "../src/sabyStage12CycleWindow.js";
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const tasks=[1,2,3,4].map(n=>({key:String(n),inn:String(n),row:{"ИНН":String(n),"Организация":"Owner "+n,"КПП":"123456789"},sections:{trucks:true}}));
function harness(){
  const events=[],delivered=[],prefetch2=deferred(),finished1=deferred();
  let pending=null,peak=0;
  const opts={tasks,capacity:1,canPrefetch:t=>t.sections.trucks,canStartLookahead:async()=>true,
    prepare:async(t,l,ctx)=>{
      events.push([ctx.lookupOnly?"lookup":"prepare",t.key,l,ctx.backgroundLookup===true]);
      if(t.key==="2"&&ctx.lookupOnly&&ctx.backgroundLookup){
        prefetch2.resolve();await finished1.promise;
      }
      return ctx.lookupOnly?{kind:"lookup",owner:t.inn}:{kind:"export"};
    },
    submit:async(p,t,l)=>{
      assert.equal(pending,null);pending={state:"submitted",receipt_key:t.key.repeat(64),lane:l};
      peak=Math.max(peak,1);events.push(["save",t.key,l]);return pending;
    },
    finish:async x=>{
      assert.equal(x.lane,pending.lane);assert.equal(x.ticket,pending);pending=null;
      events.push(["download",x.task.key,x.lane]);return {record:{inn:x.task.inn},plan:{fallback:{trucks:false}}};
    },
    release:async x=>{events.push(["release",x.task.key,x.lane]);return {status:"taken",card:{}};},
    repair:async x=>{events.push(["repair",x.task.key,x.lane]);if(x.task.key==="1")finished1.resolve();return x.record;},
    readCard:async(t,l,e)=>{if(e)throw e;return {inn:t.inn};},
    onError:async e=>e,
    onOutcome:async x=>{events.push(["commit",x.key]);delivered.push(x.key);}
  };
  return {opts,events,delivered,prefetch2,finished1,peak:()=>peak};
}
test("full cycle begins the next distinct lookup before Save, and overlaps download, release and repair",async()=>{
  const h=harness(),submit=h.opts.submit;
  h.opts.submit=async(p,t,l)=>{if(t.key==="1")await h.prefetch2.promise;return submit(p,t,l);};
  const r=await runSabyStage12CycleWindow(h.opts);
  const at=(op,key)=>h.events.findIndex(x=>x[0]===op&&x[1]===key);
  assert.equal(r.rotate,false);assert.deepEqual(r.unprocessed,[]);assert.equal(h.peak(),1);
  assert.deepEqual(h.delivered,["1","2","3","4"]);
  assert.ok(at("lookup","2")<at("save","1"));
  assert.ok(at("repair","1")<at("save","2"));
  assert.equal(h.events.filter(x=>x[0]==="lookup").length,4);
  assert.deepEqual(h.events.filter(x=>x[0]==="save").map(x=>x[2]),[0,1,0,1]);
});
test("no spare memory keeps all work in one lane without speculative lookup",async()=>{
  const h=harness();h.opts.canStartLookahead=async()=>false;
  const r=await runSabyStage12CycleWindow(h.opts);
  assert.equal(r.rotate,false);
  assert.ok(h.events.filter(x=>x[0]==="lookup").every(x=>x[2]===0&&!x[3]));
  assert.deepEqual(h.delivered,["1","2","3","4"]);
});
test("checkpoint failure joins the outstanding read-only lookup, never starts a second Save",async()=>{
  const h=harness();let joined=false;
  h.opts.prepare=async(t,l,ctx)=>{
    if(t.key==="2"&&ctx.lookupOnly){await h.finished1.promise;joined=true;}
    return ctx.lookupOnly?{kind:"lookup"}:{kind:"export"};
  };
  h.opts.onOutcome=async()=>{throw Error("durable checkpoint failed");};
  await assert.rejects(runSabyStage12CycleWindow(h.opts),/durable checkpoint failed/);
  assert.equal(joined,true);
  assert.equal(h.events.filter(x=>x[0]==="save").length,1);
});
test("failed Save joins the next lookup and leaves it unprocessed",async()=>{
  const h=harness();
  h.opts.submit=async()=>{h.finished1.resolve();throw Error("uncertain");};
  const r=await runSabyStage12CycleWindow(h.opts);
  assert.equal(r.rotate,true);assert.deepEqual(r.unprocessed,["2","3","4"]);
  assert.deepEqual(h.delivered,["1"]);
});
test("prefetch failure is consumed once as a review, not replayed or a second Save",async()=>{
  const h=harness(),p=h.opts.prepare;
  h.opts.prepare=async(t,l,ctx)=>{
    if(t.key==="2"&&ctx.lookupOnly){h.events.push(["failed_lookup",t.key]);throw Error("unconfirmed");}
    return p(t,l,ctx);
  };
  const r=await runSabyStage12CycleWindow(h.opts);
  assert.equal(r.rotate,false);assert.deepEqual(h.delivered,["1","2","3","4"]);
  assert.equal(h.events.filter(x=>x[0]==="failed_lookup").length,1);
  assert.deepEqual(h.events.filter(x=>x[0]==="save").map(x=>x[1]),["1","3","4"]);
});
test("prefetched row is cloned and rechecked after previous commit; now-complete row is skipped",async()=>{
  const h=harness();let done=false;const p=h.opts.prepare;
  h.opts.refreshTask=t=>t.key==="2"&&done?null:t;
  h.opts.prepare=async(t,l,ctx)=>{
    if(t.key==="2"&&ctx.backgroundLookup)assert.notEqual(t.row,tasks[1].row);
    return p(t,l,ctx);
  };
  h.opts.onOutcome=async x=>{h.delivered.push(x.key);if(x.key==="1")done=true;};
  const r=await runSabyStage12CycleWindow(h.opts);
  assert.deepEqual(r.skipped,["2"]);assert.deepEqual(h.delivered,["1","3","4"]);
  assert.deepEqual(h.events.filter(x=>x[0]==="save").map(x=>x[1]),["1","3","4"]);
});
