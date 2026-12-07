import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import XLSX from "xlsx";
import {parseSabyBulkCompanyWorkbook,SABY_BULK_COLUMNS,normalizeSabyBulkRow} from "../src/sabyBulkCompanyWorkbook.js";
import {openSabyCompanyRegistry,sabyRegistryDigest,sabyRegistryAccount,projectSabyRegistryCheckpointRow,
  auditSabyRegistryCoverage,applySabyRegistryNavigation} from "../src/sabyCompanyRegistry.js";
const inn="6221003459",other="1000002634",kpp="622101001",name="Имени Куйбышева, АО",at="2026-12-04T10:43:58.466Z";
const route="https://profile.saby.ru/page/contractor-info?anchor=about&tab=all&page=public&local=false&id=07a74800-ce94-11e0-a2df-00bf8f912283";
function raw(over={}){
  return {...Object.fromEntries(SABY_BULK_COLUMNS.map(k=>[k,null])),
    "Название":name,"ИНН":inn,"КПП":kpp,"Телефоны":"+7 (4912) 12-34-56, +7 (4912) 12-34-57",
    email:"one@example.org, two@example.org","Выручка":100000,"Количество сотрудников":20,...over};
}
function workbook(rows,header=SABY_BULK_COLUMNS){
  const wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([header,...rows.map(r=>header.map(k=>r[k]))]),"Таблица");
  return XLSX.write(wb,{type:"buffer",bookType:"xlsx",compression:true});
}
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"saby-registry-")),file=path.join(dir,"registry.sqlite"),account=sabyRegistryAccount("fixture");
  const registry=openSabyCompanyRegistry({filename:file,account});
  t.after(()=>{registry.close();fs.rmSync(dir,{recursive:true,force:true});});
  return {registry,file,account};
}
function bulk(registry,rows,scope="fleet_any",region="Рязанская область"){
  const p=parseSabyBulkCompanyWorkbook(workbook(rows),{fleetFiltered:scope==="fleet_any"});
  return registry.importSource({kind:"bulk",scope,region,sourceRef:"fixture.xlsx",...p});
}
const target=()=>({"ИНН":inn,"Организация":name,"КПП":kpp});
test("real standard columns, comma contacts, unknown revenue year, negative headcount and no inferred zero",()=>{
  const p=parseSabyBulkCompanyWorkbook(workbook([raw({"Количество сотрудников":-3,"Выручка":-171000})]),{fleetFiltered:true});
  assert.equal(p.rows.length,1);const r=p.rows[0];
  assert.equal(r.employees,null);assert.equal(r.revenue_rub,null);assert.equal(r.revenue_year,null);
  assert.equal(r.raw["Количество сотрудников"],-3);assert.equal(r.fleet_status,"filter_positive");
  assert.equal(r.fleet_count,null);assert.equal(r.route,null);assert.equal(r.phones.length,2);assert.equal(r.emails.length,2);
  assert.equal(normalizeSabyBulkRow(raw()).fleet_status,"unknown");
  assert.throws(()=>parseSabyBulkCompanyWorkbook(workbook([raw({"ИНН":"1234567890"})])),/IDENTITY/);
  assert.throws(()=>parseSabyBulkCompanyWorkbook(workbook([raw(),raw()])),/DUPLICATE/);
  assert.throws(()=>parseSabyBulkCompanyWorkbook(workbook([raw()],SABY_BULK_COLUMNS.slice(1))),/HEADER/);
});
test("immutable repeat import, scope conflict, account isolation, general-list absence isn't zero",t=>{
  const {registry,file,account}=fixture(t);
  const a=bulk(registry,[raw()]);
  assert.equal(a.inserted,1);
  assert.equal(bulk(registry,[raw()]).inserted,0);
  assert.throws(()=>bulk(registry,[raw()],"all"),/SOURCE_METADATA_CONFLICT/);
  assert.equal(registry.resolve(target()).fleet,"positive");
  assert.equal(registry.resolve({"ИНН":other,"Организация":"Кемь-ЛЕС, ООО"}).status,"missing");
  const separate=openSabyCompanyRegistry({filename:file,account:sabyRegistryAccount("other"),readOnly:true});
  try{assert.equal(separate.resolve(target()).status,"missing");}finally{separate.close();}
  assert.deepEqual(registry.summary(),{sources:1,observations:1,companies:1});
});
test("global competing phone claims and mismatched owner block automatic reuse",t=>{
  const {registry}=fixture(t);
  bulk(registry,[raw(),raw({"ИНН":other,"Название":"Кемь-ЛЕС, ООО","КПП":"100001001","Телефоны":"+7 (4912) 12-34-56"})]);
  const r=registry.resolve(target());
  assert.equal(r.phones.length,1);assert.equal(r.blocked_phones,1);
  assert.equal(registry.resolve({...target(),"КПП":"622102001"}).status,"review");
  assert.equal(registry.resolve({...target(),"Организация":"Другая компания, ООО"}).status,"review");
  const result={direct_buyers:[target(),{"ИНН":other,"Организация":"Кемь-ЛЕС, ООО","Телефон":"+7 (4912) 12-34-57"}],intermediaries:[],leasing:[]};
  const original=structuredClone(result);
  assert.equal(auditSabyRegistryCoverage(registry,result).phone_candidates,0);
  assert.deepEqual(result,original);
});
test("historical exact route reused without factual promotion, conflicting route blocks reuse",t=>{
  const {registry}=fixture(t);
  const row=target();row.__evidence={saby_navigation_hint:{inn,name,kpp,source_url:route,verified_at:at}};
  const p=projectSabyRegistryCheckpointRow(row);
  assert.equal(p.route,route);assert.equal(p.fleet_status,"unknown");assert.deepEqual(p.phones,[]);
  const add=(p,ref)=>registry.importSource({kind:"checkpoint",scope:"verified_saby",sourceRef:ref,digest:sabyRegistryDigest(JSON.stringify(p)),rows:[p]});
  add(p,"first");
  const dest=target();
  assert.equal(applySabyRegistryNavigation(registry,[{row:dest}]).applied,1);
  assert.equal(dest.__evidence.saby_navigation_hint.source_url,route);
  assert.equal(dest.__evidence.saby,undefined);
  assert.equal(dest["Телефон"],undefined);
  add({...p,route:route.replace("07a74800","07a74801")},"second");
  assert.equal(registry.resolve(target()).status,"review");
});

test("repeated historic source references share the immutable detailed payload",t=>{
  const {registry}=fixture(t),row=target();
  row.__evidence={saby_navigation_hint:{inn,name,kpp,source_url:route,verified_at:at}};
  const p=projectSabyRegistryCheckpointRow(row),digest=sabyRegistryDigest(JSON.stringify(p));
  for(let i=0;i<3;i++)registry.importSource({kind:"checkpoint",scope:"verified_saby",sourceRef:"checkpoint-"+i,digest,rows:[p]});
  assert.equal(registry.summary().observations,3);
  const a=registry.resolve(target());
  assert.equal(a.observations.length,1);
  assert.equal(a.observations[0].raw,undefined);
  assert.deepEqual(registry.observation({sourceId:a.observations[0].source.id,payloadHash:a.observations[0].source.payload_hash}),p);
});

test("opt-in permanent navigation does not touch the live cursor or merge historical contacts",async t=>{
  const {lookupSabyRegistryNavigation,saveSabyRegistryRow}=await import("../src/sabyCompanyRegistryRuntime.js");
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"saby-registry-runtime-"));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const env={SABY_COMPANY_REGISTRY_PATH:path.join(dir,"registry.sqlite"),SABY_LOGIN:"fixture"};
  const row=target();row.__evidence={saby_navigation_hint:{inn,name,kpp,source_url:route,verified_at:at}};
  assert.equal(saveSabyRegistryRow(env,row,{sweepId:"sweep"}),null);
  assert.equal(fs.existsSync(env.SABY_COMPANY_REGISTRY_PATH),false);
  env.SABY_COMPANY_REGISTRY_ENABLED="true";
  assert.equal(saveSabyRegistryRow(env,row,{sweepId:"sweep"}).inserted,1);
  assert.equal(saveSabyRegistryRow(env,row,{sweepId:"sweep"}).inserted,0);
  const next=target();
  assert.equal(lookupSabyRegistryNavigation(env,[{row:next}]).applied,1);
  assert.equal(next.__evidence.saby_navigation_hint.source_url,route);
  assert.equal(next["Телефон"],undefined);
  assert.equal(next.__evidence.saby,undefined);
});
