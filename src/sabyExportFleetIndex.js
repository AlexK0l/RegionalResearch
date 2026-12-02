// Pilot-only, PASSIVE independent fleet count/index. Live 087267e
// showed that additional fleet-heading scrolling changes the SPA route.
// The export requires exact route continuity; do not scroll, click,
// open a drawer or weaken owner verification to obtain optional data.
import {scanSabyFleetNavigationDOM,recoverSabyVehicleNavigation} from "./sabyVehicleNavigation.js";
import {compareSabyVerifiedFleetDetail} from "./sabyFleetRouteContinuity.js";
import {sameSabyExportVerifiedOwner} from "./sabyExportOwnerRecovery.js";
import {readSabyVehicleSummary} from "./sabyVehicleSummary.js";
import {verifiedSabyVehiclePartial} from "./sabyVehicleInventory.js";

const knownCount=n=>Number.isSafeInteger(n)&&n>=1&&n<=35000;
const totalOf=nav=>nav?.status==="found"&&knownCount(nav.total)?nav.total:null;
export async function readSabyExportFleetIndex(page,{route,verifyOwner,
  readNav=p=>p.evaluate(scanSabyFleetNavigationDOM),
  readSummary=(p,u,opts)=>readSabyVehicleSummary(p,u,opts),onEvent=()=>{}}={}){
  const guard=async phase=>{
    if(page.url()!==route){
      onEvent({stage:"export_fleet_passive_guard",phase,reason:"route_changed"});
      throw Error("SABY_EXPORT_OWNER_CHANGED");
    }
    if(await verifyOwner()!==true||page.url()!==route){
      onEvent({stage:"export_fleet_passive_guard",phase,reason:"owner_unverified"});
      throw Error("SABY_EXPORT_OWNER_CHANGED");
    }
  };
  const unknown=()=>({index:null,navigation_total:null});
  const readTotal=async()=>{
    try{return await readNav(page);}catch{return null;}
  };
  const start=performance.now();
  await guard("before_navigation");
  const nav=await readTotal();
  await guard("after_navigation");
  const total=totalOf(nav);
  onEvent({stage:"export_fleet_navigation",status:["found","missing","ambiguous"].includes(nav?.status)?nav.status:"unavailable",total});
  if(total===null)return unknown();
  // One passive category scan only, between two independent exact nav
  // counter reads. A count match is not proof of category completeness.
  let summary=null;
  try{
    summary=await readSummary(page,route,{onDiagnostic:d=>onEvent({stage:"export_fleet_index_passive_diagnostic",...d})});
  }catch{/* no interaction or additional retry */}
  await guard("after_summary");
  const after=totalOf(await readTotal());
  await guard("after_navigation_confirmation");
  const validated=summary?verifiedSabyVehiclePartial({
    status:"partial",announced_count:summary.count,
    categories:Array.isArray(summary.groups)?summary.groups.map(g=>({category:g.category,count:g.count})):[],
    groups:[]
  }):null;
  const stable=after===total;
  const conflict=Boolean(summary&&(!validated||validated.announced_count!==total));
  const result=!stable||conflict?unknown():{
    index:validated?{count:validated.announced_count,categories:validated.categories}:null,
    navigation_total:total
  };
  onEvent({stage:"export_fleet_index_passive",status:!stable?"navigation_not_stable":
    conflict?"summary_conflict":result.index?"observed":"total_only",total:result.navigation_total,
    elapsed_ms:Math.round(performance.now()-start)});
  return result;
}

// Extended acceptance only. A single observed navigation control can
// mount the existing exact drawer category index. No row expansion.
// After any actual click, reopen the exact previously verified card;
// the route is NOT relaxed for the exporter. If the optional index
// cannot be proven, a fresh passive count is still useful.
export async function collectSabyExportDrawerIndex(page,{card,evidence,row,reopen,
  navigate=recoverSabyVehicleNavigation,readPassive=readSabyExportFleetIndex,
  readSummary=readSabyVehicleSummary,onEvent=()=>{}}={}){
  const before=card?.owner,total=evidence?.navigation_total;
  if(evidence?.index||!knownCount(total))return {card,evidence};
  const route=page.url();
  const fail=()=>Error("SABY_EXPORT_OWNER_CHANGED");
  const started=performance.now();
  if(!sameSabyExportVerifiedOwner(before,evidence.owner)||
    route!==before.source_url||await card.verifyOwner()!==true||page.url()!==route)throw fail();
  let drawerTouched=false;
  const result=await navigate(page,{originalUrl:route,
    readSummary:()=>readSummary(page,route),
    maxPolls:6,onDiagnostic:d=>{
      drawerTouched||=d.drawer_seen===true||d.navigation_attempted===true;
      onEvent({stage:"export_drawer_index_diagnostic",...d});
    }});

  const readAt=new Date().toISOString();
  if(!compareSabyVerifiedFleetDetail(route,page.url()).ok)throw fail();
  const validated=result?.summary?verifiedSabyVehiclePartial({
    status:"partial",announced_count:result.summary.count,
    categories:Array.isArray(result.summary.groups)?result.summary.groups.map(g=>({category:g.category,count:g.count})):[],
    groups:[]
  }):null;
  const drawer=validated&&validated.announced_count===total?
    {count:total,categories:validated.categories}:null;
  // Even a click which reveals no drawer can change the SPA route.
  // Never run the export toolbar while the panel remains open.
  if(!drawerTouched&&result?.navigationAttempted!==true&&result?.drawerOpened!==true&&page.url()===route){
    if(await card.verifyOwner()!==true||page.url()!==route)throw fail();
    // A summary that appeared passively is still independently validated.
    if(drawer)return {card,evidence:{...evidence,index:drawer,index_basis:"passive",
      observed_at:new Date().toISOString()}};
    return {card,evidence};
  }
  const sourceRow={"ИНН":row.inn,"Организация":row.name,__evidence:{saby_navigation_hint:{
    inn:before.inn,name:before.name,kpp:before.kpp,source_url:before.source_url,verified_at:before.verified_at
  }}};
  const fresh=await reopen(row,{sourceRow,onEvent});
  if(!sameSabyExportVerifiedOwner(before,fresh?.owner)||page.url()!==route)throw fail();
  const passive=await readPassive(page,{route,verifyOwner:fresh.verifyOwner,onEvent});
  if(await fresh.verifyOwner()!==true||page.url()!==route)throw fail();
  const confirmed=passive.navigation_total===total;
  const signature=x=>JSON.stringify(x?.categories?.map(g=>[g.category,g.count]).sort((a,b)=>a[0].localeCompare(b[0])));
  // Conflicting live indexes are not merged or picked opportunistically.
  const conflict=Boolean(drawer&&passive.index&&signature(drawer)!==signature(passive.index));
  const index=confirmed&&!conflict?(passive.index||drawer):null;
  const navTotal=conflict?null:passive.navigation_total;
  const basis=index?(passive.index?"passive_after_reopen":"drawer_index_reopened"):null;
  onEvent({stage:"export_drawer_index_result",status:conflict?"conflicting_index":index?"observed":"unavailable",
    total:navTotal,basis,elapsed_ms:Math.round(performance.now()-started)});
  return {card:fresh,evidence:{...evidence,owner:structuredClone(fresh.owner),index,
    navigation_total:navTotal,index_basis:basis,observed_at:new Date().toISOString(),
    reopened_from:{owner:structuredClone(before),observed_at:evidence.observed_at,index_observed_at:readAt}}};
}
