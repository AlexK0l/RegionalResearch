#!/usr/bin/env node
import {loadSabyExportResume} from "../src/sabyExportResume.js";
const arg=k=>process.argv.slice(2).find(x=>x.startsWith("--"+k+"="))?.slice(k.length+3);
try{
  const x=loadSabyExportResume(arg("run"),arg("pilot"));
  console.log("[SABY_EXPORT_RESUME_PLAN] "+JSON.stringify({
    mode:x.mode,inn:x.ticket?.owner.inn??x.remaining[0],prior_commit:x.report.commit,
    remaining:x.remaining.length,parsed:x.ledger.items.filter(t=>t.state==="parsed").length,deferred:x.deferred.length,
    saved_supplement:x.priorSupplement!==null,plan_sha256:x.pilotSha,new_save_for_recovery:false
  }));
}catch(error){
  console.error("[SABY_EXPORT_RESUME_BLOCKED] "+
    (/^SABY_EXPORT_[A-Z_]{1,90}$/.test(error?.message||"")?error.message:"REDACTED_FAILURE"));
  process.exitCode=2;
}
