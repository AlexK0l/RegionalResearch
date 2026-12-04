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
// Diagnostics never authorize a skipped group. In particular, stripping
// the preview/prior controls below is ONLY a counterfactual explanation.
function notifyProof(onDiagnostic,event){try{onDiagnostic?.(event);}catch{}}
export function diagnoseSabyFullFleetPlan(args){
  const {ticket,evidence,reference,summary}=args;
  if(reconcileSabySameVisitFleet(args))return "plan_valid";
  const f=evidence?.vehicle?.fleet,c=evidence?.candidate;
  if(ticket?.state!=="parsed"||!c||!f)return "no_accepted_workbook";
  if(c.fleet?.full_inventory)return "already_reconciled";
  if(f.sheet_status!=="visible"||f.status!=="exported"||f.duplicate_vin_rows!==0)
    return "workbook_unusable";
  if(f.exported_rows!==summary?.count||c.live_positive_total!=null&&c.live_positive_total!==f.exported_rows)
    return "total_conflict";
  if(f.model_rows!==f.exported_rows)return "models_incomplete";
  if(!sameCategories(summary?.groups,f.groups))return "category_counts_conflict";
  const withoutPreview={...summary,groups:summary.groups.map(g=>({...g,vehicles:null}))};
  if(reconcileSabySameVisitFleet({...args,summary:withoutPreview}))return "visible_preview_conflict";
  const neutral={inn:reference?.inn,fleet:{count:null,groups:[]},trucks:{count:null}};
  if(reconcileSabySameVisitFleet({...args,summary:withoutPreview,reference:neutral}))
    return "prior_evidence_conflict";
  return "owner_or_workbook_structure";
}
export async function observeSabySameVisitFleetProof({ticket,evidence,reference,summary,readOwner,
  now=()=>new Date().toISOString(),onDiagnostic}={}){
  const args={ticket,evidence,reference,summary};
  const reason=diagnoseSabyFullFleetPlan(args);
  if(reason!=="plan_valid"){notifyProof(onDiagnostic,{kind:"whole",reason});return null;}
  let owner;
  try{owner=await readOwner();}catch{notifyProof(onDiagnostic,{kind:"whole",reason:"owner_read_error"});return null;}
  if(!owner){notifyProof(onDiagnostic,{kind:"whole",reason:"fresh_owner_unavailable"});return null;}
  const proof={version:1,ticket_id:ticket.id,receipt_key:ticket.receipt_key,
    file_sha256:ticket.file_sha256,vehicle_sha256:evidence.vehicle_sha256,
    owner:structuredClone(owner),observed_at:now(),
    summary:{count:summary.count,groups:summary.groups.map(g=>({category:g.category,count:g.count,
      vehicles:g.vehicles==null?null:g.vehicles.map(v=>({model:v.model,year:v.year??null}))}))}};
  const valid=validateSabySameVisitFleetProof({ticket,evidence,reference,proof});
  notifyProof(onDiagnostic,{kind:"whole",reason:valid?"verified":sameOwner(ticket.owner,owner)?
    "proof_time_or_hash_invalid":"fresh_owner_mismatch"});
  return valid?proof:null;
}


// Select only whole categories from an incomplete workbook. The live
// index proves every category/count, not just the truck total. Incomplete
// or conflicting categories remain on the actual card traversal list.
// Do not modify the existing version-1 whole-workbook proof.
const sameCategories=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&
  new Set(a.map(g=>g.category)).size===a.length&&
  new Set(b.map(g=>g.category)).size===b.length&&
  a.every(g=>b.some(x=>x.category===g.category&&x.count===g.count));
const digestGroup=g=>fleetProjection({status:"verified",count:g.count,groups:[g]},null,null).groups[0];
export function planSabySameVisitFleetCategories({ticket,evidence,reference,summary}={}){
  const c=evidence?.candidate,v=evidence?.vehicle,f=v?.fleet,owner=ticket?.owner;
  if(ticket?.state!=="parsed"||!hex(ticket.file_sha256)||!hex(ticket.receipt_key)||
    ticket.file_source==="operator_supplied"||c?.file_source!=="automated"||
    c.status!=="verified"||c.id!==ticket.id||c.inn!==owner?.inn||
    c.owner?.inn!==owner.inn||c.owner.kpp!==owner.kpp||
    !sabyNameMatches(owner.name,c.owner.name)||c.owner.source_url!==owner.source_url||
    c.file_sha256!==ticket.file_sha256||v?.id!==ticket.id||v?.inn!==owner.inn||
    v?.file_sha256!==ticket.file_sha256||c.fleet_section_unavailable===true||
    ticket.selected_request?.fleet_unavailable===true||c.fleet.full_inventory===true||
    f?.sheet_status!=="visible"||!["exported","index_reconciled_partial"].includes(f.status)||
    f.duplicate_vin_rows!==0||!Number.isSafeInteger(f.exported_rows)||f.exported_rows<1||f.exported_rows>=10000||
    !Number.isSafeInteger(f.model_rows)||f.model_rows<1||f.model_rows>=f.exported_rows||
    c.exported_rows!==f.exported_rows||
    (c.live_positive_total!=null&&c.live_positive_total!==f.exported_rows)||
    reference?.inn!==owner.inn||!Array.isArray(summary?.groups)||!Array.isArray(f.groups)||
    summary.count!==f.exported_rows)return null;
  const index=verifiedSabyVehiclePartial({status:"partial",announced_count:summary.count,
    categories:summary.groups.map(g=>({category:g.category,count:g.count})),groups:[]});
  if(!index||!sameCategories(index.categories,f.groups)||
    f.groups.some(g=>!Array.isArray(g.vehicles)||g.vehicles.length!==g.count||
      !Number.isSafeInteger(g.model_rows)||g.model_rows<0||g.model_rows>g.count||
      g.model_rows!==g.vehicles.filter(x=>typeof x.label==="string"&&x.label.trim()).length)||
    f.groups.reduce((n,g)=>n+g.model_rows,0)!==f.model_rows)return null;
  const truckCount=index.categories.find(g=>g.category==="Грузовые")?.count??0;
  if(reference.fleet.count!==null&&reference.fleet.count!==index.announced_count||
    reference.trucks.count!==null&&reference.trucks.count!==truckCount||
    (reference.fleet.categories||[]).some(g=>!index.categories.some(x=>x.category===g.category&&x.count===g.count)))
    return null;
  const complete=[];
  for(const g of index.categories){
    const live=summary.groups.find(x=>x.category===g.category);
    const exported=f.groups.find(x=>x.category===g.category);
    if(exported.model_rows!==g.count)continue;
    const verified=verifiedSabyVehicleFleet({status:"verified",count:g.count,
      groups:[{...g,vehicles:exported.vehicles.map(x=>({model:x.label,year:x.year??null}))}]});
    if(!verified)continue;
    const digest=digestGroup(verified.groups[0]);
    if(live.vehicles!=null){
      // A complete preview already costs no traversal. A disagreement
      // with it is a warning against skipping ANY category in this visit.
      const current=verifiedSabyVehicleFleet({status:"verified",count:g.count,groups:[live]});
      if(!current||!groupsEqual(digest,digestGroup(current.groups[0])))return null;
      continue;
    }
    const prior=reference.fleet.groups.find(x=>x.category===g.category);
    if(prior&&!groupsEqual(prior,digest))continue;
    if(g.category==="Грузовые"&&reference.trucks.count>0&&
      reference.trucks.model_year_sha256!==digest.model_year_sha256)continue;
    complete.push(digest);
  }
  if(!complete.length)return null;
  return {index_total:index.announced_count,categories:index.categories,groups:complete};
}
export function validateSabySameVisitCategoryProof({ticket,evidence,reference,proof}={}){
  if(![2,3].includes(proof?.version)||proof.ticket_id!==ticket?.id||proof.receipt_key!==ticket?.receipt_key||
    proof.file_sha256!==ticket?.file_sha256||proof.vehicle_sha256!==evidence?.vehicle_sha256||
    !hex(proof.vehicle_sha256)||!sameOwner(ticket.owner,proof.owner))return null;
  const times=[ticket.owner.verified_at,ticket.updated_at,proof.owner.verified_at,proof.observed_at].map(Date.parse);
  if(!times.every(Number.isFinite)||!times.every((n,i)=>i===0||n>=times[i-1])||
    times[3]-times[0]>180000)return null;
  const args={ticket,evidence,reference,summary:proof.summary};
  const plan=proof.version===2?planSabySameVisitFleetCategories(args):inspectSabyIndependentCategories(args).plan;
  return plan&&JSON.stringify(proof.selected_categories)===JSON.stringify(plan.groups.map(g=>g.category))?plan:null;
}
export async function observeSabySameVisitCategoryProof({ticket,evidence,reference,summary,readOwner,
  now=()=>new Date().toISOString()}={}){
  const plan=planSabySameVisitFleetCategories({ticket,evidence,reference,summary});
  if(!plan)return null;
  const owner=await readOwner();
  if(!owner)return null;
  const proof={version:2,ticket_id:ticket.id,receipt_key:ticket.receipt_key,
    file_sha256:ticket.file_sha256,vehicle_sha256:evidence.vehicle_sha256,
    owner:structuredClone(owner),observed_at:now(),
    summary:{count:summary.count,groups:summary.groups.map(g=>({category:g.category,count:g.count,
      vehicles:g.vehicles==null?null:g.vehicles.map(v=>({model:v.model,year:v.year??null}))}))},
    selected_categories:plan.groups.map(g=>g.category)};
  return validateSabySameVisitCategoryProof({ticket,evidence,reference,proof})?proof:null;
}
// Join only exact disjoint whole groups from the SAME visit. The card's
// projection remains an independent partial; neither stored history nor
// exported unknown models are promoted. Never fill gaps from another visit.
export function combineSabySameVisitCategoryProof({ticket,evidence,reference,proof,card}={}){
  const plan=validateSabySameVisitCategoryProof({ticket,evidence,reference,proof});
  if(!plan||card?.status!=="verified"||card.owner_proof!=="fresh_scoped_owner"||
    !sameOwner(ticket.owner,{...card.owner,verified:true})||
    !Number.isFinite(Date.parse(card.owner_verified_at))||
    Date.parse(card.owner_verified_at)<Date.parse(ticket.owner.verified_at)||
    Date.parse(card.owner_verified_at)>Date.parse(proof.owner.verified_at))return null;
  const cf=card.fleet;
  if(!cf||cf.full_inventory||cf.index_total!==plan.index_total||!sameCategories(cf.categories,plan.categories)||
    !Array.isArray(cf.groups)||new Set(cf.groups.map(g=>g.category)).size!==cf.groups.length||
    cf.groups.some(g=>!hex(g.model_year_sha256)||
      !plan.categories.some(x=>x.category===g.category&&x.count===g.count)))return null;
  // A real card group can override a planned skip only if it agrees.
  // Never claim a hybrid result if no workbook group was actually used.
  if(plan.groups.some(g=>cf.groups.some(x=>x.category===g.category&&!groupsEqual(g,x))))return null;
  const added=plan.groups.filter(g=>!cf.groups.some(x=>x.category===g.category));
  if(!added.length)return null;
  const groups=plan.categories.flatMap(g=>{
    const verified=cf.groups.find(x=>x.category===g.category)||added.find(x=>x.category===g.category);
    return verified?[verified]:[];
  });
  const truck_count=plan.categories.find(g=>g.category==="Грузовые")?.count??0;
  const truck=groups.find(g=>g.category==="Грузовые");
  if(cf.truck_count!==null&&cf.truck_count!==truck_count||
    cf.truck_model_sha256!==null&&truck&&cf.truck_model_sha256!==truck.model_year_sha256)return null;
  return {index_total:plan.index_total,full_inventory:groups.length===plan.categories.length,
    categories:plan.categories,groups,truck_count,
    truck_model_sha256:truck?.model_year_sha256??cf.truck_model_sha256};
}


// Version 3: a mismatch in one category does not invalidate another
// exact, complete category. The live independent index remains the
// authoritative total; never drop rows by publication date or trim a
// mismatched category to the expected count. Old v2 proof is unchanged.
export function inspectSabyIndependentCategories({ticket,evidence,reference,summary}={}){
  const c=evidence?.candidate,v=evidence?.vehicle,f=v?.fleet,owner=ticket?.owner;
  const result=(reason,plan=null,categories=[])=>({reason,plan,categories});
  if(ticket?.state!=="parsed"||!owner||!hex(ticket.file_sha256)||!hex(ticket.receipt_key)||
    ticket.file_source==="operator_supplied"||c?.file_source!=="automated"||
    c.status!=="verified"||c.id!==ticket.id||c.inn!==owner.inn||
    c.owner?.inn!==owner.inn||c.owner.kpp!==owner.kpp||
    !sabyNameMatches(owner.name,c.owner.name)||c.owner.source_url!==owner.source_url||
    c.file_sha256!==ticket.file_sha256||v?.id!==ticket.id||v?.inn!==owner.inn||
    v?.file_sha256!==ticket.file_sha256||c.fleet_section_unavailable===true||
    ticket.selected_request?.fleet_unavailable===true||c.fleet?.full_inventory===true||
    reference?.inn!==owner.inn||!Array.isArray(reference.fleet?.groups)||!reference.trucks)
    return result("owner_or_ticket_invalid");
  return inspectSabyIndexedWorkbookCategories({fleet:f,exportedRows:c.exported_rows,
    livePositiveTotal:c.live_positive_total,reference,summary});
}

// Shared, PURE candidate inspection. No receipt, timestamp, or
// permission to skip is established by this function. Automated
// callers above still need the existing exact durable ticket and live
// owner proof; operator diagnostics use their own separate proof.
export function inspectSabyIndexedWorkbookCategories({fleet:f,exportedRows,livePositiveTotal,reference,summary}={}){
  const c={exported_rows:exportedRows,live_positive_total:livePositiveTotal};
  const result=(reason,plan=null,categories=[])=>({reason,plan,categories});
  if(!reference||!Array.isArray(reference.fleet?.groups)||!reference.trucks)
    return result("reference_invalid");
  if(f?.sheet_status!=="visible"||!["exported","index_reconciled_partial"].includes(f.status)||
    f.duplicate_vin_rows!==0||!Number.isSafeInteger(f.exported_rows)||f.exported_rows<1||f.exported_rows>=10000||
    !Number.isSafeInteger(f.model_rows)||f.model_rows<1||f.model_rows>f.exported_rows||
    c.exported_rows!==f.exported_rows||!Array.isArray(f.groups)||!Array.isArray(summary?.groups))
    return result("workbook_unusable");
  const index=verifiedSabyVehiclePartial({status:"partial",announced_count:summary.count,
    categories:summary.groups.map(g=>({category:g.category,count:g.count})),groups:[]});
  const exportIndex=verifiedSabyVehiclePartial({status:"partial",announced_count:f.exported_rows,
    categories:f.groups.map(g=>({category:g.category,count:g.count})),groups:[]});
  if(!index||!exportIndex)return result("invalid_category_index");
  // For a mismatched workbook require the pre-Save independently
  // observed positive navigation total to equal the NEW live index.
  // A change in the live population between observations is not proof.
  if(c.live_positive_total!=null&&c.live_positive_total!==index.announced_count||
    f.exported_rows!==index.announced_count&&c.live_positive_total!==index.announced_count)
    return result("live_total_unstable_or_unconfirmed");
  if(f.groups.some(g=>!Array.isArray(g.vehicles)||g.vehicles.length!==g.count||
      !Number.isSafeInteger(g.model_rows)||g.model_rows<0||g.model_rows>g.count||
      g.model_rows!==g.vehicles.filter(x=>typeof x.label==="string"&&x.label.trim()).length)||
    f.groups.reduce((n,g)=>n+g.model_rows,0)!==f.model_rows)
    return result("workbook_rows_invalid");
  const priorIndexChanged=reference.fleet.count!==null&&reference.fleet.count!==index.announced_count||
    (reference.fleet.categories||[]).some(g=>!index.categories.some(x=>x.category===g.category&&x.count===g.count))||
    reference.trucks.count!==null&&reference.trucks.count!==(index.categories.find(g=>g.category==="Грузовые")?.count??0);
  const complete=[],decisions=[];
  for(const g of index.categories){
    const live=summary.groups.find(x=>x.category===g.category);
    const exported=f.groups.find(x=>x.category===g.category);
    let reason=null;
    if(!exported)reason="missing_in_workbook";
    else if(exported.count!==g.count)reason="category_count_conflict";
    else if(exported.model_rows!==g.count)reason="incomplete_models";
    else{
      const verified=verifiedSabyVehicleFleet({status:"verified",count:g.count,
        groups:[{...g,vehicles:exported.vehicles.map(x=>({model:x.label,year:x.year??null}))}]});
      if(!verified)reason="invalid_models";
      else{
        const digest=digestGroup(verified.groups[0]);
        if(live.vehicles!=null){
          const current=verifiedSabyVehicleFleet({status:"verified",count:g.count,groups:[live]});
          // Keep the existing global veto for an actual same-count
          // model disagreement in a complete current preview.
          if(!current||!groupsEqual(digest,digestGroup(current.groups[0])))
            return result("visible_preview_conflict",null,[...decisions,{category:g.category,
              live_count:g.count,export_count:exported.count,reason:"visible_preview_conflict"}]);
          reason="already_visible";
        }else{
          const prior=reference.fleet.groups.find(x=>x.category===g.category);
          const priorCount=(reference.fleet.categories||[]).find(x=>x.category===g.category);
          const truck=g.category==="Грузовые"&&reference.trucks.count!==null;
          const truckMatch=truck&&reference.trucks.count===g.count&&
            reference.trucks.model_year_sha256===digest.model_year_sha256;
          const corroborated=prior&&groupsEqual(prior,digest)||truckMatch;
          if(prior&&!groupsEqual(prior,digest)||priorCount&&priorCount.count!==g.count||truck&&!truckMatch)
            reason="prior_category_conflict";
          else if(priorIndexChanged&&!corroborated)reason="prior_index_changed_without_group_proof";
          else{complete.push(digest);reason="selected";}
        }
      }
    }
    decisions.push({category:g.category,live_count:g.count,export_count:exported?.count??0,reason});
  }
  for(const g of exportIndex.categories.filter(g=>!index.categories.some(x=>x.category===g.category)))
    decisions.push({category:g.category,live_count:0,export_count:g.count,reason:"export_only_category"});
  return result(complete.length?"plan_valid":"no_eligible_categories",complete.length?{
    index_total:index.announced_count,categories:index.categories,groups:complete}:null,decisions);
}
export async function observeSabyIndependentCategoryProof({ticket,evidence,reference,summary,readOwner,
  now=()=>new Date().toISOString(),onDiagnostic}={}){
  const d=inspectSabyIndependentCategories({ticket,evidence,reference,summary});
  notifyProof(onDiagnostic,{kind:"categories",reason:d.reason,categories:d.categories});
  if(!d.plan)return null;
  let owner;
  try{owner=await readOwner();}catch{notifyProof(onDiagnostic,{kind:"categories",reason:"owner_read_error"});return null;}
  if(!owner){notifyProof(onDiagnostic,{kind:"categories",reason:"fresh_owner_unavailable"});return null;}
  const proof={version:3,ticket_id:ticket.id,receipt_key:ticket.receipt_key,
    file_sha256:ticket.file_sha256,vehicle_sha256:evidence.vehicle_sha256,
    owner:structuredClone(owner),observed_at:now(),
    summary:{count:summary.count,groups:summary.groups.map(g=>({category:g.category,count:g.count,
      vehicles:g.vehicles==null?null:g.vehicles.map(v=>({model:v.model,year:v.year??null}))}))},
    selected_categories:d.plan.groups.map(g=>g.category)};
  const valid=validateSabySameVisitCategoryProof({ticket,evidence,reference,proof});
  notifyProof(onDiagnostic,{kind:"categories",reason:valid?"verified":sameOwner(ticket.owner,owner)?
    "proof_time_or_hash_invalid":"fresh_owner_mismatch"});
  return valid?proof:null;
}
