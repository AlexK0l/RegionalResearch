import test from "node:test";
import assert from "node:assert/strict";
import {EventEmitter,once} from "node:events";
import {observeSabyDownloadNetwork,sabyDownloadUrlKind,classifyChromiumDownloadReason,
  makeSabyTransferFixture,createSabyTransferProbeServer,inspectChromiumDownload,runSabyTransferPreflight,safeSabyTransferException,
  classifySabyDownloadFailure,observeSabyTransferLifecycle}
  from "../src/sabyExportTransferDiagnostics.js";
import {checkSabyExportZip} from "../src/sabyExportWorkbook.js";

test("bounded passive observer correlates exact URL and redirects without returning URL, digest or headers",()=>{
  const context=new EventEmitter();
  const spy=observeSabyDownloadNetwork(context);
  const a={url:()=>"https://profile.saby.ru/private?secret=token"};
  const b={url:()=>"https://download.example.test/private?key=secret",redirectedFrom:()=>a,failure:()=>({errorText:"net::ERR_CONNECTION_RESET"})};
  const c={url:()=>"https://online.saby.ru/other-secret",failure:()=>({errorText:"arbitrary private text"})};
  for(const r of [a,b,c])context.emit("request",r);
  context.emit("response",{request:()=>a,status:()=>302});
  context.emit("response",{request:()=>c,status:()=>403});
  context.emit("requestfailed",b);context.emit("requestfailed",c);
  spy.identify({url:b.url});
  const out=spy.finish();
  assert.equal(out.url_kind,"https_other");
  assert.equal(out.exact_url_matches,1);
  assert.equal(out.redirect_chain_requests,2);
  assert.deepEqual(out.matched_http_statuses,[302]);
  assert.deepEqual(out.matched_errors,["ERR_CONNECTION_RESET"]);
  assert.deepEqual(out.first_party_http_errors,[403]);
  assert.deepEqual(out.first_party_errors,["unclassified"]);
  assert.ok(!JSON.stringify(out).includes("secret"));
  assert.equal(context.listenerCount("request"),0);
  assert.equal(context.listenerCount("response"),0);
  assert.equal(context.listenerCount("requestfailed"),0);
  assert.deepEqual(spy.finish(),out);
});
test("browser transfer may be invisible to request events; overflow and unmatched blob are inconclusive",()=>{
  const context=new EventEmitter(),spy=observeSabyDownloadNetwork(context,{maxRequests:1});
  context.emit("request",{url:()=>"https://profile.saby.ru/private"});
  context.emit("request",{url:()=>"https://example.test/other"});
  spy.identify({url:()=>"blob:https://profile.saby.ru/sensitive"});
  const out=spy.finish();
  assert.equal(out.url_kind,"blob");assert.equal(out.exact_url_matches,0);
  assert.equal(out.overflow,true);
  assert.equal(sabyDownloadUrlKind("https://saby.ru.example.test/a"),"https_other");
  assert.equal(sabyDownloadUrlKind("https://online.sbis.ru/"),"https_first_party");
  assert.equal(sabyDownloadUrlKind("data:private"),"data");
});
test("Chromium UI diagnostic does not expose arbitrary last-reason text and closes only its new page",async()=>{
  let closed=0,visited=0;
  const context={newPage:async()=>({goto:async url=>{assert.equal(url,"chrome://downloads/");visited++;},
    evaluate:async()=>({status:"matched",state:5,danger_type:0,dangerous:false,insecure:false,percent:-2,
      reason_text:"Network error private token"}),
    close:async()=>{closed++;}})};
  const result=await inspectChromiumDownload(context,{url:()=>"https://example.test/private",suggestedFilename:()=>"private.xlsx"},Date.now());
  assert.equal(result.reason,"network");assert.equal(result.state,5);
  assert.ok(!JSON.stringify(result).includes("private"));
  assert.equal(closed,1);assert.equal(visited,1);
  assert.equal(classifyChromiumDownloadReason("arbitrary sensitive data"),"unclassified");
  assert.equal(classifyChromiumDownloadReason("Недостаточно места на диске"),"disk_space");
  assert.equal(classifyChromiumDownloadReason("Заблокировано"),"blocked_or_security");
});
test("loopback server serves only synthetic XLSX and its fixed test page",async()=>{
  const bytes=makeSabyTransferFixture();
  checkSabyExportZip(bytes);
  const server=createSabyTransferProbeServer(bytes);
  server.listen(0,"127.0.0.1");await once(server,"listening");
  try{
    const root="http://127.0.0.1:"+server.address().port;
    const direct=await fetch(root+"/fixture.xlsx");
    assert.equal(direct.status,200);assert.match(direct.headers.get("content-disposition"),/regionalresearch-transfer-control\.xlsx/);
    assert.deepEqual(Buffer.from(await direct.arrayBuffer()),bytes);
    const blob=await fetch(root+"/blob-fixture.xlsx");
    assert.equal(blob.headers.get("content-disposition"),null);
    assert.deepEqual(Buffer.from(await blob.arrayBuffer()),bytes);
    assert.match(await(await fetch(root)).text(),/URL\.createObjectURL/);
    assert.equal((await fetch(root+"/etc/passwd")).status,404);
    assert.equal((await fetch(root,{method:"POST"})).status,405);
  }finally{server.closeAllConnections?.();await new Promise(r=>server.close(r));}
});
test("preflight setup failure cannot authorize Saby transfer",async()=>{
  const events=[];
  const result=await runSabyTransferPreflight({newPage:async()=>{throw Error("private");}},{onDiagnostic:e=>events.push(e)});
  assert.deepEqual(result,{http:false,blob:false,context_alive:true,ok:false});
  assert.ok(events.some(e=>e.phase==="new_page"&&e.status==="failed"));
  assert.equal(events.filter(e=>e.stage==="download_preflight"&&e.status==="failed").length,2);
  assert.ok(!JSON.stringify(events).includes("private"));
});

test("browser policy rejection is reported without URL and never bypassed",async()=>{
  const e=Error("Page.goto: net::ERR_BLOCKED_BY_ADMINISTRATOR at http://127.0.0.1:1234/private\nCall log: secret");
  assert.equal(safeSabyTransferException(e),"ERR_BLOCKED_BY_ADMINISTRATOR");
  assert.equal(safeSabyTransferException(Error("private token")),"unavailable");
  assert.equal(safeSabyTransferException({name:"TimeoutError",message:"private"}),"timeout");
  const events=[];
  const result=await runSabyTransferPreflight({
    newPage:async()=>({goto:async()=>{throw e;},close:async()=>{}})
  },{onDiagnostic:event=>events.push(event)});
  assert.equal(result.ok,false);
  assert.equal(events.filter(e=>e.reason==="ERR_BLOCKED_BY_ADMINISTRATOR").length,2);
  assert.ok(!JSON.stringify(events).includes("private"));
});

test("pinned Playwright known artifact failures and lifecycle events remain distinct and privacy-safe",()=>{
  assert.equal(classifySabyDownloadFailure("Pass { acceptDownloads: true } when you are creating your browser context."),"downloads_denied_by_context");
  assert.equal(classifySabyDownloadFailure("Target page, context or browser has been closed"),"target_closed");
  assert.equal(classifySabyDownloadFailure("The operation was aborted"),"operation_aborted");
  assert.equal(safeSabyTransferException(Error("locator.click: Target page, context or browser has been closed\nprivate URL")),"target_closed");
  assert.equal(safeSabyTransferException(Object.assign(Error("private path"),{code:"ENOSPC"})),"ENOSPC");
  assert.equal(safeSabyTransferException(Error("locator.click: Page crashed")),"page_crashed");
  const browser=new EventEmitter();browser.isConnected=()=>false;
  const context=new EventEmitter();context.browser=()=>browser;
  const page=new EventEmitter();page.isClosed=()=>true;
  const life=observeSabyTransferLifecycle(context);life.add(page);
  page.emit("crash");page.emit("close");context.emit("close");browser.emit("disconnected");
  assert.deepEqual(life.snapshot(page),{context_closed:true,browser_disconnected:true,browser_connected:false,page_is_closed:true,page_closed:1,page_crashed:1});
  life.stop();assert.equal(context.listenerCount("close"),0);assert.equal(page.listenerCount("crash"),0);
});
test("HTTP attachment and Blob preflight are attempted on independent pages",async()=>{
  let opened=0,closed=0;
  const context={newPage:async()=>{
    opened++;
    return {goto:async()=>{},locator:()=>({waitFor:async()=>{},click:async()=>{throw Error("private");}}),
      waitForEvent:()=>Promise.reject(Error("private")),close:async()=>{closed++;}};
  }};
  const events=[];
  const result=await runSabyTransferPreflight(context,{onDiagnostic:e=>events.push(e)});
  assert.equal(result.ok,false);assert.equal(opened,2);assert.equal(closed,2);
  assert.deepEqual(events.filter(e=>e.stage==="download_preflight").map(e=>e.mode),["http","blob"]);
  assert.ok(!JSON.stringify(events).includes("private"));
});

test("closed context stops the local preflight before another page",async()=>{
  const browser=new EventEmitter(),context=new EventEmitter(),events=[];
  let connected=true,opens=0;
  browser.isConnected=()=>connected;context.browser=()=>browser;
  context.newPage=async()=>{opens++;connected=false;context.emit("close");browser.emit("disconnected");
    throw Error("Target page, context or browser has been closed");};
  const result=await runSabyTransferPreflight(context,{onDiagnostic:e=>events.push(e)});
  assert.equal(opens,1);assert.deepEqual(result,{http:false,blob:false,context_alive:false,ok:false});
  assert.ok(events.some(e=>e.stage==="download_preflight_aborted"&&e.mode==="blob"));
});
