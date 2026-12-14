import test from "node:test";
import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {sameSabyIpFullName,classifySabyIpOwner} from "../src/sabyIpOwner.js";
import {openSabyStage12ExportStore} from "../src/sabyStage12ExportStore.js";
import {SABY_EXPORT_REQUEST} from "../src/sabyExportPolicy.js";
import {stableSabyContactMissing,makeSabyContactRetryProof,sabyContactRetryProof,applySabyContactRetryProof}
  from "../src/sabySectionRetryEvidence.js";
import {sabyOfficialBulkOwner} from "../src/sabyOfficialBulkOwner.js";
import {sabyBulkTargetKpp} from "../src/sabyCompanyRegistryBulkEvidence.js";
import {planSabyRegistryBulkFields} from "../src/sabyCompanyRegistryBulk.js";
import {sabyNativeParseCode,sabySafePreSaveCardFallback} from "../src/sabyStage12ExcelPipeline.js";
import {suspectedSabyWorkbookCategoryCap} from "../src/sabyWorkbookInventory.js";
const inn="7707083893",name="ООО Альфа",kpp="770701001",ogrn="1027700132195";
const url="https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000001";
const at=new Date().toISOString();
const owner={inn,name,kpp,verified:true,source_url:url};
const snap={phones:["74951234567"],emails:[],moreContacts:false};
const contacts={status:"collected",phones:snap.phones,emails:[]};
test("partial contact proof requires two stable owned observations and no disclosure control",()=>{
  const needs={phones:true,emails:true};
  assert.deepEqual(stableSabyContactMissing(snap,snap,contacts,needs),{phones:false,emails:true});
  for(const other of [{...snap,moreContacts:true},{...snap,moreContacts:undefined},{...snap,phones:[]},
    {...snap,emails:["a@example.org"]},{...snap,phones:["74951234568"]}])
    assert.equal(stableSabyContactMissing(snap,other,contacts,needs),null);
  assert.equal(stableSabyContactMissing(snap,snap,{...contacts,status:"missing"},needs),null);
  assert.equal(stableSabyContactMissing(snap,snap,{...contacts,emails:["a@example.org"]},needs),null);
});
test("retry proof reduces only scheduling, is sweep-bound and expires; data remains missing",()=>{
  const row={"ИНН":inn,"Организация":name,"Телефон":snap.phones[0],
    __evidence:{saby_navigation_hint:{inn,name,kpp,source_url:url,verified_at:at}}};
  const state={attempted:["full:"+inn],full_card_attempts:{["full:"+inn]:{contacts:true,financials:true,trucks:true}}};
  const proof=makeSabyContactRetryProof({identity:owner,source_url:url,collected_at:at,contacts,errors:[],
    retry_contact_fields:{phones:false,emails:true}},owner);
  assert.ok(proof);
  const requested={contacts:true,financials:true,trucks:false};
  const out=applySabyContactRetryProof(row,requested,state,proof);
  assert.equal(out.contacts,false);assert.equal(out.financials,true);assert.equal(row["Электронная почта"],undefined);
  assert.equal(applySabyContactRetryProof({...row,"Телефон":""},requested,state,proof).contacts,true);
  assert.equal(sabyContactRetryProof(row,{...state,attempted:[]},proof),null);
  assert.equal(sabyContactRetryProof({...row,"КПП":"770702001"},state,proof),null);
  assert.equal(sabyContactRetryProof(row,state,proof,{now:Date.parse(at)+73*3600000}),null);
  assert.equal(makeSabyContactRetryProof({identity:owner,source_url:url,collected_at:at,contacts,
    errors:["contacts: unavailable"],retry_contact_fields:{phones:false,emails:true}},owner),null);
});
function officialRow(){
  const year=new Date().getUTCFullYear()-1,date=year+"-12-31",day=(year+1)+"-01-03";
  const p={inn,kpp,ogrn,organization_id:1,report_id:2,detail_id:3,year,knd:"0710099",correction_number:0,
    published_date:day,search:{period:String(year),knd:"0710099",isCb:false,gainSum:100,
      actualBfoDate:date,actualCorrectionDate:date,actualCorrectionNumber:0,bfoPeriodTypes:[12]},
    report:{gainSum:100,actualBfoDate:date,actualCorrectionDate:date,actualCorrectionNumber:0},current2110:100};
  const base="https://bo.nalog.gov.ru",source_url=base+"/organizations-card/1";
  return {"ИНН":inn,"Организация":name,__evidence:{source_urls:[source_url],girbo_finance_backfill:{
    source:"GIR_BO",inn,kpp,ogrn,source_url,report_id:2,detail_id:3,correction_number:0,published_date:day,
    revenue_rub:100000,revenue_year:year,unit:"thousand_rubles",row_code:"2110",
    verification:"matching_official_search_and_published_annual_report",
    search_url:base+"/advanced-search/organizations/search?query="+inn+"&page=0&size=20",
    report_json_url:base+"/nbo/organizations/1/bfo/",projection:p,
    projection_sha256:createHash("sha256").update(JSON.stringify(p)).digest("hex"),verified_at:at}}};
}
test("official head anchor uses intact original report projection; never guesses a KPP",()=>{
  const row=officialRow(),o=sabyOfficialBulkOwner(row);
  assert.ok(o);assert.equal(o.kpp,kpp);assert.equal(o.ogrn,ogrn);
  assert.equal(sabyBulkTargetKpp(row),kpp);assert.equal(row["КПП"],undefined);
  const changed=structuredClone(row);changed.__evidence.girbo_finance_backfill.projection.current2110++;
  assert.equal(sabyOfficialBulkOwner(changed),null);
  assert.equal(sabyBulkTargetKpp(changed),null);
  assert.equal(sabyOfficialBulkOwner({...row,"КПП":"770702001"}),null);
  assert.equal(sabyOfficialBulkOwner({...row,"Организация":"Филиал Альфа"}),null);
});
test("official owner narrows the registry query and refuses a differently registered bulk row",()=>{
  const row=officialRow(),policy={maxAgeDays:30,undatedHashes:new Set(),undatedUntil:null};
  let queried;
  const source={kind:"bulk",scope:"all",source_ref:"a".repeat(64),observed_at:at};
  const registry={resolve:r=>{queried=r;return {status:"matched",inn,kpp,
    observations:[{ogrn:"1234567890123",source}]};},observation:()=>{throw Error("must not read mismatched OGRN");}};
  const out=planSabyRegistryBulkFields({registry,row,policy});
  assert.equal(queried["КПП"],kpp);assert.equal(queried["ОГРН"],ogrn);
  assert.equal(out.disposition,"no_fresh_source");
  assert.equal(row["КПП"],undefined);
});
test("only fixed pre-reservation menu/layout errors can use the fallback; parser diagnostics redacted",()=>{
  assert.equal(sabySafePreSaveCardFallback(Error("SABY_EXPORT_UI_MENU_WAIT_TIMEOUT")),true);
  assert.equal(sabySafePreSaveCardFallback(Error("SABY_EXPORT_UI_STATE_UNVERIFIED")),true);
  for(const e of ["SABY_EXPORT_OWNER_CHANGED","SABY_EXPORT_SERIAL_LATE_PREEXISTING_NOTIFICATION",
    "SABY_EXPORT_SERIAL_ACTIVE_OR_UNCERTAIN","SABY_EXPORT_SERIAL_SUBMIT"])
    assert.equal(sabySafePreSaveCardFallback(Error(e)),false);
  assert.equal(sabyNativeParseCode(Error("SABY_EXPORT_IDENTITY_MISMATCH_FULL_SHORT_NAME")),"SABY_EXPORT_IDENTITY_MISMATCH_FULL_SHORT_NAME");
  assert.equal(sabyNativeParseCode(Error("raw private page")),"REDACTED_FAILURE");
});
test("exact category plateau is a review signal, not proof of truncation",()=>{
  const groups=[{category:"Грузовые",count:2500,vehicles:Array(2500).fill({})}];
  assert.deepEqual(suspectedSabyWorkbookCategoryCap({status:"reported",count_basis:"not_checked",groups}),["Грузовые"]);
  assert.deepEqual(suspectedSabyWorkbookCategoryCap({status:"reported",count_basis:"live_index_matched",groups}),[]);
});

test("IP requires exact scoped 12-digit identity and full name, never KPP hydration",()=>{
  // Generate a valid test INN from the official checksum formula,
  // not a real entrepreneur's name or tax record.
  const base="6200000000",d=[...base].map(Number),a=d.reduce((s,n,i)=>s+n*[7,2,4,10,3,5,9,4,6,8][i],0)%11%10;
  const b=[...d,a].reduce((s,n,i)=>s+n*[3,7,2,4,10,3,5,9,4,6,8][i],0)%11%10;
  const inn=base+a+b,name="ИП Иванов Иван Иванович";
  const card={inn,title:"Иванов Иван Иванович, ИП",kpp:null,pairReason:"no_scoped_inn_kpp"};
  assert.equal(sameSabyIpFullName(name,card.title),true);
  assert.equal(sameSabyIpFullName("ИП глава КФХ Иванов Иван Иванович",card.title),true);
  assert.equal(sameSabyIpFullName("ИП Иванов И.И.",card.title),false);
  assert.equal(sameSabyIpFullName("ИП Иванов",card.title),false);
  assert.equal(sameSabyIpFullName("ИП Иванов Петр Иванович",card.title),false);
  assert.equal(classifySabyIpOwner({inn,name,card}),"verified");
  assert.equal(classifySabyIpOwner({inn,name,card:{...card,ceased:true}}),"company_ceased");
  assert.equal(classifySabyIpOwner({inn,name,card:{...card,kpp:"620001001"}}),"card_kpp_conflict");
  assert.equal(classifySabyIpOwner({inn,name,card:{...card,pairReason:"audit_inn_conflict"}}),"card_kpp_conflict");
  assert.equal(classifySabyIpOwner({inn,name:"ИП Иванов И.И.",card}),"card_legal_name_unverified");
});
test("fsynced exact rejected file reaches terminal state after restart without re-downloading",async()=>{
  const directory=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"rr-native-rejected-"))),sweepId=randomUUID();
  let s;
  try{
    s=await openSabyStage12ExportStore({directory,account:"fixture",sweepId});
    const t=await s.queue.reserve({...owner,verified_at:at},SABY_EXPORT_REQUEST);
    const sub=await s.queue.submitted(t.id,"a".repeat(64)),ready=await s.queue.ready(sub.id,sub.receipt_key);
    const rejection={reason:"parse_failed",parse_code:"SABY_EXPORT_FILE_SELECTION",file_sha256:"b".repeat(64),byte_count:1024};
    await s.persistRejected(ready,rejection);
    await s.persistRejected(ready,rejection);
    await assert.rejects(()=>s.persistRejected(ready,{...rejection,file_sha256:"c".repeat(64)}),/REJECTED_CONFLICT/);
    await s.close();s=null;
    s=await openSabyStage12ExportStore({directory,account:"fixture",sweepId});
    assert.equal(s.ticketFor(inn).state,"fallback");
    assert.equal(s.ticketFor(inn).reason,"parse_failed");
    assert.equal(s.canSave(),true);
  }finally{await s?.close();await fs.rm(directory,{recursive:true,force:true});}
});

test("head owner name abbreviation remains scoped to an exact independent registration triplet",async()=>{
  const {sabyAnchoredHeadNames}=await import("../src/sabyOfficialHeadMatch.js");
  for(const [a,b] of [
    ["ООО МеталлПромАльянс","ООО МПА"],
    ["ООО Рязанский фанерный завод","ООО РФЗ"],
    ["ООО Торговый дом Эталон","ООО ТД Эталон"],
    ["АО Ряжский авто ремонтный завод","Ряжский АРЗ, АО"],
    ["ООО Пром Регион Экология","ООО ПРОМРЕГИОНЭКОЛОГИЯ"]
  ])assert.equal(sabyAnchoredHeadNames(a,b),true,a);
  for(const [a,b] of [["ООО Альфа","ООО Бета"],["ООО Завод","АО Завод"],
    ["АО Ряжский авторемонтный завод","Ряжский АРЗ, АО"],
    ["ООО Завод 1","ООО Завод 2"],["ООО Завод","ООО Завод, филиал"],
    ["ООО Завод","ООО Завод / Бета"]])
    assert.equal(sabyAnchoredHeadNames(a,b),false,a+" / "+b);
});
test("official bulk resolution recovers abbreviation without granting navigation or fleet",async()=>{
  const {openSabyCompanyRegistry,sabyRegistryAccount}=await import("../src/sabyCompanyRegistry.js");
  const {SABY_BULK_COLUMNS,normalizeSabyBulkRow}=await import("../src/sabyBulkCompanyWorkbook.js");
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"rr-head-owner-"));
  const registry=openSabyCompanyRegistry({filename:path.join(dir,"registry.sqlite"),account:sabyRegistryAccount("fixture")});
  try{
    const row=officialRow();
    row["Организация"]="ООО Рязанский фанерный завод";
    const raw=Object.fromEntries(SABY_BULK_COLUMNS.map(k=>[k,""]));
    Object.assign(raw,{"Название":"ООО РФЗ","ИНН":inn,"КПП":kpp,"ОГРН":ogrn,
      "Количество сотрудников":17,"Телефоны":"74951234567","email":"a@example.org"});
    const record=normalizeSabyBulkRow(raw);
    const digest="a".repeat(64);
    registry.importSource({kind:"bulk",scope:"all",sourceRef:digest,digest,observedAt:at,rows:[record]});
    assert.equal(registry.resolve(row).status,"review");
    assert.equal(registry.resolve(row,{navigationOnly:true}).status,"review");
    assert.equal(registry.resolveOfficialBulk(row).status,"matched");
    const policy={maxAgeDays:30,undatedHashes:new Set([digest]),undatedUntil:Date.parse(at)+86400000};
    const p=planSabyRegistryBulkFields({registry,row,policy});
    assert.equal(p.disposition,"apply");assert.equal(p.employees,17);
    assert.deepEqual(p.phones,["74951234567"]);
    assert.equal(p.official_owner.ogrn,ogrn);
    assert.equal(row["КПП"],undefined);
    assert.equal(registry.resolveOfficialBulk({...row,"Организация":"ООО Другая"}).status,"review");
    assert.equal(registry.resolveOfficialBulk({...row,"КПП":"770702001"}).status,"review");
  }finally{registry.close();await fs.rm(dir,{recursive:true,force:true});}
});
test("independently verified name pair survives the durable reservation",async()=>{
  const {createSabyExportQueue}=await import("../src/sabyExportQueue.js");
  const {verifiedSabyNativeNames}=await import("../src/sabyNativeRegisteredNames.js");
  const {matchSabyExportDocumentOwner}=await import("../src/sabyExportSerialAdapter.js");
  const full="ООО Рязанский фанерный завод",short="РФЗ, ООО";
  const alias=verifiedSabyNativeNames({...owner,name:full,registered_name:full,public_title:short,
    verification:"registered_independent_private_requisites"},short);
  assert.ok(alias);
  const a={...owner,name:full,verified_at:at,registered_alias:alias};
  const q=createSabyExportQueue({persist:async()=>{}});
  const t=await q.reserve(a,SABY_EXPORT_REQUEST);
  const restored=createSabyExportQueue({persist:async()=>{},snapshot:q.snapshot()});
  assert.deepEqual(restored.snapshot().items[0].owner.registered_alias,alias);
  assert.equal(matchSabyExportDocumentOwner("Сведения по контрагенту РФЗ, ООО (ИНН "+inn+")",t.owner),true);
  assert.equal(matchSabyExportDocumentOwner("Сведения по контрагенту РФЗ, АО (ИНН "+inn+")",t.owner),false);
  assert.equal(matchSabyExportDocumentOwner("Сведения по контрагенту Бета, ООО (ИНН "+inn+")",t.owner),false);
});

test("disabled fleet plus a complete same-card unavailable read defers only an unchanged unresolved retry",async()=>{
  const {makeSabyFleetAvailabilityProof,sabyFleetRetryAvailability}=await import("../src/sabyFleetAvailabilityRetry.js");
  const a={...owner,verified_at:at},file_sha256="b".repeat(64);
  const plan={fleetAvailabilityCandidate:true,fallback:{trucks:true},
    record:{workbook_import:{file_sha256,file_source:"automated"}}};
  const card={identity:a,source_url:url,collected_at:at,trucks:{status:"missing"},errors:["trucks: fleet_heading_missing"]};
  const proof=makeSabyFleetAvailabilityProof({plan,owner:a,card});
  assert.ok(proof);
  const row={"ИНН":inn,"Организация":name,__evidence:{saby:{inn,kpp,source_url:url,collection:{financials:"collected"},
    workbook_import:{file_sha256,file_source:"automated",retry_availability:proof}}}};
  const state={attempted:new Set(["full:"+inn]),full_card_attempts:{["full:"+inn]:{contacts:true,financials:true,trucks:true}}};
  assert.ok(sabyFleetRetryAvailability(row,state,{registryClear:true}));
  assert.equal(sabyFleetRetryAvailability(row,state,{registryClear:false}),null);
  assert.equal(sabyFleetRetryAvailability(row,{...state,attempted:[]},{registryClear:true}),null);
  assert.equal(sabyFleetRetryAvailability({...row,"КПП":"770702001"},state,{registryClear:true}),null);
  assert.equal(sabyFleetRetryAvailability(row,state,{registryClear:true,now:Date.parse(at)+73*3600000}),null);
  assert.equal(makeSabyFleetAvailabilityProof({plan,owner:a,card:{...card,errors:["trucks: fleet_interaction_failed"]}}),null);
  assert.equal(makeSabyFleetAvailabilityProof({plan,owner:a,card:{...card,vehicle_fleet_partial:{count:1}}}),null);
  assert.equal(row.__evidence.saby.vehicle_fleet,undefined);
});
