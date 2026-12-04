import test from "node:test";
import assert from "node:assert/strict";
import {projectSabyAtomicOwner,readSabyExportAtomicSnapshot,readSabyExportAtomicBundle} from "../src/sabyExportAtomicSnapshot.js";
const route="https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000001";
const owner={verified:true,inn:"1000001084",name:"ООО Альфа",kpp:"100001001",source_url:route,
  verified_at:"2026-12-02T10:00:00Z"};
const now=()=>"2026-12-02T10:00:01Z";
const opts={inn:owner.inn,name:owner.name,route,identity:owner,expectedOwner:owner,now};
const raw={kind:"direct",title:owner.name,text:"Реквизиты\nИНН\n"+owner.inn+"\nКПП\n"+owner.kpp,
  navigation:{status:"found",total:3},financial:{years:["2025"],revenueRows:[["123456"]],reportScale:"руб.",employeeTexts:["4"]}};
test("atomic owner requires fresh strict own pair, legal title and exact route",()=>{
  assert.equal(projectSabyAtomicOwner(raw,opts)?.kpp,owner.kpp);
  for(const changed of [{...raw,title:"ООО Бета"},{...raw,text:raw.text.replace(owner.kpp,"100002001")},
    {...raw,text:"ИНН\n"+owner.inn},{...raw,text:raw.text+"\nРеквизиты\nИНН\n"+owner.inn+"\nКПП\n100002001"}])
    assert.equal(projectSabyAtomicOwner(changed,opts),null);
  assert.equal(projectSabyAtomicOwner(raw,{...opts,route:route.replace("profile.saby.ru","example.test")}),null);
});
test("registered alias stays bound to the previously verified name and labelled KPP",()=>{
  const identity={...owner,name:"ООО Альфа Транспорт",registered_name:"ООО Альфа Транспорт",
    public_title:"ООО АТ",verification:"registered_public_requisites"};
  const a={...raw,kind:"registered_alias",title:"АТ, ООО"};
  const o={...opts,identity,name:identity.name,expectedOwner:{...owner,name:identity.name}};
  assert.equal(projectSabyAtomicOwner(a,o)?.name,identity.name);
  assert.equal(projectSabyAtomicOwner({...a,title:"ООО Бета"},o),null);
  assert.equal(projectSabyAtomicOwner(a,{...o,identity:{...identity,verification:null}}),null);
});
test("one owner-bound snapshot returns only parsed facts, rejects route change",async()=>{
  let url=route,reads=0;
  const page={url:()=>url,locator:()=>{throw Error("unexpected interaction");}};
  const result=await readSabyExportAtomicSnapshot(page,{...opts,navigation:true,finance:true,
    readDom:async(p,args)=>{reads++;assert.equal(args.finance,true);return raw;}});
  assert.equal(reads,1);assert.equal(result.navigation_total,3);
  assert.equal(result.financials.revenue_rub,123456);
  assert.equal(Object.hasOwn(result,"text"),false);
  assert.equal(await readSabyExportAtomicSnapshot(page,{...opts,readDom:async()=>{
    url=route+"#transport";return raw;
  }}),null);
});
test("bundle uses at most two owner-bound reads and still reconciles both counters",async()=>{
  const page={url:()=>route},calls=[];
  const summary={count:3,groups:[{category:"Грузовые",count:2},{category:"Прицепы",count:1}]};
  const fresh={...owner,verified_at:now()};
  const first={owner:fresh,navigation_total:3,summary,financials:{status:"collected",employees:4}};
  const readSnapshot=async(p,o)=>{calls.push(o);return calls.length===1?first:{owner:fresh,navigation_total:3};};
  const b=await readSabyExportAtomicBundle(page,{owner,identity:owner,readSnapshot});
  assert.equal(calls.length,2);assert.equal(calls[0].finance,true);assert.equal(calls[1].finance,undefined);
  assert.equal(b.index.count,3);assert.equal(b.financials.employees,4);
  let n=0;
  const inconsistent=await readSabyExportAtomicBundle(page,{owner,identity:owner,
    readSnapshot:async()=>++n===1?first:{owner:fresh,navigation_total:2}});
  assert.equal(inconsistent.index,null);assert.equal(inconsistent.navigation_total,null);
  n=0;
  assert.equal(await readSabyExportAtomicBundle(page,{owner,identity:owner,
    readSnapshot:async()=>++n===1?first:{owner:{...fresh,kpp:"100002001"},navigation_total:3}}),null);
  n=0;
  const noNav=await readSabyExportAtomicBundle(page,{owner,identity:owner,
    readSnapshot:async()=>{n++;return {...first,navigation_total:null,summary:null};}});
  assert.equal(n,1);assert.equal(noNav.index,null);assert.equal(noNav.financials.employees,4);
});
