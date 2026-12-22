import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {createHash} from "node:crypto";
import {EventEmitter} from "node:events";
import {identifyRegionalReceipt,locateRegionalReceipt} from "../src/sabyRegionalReceipt.js";
import {checkRegionalTransfer} from "../src/sabyRegionalCatalogUi.js";
import {CATALOG} from "../src/sabyBulkCatalogUi.js";
import {pinRegionalOrder,readPreviousBatch} from "../scripts/saby-regional-receipt.mjs";

const from=1797856000000,count=231992,pin={from,to:from+2100,count};
const source="73bdfa75a8533c46c1ec45de791ad877f8f51b71";
const title='Выгрузка в Excel - "Компании"';
const row={captions:[title],key:"history-001",text:title+" Скачать",stamps:[new Date(from+1500).toISOString()],downloads:1,actions:1};
const lines=[
  [-100000,"BATCH_LOCKED",source],[-10,"BATCH_PIN",{scope:"Рязанская область"}],
  [0,"BATCH_AUTHORIZED",{matched:count,selected:count,max_orders:1}],
  [2100,"BATCH_UI",{stage:"excel_requested",selected:count}],
  [722150,"BATCH_UI",{stage:"catalog_operation",operation:"RESTORE_FILTER",status:"start"}],
  [755000,"BATCH_ACQUIRED",{code:"SABY_DIRECT_CATALOG_DOWNLOAD"}],
  [756000,"BATCH_PRESERVED",{pending:true,intent:true,receipts:310,restore_pending:false,cursor:true,result:true}]];
function journal(input=lines){
  return input.map(([offset,tag,v])=>JSON.stringify({_SYSTEMD_INVOCATION_ID:"a34840f116514e4a9e5789ded85926ee",
    __REALTIME_TIMESTAMP:String((from+offset)*1000),MESSAGE:tag+" "+(typeof v==="string"?v:JSON.stringify(v))})).join("\n");
}
test("a request click is not a provider receipt, measure until restore separately",()=>{
  const info=readPreviousBatch(journal());
  assert.equal(info.wait_ms,720050);
  assert.equal(info.timeout_window_reached,true);
  assert.equal(info.processing_seen,false);
  const short=structuredClone(lines);short[4][0]=20000;
  assert.equal(readPreviousBatch(journal(short)).timeout_window_reached,false);
  assert.throws(()=>readPreviousBatch(journal([...lines,lines[2]])),/INCOMPLETE/);
  assert.throws(()=>readPreviousBatch(journal().replaceAll("a34840f1","b34840f1")),/SOURCE/);
  assert.throws(()=>readPreviousBatch(journal().replaceAll("231992","231993")),/SCOPE/);
});

test("only the original account, cycle, region, count, intent time and unresolved reservation match",t=>{
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"rr-receipt-")));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const hash=v=>createHash("sha256").update(v).digest("hex");
  const account=hash("fixture"),cycleId="c".repeat(36),marker=dir+"/intent.json";
  const batch={regional:true,count,matchedCount:count,region:"Рязанская область",scope:"all",filterDigest:"a".repeat(64)};
  const key=hash(JSON.stringify([batch.region,batch.scope,batch.filterDigest,batch.count,"regional",batch.matchedCount]));
  const ledgerKey=hash(JSON.stringify([account,cycleId,key]));
  fs.mkdirSync(dir+"/"+ledgerKey);
  const save=(file,data)=>{
    fs.writeFileSync(file,JSON.stringify(data));
    fs.utimesSync(file,new Date(from),new Date(from));
  };
  const pending=dir+"/pending-"+account+".json";
  save(marker,{account,cycleId,count,filterDigest:batch.filterDigest});
  save(pending,{version:1,account,ledgerKey});
  const order={...batch,key,account,cycleId,version:1,phase:"pending"};
  save(dir+"/"+ledgerKey+"/state.json",order);
  const check=fields=>pinRegionalOrder({ledger:dir,records:[{...order,reserved:true}],account,cycleId,marker,pin,...fields});
  assert.equal(check({}),check({}));
  assert.throws(()=>check({cycleId:"d".repeat(36)}),/PENDING/);
  assert.throws(()=>check({pin:{...pin,from:from+180000}}),/TIME/);
  assert.throws(()=>check({records:[{...order,reserved:false}]}),/PENDING/);
  fs.unlinkSync(pending);
  assert.throws(()=>check({}),/ENOENT/);
});
test("unrelated and stale files cannot be picked by title, order, partial count or an arbitrary ready button",()=>{
  const pick=r=>identifyRegionalReceipt([r],pin).choice;
  assert.ok(pick(row)?.timed);
  assert.ok(pick({...row,text:"Рязанская область Выбрано 231 992",stamps:[]})?.scoped);
  for(const delta of [{stamps:[]},{stamps:["12:10"]},{stamps:[new Date(from-3600000).toISOString()]},
    {key:""},{downloads:2},{actions:2},{text:"Сведения по контрагенту"},{text:"Тульская область"},
    {text:"Выгружено 10 000"},{captions:["Выгрузка: Экспорт сведений по контрагенту"]}])
    assert.equal(pick({...row,...delta}),null);
  assert.equal(identifyRegionalReceipt([row,{...row,key:"second"}],pin).choice,null);
  assert.equal(identifyRegionalReceipt([row,{...row,captions:["другая операция"]}],pin).choice,null);
});
test("classifies visible Saby errors without disclosing raw text or operation IDs",()=>{
  for(const [text,expected] of [["Превышен лимит","limit"],["Недостаточно прав","access"],["Формируется","running"],["Ошибка сервера","failed"]]){
    const v=identifyRegionalReceipt([{...row,text}],pin);
    assert.equal(v.status,expected);assert.equal(v.choice,null);
    assert(!JSON.stringify(v).includes(row.key));
  }
});
test("timeout, transfer failure, duplicate browser events and cancellation stay distinct",async()=>{
  for(const [file,n,reason] of [[null,0,"TIMEOUT"],[{},1,"MULTIPLE"],[{failure:async()=>"canceled"},0,"CANCELLED"],
    [{failure:async()=>"uncertain"},0,"TRANSFER_FAILED"],[{failure:async()=>"Disk full"},0,"DISK"]]){
    await assert.rejects(checkRegionalTransfer(file,()=>n),new RegExp("DOWNLOAD_"+reason));
  }
  await checkRegionalTransfer({failure:async()=>null},()=>0);
});
function historyFixture(t,mutate=false){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rr-history-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const filename=path.join(dir,"fixture.xlsx");fs.writeFileSync(filename,"mock");
  let reads=0,clicks=0;
  const page=new EventEmitter();
  const control={filter(){return this;},count:async()=>1,locator(){return this;},
    evaluate:async()=>[{...row,key:mutate&&++reads===3?"foreign":row.key}],
    elementHandle:async()=>({evaluate:async()=>true,dispose:async()=>{},click:async()=>{
      clicks++;page.emit("download",{failure:async()=>null,path:async()=>filename,suggestedFilename:()=>"Компании.xlsx"});
    }})};
  page.url=()=>CATALOG;
  page.locator=()=>control;
  page.waitForEvent=e=>new Promise(resolve=>page.once(e,resolve));
  return {page,clicks:()=>clicks};
}
test("three stable observations authorize only the existing download and preserve privacy",async t=>{
  const {page,clicks}=historyFixture(t);
  const events=[];
  let staged=0;
  const r=await locateRegionalReceipt({page,ui:{},pin,check:async()=>{},announce:(k,e)=>events.push(e),
    onFile:async(f,proof)=>{assert.match(proof.key,/^[a-f0-9]{64}$/);staged++;}});
  assert.equal(r.status,"staged");assert.equal(staged,1);assert.equal(clicks(),1);
  assert(!JSON.stringify(events).includes(row.key));assert.equal(page.listenerCount("download"),0);
});
test("a virtualized history row that changes during the guard cannot be clicked",async t=>{
  const {page,clicks}=historyFixture(t,true);
  await assert.rejects(locateRegionalReceipt({page,ui:{},pin,check:async()=>{},announce(){},onFile:async()=>assert.fail()}),/ROW_CHANGED/);
  assert.equal(clicks(),0);
});
for(const variant of ["notice","caption","history","competing","export"]){
test("browser: existing regional history access "+variant+", never Excel or Abort",
 {skip:process.env.SABY_CATALOG_BROWSER_FIXTURES!=="1",timeout:35000},async t=>{
  const {chromium}=await import("playwright");
  const {SABY_EXPORT_UI:ui}=await import("../src/sabyExportVisibleUi.js");
  const browser=await chromium.launch({headless:true,args:["--no-sandbox"]});
  t.after(()=>browser.close());
  const page=await browser.newPage({acceptDownloads:true});
  await page.route("**/*",route=>route.fulfill({contentType:"text/html; charset=utf-8",body:`<!doctype html>
    <div templateforlog="LongOperations/notifier:View"><div data-qa="longOperations_notifier__popup">
    <span class="LongOperations-Notifier__header__title" onclick="trace.push('history');document.querySelector('#stack').hidden=false">${title}</span>
    <button data-qa="longOperations_notifier__abort" onclick="trace.push('abort')">Прервать</button></div></div>
    <button data-qa="export" onclick="trace.push('order')">Excel</button>
    <div id="stack" hidden templateforlog="LongOperations/history:InStack"><div data-qa="longOperations_history__popup">
    <div data-qa="row" item-key="history-001"><div data-qa="cell">
    <span>${title}</span><time datetime="${row.stamps[0]}">12:26</time>
    <a data-qa="LongOperations-history__actionButton" download="Компании.xlsx" href="data:application/octet-stream;base64,QQ==" onclick="trace.push('download')">Скачать</a>
    </div></div></div></div><script>window.trace=[]</script>`}));
  await page.goto(CATALOG);
  await page.evaluate(variant=>{
    const header=document.querySelector(".LongOperations-Notifier__header__title");
    if(variant==="notice")return;
    if(variant==="caption"){header.className="controls-Header__caption";return;}
    const open=header.onclick;
    header.closest('[data-qa="longOperations_notifier__popup"]').remove();
    const wrapper=document.querySelector('[templateforlog="LongOperations/notifier:View"]');
    for(let i=0;i<(variant==="competing"?2:1);i++){
      const b=document.createElement("button");
      b.innerText="История операций";b.onclick=open;wrapper.append(b);
      if(variant==="export"){b.dataset.qa="export";b.onclick=()=>trace.push("order");}
    }
  },variant);
  if(variant==="competing"||variant==="export"){
    await assert.rejects(locateRegionalReceipt({page,ui,pin,check:async()=>{},announce(){},onFile:async()=>assert.fail()}),
      variant==="export"?/HISTORY_CONTROL/:/AMBIGUOUS_CONTROL/);
    assert.deepEqual(await page.evaluate(()=>window.trace),[]);
    return;
  }
  const r=await locateRegionalReceipt({page,ui,pin,check:async()=>{},announce(){},onFile:async()=>{}});
  assert.equal(r.status,"staged");
  assert.deepEqual(await page.evaluate(()=>window.trace),["history","download"]);
});
}
