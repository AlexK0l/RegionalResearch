import test from "node:test";
import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import {mkdtempSync,writeFileSync,mkdirSync,readFileSync,rmSync,existsSync} from "node:fs";
import os from "node:os";
import {join} from "node:path";
import XLSX from "xlsx";
import {createSabyExportQueue} from "../src/sabyExportQueue.js";
import {verifiedInnChecksum} from "../src/sabyMissingInnRecovery.js";
import {readSabyPublicProfile} from "../src/sabyPublicRegisteredIdentity.js";
import {reviewBatch} from "../scripts/saby-cold-workbooks.mjs";

const hash=x=>createHash("sha256").update(x).digest("hex"),digest=x=>hash(JSON.stringify(x));
const labels={
  13:["Восток, АО",'ПРОИЗВОДСТВЕННО-КОММЕРЧЕСКОЕ НЕПУБЛИЧНОЕ АКЦИОНЕРНОЕ ОБЩЕСТВО "ВОСТОК"'],
  26:["СДК, ООО","ООО Сибирская дорожная компания"],
  29:["ТНЗ, ЗАО","ЗАО Транспортный научный завод"],
  34:["Севмет, ЗАО","ЗАО Северный завод металлов"],
  96:["РТ, ООО","ООО Региональный транспорт"],
  108:["Спецмаш, ООО","ООО Специальные машины"],
  110:["ООО Альфа",'ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ "АЛЬФА"',"Альфа, ООО (Административное здание - бухгалтерия)"]
};
const ogrn="1027700132195";
const encode=(p,v)=>writeFileSync(p,Buffer.isBuffer(v)?v:typeof v==="string"?v:JSON.stringify(v));
const read=p=>JSON.parse(readFileSync(p));
function book(o,full,short){
  const b=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([["Наименование поля","Значение"],[],
    ["Полное название",full],["Краткое название",short],["ИНН",o.inn],["КПП",o.kpp],
    ["Численность сотрудников","12 чел."]]),"О компании");
  return XLSX.write(b,{type:"buffer",bookType:"xlsx",compression:true});
}
async function fixture(t){
  const dataRoot=mkdtempSync(join(os.tmpdir(),"rr-batch-"));
  t.after(()=>rmSync(dataRoot,{recursive:true,force:true}));
  const run=dataRoot+"/saby-cold/ryazan-20261217",stage=dataRoot+"/saby-staged-ryazan-20261217-row110";
  const reviews=dataRoot+"/saby-verified-ryazan-20261217";
  const id=randomUUID(),account=hash("fixture"),sweep=dataRoot+"/saby-native-exports/"+account+"/sweep-"+id;
  for(const d of [run,stage,sweep])mkdirSync(d,{recursive:true,mode:0o700});
  const root="9ea795f4-a439-466a-8358-a17dc1616502",revision="b9be031f89d467006cf441e98d1f67f04a864ea2";
  const plan=Array.from({length:413},(_,i)=>Array.from({length:10},(_,k)=>String(770000000+i)+k).find(verifiedInnChecksum));
  const input={region:"Рязанская область",final_result:{direct_buyers:plan.map((inn,i)=>
    ({"ИНН":inn,"Организация":labels[i+1]?.[0]??"ООО Пример"})),intermediaries:[],leasing:[]},saby_deferred_inns:plan};
  const cp={...input,phase:"saby",source_mode:"saby",saby_whole_region_run:{root_source_id:root},
    saby_continuation_source_job_id:root,saby_continuation_root_job_id:root,saby_stats:{xlsxBlocked:true},
    saby_pass_state:{version:1,strategy:"full_card_v3",attempted:plan.slice(0,109).map(x=>"full:"+x),
      planned_inns:plan,xlsx_pipeline_id:id,phase_index:0}};
  encode(run+".json",{root,revision,account,input_hash:digest(input)});encode(run+"/input.json",input);
  encode(run+"/progress.json",{hash:digest(cp),cp});
  for(const f of ["result.json","result.xlsx","diagnostics.json"])encode(run+"/"+f,{ok:true});
  const q=createSabyExportQueue({persist:async()=>{}}),events=[];
  const selected=Array.from({length:109},(_,i)=>i+1).filter(n=>!labels[n]).slice(0,61)
    .concat(Object.keys(labels).map(Number)).sort((a,b)=>a-b);
  const files={};
  for(const row of selected){
    const inn=plan[row-1],kpp="770101001";
    const [name,full,short=name]=labels[row]||["ООО Пример"];
    const owner={verified:true,name,inn,kpp,verified_at:new Date().toISOString(),
      source_url:"https://profile.saby.ru/page/contractor-info?id="+randomUUID()};
    const t=await q.reserve(owner,{format:"xlsx",sections:["О компании"],fleet_unavailable:true});
    const key=hash("receipt"+row);
    await q.submitted(t.id,key);
    for(const stage of ["save_click_start","save_click_returned"])
      events.push(JSON.stringify({event:"SABY_STAGE12_XLSX",at:Date.now(),stage,row,pass:"full"}));
    if(row!==110)await q.ready(t.id,key);
    if(!full){
      await q.parsed(t.id,key,{file_sha256:hash("data"+row),identity:{...owner,status:"matched_export"}});
      continue;
    }
    const evidence={owner,observed_at:owner.verified_at,index:null,navigation_total:null,mode:"export_first_passive"};
    const prefix=kind=>sweep+"/"+kind+"-"+t.id+".json";
    const data=book(owner,full,short),sha256=hash(data);
    encode(prefix("supplement"),evidence);
    if(row!==110){
      await q.fallback(t.id,"parse_failed",{confirmedTerminal:true});
      const p=prefix("rejected");files[row]=p;
      encode(sweep+"/name-review-"+t.id+".xlsx",data);
      encode(p,{version:1,id:t.id,receipt_key:key,inn,reason:"SABY_EXPORT_IDENTITY_MISMATCH_FULL_SHORT_NAME",
        byte_count:data.length,file_sha256:sha256});
      continue;
    }
    const x={version:1,ticket_id:t.id,inn},r={receipt_key:hash("receipt108"),pending:false,ready:true,owner_matched:false};
    const ticket=await q.uncertain(t.id,"manual_review");
    encode(prefix("receipt-intent"),{...x,created_at:t.created_at,before:null,known:[r],excluded_receipt_keys:[r.receipt_key]});
    encode(prefix("receipt-pending"),{...x,mode:"pending_window_v1",after:[
      {receipt_key:key,ready:false,pending:true,owner_matched:false},r],receipt_key:key,notice:{state:"pending",owner_matched:false}});
    const hashes=["supplement","receipt-intent","receipt-pending"].map(k=>hash(readFileSync(prefix(k))));
    const binding=digest([root,digest(input),id,ticket,evidence,hashes]);
    const names={id:t.id,receipt_key:key,saby_display:{inn,kpp,ogrn,method:"registered_public_requisites",
      match:"registered_full_name",private_pair_basis:"strict_private_block",full_name:full,public_title:short,card_title:short}};
    encode(stage+"/original.xlsx",data);
    encode(stage+"/receipt.json",{version:2,binding,sha256,recovery_names:names,proof_hash:digest([binding,sha256,names])});
  }
  encode(run+"/events.jsonl",events.join("\n"));encode(sweep+"/ledger.json",q.snapshot());
  const calls=[],reports=[];
  const readProfile=async(inn,kpp,source)=>{
    const row=plan.indexOf(inn)+1;
    calls.push(row);
    const [title,full]=labels[row];
    const tab={url:()=>"https://saby.ru/profile/"+inn+"-"+kpp,goto:async url=>{
      assert.equal(url,tab.url());return {status:()=>200};
    },waitForTimeout:async()=>{},evaluate:async()=>({title,body:["Реквизиты","Название",full,"ИНН",inn,"КПП",kpp,"ОГРН",ogrn].join("\n")})};
    const browser={newContext:async opts=>{
      assert.equal(opts.acceptDownloads,false);assert.equal(opts.storageState.cookies.length,0);
      return {newPage:async()=>tab,on(){},route(){},routeWebSocket(){},close:async()=>{}};
    }};
    return readSabyPublicProfile(browser,inn,kpp,source);
  };
  return {options:{dataRoot,report:(event,x)=>reports.push([event,x]),readProfile},sweep,stage,reviews,calls,reports,files};
}
test("a saved receipt parses offline, six originals require exact Saby profile pairs, a rerun is entirely local",async t=>{
  const {options,sweep,calls,reports}=await fixture(t);
  const ledger=readFileSync(sweep+"/ledger.json");
  const offline=await reviewBatch({...options,readProfile:null});
  assert.deepEqual(offline.verified,[110]);assert.equal(offline.unresolved.length,6);
  assert.deepEqual(reports[0][1].queue_copy,{parsed:62,fallback:6,pending:0,other_unchanged:67});
  const real=await reviewBatch(options);
  assert.deepEqual(real.unresolved,[],JSON.stringify(reports));
  assert.deepEqual(calls,[13,26,29,34,96,108]);assert.equal(real.verified.length,7);
  const once=await reviewBatch({...options,readProfile:()=>assert.fail("no second request")});
  assert.equal(once.cached,6);assert.deepEqual(once.verified,real.verified);
  assert.deepEqual(readFileSync(sweep+"/ledger.json"),ledger);
  assert(!JSON.stringify(reports).includes(ogrn));
});
test("tampering with staged bytes, proof or the exact receipt never opens a profile",async t=>{
  for(const item of ["file","proof","receipt"]){
    const {options,stage,reviews,calls}=await fixture(t);
    const p=stage+"/receipt.json",m=read(p);
    if(item==="file")encode(stage+"/original.xlsx","foreign");
    if(item==="proof")m.recovery_names.saby_display.card_title="Другая, ООО";
    if(item==="receipt")m.binding=hash("other");
    encode(p,m);
    await assert.rejects(reviewBatch(options),/EXISTING/);assert.equal(calls.length,0);
    assert(!existsSync(reviews));
  }
});
test("profile disagreement, wrong OGRN checksum, unavailable page or other KPP never promotes a workbook",async t=>{
  const {options,reports}=await fixture(t);
  const mutations=[{official_name:"ООО Другое"},{public_short_name:"Другая, ООО"},
    {official_ogrn:"1027700132196"},{status:"review"},{official_kpp:"770201001"},{official_ogrn:""}];
  const r=await reviewBatch({...options,readProfile:async(...a)=>({...await options.readProfile(...a),...mutations.shift()})});
  assert.deepEqual(r.verified,[110]);assert.equal(r.unresolved.length,6);
  assert.equal(reports[1][1].reason,"public_full_differs");
});
test("a challenge stops requests without losing the verified offline file",async t=>{
  const {options}=await fixture(t);
  const r=await reviewBatch({...options,readProfile:async()=>({status:"review",reason:"public_page_challenge"})});
  assert.equal(r.profiles,1);assert.deepEqual(r.verified,[110]);assert.equal(r.unresolved.length,6);
});
test("a different archived receipt cannot authorize a Saby lookup",async t=>{
  const {options,files,calls}=await fixture(t);
  const file=files[13],r=read(file);r.receipt_key=hash("other");encode(file,r);
  await assert.rejects(reviewBatch(options),/DIAG_FILE_BINDING/);assert.deepEqual(calls,[]);
});
