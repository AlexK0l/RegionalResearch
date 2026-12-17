import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {makeCopy,assertPreserved,publishFiles,makeFiles} from "../scripts/saby-reviewed-copy.mjs";
import {sabyRegistryAccount,openSabyCompanyRegistry} from "../src/sabyCompanyRegistry.js";
import {SABY_BULK_COLUMNS,normalizeSabyBulkRow} from "../src/sabyBulkCompanyWorkbook.js";
const inn="7707083893",kpp="770101001",ogrn="1027700132195";
const title='ООО "РТ"',full="ООО Регион Тест";
const date=Date.now(),phone="+74951112233",email="example@example.org";
const record={status:"verified",official_inn:inn,official_kpp:kpp,official_ogrn:ogrn,
  official_name:full,public_short_name:"РТ, ООО"};
function setup(t,stamp=new Date(date).toISOString()){
  const d=fs.mkdtempSync(path.join(os.tmpdir(),"rr-review-")),filename=path.join(d,"db.sqlite");
  const account=sabyRegistryAccount("fixture");
  const raw={...Object.fromEntries(SABY_BULK_COLUMNS.map(k=>[k,""])),ИНН:inn,КПП:kpp,ОГРН:ogrn,Название:title,
    "Телефоны":phone,email,"Количество сотрудников":"32","Выручка":"12000000"};
  const db=openSabyCompanyRegistry({filename,account});
  db.importSource({kind:"bulk",scope:"all",sourceRef:"fixture",digest:"a".repeat(64),observedAt:stamp,
    rows:[normalizeSabyBulkRow(raw)]});
  db.close();
  const registry=openSabyCompanyRegistry({filename,account,readOnly:true});
  t.after(()=>{registry.close();fs.rmSync(d,{recursive:true,force:true});});
  const source={direct_buyers:[{ИНН:inn,Организация:full,Телефон:"","Электронная почта":"",Численность:"",
    __evidence:{notes:["test"]}}],leasing:[],intermediaries:[],statistics:[],qualification_review:[{id:2}]};
  const calls=[];
  return {d,source,targets:[{kind:"names",inn,kpp,ogrn,title,source:full}],registry,calls,
    now:()=>date,policy:{maxAgeDays:30,undatedHashes:new Set()},wait:async()=>{},
    check:async()=>{},read:async x=>{calls.push(x.inn);return record;}};
}
test("a real hashed Saby catalog and two confirmed Saby names may only fill missing fields on a clone",async t=>{
  const x=setup(t),before=structuredClone(x.source);
  const c=await makeCopy(x),r=c.output.direct_buyers[0];
  assert.deepEqual(x.calls,[inn]);
  assert.deepEqual(x.source,before);assert.equal(r.Организация,full);assert.equal(r.КПП,undefined);
  assert.equal(r.Численность,32);assert.equal(r["Электронная почта"],email);
  assert.equal(r.Телефон,phone.slice(1));assert.equal(r.__evidence.saby,undefined);
  assert.equal(r.__evidence.saby_registry_bulk.source,"SABY_BULK");
  assert.equal(r.__evidence.saby_profile_review.short_name,"РТ, ООО");
  assert.deepEqual(c.summary.added,{phone:1,email:1,employees:1});
  assert.equal(c.summary.new_orders,0);
  assert.equal((await makeCopy({...x,source:c.output})).changes.length,0);
  assert.deepEqual(x.calls,[inn]);
  r.Организация="Подмена";
  assert.throws(()=>assertPreserved(before,c.output,c.changes),/COPY_(PROOF|PRIOR_DATA_CHANGED)/);
});
test("no profile visits for existing data, stale source, explicit conflicting KPP or missing catalog",async t=>{
  for(const kind of ["existing","expired","undated","conflict","missing"]){
    const x=setup(t,kind==="expired"?new Date(date-40*86400000).toISOString():kind==="undated"?null:undefined);
    const r=x.source.direct_buyers[0];
    if(kind==="conflict")r.КПП="771101001";
    if(kind==="existing")Object.assign(r,{Телефон:"проверить","Электронная почта":"предыдущая",Численность:0});
    if(kind==="missing")x.registry={registrationHint:()=>null};
    const copy=await makeCopy(x);assert.deepEqual(copy.output,x.source);assert.deepEqual(x.calls,[]);
  }
});
test("competing contacts, confirmed prior data and different source registrations are protected",async t=>{
  const x=setup(t);
  x.source.leasing.push({ИНН:"1234567890",Телефон:phone,"Электронная почта":email});
  const copy=await makeCopy(x);
  assert.deepEqual(copy.summary.added,{phone:0,email:0,employees:1});
  for(const diff of [{official_ogrn:"1027739058258"},{official_name:"ООО Другое"},
      {public_short_name:"ООО Иное"},{status:"review",reason:"inn_kpp_conflict"}]){
    const c=await makeCopy({...x,read:async()=>({...record,...diff})});
    assert.deepEqual(c.output,x.source);
  }
  x.source.direct_buyers[0].Численность=7;
  assert.deepEqual((await makeCopy(x)).output,x.source);
});
test("stop before a profile on a new job, never replace outputs, never accept a bad workbook",async t=>{
  const x=setup(t);
  await assert.rejects(makeCopy({...x,check:async()=>{throw Error("busy");}}),/busy/);
  assert.deepEqual(x.calls,[]);
  const copy=await makeCopy(x);
  await assert.rejects(makeFiles({final_result:x.source},copy,{},async()=>Buffer.from("bad")));
  const dest=path.join(x.d,"saved"),f=path.join(dest,"saby-review.json");
  publishFiles(x.d,dest,{"saby-review.json":Buffer.from("first")});
  assert.throws(()=>publishFiles(x.d,dest,{"saby-review.json":Buffer.from("other")}),/DEST/);
  assert.equal(fs.readFileSync(f,"utf8"),"first");assert.equal(fs.statSync(f).mode&0o777,0o600);
});
