// A dead browser is not a company visit. Use a typed session boundary
// so it can be reconnected without swallowing storage/programming errors.
export class SabyBrowserSessionLost extends Error {
  constructor(reason="target_closed"){
    super("SABY_BROWSER_SESSION_LOST");
    this.name="SabyBrowserSessionLost";
    this.reason=["target_closed","transfer_preflight_failed","authentication_unavailable","page_crashed","export_ui_unresolved"].includes(reason)?reason:"target_closed";
  }
}
export function sabyBrowserSessionAlive(page,context){
  try{
    if(page?.isClosed?.()===true)return false;
    const browser=context?.browser?.();
    if(browser?.isConnected?.()===false)return false;
    return true;
  }catch{return false;}
}
export function requireSabyBrowserSession(page,context,reason="target_closed"){
  if(!sabyBrowserSessionAlive(page,context))throw new SabyBrowserSessionLost(reason);
}
export function isSabyBrowserSessionLost(error){return error instanceof SabyBrowserSessionLost;}
