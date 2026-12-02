import test from "node:test";
import assert from "node:assert/strict";
import {readSabyExportFirstEvidence} from "../src/sabyBrowser.js";
const route="https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000001";
const owner={verified:true,inn:"1000001084",name:"ООО Альфа",kpp:"100001001",source_url:route,verified_at:"2026-12-01T10:00:00Z"};
test("spreadsheet-first uses passive finance once, no disclosure or navigation, retains exact owner",async()=>{
  const calls=[],events=[];
  const page={url:()=>route,locator:()=>{throw Error("unexpected UI");},goto:()=>{throw Error("unexpected navigation");}};
  const card={owner,verifyOwner:async()=>true};
  const e=await readSabyExportFirstEvidence(page,card,{
    wait:async()=>{},readFleet:async()=>{calls.push("passive fleet");return {index:null,navigation_total:3};},
    readFinance:async(p,o)=>{assert.equal(o.visibleOnly,true);assert.equal(o.sameCard(),true);
      calls.push("visible finance");return {status:"collected",revenue_rub:1234000,revenue_year:2025,employees:4};},
    onEvent:x=>events.push(x)});
  assert.deepEqual(calls,["passive fleet","visible finance"]);
  assert.equal(e.mode,"export_first_passive");assert.equal(e.index,null);assert.equal(e.navigation_total,3);
  assert.equal(e.financials.revenue_rub,1234000);assert.deepEqual(e.owner,owner);
  assert.equal(events.at(-1).stage,"export_first_passive");
});
test("optional read failure is missing evidence, actual owner or route change still stops before Save",async()=>{
  let url=route,proof=true;
  const page={url:()=>url},card={owner,verifyOwner:async()=>proof};
  const opts={wait:async()=>{},readFleet:async()=>{throw Error("optional missing");},
    readFinance:async()=>{throw Error("not reached");}};
  const missing=await readSabyExportFirstEvidence(page,card,opts);
  assert.equal(missing.index,null);assert.equal(missing.navigation_total,null);assert.equal(missing.financials,null);
  await assert.rejects(readSabyExportFirstEvidence(page,card,{...opts,readFleet:async()=>{
    url=route+"&anchor=transport";throw Error("changed");
  }}),/OWNER_CHANGED/);
  url=route;
  await assert.rejects(readSabyExportFirstEvidence(page,card,{...opts,readFleet:async()=>{
    proof=false;throw Error("proof lost");
  }}),/OWNER_CHANGED/);
});
