import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import XLSX from "xlsx";
import {summarize} from "../scripts/saby-cold-diagnostics.mjs";
import {classify,filterShape,inspectCard,inspectFile,canInspect} from "../scripts/saby-cold-confirm.mjs";
import {readSabyIndividualOwner} from "../src/sabyIndividualLookup.js";

const inn="7707083893",kpp="770101001",ogrn="1027700132195";
const full="ООО Региональные перевозки и логистика",short="ООО РТ",title="РТ, ООО";
const route="https://profile.saby.ru/page/contractor-info?id=00000000-0000-0000-0000-000000000001";
const rev="b9be031f89d467006cf441e98d1f67f04a864ea2";
const hash=x=>createHash("sha256").update(x).digest("hex");
test("Ryazan 2/3/6 are three companies, never nine issues and never an Excel rejection",t=>{
  const d=fs.mkdtempSync(path.join(os.tmpdir(),"rr-confirm-"));
  t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
  const events=[{event:"SABY_CATALOG_AUTO_COMPLETE",status:"unavailable",code:"SABY_CATALOG_UI_BASELINE_UNSUPPORTED"}];
  for(const row of [1,2,3,4,5,6,7,8,9]){
    const target=[2,3,6].includes(row);
    const add=(event,extra)=>events.push({event,row,pass:"full",...extra});
    add("owner_check",{status:target?"card_legal_name_unverified":"verified",pair:"unique_requisite_pair",kpp_present:true,
      name_match:!target,head_tab:false,branch:false,ceased:false,ip:false});
    if(target){
      add("name_evidence",{part:"card",reason:"no_requisite_block"});
      add("SABY_INDIVIDUAL_LOOKUP",{stage:"report_name_check",reason:"saby_private_conflict",accepted:false});
      add("failed",{failure:{code:"card_legal_name_unverified"}});
      add("SABY_SECTION_REVIEW",{code:"card_legal_name_unverified"});
    }
  }
  fs.writeFileSync(d+"/events",events.map(x=>JSON.stringify(x)).join("\n"));
  const summary=classify(summarize(d+"/events"));
  assert.deepEqual(summary.cohort,[2,3,6]);
  assert.equal(summary.names.reasons.no_requisite_block,3);
  assert.equal(summary.xlsx.companies,0);
  assert.deepEqual(summary.catalog,["SABY_CATALOG_UI_BASELINE_UNSUPPORTED"]);
  fs.appendFileSync(d+"/events",'\n{"event":"SABY_SECTION_REVIEW","row":2,"pass":"retry","code":"card_legal_name_unverified"}');
  const more=classify(summarize(d+"/events"));
  assert.equal(more.names.companies,3);
  assert.equal(more.names.visits,4);
  assert.equal(more.names.reasons.card_legal_name_unverified,1);
});
test("no login for a paused run, repeated Save, pending transaction or catalog restoration",()=>{
  const ready={cp:{phase:"completed",saby_stats:{fullSweepCompleted:true}},trace:{unreadable:0,
    ui:{started:1,returned:1,repeated:0,unattributed:0}},report:{finished:true,revision:rev,prior_unchanged:true},
    catalog:{pending:false,restore_pending:false},orders:{pending:0,duplicate_inns:0,missing_name_files:0,tickets:1,
      acknowledged:1,parsed:0,rejected:1}};
  assert.ok(canInspect(ready));
  for(const change of [x=>x.cp.phase="saby",x=>x.trace.ui.repeated++,x=>x.catalog.pending=true,
    x=>x.catalog.restore_pending=true,x=>x.report.finished=false,x=>x.trace.unreadable++,x=>x.orders.pending++,
    x=>x.orders.missing_name_files++,x=>x.trace.ui.returned--,x=>x.orders.duplicate_inns++,
    x=>x.orders.acknowledged--,x=>x.cp.saby_stats.xlsxBlocked=true]){
    const x=structuredClone(ready);change(x);assert.equal(canInspect(x),false);
  }
});
test("unknown cloud labels never enter console output",()=>{
  const result=filterShape({rawChips:2,defaults:0,restrictions:[{field:"Status",label:"Действующие"},
    {field:"secret",label:inn}]});
  assert.deepEqual(result.restrictions,[["status","active"],["other","other"]]);
});
function file(){
  const b=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([["Наименование поля","Значение"],[],
    ["Полное название",full],["Краткое название",short],["ИНН",inn],["КПП",kpp],["ОГРН",ogrn]]),"О компании");
  const bytes=XLSX.write(b,{type:"buffer",bookType:"xlsx",compression:true});
  const at=new Date().toISOString();
  const t={state:"fallback",reason:"parse_failed",created_at:at,owner:{inn,kpp,name:title,source_url:route,verified_at:at},
    id:"case",receipt_key:"a".repeat(64),selected_request:{format:"xlsx",sections:["О компании"],fleet_unavailable:true}};
  const r={version:1,id:t.id,receipt_key:t.receipt_key,inn,reason:"SABY_EXPORT_IDENTITY_MISMATCH_FULL_SHORT_NAME",
    file_sha256:hash(bytes),byte_count:bytes.length};
  const evidence={owner:{...t.owner,verified:true},index:null,mode:"export_first_passive",navigation_total:null,observed_at:at};
  return {bytes,t,r,evidence};
}
test("a real rejected workbook must belong to this terminal receipt and retain its original hash",()=>{
  const {bytes,t,r,evidence}=file(),copy=structuredClone(t);
  const review=inspectFile(t,r,bytes,evidence);
  assert.equal(review.flags.owner_match,"short");
  assert.throws(()=>inspectFile(t,r,bytes,{...evidence,observed_at:"2020-01-01"}),/REJECTION_CHANGED/);
  assert.equal(review.flags.explicit_form_match,true);
  for(const altered of [{inn:"0"},{receipt_key:"b".repeat(64)},{id:"another"},{byte_count:1},{file_sha256:"0".repeat(64)}])
    assert.throws(()=>inspectFile(t,{...r,...altered},bytes),/FILE_BINDING/);
  assert.throws(()=>inspectFile({...t,state:"uncertain"},r,bytes),/FILE_BINDING/);
  assert.throws(()=>review.verify({ok:false}),/DIAG_PROOF/);
  assert.equal(r.file_sha256,hash(bytes));assert.deepEqual(t,copy);
});
async function fixture(){
  const scope={title,text:[title,"Реквизиты","История изменений","ИНН",inn,"КПП",kpp].join("\n"),about:{inn,kpp}};
  const calls=[];
  const profile="https://saby.ru/profile/"+inn+"-"+kpp;
  const tab={url:()=>profile,goto:async url=>{
    assert.equal(url,profile);calls.push("profile");return {status:()=>200};
  },waitForTimeout:async()=>{},evaluate:async()=>({title,body:["Реквизиты","Название",full,
    "ИНН",inn,"КПП",kpp,"ОГРН",ogrn].join("\n")})};
  const browser={newContext:async()=>({newPage:async()=>tab,on(){},route(){},routeWebSocket(){},close:async()=>{}})};
  const p={url:()=>route,context:()=>({browser:()=>browser}),waitForTimeout:async()=>{},evaluate:async()=>scope};
  const row={"ИНН":inn,"Организация":full,__evidence:{}};
  const card=await readSabyIndividualOwner(p,inn);
  return {p,row,card,scope,calls};
}
test("changed private route and foreign receipt fail before reading a public page",async()=>{
  const f=await fixture();assert.ok(f.card);
  const {t,r,bytes,evidence}=file();
  const workbook=inspectFile(t,r,bytes,evidence);
  workbook.owner={...workbook.owner,kpp:"770201001"};
  assert.equal((await inspectCard({...f,workbook})).skip,"receipt_owner_changed");
  f.p.url=()=>"about:blank";
  assert.equal((await inspectCard(f)).skip,"owner_not_eligible");assert.deepEqual(f.calls,[]);
});
// The VPS launcher provides the exact archived private readers. Ordinary
// checkouts do not expose them as application APIs.
if(process.env.RR_COLD_COMPARE_READERS==="1"){
  const old=await import("../src/sabyColdBaseReader.js"),current=await import("../src/sabyColdCandidateReader.js");
  test("same snapshot differential includes the exact stop heading and no raw identifiers",async()=>{
    const f=await fixture(),out=await inspectCard({...f,old,current});
    assert.equal(out.original,"no_requisite_block");assert.equal(out.candidate,"dom_pair");
    assert.equal(out.headings[0].end,"history");assert.equal(out.headings[0].stop,0);
    assert.equal(out.check,"saby_public_pair");assert.equal(out.confirmed,true);
    assert.deepEqual(f.calls,["profile"]);
    for(const secret of [inn,kpp,ogrn,title,full,route])assert.ok(!JSON.stringify(out).includes(secret));
    delete f.scope.about;
    const unproved=await inspectCard({...f,old,current});
    assert.equal(unproved.confirmed,false);assert.equal(unproved.detail,"no_requisite_block");
    assert.deepEqual(f.calls,["profile"]);
  });
  test("strict replay confirms an unchanged original XLSX in memory without touching its receipt",async()=>{
    const f=await fixture(),{bytes,t,r,evidence}=file(),copy=structuredClone(t);
    const workbook=inspectFile(t,r,bytes,evidence);
    f.row.Организация=short;
    const result=await inspectCard({...f,old,current,workbook});
    assert.equal(result.confirmed,true,JSON.stringify(result));assert.equal(result.check,"saby_public_pair");
    assert.deepEqual(f.calls,["profile"]);assert.deepEqual(t,copy);assert.equal(hash(bytes),r.file_sha256);
  });
}
