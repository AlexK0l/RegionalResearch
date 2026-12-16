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
