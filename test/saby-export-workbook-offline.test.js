import test from "node:test";
import assert from "node:assert/strict";
import XLSX from "xlsx";
import {createHash} from "node:crypto";
import {importSabyWorkbookRegion,storedSabyWorkbookImportOwner} from "../src/sabyWorkbookOfflineImport.js";
import {sabyStoredVehicleWorkbook} from "../src/sabyEnrichment.js";
import {SABY_EXPORT_REQUEST} from "../src/sabyExportPolicy.js";
const owners=[{inn:"7707083893",name:"ООО Альфа"},{inn:"7702070139",name:"ООО Бета"}].map((o,i)=>({...o,kpp:"770101001",
  source_url:"https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-00000000000"+(i+1),
  verified:true,verified_at:"2026-12-03T08:00:00Z"}));
function row(o){return {"ИНН":o.inn,"Организация":o.name,"Телефон":"","Электронная почта":"",
  "Наличие транспорта":"Исходное","Численность":10,"Выручка последнего подтвержденного года":100,
  __evidence:{saby:{inn:o.inn,kpp:o.kpp,source_url:o.source_url,verified_at:o.verified_at,
    collection:{contacts:"missing",trucks:"missing"}}}};}
function file(o){
  const b=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([["Наименование поля","Значение"],
    ["Полное название",o.name],["Краткое название",o.name],["ИНН",o.inn],["КПП",o.kpp],
    ["Телефоны","+74951234567"],["Электронная почта","info@example.com"]]),"О компании");
  XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([["Категория","Марка","Модель","Год выпуска","VIN номер","Данные опубликованы"],
    ["Автобусы",null,"222700",2008,null,"16.08.2026"],["Автобусы",null,null,2009,null,"16.08.2026"]]),"Автопарк компании");
  const bytes=XLSX.write(b,{type:"buffer",bookType:"xlsx"});return {inn:o.inn,bytes,
    sha256:createHash("sha256").update(bytes).digest("hex"),selection:SABY_EXPORT_REQUEST};
}
test("offline region import preserves source, accepts all rows including unknown models, and blocks both competing new numbers",async()=>{
  const result={direct_buyers:[row(owners[0])],intermediaries:[row(owners[1])],leasing:[]},before=structuredClone(result);
  assert.deepEqual(storedSabyWorkbookImportOwner(result.direct_buyers[0]),owners[0]);
  const x=await importSabyWorkbookRegion({result,files:owners.map(file),importedAt:"2026-12-03T08:01:00Z"});
  assert.deepEqual(result,before);assert.equal(x.report.reported_vehicles,4);assert.equal(x.report.reported_models,2);
  assert.equal(x.report.phone_conflicts,2);assert.equal(x.report.new_exports,0);
  assert.equal(x.result.direct_buyers[0]["Телефон"],"");assert.equal(x.result.intermediaries[0]["Телефон"],"");
  assert.equal(sabyStoredVehicleWorkbook(x.result.direct_buyers[0]).count,2);
  assert.equal(x.report.files[0].fallback.trucks,false);
  const wrong=file(owners[1]);wrong.inn=owners[0].inn;
  await assert.rejects(importSabyWorkbookRegion({result,files:[wrong]}),/IDENTITY_MISMATCH_INN/);
  assert.deepEqual(result,before);
  delete result.direct_buyers[0].__evidence;
  await assert.rejects(importSabyWorkbookRegion({result,files:[file(owners[0])]}),/OFFLINE_IMPORT_OWNER/);
});
