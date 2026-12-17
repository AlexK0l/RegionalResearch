import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import os from "node:os";
import path from "node:path";
import XLSX from "xlsx";
import {createSabyReviewNavigation,trySabyReviewRoute} from "../src/sabyReviewNavigation.js";
import {openSabyIndividualCard} from "../src/sabyIndividualLookup.js";
import {openSabyCompanyRegistry,sabyRegistryAccount} from "../src/sabyCompanyRegistry.js";
import {lookupSabyRegistrationHint,eligibleRegistrationHint} from "../src/sabyRegistrationHint.js";
import {parseSabyReportOnce,checkSabyReportNames} from "../src/sabyReportNameCheck.js";
import {parseSabyExportPilot} from "../src/sabyExportPilot.js";
import {createSabyStage12ExcelSession} from "../src/sabyStage12ExcelPipeline.js";

const inn="7707083893",kpp="770101001",ogrn="1027700132195";
const title="РТ, ООО",full="ООО Регион Тест",short="ООО РТ";
const route="https://profile.saby.ru/page/contractor-info?id=00000000-0000-0000-0000-000000000001";
const catalog="https://profile.saby.ru/page/company-list-prof";
const card={inn,kpp,title,route,branch:false,headTab:false,ceased:false};
const hash=x=>createHash("sha256").update(x).digest("hex");
const candidate={inn,kpp,ogrn,name:short,payload_hash:"a".repeat(64)};
const source=()=>({"ИНН":inn,"Организация":full,__evidence:{}});
const context=()=>({baselineState:{},account:"fixture",sweepId:"scope"});
const task=(row,phase="full")=>({inn,row,key:phase+":"+inn,sections:{contacts:true}});
const nav=(ctx,row,phase)=>createSabyReviewNavigation(ctx)(task(row,phase));
const privateText=["Реквизиты","ИНН",inn,"КПП",kpp].join("\n");
const record=["Реквизиты","Полное название",full,"Краткое название",short,"ИНН",inn,"КПП",kpp,"ОГРН",ogrn].join("\n");
const settings={reportNameCheck:true,publicIdentityFallback:true,exportFirstResult:true};

function fakeBrowser({rows=1,initial=catalog,scopedText=privateText}={}){
  const actions=[],events=[];
  let url=initial,submitted=false;
  const locator={
    filter(){return this;},count:async()=>1,isEditable:async()=>true,
    fill:async value=>{assert.equal(value,inn);actions.push("fill");},
    press:async key=>{assert.equal(key,"Enter");submitted=true;},
    nth(){return this;},boundingBox:async()=>({width:200,height:28}),
    click:async()=>{actions.push("result");url=route;}
  };
  const page={on(){},off(){},url:()=>url,locator:()=>locator,waitForTimeout:async()=>{},
    goto:async u=>{actions.push(u===route?"direct":"catalog");url=u;submitted=false;return {status:()=>200};},
    evaluate:async fn=>{
      if(fn.name==="inspectDirectSabyCatalogDOM")return {inputExact:submitted,busy:false,panelOpen:false,
        serviceError:false,visibleRows:rows,innCells:rows,chips:0,capped:false,explicitEmpty:false,restrictions:[],
        gridStamp:submitted?"one":"initial",rows:submitted?Array.from({length:rows},()=>({display:title,branch:false})):[]};
      actions.push("private");
      return {title,text:scopedText,headings:[title]};
    },
    context:()=>({browser:()=>({newContext:async()=>({route(){},routeWebSocket(){},on(){},close:async()=>{},newPage:async()=>{
      let current;
      return {goto:async u=>{assert.equal(new URL(u).hostname,"saby.ru");
          actions.push("public");current="https://saby.ru/";return {status:()=>200};},
        url:()=>current,evaluate:async()=>record,close:async()=>{}};
    }})})})};
  return {page,actions,events,options:{emit:x=>events.push(x)}};
}

test("a review route is one-use and scoped to a single invocation, authenticated account and unchanged original row",()=>{
  const ctx=context(),row=source();
  const remember=()=>assert.ok(nav(ctx,row).remember(row,card));
  remember();
  assert.equal(nav(ctx,structuredClone(row),"retry").take(row),null);
  assert.equal(nav(context(),row,"retry").take(row),null);
  assert.equal(nav(ctx,row,"retry").take(row).route,route);
  assert.equal(nav(ctx,row,"retry").take(row),null);
  assert.equal(nav(ctx,row,"recovery"),null);
  remember();row.Организация=short;
  assert.equal(nav(ctx,row,"retry").take(row),null);
  row.Организация=full;remember();
  assert.equal(nav({...ctx,account:"other"},row,"retry").take(row),null);
  remember();
  assert.equal(nav({...ctx,sweepId:"other"},row,"retry").take(row),null);
  assert.deepEqual(ctx.baselineState,{});
  assert.deepEqual(row,source());
});

test("no navigation for branch, ceased, untrusted URL, head tab or invalid KPP",()=>{
  const row=source(),access=nav(context(),row);
  for(const delta of [{route:route+"&v=1"},{route:route.replace("saby.ru","example.test")},
      {branch:true},{headTab:true},{ceased:true},{kpp:"000002001"},{title:""},{inn:"7707083894"}])
    assert.equal(access.remember(row,{...card,...delta}),false);
});

test("changed live title, KPP, route or status cannot return a review hit and a 429 stops the search",async()=>{
  for(const delta of [{route:route+"#fleet"},{branch:true},{ceased:true},{headTab:true},{kpp:"771101001"},
    {inn:"7707083894"},{title:full}]){
    const {page}=fakeBrowser();
    assert.equal(await trySabyReviewRoute(page,card,async()=>({...card,...delta}),15000),null);
  }
  for(const status of [401,403,429,503]){
    const {page}=fakeBrowser();page.goto=async()=>({status:()=>status});
    assert.deepEqual(await trySabyReviewRoute(page,card,()=>assert.fail(),5000),{blocked:true});
  }
  const {page}=fakeBrowser();
  page.goto=async()=>{throw Error("timeout");};
  assert.equal(await trySabyReviewRoute(page,card,()=>assert.fail(),5000),null);
});

test("cold lookup records only an observed route, rotation retries without the grid and requires current Saby proof",async()=>{
  const ctx=context(),row=source(),a=fakeBrowser({initial:"about:blank"});
  await assert.rejects(openSabyIndividualCard(a.page,row,{...settings,reviewNav:nav(ctx,row)},a.options),
    e=>e.code==="card_legal_name_unverified"&&e.scope==="company");
  assert.ok(a.events.some(e=>e.stage==="cold_catalog_probe"&&e.ready));
  for(const [stage,keys] of [
    ["catalog_ready",["navigation_ms","catalog_ms"]],
    ["inn_submitted",["field_find_ms","field_fill_ms","field_press_ms"]],
    ["own_card",["result_click_ms","owner_wait_ms"]]
  ]){
    const sample=a.events.find(e=>e.stage===stage);
    for(const k of keys)assert.ok(Number.isInteger(sample[k])&&sample[k]>=0,k);
  }
  const query=a.events.find(e=>e.stage==="query_result");
  assert.equal(query.exact_dispatch_observed,false);
  assert.equal(query.exact_response_settled,false);
  assert.ok(a.events.some(e=>e.stage==="name_retry_route_recorded"));
  assert.deepEqual(a.actions.slice(0,3),["catalog","fill","result"]);
  const b=fakeBrowser({scopedText:record});
  const out=await openSabyIndividualCard(b.page,row,{...settings,reviewNav:nav(ctx,row,"retry"),
    lookupRegistration:async()=>candidate},b.options);
  assert.equal(out.identity.verification,"registered_saby_private_requisites");
  assert.equal(out.verifiedRoute,route);
  assert.deepEqual(b.actions.filter(x=>x!=="private"),["direct"]);
  assert.ok(b.actions.filter(x=>x==="private").length>=6);
  assert.equal(b.events.some(e=>e.stage==="name_retry_route"&&e.hit),true);
  assert.ok(!JSON.stringify(b.events).includes(route));
  assert.deepEqual(row,source());
});

test("a hit with no fresh proof is still a review, and a mounted route needs no navigation",async()=>{
  const ctx=context(),row=source(),a=fakeBrowser({initial:route});
  nav(ctx,row).remember(row,card);
  await assert.rejects(openSabyIndividualCard(a.page,row,{...settings,reviewNav:nav(ctx,row,"retry")},a.options),
    e=>e.code==="card_legal_name_unverified");
  assert.deepEqual(a.actions.filter(x=>x!=="private"),["public"]);
});

test("a failed shortcut falls through to the normal exact INN search; multiple rows cannot create a shortcut",async()=>{
  const ctx=context(),row=source(),a=fakeBrowser();
  nav(ctx,row).remember(row,card);
  a.page.goto=async()=>({status:()=>404});
  await assert.rejects(openSabyIndividualCard(a.page,row,{...settings,reviewNav:nav(ctx,row,"retry")},a.options),
    e=>e.code==="card_legal_name_unverified");
  assert.deepEqual(a.actions.slice(0,2),["fill","result"]);
  const b=fakeBrowser({rows:2});let count=0;
  b.page.locator=selector=>{const input=selector.includes("input");
    return {filter(){return this;},count:async()=>input?1:2,isEditable:async()=>true,fill:async()=>{},press:async()=>{count++;},
      nth(){return this;},boundingBox:async()=>({width:200,height:28}),click:async()=>b.page.goto(route)};};
  const evaluate=b.page.evaluate;
  b.page.evaluate=async fn=>{const r=await evaluate(fn);
    if(fn.name==="inspectDirectSabyCatalogDOM"&&count){r.inputExact=true;r.gridStamp="two";r.rows=[{display:title,branch:false},{display:title,branch:true}];}
    return r;};
  await assert.rejects(openSabyIndividualCard(b.page,row,{...settings,reviewNav:nav(ctx,row)},b.options),
    e=>e.code==="card_legal_name_unverified");
  assert.equal(nav(ctx,row,"retry").take(row),null);
});

test("registry hint checks account, competing branches and body digest in read-only SQLite",async t=>{
  const dir=mkdtempSync(path.join(os.tmpdir(),"rr-reg-")),filename=path.join(dir,"db.sqlite");
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const login="fixture",account=sabyRegistryAccount(login),env={SABY_COMPANY_REGISTRY_PATH:filename};
  const add=delta=>{
    const r=openSabyCompanyRegistry({filename,account});
    try{r.importSource({kind:"bulk",scope:"all",sourceRef:"fixture",digest:hash(JSON.stringify(delta)),
      rows:[{inn,kpp,ogrn,name:short,phones:[],emails:[],employees:null,revenue_rub:null,revenue_year:null,
        fleet_status:"unknown",fleet_count:null,route:null,verified_at:null,raw:{},...delta}]});}
    finally{r.close();}
  };
  add({});
  const original=hash(readFileSync(filename));
  assert.equal(await lookupSabyRegistrationHint({env,login:"other",inn}),null);
  const x=await lookupSabyRegistrationHint({env,login,inn});
  assert.equal(x.ogrn,ogrn);assert.equal(x.kpp,kpp);
  assert.equal(hash(readFileSync(filename)),original);
  const db=new DatabaseSync(filename);
  try{
    db.exec("UPDATE payloads SET body=body||' '");
    await assert.rejects(lookupSabyRegistrationHint({env,login,inn}),/OBSERVATION_HASH/);
    db.exec("UPDATE payloads SET body=rtrim(body)");
  }finally{db.close();}
  add({kpp:"771101001"});
  assert.equal(await lookupSabyRegistrationHint({env,login,inn}),null);
});

test("a catalog number cannot override branch, owner, explicit ID or conflicting evidence",()=>{
  const check=(row,extra={})=>eligibleRegistrationHint({row,inn,kpp,title,candidate:{...candidate,...extra}});
  assert.equal(check(source()).ogrn,ogrn);
  for(const delta of [{inn:"7707083894"},{kpp:"771101001"},{ogrn:"1027700132196"},{name:"ООО Другая"},
      {name:"АО РТ"},{name:"ООО РТ, филиал"},{payload_hash:"untrusted"}])assert.equal(check(source(),delta),null);
  for(const evidence of [{legal_identity_conflicts:["old"]},
    {identity_verification:{inn:"7707083894"}},{saby_navigation_hint:{inn,kpp:"771101001"}}])
    assert.equal(check({...source(),__evidence:evidence}),null);
  assert.equal(check({...source(),ОГРН:"1027700132196"}),null);
});

function spreadsheet(){
  const book=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([["Наименование поля","Значение"],[],
    ["Полное название",full],["Краткое название",short],["ИНН",inn],["КПП",kpp],["ОГРН",ogrn],
    ["Численность сотрудников","12 чел."]]),"О компании");
  return XLSX.write(book,{type:"buffer",bookType:"xlsx",compression:true});
}
test("a matched catalog hint can reparse the identical download only with exact Saby names and a stable private card",async()=>{
  const x=fakeBrowser({initial:route}),row={...source(),Организация:short},bytes=spreadsheet();
  const at=new Date().toISOString(),owner={inn,kpp,name:title,source_url:route,verified_at:at};
  const ticket={state:"submitted",receipt_key:"a".repeat(64),created_at:at,owner,
    selected_request:{format:"xlsx",sections:["О компании"],fleet_unavailable:true}};
  const evidence={owner:{...owner,verified:true},index:null,mode:"export_first_passive",navigation_total:null,observed_at:at};
  const before=structuredClone(ticket),digest=hash(bytes),cfg={row,page:x.page,bytes,ticket,evidence,enabled:true,
    lookupRegistration:async()=>candidate,parse:parseSabyExportPilot};
  const result=await parseSabyReportOnce(cfg);
  assert.equal(result.file_sha256,digest);assert.equal(hash(bytes),digest);assert.deepEqual(ticket,before);
  assert.equal(result.registered_name_check.catalog_payload_sha256,candidate.payload_hash);
  assert.equal(result.identity.reported_full_name,full);
  assert.deepEqual(x.actions,["private","private","private"]);
  for(const delta of [{name:"ООО Чужая"},{kpp:"771101001"},{name:"АО РТ"},{payload_hash:"invalid"}])
    await assert.rejects(parseSabyReportOnce({...cfg,lookupRegistration:async()=>({...candidate,...delta})}),/FULL_SHORT_NAME/);
  for(const state of ["uncertain","fallback","parsed","ready","reserved"])
    await assert.rejects(parseSabyReportOnce({...cfg,ticket:{...ticket,state},lookupRegistration:()=>assert.fail()}),/FULL_SHORT_NAME/);
  assert.deepEqual(ticket,before);
});

test("unavailable catalog and stale annual reports never authorize a substitute",async()=>{
  for(const stale of [false,true]){
    const {page,actions}=fakeBrowser({initial:route}),row=source();
    if(stale)row.__evidence.girbo_finance_backfill={source:"GIR_BO"};
    let n=0;
    const out=await checkSabyReportNames({page,inn,kpp,title,row,route,lookupRegistration:async()=>{
      n++;throw Error("unavailable");}});
    assert.equal(out.ok,false);
    assert.equal(n,1);assert.deepEqual(actions,["private"]);
  }
});

test("owner window passes the one-use hint across browser rotation only with both flags and no Save",async()=>{
  for(const flag of ["true","false"]){
    const baselineState={},row=source(),events=[];
    for(const phase of ["full","retry"]){
      const session=await createSabyStage12ExcelSession({page:{url:()=>catalog,bringToFront:async()=>{}},context:{},
        env:{SABY_STAGE12_LOOKUP_OVERLAP:"owner",SABY_STAGE12_REPORT_NAME_CHECK_ENABLED:"true",
          SABY_STAGE12_REVIEW_NAVIGATION_ENABLED:flag},settings:{login:"fixture",publicIdentityFallback:true},
        sweepId:"same",baselineState,sessionReady:async()=>true,transferPreflight:async()=>({ok:true}),
        openStore:async()=>({canSave:()=>true,excludedKeys:()=>[],ticketFor:()=>null,close:async()=>{},
          queue:{reserve:()=>assert.fail()}}),makeAdapter:()=>({submit:()=>assert.fail()}),
        collectCard:async(page,r,s)=>{
          if(phase==="full")events.push(s.reviewNav?.remember(r,card)??false);
          else events.push(s.reviewNav?.take(r)?.route??null);
          return {ok:true};
        }});
      try{
        const out=await session.collectWindow([task(row,phase)]);
        assert.equal(out.outcomes[0]?.record?.ok,true);
      }finally{await session.close();}
    }
    assert.deepEqual(events,flag==="true"?[true,route]:[false,null]);
    assert.deepEqual(baselineState,{});
  }
});

test("failed full/short comparisons expose only structural diagnostics, with identical failure status",async()=>{
  const {parseSabyExportXlsx}=await import("../src/sabyExportWorkbook.js");
  for(const [name,match] of [[title,"short"],[full,"full"],["ООО Другая","neither"]]){
    assert.throws(()=>parseSabyExportXlsx(spreadsheet(),{inn,kpp,name}),e=>{
      assert.equal(e.message,"SABY_EXPORT_IDENTITY_MISMATCH_FULL_SHORT_NAME");
      assert.deepEqual(e.nameReview,{owner_match:match,explicit_form_match:true,
        abbreviation_pattern:true,ogrn_present:true});
      assert.ok(!JSON.stringify(e).includes(title));
      return true;
    });
  }
});

test("historical diagnostic checks the original terminal ticket and digest, never replays a different file or receipt",async()=>{
  const {inspectRejectedCopy}=await import("../scripts/saby-review-coverage.mjs");
  const bytes=spreadsheet(),owner={inn,kpp,name:title};
  const ticket={id:"00000000-0000-0000-0000-000000000001",state:"fallback",reason:"parse_failed",
    owner,receipt_key:"b".repeat(64),selected_request:{format:"xlsx",sections:["О компании"],fleet_unavailable:true}};
  const artifact={version:1,id:ticket.id,inn,receipt_key:ticket.receipt_key,
    reason:"SABY_EXPORT_IDENTITY_MISMATCH_FULL_SHORT_NAME",byte_count:bytes.length,file_sha256:hash(bytes)};
  const before=structuredClone(ticket);
  assert.equal(inspectRejectedCopy(bytes,ticket,artifact).owner_match,"short");
  const other=Buffer.from(bytes);other[1]^=1;
  assert.throws(()=>inspectRejectedCopy(other,ticket,artifact),/FILE_BINDING/);
  for(const delta of [{state:"submitted"},{state:"uncertain"},{receipt_key:"c".repeat(64)},{reason:"expired"}])
    assert.throws(()=>inspectRejectedCopy(bytes,{...ticket,...delta},artifact),/FILE_BINDING/);
  assert.deepEqual(ticket,before);
});

test("phase timings are counted once across the continuation, excluding unrelated or incomplete logs",async()=>{
  const {reviewTimings}=await import("../scripts/saby-review-coverage.mjs");
  const line=(k,v)=>"node: ["+k+"] "+JSON.stringify(v);
  const logs=(id,phase,ms)=>[line("JOB_START",{id,mode:"saby_only"}),
    line("SABY_SECTION_REVIEW",{inn,phase,code:"card_legal_name_unverified"}),
    line("SABY_SECTION_TIMING",{inn,phase,visit_ms:ms}),line("JOB_FINISH",{id})];
  const lines=[...logs("first","full",150),...logs("other","full",400),...logs("second","retry",70)];
  const read=l=>reviewTimings(l,["first","second"],["full:"+inn,"retry:"+inn]);
  assert.deepEqual(await read(lines),{timing:{complete:true,visits:2,repeat_name_reviews:1,
    repeat_name_ms:70,all_retry_ms:70},companies:[inn]});
  assert.equal((await read(lines.slice(0,6))).timing.complete,false);
  assert.equal((await read([...lines,...lines])).timing.complete,false);
});
