import test from "node:test";
import assert from "node:assert/strict";
import {expandSabyOwnContacts,mergeSabyDisclosedContacts}
  from "../src/sabyContactDisclosure.js";
const url="https://profile.saby.ru/page/contractor-info?id=964bc800-1cfc-11e0-a3db-00732e102283";
const base={status:"collected",phones:["74950000001"],emails:["contact@example.org"],
  phone_details:[{phone:"74950000001",department:"приёмная"}]};
const panel="Контакты и телефоны\n+7 (495) 000-00-01\ncontact@example.org\nОтдел продаж\n+7 (495) 000-00-02\nsales@example.org";
test("owned disclosure retains base facts and deduplicates additional business contacts",()=>{
  const merged=mergeSabyDisclosedContacts(base,panel);
  assert.deepEqual(merged?.phones,["74950000001","74950000002"]);
  assert.deepEqual(merged?.emails,["contact@example.org","sales@example.org"]);
  assert.deepEqual(merged?.phone_details,[{phone:"74950000001",department:"приёмная"},
    {phone:"74950000002",department:"отдел продаж"}]);
  for(const text of [panel+"\nКонтакты связанных компаний\n+7 (495) 000-00-03",
    panel.replace("contact@example.org","foreign@example.org"),
    panel.replace("+7 (495) 000-00-01","+7 (495) 000-00-03"),
    panel+"\nИНН 7700000001",panel.repeat(2000)]){
    assert.equal(mergeSabyDisclosedContacts(base,text),null);
  }
  assert.equal(mergeSabyDisclosedContacts({status:"collected",phones:[],emails:[]},panel),null);
});
function mock(mode){
  let route=url,opened=false,clicks=0,escapes=0,reads=0,proofs=0;
  const title={filter:()=>title,count:async()=>opened?(mode==="duplicate_overlay"?2:1):0,
    evaluate:async()=>{reads++;return mode==="related"?panel+"\nКонтакты связанных компаний":
      mode==="unstable"?panel+"\n"+reads:panel;}};
  const ownHeading={};
  const target={filter:()=>target,count:async()=>mode==="duplicate_target"?2:1,
    click:async()=>{clicks++;opened=true;if(mode==="route_changed")route=url.replace("964bc800","264bc800");}};
  const root={filter:()=>root,locator:s=>{
    assert.equal(s,'[data-qa="ContractorCard-Contacts__more"]');return target;
  }};
  const page={url:()=>route,locator:s=>{
    assert.match(s,/contractorCard-dialog-Stack.*mainContacts/);return root;
  },getByText:(text,opts)=>{
    assert.equal(opts.exact,true);return text==="Контакты"?ownHeading:title;
  },keyboard:{press:async key=>{
    assert.equal(key,"Escape");escapes++;if(mode!=="close_failed")opened=false;
  }}};
  const verifyMarkup=async()=>{proofs++;return mode==="owner_missing"?null:
    mode==="restore_unverified"&&proofs>1?null:{moreContacts:true};};
  return {page,verifyMarkup,get clicks(){return clicks},get escapes(){return escapes},get reads(){return reads}};
}
test("one scoped click, two stable reads and verified Escape restoration are mandatory",async()=>{
  for(const mode of ["ok","owner_missing","duplicate_target","duplicate_overlay",
    "related","unstable","route_changed","close_failed","restore_unverified"]){
    const x=mock(mode);
    const result=await expandSabyOwnContacts(x.page,{row:{"ИНН":"7700000001"},
      identity:{verified:true},originalUrl:url,base,verifyMarkup:x.verifyMarkup,wait:async()=>{}});
    assert.equal(x.clicks,["owner_missing","duplicate_target"].includes(mode)?0:1,mode);
    assert.equal(result.contacts.phones.length,mode==="ok"?2:1,mode);
    assert.equal(result.restored,!["route_changed","close_failed","restore_unverified"].includes(mode),mode);
    if(mode==="ok"){assert.equal(result.status,"expanded");assert.equal(x.reads,2);assert.equal(x.escapes,1);}
    if(mode==="route_changed")assert.equal(x.escapes,0);
  }
});
