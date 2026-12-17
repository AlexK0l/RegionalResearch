import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {acceptSabyPublicIdentityFallback} from "../src/sabyPublicIdentityFallback.js";
import {compareSabyPublicRequisites} from "../src/sabyPublicRegisteredIdentity.js";
import {projectSabyAtomicOwner} from "../src/sabyExportAtomicSnapshot.js";
import {createSabyExportQueue} from "../src/sabyExportQueue.js";
import {acknowledgedOwnerBinding,openSabyAcknowledgedCard} from "../src/sabyAcknowledgedOwner.js";
import {matchesSabyProfileReport,readSabyProfileDisplay} from "../src/sabyProfileDisplay.js";
import {recoveredSabyOwner,verifiedSabyNativeNames,sameSabyNativeDocumentName} from "../src/sabyNativeRegisteredNames.js";
import {matchSabyExportFilename,matchSabyExportDocumentOwner,projectSabySerialHistory,
  inspectSabyDurablePendingReceipt} from "../src/sabyExportSerialAdapter.js";
import {parseSabyExportWorkbook} from "../src/sabyExportWorkbook.js";
import {sameSabyExportVerifiedOwner} from "../src/sabyExportOwnerRecovery.js";
import XLSX from "xlsx";
const inn="7707083893",kpp="770101001",ogrn="1027700132195";
const name="ООО Альфа Транспорт",title="Альфа Карго",short="Альфа Карго, ООО";
const full='ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ "АЛЬФА ТРАНСПОРТ"';
const route="https://profile.saby.ru/page/contractor-info?id="+randomUUID();
const text=["Реквизиты","ИНН",inn,"КПП",kpp].join("\n");
const cardAssessment={reason:"legal_name_not_verified",detail:{hasScopedInn:true}};
const selection={format:"xlsx",sections:["О компании"],fleet_unavailable:true};
const stamp=new Date().toISOString();
const original={inn,kpp,name,source_url:route,verified_at:stamp};
const ticket={id:randomUUID(),owner:original,state:"uncertain",reason:"manual_review",receipt_key:"a".repeat(64),created_at:stamp};
const evidence={owner:{...original,verified:true},observed_at:stamp};
function verified(){
  const publicResult=compareSabyPublicRequisites({expectedInn:inn,expectedKpp:kpp,expectedName:name,
    publicTitle:title,records:[{name:full,inn,kpp,ogrn}],url:"https://saby.ru/profile/"+inn+"-"+kpp});
  const result=acceptSabyPublicIdentityFallback({expectedInn:inn,expectedName:name,privateRoute:route,cardAssessment,
    privateText:text,privateHeadings:[title],selectedSearchTitle:title,publicResult});
  return {...result,public_verification:{reason:publicResult.reason}};
}
function initial(){
  const identity=verified().identity;
  return projectSabyAtomicOwner({title,text,kind:"registered_alias"},{inn,name,route,identity});
}
function recovery(){
  const events=[];
  return {events,args:{ticket,evidence,wait:async()=>{},page:{goto:async()=>{},url:()=>route},
    read:async()=>({inn,kpp,title,route}),onEvent:e=>events.push(e),publicCheck:async()=>verified()}};
}
function book({legal=full,display=short,number=inn,branch=kpp,reg=ogrn}={}){
  const b=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([["Наименование поля","Значение"],[],
    ["Полное название",legal],["Краткое название",display],["ИНН",number],["КПП",branch],
    ...(reg?[["ОГРН",reg]]:[]),["Численность сотрудников","12 чел."]]),"О компании");
  return XLSX.read(XLSX.write(b,{type:"buffer",bookType:"xlsx"}),{type:"buffer"});
}

test("unqualified title reproduces both original gates, then binds the verified display without inventing a registered alias",async()=>{
  const {args,events}=recovery();
  assert.equal(verifiedSabyNativeNames(verified().identity,title),null);
  const c=await openSabyAcknowledgedCard(args);
  assert.equal(c.owner.registered_alias,undefined);
  assert.equal(c.owner.saby_display.card_title,title);assert(await c.verifyOwner());
  assert.deepEqual(events.map(x=>x.reason),["original_binding","saby_scope_unsupported","exact_registered_name_and_inn_kpp",
    "saby_profile_display_verified","fresh_saby_display"]);
  assert(!JSON.stringify(events).includes(inn));assert(!JSON.stringify(events).includes(title));
  assert.equal(ticket.owner.saby_display,undefined);
});
test("the verified private and public captions survive reservation, serialization, notification lookup and restart",async()=>{
  const owner=initial();
  assert(owner.saby_display);assert(!owner.registered_alias);
  const queue=createSabyExportQueue({persist:async()=>{}});
  const original=await queue.reserve(owner,selection);
  const label="Сведения по контрагенту "+title+" (ИНН "+inn+")";
  const history=projectSabySerialHistory([{title:"Выгрузка: Экспорт сведений по контрагенту",key:"exact",
    ready:true,downloads:1,report:label}],original.owner);
  const key=history[0].receipt_key;
  const submitted=await queue.submitted(original.id,key);
  const polled=await inspectSabyDurablePendingReceipt({ticket:submitted,generation:{key,observed:false,deadline:500},
    read:async()=>history,now:()=>1});
  assert.equal(polled.status,"ready");
  await queue.uncertain(original.id,"manual_review");
  const restored=createSabyExportQueue({snapshot:JSON.parse(JSON.stringify(queue.snapshot())),persist:async()=>{}});
  const t=restored.snapshot().items[0];
  const {args,events}=recovery();
  const ev={owner,observed_at:owner.verified_at};
  const result=await openSabyAcknowledgedCard({...args,ticket:t,evidence:ev,publicCheck:()=>assert.fail("no second lookup")});
  assert.equal(events.at(-1).reason,"stored_saby_display");
  assert(matchSabyExportFilename(label+".xlsx",result.owner));
  assert(matchSabyExportDocumentOwner(label,t.owner));
  assert(sameSabyExportVerifiedOwner(owner,result.owner));
  const other=structuredClone(owner);other.saby_display.card_title="Чужая компания";
  assert(!sameSabyExportVerifiedOwner(owner,other));
  assert.throws(()=>acknowledgedOwnerBinding(t,{...ev,owner:other}),/OWNER_DISPLAY/);
  const bad=queue.snapshot();bad.items[0].owner.saby_display.kpp="770201001";
  assert.throws(()=>createSabyExportQueue({snapshot:bad,persist:async()=>{}}),/PROFILE_DISPLAY/);
});
test("a distinct caption with no durable proof is rejected before reserving a new export",()=>{
  const identity=verified().identity;
  for(const field of ["public_match","private_pair_basis"]){
    const invalid={...identity,[field]:null};
    assert.equal(projectSabyAtomicOwner({title,text,kind:"registered_alias"},{inn,name,route,identity:invalid}),null);
  }
  const owner=initial();
  assert(sameSabyNativeDocumentName(owner,name));
  assert(!sameSabyNativeDocumentName(owner,"Альфа (АО) Транспорт"));
  const altered={...owner,saby_display:{...owner.saby_display,kpp:"770201001"}};
  assert(!sameSabyNativeDocumentName(altered,name));
});
test("a registered caption cannot migrate across conflicting identities or be inferred from public text alone",()=>{
  for(const [changes,heading] of [[{public_match:null},title],[{private_pair_basis:null},title],
    [{verification:"registered_independent_private_requisites"},title],[{verified:false},title],
    [{registered_name:"ООО Другая"},title],[{public_title:"Другой заголовок"},title],
    [{public_title:"Альфа Карго, АО"},"Альфа Карго, АО"],
    [{public_title:"Альфа Карго, АО (депо)"},"Альфа Карго, АО (депо)"],
    [{public_title:"Альфа Карго (филиал)"},"Альфа Карго (филиал)"],
    [{name:"ООО Номер 7",registered_name:"ООО Номер 7",public_title:"Груз 8"},"Груз 8"]]){
    assert.equal(readSabyProfileDisplay({...verified().identity,...changes},heading).display,null);
  }
  const owner=initial();
  for(const caption of ["Альфа Карго, АО","Другая, ООО","Альфа Карго № 2, ООО","Альфа Карго (ИП)"])
    assert(!sameSabyNativeDocumentName(owner,caption));
  assert(!matchSabyExportFilename("Сведения по контрагенту "+title+" (ИНН 7702070139).xlsx",owner));
});
test("name proof may travel with a single acknowledged file but cannot replace owner fields or authorize another ticket",()=>{
  const proof={id:ticket.id,receipt_key:ticket.receipt_key,saby_display:initial().saby_display};
  const enriched=recoveredSabyOwner(ticket,proof);
  assert.equal(enriched.verified_at,original.verified_at);
  assert.equal(enriched.source_url,original.source_url);
  assert(matchesSabyProfileReport(enriched,full,short));
  for(const fields of [{id:randomUUID()},{receipt_key:"c".repeat(64)},{saby_display:{...proof.saby_display,inn:"7702070139"}}])
    assert.throws(()=>recoveredSabyOwner(ticket,{...proof,...fields}),/OWNER_PROOF/);
  assert(!ticket.owner.saby_display);
});
test("a display never substitutes for the full workbook owner, missing legal form, identifiers or conflicting OGRN",()=>{
  const owner=initial();
  assert.throws(()=>parseSabyExportWorkbook(book(),original),/MISMATCH_FULL_SHORT_NAME/);
  for(const reg of [ogrn,null]){
    const parsed=parseSabyExportWorkbook(book({reg}),owner);
    assert.equal(parsed.identity.name,name);assert.equal(parsed.identity.ogrn,reg);
    assert.equal(parsed.identity.reported_short_name,short);
  }
  for(const overrides of [{number:"7702070139"},{branch:"770201001"},{reg:"1027700132196"},{display:title},
    {display:"АО Альфа Карго"},{legal:"ООО Чужая"},{display:"ООО Другая"},{legal:short,display:full}]){
    assert.throws(()=>parseSabyExportWorkbook(book(overrides),owner),/MISMATCH/);
  }
});
test("only temporary public page unavailability allows one further read on an unchanged card",async()=>{
  for(const reason of ["public_page_unavailable","legal_form_conflict","public_page_challenge"]){
    const {args}=recovery();let calls=0;
    args.publicCheck=async()=>++calls===1?{ok:false,reason:"public_identity_unverified",public_verification:{reason}}:verified();
    if(reason==="public_page_unavailable"){
      assert((await openSabyAcknowledgedCard(args)).owner.saby_display);assert.equal(calls,2);
    }else{
      await assert.rejects(openSabyAcknowledgedCard(args),/NAME_UNVERIFIED/);assert.equal(calls,1);
    }
  }
});

test("Saby accounting location after the stated form requires the entire independently recorded heading",async()=>{
  const base="Альфа Транспорт, ООО";
  const label=base+" (Административное здание - бухгалтерия)";
  const bind=(a=label,b=a)=>({...original,saby_display:{...initial().saby_display,public_title:a,card_title:b}});
  const owner=bind();
  const result=parseSabyExportWorkbook(book({display:label,reg:null}),owner);
  assert.equal(result.identity.reported_short_name,label);
  assert.equal(result.identity.reported_full_name,full);
  assert.equal(result.identity.name,name);
  assert.equal(result.identity.ogrn,null);
  assert.equal(result.identity.basis,"about_inn_kpp_independent_registered_names");
  const no=(title,owner=bind(title))=>assert.throws(
    ()=>parseSabyExportWorkbook(book({display:title}),owner),/MISMATCH_FULL_SHORT_NAME/);
  no(label,original);
  no(label,bind(base,label));
  no(label,bind(label,base));
  no(label.replace("бухгалтерия","филиал"));
  no(label.replace("ООО","АО"));
  no(label.replace("Альфа Транспорт","Энергия"));
  no(label.replace("здание","здание 3"));
  no(label.replace(", ООО",""));
  no(label.replace(" - "," и "));
  no(label.replace(" - "," "),owner);
  assert.throws(()=>parseSabyExportWorkbook(book({display:label,branch:"770201001"}),owner),/MISMATCH_KPP/);
});
