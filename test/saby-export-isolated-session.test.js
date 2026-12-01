import test from "node:test";
import assert from "node:assert/strict";
import {prepareSabyIsolatedExportSession} from "../src/sabyExportIsolatedSession.js";
const pass={http:true,blob:true,ok:true};
function fixture({controls=[pass,pass],auth={status:"authenticated"},verified=[true,true],configured=true}={}){
  const calls=[],events=[];
  const page={bringToFront:async()=>{calls.push("front");}},context={};
  const settings={login:configured?"private-user":"",password:configured?"private-password":""};
  const opts={page,context,settings,onDiagnostic:e=>events.push(e),
    preflight:async c=>{assert.equal(c,context);calls.push("control");return controls.shift();},
    authenticate:async(p,s,opts)=>{assert.equal(p,page);assert.equal(s,settings);
      assert.deepEqual(opts,{allowManual:true});calls.push("auth");
      if(auth instanceof Error)throw auth;return auth;},
    verifySession:async p=>{assert.equal(p,page);calls.push("verify");return verified.shift();}
  };
  return {opts,calls,events};
}
test("isolated session checks real transfers before and after the single ordinary login",async()=>{
  const f=fixture();
  const r=await prepareSabyIsolatedExportSession(f.opts);
  assert.deepEqual(r,{ready:true,reason:null});
  assert.deepEqual(f.calls,["control","auth","verify","control","front","verify"]);
  assert.deepEqual(f.events.filter(e=>e.stage==="download_preflight_result").map(e=>[e.profile,e.ok]),
    [["isolated_before_auth",true],["isolated_after_auth",true]]);
  assert.ok(!JSON.stringify(f.events).includes("private-"));
});
test("no login if the clean browser cannot download or credentials are absent",async()=>{
  for(const [config,reason] of [[{controls:[{http:false,blob:false,ok:false}]},"clean_transfer_failed"],
    [{configured:false},"credentials_not_configured"]]){
    const f=fixture(config);
    assert.deepEqual(await prepareSabyIsolatedExportSession(f.opts),{ready:false,reason});
    assert.deepEqual(f.calls,["control"]);
  }
});
test("manual MFA, failed login or unverified Saby session cannot authorize export",async()=>{
  for(const [config,reason] of [[{auth:{status:"manual_required",message:"private challenge"}},"authentication_manual_required"],
    [{auth:Error("private secret")},"authentication_failed"],
    [{verified:[false]},"session_unverified"]]){
    const f=fixture(config);
    assert.deepEqual(await prepareSabyIsolatedExportSession(f.opts),{ready:false,reason});
    assert.equal(f.calls.filter(c=>c==="auth").length,1);
    assert.equal(f.calls.filter(c=>c==="control").length,1);
    assert.ok(!JSON.stringify(f.events).includes("private"));
  }
});
test("successful login without post-auth download or with changed session is not ready",async()=>{
  for(const [config,reason] of [
    [{controls:[pass,{http:true,blob:false,ok:false}]},"authenticated_transfer_failed"],
    [{verified:[true,false]},"session_changed"]]){
    const f=fixture(config);
    const r=await prepareSabyIsolatedExportSession(f.opts);
    assert.deepEqual(r,{ready:false,reason});
    assert.equal(f.calls.filter(c=>c==="auth").length,1);
    assert.equal(f.events.some(e=>e.stage==="isolated_session_ready"),false);
  }
});
