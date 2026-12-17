import test from "node:test";
import assert from "node:assert/strict";
import {profilePlan,profileOutcome,inspectProfiles} from "../scripts/saby-profile-audit.mjs";
const inn="7707083893",kpp="770101001",ogrn="1027700132195";
const title="РТ, ООО",full="ООО Регион Тест",short="ООО РТ";
const target={kind:"xlsx",inn,kpp,ogrn,title,source:title};
const record={status:"verified",official_inn:inn,official_kpp:kpp,official_ogrn:ogrn,public_short_name:short,official_name:full};
const input={rows:[{ИНН:inn,Организация:short}],companies:[],tickets:[{state:"fallback",reason:"parse_failed",
  receipt_key:"a".repeat(64),owner:{inn,kpp,name:title}}],registry:{registrationHint:()=>({inn,kpp,ogrn,name:short,payload_hash:"c".repeat(64)})}};
test("no profile query without a unique Saby head record, terminal ticket and known owner",()=>{
  assert.deepEqual(profilePlan(input).plan,[target]);
  assert.deepEqual(profilePlan({...input,registry:{registrationHint:()=>null}}).plan,[]);
  assert.deepEqual(profilePlan({...input,rows:[{...input.rows[0],КПП:"123401001"}]}).plan,[]);
  assert.throws(()=>profilePlan({...input,companies:[inn]}));
  for(const state of ["uncertain","reserved","ready","submitted"])
    assert.throws(()=>profilePlan({...input,tickets:[{...input.tickets[0],state}]}));
});
test("public evidence counts only a stable matching Saby title and all registration keys",()=>{
  assert.equal(profileOutcome(target,record),"distinct_captions");
  for(const v of [{official_inn:"7707083894"},{official_kpp:"770101002"},{official_ogrn:""}, {official_name:"АО Регион Тест"},
    {public_short_name:"ООО Иное"},{official_name:"ООО филиал РТ"}])
    assert.doesNotMatch(profileOutcome(target,{...record,...v}),/_captions?$/);
  assert.equal(profileOutcome(target,{status:"review",reason:"sensitive diagnostic"}),"unavailable");
});
test("stop on challenge, pressure or unavailable pages and never repeat an INN",async()=>{
  const plan=Array.from({length:6},(_,i)=>({...target,inn:String(i)}));
  for(const [expected,reason,code] of [[3,"public_route_untrusted",200],[1,"public_page_challenge",200],[1,"http_status_not_ok",429]]){
    const hits=[];
    const r=await inspectProfiles(plan,{check:async()=>{},wait:async()=>{},read:async x=>{
      hits.push(x.inn);return {status:"review",reason,diagnostic:{http_status:code}};
    }});
    assert.equal(r.checked,expected);assert.equal(r.remaining,6-expected);assert.equal(r.new_orders,0);
    assert.equal(new Set(hits).size,hits.length);
  }
  await assert.rejects(inspectProfiles([target,target],{}),/SCOPE/);
  let reads=0;
  await assert.rejects(inspectProfiles([target],{check:async()=>{throw Error("busy");},read:async()=>reads++}),/busy/);
  assert.equal(reads,0);
});
