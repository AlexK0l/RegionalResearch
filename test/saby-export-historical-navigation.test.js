import test from "node:test";
import assert from "node:assert/strict";
import {createSabyHistoricalNavigationIndex,validateSabyHistoricalNavigationPlan,
  withSabyHistoricalNavigationHint} from "../src/sabyHistoricalNavigation.js";
const inn="7707083893",name="ООО Альфа",kpp="770101001",at="2026-11-28T10:00:00Z";
const url="https://profile.saby.ru/page/contractor-info?id=12345678-1234-1234-1234-123456789012";
const target={"ИНН":inn,"Организация":name,"Телефон":""};
const saved=(patch={})=>({...target,__evidence:{saby:{inn,kpp,source_url:url,verified_at:at,
  collection:{contacts:"collected"},phones:["79211112233"],...patch}}});
const result=rows=>({direct_buyers:rows,intermediaries:[],leasing:[]});
test("historical navigation transfers only safe route and original verification time",()=>{
  const idx=createSabyHistoricalNavigationIndex();
  idx.addResult(result([saved()]));
  const plan=idx.plan([{row:target}]);
  assert.equal(plan.summary.reusable,1);
  validateSabyHistoricalNavigationPlan(plan,[{row:target}]);
  const copy=withSabyHistoricalNavigationHint(target,plan.hints[0]);
  assert.deepEqual(copy.__evidence.saby_navigation_hint,{inn,name,source_url:url,verified_at:at,kpp});
  assert.equal(copy.__evidence.saby,undefined);assert.equal(copy["Телефон"],"");
  assert.equal(target.__evidence,undefined);
});
test("conflicting historical KPP or card UUID blocks reuse independent of source order",()=>{
  for(const other of [{kpp:"770102001"},{source_url:url.replace("123456789012","123456789013")}]){
    const idx=createSabyHistoricalNavigationIndex();idx.addResult(result([saved(other)]));idx.addResult(result([saved()]));
    const plan=idx.plan([{row:target}]);
    assert.equal(plan.summary.reusable,0);assert.equal(plan.summary.blocked,1);
  }
});
test("existing verified route is not overwritten, and absent historical KPP is not guessed",()=>{
  const idx=createSabyHistoricalNavigationIndex();idx.addResult(result([saved({kpp:""})]));
  assert.equal(idx.plan([{row:target}]).hints.length,0);
  idx.addResult(result([saved()]));
  assert.equal(idx.plan([{row:saved()}]).summary.existing_hints,1);
  const mismatch={...target,__evidence:{saby:{inn,kpp:"770102001"}}};
  assert.equal(idx.plan([{row:mismatch}]).summary.blocked,1);
});
