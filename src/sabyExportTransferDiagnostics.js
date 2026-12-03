// Diagnostic-only observation of ordinary browser downloads. No routing,
// network replay, request headers/body, cookies, or browser-policy changes.
// Exact URL digests are ephemeral correlation keys, never part of a log.
import {createHash} from "node:crypto";
import {createServer} from "node:http";
import {readFile,stat} from "node:fs/promises";
import {setTimeout as sleep} from "node:timers/promises";
import XLSX from "xlsx";

const hash=value=>createHash("sha256").update(String(value)).digest("hex");
// Exact failure messages from the pinned Playwright 1.63.0 artifact,
// download and TargetClosedError implementations. Do not equate every
// non-null value with Chromium's "canceled" state.
export function classifySabyDownloadFailure(value){
  if(value===null)return "none";
  if(value==="canceled"||value==="cancelled")return "canceled";
  if(value==="Pass { acceptDownloads: true } when you are creating your browser context.")return "downloads_denied_by_context";
  if(value==="Target page, context or browser has been closed")return "target_closed";
  if(value==="The operation was aborted")return "operation_aborted";
  if(typeof value==="string"&&/^net::ERR_[A-Z0-9_]{1,80}$/.test(value))return value.slice(5);
  return "unclassified";
}
const safeCode=classifySabyDownloadFailure;
export function safeSabyTransferException(error){
  if(error?.name==="TimeoutError"||error?.message==="SABY_EXPORT_TRANSFER_PROBE_TIMEOUT")return "timeout";
  // A Playwright navigation error includes a URL; extract only an exact
  // Chromium network code from the first line, never the URL/call log.
  const first=typeof error?.message==="string"?error.message.split(/\r?\n/u,1)[0]:"";
  if(error?.name==="TargetClosedError"||/^(?:[\w.]+: )?Target page, context or browser has been closed$/.test(first))return "target_closed";
  if(/^(?:[\w.]+: )?Pass \{ acceptDownloads: true \} when you are creating your browser context\.$/.test(first))return "downloads_denied_by_context";
  if(/^(?:[\w.]+: )?Page crashed$/.test(first))return "page_crashed";
  if(["EACCES","EPERM","ENOSPC","ENOENT","EROFS","EIO","EMFILE","ENFILE"].includes(error?.code))return error.code;
  const found=[...first.matchAll(/(?:^|[\s:])net::(ERR_[A-Z0-9_]{1,80})(?=$|[\s:])/g)];
  if(found.length===1)return found[0][1];
  if(/^SABY_EXPORT_TRANSFER_PROBE_[A-Z_]{1,70}$/.test(first))return first;
  return "unavailable";
}
const uniq=a=>[...new Set(a)].sort();
const validHttp=n=>Number.isInteger(n)&&n>=100&&n<=599;
const need=(ok,code)=>{if(!ok)throw Error("SABY_EXPORT_TRANSFER_"+code);};

export function sabyDownloadUrlKind(value){
  try{
    const u=new URL(value);
    if(u.protocol==="blob:")return "blob";
    if(u.protocol==="data:")return "data";
    if(u.protocol==="http:")return "http";
    if(u.protocol!=="https:")return "other";
    return /(?:^|\.)(?:saby|sbis)\.ru$/i.test(u.hostname)?"https_first_party":"https_other";
  }catch{return "unknown";}
}

// Start immediately before the single authorized Download click.
// Context events also cover worker/popup requests when Playwright
// exposes them. Browser-level transfers may have no page request at all;
// zero matches is explicitly inconclusive, and ERR_ABORTED can be the
// normal handoff from navigation to the download manager.
export function observeSabyDownloadNetwork(context,{maxRequests=256}={}){
  need(context&&typeof context.on==="function"&&typeof context.off==="function"&&
    Number.isInteger(maxRequests)&&maxRequests>=1&&maxRequests<=1024,"OBSERVER_CONFIG");
  const records=[],byRequest=new Map(),listeners=[];
  let overflow=false,stopped=false,downloadKey=null,downloadKind="unknown";
  const record=request=>{
    if(stopped||!request)return null;
    if(byRequest.has(request))return byRequest.get(request);
    if(records.length>=maxRequests){overflow=true;return null;}
    const url=request.url();
    if(typeof url!=="string"||!url||url.length>65536)return null;
    const r={key:hash(url),kind:sabyDownloadUrlKind(url),parent:byRequest.get(request.redirectedFrom?.())||null,
      status:null,error:null};
    records.push(r);byRequest.set(request,r);return r;
  };
  const handlers={
    request:r=>record(r),
    response:response=>{
      const r=record(response.request()),n=response.status();
      if(r&&validHttp(n))r.status=n;
    },
    requestfailed:request=>{
      const r=record(request);
      if(r)r.error=safeCode(request.failure()?.errorText);
    }
  };
  for(const [name,fn] of Object.entries(handlers)){
    const listener=value=>{try{fn(value);}catch{/* Diagnostics must not change the transfer. */}};
    context.on(name,listener);listeners.push([name,listener]);
  }
  return {
    identify(download){
      try{
        const url=download.url();
        if(typeof url==="string"&&url.length<=65536){downloadKey=hash(url);downloadKind=sabyDownloadUrlKind(url);}
      }catch{}
    },
    finish(){
      if(!stopped){
        stopped=true;
        for(const [name,fn] of listeners)context.off(name,fn);
        byRequest.clear();
      }
      const exact=records.filter(r=>r.key===downloadKey),chain=new Set(exact);
      for(const row of exact)for(let p=row.parent;p&&!chain.has(p);p=p.parent)chain.add(p);
      // Descendants of the exact URL or its redirect chain.
      for(const row of records)if(row.parent&&chain.has(row.parent))chain.add(row);
      const matched=[...chain],first=records.filter(r=>r.kind==="https_first_party");
      const statuses=rows=>uniq(rows.map(r=>r.status).filter(validHttp)).sort((a,b)=>a-b);
      const errors=rows=>uniq(rows.map(r=>r.error).filter(Boolean));
      const out={stage:"download_network_summary",url_kind:downloadKind,requests_observed:records.length,
        exact_url_matches:exact.length,redirect_chain_requests:matched.length,matched_http_statuses:statuses(matched),
        matched_errors:errors(matched),first_party_http_errors:statuses(first).filter(n=>n>=400),
        first_party_errors:errors(first),overflow};
      return out;
    }
  };
}

export function classifyChromiumDownloadReason(value){
  const text=typeof value==="string"?value.trim().toLowerCase():"";
  if(!text)return "not_reported";
  // Localized Chromium UI text only. Never return the raw string.
  if(/(?:blocked|опасн|заблокир|forbidden|запрещ|virus|вирус|insecure|небезопас|security|безопасност)/iu.test(text))return "blocked_or_security";
  if(/(?:disk full|no space|недостаточно места|диск переполнен)/iu.test(text))return "disk_space";
  if(/(?:network|connection|ошибка сети|сетев|соединен)/iu.test(text))return "network";
  if(/(?:permission|access denied|доступ запрещ|нет доступа|прав доступа)/iu.test(text))return "access";
  if(/(?:file not found|no file|файл не найден|файл отсутствует)/iu.test(text))return "file_missing";
  if(/(?:server|сервер)/iu.test(text))return "server";
  if(/(?:cancel|отмен)/iu.test(text))return "canceled";
  return "unclassified";
}

// Chromium's own downloads page may retain an interrupted item in the
// current browser process even when its History DB does not. This is
// a best-effort read of the UI model, not an action on a blocked item.
// Never click Retry/Keep, modify prefs, or query unrelated downloads.
export async function inspectChromiumDownload(context,download,started,{timeout=3000}={}){
  let page;
  const empty=status=>({stage:"download_chromium_ui",status});
  try{
    const url=download.url(),filename=download.suggestedFilename();
    if(typeof url!=="string"||url.length>65536||!filename||filename.length>400||
      !Number.isFinite(started))return empty("unavailable");
    page=await context.newPage();
    await page.goto("chrome://downloads/",{waitUntil:"domcontentloaded",timeout});
    const until=Date.now()+timeout;
    do{
      const data=await page.evaluate(({url,filename,since})=>{
        const manager=document.querySelector("downloads-manager")?.shadowRoot;
        if(!manager)return {status:"unmounted"};
        const rows=[...manager.querySelectorAll("downloads-item")];
        if(rows.length>250)return {status:"ambiguous"};
        const strip=s=>String(s||"").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu,"");
        const matches=rows.map(e=>e.data).filter(d=>{
          const u=typeof d?.url==="string"?d.url:d?.url?.url;
          return u===url&&strip(d?.fileName)===strip(filename)&&
            Number.isInteger(d.started)&&d.started>=since&&d.started<=Math.floor(Date.now()/1000)+5;
        });
        if(matches.length!==1)return {status:matches.length?"ambiguous":"not_found"};
        const d=matches[0];
        return {status:"matched",state:Number.isInteger(d.state)&&d.state>=0&&d.state<=30?d.state:null,
          danger_type:Number.isInteger(d.dangerType)&&d.dangerType>=0&&d.dangerType<=100?d.dangerType:null,
          dangerous:typeof d.isDangerous==="boolean"?d.isDangerous:null,
          insecure:typeof d.isInsecure==="boolean"?d.isInsecure:null,
          percent:Number.isInteger(d.percent)&&d.percent>=-2&&d.percent<=100?d.percent:null,
          reason_text:typeof d.lastReasonText==="string"?d.lastReasonText.slice(0,300):""};
      },{url,filename,since:Math.floor(started/1000)-3});
      if(data?.status==="matched"){
        const {reason_text,...safe}=data;
        return {stage:"download_chromium_ui",...safe,reason:classifyChromiumDownloadReason(reason_text)};
      }
      if(data?.status==="ambiguous")return empty("ambiguous");
      if(Date.now()>=until)return empty("not_found");
      await sleep(200);
    }while(Date.now()<until);
    return empty("not_found");
  }catch{return empty("unavailable");}
  finally{await page?.close().catch(()=>{});}
}

const MIME="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const PROBE_NAME="regionalresearch-transfer-control.xlsx";
const bounded=async(promise,ms)=>{
  let timer;
  try{return await Promise.race([promise,new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(Error("SABY_EXPORT_TRANSFER_PROBE_TIMEOUT")),ms);
  })]);}finally{clearTimeout(timer);}
};
// A real synthetic XLSX, generated locally. No user/company data.
// Test both an HTTP attachment and a Blob link in the same Chromium
// session, filesystem and security configuration as the real transfer.
export function makeSabyTransferFixture(){
  const book=XLSX.utils.book_new();
  const rows=Array.from({length:450},(_,i)=>[i,"Synthetic "+i,hash("probe-"+i)]);
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),"Control");
  return Buffer.from(XLSX.write(book,{type:"buffer",bookType:"xlsx",compression:false}));
}
export function createSabyTransferProbeServer(bytes,{onResponse=()=>{}}={}){
  need(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=2*1024*1024,"PROBE_BYTES");
  const html='<meta charset="utf-8"><a id="direct" href="/fixture.xlsx">HTTP</a><a id="blob" download="'+PROBE_NAME+'">Blob</a><script>fetch("/blob-fixture.xlsx").then(r=>r.blob()).then(b=>{document.querySelector("#blob").href=URL.createObjectURL(b);});</script>';
  return createServer((req,res)=>{
    // Only the generated fixture and fixed local test page are served.
    // No disk access, proxying, cookies, auth, or production endpoints.
    if(req.method!=="GET"){res.writeHead(405);res.end();return;}
    if(req.url==="/"){
      res.writeHead(200,{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"});res.end(html);return;
    }
    if(req.url==="/fixture.xlsx"||req.url==="/blob-fixture.xlsx"){
      const kind=req.url==="/fixture.xlsx"?"http":"blob";
      let recorded=false;
      const report=()=>{
        if(recorded)return;recorded=true;
        try{onResponse({mode:kind,finished:res.writableFinished===true});}catch{}
      };
      res.once("finish",report);res.once("close",report);
      res.writeHead(200,{"Content-Type":MIME,"Content-Length":bytes.length,
        "Cache-Control":"no-store",...(req.url==="/fixture.xlsx"?{"Content-Disposition":'attachment; filename="'+PROBE_NAME+'"'}:{})});
      res.end(bytes);return;
    }
    res.writeHead(404);res.end();
  });
}

// Observe browser/page lifecycle independently of artifact failure text.
// A closing/crashing target and a canceled transfer are distinct facts.
export function observeSabyTransferLifecycle(context){
  let contextClosed=false,disconnected=false;
  const browser=context.browser?.()||null,counts={page_closed:0,page_crashed:0};
  const attached=new Map();
  const closed=()=>{contextClosed=true;},lost=()=>{disconnected=true;};
  context.on?.("close",closed);
  browser?.on?.("disconnected",lost);
  return {
    add(page){
      const onClose=()=>{counts.page_closed++;},onCrash=()=>{counts.page_crashed++;};
      page.on?.("close",onClose);page.on?.("crash",onCrash);
      attached.set(page,[onClose,onCrash]);
    },
    snapshot(page=null){
      let pageClosed=null,browserConnected=null;
      try{if(page&&typeof page.isClosed==="function")pageClosed=page.isClosed();}catch{}
      try{if(browser&&typeof browser.isConnected==="function")browserConnected=browser.isConnected();}catch{}
      return {context_closed:contextClosed,browser_disconnected:disconnected,
        browser_connected:browserConnected,page_is_closed:pageClosed,...counts};
    },
    stop(){
      context.off?.("close",closed);browser?.off?.("disconnected",lost);
      for(const [page,[a,b]] of attached){page.off?.("close",a);page.off?.("crash",b);}
      attached.clear();
    }
  };
}

export async function runSabyTransferPreflight(context,{timeout=12000,onDiagnostic=()=>{}}={}){
  let server;
  const result={http:false,blob:false};
  const sent={http:{finished:0,interrupted:0},blob:{finished:0,interrupted:0}};
  const life=observeSabyTransferLifecycle(context);
  let lifecycle;
  const bytes=makeSabyTransferFixture();
  try{
    server=createSabyTransferProbeServer(bytes,{onResponse:e=>{
      sent[e.mode][e.finished?"finished":"interrupted"]++;
    }});
    await bounded(new Promise((resolve,reject)=>{
      server.once("error",reject);server.listen(0,"127.0.0.1",resolve);
    }),timeout);
    const port=server.address().port;
    // Independent pages: an HTTP attachment may initiate a navigation
    // or close its source page. That must not contaminate the Blob test.
    for(const mode of ["http","blob"]){
      const current=life.snapshot();
      if(current.context_closed||current.browser_disconnected||current.browser_connected===false){
        onDiagnostic({stage:"download_preflight_aborted",mode,reason:"target_closed",...current});break;
      }
      let download,page,network,phase="new_page",completed=false;
      const started=Date.now();
      try{
        page=await context.newPage();life.add(page);
        phase="navigation";
        await page.goto("http://127.0.0.1:"+port+"/",{waitUntil:"domcontentloaded",timeout});
        phase="click";
        const button=page.locator(mode==="http"?"#direct":"#blob[href^='blob:']");
        await button.waitFor({state:"visible",timeout});
        if(typeof context.on==="function"&&typeof context.off==="function")network=observeSabyDownloadNetwork(context);
        const event=page.waitForEvent("download",{timeout});event.catch(()=>{});
        [download]=await Promise.all([event,button.click({timeout})]);network?.identify(download);
        phase="filename";need(download.suggestedFilename()===PROBE_NAME,"PROBE_FILENAME");
        phase="transfer";
        const failure=await bounded(download.failure(),timeout);
        if(failure!==null){
          onDiagnostic({stage:"download_preflight",mode,status:"failed",phase,reason:safeCode(failure),
            failure_type:typeof failure,...life.snapshot(page)});
          onDiagnostic({mode,...await inspectChromiumDownload(context,download,started,{timeout:2000})});
          continue;
        }
        completed=true;
        phase="path";const file=await bounded(download.path(),timeout);
        phase="bytes";need((await stat(file)).size===bytes.length,"PROBE_SIZE");
        const observed=await readFile(file);
        need(observed.equals(bytes),"PROBE_BYTES_MISMATCH");
        result[mode]=true;
        onDiagnostic({stage:"download_preflight",mode,status:"ok",bytes:observed.length,...life.snapshot(page)});
      }catch(error){
        onDiagnostic({stage:"download_preflight",mode,status:"failed",phase,
          reason:safeSabyTransferException(error),...life.snapshot(page)});
      }finally{
        if(network)onDiagnostic({mode,...network.finish()});
        // Don't issue a redundant cancellation for completed downloads.
        // On failed/timed-out transfers clean only this synthetic item.
        if(download){
          if(!completed)await bounded(download.cancel(),2000).catch(()=>{});
          await bounded(download.delete(),2000).catch(()=>{});
        }
        await page?.close().catch(()=>{});
      }
    }
  }catch(error){onDiagnostic({stage:"download_preflight",status:"failed",phase:"setup",reason:safeSabyTransferException(error),...life.snapshot()});}
  finally{
    if(server){
      server.closeAllConnections?.();
      await bounded(new Promise(resolve=>server.close(()=>resolve())),2000).catch(()=>{});
    }
    lifecycle=life.snapshot();
    life.stop();
  }
  onDiagnostic({stage:"download_probe_local_server",responses:sent});
  const context_alive=!lifecycle.context_closed&&!lifecycle.browser_disconnected&&lifecycle.browser_connected!==false;
  return {...result,context_alive,ok:result.http&&result.blob&&context_alive};
}
