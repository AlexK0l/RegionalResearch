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
  const at=new Date().toISOString();
  const row={"ИНН":inn,"Организация":name,__evidence:{}};
  const text=["Реквизиты","ИНН",inn,"КПП",kpp,"ОГРН",ogrn,
    "Полное наименование",full,"Краткое название",short].join("\n");
  const calls=[],scope={title,text},page={url:()=>route,waitForTimeout:async()=>{},
    evaluate:async()=>{calls.push("read");return scope;}};
  const verify=async()=>{calls.push("external");throw Error("unreachable");};
  const owner={inn,kpp,name:title,source_url:route,verified_at:at};
  const ticket={state:"submitted",receipt_key:"a".repeat(64),created_at:at,owner,selected_request:selection};
  const evidence={owner:{...owner,verified:true},index:null,mode:"export_first_passive",navigation_total:null,observed_at:at};
  return {page,verify,row,inn,kpp,route,title,scope,calls,ticket,evidence,enabled:true,parse:parseSabyExportPilot};
}
function bytes(legal=full,abbrev=short,id=inn,reg=ogrn){
  const b=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([["Наименование поля","Значение"],[],
    ["Полное название",legal],["Краткое название",abbrev],["ИНН",id],["КПП",kpp],["ОГРН",reg],
    ["Численность сотрудников","12 чел."]]),"О компании");
  return XLSX.write(b,{type:"buffer",bookType:"xlsx",compression:true});
}
test("labelled Saby requisites and three scoped reads support the full/short title pair",async()=>{
  const x=input(),r=await checkSabyReportNames(x);
  assert.equal(r.ok,true,r.reason);
  assert.deepEqual(x.calls,["read","read","read"]);
  assert.ok(matchSabyVerifiedExportAlias(r.identity,{inn,name:full,privateTitle:title,pair:{kpp,basis:"strict_private_block"}}));
  assert.equal(r.identity.private_pair_basis,"saby_scoped_labels");
});
test("reject ambiguous panels, changed owners, identifiers, legal forms, branch or route",async()=>{
  for(const change of [
    x=>x.scope.text+="\nКраткое название\nООО Подмена",
    x=>x.scope.text+="\nРеквизиты\nИНН "+inn,
    x=>x.scope.text=x.scope.text.replace("Полное наименование","Контакты\nПолное наименование"),
    x=>x.scope.text=x.scope.text.replace(ogrn,"1027700132196"),
    x=>x.row.КПП="771101001",x=>x.scope.text+="\nОГРН 1027700132196",
    x=>x.scope.text+="\nОГРН неизвестен",x=>x.scope.text+="\nКПП 773401001",
    x=>x.scope.text+="\nДеятельность прекращена",x=>x.title=x.scope.title="Филиал РТ, ООО",
    x=>x.scope.title="Иная, ООО",x=>x.row.Организация="АО Регион Тест",
    x=>x.scope.text=x.scope.text.replace(short,"ООО Другая"),
    x=>x.scope.text=x.scope.text.replace(full,"ООО Произвольное"),
    x=>x.page.waitForTimeout=async()=>{x.page.url=()=>route+"#fleet";},
    x=>x.page.waitForTimeout=async()=>{x.scope.title="Изменилось, ООО";},
    x=>x.page.waitForTimeout=async()=>{x.scope.text=x.scope.text.replace(short,"ООО Подмена");}
  ]){
    const x=input();change(x);assert.equal((await checkSabyReportNames(x)).ok,false,String(change));
  }
});
test("no licence from a name fragment, unverified abbreviation or an old provider record",async()=>{
  const x=input();
  x.scope.text=x.scope.text.split("ОГРН")[0];
  x.row.__evidence.girbo_finance_backfill={inn,kpp,ogrn};
  assert.equal((await checkSabyReportNames(x)).ok,false);
  x.lookupRegistration=async()=>({inn,kpp,ogrn,name:short,payload_hash:"a".repeat(64)});
  assert.equal((await checkSabyReportNames(x)).ok,false);
  x.row.Организация="ООО Группа компаний Регион";
  x.title=x.scope.title="ГК Регион, ООО";
  x.lookupRegistration=async()=>({inn,kpp,ogrn,name:"ООО ГК Регион",payload_hash:"a".repeat(64)});
  assert.equal((await checkSabyReportNames(x)).reason,"saby_catalog_pair");
  x.row.Организация="ООО Группа компаний Регион 2";
  assert.equal((await checkSabyReportNames(x)).ok,false);
});
test("no OGRN on About is legitimate, but the live pair must be stable and hash-bound",async()=>{
  const x=input(short),data=bytes(full,short,inn,undefined);
  const raw=XLSX.read(data,{type:"buffer"});delete raw.Sheets["О компании"].A7;delete raw.Sheets["О компании"].B7;
  const without=XLSX.write(raw,{type:"buffer",bookType:"xlsx"});
  const out=await parseSabyReportOnce({...x,bytes:without});
  assert.equal(out.identity.ogrn,null);
  assert.equal(out.registered_name_check.provider,"saby");
  assert.equal(out.file_sha256,hash(without));
  for(const change of [v=>v.ticket.state="parsed",v=>v.ticket.receipt_key="e".repeat(64),v=>v.page.url=()=>route+"#changed"]){
    const v=input(short);
    await assert.rejects(parseSabyReportOnce({...v,bytes:without,onCheck:()=>change(v)}),/FULL_SHORT_NAME/);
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
  assert.deepEqual(x.calls,["read","read","read"]);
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
test("owner mode cannot inherit an auxiliary lookup under any old rollout flag",async()=>{
  for(const [enabled,nav,expected] of [["true","true",false],["false","true",false],["true","false",false]]){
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
test("first-party owner heading and the other labelled name bind in either order",async()=>{
  const {verifiedSabyNativeNames}=await import("../src/sabyNativeRegisteredNames.js");
  for(const heading of [full,title]){
    const x=input(heading===title?full:short);
    x.title=x.scope.title=heading;
    x.scope.text=["Реквизиты","ИНН",inn,"КПП",kpp,...(heading===title?
      ["Полное название",full]:["Краткое название",short])].join("\n");
    const result=await checkSabyReportNames(x);
    assert.ok(result.ok,result.reason);
    const alias=verifiedSabyNativeNames(result.identity,heading);
    assert.equal(alias.full_name,full);
    assert.equal(alias.visible_name,heading===title?title:short);
  }
});
test("same Saby workbook and card can confirm a short caption without an input form, never a conflicting form",async()=>{
  const data=bytes(),x=input("РТ");
  assert.equal((await parseSabyReportOnce({...x,bytes:data})).identity.inn,inn);
  x.row.Организация="АО РТ";
  await assert.rejects(parseSabyReportOnce({...x,bytes:data}),/FULL_SHORT_NAME/);
});
test("a terminal rejection can only use card fallback on retry, even if a newer verifier could accept the file",async()=>{
  const x=input(short),actions=[];
  const old={...x.ticket,state:"fallback",reason:"parse_failed"};
  const session=await createSabyStage12ExcelSession({page:{url:()=>route,bringToFront:async()=>{}},context:{},
    env:{SABY_STAGE12_LOOKUP_OVERLAP:"owner",SABY_STAGE12_REPORT_NAME_CHECK_ENABLED:"true"},
    settings:{login:"fixture",publicIdentityFallback:true},sweepId:"fixture",
    sessionReady:async()=>true,transferPreflight:async()=>({ok:true}),
    openStore:async()=>({canSave:()=>true,excludedKeys:()=>[old.receipt_key],ticketFor:()=>old,
      close:async()=>{},queue:{reserve:()=>actions.push("reserve")}}),
    makeAdapter:()=>({submit:()=>actions.push("save"),download:()=>actions.push("download")}),
    collectCard:async()=>{actions.push("card");return {ok:true};}});
  try{await session.collectWindow([{inn,row:x.row,key:"retry:"+inn,sections:{trucks:true}}]);}
  finally{await session.close();}
  assert.deepEqual(actions,["card"]);
});
test("Saby menu and responsive About headings do not hide the single labelled owner",async()=>{
  for(const prefix of ["Реквизиты\nКонтакты\n","Реквизиты\n","Регистрационные данные\nКонтакты\n"]){
    const x=input();
    x.scope.text=prefix+x.scope.text;
    const r=await checkSabyReportNames(x);
    assert.ok(r.ok,r.reason);
    assert.deepEqual(x.calls,["read","read","read"]);
  }
  const x=input();
  x.scope.text=x.scope.text.replace("Реквизиты","Реквизиты\nО компании");
  const result=await checkSabyReportNames(x);
  assert.ok(result.ok,result.reason);
});
test("partial panels, duplicate owners and names outside the bound block never combine",async()=>{
  for(const prefix of ["Реквизиты\nИНН "+inn+"\n","Реквизиты\nКПП 773401001\n",
    "Реквизиты\nПолное название\n"+full+"\n","Реквизиты\nИНН "+inn+"\nКПП "+kpp+"\n"]){
    const x=input(); x.scope.text=prefix+x.scope.text;
    assert.equal((await checkSabyReportNames(x)).ok,false);
  }
});

function publicWorkbook(options={}){
  const x=input(short),legal="ООО Региональные перевозки и логистика";
  x.bytes=bytes(legal);
  x.scope.text=x.scope.text.split("Полное наименование")[0];
  const publicUrl="https://saby.ru/profile/"+inn+"-"+kpp;
  const tab={goto:async url=>{
    assert.equal(url,publicUrl);
    x.calls.push("profile");
    options.onOpen?.(x);
    return {status:()=>options.status??200};
  },url:()=>options.url??publicUrl,waitForTimeout:async()=>{},
  evaluate:async()=>({title:options.short??title,body:["Реквизиты","Название",options.legal??legal,
      "ИНН",inn,"КПП",kpp,"ОГРН",options.ogrn??ogrn].join("\n")})};
  const browser={newContext:async()=>({newPage:async()=>tab,on(){},route(){},routeWebSocket(){},
    close:async()=>x.calls.push("closed")})};
  x.page.context=()=>({browser:()=>browser});
  return x;
}
test("a submitted workbook with an opaque short name can use both exact Saby profile labels once",async()=>{
  const x=publicWorkbook(),result=await parseSabyReportOnce(x);
  assert.equal(result.registered_name_check.basis,"saby_public_pair");
  assert.equal(result.file_sha256,hash(x.bytes));
  assert.deepEqual(x.calls,["read","profile","closed","read","read"]);
  assert.equal(x.ticket.state,"submitted");
  assert.equal(x.ticket.owner.registered_alias,undefined);
});
test("no restoration from just one caption, a changed ID, denied profile or another private owner",async()=>{
  for(const opts of [{short:"Другая, ООО"},{legal:"ООО Другое"},{ogrn:"1027739058258"},
    {ogrn:""},{status:403},{url:"https://saby.ru/"},{onOpen:x=>x.scope.title="Изменилось, ООО"},
    {onOpen:x=>x.page.url=()=>route+"#other"},{onOpen:x=>x.ticket.receipt_key="f".repeat(64)}]){
    const x=publicWorkbook(opts);
    await assert.rejects(parseSabyReportOnce(x),/FULL_SHORT_NAME/);
    assert.equal(x.calls.filter(c=>c==="profile").length,1);
    assert.equal(x.calls.filter(c=>c==="closed").length,1);
  }
  for(const state of ["fallback","uncertain","ready","parsed"]){
    const x=publicWorkbook();x.ticket.state=state;
    await assert.rejects(parseSabyReportOnce(x),/FULL_SHORT_NAME/);
    assert.deepEqual(x.calls,[]);
  }
});

// Observed compact Saby layout. There is NO requisites heading in the
// owner root. In this layout that caption belongs to an export checkbox.
const opaque="ООО Региональные перевозки и логистика";
function compactFixture(options={}){
  const x=publicWorkbook(options);
  x.scope.text=[title,"ИНН",inn,"КПП",kpp,"Регистрация","Владельцы","ИНН","123456789012"].join("\n");
  x.scope.about={inn,kpp};
  return x;
}
test("compact About supports a real workbook only after both exact labels match, with no repeat action",async()=>{
  for(const heading of [title,opaque]){
    const x=compactFixture(),before=hash(x.bytes);
    x.title=x.scope.title=x.ticket.owner.name=x.evidence.owner.name=x.row.Организация=heading;
    const saved=structuredClone(x.ticket);
    const out=await parseSabyReportOnce(x);
    assert.deepEqual(x.ticket,saved);
    assert.equal(out.file_sha256,before);
    assert.equal(out.identity.reported_full_name,opaque);
    assert.equal(out.identity.reported_short_name,short);
    assert.equal(out.financials.employees,12);
    assert.deepEqual(x.calls,["read","profile","closed","read","read"]);
  }
});
test("compact names retain full and short captions through the fresh atomic owner read in either direction",async()=>{
  const {projectSabyAtomicOwner}=await import("../src/sabyExportAtomicSnapshot.js");
  for(const heading of [title,opaque]){
    const x=compactFixture();
    x.scope.title=x.title=heading;
    const name=x.row.Организация=heading===title?opaque:short;
    const r=await checkSabyReportNames(x);
    assert.ok(r.ok,r.reason);
    const raw={...x.scope,kind:"registered_alias"};
    const owner=projectSabyAtomicOwner(raw,{inn,route,name,identity:r.identity});
    assert.equal(owner.registered_alias.full_name,opaque);
    assert.equal(owner.registered_alias.visible_name,title);
    assert.equal(projectSabyAtomicOwner({...raw,about:{inn,kpp:"770201001"}},{inn,route,name,identity:r.identity}),null);
    assert.equal(projectSabyAtomicOwner({...raw,about:null},{inn,route,name,identity:r.identity}),null);
    assert.deepEqual(x.calls,["read","profile","closed","read","read"]);
  }
});
test("missing, competing, unrelated or changed compact pairs cannot restore a submitted workbook",async()=>{
  for(const change of [
    x=>delete x.scope.about,x=>x.scope.about.inn="1234567890",x=>x.scope.about.kpp="773301001",
    x=>x.scope.text+="\nРеквизиты\nИНН\n"+inn,x=>x.scope.text+="\nКПП\n771101001",
    x=>x.scope.text+="\nОГРН неизвестен",x=>x.scope.text+="\nДеятельность прекращена с 01.01.20",
    x=>x.scope.text+="\nГоловная компания",x=>x.scope.text+="\nКраткое название\nООО Иное",
    x=>x.page.waitForTimeout=async()=>{x.scope.about.kpp="771101001";},
    x=>x.page.waitForTimeout=async()=>{x.scope.title="Иная, ООО";},
    x=>x.page.waitForTimeout=async()=>{x.page.url=()=>route+"#moved";},
    x=>x.ticket.state="fallback",x=>x.ticket.state="uncertain"
  ]){
    const x=compactFixture();change(x);
    await assert.rejects(parseSabyReportOnce(x),/MISMATCH_FULL_SHORT_NAME/);
    assert.ok(x.calls.filter(c=>c==="profile").length<=1);
  }
  for(const opts of [{legal:"ООО Не та компания"},{short:"ООО Другое"},{ogrn:"1027739058258"},{status:403}]){
    const x=compactFixture(opts);
    await assert.rejects(parseSabyReportOnce(x),/MISMATCH_FULL_SHORT_NAME/);
  }
});
test("labelled siblings never excuse an explicit conflict in a second widget",async()=>{
  const {privateSabyOwnerPair}=await import("../src/sabyPublicIdentityFallback.js");
  const x=compactFixture();
  assert.equal(privateSabyOwnerPair(x.scope,inn).basis,"scoped_about_siblings");
  const alt={...x.scope,text:"Реквизиты\nИНН "+inn+"\nКПП 773401001"};
  assert.equal(privateSabyOwnerPair(alt,inn).kpp,"");
  assert.equal(privateSabyOwnerPair({...x.scope,text:"ИНН "+inn+"\nКПП "+kpp+"\nКПП "+kpp},inn).kpp,"");
  assert.equal(privateSabyOwnerPair({...x.scope,about:null},inn).kpp,"");
});
test("visible About rows share an owner, Persons closure and export checkbox are not its requisites",
  {skip:process.env.SABY_CATALOG_BROWSER_FIXTURES!=="1",timeout:30000},async t=>{
  const {chromium}=await import("playwright");
  const {scanSabyPrivateRegistryOwner,privateSabyOwnerPair}=await import("../src/sabyPublicIdentityFallback.js");
  const {scanSabyExportAtomicDOM}=await import("../src/sabyExportAtomicSnapshot.js");
  const {sabyNameTokens,SABY_LEGAL_NAME_WORDS}=await import("../src/sabyEnrichment.js");
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  const field=(label,value)=>'<div style="display:flex" data-qa="ContractorCard-About-'+label+'">'+
    '<div class="contractor-Dialog_About-publicINN_label">'+label+'</div>'+
    '<div class="contractor-Dialog_INNKPP-pointer">'+value+'</div></div>';
  const owner=field("ИНН",inn),branch=field("КПП",kpp);
  const html=(body,extra="")=>'<div class="contractorCard-SaveToFile__checkboxGroup_item">Реквизиты</div>'+
    '<div data-qa="contractorCard-dialog-Stack"><div data-qa="headersNew-Content"><h1>'+title+'</h1></div>'+
    '<div class="contractor-Dialog_About"><div>'+body+'</div></div>'+extra+
    '<div class="contractor-Persons"><div>ИНН</div><div>123456789012</div>'+
    '<div class="contractor-Persons__State">Деятельность прекращена с 28.07.20</div></div></div>';
  const read=()=>page.evaluate(scanSabyPrivateRegistryOwner,{inn});
  await page.setContent(html(owner+branch));
  const card=await read();
  assert.ok(card.relatedOnly);
  assert.equal(privateSabyOwnerPair(card,inn).kpp,kpp);
  const raw=await page.evaluate(scanSabyExportAtomicDOM,{inn,nameTokens:sabyNameTokens(title),legalWords:SABY_LEGAL_NAME_WORDS});
  assert.equal(privateSabyOwnerPair(raw,inn).kpp,kpp);
  const x=compactFixture();Object.assign(x.scope,card);
  assert.equal((await parseSabyReportOnce(x)).file_sha256,hash(x.bytes));
  await page.setContent(html(owner+branch,"<div>Деятельность прекращена с 15.07.20</div>"));
  Object.assign(x.scope,await read());
  assert.equal(x.scope.relatedOnly,false);
  await assert.rejects(parseSabyReportOnce(x),/MISMATCH_FULL_SHORT_NAME/);
  for(const payload of [owner+branch+branch,owner+"<div>"+branch+"</div>",
     owner+branch.replace(">КПП<",">Код<"),owner+field("КПП","неизвестен")]){
    await page.setContent(html(payload));assert.equal(await read(),null);
  }
  await page.setContent(html(owner));
  assert.equal(privateSabyOwnerPair(await read(),inn).kpp,"");
});

function menuAbout(prefix,options={}){
  const x=compactFixture(options);
  x.scope.text=[title,"Реквизиты",prefix,"ИНН",inn,"КПП",kpp,"Регистрация"].join("\n");
  x.row.Организация=opaque;
  return x;
}
test("a menu heading before a separate DOM About pair cannot hide the exact public Saby pair",async()=>{
  const {privateSabyOwnerPair}=await import("../src/sabyPublicIdentityFallback.js");
  const {projectSabyAtomicOwner}=await import("../src/sabyExportAtomicSnapshot.js");
  for(const [prefix,basis] of [["События\nО компании","audited_private_label_block"],
    ["История изменений","strict_private_block"]]){
    const x=menuAbout(prefix);
    assert.equal(privateSabyOwnerPair(x.scope,inn).basis,basis);
    const r=await checkSabyReportNames(x);
    assert.equal(r.reason,"saby_public_pair");
    assert.deepEqual(x.calls,["read","profile","closed","read","read"]);
    const o=projectSabyAtomicOwner({...x.scope,kind:"registered_alias"},
      {inn,name:opaque,route,identity:r.identity});
    assert.equal(o.kpp,kpp);
    assert.equal(o.registered_alias.full_name,opaque);
  }
});
test("no cross-panel label recovery, missing DOM proof, history, competing KPP or changed owner",async()=>{
  for(const change of [
    x=>delete x.scope.about,x=>x.scope.about.kpp="773301001",x=>x.scope.about.inn="1234567890",
    x=>x.scope.text+="\nКПП\n"+kpp,x=>x.scope.text+="\nИНН 7701234567",
    x=>x.scope.text+="\nПолное название\n"+opaque,
    x=>x.scope.text+="\nОГРН неизвестен",x=>x.scope.text+="\nРеквизиты",
    x=>x.page.waitForTimeout=async()=>{delete x.scope.about;},
    x=>x.page.waitForTimeout=async()=>{x.scope.title="Изменилось, ООО";},
    x=>x.page.waitForTimeout=async()=>{x.page.url=()=>route+"#moved";}
  ]){
    const x=menuAbout("События\nО компании");change(x);
    assert.equal((await checkSabyReportNames(x)).ok,false,String(change));
  }
  for(const opts of [{legal:"ООО Другое"},{short:"ООО Маршрут"},{status:403},{url:"https://saby.ru/"}]){
    const x=menuAbout("История изменений",opts);
    assert.equal((await checkSabyReportNames(x)).ok,false);
  }
});
test("menu About rechecks exact workbook bytes once with no second order, rejects conflicting OGRN",async()=>{
  const x=menuAbout("События\nО компании");
  x.row.Организация=short;
  const before=structuredClone(x.ticket),out=await parseSabyReportOnce(x);
  assert.equal(out.registered_name_check.basis,"saby_public_pair");
  assert.equal(out.file_sha256,hash(x.bytes));assert.deepEqual(before,x.ticket);
  assert.deepEqual(x.calls,["read","profile","closed","read","read"]);
  const y=menuAbout("История изменений",{ogrn:"1027739058258"});y.row.Организация=short;
  await assert.rejects(parseSabyReportOnce(y),/MISMATCH_FULL_SHORT_NAME/);
});

test("missing About widget gets one same-card observation, never a new order or a relaxed owner check",async()=>{
  for(const sheet of [false,true]){
    const x=menuAbout("История изменений");
    if(sheet)x.row.Организация=short;
    const initial=structuredClone(x.ticket);
    delete x.scope.about;
    let waits=0;
    x.page.waitForTimeout=async()=>{if(++waits===1)x.scope.about={inn,kpp};};
    if(sheet){
      const o=await parseSabyReportOnce(x);
      assert.equal(o.file_sha256,hash(x.bytes));assert.equal(o.registered_name_check.basis,"saby_public_pair");
    }else assert.equal((await checkSabyReportNames(x)).reason,"saby_public_pair");
    assert.deepEqual(x.calls,["read","read","profile","closed","read","read"]);
    assert.deepEqual(x.ticket,initial);
  }
  for(const change of [x=>{},x=>x.scope.about={inn,kpp:"770201001"},x=>x.page.url=()=>route+"#other",
    x=>{x.scope.about={inn,kpp};x.scope.text+="\nОГРН "+ogrn;},
    x=>{x.scope.about={inn,kpp};x.scope.title="Изменённый заголовок, ООО";}]){
    const x=menuAbout("История изменений");
    delete x.scope.about;
    let waits=0;
    x.page.waitForTimeout=async()=>{waits++;change(x);};
    assert.equal((await checkSabyReportNames(x)).ok,false);
    assert.ok(!x.calls.includes("profile"));assert.equal(waits,1);
  }
});

test("a paid export with no About widget still requires the exact private pair and two public Saby labels",async()=>{
  for(const [legal,heading] of [
    ["ООО Региональные перевозки и логистика",title],
    ['ПРОИЗВОДСТВЕННО-КОММЕРЧЕСКОЕ НЕПУБЛИЧНОЕ АКЦИОНЕРНОЕ ОБЩЕСТВО "СЕВЕР"', "Север, АО"]]){
    const x=menuAbout("События\nО компании",{legal,short:heading});
    delete x.scope.about;
    x.scope.title=x.row.Организация=x.ticket.owner.name=x.evidence.owner.name=heading;
    x.scope.text=x.scope.text.replace(title,heading);
    x.bytes=bytes(legal,heading);
    const before=JSON.stringify(x.ticket);
    const r=await parseSabyReportOnce(x);
    assert.equal(r.identity.reported_full_name,legal);
    assert.equal(r.identity.reported_short_name,heading);
    assert.equal(r.registered_name_check.basis,"saby_public_pair");
    assert.equal(JSON.stringify(x.ticket),before);
    assert.deepEqual(x.calls,["read","read","profile","closed","read","read"]);
  }
});
test("no profile escape for an unbound supplement, competing fields, stale pair or a missing widget before Save",async()=>{
  for(const mutate of [x=>x.evidence.owner.verified=false,x=>x.scope.text+="\nКПП\n"+kpp,
    x=>x.scope.text+="\nОГРН\n"+ogrn,x=>x.scope.text+="\nПолное название\n"+opaque,
    x=>x.scope.text=x.scope.text.replace(kpp,"771101001"),x=>x.ticket.receipt_key=null]){
    const x=menuAbout("События\nО компании");delete x.scope.about;
    x.row.Организация=short;mutate(x);
    await assert.rejects(parseSabyReportOnce(x),/MISMATCH/);
    assert(!x.calls.includes("profile"));
  }
  for(const options of [{status:403},{legal:"ООО Другое"},{short:"ООО Чужое"},
      {onOpen:x=>x.scope.text+="\nКПП\n771101001"},{onOpen:x=>x.evidence.observed_at="2025-01-01"}]){
    const x=menuAbout("История изменений",options);delete x.scope.about;x.row.Организация=short;
    await assert.rejects(parseSabyReportOnce(x),/MISMATCH/);
  }
});

test("Owners table header is not a second company INN; card and paid report still require both Saby labels",async()=>{
  for(const kind of ["card","report","submitted"]){
    const x=menuAbout("События\nО компании");
    x.scope.ownersInnColumn=true;
    x.scope.text+="\nВладельцы\nИстория изменений\nИНН\nСумма, ₽\n%";
    if(kind==="card"){
      assert.equal((await checkSabyReportNames(x)).reason,"saby_public_pair");
    }else{
      if(kind==="submitted")delete x.scope.about;
      x.row.Организация=short;
      const before=structuredClone(x.ticket);
      assert.equal((await parseSabyReportOnce(x)).file_sha256,hash(x.bytes));
      assert.deepEqual(x.ticket,before);
    }
    assert.equal(x.calls.filter(c=>c==="profile").length,1);
  }
});
test("an unproven column, changed heading, duplicate label, numeric INN or conflicting KPP is still ambiguous",async()=>{
  for(const mutate of [
    x=>delete x.scope.ownersInnColumn,
    x=>x.scope.text=x.scope.text.replace("Владельцы","Другое"),
    x=>x.scope.text=x.scope.text.replace("Сумма","7700000000"),
    x=>x.scope.text+="\nИНН "+inn,
    x=>x.scope.text+="\nКПП "+kpp,
    x=>x.scope.text+="\nКПП 773301001",
    x=>x.page.waitForTimeout=async()=>{delete x.scope.ownersInnColumn;}
  ]){
    const x=menuAbout("События\nО компании");
    x.scope.ownersInnColumn=true;
    x.scope.text+="\nВладельцы\nИстория изменений\nИНН\nСумма";
    x.row.Организация=short;
    mutate(x);
    await assert.rejects(parseSabyReportOnce(x),/MISMATCH_FULL_SHORT_NAME/);
  }
});

test("Chromium: only the Owners column header can explain the separate non-value INN",
 {skip:process.env.SABY_CATALOG_BROWSER_FIXTURES!=="1",timeout:30000},async t=>{
  const {chromium}=await import("playwright");
  const {scanSabyPrivateRegistryOwner}=await import("../src/sabyPublicIdentityFallback.js");
  const browser=await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  const field=(k,v)=>'<div data-qa="ContractorCard-About-'+k+'"><div class="contractor-Dialog_About-publicINN_label">'+
    k+'</div><div class="contractor-Dialog_INNKPP-pointer">'+v+'</div></div>';
  const tree='<div data-qa="contractorCard-dialog-Stack"><div data-qa="headersNew-Content"><h1>'+title+'</h1></div>'+
    '<div>Реквизиты</div><div>События</div><div>О компании</div><div class="contractor-Dialog_About">'+
    field("ИНН",inn)+field("КПП",kpp)+'</div><div class="contractor-Persons">'+
    '<div data-qa="ContractorCard_Persons-OwnersBlock"><div data-qa="header"><div class="contractor-Persons__line">'+
    '<div><h2 data-qa="ContractorCard_Persons-View">Владельцы</h2><span>История изменений</span></div>'+
    '<div>ИНН</div></div><div class="contractor-Persons__line">Сумма, ₽</div></div></div></div></div>';
  for(const html of [tree,tree.replace('data-qa="header"','data-qa="row"'),tree.replace("Сумма, ₽",inn)]){
    await page.setContent(html);
    const card=await page.evaluate(scanSabyPrivateRegistryOwner,{inn});
    assert.equal(!!card.ownersInnColumn,tree===html);
    const x=menuAbout("События\nО компании");
    Object.assign(x.scope,card);
    assert.equal((await checkSabyReportNames(x)).ok,tree===html);
  }
});

test("the column comparison isolates one cause on the same captured card without returning owner data",async()=>{
  const {compareSabyOwnerColumn}=await import("../src/sabyReportNameCheck.js");
  const x=menuAbout("События\nО компании").scope;
  x.ownersInnColumn=true;
  x.text+="\nВладельцы\nИстория изменений\nИНН\nСумма, ₽\n%";
  const captured=JSON.stringify(x);
  assert.deepEqual(compareSabyOwnerColumn(x,inn,kpp),{before:"ambiguous_about_labels",
    after:"scoped_block",header_explains_ambiguity:true});
  assert.equal(JSON.stringify(x),captured);
  for(const sample of [{...x,ownersInnColumn:false},{...x,text:x.text+"\nИНН 7700000000"},
    {...x,text:x.text+"\nКПП 773301001"}]){
    const a=compareSabyOwnerColumn(sample,inn,kpp);
    assert.equal(a.header_explains_ambiguity,false);
    assert.equal(a.after,"ambiguous_about_labels");
  }
});
