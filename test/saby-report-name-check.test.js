import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import XLSX from "xlsx";
import {checkSabyReportNames,parseSabyReportOnce} from "../src/sabyReportNameCheck.js";
import {parseSabyExportPilot} from "../src/sabyExportPilot.js";
import {createSabyCardReadiness} from "../src/sabyCardReadiness.js";
import {createSabyStage12ExcelSession} from "../src/sabyStage12ExcelPipeline.js";
import {matchSabyVerifiedExportAlias} from "../src/sabyExportOwnerRecovery.js";
const inn="7707083893",kpp="770101001",ogrn="1027700132195";
const title="РТ, ООО",full="ООО Регион Тест",short="ООО РТ";
const route="https://profile.saby.ru/page/contractor-info?id=00000000-0000-0000-0000-000000000001";
const hash=x=>createHash("sha256").update(x).digest("hex");
const selection={format:"xlsx",sections:["О компании"],fleet_unavailable:true};
function input(name=full){
  const at=new Date().toISOString(),year=new Date().getUTCFullYear()-1;
  const published_date=year+"-12-31",base="https://bo.nalog.gov.ru",source_url=base+"/organizations-card/1";
  const common={gainSum:12,actualBfoDate:published_date,actualCorrectionDate:published_date,actualCorrectionNumber:0};
  const projection={inn,kpp,ogrn,organization_id:1,year,knd:"0710099",report_id:2,detail_id:3,
    correction_number:0,published_date,current2110:12,report:common,
    search:{...common,period:year,knd:"0710099",isCb:false,bfoPeriodTypes:[12]}};
  const v={source:"GIR_BO",verification:"matching_official_search_and_published_annual_report",
    inn,kpp,ogrn,report_id:2,detail_id:3,revenue_year:year,correction_number:0,published_date,
    row_code:"2110",unit:"thousand_rubles",revenue_rub:12000,verified_at:at,
    projection,projection_sha256:hash(JSON.stringify(projection)),source_url,
    report_json_url:base+"/nbo/organizations/1/bfo/",search_url:base+"/advanced-search/organizations/search?query="+inn+"&page=0&size=20"};
  const row={"ИНН":inn,"Организация":name,__evidence:{girbo_finance_backfill:v,source_urls:[source_url]}};
  const text=["Реквизиты","ИНН",inn,"КПП",kpp].join("\n");
  const calls=[],scope={title,text},page={url:()=>route,waitForTimeout:async()=>{},
    evaluate:async()=>{calls.push("read");return scope;}};
  const proof={status:"verified",inn,kpp,ogrn,official_full_name:full,official_short_name:short};
  const verify=async(p,q)=>{calls.push("registry");assert.equal(q.expectedOgrn,ogrn);return proof;};
  const owner={inn,kpp,name:title,source_url:route,verified_at:at};
  const ticket={state:"submitted",receipt_key:"a".repeat(64),created_at:at,owner,selected_request:selection};
  const evidence={owner:{...owner,verified:true},index:null,mode:"export_first_passive",navigation_total:null,observed_at:at};
  return {page,verify,row,inn,kpp,route,title,scope,proof,calls,ticket,evidence,enabled:true,parse:parseSabyExportPilot};
}
function bytes(legal=full,abbrev=short,id=inn,reg=ogrn){
  const b=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([["Наименование поля","Значение"],[],
    ["Полное название",legal],["Краткое название",abbrev],["ИНН",id],["КПП",kpp],["ОГРН",reg],
    ["Численность сотрудников","12 чел."]]),"О компании");
  return XLSX.write(b,{type:"buffer",bookType:"xlsx",compression:true});
}
test("a fresh independent record and three scoped reads support the full/short title pair",async()=>{
  const x=input(),r=await checkSabyReportNames(x);
  assert.equal(r.ok,true,r.reason);
  assert.deepEqual(x.calls,["read","read","registry","read"]);
  assert.ok(matchSabyVerifiedExportAlias(r.identity,{inn,name:full,privateTitle:title,pair:{kpp,basis:"strict_private_block"}}));
  assert.equal(r.identity.private_pair_basis,"scoped_private_pair_independent_report");
});
test("reject absent or corrupt report, conflicting identifiers, branch, title drift and unavailable registry",async()=>{
  for(const change of [
    x=>delete x.row.__evidence.girbo_finance_backfill,
    x=>x.row.__evidence.girbo_finance_backfill.projection.current2110++,
    x=>x.row.__evidence.girbo_finance_backfill.verified_at="2000-01-01",
    x=>x.row.КПП="771101001",x=>x.scope.text+="\nОГРН 1027700132196",
    x=>x.scope.text+="\nОГРН неизвестен",x=>x.scope.text+="\nКПП 773401001",
    x=>x.scope.text+="\nДеятельность прекращена",x=>x.title=x.scope.title="Филиал РТ, ООО",
    x=>x.scope.title="Иная, ООО",x=>x.row.Организация="АО Регион Тест",
    x=>x.proof.official_short_name="ООО Другая",x=>x.proof.official_full_name="ООО Произвольное",
    x=>x.proof.ogrn="1027700132196",x=>x.proof.kpp="773401001",x=>x.proof.inn="7707083894",
    x=>x.verify=async()=>{x.page.url=()=>route+"#fleet";return x.proof;},
    x=>x.verify=async()=>{x.scope.title="Изменилось, ООО";return x.proof;},
    x=>x.verify=async()=>{throw Error("unavailable");}
  ]){
    const x=input();change(x);assert.equal((await checkSabyReportNames(x)).ok,false,String(change));
  }
});
test("a real XLSX mismatch may reparse identical bytes once without changing the ticket",async()=>{
  const x=input(short),data=bytes(),before=hash(data),ticket=structuredClone(x.ticket);
  let parses=0;
  const result=await parseSabyReportOnce({...x,bytes:data,parse:(...args)=>{parses++;return parseSabyExportPilot(...args);}});
  assert.equal(parses,2);assert.equal(result.file_sha256,before);assert.equal(hash(data),before);
  assert.deepEqual(x.ticket,ticket);assert.equal(result.identity.reported_full_name,full);
  assert.equal(result.identity.reported_short_name,short);assert.equal(result.financials.employees,12);
  assert.equal(result.registered_name_check.ogrn,ogrn);
  assert.deepEqual(x.calls,["read","read","registry","read"]);
});
test("unchanged strict acceptance for ordinary, conflicting, disabled, previously bound and uncertain cases",async()=>{
  const x=input(short);
  await parseSabyReportOnce({...x,bytes:bytes(short,short)});assert.deepEqual(x.calls,[]);
  for(const change of [a=>a.enabled=false,a=>a.ticket.state="uncertain",a=>a.ticket.receipt_key=null,
      a=>a.ticket.owner.registered_alias={method:"foreign"},a=>a.bytes=bytes(full,short,"7707083894")]){
    const a=input(short);a.bytes=bytes();change(a);
    await assert.rejects(parseSabyReportOnce(a),/IDENTITY_MISMATCH/);assert.deepEqual(a.calls,[]);
  }
  for(const data of [bytes("ООО Не та фирма"),bytes(full,"ООО Подмена"),bytes(full,short,inn,"1027700132196")]){
    await assert.rejects(parseSabyReportOnce({...input(short),bytes:data}),/IDENTITY_MISMATCH/);
  }
  const y=input(short);y.bytes=bytes();y.onCheck=()=>{y.bytes[0]^=1;};
  await assert.rejects(parseSabyReportOnce(y),/FULL_SHORT_NAME/);
});
test("a delayed workbook consumes only fleet passive time, never fresh reads, other sections or a reopened card",async()=>{
  let t=10000,same=true;const reads=[];
  const opts={now:()=>t,wait:async ms=>{t+=ms;},sameCard:()=>same,readVisible:async k=>{reads.push(k);return false;}};
  const b=createSabyCardReadiness({...opts,fleetStartedAt:500});
  assert.equal((await b.waitFor("fleet")).status,"budget_exhausted");
  assert.equal(t,10900);assert.equal(reads.length,3);
  assert.equal(b.remaining("contacts"),6100);
  assert.equal((await b.waitFor("financials")).status,"budget_exhausted");assert.equal(t,17000);
  assert.equal(createSabyCardReadiness(opts).remaining("fleet"),7000);
  same=false;assert.equal((await b.waitFor("fleet")).status,"card_changed");
});
test("a disabled fleet-only selection keeps a verified card or resets, never reserves or submits",async()=>{
  for(const busy of [false,true]){
    const x=input(short),calls=[],owner={...x.ticket.owner,verified:true},card={owner,verifyOwner:async()=>true};
    const page={url:()=>route,bringToFront:async()=>{}};
    const session=await createSabyStage12ExcelSession({page,context:{},settings:{login:"fixture"},
      env:{SABY_STAGE12_LOOKUP_OVERLAP:"owner"},sessionReady:async()=>true,transferPreflight:async()=>({ok:true}),
      openStore:async()=>({block:()=>calls.push("block"),canSave:()=>true,excludedKeys:()=>[],ticketFor:()=>null,close:async()=>{},
        queue:{reserve:()=>calls.push("reserve")}}),
      openCard:async()=>card,readEvidence:async()=>x.evidence,
      makeAdapter:({openVerifiedCard})=>({openVerified:async row=>(await openVerifiedCard(row)).owner,
        prepareExport:async()=>selection,submit:()=>calls.push("save"),
        takeUnsubmittedCard:async(o,v)=>{assert.deepEqual(v.disabledFleet,selection);if(busy)throw Error("busy");return card;},
        resetPreSubmit:async()=>{calls.push("reset");}}),
      collectOnCard:async()=>{calls.push("same");return {ok:true};},
      collectCard:async()=>{calls.push("fresh");return {ok:true};}});
    try{
      const result=await session.collectWindow([{inn,key:"full:"+inn,row:x.row,sections:{trucks:true}}]);
      assert.equal(result.outcomes[0]?.record?.ok,true);
      assert.deepEqual(calls,busy?["reset","fresh"]:["same"]);
    }finally{await session.close();}
  }
});
test("an incomplete IP source remains a review without opening a browser card",async()=>{
  const {openSabyIndividualCard}=await import("../src/sabyIndividualLookup.js");
  for(const name of ["ИП Тестов А.Б.","ИП Тестов"]){
    const events=[];
    await assert.rejects(openSabyIndividualCard(null,{"ИНН":"123456789047","Организация":name},{},
      {emit:e=>events.push(e.stage)}),e=>e.scope==="company"&&e.code==="card_legal_name_unverified");
    assert.deepEqual(events,["ip_source_name_incomplete"]);
  }
});
test("the production registry reader follows the exact OGRN and closes the isolated tab, even on a redirect",async()=>{
  for(const redirect of [false,true]){
    const x=input(),requested=[];
    const block=["Реквизиты","Полное название",full,"Краткое название",short,"ИНН",inn,"КПП",kpp,"ОГРН",ogrn].join("\n");
    delete x.verify;
    x.page.context=()=>({newPage:async()=>({
      goto:async u=>{requested.push(u);return {status:()=>200};},
      url:()=>redirect?"https://example.test/":requested[0],
      evaluate:async()=>block,close:async()=>{requested.push("close");}
    })});
    const result=await checkSabyReportNames(x);
    assert.deepEqual(requested,["https://www.tbank.ru/business/contractor/legal/"+ogrn+"/","close"]);
    assert.equal(result.ok,!redirect,result.reason);
  }
});

import {freshGirBoNames} from "../src/sabyGirBoNames.js";
import {registryTransportCode,registryTransportUnavailable,verifyIndependentRegistryAlias} from "../src/sabyIndependentNameBridge.js";

function secondary(name=full){
  const x=input(name);
  const old=x.row.__evidence.girbo_finance_backfill.projection;
  const search={content:[{id:1,inn,ogrn,shortName:short,statusCode:"ACTIVE",bfo:structuredClone(old.search)}],
    totalElements:1,first:true,last:true,number:0};
  const reports=[{...old.report,id:2,period:String(old.year),isCb:false,knd:old.knd,publishedCorrectionNumber:0,
    publishedCorrectionDate:old.published_date,organizationInfo:{inn,kpp,fullName:full},typeCorrections:[{type:12,
      correction:{id:3,periodType:12,knd:old.knd,correctionVersion:0,bfoOrganizationInfo:{id:3,bfoId:2,inn,kpp,fullName:full},
        financialResult:{id:3,okud:"0710002",current2110:12}}}]}];
  const lookup={search:async i=>{assert.equal(i,inn);x.calls.push("search");return search;},
    reports:async id=>{assert.equal(id,1);x.calls.push("reports");return reports;}};
  const events={};
  delete x.verify;
  x.page.context=()=>({newPage:async()=>({on:(e,f)=>{events[e]=f;},
    goto:async()=>{x.calls.push("primary");throw Error("page.goto: net::ERR_CONNECTION_RESET at https://private.test/");},
    close:async()=>{x.calls.push("close");}})});
  return Object.assign(x,{ogrn,search,reports,events,lookup,girBoLookup:()=>lookup});
}
test("a transport-only failure can use two current official responses and fresh private reads",async()=>{
  const x=secondary(),initial=structuredClone(x.row),answer=await checkSabyReportNames(x);
  assert.equal(answer.ok,true,answer.reason);
  assert.equal(answer.identity.name_provider,"gir_bo");
  assert.match(answer.girbo_projection_sha256,/^[a-f0-9]{64}$/);
  assert.deepEqual(x.calls,["read","read","primary","close","read","search","reports","read"]);
  assert.deepEqual(initial,x.row);
  assert.equal(answer.alias.full_name,full);assert.equal(answer.alias.visible_name,short);
});
test("official fallback never follows contradictory, unavailable, denied, redirected or unknown primary results",async()=>{
  for(const key of ["independent_registry_identifier_mismatch","independent_registry_legal_form_conflict",
    "independent_registered_name_mismatch","independent_short_name_mismatch","independent_registry_route_untrusted",
    "independent_registry_http_error","independent_requisites_unavailable","independent_registry_navigation_failed"]){
    const x=secondary();x.verify=async()=>({status:"review",reason:key});
    assert.equal((await checkSabyReportNames(x)).ok,false);
    assert.deepEqual(x.calls,["read","read"]);
  }
  const x=secondary();delete x.girBoLookup;
  assert.equal((await checkSabyReportNames(x)).ok,false);assert(!x.calls.includes("search"));
  const y=secondary();y.verify=async()=>y.proof;
  assert.equal((await checkSabyReportNames(y)).ok,true);assert(!y.calls.includes("search"));
});
test("transport diagnostics allow known codes only, no redirect, certificate, response or raw exception fallback",async()=>{
  for(const [msg,respond,code] of [["net::ERR_CONNECTION_RESET",true,"ERR_CONNECTION_RESET"],
    ["net::ERR_CERT_AUTHORITY_INVALID",false,"ERR_CERT_AUTHORITY_INVALID"],["net::ERR_PRIVATE_NAME",false,"unknown"]]){
    const events={};
    const tab={on:(k,f)=>events[k]=f,goto:async()=>{if(respond)events.response();throw Error(msg+" https://secret.invalid/"+inn);},close:async()=>{}};
    const p=await verifyIndependentRegistryAlias({context:()=>({newPage:async()=>tab})},{expectedOgrn:ogrn},{transportDiagnostics:true});
    assert.equal(p.transport,code);assert(!registryTransportUnavailable(p));
    assert(!JSON.stringify(p).includes("secret"));assert(!JSON.stringify(p).includes(inn));
  }
  assert.equal(registryTransportCode({name:"TimeoutError"}),"timeout");
});
test("official lookup rejects ambiguous, stale, changed, inactive or incompletely corroborated reports",async()=>{
  for(const change of [
    x=>x.search.content.push(x.search.content[0]),x=>x.search.first=false,x=>x.search.content[0].statusCode="INACTIVE",
    x=>x.search.content[0].id=77,x=>x.search.content[0].ogrn="1024701329377",x=>x.search.content[0].bfo.period="2020",
    x=>x.search.content[0].shortName="ООО Другое",x=>x.search.content[0].bfo.gainSum++,
    x=>x.reports[0].organizationInfo.kpp="770201001",x=>x.reports[0].typeCorrections[0].correction.bfoOrganizationInfo.inn="7707083894",
    x=>x.reports[0].typeCorrections[0].correction.bfoOrganizationInfo.fullName=short,
    x=>x.reports[0].publishedCorrectionDate="2099-01-01",x=>x.reports[0].publishedCorrectionDate="2020-01-01",
    x=>x.reports[0].publishedCorrectionNumber++,x=>x.reports.push(x.reports[0]),
    x=>x.lookup.search=async()=>{throw Error("sensitive exception");},
    x=>x.lookup.reports=async()=>{x.scope.title="Изменилось";return x.reports;},
    x=>x.lookup.reports=async()=>{x.page.url=()=>route+"#moved";return x.reports;}
  ]){
    const x=secondary();change(x);const r=await checkSabyReportNames(x);
    assert.equal(r.ok,false,String(change));assert(!JSON.stringify(r).includes("sensitive"));
  }
});
test("current FNS evidence can confirm an exact catalog lookup, never bypass a bad annual report",async()=>{
  const x=secondary();delete x.row.__evidence.girbo_finance_backfill;
  const candidate={inn,kpp,ogrn,name:title,payload_hash:"c".repeat(64)};
  x.lookupRegistration=async()=>candidate;
  const r=await checkSabyReportNames(x);
  assert.equal(r.ok,true,r.reason);assert.equal(r.catalog_payload_sha256,candidate.payload_hash);
  x.row.__evidence.girbo_finance_backfill=null;
  assert.equal((await checkSabyReportNames(x)).ok,false);
  const bad=secondary();bad.lookup.reports=async()=>{throw Error("GIRBO_RATE_LIMITED");};
  assert.deepEqual(await freshGirBoNames(bad),{ok:false,reason:"GIRBO_RATE_LIMITED"});
});
test("FNS confirmation reparses only the unmodified submitted bytes and keeps the original receipt",async()=>{
  const x=secondary(short),data=bytes(),ticket=structuredClone(x.ticket),old=hash(data);
  const a=await parseSabyReportOnce({...x,bytes:data});
  assert.equal(a.registered_name_check.provider,"gir_bo");
  assert.match(a.registered_name_check.girbo_projection_sha256,/^[a-f0-9]{64}$/);
  assert.equal(a.file_sha256,old);assert.equal(hash(data),old);assert.deepEqual(x.ticket,ticket);
  for(const state of ["uncertain","fallback","parsed","ready","reserved"]){
    const y=secondary(short);y.ticket.state=state;
    await assert.rejects(parseSabyReportOnce({...y,bytes:bytes()}),/FULL_SHORT_NAME/);
    assert.deepEqual(y.calls,[]);
  }
  const y=secondary(short),changed=bytes();
  await assert.rejects(parseSabyReportOnce({...y,bytes:changed,onCheck:()=>{changed[0]^=1;}}),/FULL_SHORT_NAME/);
});
test("owner mode exposes the official verifier only with explicit rollout flags and cannot inherit an injected lookup",async()=>{
  for(const [enabled,nav,expected] of [["true","true",true],["false","true",false],["true","false",false]]){
    const row=input().row;
    let observed;
    const session=await createSabyStage12ExcelSession({page:{url:()=>route,bringToFront:async()=>{}},context:{},
      env:{SABY_STAGE12_LOOKUP_OVERLAP:"owner",SABY_STAGE12_REPORT_NAME_CHECK_ENABLED:"true",
        SABY_STAGE12_REVIEW_NAVIGATION_ENABLED:nav,SABY_STAGE12_GIRBO_NAMES_ENABLED:enabled},
      settings:{login:"fixture",publicIdentityFallback:true,girBoLookup:()=>assert.fail()},
      sweepId:"fixture",sessionReady:async()=>true,transferPreflight:async()=>({ok:true}),
      openStore:async()=>({canSave:()=>true,excludedKeys:()=>[],ticketFor:()=>null,close:async()=>{},
        queue:{reserve:()=>assert.fail()}}),makeAdapter:()=>({submit:()=>assert.fail()}),
      collectCard:async(page,r,settings)=>{observed=typeof settings.girBoLookup==="function";return {ok:true};}});
    try{await session.collectWindow([{inn,row,key:"full:"+inn,sections:{contacts:true}}]);}
    finally{await session.close();}
    assert.equal(observed,expected);
  }
});
