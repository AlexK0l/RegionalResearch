import test from "node:test";
import assert from "node:assert/strict";
import {createSabySettledZeroWatch,classifySabySearchZeroState} from "../src/sabySearchState.js";
const before={inputExact:false,spinnerVisible:true,serviceError:false,explicitEmpty:false};
const state={...before,inputExact:true};
const traffic={exact_inn_async_requests:2,exact_inn_successful_responses:2,
  exact_inn_ws_frames:0,first_party_async_requests:25,async_responses:25,
  failed_requests:0,http_401:0,http_403:0,http_429:0,http_5xx:0};
const base={before,state,traffic,selection:{reason:"not_found",observed:0,row:null},settled:true,onListRoute:true};
const probe=(watch,t,extra={})=>watch.observe({...base,at:100000+t,elapsedMs:t,...extra});
test("isolated settled zero exits only after a stable idle window, still classified uncertain",()=>{
  const watch=createSabySettledZeroWatch();
  assert.equal(probe(watch,6000),false);
  assert.equal(probe(watch,7000),false);
  assert.equal(probe(watch,8500),false);
  assert.equal(probe(watch,10000),true);
  assert.equal(classifySabySearchZeroState(state,state,{beforeSearch:before}),"uncertain");
});
test("candidate, changed query, service error, pending traffic and missing transport cannot shorten search",()=>{
  const changes=[
    {selection:{reason:"strict_name",observed:1,row:{}}},
    {settled:false},{onListRoute:false},{before:{...before,spinnerVisible:false}},
    {state:{...state,inputExact:false}},{state:{...state,explicitEmpty:true}},
    {state:{...state,serviceError:true}},{traffic:{...traffic,http_429:1}},
    {traffic:{...traffic,exact_inn_ws_frames:1}},{traffic:{...traffic,exact_inn_async_requests:0,exact_inn_successful_responses:0}}
  ];
  for(const change of changes){
    const w=createSabySettledZeroWatch();probe(w,7000);probe(w,8500);
    assert.equal(probe(w,10000,change),false);
    assert.equal(probe(w,11000),false);
  }
});
test("new traffic or stale gap restarts the grace window instead of reusing stale evidence",()=>{
  const w=createSabySettledZeroWatch();
  probe(w,7000);probe(w,8500);
  const updated={traffic:{...traffic,first_party_async_requests:26,async_responses:26}};
  assert.equal(probe(w,10000,updated),false);
  assert.equal(probe(w,11300,updated),false);
  assert.equal(probe(w,12600,updated),true);
  w.reset();probe(w,7000);probe(w,8500);
  assert.equal(probe(w,12000),false);
});
