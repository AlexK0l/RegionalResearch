import {EventEmitter} from "node:events";
import assert from "node:assert/strict";
import test from "node:test";
import {auditSabyNavigation} from "../src/sabyAuthNavigation.js";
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
  const run=(phase="initial",pause=async()=>{})=>auditSabyNavigation(page,phase==="login"?login:profile,
    phase,45000,{guard,report},async ms=>{waits.push(ms);await pause(ms);});
  const clean=()=>assert.deepEqual(page.eventNames(),[]);
  const invoke=()=>prepareCollisionSession(page,settings,guard,(key,x)=>report({key,...x}));
  const locator=(visible,fill,press)=>({count:async()=>visible?1:0,nth:()=>({
    isVisible:async()=>true,fill,press})});
  page.locator=q=>{
    if(q.includes('type="search"'))return locator(url===profile);
    if(url===sso&&q.includes('autocomplete="username"'))return locator(true,async()=>submissions.push("user"));
    if(url===sso&&q.includes('type="password"'))return locator(true,async()=>submissions.push("password"),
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
