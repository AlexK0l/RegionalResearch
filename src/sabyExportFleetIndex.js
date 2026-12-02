// Pilot-only, PASSIVE independent fleet count/index. Live 087267e
// showed that additional fleet-heading scrolling changes the SPA route.
// The export requires exact route continuity; do not scroll, click,
// open a drawer or weaken owner verification to obtain optional data.
import {scanSabyFleetNavigationDOM} from "./sabyVehicleNavigation.js";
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
