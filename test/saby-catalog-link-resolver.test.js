import test from "node:test";
import assert from "node:assert/strict";
import {safeSabyObservedAnchorUrl,selectSabyStableObservedLink,resolveSabyDetailFromCatalog} from "../src/sabyCatalogLinkResolver.js";
import {SABY_CATALOG_URL,openSabyCatalog,rememberSabyResolvedCatalog} from "../src/sabyCatalogNavigation.js";
const inn="7707083893",name="ООО Альфа",route="https://profile.saby.ru/page/contractor-info?id=11111111-1111-4111-8111-111111111111";
const row={text:name+"\nИНН "+inn,rect:{x:10,y:20,w:400,h:60}};
const sample={href:route,label:name,stamp:123456};
const state={inputExact:true,explicitEmpty:false,serviceError:false,spinnerVisible:false};
const args={inn,name,selection:"exact_name",original:row,fresh:row,first:sample,last:sample,firstState:state,lastState:state,settled:true};
test("explicit observed canonical result link requires fresh stable exact-name/query proof",()=>{
  assert.deepEqual(selectSabyStableObservedLink(args),{route,stamp:sample.stamp});
  const actual="https://profile.saby.ru/page/contractor-info?anchor=about&tab=all&page=public&local=false&id=11111111-1111-4111-8111-111111111111";
  assert.equal(safeSabyObservedAnchorUrl(actual),actual);
  assert.equal(safeSabyObservedAnchorUrl(actual.replace("anchor=about","anchor=fleet")),null);
  assert.equal(safeSabyObservedAnchorUrl(actual.replace("local=false","local=true")),null);
  for(const x of [{settled:false},{selection:"ambiguous"},{last:{...sample,stamp:234}},
    {last:{...sample,href:route+"&v=1"}},{first:{...sample,label:"ООО Бета"}},
    {lastState:{...state,inputExact:false}},{lastState:{...state,spinnerVisible:true}},
    {fresh:{...row,text:"ООО Бета"}},{fresh:{...row,rect:{...row.rect,x:900}}}]){
    assert.equal(selectSabyStableObservedLink({...args,...x}),null);
  }
  for(const url of [route+"&v=1",route+"&id=22222222-2222-4222-8222-222222222222",
    route+"&tab=contacts",route+"#fleet",route.replace("profile.saby.ru","example.test"),"javascript:void(0)"]){
    assert.equal(safeSabyObservedAnchorUrl(url),null);
  }
});
test("positive settled catalog can stay mounted for exactly one different query",async()=>{
  let current=SABY_CATALOG_URL,stamp=sample.stamp,cold=0;
  const p={url:()=>current,evaluate:async()=>stamp,goto:async u=>{current=u;cold++;}};
  const options={inn,proof:{route,stamp},beforeSearch:{...state,inputExact:false},first:state,last:state,isSettled:()=>true};
  assert.equal(await rememberSabyResolvedCatalog(p,options),true);
  const x=await openSabyCatalog(p,{reuse:true,inn:"7702070139",readSearchState:async()=>state});
  assert.equal(x.mountedReuse,true);assert.equal(cold,0);
  assert.equal((await openSabyCatalog(p,{reuse:true,inn:"7702070139"})).historyHit,false);assert.equal(cold,1);
  assert.equal(await rememberSabyResolvedCatalog(p,{...options,isSettled:()=>false}),false);
  stamp++;
  assert.equal(await rememberSabyResolvedCatalog(p,options),false);
});
function fixture(selected,result){
  const calls=[],catalog={bringToFront:async()=>calls.push("catalog_focus")},detail={bringToFront:async()=>calls.push("detail_focus")};
  return {calls,opts:{catalog,detail,inn,name,
    resolveCatalog:async p=>{assert.equal(p,catalog);calls.push("search");return selected;},
    openDetail:async url=>{assert.equal(url,route);calls.push("fresh_owner");return result;},
    retire:async reason=>calls.push("retire:"+reason)}};
}
test("catalog and detail are sequential; observed link does not itself become owner proof",async()=>{
  const result={identity:{verified:true,inn,name},verifiedRoute:route};
  const h=fixture({observedCandidateRoute:route},result);
  assert.equal(await resolveSabyDetailFromCatalog(h.opts),result);
  assert.deepEqual(h.calls,["catalog_focus","search","detail_focus","fresh_owner"]);
  const bad=fixture({observedCandidateRoute:route},null);
  assert.equal(await resolveSabyDetailFromCatalog(bad.opts),null);
  assert.deepEqual(bad.calls,["catalog_focus","search","detail_focus","fresh_owner","retire:destination_not_verified"]);
});
test("no observed anchor retires catalog, reopens positively verified ordinary-click route once",async()=>{
  const result={identity:{verified:true,inn,name},verifiedRoute:route};
  const h=fixture(result,result);
  assert.equal(await resolveSabyDetailFromCatalog(h.opts),result);
  assert.deepEqual(h.calls,["catalog_focus","search","detail_focus","retire:link_unavailable","fresh_owner"]);
  const wrong=fixture({...result,identity:{...result.identity,inn:"7702070139"}},result);
  assert.equal(await resolveSabyDetailFromCatalog(wrong.opts),null);
  assert.ok(!wrong.calls.includes("fresh_owner"));
});
