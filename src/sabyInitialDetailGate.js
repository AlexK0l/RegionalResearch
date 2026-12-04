// A freshly selected contractor can initially mount with a transient ?v.
// Live 2026-11-30: the same path/UUID lost only v, then the own requisites
// remounted. This is a pre-collection wait, NOT a new continuity exception.
// Never accept the initial versioned DOM or persist a versioned URL hint.
import {sabyCardRoute} from "./sabyCard.js";
import {safeSabyNavigationUrl} from "./sabyVisitPolicy.js";
import {compareSabyVerifiedFleetDetail} from "./sabyFleetRouteContinuity.js";

function canonicalKey(raw){
  const safe=safeSabyNavigationUrl(raw);
  if(!safe)return null;
  const u=new URL(safe);
  u.searchParams.sort();
  return u.href;
}

function versionedDetail(raw){
  try{
    const u=new URL(raw);
    if(sabyCardRoute(u.href)!=="detail"||!u.searchParams.has("v"))
      return {present:false};
    const values=u.searchParams.getAll("v");
    if(values.length!==1||!values[0]||values[0].length>256)
      return {present:true,key:null};
    u.searchParams.delete("v");
    return {present:true,key:canonicalKey(u.href)};
  }catch{return {present:false};}
}

const pending=(url,reason)=>({
  ok:false,reason,detail:{route:sabyCardRoute(url),hasInn:false,
    hasScopedInn:false,hasName:false,detailContentPresent:false,
    contactSectionPresent:false}
});

// Per selection/visit only. No extra navigation, sleep, deadline or retry.
// The caller already polls at 400/450ms within its original card budget.
// After a versioned route, require the exact unversioned route (query order
// is irrelevant), and two fresh consecutive scoped owner proofs. A legal
// alias may proceed only to the EXISTING independent verifier after two
// fresh scoped-INN/name-mismatch reads. Other layouts stay fail-closed.
// Ordinary, never-versioned detail reads keep their existing behavior.
export function createSabyInitialDetailGate({readCard,onEvent=()=>{}}={}){
  if(typeof readCard!=="function")throw Error("SABY_DETAIL_READER_REQUIRED");
  let expected=null,prior=null,blocked=false,canonicalSeen=false,settled=false,recoveryTaken=false;
  const emit=status=>onEvent(status);
  const block=()=>{
    if(!blocked)emit("unexpected_transition");
    blocked=true;prior=null;
    return "blocked";
  };
  const observe=raw=>{
    if(blocked)return "blocked";
    const versioned=versionedDetail(raw);
    if(versioned.present){
      if(!versioned.key||canonicalSeen||expected&&expected!==versioned.key)
        return block();
      if(!expected)emit("versioned_route_seen");
      expected=versioned.key;prior=null;
      return "versioned";
    }
    if(!expected)return "ordinary";
    const key=canonicalKey(raw);
    if(!key||key!==expected&&(!settled||!compareSabyVerifiedFleetDetail(expected,key).ok))return block();
    if(!canonicalSeen){
      canonicalSeen=true;
      emit("canonical_route_seen");
    }
    return "settling";
  };
  return {
    get pending(){return !settled&&Boolean(expected)||blocked;},
    get blocked(){return blocked;},
    get sawVersioned(){return Boolean(expected);},
    // Navigation hint only, derived from the exact selected transient
    // route and the already established one-v removal policy. No data
    // or ownership proof is granted here. Never expose this URL to logs
    // or persist it; never recover a changed ID, key or canonical card.
    takeStalledRecoveryRoute(raw){
      if(recoveryTaken||blocked||settled||canonicalSeen||!expected)return null;
      const v=versionedDetail(raw);
      if(!v.present||v.key!==expected)return null;
      const u=new URL(raw);u.searchParams.delete("v");
      const route=safeSabyNavigationUrl(u.href);
      if(!route||canonicalKey(route)!==expected)return null;
      recoveryTaken=true;prior=null;return route;
    },
    async read(page,inn,name,options={}){
      const before=page.url(),state=observe(before);
      if(state==="blocked")return pending(before,"detail_hydration_blocked");
      if(state==="versioned")return pending(before,"detail_hydration_wait");
      let result;
      try{
        result=await readCard(page,inn,name,{
          ...options,...(state==="settling"?{markupFirst:true}:{})
        });
      }catch(error){prior=null;throw error;}
      const after=page.url(),end=observe(after);
      // Even a broad legacy proof must not survive a route change inside
      // this read. Never use an assessment from the earlier URL.
      if(before!==after||state!==end){
        prior=null;
        return pending(after,end==="blocked"?
          "detail_hydration_blocked":"detail_hydration_wait");
      }
      if(state==="ordinary")return result?.ok?{...result,verifiedRoute:before}:result;
      const scoped=result?.ok===true&&result.proof==="scoped_markup"&&
        result.detail?.hasScopedInn===true&&result.detail?.hasName===true&&
        typeof result.verifiedName==="string"&&result.verifiedName.length>0;
      const alias=result?.ok===false&&result.reason==="legal_name_not_verified"&&
        result.detail?.hasScopedInn===true&&result.detail?.detailContentPresent===true;
      if(!scoped&&!alias){
        prior=null;
        return pending(after,"detail_hydration_wait");
      }
      const signature=scoped?"scoped:"+result.verifiedName:"alias";
      if(prior?.url!==after||prior.signature!==signature){
        prior={url:after,signature};
        return pending(after,"detail_hydration_wait");
      }
      // The alias assessment itself is still NOT verified. It merely lets
      // the original registered-name/KPP verifier run on the hydrated DOM.
      if(!settled)emit(scoped?"stable_scoped_owner":"stable_alias_candidate");
      settled=true;
      return scoped?{...result,verifiedRoute:after}:result;
    }
  };
}

// Optional native-Excel recovery of a previously selected detail whose
// transient versioned route did not settle by the existing deadline.
// One ordinary browser navigation, never an internal API call, search
// replay, or proof. The caller must retain the SAME initial gate and
// perform two fresh scoped proofs before any export or collection.
export async function recoverSabyStalledInitialDetail(page,gate,{timeoutMs=5000,onEvent=()=>{}}={}){
  if(typeof page?.goto!=="function"||typeof gate?.takeStalledRecoveryRoute!=="function")return false;
  const before=page.url(),route=gate.takeStalledRecoveryRoute(before);
  if(!route||page.url()!==before)return false;
  const start=performance.now();
  try{
    await page.goto(route,{waitUntil:"commit",timeout:Math.max(500,Math.min(5000,Number(timeoutMs)||5000))});
    // A changed target is not a successful recovery. The gate will also
    // independently reject any subsequent change or foreign card.
    const current=page.url(),key=canonicalKey(current)??versionedDetail(current).key;
    const ok=key===canonicalKey(route);
    onEvent({status:ok?"navigation_committed":"route_changed",elapsed_ms:Math.round(performance.now()-start)});
    return ok;
  }catch{
    onEvent({status:"navigation_failed",elapsed_ms:Math.round(performance.now()-start)});return false;
  }
}

// A missing widget is not systemic. Only a verified visit that explicitly
// lost ownership at EVERY requested section is a circuit-breaker signal.
// The caller separately checks that no relevant verified data was read.
export function lostAllRequestedSabySections(record,sections){
  if(record?.identity?.verified!==true||!Array.isArray(record.errors))return false;
  const requested=["contacts","financials","trucks"].filter(key=>sections?.[key]===true);
  if(!requested.length)return false;
  const errors=new Set(record.errors);
  return requested.every(key=>errors.has(key+": card_changed")||
    key==="trucks"&&errors.has("vehicle_fleet: card_changed"));
}
