import test from "node:test";
import assert from "node:assert/strict";
import XLSX from "xlsx";
import {parseSabyExportWorkbook,parseSabyExportXlsx,checkSabyExportZip,SABY_EXPORT_SHEETS} from "../src/sabyExportWorkbook.js";
import {runSabyExportPipeline} from "../src/sabyExportPipeline.js";
import {createHash} from "node:crypto";

const owner={inn:"7707083893",name:"ООО Альфа",kpp:"770101001",ogrn:"1027700132195"};
const fleetHeader=["Категория","Марка","Модель","Год выпуска","VIN номер","Регион ГРЗ",
  "Номер ЕРУЛ","Номер лицензии","Номер залога/лизига","Статус залога/лизига","Данные опубликованы"];
function fixture({hiddenFleet=false,emptyFleet=false,legacyExtras=false}={}){
  const book=XLSX.utils.book_new();
  const add=(name,rows)=>XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),name);
  add("О компании",[["Наименование поля","Значение"],[],
    ["Полное название",'ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ "Альфа"'],
    ["Краткое название","Альфа, ООО"],["ИНН",owner.inn],["КПП",owner.kpp],
    ["Численность сотрудников","12 чел."],["Выручка: 25.1 млн ₽","Место на рынке"],[],
    ["Телефоны","+7 (495) 123-45-67"],[null,"+7 (495) 123-45-68"],[],
    ["Электронная почта","sales@example.test"],[null,"INFO@example.test"],[],
    ["Директор","НЕ КОНТАКТ"],[null,"+7 (495) 777-77-77"],[null,"director@example.test"]]);
  if(legacyExtras){
  add("Реквизиты",[["Наименование поля","Значение"],[],["ИНН",owner.inn],
    ["КПП",owner.kpp],["ОГРН",owner.ogrn]]);
  add("Положение на рынке",[["Наименование\u00a0","Место нахождения","ИНН","КПП","Руководитель","Деятельность",
    "Выручка","Стоимость","Пересечений в торгах","Штат "],
    ["Чужая компания","Город","7702070139","770201001","",null,990000000,1000,1,"999"],
    ["Альфа, ООО","Город",owner.inn,owner.kpp,"",null,25137000,1000,null,"12"]]);
  }
  add("Автопарк компании",[fleetHeader,...(emptyFleet?[]:[
    ["Грузовые","КАМАЗ","5490","2020","VIN-FIXTURE-1",null,null,null,null,null,"16.08.2026"],
    ["Грузовые","КАМАЗ","5490","2020","VIN-FIXTURE-2",null,null,null,null,null,"16.08.2026"],
    ["Автобусы",null,"1234","2014",null,null,null,null,null,null,"02.03.2024"],
    ["Автобусы",null,null,"2014",null,null,null,null,null,null,"02.03.2024"],
    ["Спецтехника","JCB","3CX",null,null,null,null,null,null,null,"02.03.2024"]
  ])]);
  // Explicit owner and visibility metadata on generated in-memory books.
  book.Workbook={Sheets:book.SheetNames.map(name=>({name,Hidden:name==="Автопарк компании"&&hiddenFleet?1:0}))};
  if(legacyExtras){
    add("Контракты",[["Телефон"],["+7 (495) 999-99-99"]]);
    book.Workbook.Sheets.push({name:"Контракты",Hidden:0});
  }
  return book;
}
const index={count:5,categories:[{category:"Грузовые",count:2},{category:"Автобусы",count:2},
  {category:"Спецтехника",count:1}]};
const revenueCandidate={display_rub:25100000,precision_rub:100000,year:null,status:"year_unconfirmed",source:"about_banner"};
test("two-sheet export parses own contacts and staff, requires verified INN/KPP/name, never promotes rounded revenue",()=>{
  const b=fixture(),r=parseSabyExportWorkbook(b,owner,{nowYear:2026,expectedFleetIndex:index});
  assert.deepEqual(b.SheetNames,SABY_EXPORT_SHEETS);
  assert.equal(r.identity.status,"matched_export");
  assert.equal(r.identity.ogrn,null);
  assert.equal(r.identity.basis,"about_inn_kpp_name");
  assert.deepEqual(r.contacts.phones,["74951234567","74951234568"]);
  assert.deepEqual(r.contacts.emails,["sales@example.test","info@example.test"]);
  assert.equal(r.financials.revenue,null);
  assert.deepEqual(r.financials.revenue_candidate,revenueCandidate);
  assert.equal(r.financials.employees,12);
  assert.equal(r.fleet.exported_rows,5);assert.equal(r.fleet.model_rows,3);
  assert.equal(r.fleet.year_rows,4);assert.deepEqual(r.fleet.publication_dates,{"2026-08-16":2,"2024-03-02":3});
  assert.equal(r.fleet.inventory,null);
  assert.equal(r.fleet.status,"index_reconciled_partial");
  assert.equal(r.fleet.partial.groups.reduce((n,g)=>n+g.count,0),3);
  assert.ok(!JSON.stringify(r).includes("VIN-FIXTURE"));
});
test("no independent live index means candidate records, not a verified fleet",()=>{
  const b=fixture(),r=parseSabyExportWorkbook(b,owner,{nowYear:2026});
  assert.equal(r.fleet.status,"exported");assert.equal(r.fleet.inventory,null);assert.equal(r.fleet.partial,null);
  b.Sheets["Автопарк компании"].C4={t:"s",v:"PAZ 3205"};
  b.Sheets["Автопарк компании"].C5={t:"s",v:"PAZ 3205"};
  const good=parseSabyExportWorkbook(b,owner,{nowYear:2026,expectedFleetIndex:index});
  assert.equal(good.fleet.inventory.count,5);
  assert.equal(good.fleet.inventory.groups.find(x=>x.category==="Грузовые").vehicles.length,2);
  const mismatch=parseSabyExportWorkbook(b,owner,{expectedFleetIndex:{...index,count:6}});
  assert.equal(mismatch.fleet.inventory,null);
});
test("stale template !ref cannot hide actual contact and vehicle rows",()=>{
  const b=fixture();
  b.Sheets["О компании"]["!ref"]="A1:B5";
  b.Sheets["Автопарк компании"]["!ref"]="A1:K2";
  const r=parseSabyExportWorkbook(b,owner,{nowYear:2026});
  assert.equal(r.contacts.phones.length,2);assert.equal(r.fleet.exported_rows,5);
  assert.equal(r.financials.revenue,null);
  assert.deepEqual(r.financials.revenue_candidate,revenueCandidate);
});
test("XLSX read path validates ZIP and file contents, hidden empty template is unknown",()=>{
  const buf=XLSX.write(fixture({hiddenFleet:true,emptyFleet:true}),{type:"buffer",bookType:"xlsx",compression:true});
  const r=parseSabyExportXlsx(buf,owner,{nowYear:2026});
  assert.match(r.file_sha256,/^[a-f0-9]{64}$/);assert.equal(r.fleet.status,"unknown");
  assert.equal(r.fleet.exported_rows,0);assert.equal(r.fleet.inventory,null);
  assert.equal(r.contacts.phones.length,2);
  assert.throws(()=>checkSabyExportZip(Buffer.from("not xlsx")),/SABY_EXPORT_/);
  assert.throws(()=>checkSabyExportZip(buf.subarray(0,buf.length-4)),/SABY_EXPORT_/);
});
test("identity mismatch, wrong branch, duplicate label and formula are rejected",()=>{
  for(const [mutate,expected] of [
    [b=>b.Sheets["О компании"].B5.v="7702070139",owner],
    [b=>b.Sheets["О компании"].B6.v="770201001",owner],
    [b=>b.Sheets["О компании"].B4.v="Бета, ООО",{...owner,name:"ООО Бета"}],
    [b=>{b.Sheets["О компании"].A21={t:"s",v:"ИНН"};b.Sheets["О компании"].B21={t:"s",v:"7702070139"};},owner],
    [b=>b.Sheets["О компании"].B5.f="1+1",owner],
    [()=>{},{...owner,kpp:"770201001"}],
    [()=>{},{...owner,kpp:undefined}],
    [b=>{b.Sheets["О компании"].A21={t:"s",v:"ОГРН"};b.Sheets["О компании"].B21={t:"s",v:"1027700132196"};},owner],
    [()=>{},{...owner,inn:"7702070139"}]
  ]){
    const b=fixture();mutate(b);
    // If only the expected short name was changed, the full and short
    // names must not independently authorize inconsistent identities.
    assert.throws(()=>parseSabyExportWorkbook(b,expected),/SABY_EXPORT_/);
  }
});
test("legacy extra sheets are never read, even when they contain contradictory data or formulas",()=>{
  const b=fixture({legacyExtras:true});
  b.Sheets["Реквизиты"].B3.v="7702070139";
  b.Sheets["Положение на рынке"].J3.v="99";
  b.Sheets["Положение на рынке"].G3.f="1+1";
  b.Sheets["Контракты"].A2.f="1+1";
  const r=parseSabyExportWorkbook(b,owner);
  assert.equal(r.identity.ogrn,null);
  assert.equal(r.financials.employees,12);assert.equal(r.financials.revenue,null);
  assert.deepEqual(r.financials.revenue_candidate,revenueCandidate);
  assert.equal(r.contacts.phones.length,2);
  const serialized=parseSabyExportXlsx(XLSX.write(b,{type:"buffer",bookType:"xlsx"}),owner);
  assert.deepEqual(serialized.financials,r.financials);
});
test("observed OGRN is cross-checked if present; ambiguous or malformed revenue is not a candidate",()=>{
  const b=fixture();
  b.Sheets["О компании"].A21={t:"s",v:"ОГРН"};
  b.Sheets["О компании"].B21={t:"s",v:owner.ogrn};
  assert.equal(parseSabyExportWorkbook(b,owner).identity.ogrn,owner.ogrn);
  b.Sheets["О компании"].A8.v="Выручка: неизвестно";
  assert.equal(parseSabyExportWorkbook(b,owner).financials.revenue_candidate,null);
  b.Sheets["О компании"].A8.v="Выручка: 25.1 млн ₽";
  b.Sheets["О компании"].A23={t:"s",v:"Выручка: 99 млн ₽"};
  assert.equal(parseSabyExportWorkbook(b,owner).financials.revenue_candidate,null);
});
test("a missing or empty fleet sheet is unknown, not zero",()=>{
  const b=fixture();
  delete b.Sheets["Автопарк компании"];
  b.SheetNames=b.SheetNames.filter(x=>x!=="Автопарк компании");
  b.Workbook.Sheets=b.Workbook.Sheets.filter(x=>x.name!=="Автопарк компании");
  assert.equal(parseSabyExportWorkbook(b,owner).fleet.status,"unknown");
  assert.equal(parseSabyExportWorkbook(fixture({emptyFleet:true}),owner).fleet.status,"unknown");
});
test("duplicate VIN, hidden populated fleet and unknown category do not become verified transport",()=>{
  const b=fixture();
  b.Sheets["Автопарк компании"].E3.v="VIN-FIXTURE-1";
  const r=parseSabyExportWorkbook(b,owner,{expectedFleetIndex:index});
  assert.equal(r.fleet.duplicate_vin_rows,1);assert.equal(r.fleet.inventory,null);assert.equal(r.fleet.partial,null);
  assert.throws(()=>parseSabyExportWorkbook(fixture({hiddenFleet:true}),owner),/HIDDEN_FLEET_DATA/);
  const c=fixture();c.Sheets["Автопарк компании"].A2.v="Непонятная категория";
  assert.throws(()=>parseSabyExportWorkbook(c,owner),/FLEET_CATEGORY/);
});


test("serialized XLSX with the real stale XML template dimension still reads all physical rows",()=>{
  // Reproduce the supplied workbook defect in an entirely synthetic
  // archive. No operator workbook or company contact data is committed.
  const b=fixture(),vehicles=[fleetHeader];
  for(let i=0;i<546;i++){
    const category=i<481?"Грузовые":"Автобусы";
    vehicles.push([category,i<481?"КАМАЗ":null,i<481?"5490":String(1000+i),
      i<544?"2020":null,null,null,null,null,null,null,i<481?"16.08.2026":"02.03.2024"]);
  }
  b.Sheets["Автопарк компании"]=XLSX.utils.aoa_to_sheet(vehicles);
  const original=XLSX.write(b,{type:"buffer",bookType:"xlsx",compression:true});
  const archive=XLSX.CFB.read(original,{type:"buffer"});
  for(const [sheetNumber,range] of [[1,"A1:B5"],[2,"A1:K2"]]){
    const i=archive.FullPaths.findIndex(s=>s.endsWith("/xl/worksheets/sheet"+sheetNumber+".xml"));
    assert.ok(i>=0);
    const member=archive.FileIndex[i],xml=Buffer.from(member.content).toString("utf8");
    const changed=xml.replace(/<dimension ref="[^"]+"\s*\/>/,'<dimension ref="'+range+'"/>');
    assert.notEqual(changed,xml);
    member.content=Buffer.from(changed,"utf8");member.size=member.content.length;
  }
  const bytes=XLSX.CFB.write(archive,{type:"buffer",fileType:"zip",compression:true});
  const r=parseSabyExportXlsx(Buffer.from(bytes),owner,{nowYear:2026});
  assert.equal(r.contacts.phones.length,2);
  assert.equal(r.financials.revenue,null);
  assert.deepEqual(r.financials.revenue_candidate,revenueCandidate);
  assert.equal(r.fleet.exported_rows,546);assert.equal(r.fleet.model_rows,481);
  assert.equal(r.fleet.year_rows,544);
  assert.deepEqual(r.fleet.publication_dates,{"2026-08-16":481,"2024-03-02":65});
});

test("reduced Saby workbook retains 35 template sheets; hidden header-only fleet does not block contacts or trigger a new export",async()=>{
  // Actual selected-section files have 35 sheets, with either two
  // visible sheets or just About when no fleet is exposed. Use entirely
  // synthetic content, including nonempty ignored hidden sheets.
  const b=fixture({hiddenFleet:true,emptyFleet:true,legacyExtras:true});
  for(const entry of b.Workbook.Sheets)if(entry.name!=="О компании")entry.Hidden=1;
  for(let i=b.SheetNames.length;i<35;i++){
    const name="Шаблон "+i;
    XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([["Поле"],["ignored"]]),name);
    b.Workbook.Sheets.push({name,Hidden:1});
  }
  b.Sheets["Реквизиты"].B3.v="7702070139";
  b.Sheets["Положение на рынке"].J3.v="999";
  const bytes=XLSX.write(b,{type:"buffer",bookType:"xlsx",compression:true});
  const read=XLSX.read(bytes,{type:"buffer",bookSheets:true});
  assert.equal(read.SheetNames.length,35);
  const observation=parseSabyExportXlsx(bytes,owner,{expectedSelection:{format:"xlsx",sections:["О компании"],fleet_unavailable:true}});
  assert.equal(observation.identity.status,"matched_export");
  assert.equal(observation.fleet.status,"unknown");
  assert.equal(observation.fleet.sheet_status,"hidden");
  assert.equal(observation.fleet.exported_rows,0);
  assert.equal(observation.fleet.inventory,null);
  assert.deepEqual(observation.contacts.phones,["74951234567","74951234568"]);
  assert.equal(observation.financials.employees,12);
  assert.equal(observation.financials.revenue,null);
  const receipt=createHash("sha256").update("synthetic-no-fleet").digest("hex");
  let submissions=0,persisted=[];
  const result=await runSabyExportPipeline({
    companies:[{inn:owner.inn,name:owner.name}],
    adapter:{
      openVerified:async()=>({...owner,verified:true,verified_at:"2026-12-01T10:00:00Z",
        source_url:"https://profile.saby.ru/page/contractor-info?id=12345678-1234-1234-1234-123456789012"}),
      prepareExport:async()=>({format:"xlsx",sections:["О компании"],fleet_unavailable:true}),
      submit:async(_ticket,request)=>{
        assert.deepEqual(request,{format:"xlsx",sections:["О компании"],fleet_unavailable:true});
        submissions++;return {status:"submitted",receipt_key:receipt,selected_request:request};
      },
      poll:async()=>({status:"ready",receipt_key:receipt}),
      download:async()=>({receipt_key:receipt,bytes})
    },
    persistLedger:async()=>{},
    persistObservation:async(_ticket,o)=>persisted.push(o),
    wait:async()=>{}
  });
  assert.equal(result.stopped,null);
  assert.equal(submissions,1);
  assert.equal(persisted.length,1);
  assert.equal(persisted[0].fleet.sheet_status,"hidden");
  assert.equal(persisted[0].contacts.phones.length,2);
  assert.equal(result.ledger.items[0].state,"parsed");
  assert.deepEqual(result.unprocessed,[]);
});

test("live ticket requires the exact visible workbook section set",()=>{
  const both={format:"xlsx",sections:["О компании","Автопарк компании"]};
  const about={format:"xlsx",sections:["О компании"],fleet_unavailable:true};
  assert.equal(parseSabyExportWorkbook(fixture(),owner,{expectedSelection:both}).fleet.exported_rows,5);
  assert.throws(()=>parseSabyExportWorkbook(fixture({legacyExtras:true}),owner,{expectedSelection:both}),/FILE_SELECTION/);
  assert.throws(()=>parseSabyExportWorkbook(fixture(),owner,{expectedSelection:about}),/FILE_SELECTION/);
  const empty=fixture({hiddenFleet:true,emptyFleet:true});
  assert.equal(parseSabyExportWorkbook(empty,owner,{expectedSelection:about}).fleet.status,"unknown");
  assert.throws(()=>parseSabyExportWorkbook(empty,owner,{expectedSelection:about,expectedFleetIndex:index}),/FLEET_SELECTION_CONFLICT/);
  assert.throws(()=>parseSabyExportWorkbook(empty,owner,{expectedSelection:both}),/FILE_SELECTION/);
});

test("explicit unknown model remains a real vehicle with known make/year but cannot complete the model inventory",()=>{
  const b=fixture();
  const sheet=b.Sheets["Автопарк компании"];
  sheet.C2.v="Модель неизвестна";
  const r=parseSabyExportWorkbook(b,owner,{nowYear:2026,expectedFleetIndex:index});
  const trucks=r.fleet.groups.find(g=>g.category==="Грузовые");
  assert.equal(r.fleet.exported_rows,5);
  assert.equal(r.fleet.year_rows,4);
  assert.equal(trucks.count,2);
  assert.equal(trucks.model_rows,1);
  assert.deepEqual(trucks.vehicles[0],{brand:"КАМАЗ",model:"Модель неизвестна",label:null,year:2020,published:"2026-08-16"});
  assert.equal(r.fleet.inventory,null);
  assert.ok(!r.fleet.partial.groups.some(g=>g.category==="Грузовые"));
});

test("identity mismatch diagnostic distinguishes each exact guard without exposing private values",()=>{
  for(const [mutate,code] of [
    [b=>b.Sheets["О компании"].B5.v="7702070139","INN"],
    [b=>b.Sheets["О компании"].B6.v="770201001","KPP"],
    [b=>b.Sheets["О компании"].B3.v="ООО Бета","FULL_SHORT_NAME"],
    [b=>{b.Sheets["О компании"].B3.v="ООО Бета";b.Sheets["О компании"].B4.v="Бета, ООО";},"EXPECTED_NAME"],
    [b=>{b.Sheets["О компании"].A21={t:"s",v:"ОГРН"};b.Sheets["О компании"].B21={t:"s",v:"1027700132196"};},"OGRN"]
  ]){
    const b=fixture();mutate(b);
    assert.throws(()=>parseSabyExportWorkbook(b,owner),e=>e.message==="SABY_EXPORT_IDENTITY_MISMATCH_"+code);
  }
});

test("exact native workbook accepts only verified Saby names, ignoring legacy third-party aliases",()=>{
  const b=fixture(),full="ООО Рязанский фанерный завод",short="РФЗ, ООО";
  b.Sheets["О компании"].B3.v=full;b.Sheets["О компании"].B4.v=short;
  const expected={...owner,name:full};
  assert.throws(()=>parseSabyExportWorkbook(b,expected),/IDENTITY_MISMATCH_FULL_SHORT_NAME/);
  const alias={method:"registered_independent_private_requisites",full_name:full,visible_name:short};
  assert.throws(()=>parseSabyExportWorkbook(b,{...expected,registered_alias:alias}),/IDENTITY_MISMATCH_FULL_SHORT_NAME/);
  alias.method="registered_saby_private_requisites";
  const parsed=parseSabyExportWorkbook(b,{...expected,registered_alias:alias});
  assert.equal(parsed.identity.name,full);
  assert.equal(parsed.identity.reported_short_name,short);
  b.Sheets["О компании"].B4.v="Бета, ООО";
  assert.throws(()=>parseSabyExportWorkbook(b,{...expected,registered_alias:alias}),/IDENTITY_MISMATCH_FULL_SHORT_NAME/);
});
