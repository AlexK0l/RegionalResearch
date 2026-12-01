// Pilot-only, bounded read-only recovery of the independent fleet index.
// A positive navigation count does not itself prove the category inventory.
import {scanSabyFleetNavigationDOM} from "./sabyVehicleNavigation.js";
import {readSabyVehicleSummary} from "./sabyVehicleSummary.js";
import {recoverSabyFleetHeading} from "./sabyFleetReadiness.js";

const knownCount=n=>Number.isSafeInteger(n)&&n>=1&&n<=35000;
export async function recoverSabyExportFleetIndex(page,{route,verifyOwner,
  readNav=p=>p.evaluate(scanSabyFleetNavigationDOM),
  readSummary=(p,u,opts)=>readSabyVehicleSummary(p,u,opts),
  recover=recoverSabyFleetHeading,onEvent=()=>{}}={}){
  const same=()=>page.url()===route;
  const guard=async()=>{
    if(!same()||await verifyOwner()!==true||!same())
      throw Error("SABY_EXPORT_OWNER_CHANGED");
  };
  await guard();
  let nav;
  try{nav=await readNav(page);}catch{nav=null;}
  await guard();
  const total=nav?.status==="found"&&knownCount(nav.total)?nav.total:null;
  onEvent({stage:"export_fleet_navigation",status:["found","missing","ambiguous"].includes(nav?.status)?nav.status:"unavailable",
    total});
  if(total===null)return {index:null,navigation_total:null};
  // Reuse the production-proven bounded in-card scroll, no drawer
  // clicks, no guessed selectors or extra company navigation.
  const started=performance.now();
  const result=await recover(page,{sameCompany:same,readHeading:()=>readSummary(page,route,{
    onDiagnostic:d=>onEvent({stage:"export_fleet_index_recovery_diagnostic",...d})
  })});
  await guard();
  let after;
  try{after=await readNav(page);}catch{after=null;}
  await guard();
  const second=after?.status==="found"&&knownCount(after.total)?after.total:null;
  const s=result?.heading;
  // Readiness helper can expose a newly mounted summary, but only
  // accept the existing exact summary validator and stable nav total.
  const valid=s&&s.count===total&&second===total&&Array.isArray(s.groups)&&s.groups.length>0;
  onEvent({stage:"export_fleet_index_recovery",status:valid?"observed":second!==null&&second!==total?"navigation_total_changed":"unavailable",
    total,scroll_steps:Number.isInteger(result?.scrollSteps)?result.scrollSteps:0,
    elapsed_ms:Math.round(performance.now()-started)});
  return {index:valid?{count:s.count,categories:s.groups.map(g=>({category:g.category,count:g.count}))}:null,
    navigation_total:second===total?total:null};
}
