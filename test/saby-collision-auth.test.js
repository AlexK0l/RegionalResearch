import {EventEmitter} from "node:events";
import assert from "node:assert/strict";
import test from "node:test";
import {auditSabyNavigation,PROFILE_ENTRY,isProfileEntry} from "../src/sabyAuthNavigation.js";
import {authenticateSaby} from "../src/sabyAuth.js";
import {prepareCollisionSession} from "../scripts/saby-collision-auth.mjs";

const profile="https://profile.saby.ru/page/company-list-prof",login="https://online.saby.ru/auth/";
const sso="https://sso.sbis.ru/auth-online/?ret=NEVER_LOG_THIS";
const settings={login:"fixture-user",password:"fixture-password"};
const secret=/fixture-user|fixture-password|NEVER_LOG_THIS|https?:|@|[?]|[0-9]{10}/;
const timeout=()=>Object.assign(Error("page.goto: Timeout at "+sso),{name:"TimeoutError"});

function browser(){
  const page=new EventEmitter(),frame={},out=[],requests=[],waits=[],submissions=[];
  let url="about:blank",guarded=0;
  Object.assign(page,{mainFrame:()=>frame,url:()=>url,isClosed:()=>false,waitForLoadState:async()=>{},
    goto:async(to,opts)=>{
      requests.push(to);
      assert.equal(opts.waitUntil,"domcontentloaded");
      return page.handler(to,requests.length);
    }});
  const request=(to,method="GET",from=null)=>{
    let error;
    const r={url:()=>to,method:()=>method,frame:()=>frame,isNavigationRequest:()=>true,
      redirectedFrom:()=>from,failure:()=>({errorText:error})};
    page.emit("request",r);
    return {r,respond(status=200){
      page.emit("response",{status:()=>status,request:()=>r});
      if(status<300||status>=400)url=to;
    },fail(code){
      error="net::"+code;page.emit("requestfailed",r);
      throw Error("page.goto: "+error+" at "+sso);
    }};
  };
  const guard=async()=>{guarded++;};
  const report=event=>{assert.doesNotMatch(JSON.stringify(event),secret);out.push(event);};
  const run=(phase="initial",pause=async()=>{},directProfile=false)=>auditSabyNavigation(page,
    phase==="login"?login:directProfile&&phase==="initial"?PROFILE_ENTRY:profile,
    phase,45000,{guard,report,directProfile},async ms=>{waits.push(ms);await pause(ms);});
  const clean=()=>assert.deepEqual(page.eventNames(),[]);
  const invoke=(directProfile=false)=>prepareCollisionSession(page,settings,guard,(key,x)=>report({key,...x}),{directProfile});
  const locator=(visible,fill,press)=>({count:async()=>visible?1:0,nth:()=>({
    isVisible:async()=>true,fill,press})});
  page.locator=q=>{
    if(q.includes('type="search"'))return locator(url===profile);
    if((url===sso||url===PROFILE_ENTRY)&&q.includes('autocomplete="username"'))return locator(true,async()=>submissions.push("user"));
    if((url===sso||url===PROFILE_ENTRY)&&q.includes('type="password"'))return locator(true,async()=>submissions.push("password"),
      async()=>{submissions.push("enter");url="https://online.saby.ru/page/dashboard";});
    return locator(false);
  };
  page.getByRole=()=>locator(false);
  page.getByText=()=>locator(false);
  return {page,request,run,invoke,requests,waits,out,clean,submissions,guards:()=>guarded};
}
test("initial profile opens once; no listeners remain after opening",async()=>{
  const b=browser();
  b.page.handler=to=>b.request(to).respond();
  await b.invoke();
  assert.deepEqual(b.requests,[profile]);
  assert.deepEqual(b.submissions,[]);
  assert.equal(b.out.at(-1).status,"existing_session");b.clean();
});
for(const code of ["ERR_CONNECTION_RESET","ERR_CONNECTION_CLOSED","ERR_TIMED_OUT","ERR_NETWORK_CHANGED",
  "ERR_NAME_NOT_RESOLVED","ERR_CONNECTION_TIMED_OUT"]){
  test(code+" before any response allows one guarded Companies GET",async()=>{
    const b=browser();
    b.page.handler=(to,n)=>n===1?b.request(to).fail(code):b.request(to).respond();
    await b.run();
    assert.deepEqual(b.requests,[profile,profile]);assert.equal(b.guards(),2);
    assert.deepEqual(b.waits,[2000]);assert.equal(b.out[1].reason,code);
    assert.equal(b.out.at(-1).result,"ready");b.clean();
  });
}
test("no third GET after a second transport failure",async()=>{
  const b=browser();
  b.page.handler=to=>b.request(to).fail("ERR_CONNECTION_RESET");
  await assert.rejects(b.run(),/INITIAL_ERR_CONNECTION_RESET$/);
  assert.equal(b.requests.length,2);b.clean();
});
test("no repeat of a pending navigation even on timeout",async()=>{
  const b=browser();
  b.page.handler=to=>{b.request(to);throw timeout();};
  await assert.rejects(b.run(),/INITIAL_TIMEOUT$/);assert.equal(b.requests.length,1);b.clean();
});
test("confirmed cancelled timeout may recover before the first response",async()=>{
  const b=browser();
  b.page.handler=(to,n)=>{
    if(n===2)return b.request(to).respond();
    try{b.request(to).fail("ERR_ABORTED");}catch{throw timeout();}
  };
  await b.run();assert.equal(b.requests.length,2);b.clean();
});
test("late trusted redirect settles on its own without another goto",async()=>{
  const b=browser();
  b.page.handler=to=>b.request(to).fail("ERR_ABORTED");
  await b.run("initial",async()=>b.request(sso).respond());
  assert.equal(b.requests.length,1);
  assert.equal(b.out.at(-1).result,"settled");assert.equal(b.out.at(-1).route,"login");b.clean();
});
test("200 with slow DOM waits on the existing document",async()=>{
  const b=browser();
  b.page.handler=to=>{b.request(to).respond();throw timeout();};
  await b.run();
  assert.equal(b.out.at(-1).result,"settled");assert.equal(b.requests.length,1);b.clean();
});
test("200 alone cannot authorize an unfinished document",async()=>{
  const b=browser();
  b.page.handler=to=>{b.request(to).respond();throw timeout();};
  b.page.waitForLoadState=async()=>{throw timeout();};
  await assert.rejects(b.run(),/INITIAL_TIMEOUT$/);assert.equal(b.requests.length,1);b.clean();
});
test("late activity during the retry delay cancels the GET",async()=>{
  const b=browser();
  b.page.handler=to=>b.request(to).fail("ERR_CONNECTION_RESET");
  await assert.rejects(b.run("initial",async()=>b.request(sso).respond()),/LATE_ACTIVITY/);
  assert.equal(b.requests.length,1);b.clean();
});
test("a guard stopping the isolated probe is not swallowed",async()=>{
  const b=browser();
  b.page.handler=to=>{b.request(to).respond();throw timeout();};
  let guards=0;
  await assert.rejects(auditSabyNavigation(b.page,profile,"initial",45000,{
    guard:async()=>{if(++guards>1)throw Error("SABY_MARK_ACCOUNT_BUSY");},report:()=>{}}),/ACCOUNT_BUSY/);
  assert.equal(b.requests.length,1);b.clean();
});
for(const status of [401,403,429,500,502,503]){
  test("HTTP "+status+" blocks authentication and retries",async()=>{
    const b=browser();
    b.page.handler=to=>b.request(to).respond(status);
    await assert.rejects(b.invoke(),new RegExp("INITIAL_HTTP_"+status+"$"));
    assert.deepEqual(b.requests,[profile]);assert.deepEqual(b.submissions,[]);
    assert.equal(b.out.at(-2).http,status);b.clean();
  });
}
for(const code of ["ERR_CERT_AUTHORITY_INVALID","ERR_CERT_DATE_INVALID","ERR_SSL_PROTOCOL_ERROR","ERR_TOO_MANY_REDIRECTS"]){
  test(code+" never triggers another navigation or submission",async()=>{
    const b=browser();b.page.handler=to=>b.request(to).fail(code);
    await assert.rejects(b.invoke(),new RegExp("INITIAL_"+code+"$"));
    assert.equal(b.requests.length,1);assert.deepEqual(b.submissions,[]);b.clean();
  });
}
for(const invalid of ["https://example.org/","http://online.saby.ru/auth/","https://sso.sbis.ru:9443/auth-online/",
  "https://profile.saby.ru.example.org/page/company-list-prof"]){
  test("untrusted destination never receives credentials "+new URL(invalid).host,async()=>{
    const b=browser();
    b.page.handler=to=>{const r=b.request(to);r.respond(302);b.request(invalid,"GET",r.r).respond();};
    await assert.rejects(b.invoke(),/UNEXPECTED_NAVIGATION/);
    assert.equal(b.requests.length,1);assert.deepEqual(b.submissions,[]);b.clean();
  });
}
test("a transient failure following a redirect cannot repeat the redirect chain",async()=>{
  const b=browser();
  b.page.handler=to=>{const r=b.request(to);r.respond(302);b.request(sso,"GET",r.r).fail("ERR_CONNECTION_RESET");};
  await assert.rejects(b.run(),/INITIAL_ERR_CONNECTION_RESET$/);
  assert.equal(b.requests.length,1);b.clean();
});
test("no retry on the explicit login navigation",async()=>{
  const b=browser();b.page.handler=to=>b.request(to).fail("ERR_CONNECTION_RESET");
  await assert.rejects(b.run("login"),/LOGIN_ERR_CONNECTION_RESET$/);
  assert.deepEqual(b.requests,[login]);b.clean();
});
test("post-submit return failure cannot replay credentials",async()=>{
  const b=browser();
  b.page.handler=(to,n)=>{
    if(n===2)return b.request(to).fail("ERR_CONNECTION_RESET");
    const r=b.request(to);r.respond(302);b.request(sso,"GET",r.r).respond();
  };
  await assert.rejects(b.invoke(),/RETURN_ERR_CONNECTION_RESET$/);
  assert.deepEqual(b.requests,[profile,profile]);
  assert.deepEqual(b.submissions,["user","password","enter"]);b.clean();
});
test("raw Playwright errors and arbitrary browser error strings never reach logs",async()=>{
  const b=browser();
  b.page.handler=to=>b.request(to).fail("ERR_NEVER_LOG_THIS");
  await assert.rejects(b.invoke(),/INITIAL_UNKNOWN$/);
  assert.equal(b.requests.length,1);b.clean();
});
test("existing callers keep their previous behavior without opt-in",async()=>{
  const b=browser();
  b.page.handler=to=>b.request(to).fail("ERR_CONNECTION_RESET");
  await assert.rejects(authenticateSaby(b.page,settings),e=>e.name==="SabyAuthError"&&!secret.test(e.message));
  assert.equal(b.requests.length,1);b.clean();
});
test("an iframe or a failed subresource cannot change the top-level result",async()=>{
  const b=browser();
  b.page.handler=to=>{
    for(const req of [{isNavigationRequest:()=>false},{isNavigationRequest:()=>true,frame:()=>({})}]){
      b.page.emit("request",req);
      b.page.emit("response",{request:()=>req,status:()=>429});
      b.page.emit("requestfailed",req);
    }
    b.request(to).respond();
  };
  await b.run();assert.equal(b.out.at(-1).requests,1);assert.equal(b.out.at(-1).http,200);b.clean();
});
test("a successful document superseded during goto must wait for the real destination",async()=>{
  const b=browser();let later;
  b.page.handler=to=>{b.request(to).respond();later=b.request(sso);};
  await b.run("initial",async()=>later.respond());
  assert.equal(b.out.at(-1).route,"login");assert.equal(b.out.at(-1).result,"settled");b.clean();
});
test("do not replay a failed main-frame POST",async()=>{
  const b=browser();
  b.page.handler=to=>b.request(to,"POST").fail("ERR_CONNECTION_CLOSED");
  await assert.rejects(b.run(),/UNEXPECTED_NAVIGATION/);assert.equal(b.requests.length,1);b.clean();
});
test("browser: intercepted local document, no real login or network",{
  skip:process.env.SABY_CATALOG_BROWSER_FIXTURES!=="1",timeout:45000
},async()=>{
  const {chromium}=await import("playwright");
  const browser=await chromium.launch();
  try{
    const context=await browser.newContext({acceptDownloads:false,serviceWorkers:"block"});
    const records=[];let loads=0;
    await context.route("**/*",route=>{
      const r=route.request();
      if(r.url()!==profile||!r.isNavigationRequest()||r.method()!=="GET")return route.abort();
      loads++;
      return route.fulfill({status:200,contentType:"text/html",body:'<input type="search">'});
    });
    const page=await context.newPage();
    await prepareCollisionSession(page,settings,async()=>{},(key,event)=>records.push({key,...event}));
    assert.equal(loads,1);
    assert.equal(records.at(-2).http,200);
    assert.equal(records.at(-1).status,"existing_session");
    assert.doesNotMatch(JSON.stringify(records),secret);
  }finally{await browser.close();}
});

test("isolated inspection takes the observed Profile SSO entry once, then confirms Companies",async()=>{
  const b=browser();
  assert.equal(PROFILE_ENTRY,"https://sso.saby.ru/auth-online/profile.saby.ru/?ret=profile.saby.ru/page/company-list-prof");
  b.page.handler=to=>b.request(to).respond();
  await b.invoke(true);
  assert.deepEqual(b.requests,[PROFILE_ENTRY,profile]);
  assert.deepEqual(b.submissions,["user","password","enter"]);
  assert.equal(b.out[0].entry,"profile_sso");
  assert.equal(b.out.at(-1).status,"authenticated");
  assert.equal(b.out[1].hops[0].host,"sso.saby.ru");
  assert.equal(b.out[1].hops[0].http,200);
  assert.ok(b.guards()>=5);b.clean();
});
test("SSO return encoding may vary, but not the address or destination",()=>{
  assert.equal(isProfileEntry(PROFILE_ENTRY.replace("ret=profile.saby.ru/page/","ret=profile.saby.ru%2Fpage%2F")),true);
  for(const u of [sso,login,profile,PROFILE_ENTRY+"#NEVER_LOG_THIS",PROFILE_ENTRY+"&ret=x",
    PROFILE_ENTRY+"&x=NEVER_LOG_THIS",PROFILE_ENTRY.replace("https:","http:"),
    PROFILE_ENTRY.replace("sso.saby.ru","sso.saby.ru:8443"),PROFILE_ENTRY.replace("sso.","a@ssO."),
    PROFILE_ENTRY.replace("ret=profile.","ret=other."),PROFILE_ENTRY.replace("auth-online","auth")])
    assert.equal(isProfileEntry(u),false);
});
test("direct mode cannot follow a caller-supplied URL or use another sign-in target",async()=>{
  const b=browser();
  for(const [url,phase] of [[sso,"initial"],[login,"login"],[profile,"initial"],[PROFILE_ENTRY,"return"]])
    await assert.rejects(auditSabyNavigation(b.page,url,phase,30000,{directProfile:true}),/NAVIGATION_TARGET/);
  assert.deepEqual(b.requests,[]);b.clean();
});
test("direct mode cannot reuse an already navigated page",async()=>{
  const b=browser();
  b.request(profile).respond();
  await assert.rejects(b.invoke(true),/FRESH_PAGE_REQUIRED/);
  assert.deepEqual(b.requests,[]);assert.deepEqual(b.submissions,[]);b.clean();
});
test("v3 two-hop timeout retains the first HTTP status and separates route policy from transport",async()=>{
  const b=browser();
  b.page.handler=to=>{
    const a=b.request(to);a.respond(302);
    const f=b.request("https://sso.saby.ru/NEVER_LOG_THIS?token=fixture-password","GET",a.r);
    f.r.timing=()=>({domainLookupStart:2,domainLookupEnd:6,connectStart:6,connectEnd:17,
      secureConnectionStart:8,requestStart:21,responseStart:-1,startTime:1234567890123});
    f.fail("ERR_TIMED_OUT");
  };
  await assert.rejects(b.invoke(),/UNEXPECTED_NAVIGATION/);
  const x=b.out.at(-2);
  assert.equal(x.requests,2);assert.equal(x.responses,1);assert.equal(x.policy,"unknown_path");
  assert.equal(x.network,"ERR_TIMED_OUT");assert.equal(x.hops[0].http,302);
  assert.equal(x.hops[1].http,null);assert.equal(x.hops[1].linked,true);
  assert.equal(x.hops[1].failure,"ERR_TIMED_OUT");
  assert.deepEqual(["dns_ms","connect_ms","tls_ms","ttfb_ms"].map(k=>x.hops[1][k]),[4,11,9,null]);
  assert.equal(b.requests.length,1);assert.deepEqual(b.submissions,[]);b.clean();
});
test("a failed SSO document GET before any HTTP response can retry once with a fresh guard",async()=>{
  const b=browser();
  b.page.handler=(to,n)=>n===1?b.request(to).fail("ERR_TIMED_OUT"):b.request(to).respond();
  await b.run("initial",undefined,true);
  assert.deepEqual(b.requests,[PROFILE_ENTRY,PROFILE_ENTRY]);assert.deepEqual(b.waits,[2000]);
  assert.equal(b.guards(),2);assert.equal(b.out.at(-1).hops[0].failure,"ERR_TIMED_OUT");
  assert.equal(b.out.at(-1).hops[1].http,200);assert.deepEqual(b.submissions,[]);b.clean();
});
test("timeout after a redirect from SSO is terminal, no fallback page or login",async()=>{
  const b=browser();
  b.page.handler=to=>{const a=b.request(to);a.respond(307);b.request(profile,"GET",a.r).fail("ERR_TIMED_OUT");};
  await assert.rejects(b.invoke(true),/INITIAL_ERR_TIMED_OUT/);
  assert.deepEqual(b.requests,[PROFILE_ENTRY]);assert.deepEqual(b.submissions,[]);b.clean();
});
test("unknown host is redacted even for a linked redirect",async()=>{
  const b=browser();
  b.page.handler=to=>{const a=b.request(to);a.respond(302);
    b.request("https://NEVER_LOG_THIS.example.org/", "GET",a.r).respond();};
  await assert.rejects(b.invoke(true),/UNEXPECTED_NAVIGATION/);
  assert.equal(b.out.at(-2).policy,"unknown_host");
  assert.equal(b.out.at(-2).hops[1].host,"other");
  assert.equal(JSON.stringify(b.out).includes("example.org"),false);
  assert.deepEqual(b.submissions,[]);b.clean();
});
test("even an otherwise allowed login URL cannot substitute a different return target",async()=>{
  const b=browser();
  b.page.handler=to=>{const a=b.request(to);a.respond(302);b.request(sso,"GET",a.r).respond();};
  await assert.rejects(b.invoke(true),/PROFILE_TARGET_CHANGED/);
  assert.equal(b.out.at(-2).policy,"profile_target_changed");
  assert.deepEqual(b.requests,[PROFILE_ENTRY]);assert.deepEqual(b.submissions,[]);b.clean();
});
test("a late route change after DOM readiness stops before filling a login",async()=>{
  const b=browser();
  b.page.handler=to=>b.request(to).respond();
  await assert.rejects(prepareCollisionSession(b.page,settings,async()=>{},(key,event)=>{
    if(key==="NAVIGATION"&&event.result==="ready")b.request(sso).respond();
  },{directProfile:true}),/PROFILE_TARGET_CHANGED/);
  assert.deepEqual(b.submissions,[]);assert.deepEqual(b.requests,[PROFILE_ENTRY]);b.clean();
});
test("a visible verification challenge stops before any credential entry",async()=>{
  const b=browser();
  b.page.handler=to=>b.request(to).respond();
  b.page.getByText=()=>({count:async()=>1,nth:()=>({isVisible:async()=>true})});
  await assert.rejects(b.invoke(true),/MANUAL_REQUIRED/);
  assert.deepEqual(b.requests,[PROFILE_ENTRY]);assert.deepEqual(b.submissions,[]);b.clean();
});
test("an account becoming busy between fields prevents password entry",async()=>{
  const b=browser();
  b.page.handler=to=>b.request(to).respond();
  await assert.rejects(prepareCollisionSession(b.page,settings,async()=>{
    if(b.submissions.length)throw Error("SABY_MARK_ACCOUNT_BUSY");
  },()=>{},{directProfile:true}),/ACCOUNT_BUSY/);
  assert.deepEqual(b.submissions,["user"]);b.clean();
});
test("direct SSO failure on return never repeats the login",async()=>{
  const b=browser();
  b.page.handler=(to,n)=>n===1?b.request(to).respond():b.request(to).fail("ERR_TIMED_OUT");
  await assert.rejects(b.invoke(true),/RETURN_ERR_TIMED_OUT/);
  assert.deepEqual(b.requests,[PROFILE_ENTRY,profile]);
  assert.deepEqual(b.submissions,["user","password","enter"]);b.clean();
});
test("browser: inspect the fixed entry and a return to the Companies page entirely offline",{
  skip:process.env.SABY_CATALOG_BROWSER_FIXTURES!=="1",timeout:45000
},async()=>{
  const {chromium}=await import("playwright");
  const browser=await chromium.launch();
  try{
    const context=await browser.newContext({acceptDownloads:false,serviceWorkers:"block"});
    const records=[],loads=[];
    await context.route("**/*",route=>{
      const r=route.request();
      if(!r.isNavigationRequest()||r.method()!=="GET")return route.abort();
      loads.push(r.url());
      if(r.url()===PROFILE_ENTRY)return route.fulfill({status:200,contentType:"text/html",
        body:'<input autocomplete="username"><input type="password"><button type="button" onclick="location.href=\''+profile+'\'">Sign in</button>'});
      if(r.url()===profile)return route.fulfill({status:200,contentType:"text/html",body:'<input type="search">'});
      return route.abort();
    });
    const page=await context.newPage();
    await prepareCollisionSession(page,settings,async()=>{},(key,event)=>records.push({key,...event}),{directProfile:true});
    assert.deepEqual(loads,[PROFILE_ENTRY,profile]);
    assert.equal(records.at(-1).status,"authenticated");
    assert.doesNotMatch(JSON.stringify(records),secret);
  }finally{await browser.close();}
});
