import test from "node:test";
import assert from "node:assert/strict";
import {stableSabyConcurrentWindow,selectSabyConcurrentReceipt} from "../src/sabyConcurrentReceipt.js";
import {inspectSabySerialReady} from "../src/sabyExportSerialAdapter.js";
const k=c=>c.repeat(64),row=(c,pending=false,owner=false)=>({receipt_key:k(c),ready:!pending,pending,owner_matched:owner});
const before=[row("a",true),row("b"),row("c"),row("d")],after=[row("e",true),...before.slice(0,3)];
const ready=[row("e",false,true),row("a"),row("b"),row("c")];
const args={before,after,confirmation:ready,activeKeys:[k("a")],excludedKeys:[],notice:{state:"pending",owner_matched:false}};
test("second receipt permits exactly one new ordered key while a known peer becomes ready",()=>{
  assert.ok(stableSabyConcurrentWindow(before,[row("a"),...before.slice(1)],[k("a")]));
  assert.equal(selectSabyConcurrentReceipt(args),k("e"));
  assert.equal(inspectSabySerialReady(after,k("e"),[k("a")]),"pending");
  assert.equal(inspectSabySerialReady(after,k("e")),"ambiguous");
  assert.equal(inspectSabySerialReady(ready,k("e"),[k("a")]),"ready");
});
test("reject foreign pending, lost/reordered keys, replay and wrong ready owner",()=>{
  for(const patch of [
    {after:[row("e",true),row("f",true),row("b"),row("c")]},
    {confirmation:[row("e",false,true),row("b"),row("c"),row("d")]},
    {confirmation:[row("e",false,true),row("a"),row("c"),row("b")]},
    {confirmation:[row("e"),row("a"),row("b"),row("c")]},
    {excludedKeys:[k("e")]},{notice:{state:"unknown"}},{activeKeys:[]},
    {before:[row("a"),row("b"),row("c"),row("d")]}
  ])assert.equal(selectSabyConcurrentReceipt({...args,...patch}),null);
  assert.equal(stableSabyConcurrentWindow(before,[row("a",true),row("b",true),row("c"),row("d")],[k("a")]),null);
});
