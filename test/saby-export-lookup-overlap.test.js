import test from "node:test";
import assert from "node:assert/strict";
import {createSabyLookupOverlap} from "../src/sabyExportLookupOverlap.js";
const a={inn:"7707083893",name:"Alpha"},b={inn:"7702070139",name:"Beta"},c={inn:"1000002634",name:"Gamma"};
const ticket=(owner,key)=>({owner,state:"submitted",receipt_key:key.repeat(64)});
const gate=()=>{let release;const promise=new Promise(r=>release=r);return {promise,release};};
test("read-only lookahead begins on spare page and hands it off exactly once",async()=>{
  const first={},second={},g=gate(),calls=[];let pages=0;
  const o=createSabyLookupOverlap({initialPage:first,openPage:async()=>{pages++;return second;},
    wait:async()=>{},lookup:async(page,row)=>{
      calls.push([page,row.inn]);if(row===b||row.inn===b.inn)await g.promise;
      return {owner:{...row,verified:true},verifyOwner:async()=>true};
    }});
  o.start(ticket(a,"a"),b);
  await Promise.resolve();await Promise.resolve();await Promise.resolve();
  assert.deepEqual(calls,[[second,b.inn]]);
  assert.throws(()=>o.start(ticket(a,"b"),c),/DURABLE_RECEIPT/);
  await assert.rejects(o.take(c,first),/PLAN_ORDER/);
  g.release();
  assert.equal((await o.take(b,first)).page,second);
  assert.equal(await o.take(b,second),null);
  o.start(ticket(b,"b"),c);
  assert.equal((await o.take(c,second)).page,first);
  assert.equal(pages,1);
  assert.deepEqual(calls,[[second,b.inn],[first,c.inn]]);
  await o.drain();
});
test("unknown receipt cannot launch lookup; failed lookup is not repeated",async()=>{
  const first={},second={};let opens=0,reads=0;
  const o=createSabyLookupOverlap({initialPage:first,openPage:async()=>{opens++;return second;},
    wait:async()=>{},lookup:async()=>{reads++;throw Error("company review");}});
  assert.throws(()=>o.start({...ticket(a,"a"),state:"reserved"},b),/DURABLE_RECEIPT/);
  assert.equal(opens,0);
  o.start(ticket(a,"a"),b);
  await assert.rejects(o.take(b,first),/company review/);
  assert.equal(await o.take(b,first),null);
  assert.equal(opens,1);assert.equal(reads,1);
  assert.throws(()=>o.start(ticket(a,"a"),b),/DURABLE_RECEIPT/);
  await o.drain();
});
test("drain cancels a not-yet-started read and disallows future work",async()=>{
  const g=gate();let opens=0;
  const o=createSabyLookupOverlap({initialPage:{},openPage:async()=>{opens++;return {};},
    wait:()=>g.promise,lookup:async()=>{throw Error("must not run");}});
  o.start(ticket(a,"a"),b);const closing=o.drain();g.release();await closing;
  assert.equal(opens,0);
  assert.throws(()=>o.start(ticket(b,"b"),c),/DURABLE_RECEIPT/);
});

test("low memory skips only lookahead, not the next sequential owner",async()=>{
  const first={},second={};let opens=0,reads=0,allowed=false;
  const o=createSabyLookupOverlap({initialPage:first,openPage:async()=>{opens++;return second;},
    wait:async()=>{},canLookup:async()=>allowed,lookup:async(page,row)=>{
      reads++;return {owner:{...row,verified:true},verifyOwner:async()=>true};
    }});
  o.start(ticket(a,"a"),b);assert.equal(await o.take(b,first),null);
  assert.equal(opens,0);assert.equal(reads,0);
  allowed=true;o.start(ticket(b,"b"),c);
  assert.equal((await o.take(c,first)).page,second);
  assert.equal(opens,1);assert.equal(reads,1);
  await o.drain();
});
