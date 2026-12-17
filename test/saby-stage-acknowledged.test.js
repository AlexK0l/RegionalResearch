import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID,createHash} from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import XLSX from "xlsx";
import {createSabyExportQueue} from "../src/sabyExportQueue.js";
import {selectPending,pinnedSidecars,recoverCopy,priorEvents} from "../scripts/saby-stage-acknowledged.mjs";

const hash=x=>createHash("sha256").update(x).digest("hex");
const ready={receipt_key:hash("older"),ready:true,pending:false,owner_matched:false};
const pending={receipt_key:hash("saby-export-history-v1\0exact"),ready:false,pending:true,owner_matched:false};
const selection={format:"xlsx",sections:["О компании"],fleet_unavailable:true};
const stamp=new Date().toISOString();
const owner={verified:true,name:"ООО Пример",inn:"7707083893",kpp:"770101001",verified_at:stamp,
  source_url:"https://profile.saby.ru/page/contractor-info?id="+randomUUID()};
const evidence={owner,observed_at:stamp,index:null,mode:"export_first_passive",navigation_total:null};
function workbook(inn,short=owner.name){
  const b=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([["Наименование поля","Значение"],[],
    ["Полное название",owner.name],["Краткое название",short],["ИНН",inn],
    ["КПП",owner.kpp],["Численность сотрудников","12 чел."]]),"О компании");
  return XLSX.write(b,{type:"buffer",bookType:"xlsx",compression:true});
}
async function fixture(t){
  const parent=fs.mkdtempSync(path.join(os.tmpdir(),"rr-stage-"));
  t.after(()=>fs.rmSync(parent,{recursive:true,force:true}));
  const q=createSabyExportQueue({persist:async()=>{}});
  const other=await q.reserve({...owner,inn:"7702070139"},selection);
  await q.submitted(other.id,ready.receipt_key);await q.ready(other.id,ready.receipt_key);
  await q.fallback(other.id,"parse_failed",{confirmedTerminal:true});
  const initial=await q.reserve(owner,selection);
  const x={version:1,ticket_id:initial.id,inn:owner.inn};
  const intent={...x,created_at:initial.created_at,before:null,known:[ready],excluded_receipt_keys:[ready.receipt_key]};
  const proof={...x,mode:"pending_window_v1",after:[pending,ready],receipt_key:pending.receipt_key,
    notice:{state:"pending",owner_matched:false}};
  for(const [k,v] of Object.entries({"receipt-intent":intent,"receipt-pending":proof,supplement:evidence}))
    fs.writeFileSync(path.join(parent,k+"-"+initial.id+".json"),JSON.stringify(v));
  await q.submitted(initial.id,pending.receipt_key);
  await q.uncertain(initial.id,"manual_review");
  const snapshot=q.snapshot(),ticket=snapshot.items.at(-1),calls=[];
  const file=path.join(parent,"ledger.json");fs.writeFileSync(file,JSON.stringify(snapshot));
  const adapter={recoverReady:async(t,opts)=>{
      calls.push("history");assert.deepEqual(t,ticket);assert.equal(opts.acknowledged,true);
      return {status:"ready",receipt_key:pending.receipt_key};
    },download:async t=>{
      calls.push("download");assert.equal(t.state,"ready");assert.equal(t.id,ticket.id);
      return {receipt_key:t.receipt_key,bytes:workbook(owner.inn)};
    }};
  const args={account:"fixture",sweepId:randomUUID(),directory:path.join(parent,"isolated"),snapshot,ticket,evidence,
    guard:async()=>{assert.equal(fs.readFileSync(file,"utf8"),JSON.stringify(snapshot));},
    openAdapter:()=>adapter,retain:async(b,sha)=>{calls.push("retain");assert.equal(hash(b),sha);}};
  return {args,adapter,parent,calls};
}
test("a validated pending acknowledgement may download only into the isolated journal",async t=>{
  const {args,parent,calls}=await fixture(t);
  const before=fs.readFileSync(parent+"/ledger.json");
  assert.deepEqual(pinnedSidecars(parent,args.ticket).evidence,evidence);
  const result=await recoverCopy(args);
  assert(result.parsed&&result.other_tickets_unchanged);
  assert.deepEqual(calls,["history","download","retain"]);
  assert.deepEqual(fs.readFileSync(parent+"/ledger.json"),before);
  await assert.rejects(recoverCopy(args),/NOT_EMPTY/);
});
test("a competing or corrupt pending proof is rejected before connecting to Saby",async t=>{
  const {args,parent}=await fixture(t),id=args.ticket.id;
  const file=parent+"/receipt-fast-ready-"+id+".json";
  fs.writeFileSync(file,"{}");assert.throws(()=>pinnedSidecars(parent,args.ticket),/COMPETING_FILES/);
  fs.unlinkSync(file);
  fs.writeFileSync(parent+"/receipt-pending-"+id+".json","{}");
  assert.throws(()=>pinnedSidecars(parent,args.ticket),/PENDING_PROOF/);
});
test("a different confirmed receipt cannot be downloaded",async t=>{
  const {args,adapter,calls}=await fixture(t);
  adapter.recoverReady=async()=>({status:"ready",receipt_key:ready.receipt_key});
  await assert.rejects(recoverCopy(args),/RECOVERY_PROOF/);assert.deepEqual(calls,[]);
});
test("a transfer without the bound receipt cannot enter staging",async t=>{
  const {args,adapter,calls}=await fixture(t);
  adapter.download=async()=>({receipt_key:ready.receipt_key,bytes:workbook(owner.inn)});
  await assert.rejects(recoverCopy(args),/TRANSFER/);assert.deepEqual(calls,["history"]);
});
test("a rejected workbook is kept apart from the source without another download",async t=>{
  const {args,adapter,calls}=await fixture(t);
  adapter.download=async()=>({receipt_key:pending.receipt_key,bytes:workbook("7702070139")});
  await assert.rejects(recoverCopy(args),/SABY_EXPORT_/);
  assert.deepEqual(calls,["history","retain"]);await args.guard();
});
test("109 completed, 68 acknowledged, one unresolved at ordinal 110 and no repeats are mandatory",()=>{
  const plan=Array.from({length:413},(_,i)=>String(1100000000+i));
  const cp={phase:"saby",saby_stats:{xlsxBlocked:true},saby_pass_state:{phase_index:0,
    attempted:plan.slice(0,109).map(x=>"full:"+x)}};
  const saves=Array.from({length:68},(_,i)=>({row:i===67?110:i+1,started:1,returned:1}));
  const trace={unreadable:0,ui:{repeated:0,unattributed:0,started:68,returned:68},saves};
  const items=saves.map(({row},i)=>({receipt_key:hash(String(i)),owner:{inn:plan[row-1]},
    state:i===67?"uncertain":i<61?"parsed":"fallback",reason:i===67?"manual_review":undefined}));
  const check=()=>selectPending({plan,cp,trace,items});
  assert.equal(check(),items.at(-1));trace.ui.repeated=1;assert.throws(check,/UI/);trace.ui.repeated=0;
  items.at(-1).state="ready";assert.throws(check,/TICKETS/);items.at(-1).state="uncertain";
  cp.saby_pass_state.attempted.push("full:"+plan[109]);assert.throws(check,/POSITION/);
});
test("postmortem restricts the old output to ordinal 110 and safe codes",()=>{
  const data=[{row:109,event:"name_evidence",reason:"discard"},{row:110,event:"alias_refused",
    reason:"public_page_unavailable",inn:owner.inn,title:"private",body:"private",pair:owner.kpp}];
  const text=JSON.stringify(priorEvents(data.map(x=>JSON.stringify(x)).join("\n")));
  assert.match(text,/public_page_unavailable/);assert.doesNotMatch(text,/private|discard|\d{6}/);
});

import {EventEmitter,once} from "node:events";
import {restrictedAdapter,parseStaged} from "../scripts/saby-stage-acknowledged.mjs";
import {SABY_EXPORT_UI as ui} from "../src/sabyExportVisibleUi.js";
for(const caption of [false,true])test("isolated adapter checks the exact key and real XLSX, distinct display="+caption,async t=>{
  const {args,parent,calls}=await fixture(t),ctx=new EventEmitter(),page=new EventEmitter();
  const before=structuredClone(args.snapshot);
  const heading=caption?"Пример Карго":owner.name;
  const file=path.join(parent,"fixture.xlsx");
  fs.writeFileSync(file,workbook(owner.inn,caption?"ООО Пример Карго":owner.name));
  const filename="Сведения по контрагенту "+(caption?heading:"Пример, ООО")+" (ИНН "+owner.inn+").xlsx";
  const profile="https://saby.ru/profile/"+owner.inn+"-"+owner.kpp;
  const tab={url:()=>profile,goto:async url=>{
    assert(caption);assert.equal(url,profile);return {status:()=>200};
  },waitForTimeout:async()=>{},evaluate:async()=>({title:heading,body:["Реквизиты","Название",owner.name,
    "ИНН",owner.inn,"КПП",owner.kpp,"ОГРН","1027700132195"].join("\n")})};
  ctx.browser=()=>({newContext:async()=>({newPage:async()=>tab,on(){},route(){},routeWebSocket(){},close:async()=>{}})});
  const download={suggestedFilename:()=>filename,failure:async()=>null,path:async()=>file,delete:async()=>{}};
  const locator=selector=>({
    filter(){return this;},first(){return this;},waitFor:async()=>{},count:async()=>1,
    getAttribute:async()=>{assert.equal(selector,ui.row+"[item-key=exact]");return "exact";},
    locator:sub=>{
      if(sub===ui.download)assert.equal(selector,ui.row+"[item-key=exact]");
      else assert.equal(sub,ui.row+"[item-key=exact]");
      return locator(sub);
    },
    click:async()=>{assert.equal(selector,ui.download);calls.push("click");page.emit("download",download);},
    evaluate:async()=>{
      assert.equal(selector,ui.history);calls.push("history");
      const data={title:"Выгрузка: Экспорт сведений по контрагенту",ready:true,downloads:1,
        report:"Сформирована печатная форма "+filename};
      return [{...data,key:"older"},{...data,key:"exact"}];
    }
  });
  Object.assign(page,{goto:async url=>assert.equal(url,owner.source_url),url:()=>owner.source_url,
    waitForTimeout:async()=>{},evaluate:async(fn,value)=>value==="exact"?"exact":({title:heading,headings:[heading],
      text:"Реквизиты\nИНН\n"+owner.inn+"\nКПП\n"+owner.kpp}),
    locator,context:()=>ctx,waitForEvent:async name=>(await once(page,name))[0]});
  args.openAdapter=()=>{
    const api=restrictedAdapter({page,ticket:args.ticket,evidence,onEvent:()=>{}});
    assert.deepEqual(Object.keys(api).sort(),["download","recoverReady"]);
    return api;
  };
  const retain=args.retain;
  args.retain=async(data,sha256,names)=>{
    await retain(data,sha256);
    if(caption)assert.equal(names.saby_display.card_title,heading);
    else assert.equal(names,null);
    const binding=hash("bound");
    const m={version:2,binding,sha256,recovery_names:names,proof_hash:hash(JSON.stringify([binding,sha256,names]))};
    const staged={data,binding,m,ticket:args.ticket,evidence};
    assert.equal(parseStaged(staged).file_sha256,sha256);
    assert.throws(()=>parseStaged({...staged,m:{...m,proof_hash:"invalid"}}),/EXISTING_BINDING/);
    if(caption)assert.throws(()=>parseStaged({...staged,m:{version:1,sha256,binding}}),/MISMATCH_FULL_SHORT_NAME/);
    else assert.equal(parseStaged({...staged,m:{version:1,sha256,binding}}).file_sha256,sha256);
  };
  assert.equal((await recoverCopy(args)).parsed,true);
  assert.deepEqual(args.snapshot,before);
  assert.deepEqual(calls,["history","history","history","history","click","retain"]);
});
