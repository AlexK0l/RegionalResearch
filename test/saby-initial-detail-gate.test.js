import test from "node:test";
import assert from "node:assert/strict";
import {createSabyInitialDetailGate,lostAllRequestedSabySections} from "../src/sabyInitialDetailGate.js";
import {compareSabyVerifiedFleetDetail} from "../src/sabyFleetRouteContinuity.js";
import {safeSabyNavigationUrl} from "../src/sabyVisitPolicy.js";

const canonical="https://profile.saby.ru/page/contractor-info?anchor=about&tab=all&page=public&local=false&id=12345678-1234-1234-1234-123456789abc";
const transient=canonical+"&v=synthetic-build";
const name="Альфа, ООО",inn="7707083893";
const scoped={ok:true,reason:"verified",verifiedName:name,proof:"scoped_markup",
  detail:{route:"detail",hasInn:true,hasScopedInn:true,hasName:true,detailContentPresent:true}};
const broad={...scoped,proof:undefined};
const empty={ok:false,reason:"inn_not_verified",
  detail:{route:"detail",hasInn:false,hasScopedInn:false,hasName:true,detailContentPresent:true}};
const alias={ok:false,reason:"legal_name_not_verified",
  detail:{route:"detail",hasInn:true,hasScopedInn:true,hasName:false,detailContentPresent:true}};
const setup=(initial=transient)=>{
  let url=initial,value=scoped,reads=0,options,afterRead;
  const events=[];
  const gate=createSabyInitialDetailGate({onEvent:x=>events.push(x),
    readCard:async(_page,_inn,_name,opts)=>{
      reads++;options=opts;
      const result=value;
      if(afterRead){url=afterRead;afterRead=undefined;}
      return result;
    }});
  const page={url:()=>url};
  return {gate,events,read:()=>gate.read(page,inn,name,{markupFirst:false}),
    url:x=>{url=x;},value:x=>{value=x;},during:x=>{afterRead=x;},
    reads:()=>reads,options:()=>options};
};

test("live regression: do not read versioned DOM, wait for remount, require two new exact scoped proofs",async()=>{
  const s=setup();
  assert.equal((await s.read()).reason,"detail_hydration_wait");
  assert.equal(s.reads(),0);
  assert.equal(s.gate.pending,true);
  s.url(canonical);
  s.value(empty);
  assert.equal((await s.read()).ok,false);
  s.value(broad);
  assert.equal((await s.read()).ok,false,"broad snapshot cannot finish a versioned remount");
  s.value(scoped);
  assert.equal((await s.read()).ok,false);
  assert.equal(s.options().markupFirst,true);
  const proof=await s.read();
  assert.equal(proof.ok,true);
  assert.equal(proof.verifiedRoute,canonical);
  assert.equal(s.gate.pending,false);
  assert.deepEqual(s.events,["versioned_route_seen","canonical_route_seen","stable_scoped_owner"]);
  assert.equal(safeSabyNavigationUrl(transient),null);
  assert.equal(compareSabyVerifiedFleetDetail(transient,canonical).ok,false);
  assert.equal(JSON.stringify(s.events).includes("synthetic-build"),false);
});

test("a missing or mismatching interim own INN resets consecutive proof",async()=>{
  const s=setup();await s.read();s.url(canonical);
  assert.equal((await s.read()).ok,false);
  s.value(empty);assert.equal((await s.read()).ok,false);
  s.value(scoped);assert.equal((await s.read()).ok,false);
  assert.equal((await s.read()).ok,true);
});

test("reject route mutations other than the observed single v removal",async()=>{
  for(const changed of [
    canonical.replace("12345678","22345678"),
    canonical.replace("local=false","local=true"),
    canonical+"&unknown=1",
    canonical.replace("profile.saby.ru","example.org"),
    canonical.replace("https://profile.saby.ru","https://profile.saby.ru:444"),
    canonical.replace("/page/contractor-info","/page/contractor-info/other"),
    canonical.replace("tab=all","tab=contacts"),
    canonical+"&id=12345678-1234-1234-1234-123456789abc"
  ]){
    const s=setup();await s.read();s.url(changed);
    assert.equal((await s.read()).reason,"detail_hydration_blocked",changed);
    s.url(canonical);assert.equal((await s.read()).ok,false);
    assert.equal(s.gate.blocked,true);
    assert.equal(s.reads(),0);
  }
  for(const bad of [canonical+"&v=",transient+"&v=duplicate",transient+"&unknown=x",transient.replace(/id=[^&]+/,"id=bad")]){
    const s=setup(bad);
    assert.equal((await s.read()).reason,"detail_hydration_blocked");
    assert.equal(s.reads(),0);
  }
});

test("query order alone does not invalidate observed version removal",async()=>{
  const s=setup();await s.read();
  const u=new URL(canonical);u.searchParams.sort();
  s.url(u.href);
  assert.equal((await s.read()).ok,false);
  assert.equal((await s.read()).verifiedRoute,u.href);
});

test("reappearing transient route and route changes during proof are rejected",async()=>{
  const s=setup();await s.read();s.url(canonical);await s.read();
  s.during(transient);
  assert.equal((await s.read()).reason,"detail_hydration_blocked");
  assert.equal(s.gate.blocked,true);
  const ordinary=setup(canonical);ordinary.during(transient);
  assert.equal((await ordinary.read()).ok,false);
  assert.equal(ordinary.gate.pending,true);
});

test("unversioned legacy routes keep the original first successful read but never return stale route evidence",async()=>{
  const s=setup(canonical);s.value(broad);
  assert.equal((await s.read()).verifiedRoute,canonical);
  assert.equal(s.reads(),1);
  assert.equal(s.options().markupFirst,false);
  const t=setup(canonical);t.value(broad);t.during(canonical.replace("12345678","22345678"));
  assert.equal((await t.read()).ok,false);
});

test("alias assessment is not accepted as identity and still needs independent existing verifier",async()=>{
  const s=setup();await s.read();s.url(canonical);s.value(alias);
  assert.equal((await s.read()).reason,"detail_hydration_wait");
  assert.equal(s.gate.pending,true);
  const proof=await s.read();
  assert.equal(proof.reason,"legal_name_not_verified");
  assert.equal(proof.ok,false);
  assert.equal(s.gate.pending,false);
  assert.equal(s.events.at(-1),"stable_alias_candidate");
  // An unsuccessful alias verification must not turn a versioned visit
  // into an ordinary broad proof, even after the initial gate settled.
  s.value(broad);
  assert.equal((await s.read()).ok,false);
  s.url(canonical.replace("12345678","22345678"));
  assert.equal((await s.read()).reason,"detail_hydration_blocked");
});

test("total continuity-loss policy excludes ordinary missing widgets and partial visits",()=>{
  const sections={contacts:true,financials:true,trucks:true};
  const record={identity:{verified:true},errors:["contacts: card_changed","financials: card_changed","trucks: card_changed"]};
  assert.equal(lostAllRequestedSabySections(record,sections),true);
  assert.equal(lostAllRequestedSabySections({...record,errors:["trucks: card_changed"]},sections),false);
  assert.equal(lostAllRequestedSabySections({...record,errors:["trucks: fleet_heading_missing"]},{trucks:true}),false);
  assert.equal(lostAllRequestedSabySections({...record,errors:[]},sections),false);
  assert.equal(lostAllRequestedSabySections(record,{}),false);
  assert.equal(lostAllRequestedSabySections({...record,identity:{verified:false}},sections),false);
  assert.equal(lostAllRequestedSabySections(record,{contacts:true}),true);
});
