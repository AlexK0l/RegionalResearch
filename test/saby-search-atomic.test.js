import test from "node:test";
import assert from "node:assert/strict";
import {findSabyCompanySearch,submitSabyCompanySearch,scanSabySearchField} from "../src/sabySearch.js";
test("atomic scan is fresh at submission and bound handle is disposed",async()=>{
  const calls=[];
  const h={asElement:()=>h,dispose:async()=>calls.push("dispose"),
    evaluate:async fn=>fn({tagName:"INPUT",getAttribute:n=>n==="type"?"text":n==="placeholder"?"ИНН":null}),
    fill:async value=>calls.push("fill:"+value),press:async key=>calls.push("press:"+key)};
  const page={evaluate:async(fn,args)=>{assert.equal(fn,scanSabySearchField);calls.push("scan");return {scope:"fallback",index:0,method:"single_visible_input"};},
    locator:()=>({nth:()=>({})}),evaluateHandle:async(fn,args)=>{assert.equal(fn,scanSabySearchField);assert.equal(args.element,true);calls.push("bind");return h;}};
  const r=await submitSabyCompanySearch(page,"7707083893",{isListRoute:()=>true,timeoutMs:0,maxAttempts:1});
  assert.equal(r.ok,true);assert.deepEqual(calls,["scan","bind","fill:7707083893","press:Enter","dispose"]);
});
test("ambiguous atomic candidate is never used for input",async()=>{
  const page={evaluate:async()=>({reason:"multiple_search_fields",visibleEditableCount:2,hintedCount:2}),
    evaluateHandle:async()=>{throw Error("no bind allowed");},locator:()=>{throw Error("no fallback");}};
  const r=await findSabyCompanySearch(page,{timeoutMs:0});
  assert.equal(r.field,null);assert.equal(r.reason,"multiple_search_fields");
});
