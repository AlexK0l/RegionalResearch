import test from "node:test";
import assert from "node:assert/strict";
import {reviewCandidates,checkRoster,classifyRecord,publicRouteStatus,inspectPublicRoute,
  allowedPublicRequest,probeRecord,measure,observe} from "../scripts/saby-review-evidence.mjs";
const inn="7707083893",kpp="770101001",ogrn="1027700132195";
const full="ООО Регион Тест",short="ООО РТ",title="РТ, ООО";
const x={inn,kpp,ogrn,name:full,title,kind:"excel"};
const record={inn,kpp,ogrn,full_name:full,short_name:short};
const company={...x,kind:"name"};
const row={"ИНН":inn,"Организация":full};
const registry={registrationHint:i=>i===inn?{inn,kpp,ogrn,name:short,payload_hash:"a".repeat(64)}:null};
const ticket={state:"fallback",reason:"parse_failed",owner:{inn,kpp,name:title}};
const args={rows:[row],companies:[inn],tickets:[],registry};
test("plan uses distinct catalog and ticket evidence, does not mutate sources",()=>{
  const original=JSON.stringify(row);
  const a=reviewCandidates(args);
  assert.equal(a.length,1);assert.equal(a[0].title,short);assert.equal(a[0].kind,"name");
  const b=reviewCandidates({...args,companies:[],tickets:[ticket]});
  assert.equal(b.length,1);assert.equal(b[0].title,title);assert.equal(b[0].kind,"excel");
  assert.equal(JSON.stringify(row),original);
  assert.throws(()=>checkRoster(a),/ROSTER_CHANGED/);
  assert.throws(()=>checkRoster(Array(57).fill(x)),/ROSTER_CHANGED/);
});
test("no double membership, duplicate source, uncertain receipt or fallback past a conflicting anchor",()=>{
  assert.throws(()=>reviewCandidates({...args,tickets:[ticket]}),/AMBIGUOUS/);
  assert.throws(()=>reviewCandidates({...args,rows:[row,row]}),/AMBIGUOUS/);
  assert.throws(()=>reviewCandidates({...args,tickets:[{...ticket,reason:"submission_uncertain"}]}),/RECEIPT/);
  assert.deepEqual(reviewCandidates({...args,rows:[{...row,__evidence:{girbo_finance_backfill:null}}]}),[]);
  assert.deepEqual(reviewCandidates({...args,companies:[],tickets:[{...ticket,owner:{...ticket.owner,kpp:"770102001"}}]}),[]);
});
test("registered name comparisons do not substitute a catalog label for a private title",()=>{
  assert.equal(classifyRecord(x,record),"owner_distinct_pair");
  assert.equal(classifyRecord(company,record),"catalog_consistent");
  assert.equal(classifyRecord({...company,title:null},record),"source_only");
  assert.equal(classifyRecord({...x,title:full},record),"owner_differs");
  assert.equal(classifyRecord({...company,title:full},record),"catalog_differs");
  assert.equal(classifyRecord({...x,name:short},{...record,full_name:short}),"owner_same_spelling");
});
test("reject differing identifiers, legal forms, source and historical registered names",()=>{
  for(const key of ["inn","kpp","ogrn"])
    assert.equal(classifyRecord(x,{...record,[key]:"1"}),"id_conflict");
  assert.equal(classifyRecord(x,null),"no_requisites");
  assert.equal(classifyRecord(x,{...record,short_name:"АО РТ"}),"form_conflict");
  assert.equal(classifyRecord({...x,name:"ООО Другое"},record),"source_differs");
  assert.equal(classifyRecord({...x,prior:{...record,short_name:"ООО Другое"}},record),"annual_conflict");
  assert.equal(classifyRecord(x,{...record,short_name:"ООО РТ филиал"}),"pair_ineligible");
});
test("Saby HTTP sample is one unauthenticated GET, no redirect, no parsing or URL in output",async()=>{
  let calls=0,cancels=0;
  const r=await inspectPublicRoute(company,async(url,opts)=>{
    calls++;
    assert.equal(url,"https://saby.ru/profile/"+inn+"-"+kpp);
    assert.equal(opts.method,"GET");assert.equal(opts.credentials,"omit");
    assert.equal(opts.redirect,"manual");assert(!opts.headers);
    return {status:302,headers:{get:()=>"/profile/"+inn},body:{cancel:async()=>{cancels++;}}};
  });
  assert.equal(calls,1);assert.equal(cancels,1);assert.equal(r,"inn_only");
  const u="https://saby.ru/profile/"+inn+"-"+kpp;
  assert.equal(publicRouteStatus(u,302,u+"/"),"trailing_slash");
  assert.equal(publicRouteStatus(u,302,u+"?secret=1"),"canonical_redirect");
  assert.equal(publicRouteStatus(u,302,u.slice(0,-1)+"2"),"changed_pair");
  assert.equal(publicRouteStatus(u,302,"https://saby.ru.example.org/"),"other_redirect");
  assert.equal(publicRouteStatus(u,429,null),"access_limited");
});
const target="https://www.tbank.ru/business/contractor/legal/"+ogrn+"/";
test("no POST, download, foreign navigation or profile request in the registry browser",()=>{
  const allowed=(url,method="GET",type="document")=>allowedPublicRequest({method:()=>method,
    isNavigationRequest:()=>type==="document",url:()=>url,redirectedFrom:()=>null,resourceType:()=>type},target);
  assert(allowed(target));assert(!allowed(target,"POST"));
  assert(!allowed(target+"?a"));assert(!allowed("https://profile.saby.ru/"));
  assert(!allowed("https://tbank.ru.test/","GET","script"));
  assert(!allowed(target,"GET","media"));assert(allowed("https://www.tbank.ru/b.js","GET","script"));
});
function browser({status=200,raw="",changed=false,throws=false}){
  let reads=0,closed=0;
  const page={on(){},goto:async url=>{
    assert.equal(url,target);if(throws)throw Error("private diagnostic");
    return {status:()=>status,request:()=>({redirectedFrom:()=>null})};
  },url:()=>changed&&reads?target+"other":target,
  evaluate:async()=>{reads++;return raw;},waitForTimeout:async()=>{}};
  return {newContext:async opts=>{
    assert.equal(opts.acceptDownloads,false);assert.equal(opts.serviceWorkers,"block");
    return {route:async()=>{},newPage:async()=>page,close:async()=>{closed++;}};
  },counts:()=>[reads,closed]};
}
test("a bounded public read needs one whole panel and the same URL after evaluation",async()=>{
  const raw=["Реквизиты","Полное название",full,"Краткое название",short,"ИНН",inn,"КПП",kpp,"ОГРН",ogrn].join("\n");
  for(const [opts,key,n] of [[{raw},"owner_distinct_pair",1],[{raw,changed:true},"unexpected_route",1],
    [{raw:"Реквизиты"},"no_unique_record",4],[{raw:"captcha"},"access_limited",1],
    [{status:403},"access_limited",0],[{throws:true},"navigation_failed",0]]){
    const b=browser(opts);
    assert.equal(await probeRecord(b,x),key);
    assert.deepEqual(b.counts(),[n,1]);
  }
});
const noop=async()=>{};
test("stop on throttling, isolate sample counters, emit only anonymous ordinals",async()=>{
  let tb=0,saby=0;
  const result=await measure([x,company,company],{idle:noop,wait:noop,
    probe:async()=>++tb===2?"access_limited":"owner_distinct_pair",
    publicRoute:async()=>{saby++;return "access_limited";}});
  assert.equal(tb,2);assert.equal(saby,1);assert.equal(result.remaining,1);
  assert.deepEqual(result.groups.excel.owner_distinct_pair,[1]);
  assert.deepEqual(result.groups.name.access_limited,[2]);
  assert(!JSON.stringify(result).includes(inn));
});
test("stop on repeated technical failures and before the next request if the queue changes",async()=>{
  const entries=Array(8).fill(company);
  const opts={wait:noop,probe:async()=>"navigation_failed",publicRoute:async()=>"http_200"};
  const result=await measure(entries,{...opts,idle:noop});
  assert.equal(result.done,3);assert.equal(result.stop,"repeated_unavailable");assert.equal(result.routes.http_200.length,3);
  let polls=0,seen=0;
  await assert.rejects(measure(entries,{...opts,idle:async()=>{if(++polls===2)throw Error("BUSY");},
    probe:async()=>{seen++;return "no_panel";}}),/BUSY/);
  assert.equal(seen,1);
});
test("only a GET to the local job list on a busy queue and no redirect of its token",async()=>{
  let count=0;
  await assert.rejects(observe("00000000-0000-0000-0000-000000000001",
    {SABY_LOGIN:"dummy",API_ACCESS_TOKEN:"dummy"},async(url,opts)=>{
      count++;assert.equal(url,"http://127.0.0.1:10000/api/jobs");
      assert.equal(opts.method,"GET");assert.equal(opts.redirect,"error");
      return {ok:true,json:async()=>({jobs:[],queue:{active:1,pending:0}})};
    }),/BUSY_OR_NEWER_JOB/);
  assert.equal(count,1);
});
