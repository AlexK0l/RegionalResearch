// One-use navigation for a name review, scoped to this in-memory sweep.
// No field, identity, result, failed check or browser object is retained.
// Every hit must pass the normal live private/public alias checks again.
import {safeSabyNavigationUrl} from "./sabyVisitPolicy.js";
import {verifiedInnChecksum} from "./sabyMissingInnRecovery.js";
const epochs=new WeakMap();
const valid=(card,inn)=>card?.inn===inn&&typeof card.route==="string"&&
  safeSabyNavigationUrl(card.route)===card.route&&card.branch===false&&
  card.headTab===false&&card.ceased===false&&/^\d{4}01\d{3}$/.test(card.kpp)&&
  typeof card.title==="string"&&card.title.trim().length>0&&card.title.length<=300;

export function createSabyReviewNavigation({baselineState,sweepId,account}){
  if(!sweepId||!account||!baselineState||typeof baselineState!=="object")return ()=>null;
  let ctx=epochs.get(baselineState);
  if(!ctx||ctx.sweepId!==sweepId||ctx.account!==account){
    ctx={sweepId,account,hints:new WeakMap()};
    epochs.set(baselineState,ctx);
  }
  return task=>{
    const {row,inn,key}=task||{};
    if(!row||!/^\d{10}$/.test(inn)||!verifiedInnChecksum(inn)||
       row["ИНН"]!==inn||!["full:"+inn,"retry:"+inn].includes(key))return null;
    const name=row["Организация"];
    const same=r=>r===row&&r["ИНН"]===inn&&r["Организация"]===name&&epochs.get(baselineState)===ctx;
    if(key==="full:"+inn){
      ctx.hints.delete(row);
      return {remember(r,card){
        if(!same(r)||!valid(card,inn))return false;
        ctx.hints.set(row,{inn,name,route:card.route,kpp:card.kpp,title:card.title});
        return true;
      }};
    }
    return {take(r){
      const hint=ctx.hints.get(row);
      ctx.hints.delete(row);
      return same(r)&&hint?.inn===inn&&hint.name===name?hint:null;
    }};
  };
}

// A stored URL never authorizes a result. Even a matching fresh observation
// can only re-enter the ordinary name-review path, never directly order.
export async function trySabyReviewRoute(page,hint,waitOwner,timeout){
  const {inn,route,kpp,title}=hint;
  if(!route||safeSabyNavigationUrl(route)!==route)return null;
  try{
    if(page.url()!==route){
      const response=await page.goto(route,{waitUntil:"commit",timeout:Math.min(6000,timeout)});
      const status=response?.status?.();
      if([401,403,429].includes(status)||status>=500)return {blocked:true};
      if(status!==200||response.request?.().redirectedFrom?.())return null;
    }
    if(page.url()!==route)return null;
    const card=await waitOwner(page,inn,Math.min(5500,timeout));
    if(page.url()!==route||!valid(card,inn)||card.route!==route||card.kpp!==kpp||
       card.title!==title)return null;
    return {card};
  }catch{return null;}
}
