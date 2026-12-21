import test from "node:test";
import assert from "node:assert/strict";
import {coldTiming,fields,summarizeTiming,fullExcelTiming} from "../scripts/saby-cold-timing.mjs";
const log=xs=>xs.map(e=>JSON.stringify(e)).join("\n");
function visit(row,base,{pass="full",early=false,review=false,silent=false,rejected=false}={}){
  const ev=(dt,event,rest)=>({at:base+dt,event,row,pass,...rest});
  const st=(dt,stage,rest)=>ev(dt,"SABY_STAGE12_XLSX",{stage,...rest});
  const step=(dt,operation)=>st(dt,"stage12_owner_step",{operation,elapsed_ms:1000});
  const commit=dt=>ev(dt,"SABY_SECTION_TIMING",{checkpoint_ms:2,visit_ms:9999});
  return [ev(0,"begin",{operation:"prepare"}),st(5,"catalog_ready"),st(7,"inn_submitted"),
    ...(silent?[st(9,"query_result"),st(10,"silent_query_recovery"),st(12,"inn_submitted")]:[]),
    st(14,"query_result"),st(15,"result_selected"),ev(20,"owner_check"),
    ...(review?[ev(21,"name_evidence",{reason:"no_requisite_block"}),st(22,"lookup_complete"),
      step(23,"prepare"),ev(24,"SABY_SECTION_REVIEW"),commit(26)]:[
      st(23,"lookup_complete"),st(25,"open_verified"),step(30,"prepare"),st(35,"save_click_start"),
      step(38,"submit"),st(46,"save_to_ready",{elapsed_ms:999}),st(49,"download"),
      st(50,rejected?"stage12_export_rejected":"stage12_export_parsed"),step(51,"finish"),
      ...(early?[commit(54),st(55,"stage12_parsed_delivered")]:[]),
      ev(56,"begin",{operation:"release"}),step(60,"release"),
      ...(!early?[step(69,"repair"),commit(72)]:[])
    ])];
}
test("exclusive partitions use wall time, never cumulative elapsed or nested checkpoint times",()=>{
  const report=coldTiming(log([...visit(1,100),...visit(2,180,{review:true}),...visit(3,210).slice(0,4)]));
  const [a,b]=report.visits;
  assert.equal(report.incomplete,1);
  assert.deepEqual(fields.map(k=>a[k]),[5,10,10,10,11,3,2,9,9,3]);
  assert.equal(a.visit,72);assert.equal(a.gap,8);assert.equal(b.gap,4);
  assert.equal(b.kind,"review");assert.equal(b.reason,"no_requisite_block");
  assert.equal(b.query,10);assert.equal(b.owner,7);
  for(const r of report.visits)assert.equal(fields.reduce((n,k)=>n+r[k],0),r.visit);
  assert.equal(summarizeTiming(report.visits).visit.median_ms,49);
});
test("rotation is a distinct gap, a committed workbook can still have later cleanup",()=>{
  const {visits:[a,b]}=coldTiming(log([...visit(25,0,{early:true}),{event:"SABY_BROWSER_ROTATED",at:62},
    {event:"session",at:63},...visit(26,100,{rejected:true})]));
  assert.equal(a.visit,60);assert.equal(a.release,4);assert.equal(a.other,5);
  assert.equal(a.gap,40);assert.ok(a.rotation);assert.equal(b.kind,"rejected");assert.equal(b.gap,null);
  assert.equal(b.supplement,9);
});
test("read-only search recovery counts once and keeps the first submit boundary",()=>{
  const {orders,visits:[v]}=coldTiming(log(visit(7,100,{silent:true})));
  assert.equal(orders,1);assert.ok(v.recovered);assert.equal(v.input,2);assert.equal(v.result,8);
});
test("never bridge a restart, broken capture, a pass change or malformed order",()=>{
  const v=visit(1,0),w=visit(2,105,{pass:"retry"});
  assert.equal(coldTiming(log([...v,...w])).visits[0].gap,null);
  assert.equal(coldTiming(log([...v,{event:"session",at:75},...visit(2,7000)])).visits[0].gap,null);
  for(const f of [v.filter(e=>e.stage!=="download"),v.map((e,i)=>i===1?{...e,at:400}:e),
    v.map((e,i)=>i===3?{...e,row:2}:e)]){
    assert.equal(coldTiming(log(f)).visits.length,0);
  }
  const r=coldTiming(log(v.slice(0,4))+"\n{\"broken\":\n"+log(w));
  assert.equal(r.incomplete,1);assert.equal(r.unreadable,1);assert.equal(r.visits.length,1);
});
test("repeated Save is visible even across attempts, sensitive fields do not pass through",()=>{
  const v=visit(5,0);
  Object.assign(v[1],{navigation_ms:2,history_hit:false,secret_ms:888,login:"HIDDEN"});
  v.splice(-2,0,{at:63,event:"supplement_timing",row:5,financials_ms:4,inn:"HIDDEN",text:"HIDDEN"});
  const out=coldTiming(log([...v,...visit(5,90,{pass:"retry"})]));
  assert.equal(out.orders,2);assert.equal(out.repeated,1);
  assert.deepEqual(out.visits[0].detail,{navigation_ms:2,history_hit:false,financials_ms:4});
  assert.doesNotMatch(JSON.stringify(out),/HIDDEN|secret_ms/);
});
test("an early checkpoint without the later release must not enter the averages",()=>{
  const short=visit(1,0,{early:true}).slice(0,-1);
  const out=coldTiming(log(short));
  assert.equal(out.orders,1);
  assert.equal(out.incomplete,1);
  assert.equal(out.visits.length,0);
  assert.deepEqual(summarizeTiming(out.visits),{});
});

test("continuation compares only complete full Excel visits and keeps missing measurements distinct from zero",()=>{
  const a=visit(111,0);
  a.find(e=>e.stage==="query_result").exact_dispatch_observed=true;
  a.find(e=>e.stage==="catalog_ready").history_hit=false;
  const report=fullExcelTiming(log([...a,...visit(112,200,{review:true}),...visit(113,400,{rejected:true}),
    ...visit(110,600,{pass:"retry"}),...visit(114,800).slice(0,5)]));
  assert.equal(report.complete,2);
  assert.equal(report.parsed,1);
  assert.equal(report.partial_visits,1);
  assert.deepEqual(report.dispatch,{yes:1,observed:1});
  assert.deepEqual(report.list_reuse,{yes:0,observed:1});
  assert.deepEqual(report.response,{yes:0,observed:0});
  assert.equal(report.finance_mean_ms,null);
  assert.equal(report.mean_ms.dialog,10);
  assert.equal(report.mean_ms.gap,undefined);
  assert.equal(report.mean_ms.checkpoint,undefined);
});
test("dispatch timing follows the selected grid after a delayed response or an explicit widening",()=>{
  const events=visit(7,0,{silent:true});
  for(const e of events)if(e.stage==="query_result")Object.assign(e,{exact_dispatch_observed:false,exact_response_settled:false});
  events.splice(events.findIndex(e=>e.stage==="result_selected"),0,{at:15,event:"SABY_INDIVIDUAL_LOOKUP",
    stage:"query_proof",row:7,pass:"full",exact_dispatch_observed:true,exact_response_settled:true});
  const summary=fullExcelTiming(log(events));
  assert.deepEqual(summary.dispatch,{yes:1,observed:1});
  assert.deepEqual(summary.response,{yes:1,observed:1});
});

test("a natural navigation is distinct from a hard reload and a reused document",()=>{
 const a=visit(111,0),b=visit(112,200),c=visit(113,400);
 Object.assign(a.find(e=>e.stage==="catalog_ready"),{document_reused:true,companies_link:true,forced_reload:false});
 Object.assign(b.find(e=>e.stage==="catalog_ready"),{document_reused:false,companies_link:true,forced_reload:false});
 Object.assign(c.find(e=>e.stage==="catalog_ready"),{document_reused:false,companies_link:false,forced_reload:true});
 const report=fullExcelTiming(log([...a,...b,...c,...visit(114,600)]));
 assert.deepEqual(report.document_reuse,{yes:1,observed:3});
 assert.deepEqual(report.forced_reload,{yes:1,observed:3});
 assert.deepEqual(report.companies_link,{yes:2,observed:3});
});
