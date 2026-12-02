// A fresh, independently reconciled UI category index can complete the
// exact workbook already received in this visit. Never turn a raw row
// count, prior inventory or hidden sheet into proof of completeness.
import {fleetProjection} from "./sabyExportAcceptance.js";
import {verifiedSabyVehicleFleet,verifiedSabyVehiclePartial} from "./sabyVehicleInventory.js";
import {compareSabyVerifiedFleetDetail} from "./sabyFleetRouteContinuity.js";
import {safeSabyNavigationUrl} from "./sabyVisitPolicy.js";
import {sabyNameMatches} from "./sabyEnrichment.js";
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const groupsEqual=(a,b)=>a.category===b.category&&a.count===b.count&&a.model_year_sha256===b.model_year_sha256;
const sameOwner=(a,b)=>b?.verified===true&&a?.inn===b.inn&&a?.kpp===b.kpp&&
  /^\d{9}$/.test(b.kpp||"")&&sabyNameMatches(a.name,b.name)&&
  safeSabyNavigationUrl(b.source_url)===b.source_url&&
  compareSabyVerifiedFleetDetail(a.source_url,b.source_url).ok;
export function reconcileSabySameVisitFleet({ticket,evidence,reference,summary}={}){
  const c=evidence?.candidate,v=evidence?.vehicle,f=v?.fleet;
  if(ticket?.state!=="parsed"||!hex(ticket.file_sha256)||!hex(ticket.receipt_key)||
    c?.status!=="verified"||c.id!==ticket.id||c.inn!==ticket.owner.inn||
    c.file_sha256!==ticket.file_sha256||v?.id!==ticket.id||v?.inn!==ticket.owner.inn||
    v?.file_sha256!==ticket.file_sha256||c.fleet_section_unavailable===true||
    ticket.selected_request?.fleet_unavailable===true||c.fleet.full_inventory===true||
    f?.sheet_status!=="visible"||f.status!=="exported"||f.duplicate_vin_rows!==0||
    !Number.isSafeInteger(f.exported_rows)||f.exported_rows<1||f.exported_rows>=10000||
    c.exported_rows!==f.exported_rows||f.model_rows!==f.exported_rows||
    c.live_positive_total!=null&&c.live_positive_total!==f.exported_rows||
    reference?.inn!==ticket.owner.inn||!Array.isArray(summary?.groups)||
    !Array.isArray(f.groups)||summary.count!==f.exported_rows)return null;
  // The actual live summary reader supplies the reconciled independent
  // navigation counter and all category counts. Reject duplicate/unknown
  // groups, and compare the models of any fully visible preview group.
  const index=verifiedSabyVehiclePartial({status:"partial",announced_count:summary.count,
    categories:summary.groups.map(g=>({category:g.category,count:g.count})),groups:[]});
  if(!index||index.categories.length!==f.groups.length||
    !index.categories.every(g=>f.groups.some(x=>x.category===g.category&&x.count===g.count))||
    f.groups.some(g=>g.model_rows!==g.count||!Array.isArray(g.vehicles)||g.vehicles.length!==g.count||
      g.vehicles.some(x=>typeof x.label!=="string"||!x.label.trim())))return null;
  const whole=verifiedSabyVehicleFleet({status:"verified",count:f.exported_rows,
    groups:f.groups.map(g=>({category:g.category,count:g.count,
      vehicles:g.vehicles.map(x=>({model:x.label,year:x.year??null}))}))});
  if(!whole)return null;
  const projected=fleetProjection(whole,null,null);
  for(const g of summary.groups){
    if(g.vehicles==null)continue;
    const verified=verifiedSabyVehicleFleet({status:"verified",count:g.count,groups:[g]});
    if(!verified||!projected.groups.some(x=>groupsEqual(x,fleetProjection(verified,null,null).groups[0])))return null;
  }
  // Existing verified facts are controls, not sources of fresh rows.
  // A change in known models/counts still deserves full card traversal.
  if(reference.fleet.count!==null&&reference.fleet.count!==projected.index_total||
    reference.trucks.count!==null&&(reference.trucks.count!==projected.truck_count||
      reference.trucks.count>0&&reference.trucks.model_year_sha256!==projected.truck_model_sha256)||
    reference.fleet.groups.some(g=>!projected.groups.some(x=>groupsEqual(g,x))))return null;
  return projected;
}
export function validateSabySameVisitFleetProof({ticket,evidence,reference,proof}={}){
  if(proof?.version!==1||proof.ticket_id!==ticket?.id||proof.receipt_key!==ticket?.receipt_key||
    proof.file_sha256!==ticket?.file_sha256||proof.vehicle_sha256!==evidence?.vehicle_sha256||
    !hex(proof.vehicle_sha256)||!sameOwner(ticket.owner,proof.owner))return null;
  const times=[ticket.owner.verified_at,ticket.updated_at,proof.owner.verified_at,proof.observed_at].map(Date.parse);
  if(!times.every(Number.isFinite)||!times.every((n,i)=>i===0||n>=times[i-1])||
    times[3]-times[0]>180000)return null;
  return reconcileSabySameVisitFleet({ticket,evidence,reference,summary:proof.summary});
}
export async function observeSabySameVisitFleetProof({ticket,evidence,reference,summary,readOwner,
  now=()=>new Date().toISOString()}={}){
  if(!reconcileSabySameVisitFleet({ticket,evidence,reference,summary}))return null;
  const owner=await readOwner();
  if(!owner)return null;
  const proof={version:1,ticket_id:ticket.id,receipt_key:ticket.receipt_key,
    file_sha256:ticket.file_sha256,vehicle_sha256:evidence.vehicle_sha256,
    owner:structuredClone(owner),observed_at:now(),
    summary:{count:summary.count,groups:summary.groups.map(g=>({category:g.category,count:g.count,
      vehicles:g.vehicles==null?null:g.vehicles.map(v=>({model:v.model,year:v.year??null}))}))}};
  return validateSabySameVisitFleetProof({ticket,evidence,reference,proof})?proof:null;
}
