import test from "node:test";
import assert from "node:assert/strict";
import {catalogFilterProof,catalogFilterDigest,isCatalogCategory,parseCatalogCounts,catalogTaxonomyMatch,catalogTaxonomyOptions,catalogAllAction} from "../src/sabyBulkCatalogUi.js";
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


test("provider taxonomy recognizes code before or after label, never a conflicting descendant code",()=>{
 const c={code:"49.41",label:"Деятельность автомобильного грузового транспорта"};
 const a=catalogTaxonomyOptions(["Перевозки грузовые","Деятельность автомобильного грузового транспорта (49.41)",
   "49.41.1 Грузовые перевозки","49.42 Грузовые перевозки","Оптовая торговля"],c);
 assert.equal(a[0].index,1);
 assert.equal(a[0].mode,"explicit_code");
 assert.deepEqual(a.map(x=>x.index),[1,0]);
 assert.equal(catalogTaxonomyMatch("Деятельность автомобильного грузового транспорта (49.41)",c),true);
 assert.equal(catalogTaxonomyMatch("49.41.1 Деятельность автомобильного грузового транспорта",c),false);
});
test("provider name-only categories are relevant sampling hints, not interchangeable verified labels",()=>{
 const c={code:"49.41",label:"Деятельность автомобильного грузового транспорта"};
 const a=catalogTaxonomyOptions(["Перевозки грузовые","Магазины"],c);
 assert.equal(a[0].label,"Перевозки грузовые");
 assert.equal(a[0].mode,"provider_category");
 assert.equal(catalogTaxonomyMatch("Перевозки грузовые",c),false);
 const p={...c,providerLabels:["Перевозки грузовые"]};
 assert.equal(catalogTaxonomyMatch("Перевозки грузовые",p),true);
 assert.equal(catalogTaxonomyMatch("49.41.1 Перевозки грузовые",p),false);
 assert.equal(catalogTaxonomyMatch("Грузовой транспорт",p),false);
 assert.deepEqual(catalogTaxonomyOptions(["Перевозки грузовые","Перевозки грузовые"],c),[]);
 assert.deepEqual(catalogTaxonomyOptions(["49.41.1 Перевозки грузовые","Магазины"],c),[]);
 assert.equal(catalogTaxonomyOptions(["Сельское хозяйство"],{code:"01"})[0].mode,"provider_category");
});

test("select-all captions with numeric totals must match the complete catalog",()=>{
  assert.equal(catalogAllAction("Отметить всё (4 289)",4289),true);
  assert.equal(catalogAllAction("Отметить все записи",4289),true);
  assert.equal(catalogAllAction("Выбрать все компании 4\u00a0289",4289),true);
  assert.equal(catalogAllAction("Отметить всё (100)",4289),false);
  assert.equal(catalogAllAction("Отметить все на странице",4289),false);
  assert.equal(catalogAllAction("Снять все отметки",4289),false);
  assert.equal(catalogAllAction("Отметить все",10001),false);
});
