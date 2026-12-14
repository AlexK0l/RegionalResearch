import test from "node:test";
import assert from "node:assert/strict";
import {projectSabyOfflineRegion} from "../src/sabyOfflineRegionalProjection.js";
const inn="7707083893";
const row={"ИНН":inn,"Организация":"ООО Альфа","Телефон":"","Численность":10,"Выручка последнего подтвержденного года":1};
const original={direct_buyers:[row],intermediaries:[],leasing:[],statistics:[]};
const cursor={version:1,strategy:"full_card_v3",fleet_scope:"all_commercial_v1",fleet_categories:"all_vehicle_categories_v1",
  planned_inns:[inn],attempted:["full:"+inn,"retry:"+inn],phase_index:2,full_card_attempts:{
    ["full:"+inn]:{contacts:true,financials:true,trucks:true},["retry:"+inn]:{contacts:true,financials:true,trucks:true}}};
test("read-only projection includes exhausted attempts without reopening the cursor",async()=>{
  const start=structuredClone(original),state=structuredClone(cursor),registry={resolve:()=>({status:"missing"})};
  const p=await projectSabyOfflineRegion({original,cursor,registry,candidateRows:()=>[]});
  assert.equal(p.baseline.eligible,1);assert.equal(p.rows.length,1);
  assert.equal(p.rows[0].full_attempted,true);assert.equal(p.rows[0].retry_attempted,true);
  assert.deepEqual(p.delta,{unresolved:0,phones:0,emails:0,revenue:0,employees:0,fleet:0});
  assert.equal(p.new_saves,0);assert.equal(p.browser_visits,0);
  assert.deepEqual(original,start);assert.deepEqual(cursor,state);
});
