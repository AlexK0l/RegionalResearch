import test from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {CATALOG} from "../src/sabyBulkCatalogUi.js";
import {DIRECT_CATALOG_INPUT,inspectDirectSabyCatalogDOM,liveDirectInput} from "../src/sabyDirectSearchCatalog.js";
import {inspectCollisionRows} from "../src/sabyMarkCollisions.js";
import {observeSabySearchTransport} from "../src/sabySearchTransport.js";
import {auditSearch,titleEvidence,namePattern} from "../scripts/saby-collision-search.mjs";

const inn="0275009544",previous="1000002634",target={inn,position:23};
const timedOut=()=>Object.assign(Error(inn+" secret"),{name:"TimeoutError"});

// Use the actual search submitter, transport and recovery gates. No page
// keyboard, navigation, export, mark or generic button exists in this model.
function fixture(mode){
  const first=["overlay","permanent","late_enter","uncertain","absent","delay","ambiguous"].includes(mode);
  const old=first?"":previous;
  const before={documentStamp:42,visibleRows:40,listEntry:"current",gridStamp:"grid",
    rawChips:1,restrictions:[],defaults:["status"],busy:false,filterVisible:true,innCells:40};
  const page=new EventEmitter(),events=[],steps=[];
  let active=CATALOG,query=old,focused=false,finds=0,pins=0,waits=0;
  function send(status=200,exact=true){
    const r={url:()=>CATALOG,resourceType:()=>"xhr",postData:()=>exact?inn:"other"};
    page.emit("request",r);
    if(status){
      page.emit("response",{request:()=>r,status:()=>status});
      page.emit("requestfinished",r);
    }
  }
  function handle(n){
    return {
      async evaluate(fn,arg){
        assert.equal(fn,liveDirectInput);
        if(!arg.inspect)return !(mode==="remount_pin"&&n===1);
        if(mode==="foreign")return {focused:false,value:"other"};
        if(mode==="popup")return {reason:"popup"};
        if(mode==="detached"&&query===inn&&n===1)return {reason:"detached"};
        return {focused,value:query===inn?"exact":query?"previous":"empty"};
      },
      async click(opts){
        if(opts.trial){
          steps.push("trial");
          if((mode==="overlay"&&n===1)||mode==="permanent")throw timedOut();
          return;
        }
        steps.push("click");focused=true;
      },
      async fill(value){
        assert.equal(value,inn);steps.push("fill");query=inn;
        if(mode==="send_on_fill")send();
        if(n===1&&["restore","scope","grid","panel","late","pending","late_guard","block","route"].includes(mode)){
          query=old;
          if(mode==="pending")send(0,false);
          if(mode==="block")send(429,false);
        }
      },
      async press(key){
        assert.equal(key,"Enter");steps.push("press");
        if(["late_enter","uncertain"].includes(mode))throw timedOut();
        if(mode==="send_timeout"){send();throw timedOut();}
        send(mode==="failed_http"?403:200);
      },
      async dispose(){}
    };
  }
  const input={filter:()=>input,async count(){
    finds++;
    if(mode==="absent"||mode==="delay"&&finds<3)return 0;
    return mode==="ambiguous"?2:1;
  },async elementHandle(){return handle(++pins);}};
  page.url=()=>active;
  page.locator=q=>{assert.equal(q,DIRECT_CATALOG_INPUT);return input;};
  page.evaluate=async fn=>{
    if(fn===inspectDirectSabyCatalogDOM){
      return {...before,gridStamp:mode==="grid"?"replaced":"grid",rawChips:mode==="scope"?2:1,
        inputExact:query===inn,inputEmpty:!query,inputRestored:query===previous};
    }
    assert.equal(fn,inspectCollisionRows);
    if(mode==="late_guard")send();
    return {doc:42,visible:40,blocked:mode==="panel"};
  };
  const tx=observeSabySearchTransport(page,inn,{armed:false});
  const run=async()=>{
    try{
      const r=await auditSearch({page,tx,target,previous:old,before,guard:async()=>{},
        report:(key,data)=>events.push({key,data}),wait:async()=>{
          waits++;
          if(mode==="route")active=CATALOG+"#wrong";
          if(mode==="late"&&waits===1||mode==="late_enter"&&waits===3)send();
        }});
      return {...r,observed:r.diagnostics()};
    }finally{
      tx.stop();
      assert.doesNotMatch(JSON.stringify(events),/secret|0275009544|1000002634|https:|Тестовый/);
    }
  };
  return {run,steps,events,times:what=>steps.filter(x=>x===what).length};
}

for(const mode of ["delay","overlay","remount_pin","restore","detached","send_on_fill","send_timeout","late","late_guard","late_enter"]){
  test(mode+" retains one observer and never repeats a dispatched search",async()=>{
    const f=fixture(mode);
    const r=await f.run();
    assert.equal(r.observed.transport,"http_complete");
    assert.equal(f.times("fill"),mode==="restore"?2:1);
    assert.equal(f.times("press"),["send_on_fill","late","late_guard"].includes(mode)?0:1);
    if(mode==="overlay"){
      assert.equal(f.times("trial"),2);
      assert.equal(f.events[0].data.checks[0].reason,"not_actionable");
    }
    if(mode==="late_enter")assert.equal(r.late,true);
  });
}
for(const [mode,code,step,reason] of [
  ["absent","SEARCH_FIND_FIELD_MISSING","find","field_missing"],
  ["ambiguous","SEARCH_FIND_MULTIPLE_SEARCH_FIELDS","find","multiple_search_fields"],
  ["foreign","SEARCH_ACTIVATE_OTHER_VALUE","activate","other_value"],
  ["popup","SEARCH_ACTIVATE_POPUP","activate","popup"],
  ["permanent","SEARCH_ACTIVATE_ACTION_TIMEOUT","activate","action_timeout"],
  ["uncertain","SEARCH_PRESS_PRESS_UNCERTAIN","press","press_uncertain"],
  ["scope","SEARCH_RECHECK_RETRY_SCOPE_CHANGED","recheck","retry_scope_changed"],
  ["grid","SEARCH_RECHECK_RETRY_SCOPE_CHANGED","recheck","retry_scope_changed"],
  ["panel","SEARCH_RECHECK_RETRY_SCOPE_CHANGED","recheck","retry_scope_changed"],
  ["pending","SEARCH_RECHECK_RETRY_SCOPE_CHANGED","recheck","retry_scope_changed"],
  ["route","ROUTE"],["block","HTTP_BLOCK"],["failed_http","HTTP_BLOCK"]
]){
  test(mode+" stops with redacted input evidence and no blind retry",async()=>{
    const f=fixture(mode);
    await assert.rejects(f.run(),new RegExp("SABY_MARK_AUDIT_"+code+"$"));
    assert.ok(f.times("fill")<=1);
    assert.equal(f.times("press"),["uncertain","failed_http"].includes(mode)?1:0);
    const e=f.events.at(-1);
    assert.equal(e.key,"SEARCH");assert.equal(e.data.position,target.position);
    if(step){assert.equal(e.data.stage,step);assert.equal(e.data.reason,reason);}
    if(mode==="pending")assert.equal(e.data.refusal,"network_not_quiet");
    if(mode==="panel")assert.equal(e.data.refusal,"panel_or_render_changed");
    if(mode==="permanent")assert.equal(f.times("trial"),2);
  });
}
const key="00000000-0000-4000-8000-000000000001";
const href="https://profile.saby.ru/page/contractor-info?id="+key;
const t={href,title:"Пример, ООО",caption:"Пример, ООО Москва"};
const row={caption:t.caption,names:[t.title],links:[href],kpps:[],branch:false,head:false,inactive:false};
const inspect=(rows,titles,found=rows.length)=>titleEvidence({route:key},{rows,found,visible:rows.length},titles);
test("bound title count is not evidence that a row is the head",()=>{
  assert.equal(inspect([row],[t]).binding,"prior_title_link");
  assert.equal(inspect([{...row,branch:true}],[t]).binding,"prior_warning");
  assert.equal(inspect([row,row],[t,t]).binding,"repeated_id");
  assert.equal(inspect([row],[t],41).binding,"partial_list");
  assert.doesNotMatch(JSON.stringify(inspect([row],[t])),/Пример|000000|https|verified/);
});
test("no attribution to other controls or untrusted URLs",()=>{
  assert.equal(inspect([row],null).binding,"unreadable");
  for(const entry of [null,{...t,title:"Другая"},{...t,caption:"Другая"},{...t,href:href.replace("saby.ru","example.org")}]){
    assert.equal(inspect([row],[entry]).binding,"no_title_link");
  }
  assert.equal(inspect([{...row,links:[href,href]}],[t]).binding,"no_title_link");
});
test("intersect visible name, branch, owner and scope per row, including when links are absent",()=>{
  const a={...row,links:[]},b={...a,names:["Другая, ООО"]};
  const pattern=(rows,found=rows.length)=>namePattern({...target,name:"ООО Пример",kpp:"620101001"},
    {rows,found,visible:rows.length});
  assert.equal(pattern([a,{...a,branch:true}]),"name_and_other_branches");
  assert.equal(pattern([b,{...a,branch:true}]),"name_with_warning");
  assert.equal(pattern([a,{...a,head:true}]),"name_and_unclassified_peers");
  assert.equal(pattern([a,a]),"repeated_name");
  assert.equal(pattern([a,b],55),"incomplete");
  assert.equal(pattern([a,{...b,kpps:["620101001"]}]),"name_and_unclassified_peers");
  assert.equal(pattern([b,{...a,kpps:["620101001"]}]),"name_and_expected_kpp");
  assert.equal(pattern([b,{...a,kpps:["620102001"]}]),"name_with_warning");
  assert.equal(pattern([b,b]),"no_name_match");
});
test("multiple individual entrepreneurs cannot enter the corporate path",()=>{
  const a={...row,names:["ИП Петров Пётр Петрович"]};
  const ip={inn:"000000000001",name:a.names[0]};
  assert.equal(namePattern(ip,{rows:[a,a],found:2,visible:2}),"repeated_ip_name");
  assert.equal(namePattern(ip,{rows:[row,a],found:2,visible:2}),"one_ip_name");
});
