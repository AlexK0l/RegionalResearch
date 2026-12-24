// Optional foreground-document diagnostics for the isolated Companies audit.
// No login form operations here. A second GET is possible only if the
// very first GET failed before any response or redirect.
import {setTimeout as delay} from "node:timers/promises";

const PROFILE="https://profile.saby.ru/page/company-list-prof";
const AUTH="https://online.saby.ru/auth/";
// Observed anonymous destination of the Companies page. This is a fixed
// entry in a fresh diagnostic context, never a URL supplied by a redirect.
export const PROFILE_ENTRY="https://sso.saby.ru/auth-online/profile.saby.ru/?ret=profile.saby.ru/page/company-list-prof";
export function isProfileEntry(raw){
  try{
    const u=new URL(raw),entry=new URL(PROFILE_ENTRY);
    return !u.username&&!u.password&&!u.hash&&u.origin===entry.origin&&
      u.pathname===entry.pathname&&u.searchParams.size===1&&
      u.searchParams.get("ret")===entry.searchParams.get("ret");
  }catch{return false;}
}
const temporary=new Set(["ERR_CONNECTION_RESET","ERR_CONNECTION_CLOSED","ERR_TIMED_OUT",
  "ERR_CONNECTION_TIMED_OUT","ERR_NETWORK_CHANGED","ERR_NAME_NOT_RESOLVED","TIMEOUT",
  "ERR_HTTP2_PROTOCOL_ERROR","ERR_EMPTY_RESPONSE"]);
const known=new Set([...temporary,"ERR_ABORTED","ERR_CONNECTION_REFUSED","ERR_ADDRESS_UNREACHABLE",
  "ERR_INTERNET_DISCONNECTED","ERR_TOO_MANY_REDIRECTS","ERR_HTTP2_PROTOCOL_ERROR","ERR_FAILED",
  "ERR_EMPTY_RESPONSE","ERR_CERT_DATE_INVALID","ERR_CERT_AUTHORITY_INVALID","ERR_CERT_COMMON_NAME_INVALID",
  "ERR_SSL_PROTOCOL_ERROR","ERR_PROXY_CONNECTION_FAILED","ERR_TUNNEL_CONNECTION_FAILED"]);

function category(raw){
  if(raw==="about:blank"||raw==="chrome-error://chromewebdata/")return "blank";
  try{
    const u=new URL(raw);
    if(u.protocol!=="https:"||u.port||u.username||u.password)return "other";
    if(u.hostname==="profile.saby.ru"&&u.pathname==="/page/company-list-prof")return "profile";
    const path=u.hostname==="online.saby.ru"?"/auth":
      ["sso.saby.ru","sso.sbis.ru"].includes(u.hostname)?"/auth-online":null;
    if(path&&(u.pathname===path||u.pathname.startsWith(path+"/")))return "login";
  }catch{}
  return "other";
}
// No raw URLs, query strings, text from the page, or absolute timestamps.
const allowedHosts=new Set(["profile.saby.ru","online.saby.ru","sso.saby.ru","sso.sbis.ru"]);
function destination(raw){
  try{
    const u=new URL(raw);
    const host=allowedHosts.has(u.hostname)?u.hostname:"other";
    const route=category(raw);
    const policy=u.protocol!=="https:"?"scheme":u.port?"port":u.username||u.password?"userinfo":
      host==="other"?"unknown_host":route==="other"?"unknown_path":null;
    return {host,route,policy};
  }catch{return {host:"other",route:"other",policy:"invalid_url"};}
}
function timing(req){
  try{
    const t=req.timing();
    const interval=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&a>=0&&b>=a&&b-a<300000?
      Math.round(b-a):null;
    return {dns_ms:interval(t.domainLookupStart,t.domainLookupEnd),
      connect_ms:interval(t.connectStart,t.connectEnd),tls_ms:interval(t.secureConnectionStart,t.connectEnd),
      ttfb_ms:interval(t.requestStart,t.responseStart)};
  }catch{return {};}
}
function cause(e){
  if(e?.name==="TimeoutError")return "TIMEOUT";
  const line=String(e?.message||"").split("\n",1)[0];
  const code=/^(?:page\.goto: )?net::(ERR_[A-Z0-9_]+)(?:\s|$)/.exec(line)?.[1];
  if(known.has(code))return code;
  if(/^(?:page\.goto: )?Navigation to .* interrupted by another navigation/i.test(line))return "INTERRUPTED";
  if(/^(?:page\.goto: )?Target page, context or browser has been closed/.test(line))return "CLOSED";
  return "UNKNOWN";
}
const fail=code=>{throw Error("SABY_AUTH_"+code);};

export async function auditSabyNavigation(page,url,phase,timeout,audit,wait=delay){
  const direct=phase==="initial"&&audit.directProfile===true;
  if(!(phase==="initial"&&url===(direct?PROFILE_ENTRY:PROFILE)||
      phase==="return"&&url===PROFILE||phase==="login"&&!audit.directProfile&&url===AUTH))
    fail("NAVIGATION_TARGET");
  const {guard,report}=audit;
  const frame=page.mainFrame(),startingUrl=page.url();
  if(direct&&startingUrl!=="about:blank")fail("FRESH_PAGE_REQUIRED");
  let requests=0,responses=0,unsafe=null,crashed=false,closed=false,failedRequest=null;
  let lastRequest=null,answered=null,status=null,problem=null,network=null;
  const hops=new Map();
  const trace=()=>Array.from(hops,([req,{start,...hop}])=>({...hop,...timing(req)}));
  const main=r=>r.isNavigationRequest()&&r.frame()===frame;
  const request=r=>{
    try{
      if(!main(r))return;
      const previous=lastRequest;
      ++requests;
      lastRequest=r;answered=null;status=null;
      const {host,route,policy}=destination(r.url());
      const method=r.method(),from=r.redirectedFrom();
      if(method!=="GET")unsafe??="non_get";
      if(policy)unsafe??=policy;
      if(direct&&route==="login"&&!isProfileEntry(r.url()))unsafe??="profile_target_changed";
      if(hops.size>=10){unsafe??="too_many_hops";return;}
      hops.set(r,{start:Date.now(),host,route,method:["GET","POST"].includes(method)?method:"other",
        linked:from?from===previous:null,http:null});
    }catch{unsafe??="request_unreadable";}
  };
  const response=r=>{
    try{
      const req=r.request();
      if(!main(req))return;
      ++responses;
      const n=r.status();
      if(!Number.isInteger(n)||n<100||n>599){unsafe??="invalid_status";return;}
      const hop=hops.get(req);
      if(!hop){unsafe??="response_unbound";return;}
      hop.http=n;hop.response_ms=Date.now()-hop.start;
      if(n>=400)problem??=n;
      if(req===lastRequest){status=n;answered=req;}
    }catch{unsafe??="response_unreadable";}
  };
  const failure=r=>{
    try{
      if(!main(r))return;
      const hop=hops.get(r);
      if(!hop){unsafe??="failure_unbound";return;}
      hop.failure=cause({message:r.failure()?.errorText});
      hop.failure_ms=Date.now()-hop.start;
      if(r===lastRequest){
        answered=null;
        failedRequest=r;
        network=hop.failure;
      }
    }catch{unsafe??="failure_unreadable";}
  };
  const hooks={request,response,requestfailed:failure,crash:()=>{crashed=true;},close:()=>{closed=true;}};
  for(const [event,fn] of Object.entries(hooks))page.on(event,fn);
  try{
    const route=()=>category(page.url());
    // On a failed return GET the browser can still show the original cabinet.
    // Preserve the transport cause, without treating that prior page as ready.
    const terminal=()=>{
      if(crashed)return "CRASHED";
      if(closed||page.isClosed())return "CLOSED";
      if(problem)return "HTTP_"+problem;
      const priorPage=phase==="return"&&page.url()===startingUrl&&!answered;
      if(direct&&route()==="login"&&!isProfileEntry(page.url()))return "PROFILE_TARGET_CHANGED";
      if(unsafe||route()==="other"&&!priorPage)return "UNEXPECTED_NAVIGATION";
      return null;
    };
    const valid=()=>!terminal()&&answered&&answered===lastRequest&&status>=200&&status<300&&
      route()!=="blank"&&answered.url().split("#")[0]===page.url().split("#")[0];
    const canRetry=()=>phase==="initial"&&requests===1&&responses===0&&!terminal()&&
      failedRequest===lastRequest&&(route()==="blank"||!direct&&page.url()===PROFILE)&&
      lastRequest?.url()===url&&!lastRequest.redirectedFrom();
    await guard();
    if(direct&&(page.url()!==startingUrl||requests||terminal()))fail("FRESH_PAGE_REQUIRED");
    for(let attempt=1;attempt<=2;attempt++){
      const start=Date.now();
      const emit=(result,reason)=>report({phase,attempt,result,reason,elapsed_ms:Date.now()-start,
        entry:direct?"profile_sso":category(url),route:route(),requests,responses,
        http:problem||status,network,policy:unsafe,hops:trace()});
      network=null;
      emit("opening");
      let error=null;
      try{await page.goto(url,{waitUntil:"domcontentloaded",timeout});}
      catch(e){error=cause(e);}
      if(!error&&valid()){emit("ready");return;}
      let why=terminal()||error||"NO_DOCUMENT";
      // A script redirect may have interrupted goto. Wait for the same
      // trusted top-level document and a positive response, not a second login.
      if(phase==="initial"&&["ERR_ABORTED","INTERRUPTED","TIMEOUT","NO_DOCUMENT"].includes(why)&&!terminal()){
        for(let i=0;i<12&&!terminal();i++){
          if(valid()){
            const current=answered;
            try{await page.waitForLoadState("domcontentloaded",{timeout:9000});}
            catch{break;}
            if(current===answered&&valid()){
              await guard();
              if(current===answered&&valid()){emit("settled",why);return;}
            }
            break;
          }
          await wait(250);
        }
      }
      why=terminal()||why;
      const transient=temporary.has(why)&&(!network||temporary.has(network)||
        why==="TIMEOUT"&&network==="ERR_ABORTED");
      if(attempt===1&&transient&&canRetry()){
        emit("retry_initial_get",why);
        await wait(2000);
        await guard();
        if(canRetry())continue;
        why=terminal()||"LATE_ACTIVITY";
      }
      emit("stopped",why);
      fail(phase.toUpperCase()+"_"+why);
    }
  }finally{
    for(const [event,fn] of Object.entries(hooks))page.off(event,fn);
  }
}
