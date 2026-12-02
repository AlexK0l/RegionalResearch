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

test("positive atomic bundle avoids redundant pre-export fleet and finance reads",async()=>{
  let proof=0,calls=0;
  const page={url:()=>route},card={owner,verifyOwner:async()=>{proof++;return true;},
    readPassiveBundle:async()=>{calls++;return {index:null,navigation_total:3,financials:{status:"collected",employees:4}};}};
  const e=await readSabyExportFirstEvidence(page,card,{
    readFleet:async()=>{throw Error("should not run");},readFinance:async()=>{throw Error("should not run");}});
  assert.equal(calls,1);assert.equal(proof,1);assert.equal(e.navigation_total,3);
  assert.equal(e.financials.employees,4);assert.deepEqual(e.owner,owner);
});
test("atomic snapshot unavailable retains old strict guard and passive fallback",async()=>{
  let proof=0,reads=0;
  const card={owner,verifyOwner:async()=>{proof++;return true;},readPassiveBundle:async()=>null};
  const e=await readSabyExportFirstEvidence({url:()=>route},card,{
    readFleet:async()=>{reads++;return {index:null,navigation_total:2};},
    readFinance:async()=>({status:"collected",employees:7})});
  assert.equal(proof,2);assert.equal(reads,1);assert.equal(e.financials.employees,7);
});
