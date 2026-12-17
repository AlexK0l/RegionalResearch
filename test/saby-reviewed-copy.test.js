import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {makeCopy,assertPreserved,publishFiles,makeFiles,localRead,copyError,profileProgress,launchReviewBrowser} from "../scripts/saby-reviewed-copy.mjs";
import {sabyRegistryAccount,openSabyCompanyRegistry} from "../src/sabyCompanyRegistry.js";
import {SABY_BULK_COLUMNS,normalizeSabyBulkRow} from "../src/sabyBulkCompanyWorkbook.js";
const inn="7707083893",kpp="770101001",ogrn="1027700132195";
const title='ООО "РТ"',full="ООО Регион Тест";
const date=Date.now(),phone="+74951112233",email="example@example.org";
const record={status:"verified",official_inn:inn,official_kpp:kpp,official_ogrn:ogrn,
  official_name:full,public_short_name:"РТ, ООО"};
function setup(t,stamp=new Date(date).toISOString()){
  const d=fs.mkdtempSync(path.join(os.tmpdir(),"rr-review-")),filename=path.join(d,"db.sqlite");
  const account=sabyRegistryAccount("fixture");
  const raw={...Object.fromEntries(SABY_BULK_COLUMNS.map(k=>[k,""])),ИНН:inn,КПП:kpp,ОГРН:ogrn,Название:title,
    "Телефоны":phone,email,"Количество сотрудников":"32","Выручка":"12000000"};
  const db=openSabyCompanyRegistry({filename,account});
  db.importSource({kind:"bulk",scope:"all",sourceRef:"fixture",digest:"a".repeat(64),observedAt:stamp,
    rows:[normalizeSabyBulkRow(raw)]});
  db.close();
  const registry=openSabyCompanyRegistry({filename,account,readOnly:true});
  t.after(()=>{registry.close();fs.rmSync(d,{recursive:true,force:true});});
  const source={direct_buyers:[{ИНН:inn,Организация:full,Телефон:"","Электронная почта":"",Численность:"",
    __evidence:{notes:["test"]}}],leasing:[],intermediaries:[],statistics:[],qualification_review:[{id:2}]};
  const calls=[];
  return {d,source,targets:[{kind:"names",inn,kpp,ogrn,title,source:full}],registry,calls,
    now:()=>date,policy:{maxAgeDays:30,undatedHashes:new Set()},wait:async()=>{},
    check:async()=>{},read:async x=>{calls.push(x.inn);return record;}};
}
test("a real hashed Saby catalog and two confirmed Saby names may only fill missing fields on a clone",async t=>{
  const x=setup(t),before=structuredClone(x.source);
  const c=await makeCopy(x),r=c.output.direct_buyers[0];
  assert.deepEqual(x.calls,[inn]);
  assert.deepEqual(x.source,before);assert.equal(r.Организация,full);assert.equal(r.КПП,undefined);
  assert.equal(r.Численность,32);assert.equal(r["Электронная почта"],email);
  assert.equal(r.Телефон,phone.slice(1));assert.equal(r.__evidence.saby,undefined);
  assert.equal(r.__evidence.saby_registry_bulk.source,"SABY_BULK");
  assert.equal(r.__evidence.saby_profile_review.short_name,"РТ, ООО");
  assert.deepEqual(c.summary.added,{phone:1,email:1,employees:1});
  assert.equal(c.summary.new_orders,0);
  assert.equal((await makeCopy({...x,source:c.output})).changes.length,0);
  assert.deepEqual(x.calls,[inn]);
  r.Организация="Подмена";
  assert.throws(()=>assertPreserved(before,c.output,c.changes),/COPY_(PROOF|PRIOR_DATA_CHANGED)/);
});
test("no profile visits for existing data, stale source, explicit conflicting KPP or missing catalog",async t=>{
  for(const kind of ["existing","expired","undated","conflict","missing"]){
    const x=setup(t,kind==="expired"?new Date(date-40*86400000).toISOString():kind==="undated"?null:undefined);
    const r=x.source.direct_buyers[0];
    if(kind==="conflict")r.КПП="771101001";
    if(kind==="existing")Object.assign(r,{Телефон:"проверить","Электронная почта":"предыдущая",Численность:0});
    if(kind==="missing")x.registry={registrationHint:()=>null};
    const copy=await makeCopy(x);assert.deepEqual(copy.output,x.source);assert.deepEqual(x.calls,[]);
  }
});
test("competing contacts, confirmed prior data and different source registrations are protected",async t=>{
  const x=setup(t);
  x.source.leasing.push({ИНН:"1234567890",Телефон:phone,"Электронная почта":email});
  const copy=await makeCopy(x);
  assert.deepEqual(copy.summary.added,{phone:0,email:0,employees:1});
  for(const diff of [{official_ogrn:"1027739058258"},{official_name:"ООО Другое"},
      {public_short_name:"ООО Иное"},{status:"review",reason:"inn_kpp_conflict"}]){
    const c=await makeCopy({...x,read:async()=>({...record,...diff})});
    assert.deepEqual(c.output,x.source);
  }
  x.source.direct_buyers[0].Численность=7;
  assert.deepEqual((await makeCopy(x)).output,x.source);
});
test("stop before a profile on a new job, never replace outputs, never accept a bad workbook",async t=>{
  const x=setup(t);
  await assert.rejects(makeCopy({...x,check:async()=>{throw Error("busy");}}),/busy/);
  assert.deepEqual(x.calls,[]);
  const copy=await makeCopy(x);
  await assert.rejects(makeFiles({final_result:x.source},copy,{},async()=>Buffer.from("bad")));
  const dest=path.join(x.d,"saved"),f=path.join(dest,"saby-review.json");
  publishFiles(x.d,dest,{"saby-review.json":Buffer.from("first")});
  assert.throws(()=>publishFiles(x.d,dest,{"saby-review.json":Buffer.from("other")}),/DEST/);
  assert.equal(fs.readFileSync(f,"utf8"),"first");assert.equal(fs.statSync(f).mode&0o777,0o600);
});

test("only fixed loopback GETs retry a reset during fetch or body consumption",async()=>{
  const calls=[],backoff=[],reasons=[];
  const request=async(url,options)=>{
    assert.equal(url,"http://127.0.0.1:10000/api/jobs");
    assert.equal(options.method,"GET");assert.equal(options.redirect,"error");
    assert.equal(options.headers.Connection,"close");
    calls.push(url);
    if(calls.length===1)throw new TypeError("fetch failed",{cause:{code:"UND_ERR_SOCKET"}});
    if(calls.length===2)return {ok:true,json:async()=>{throw Object.assign(Error(),{code:"ECONNRESET"});}};
    return {ok:true,json:async()=>({ok:true})};
  };
  const handlers={request,wait:ms=>backoff.push(ms),retry:r=>reasons.push(r.reason)};
  assert.deepEqual(await localRead("","test",handlers),{ok:true});
  assert.deepEqual(backoff,[500,1000]);assert.deepEqual(reasons,["UND_ERR_SOCKET","ECONNRESET"]);
  await assert.rejects(localRead("/other","test",handlers),/LOCAL_SCOPE/);
  assert.equal(calls.length,3);
});
test("local retries stay bounded and never retry permissions, parsing or unexpected errors",async()=>{
  for(const [status,n] of [[503,3],[401,1],[403,1],[429,1],[200,1],[0,1]]){
    let calls=0;
    await assert.rejects(localRead("","test",{wait:async()=>{},retry:()=>{},request:async()=>{
      calls++;
      if(!status)throw TypeError("unknown");
      return {ok:status===200,status,json:async()=>{throw SyntaxError("not JSON");}};
    }}));
    assert.equal(calls,n);
  }
});
test("diagnostics omit raw errors and stack, preserve only source frame and known reason",()=>{
  const err=new TypeError("Bearer sensitive-token https://host/private");
  err.stack=err.message+"\n    at fn (/private/saby-reviewed-copy.mjs:753:3)\n contacts";
  err.code="noisy-sensitive-code";
  assert.deepEqual(copyError(err),{type:"TypeError",reason:"UNCLASSIFIED",frame:"saby-reviewed-copy.mjs:753"});
  assert.equal(copyError(Error("COPY_BUSY")).reason,"COPY_BUSY");
  assert.equal(copyError(Error("Reference XLSX template missing: /secret")).reason,"MISSING_TEMPLATE");
  assert.equal(copyError(Object.assign(Error("COPY_LOCAL_API"),{http:401})).http,401);
});
test("only missing shell permits launching the installed full Chromium without account secrets",async()=>{
  const options=[],notices=[];
  const chromium={launch:async o=>{
    options.push(o);
    if(!o.channel)throw Error("browserType.launch: Executable doesn't exist at /private/bin");
    return "ready";
  }};
  const env={PATH:"test",HOME:"home",SABY_LOGIN:"hidden",API_ACCESS_TOKEN:"hidden"};
  assert.equal(await launchReviewBrowser(chromium,env,x=>notices.push(x)),"ready");
  assert.equal(options.length,2);assert.equal(options[1].channel,"chromium");
  assert.equal(notices[0].reason,"MISSING_BROWSER");
  for(const option of options){
    assert.equal(option.headless,true);assert.deepEqual(option.env,{PATH:"test",HOME:"home"});
  }
  let tries=0;
  await assert.rejects(launchReviewBrowser({launch:async()=>{tries++;throw Error("denied");}},env),/denied/);
  assert.equal(tries,1);
});
test("after a late stop, a fresh process rechecks the owner and fields without another public read",async t=>{
  const x=setup(t),options={dir:x.d,scope:{job:"A",ledger:"1"},token:"secret",now:x.now};
  let checks=0;
  await assert.rejects(makeCopy({...x,cache:profileProgress(options),check:async()=>{
    if(++checks===2)throw Error("queue changed");
  }}),/queue changed/);
  assert.equal(x.source.direct_buyers[0].Численность,"");
  const next=await makeCopy({...x,cache:profileProgress({...options,now:()=>date+60000})});
  assert.equal(next.summary.reused,1);assert.deepEqual(x.calls,[inn]);
  assert.equal(next.summary.changed_rows,1);assert.equal(next.summary.new_orders,0);
  assert.equal(next.reviews[0].proof.observed_at,new Date(date).toISOString());
  await assert.rejects(makeCopy({...x,cache:profileProgress(options),check:async()=>{throw Error("busy");}}),/busy/);
  assert.deepEqual(x.calls,[inn]);
});
test("confirmed pairs are private, time-limited and scoped to the exact job, catalog, owner and token",t=>{
  const x=setup(t),target=x.targets[0],options={dir:x.d,scope:"ledger",token:"test-key",now:x.now};
  const cache=profileProgress(options);
  cache.save(target,"hash",{...record,diagnostic:{raw:"sensitive"},email});
  const filename=path.join(x.d,fs.readdirSync(x.d).find(n=>n.startsWith(".profiles-")));
  assert.equal(fs.statSync(filename).mode&0o777,0o600);
  const bytes=fs.readFileSync(filename,"utf8");
  for(const secret of ["test-key","sensitive",email])assert.ok(!bytes.includes(secret));
  for(const diff of [{scope:"other"},{token:"rotated"},{now:()=>date+86400000},{now:()=>date-1}]){
    assert.equal(profileProgress({...options,...diff}).load(target,"hash"),null);
  }
  assert.equal(cache.load({...target,kpp:"770101999"},"hash"),null);
  assert.equal(cache.load(target,"alternate"),null);
  assert.equal(cache.load(target,"hash").official_name,full);
  fs.writeFileSync(filename,bytes.replace(full,"wrong"));
  assert.throws(()=>profileProgress(options),/PROGRESS_INTEGRITY/);
  fs.unlinkSync(filename);fs.symlinkSync(path.join(x.d,"db.sqlite"),filename);
  assert.throws(()=>profileProgress(options),/PROGRESS_FILE/);
});
test("unavailable pages, denial and mismatched registration never become reusable evidence",async t=>{
  const x=setup(t),opt={dir:x.d,scope:"ledger",token:"test-key",now:x.now};
  for(const input of [{status:"review",reason:"public_page_unavailable"},
    {status:"review",reason:"http_status_not_ok",diagnostic:{http_status:429}},
    {...record,official_kpp:"770101002"},{...record,public_short_name:"ООО Другое"}]){
    const c=await makeCopy({...x,cache:profileProgress(opt),read:async()=>input});
    assert.deepEqual(c.output,x.source);assert.equal(c.summary.reused,0);
    if(input.diagnostic)assert.equal(c.summary.checked.stop,"access_limited");
  }
  assert.ok(!fs.readdirSync(x.d).some(n=>n.startsWith(".profiles-")));
});
