import test from "node:test";
import assert from "node:assert/strict";
import {requireSabyExportOwnerProof,readSabyExportEvidenceWithRecovery} from "../src/sabyExportOwnerRecovery.js";
const url="https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000001";
const owner={verified:true,inn:"1000001542",name:"ООО Альфа",kpp:"100001001",source_url:url,verified_at:"2026-12-01T10:00:00Z"};
test("same-route remount gets bounded positive proof, changed route never accepted",async()=>{
  let reads=0,route=url;const events=[];
  const opts={card:{verifyOwner:async()=>++reads===3},currentRoute:()=>route,route:url,
    phase:"after_finance",wait:async()=>{},onEvent:e=>events.push(e)};
  await requireSabyExportOwnerProof(opts);
  assert.equal(reads,3);assert.equal(events.at(-1).reason,"rehydrated");
  reads=0;route=url;
  await assert.rejects(requireSabyExportOwnerProof({...opts,card:{verifyOwner:async()=>{reads++;route=url+"#contacts";return true;}}}),/OWNER_CHANGED/);
  assert.equal(reads,1);
});
test("failed full supplement is discarded; one fresh exact-owner reopen uses visible-only finance",async()=>{
  const old={owner},fresh={owner:{...owner,verified_at:"2026-12-01T10:00:01Z"}};
  const row={inn:owner.inn,name:owner.name},events=[],reads=[];
  const result=await readSabyExportEvidenceWithRecovery({card:old,row,currentRoute:()=>url,
    reopen:async(r,opts)=>{assert.deepEqual(r,row);assert.equal(opts.sourceRow.__evidence.saby_navigation_hint.source_url,url);return fresh;},
    readEvidence:async(c,opts)=>{
      reads.push(opts.visibleOnly);
      if(c===old)throw Error("SABY_EXPORT_OWNER_CHANGED");
      return {owner:c.owner,financials:null,mode:"visible_only_recovery"};
    },onEvent:e=>events.push(e)});
  assert.deepEqual(reads,[false,true]);assert.equal(result.card,fresh);
  assert.equal(result.evidence.financials,null);assert.equal(result.evidence.owner.verified_at,fresh.owner.verified_at);
  assert.equal(events.at(-1).status,"verified");
});
test("changed KPP, route or second failed proof cannot authorize export evidence",async()=>{
  const old={owner},row={inn:owner.inn,name:owner.name};
  for(const replacement of [{...owner,kpp:"100002001"},{...owner,source_url:url.replace(/000000000001$/,"000000000002")}]) {
    let reads=0,opens=0;
    await assert.rejects(readSabyExportEvidenceWithRecovery({card:old,row,currentRoute:()=>url,
      reopen:async()=>{opens++;return {owner:replacement};},
      readEvidence:async()=>{reads++;throw Error("SABY_EXPORT_OWNER_CHANGED");}}),/OWNER_CHANGED/);
    assert.equal(opens,1);assert.equal(reads,1);
  }
  let route=url,opens=0;
  await assert.rejects(readSabyExportEvidenceWithRecovery({card:old,row,currentRoute:()=>route,
    reopen:async()=>{opens++;return old;},
    readEvidence:async()=>{route="https://profile.saby.ru/page/company-list-prof";throw Error("SABY_EXPORT_OWNER_CHANGED");}}),/OWNER_CHANGED/);
  assert.equal(opens,0);
  let reads=0;
  await assert.rejects(readSabyExportEvidenceWithRecovery({card:old,row,currentRoute:()=>url,
    reopen:async()=>{opens++;return old;},
    readEvidence:async()=>{reads++;throw Error("SABY_EXPORT_OWNER_CHANGED");}}),/OWNER_CHANGED/);
  assert.equal(opens,1);assert.equal(reads,2);
});

import {readSabyExportInitialOwner,freshSabyExportSourceRow} from "../src/sabyExportOwnerRecovery.js";
import {storedSabyNavigationHint} from "../src/sabyVisitPolicy.js";
test("fresh same-owner hint retains the exact plan name, including equivalent legal-form spelling",()=>{
  const row={inn:owner.inn,name:"Альфа, ООО"};
  const source=freshSabyExportSourceRow(row,owner);
  assert.equal(source["Организация"],row.name);
  assert.equal(source.__evidence.saby_navigation_hint.name,row.name);
  assert.equal(storedSabyNavigationHint(source),url);
  assert.throws(()=>freshSabyExportSourceRow({...row,name:"ООО Бета"},owner),/OWNER_CHANGED/);
  assert.throws(()=>freshSabyExportSourceRow({...row,inn:"1000001084"},owner),/OWNER_CHANGED/);
  assert.throws(()=>freshSabyExportSourceRow(row,{...owner,verified:false}),/OWNER_CHANGED/);
});
test("initial scoped read remount gets one bounded retry with exact route and fresh positive proof",async()=>{
  class Timeout extends Error{}
  let n=0;const events=[];
  const opts={route:url,currentRoute:()=>url,read:async()=>{
    if(++n===1)throw new Timeout("sensitive locator and page");
    return owner;
  },isTimeout:e=>e instanceof Timeout,wait:async ms=>assert.equal(ms,350),onEvent:e=>events.push(e)};
  assert.deepEqual(await readSabyExportInitialOwner(opts),owner);
  assert.equal(n,2);assert.deepEqual(events.map(e=>e.status),["read_timeout","verified"]);
  assert.ok(!JSON.stringify(events).includes("sensitive"));
  n=0;await assert.rejects(readSabyExportInitialOwner({...opts,read:async()=>{n++;throw new Timeout();}}),/OWNER_READ_TIMEOUT/);
  assert.equal(n,2);
  n=0;await assert.rejects(readSabyExportInitialOwner({...opts,read:async()=>{n++;throw Error("unexpected");}}),/unexpected/);
  assert.equal(n,1);
});
test("initial owner read never crosses route, substitutes KPP, or promotes missing proof",async()=>{
  let route=url,n=0;
  const opts={route:url,currentRoute:()=>route,wait:async()=>{},read:async()=>{n++;return null;}};
  assert.equal(await readSabyExportInitialOwner(opts),null);assert.equal(n,2);
  await assert.rejects(readSabyExportInitialOwner({...opts,read:async()=>({...owner,kpp:null})}),/OWNER_CHANGED/);
  n=0;await assert.rejects(readSabyExportInitialOwner({...opts,read:async()=>{n++;route=url+"&anchor=transport";return owner;}}),/OWNER_CHANGED/);
  assert.equal(n,1);
});

import {matchSabyVerifiedExportAlias} from "../src/sabyExportOwnerRecovery.js";
test("strict registered alias recheck requires fresh own title and labelled KPP, never historical or conflicting branch",()=>{
  const identity={...owner,name:"ООО Альфа Транспорт",registered_name:"ООО Альфа Транспорт",
    public_title:"ООО АТ",verification:"registered_public_requisites"};
  const evidence={inn:owner.inn,name:identity.name,privateTitle:"АТ, ООО",
    pair:{kpp:owner.kpp,basis:"strict_private_block"}};
  assert.equal(matchSabyVerifiedExportAlias(identity,evidence),true);
  assert.equal(matchSabyVerifiedExportAlias(identity,{...evidence,privateTitle:"АО АТ"}),false);
  assert.equal(matchSabyVerifiedExportAlias(identity,{...evidence,privateTitle:"ООО Другая"}),false);
  assert.equal(matchSabyVerifiedExportAlias(identity,{...evidence,pair:{kpp:"100002001",basis:"strict_private_block"}}),false);
  assert.equal(matchSabyVerifiedExportAlias(identity,{...evidence,pair:{kpp:owner.kpp}}),false);
  assert.equal(matchSabyVerifiedExportAlias({...identity,verification:null},evidence),false);
  assert.equal(matchSabyVerifiedExportAlias({...identity,verified:false},evidence),false);
});
