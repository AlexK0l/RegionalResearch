import test from "node:test";
import assert from "node:assert/strict";
import {expandSabyOwnContacts,mergeSabyDisclosedContacts,recoverSabyDisclosureCard}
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


test("failed disclosure can reopen only the exact newly verified route, with fresh scoped owner and no overlay",async()=>{
  const row={"ИНН":"7700000001","Организация":"ООО Альфа"};
  const identity={inn:"7700000001",name:"ООО Альфа",verified:true,kpp:"770001001"};
  for(const mode of ["ok","wrong_original","unsafe_original","wrong_return","wrong_inn",
    "wrong_name","wrong_kpp","overlay_present","owner_missing","owner_route_changed",
    "late_overlay","throw","not_verified"]){
    let route=mode==="wrong_original"?url.replace("964bc800","264bc800"):url;
    let calls=0,proofs=0,counts=0;
    const title={filter:()=>title,count:async()=>{
      counts++;
      return mode==="overlay_present"||mode==="late_overlay"&&counts>1?1:0;
    }};
    const page={url:()=>route,getByText:(text,opts)=>{
      assert.equal(text,"Контакты и телефоны");assert.equal(opts.exact,true);
      return title;
    }};
    const result=await recoverSabyDisclosureCard(page,{
      row,identity,originalUrl:mode==="unsafe_original"?url+"&v=temporary":url,
      reopen:async target=>{
        calls++;
        assert.equal(target,url);
        if(mode==="throw")throw Error("network");
        if(mode==="wrong_return")route=url.replace("964bc800","264bc800");
        return {verifiedRoute:route,identity:{...identity,
          ...(mode==="wrong_inn"?{inn:"7700000002"}:{}),
          ...(mode==="wrong_name"?{name:"ООО Бета"}:{}),
          ...(mode==="wrong_kpp"?{kpp:"770002001"}:{}),
          ...(mode==="not_verified"?{verified:false}:{})}};
      },
      verifyMarkup:async(_page,opts)=>{
        proofs++;
        assert.equal(opts.originalUrl,url);
        assert.deepEqual(opts.sections,{});
        if(mode==="owner_route_changed")route=url.replace("964bc800","264bc800");
        return mode==="owner_missing"?null:{moreContacts:false};
      }
    });
    assert.equal(calls,["wrong_original","unsafe_original"].includes(mode)?0:1,mode);
    assert.equal(result.restored,mode==="ok",mode);
    if(mode==="ok"){assert.equal(result.status,"reopened_verified");assert.equal(proofs,1);}
    if(["wrong_return","wrong_inn","wrong_name","wrong_kpp","overlay_present","not_verified"].includes(mode))
      assert.equal(proofs,0,mode);
  }
});

test("disclosure waits for a delayed Escape close and never clicks a pre-existing overlay",async()=>{
  for(const mode of ["slow_close","preexisting"]){
    let opened=mode==="preexisting",closing=false,counts=0,clicks=0,escapes=0;
    const title={filter:()=>title,count:async()=>{
      if(closing&&++counts>=3)opened=false;
      return opened?1:0;
    },evaluate:async()=>panel};
    const target={filter:()=>target,count:async()=>1,click:async()=>{clicks++;opened=true;}};
    const root={filter:()=>root,locator:()=>target};
    const page={url:()=>url,locator:()=>root,getByText:t=>t==="Контакты"?{}:title,
      keyboard:{press:async key=>{assert.equal(key,"Escape");closing=true;escapes++;}}};
    const result=await expandSabyOwnContacts(page,{row:{"ИНН":"7700000001"},
      identity:{verified:true},originalUrl:url,base,verifyMarkup:async()=>({moreContacts:true}),
      wait:async()=>{}});
    assert.equal(clicks,mode==="slow_close"?1:0);
    assert.equal(escapes,mode==="slow_close"?1:0);
    assert.equal(result.restored,mode==="slow_close");
    assert.equal(result.contacts.phones.length,mode==="slow_close"?2:1);
    assert.equal(result.closure,mode==="slow_close"?"verified":"preexisting_overlay");
  }
});
