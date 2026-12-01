// An explicit, fresh isolated Saby export session. No profile copying,
// cookie extraction, policy changes or login retries. The caller owns a
// private new persistent profile and the existing export receipt ledger.
import {authenticateSaby,sabyProfileSessionReady} from "./sabyAuth.js";
import {runSabyTransferPreflight,safeSabyTransferException} from "./sabyExportTransferDiagnostics.js";

export async function prepareSabyIsolatedExportSession({page,context,settings,onDiagnostic=()=>{},
  preflight=runSabyTransferPreflight,authenticate=authenticateSaby,verifySession=sabyProfileSessionReady}={}){
  const emit=(stage,fields={})=>onDiagnostic({stage,...fields});
  const stop=reason=>{emit("isolated_session_blocked",{reason});return {ready:false,reason};};
  const check=async profile=>{
    const result=await preflight(context,{onDiagnostic:e=>onDiagnostic({...e,profile})});
    const ok=result?.http===true&&result?.blob===true&&result?.ok===true;
    emit("download_preflight_result",{profile,http:result?.http===true,blob:result?.blob===true,ok});
    return ok;
  };
  if(!page||!context||!settings)return stop("invalid_session");
  try{
    if(!await check("isolated_before_auth"))return stop("clean_transfer_failed");
    if(!settings.login||!settings.password)return stop("credentials_not_configured");
    // Use the ordinary first-party login flow exactly once, with the
    // existing configuration. Manual challenges are a hard stop, not
    // an invitation to copy an existing session or circumvent MFA.
    let auth;
    try{auth=await authenticate(page,settings,{allowManual:true});}
    catch(error){
      emit("isolated_auth",{status:"failed",reason:safeSabyTransferException(error)});
      return stop("authentication_failed");
    }
    const status=["authenticated","existing_session","manual_required","not_configured"].includes(auth?.status)?
      auth.status:"unverified";
    emit("isolated_auth",{status});
    if(!["authenticated","existing_session"].includes(status))return stop("authentication_"+status);
    if(await verifySession(page)!==true)return stop("session_unverified");
    // Reproduce the formerly failing post-auth state in the very same
    // browser. A pre-login control alone cannot authorize an export.
    if(!await check("isolated_after_auth"))return stop("authenticated_transfer_failed");
    await page.bringToFront();
    if(await verifySession(page)!==true)return stop("session_changed");
    emit("isolated_session_ready");
    return {ready:true,reason:null};
  }catch(error){
    emit("isolated_session_error",{reason:safeSabyTransferException(error)});
    return stop("session_unavailable");
  }
}
