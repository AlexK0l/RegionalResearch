import test from "node:test";
import assert from "node:assert/strict";
import {extractSabyPrivateRegistryTriplet,verifySabyPrivateRegistryAlias} from "../src/sabyPublicIdentityFallback.js";
import {recoverSabyExactNameCandidate,eligibleSabyNameRecovery,createSabySettledNameRecoveryGate} from "../src/sabyNameSearchRecovery.js";
import {safeSabyRegisteredNameQuery,submitSabyCompanySearch} from "../src/sabySearch.js";

const inn="7707083893",kpp="770701001",ogrn="1027700132195";
const name="ООО Транспортные системы",short="ТС, ООО";
const detail="https://profile.saby.ru/page/contractor-info?id=964bc800-1cfc-11e0-a3db-00732e102283";
const list="https://profile.saby.ru/page/company-list-prof";
const requisites=["Реквизиты","О компании","ИНН",inn,"КПП",kpp,"ОГРН",ogrn,"Контакты"].join("\n");
test("private independent alias requires three labelled identifiers from one own scope",()=>{
  assert.deepEqual(extractSabyPrivateRegistryTriplet(requisites,inn,kpp),{inn,kpp,ogrn});
  for(const text of [
    requisites.replace("ОГРН\n","Адрес\n"),
    requisites.replace("КПП\n","КПП\n123456789\nКПП\n"),
    requisites.replace("ОГРН\n","Контакты\nОГРН\n"),
    requisites+"\nРеквизиты\nИНН\n7700000001",
    requisites+"\nРеквизиты\nИНН\n"+inn+"\nКПП\n"+kpp+"\nОГРН\n1027700132196"
  ])assert.equal(extractSabyPrivateRegistryTriplet(text,inn,kpp),null);
});
test("private independent alias requires stable exact owner before and after independent full/short proof",async()=>{
  for(const mode of ["ok","unstable","missing_ogrn","wrong_selected","wrong_registry_id",
    "wrong_short","wrong_full","route_changed","owner_changed","transport_vbr","contradiction"]){
    let route=detail,reads=0,primary=0,fallback=0;
    const good={status:"verified",inn,kpp,ogrn,official_full_name:name,official_short_name:short};
    const out=await verifySabyPrivateRegistryAlias({url:()=>route},{
      inn,kpp,name,selectedSearchTitle:mode==="wrong_selected"?"ООО Бета":short,originalUrl:detail,
      readOwner:async()=>{
        reads++;
        return {title:(mode==="unstable"&&reads===2||mode==="owner_changed"&&reads===3)?"ООО Бета":short,
          text:mode==="missing_ogrn"?requisites.replace("ОГРН\n","Адрес\n"):requisites};
      },
      verifyIndependent:async(_page,q)=>{
        primary++;assert.equal(q.expectedOgrn,ogrn);assert.equal(q.expectedInn,inn);assert.equal(q.expectedKpp,kpp);
        if(mode==="route_changed")route=detail.replace("964bc800","264bc800");
        if(mode==="transport_vbr")return {status:"review",reason:"independent_registry_navigation_failed"};
        if(mode==="contradiction")return {status:"review",reason:"independent_registry_identifier_mismatch"};
        return {...good,...(mode==="wrong_registry_id"?{ogrn:"1027700132196"}:{}),
          ...(mode==="wrong_short"?{official_short_name:"ООО Бета"}:{}),
          ...(mode==="wrong_full"?{official_full_name:"ООО Бета"}:{})};
      },
      verifyVbr:async()=>{fallback++;return good;},wait:async()=>{}
    });
    assert.equal(out.ok,["ok","transport_vbr"].includes(mode),mode);
    assert.equal(fallback,mode==="transport_vbr"?1:0,mode);
    assert.equal(primary,["unstable","missing_ogrn","wrong_selected"].includes(mode)?0:1,mode);
  }
});
const rect={x:100,y:180,w:360,h:70};
const foreign=[{text:"ООО Бета\nИНН "+inn+"\n7700000001",rect}];
const good=[{text:name+"\nИНН "+inn,rect}];
const selection={reason:"no_unambiguous_head",observed:1,primaryCandidates:0,branches:0};
test("alternate name query is an explicit safe action, not the default INN validation",async()=>{
  assert.equal(safeSabyRegisteredNameQuery(name),name);
  for(const v of ["123","https://example.org","x@y.org","ООО\nАльфа","<script>"])assert.equal(safeSabyRegisteredNameQuery(v),null);
  const actions=[];
  const opts={isListRoute:()=>true,findSearch:async()=>({method:"fixture",field:{
    fill:async v=>actions.push(v),press:async v=>actions.push(v)
  }})};
  assert.equal((await submitSabyCompanySearch({},name,opts)).ok,false);
  assert.deepEqual(actions,[]);
  assert.equal((await submitSabyCompanySearch({},name,{...opts,registeredNameQuery:true})).ok,true);
  assert.deepEqual(actions,[name,"Enter"]);
});
test("settled foreign-only results may recover a fresh strict name candidate; no branch, ambiguity or stale query",async()=>{
  for(const mode of ["ok","foreign","wrong_name","ambiguous","stale","wrong_route","not_settled","branch","truncated"]){
    let submitted=false,calls=0,time=0,route=list;
    const actual={...selection,...(mode==="branch"?{branches:1}:{}),...(mode==="truncated"?{rawCapped:true}:{})};
    const out=await recoverSabyExactNameCandidate({url:()=>route},{
      inn,name,selection:actual,settled:mode!=="not_settled",
      readRows:async()=>!submitted||mode==="foreign"?foreign:
        mode==="wrong_name"?[{text:"ООО Бета\nИНН "+inn,rect}]:
        mode==="ambiguous"?[...good,{text:name+"\nИНН "+inn,rect:{...rect,y:300}}]:good,
      findSearch:async()=>({field:{evaluate:async()=>mode==="stale"||submitted}}),
      submit:async(_page,query,opts)=>{
        calls++;assert.equal(query,name);assert.equal(opts.registeredNameQuery,true);
        submitted=true;if(mode==="wrong_route")route=detail;
        return {ok:true};
      },now:()=>time,wait:async ms=>{time+=ms;}
    });
    assert.equal(!!out.row,mode==="ok",mode);
    assert.equal(calls,["stale","not_settled","branch","truncated"].includes(mode)?0:1,mode);
    if(out.row)assert.equal(out.reason,"registered_name_query_requires_card_verification");
  }
  assert.equal(eligibleSabyNameRecovery({...selection,reason:"branch_only"},true),false);
});


test("early alternate name search requires two settled exact-INN samples, not merely elapsed time",()=>{
  const selection={reason:"no_unambiguous_head",observed:1,foreignInnRows:1,notExact:0,
    primaryCandidates:0,branches:0,rawCandidates:1,uniqueTitles:1,geometryDuplicates:0,rejectedFragments:0};
  const base={selection,state:{inputExact:true,serviceError:false,explicitEmpty:false,spinnerVisible:true},
    beforeSearch:{inputExact:false,serviceError:false,spinnerVisible:true},
    settled:true,onListRoute:true,elapsedMs:3000,nowMs:1000};
  const gate=createSabySettledNameRecoveryGate();
  assert.equal(gate.observe(base),false);
  assert.equal(gate.observe({...base,nowMs:1699}),false);
  assert.equal(gate.observe({...base,nowMs:1700}),true);
  for(const delta of [{settled:false},{onListRoute:false},{elapsedMs:2999},
    {state:{...base.state,inputExact:false}},{state:{...base.state,serviceError:true}},
    {state:{...base.state,explicitEmpty:true}},
    {beforeSearch:{...base.beforeSearch,spinnerVisible:false}},
    {selection:{...selection,rawCapped:true}},{selection:{...selection,primaryCandidates:1}}]){
    gate.reset();assert.equal(gate.observe(base),false);
    assert.equal(gate.observe({...base,nowMs:1800,...delta}),false);
    assert.equal(gate.observe({...base,nowMs:2500}),false);
  }
  gate.reset();assert.equal(gate.observe(base),false);
  assert.equal(gate.observe({...base,nowMs:2000,selection:{...selection,observed:2}}),false);
});
