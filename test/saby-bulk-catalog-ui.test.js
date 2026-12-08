import test from "node:test";
import assert from "node:assert/strict";
import {catalogFilterProof,catalogFilterDigest,isCatalogCategory,parseCatalogCounts} from "../src/sabyBulkCatalogUi.js";
test("catalog count parser requires consistent observed counts, separates matched and selected",()=>{
  assert.deepEqual(parseCatalogCounts("Найдено 77 160\nОтмечено 8\u00a0345"),{matchedCount:77160,selectedCount:8345});
  assert.deepEqual(parseCatalogCounts("Найдено 77160\nВыбрано 100\nОтмечено 80"),{matchedCount:77160,selectedCount:null});
  assert.deepEqual(parseCatalogCounts("1234567890"),{matchedCount:null,selectedCount:null});
});
test("pilot accepts only the observed region and exact requested category chips",()=>{
  const reg="Рязанская обл",cat="49.41 Деятельность автомобильного грузового транспорта";
  assert.equal(catalogFilterProof([reg],reg),true);
  assert.equal(catalogFilterProof([reg,cat],reg,true),true);
  assert.equal(catalogFilterProof([reg,cat,"Грузовые"],reg,true),false);
  assert.equal(catalogFilterProof([reg,"49.41.1"],reg,true),false);
  assert.equal(catalogFilterProof([reg],reg,true),false);
  assert.equal(isCatalogCategory("49.41.2"),false);
  assert.equal(catalogFilterDigest([reg,cat]),catalogFilterDigest([cat,reg]));
});
