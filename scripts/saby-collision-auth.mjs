// Explicit single sign-in for the standalone collision diagnostic. No
// credentials or page contents are passed to report(). No auth retries.
import {authenticateSaby,sabyLoginDiagnostic} from "../src/sabyAuth.js";
export async function prepareCollisionSession(page,settings,guard,report,{directProfile=false}={}){
  let phase="start";
  try{
    const auth=await authenticateSaby(page,settings,{
      allowManual:true,onPhase:step=>{phase=step;},
      navigationAudit:{directProfile,guard,report:event=>report("NAVIGATION",event)}
    });
    if(auth.status==="manual_required")throw Error("SABY_AUTH_MANUAL_REQUIRED");
    if(!["existing_session","authenticated"].includes(auth.status))throw Error("SABY_AUTH_NOT_CONFIGURED");
    await guard();
    report("SESSION",{status:auth.status});
  }catch(error){
    const flags=await sabyLoginDiagnostic(page).catch(()=>({route:"unknown"}));
    const safe=/^SABY_[A-Z0-9_]{1,90}$/.test(error?.message||"");
    const code=safe?error.message:flags.otp_visible||flags.challenge_visible?
      "SABY_AUTH_MANUAL_REQUIRED":"SABY_AUTH_FORM_FAILED";
    report("SESSION_STOP",{phase,code,...flags});
    if(safe)throw error;
    throw Error(code);
  }
}
