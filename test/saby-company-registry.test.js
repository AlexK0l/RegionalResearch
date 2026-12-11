import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import XLSX from "xlsx";
import {parseSabyBulkCompanyWorkbook,SABY_BULK_COLUMNS,normalizeSabyBulkRow} from "../src/sabyBulkCompanyWorkbook.js";
import {createSabyStage12PhoneClaims} from "../src/sabyStage12PhoneClaims.js";
import {sabyRegistryBulkPolicy,planSabyRegistryBulkFields,applySabyRegistryBulkPlan,storedBulkRegistryConflicts} from "../src/sabyCompanyRegistryBulk.js";
import {storedSabyBulkEvidence,sabyBulkOwnerConflict} from "../src/sabyCompanyRegistryBulkEvidence.js";
import {auditSabyRegistryOptimization} from "../src/sabyCompanyRegistryOptimizationAudit.js";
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


function bulkSource(registry,rows,{scope="fleet_any",observedAt=null}={}){
  const values=rows.map(r=>normalizeSabyBulkRow(r,{fleetFiltered:scope==="fleet_any"}));
  const digest=sabyRegistryDigest(JSON.stringify(rows));
  registry.importSource({kind:"bulk",scope,region:"fixture",sourceRef:digest,digest,observedAt,rows:values});
  return digest;
}
function bulkPolicy(...hashes){
  return sabyRegistryBulkPolicy({SABY_COMPANY_REGISTRY_ENABLED:"true",SABY_COMPANY_REGISTRY_BULK_ENABLED:"true",
    SABY_COMPANY_REGISTRY_UNDATED_BULK_SHA256:hashes.join(","),
    SABY_COMPANY_REGISTRY_UNDATED_BULK_VALID_UNTIL:"2099-01-01T00:00:00Z"});
}
test("bulk data fills exact missing fields only, never invents dated finance or fresh card evidence",t=>{
  const {registry}=fixture(t),digest=bulkSource(registry,[raw()]);
  assert.equal(planSabyRegistryBulkFields({registry,row:target(),policy:bulkPolicy()}).disposition,"no_fresh_source");
  const policy=bulkPolicy(digest),row=target();
  assert.equal(planSabyRegistryBulkFields({registry,row:target(),policy,now:Date.parse("2099-01-02T00:00:00Z")}).disposition,"no_fresh_source");
  assert.throws(()=>sabyRegistryBulkPolicy({SABY_COMPANY_REGISTRY_ENABLED:"true",SABY_COMPANY_REGISTRY_BULK_ENABLED:"true",
    SABY_COMPANY_REGISTRY_UNDATED_BULK_SHA256:digest}),/POLICY/);
  assert.equal(planSabyRegistryBulkFields({registry,row:{...row,"КПП":""},policy}).disposition,"target_kpp_unknown");
  assert.equal(planSabyRegistryBulkFields({registry,row:{...row,"КПП":"999999999"},policy}).disposition,"owner_conflict");
  const p=planSabyRegistryBulkFields({registry,row,policy});
  assert.equal(p.disposition,"apply");
  assert.deepEqual(applySabyRegistryBulkPlan(row,p),{phoneAdded:true,emailAdded:true,employeesAdded:true});
  assert.equal(row["Численность"],20);assert.equal(row["Выручка последнего подтвержденного года"],undefined);
  assert.equal(row.__evidence.saby,undefined);
  assert.equal(row["Наличие транспорта"],undefined);
  const saved=storedSabyBulkEvidence(row);
  assert.equal(saved.sources[0].workbook_sha256,digest);assert.equal(saved.sources[0].observed_at,null);
  assert.equal(saved.added_phones.length,2);
  assert.equal(planSabyRegistryBulkFields({registry,row,policy}).disposition,"already_applied");
  assert.equal(sabyBulkOwnerConflict(row,{inn,kpp:"999999999",verified:true}),true);
  assert.equal(sabyBulkOwnerConflict(row,{inn,kpp,verified:true}),false);
  assert.equal(sabyBulkOwnerConflict(row,{inn,kpp:"999999999",verified:false}),false);
  const existing={...target(),"Телефон":"74951111111","Электронная почта":"original@example.org","Численность":77};
  assert.equal(planSabyRegistryBulkFields({registry,row:existing,policy}).disposition,"not_needed");
});
test("dated bulk age, hash policy and conflicting exact staff counts remain explicit",t=>{
  const {registry}=fixture(t),now=Date.parse("2026-12-07T12:00:00Z");
  bulkSource(registry,[raw()],{observedAt:"2026-10-01T12:00:00Z"});
  assert.equal(planSabyRegistryBulkFields({registry,row:target(),policy:bulkPolicy(),now}).disposition,"no_fresh_source");
  const digest=bulkSource(registry,[raw({"Количество сотрудников":21})],{observedAt:"2026-12-07T11:00:00Z"});
  const p=planSabyRegistryBulkFields({registry,row:target(),policy:bulkPolicy(digest),now});
  assert.equal(p.disposition,"apply");assert.equal(p.employees,null);
  const env={SABY_COMPANY_REGISTRY_ENABLED:"true",SABY_COMPANY_REGISTRY_BULK_ENABLED:"true"};
  assert.equal(sabyRegistryBulkPolicy({...env,SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE:"retry"}),null);
  assert.ok(sabyRegistryBulkPolicy({...env,SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE:"registry_retry"}));
  assert.throws(()=>sabyRegistryBulkPolicy({...env,SABY_COMPANY_REGISTRY_UNDATED_BULK_SHA256:"bad"}),/POLICY/);
});
test("bulk phones participate in regional claim retraction and survive cursor restart safely",t=>{
  const {registry}=fixture(t),digest=bulkSource(registry,[raw()]);
  const a=target(),b={"ИНН":other,"Организация":"Кемь-ЛЕС, ООО","КПП":"100001001","Телефон":"74951111111"};
  const result={direct_buyers:[a,b],intermediaries:[],leasing:[]};
  const claims=createSabyStage12PhoneClaims({result});
  const p=planSabyRegistryBulkFields({registry,row:a,policy:bulkPolicy(digest),phoneOwners:claims.owners});
  assert.equal(applySabyRegistryBulkPlan(a,p).phoneAdded,true);
  claims.observeBulk(a);claims.reconcile(a,[]);
  assert.equal(claims.appended[inn].length,2);
  const resumed=createSabyStage12PhoneClaims({result,tracked:claims.appended});
  resumed.observe(b,{identity:{inn:other,name:b["Организация"],verified:true},source_url:route,
    contacts:{status:"collected",phones:["74912123456"]}});
  const conflict=resumed.reconcile(null,[]);
  assert.equal(conflict.retracted,1);assert.equal(a["Телефон"],"74912123457");
  assert.equal(b["Телефон"],"74951111111");
  assert.equal(a.__evidence.saby_registry_bulk.phone_conflicts[0].phone,"74912123456");
  bulkSource(registry,[raw({"ИНН":other,"КПП":b["КПП"],"Название":b["Организация"],"Телефоны":"74912123457"})]);
  const next=createSabyStage12PhoneClaims({result,tracked:resumed.appended});
  const external=storedBulkRegistryConflicts(registry,a);
  assert.deepEqual(external,["74912123457"]);
  for(const phone of external)next.blockBulkPhone(a,phone);
  assert.equal(next.reconcile(null,[]).retracted,1);
  assert.equal(a["Телефон"],"");
  assert.equal(planSabyRegistryBulkFields({registry,row:a,policy:bulkPolicy(digest)}).disposition,"already_applied");
});
test("audit uses outstanding full-card cursor and distinguishes new routes from actual removable visits",t=>{
  const {registry}=fixture(t),digest=bulkSource(registry,[raw()]);
  const history=target();history.__evidence={saby_navigation_hint:{inn,name,kpp,source_url:route,verified_at:at}};
  const projected=projectSabyRegistryCheckpointRow(history);
  registry.importSource({kind:"checkpoint",scope:"verified_saby",sourceRef:"fixture-history",digest:sabyRegistryDigest(JSON.stringify(projected)),rows:[projected]});
  const a={...target(),"Выручка последнего подтвержденного года":1000,
    __evidence:{saby:{inn,kpp,source_url:route,verified_at:at,collection:{vehicle_fleet:"verified"},
      vehicle_fleet:{status:"verified",source:"SABY",count:1,groups:[{category:"Автобусы",count:1,vehicles:[{model:"ПАЗ 3205",year:2020}]}]}}}};
  const result={direct_buyers:[a],intermediaries:[],leasing:[]};
  const cursor={version:1,strategy:"full_card_v3",fleet_scope:"all_commercial_v1",fleet_categories:"all_vehicle_categories_v1",
    planned_inns:[inn],attempted:["full:"+inn],full_card_attempts:{["full:"+inn]:{contacts:true,financials:true,trucks:true}},
    combined_detail_attempts:{},phase_index:1};
  const before=structuredClone({result,cursor});
  const audit=auditSabyRegistryOptimization(registry,result,cursor,{policy:bulkPolicy(digest)});
  assert.equal(audit.before.visits,1);assert.equal(audit.after.visits,0);
  assert.equal(audit.delta.visits_avoided,1);assert.equal(audit.delta.fleet_sections_avoided,0);
  assert.equal(audit.fields.phones,1);assert.equal(audit.fields.emails,1);assert.equal(audit.fields.employees,1);
  assert.deepEqual({result,cursor},before);
  // A bulk-positive company without a detailed inventory still requires
  // a fleet visit; it gets only the new verified navigation hint.
  const unresolved={direct_buyers:[{...target(),"Выручка последнего подтвержденного года":1000}],intermediaries:[],leasing:[]};
  const a2=auditSabyRegistryOptimization(registry,unresolved,cursor,{policy:bulkPolicy(digest)});
  assert.equal(a2.before.trucks,1);assert.equal(a2.after.trucks,1);
  assert.equal(a2.after.visits,1);assert.equal(a2.navigation.new_routes_for_pending,1);
});


test("a conflicting bulk display name does not erase the only verified native route or authorize bulk fields",t=>{
  const {registry}=fixture(t),history=target();
  history.__evidence={saby_navigation_hint:{inn,name,kpp,source_url:route,verified_at:at}};
  const p=projectSabyRegistryCheckpointRow(history);
  registry.importSource({kind:"checkpoint",scope:"verified_saby",sourceRef:"native-route",
    digest:sabyRegistryDigest(JSON.stringify(p)),rows:[p]});
  bulkSource(registry,[raw({"Название":"Другое подразделение, АО"})]);
  const dest={"ИНН":inn,"Организация":name};
  assert.equal(registry.resolve(dest).status,"review");
  assert.equal(registry.resolve(dest,{navigationOnly:true}).hint.source_url,route);
  assert.equal(applySabyRegistryNavigation(registry,[{row:dest}]).applied,1);
  assert.equal(dest["Телефон"],undefined);
  assert.equal(registry.resolve(dest).status,"review");
});
test("head-owner projection is read-only and uses actual remaining sections rather than total catalog size",async t=>{
  const {registry}=fixture(t);
  const {auditSabyRegistryHeadOwnerCandidates}=await import("../src/sabyCompanyRegistryOptimizationAudit.js");
  const prefix="102620000000",ogrn=prefix+String(BigInt(prefix)%11n%10n);
  const native=raw({"ОГРН":ogrn,"Код филиала":null});
  await registry.importRegionalBulkRows({scope:"all",region:"Рязанская область",
    digest:sabyRegistryDigest(JSON.stringify(native)),observedAt:at,rowCount:1,rows:[native]});
  const result={direct_buyers:[{"ИНН":inn,"Организация":name,"ОГРН":ogrn}],
    intermediaries:[],leasing:[]};
  const cursor={version:1,strategy:"full_card_v3",fleet_scope:"all_commercial_v1",fleet_categories:"all_vehicle_categories_v1",
    planned_inns:[inn],attempted:["full:"+inn],full_card_attempts:{["full:"+inn]:{contacts:true,financials:true,trucks:true}},
    combined_detail_attempts:{},phase_index:1};
  const original=structuredClone({result,cursor});
  const projection=auditSabyRegistryHeadOwnerCandidates(registry,result,cursor,
    {policy:bulkPolicy(),now:Date.parse("2026-12-11T12:00:00Z")});
  assert.equal(projection.candidate_heads,1);
  assert.equal(projection.candidates_with_matching_source_ogrn,1);
  assert.equal(projection.potential_additional_savings.contacts,1);
  assert.equal(projection.potential_additional_savings.trucks,0);
  assert.equal(projection.independent_owner_proof_required,true);
  assert.deepEqual({result,cursor},original);
});
