import test from "node:test";
import assert from "node:assert/strict";
import {runSabyInnRecoveryStage} from "../src/sabyInnRecoveryStage.js";
import {runCheckpointedSabyStage12} from "../src/sabyCheckpointIntegration.js";
const env={SABY_STAGE12_ENABLED:"true",SABY_INN_RECOVERY_ENABLED:"true",
  SABY_DELAY_MS:"250",SABY_MAX_COMPANIES:"0",SABY_FAST_PASS_ENABLED:"true",
  GIRBO_STAGE_ENABLED:"false"};
const makeResult=()=>({direct_buyers:[{
  __canonical_id:"k1","ИНН":"","Организация":"АО Пример","Город/район":"Кировск",
  "Телефон":"","Выручка последнего подтвержденного года":"","Численность":"",
  __evidence:{notes:[],source_urls:[]}
}],intermediaries:[],leasing:[],statistics:[]});
const region="Ленинградская область";
const never=()=>assert.fail("must not launch an unapproved browser");
test("disabled auxiliary clients cannot expand an empty Saby queue or overwrite historical facts",async()=>{
  const result=makeResult(),record={source:"historical",value:123};
  result.direct_buyers[0].__evidence.girbo_finance_backfill=structuredClone(record);
  const flags={...env,GIRBO_STAGE_ENABLED:"true",SABY_STAGE12_GIRBO_NAMES_ENABLED:"true"};
  let calls=0;
  const trap=()=>{calls++;throw Error("no lookup");};
  assert.equal(await runSabyInnRecoveryStage({result,region,env:flags,lookupRunner:trap}),null);
  const out=await runCheckpointedSabyStage12({result,region,env:flags,contactFirst:true,
    innRecoveryLookupRunner:trap,girboLookupFactory:trap,sessionRunner:trap,acquireSabyBrowser:trap});
  assert.equal(calls,0);
  assert.equal(out.stats.fleetCoverage.invalid,1);
  assert.equal(result.direct_buyers[0].ИНН,"");
  assert.deepEqual(result.direct_buyers[0].__evidence.girbo_finance_backfill,record);
});
test("old active Saby cursor is not expanded with registry recovery",async()=>{
  const result=makeResult();
  const out=await runCheckpointedSabyStage12({result,region,env,contactFirst:true,
    passState:{version:1,planned_inns:[],attempted:[],phase_index:2},
    innRecoveryLookupRunner:never,sessionRunner:never,acquireSabyBrowser:never});
  assert.equal(out.passState.fleet_scope,"direct_buyers_v1");
  assert.equal(out.stats.fleetCoverage.invalid,1);
});
