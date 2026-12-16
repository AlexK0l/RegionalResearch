import test from "node:test";
import assert from "node:assert/strict";
import {reviewCandidates,checkRoster,classifyRecord,publicRouteStatus,browserStatus,nodeStatus,
  measureOfficial,observe} from "../scripts/saby-name-sources.mjs";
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
test("an isolated failure yields a precise bounded transport code and phase only",async()=>{
  for(const [msg,key] of [["net::ERR_CONNECTION_RESET","ERR_CONNECTION_RESET"],["private","unknown"]]){
    let closed=0;
    const browser={newContext:async opts=>{
      assert.equal(opts.acceptDownloads,false);assert.equal(opts.serviceWorkers,"block");
      return {route:async()=>{},close:async()=>closed++,newPage:async()=>({on(){},goto:async()=>{
        throw Error(msg+" https://secret.invalid/"+inn);
      }})};
    }};
    const a=await browserStatus(browser,x,"tbank");
    assert.equal(a.error,key);assert.equal(a.phase,"navigate");assert.equal(a.http,null);
    assert.equal(closed,1);assert(!JSON.stringify(a).includes("secret"));
  }
});
test("distinguish an initial 200 from a later change of public URL without logging the destination",async()=>{
  const url="https://saby.ru/profile/"+inn+"-"+kpp;
  assert.equal(publicRouteStatus(url,302,url+"/"),"trailing_slash");
  assert.equal(publicRouteStatus(url,302,url.slice(0,-1)+"3"),"changed_pair");
  assert.equal(publicRouteStatus(url,302,"https://saby.ru.example.org/"),"other_redirect");
  const browser={newContext:async()=>({route:async()=>{},close:async()=>{},
    newPage:async()=>({on(){},goto:async()=>({status:()=>200}),waitForTimeout:async()=>{},
      url:()=>url+"?token=hidden",evaluate:async()=>false})})};
  const a=await browserStatus(browser,company,"saby");
  assert.equal(a.http,200);assert.equal(a.redirect,"canonical_redirect");
  assert(!JSON.stringify(a).includes("hidden"));
});
test("HTTP check has no credentials, token, automatic redirects or sensitive errors",async()=>{
  const url="https://www.tbank.ru/business/contractor/legal/"+ogrn+"/";
  const a=await nodeStatus(url,async(u,o)=>{
    assert.equal(u,url);assert.equal(o.method,"GET");assert.equal(o.redirect,"manual");
    assert.equal(o.credentials,"omit");assert(!o.headers);
    return {status:302,body:{cancel:async()=>{}}};
  });
  assert.deepEqual(a,{http:302});
  assert.deepEqual(await nodeStatus(url,async()=>{throw {cause:{code:"sensitive"}};}),{error:"unknown"});
});
test("count only completed decisions and stop on provider cooldown without touching the suffix",async()=>{
  let n=0;
  const a=await measureOfficial([x,company,company],{idle:async()=>{},read:async()=>{
    n++;return n===2?{ok:false,reason:"GIRBO_RATE_LIMITED"}:{ok:true,record};
  }});
  assert.equal(a.checked,1);assert.equal(a.remaining,2);assert.equal(n,2);
  assert.deepEqual(a.groups.excel.owner_distinct_pair,[1]);assert.equal(a.stop,"GIRBO_RATE_LIMITED");
  assert(!JSON.stringify(a).includes(inn));
});
test("do not promote stale reports or mixed matches and recheck idleness per entity",async()=>{
  let n=0;
  const a=await measureOfficial([x,company,company],{idle:async()=>n++,read:async()=>{
    return n===2?{ok:false,reason:"no_recent_report"}:{ok:true,record};
  }});
  assert.equal(a.checked,3);assert.equal(a.pairs,2);assert.equal(a.owner_pairs,1);
  assert.equal(a.catalog_pairs,1);assert.equal(a.remaining,0);assert.equal(n,3);
  assert.deepEqual(a.groups.name.no_recent_report,[2]);assert.equal(a.stop,null);
  await assert.rejects(measureOfficial([company],{idle:async()=>{throw Error("BUSY");}}),/BUSY/);
});
