// Manual workbook evidence remains separate from automated export receipts.
// No Save, no receipt fabrication, no production materialization.
import {isDeepStrictEqual as equal} from "node:util";
import {createHash} from "node:crypto";
import {inspectSabyIndexedWorkbookCategories} from "./sabyExportSameVisitFleet.js";
import {sameSabyExportVerifiedOwner} from "./sabyExportOwnerRecovery.js";
import {sabyInn,sabyNameMatches} from "./sabyEnrichment.js";
import {compareSabyVerifiedFleetDetail} from "./sabyFleetRouteContinuity.js";
import {fleetProjection} from "./sabyExportAcceptance.js";
import {verifiedSabyVehicleFleet,verifiedSabyVehiclePartial} from "./sabyVehicleInventory.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_OPERATOR_FLEET_"+c);};
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const hash=x=>createHash("sha256").update(String(x)).digest("hex");
const sameGroup=(a,b)=>a.category===b.category&&a.count===b.count&&a.model_year_sha256===b.model_year_sha256;
const canonical=a=>a.map(({category,count})=>({category,count})).sort((x,y)=>x.category.localeCompare(y.category));
const sameIndex=(a,b)=>a.index_total===b.index_total&&equal(canonical(a.categories),canonical(b.categories));
export function operatorFleetOwner({row,baseline,continuation,reference}={}){
  const inn=sabyInn(row?.["ИНН"]),name=String(row?.["Организация"]||"").trim(),a=baseline?.owner,b=continuation?.owner;
  need(inn.length===10&&name&&reference?.inn===inn&&baseline?.status==="verified"&&continuation?.status==="verified"&&
    baseline.inn===inn&&continuation.inn===inn&&a?.inn===inn&&b?.inn===inn&&
    continuation.owner_proof==="fresh_scoped_owner"&&sabyNameMatches(name,a.name)&&sabyNameMatches(name,b.name)&&
    (!a.kpp||a.kpp===b.kpp)&&compareSabyVerifiedFleetDetail(a.source_url,b.source_url).ok,"OWNER");
  const owner={...b,verified:true,verified_at:continuation.owner_verified_at};
  need(sameSabyExportVerifiedOwner(owner,owner),"OWNER");
  const baselineIndex=verifiedSabyVehiclePartial({status:"partial",announced_count:baseline.fleet?.index_total,
    categories:baseline.fleet?.categories,groups:[]});
  need(baselineIndex&&sameIndex(baseline.fleet,continuation.fleet),"BASELINE_INDEX");
  return owner;
}
export function planOperatorFleetCategories({observation,owner,reference,baseline,summary}={}){
  const f=observation?.fleet;
  need(sameSabyExportVerifiedOwner(owner,owner)&&hex(observation?.file_sha256)&&
    observation.identity?.status==="matched_export"&&observation.identity.inn===owner.inn&&
    observation.identity.kpp===owner.kpp&&sabyNameMatches(owner.name,observation.identity.name)&&
    reference?.inn===owner.inn&&baseline?.inn===owner.inn&&baseline.status==="verified"&&
    baseline.owner?.inn===owner.inn&&sabyNameMatches(owner.name,baseline.owner.name)&&
    (!baseline.owner.kpp||baseline.owner.kpp===owner.kpp)&&
    compareSabyVerifiedFleetDetail(owner.source_url,baseline.owner.source_url).ok,"WORKBOOK_OWNER");
  const historical=baseline.fleet;
  need(Array.isArray(historical?.groups)&&historical.groups.every(g=>hex(g.model_year_sha256))&&
    Array.isArray(historical.categories)&&Number.isSafeInteger(historical.index_total)&&
    f?.sheet_status==="visible"&&f.status==="exported"&&f.duplicate_vin_rows===0&&
    f.exported_rows===historical.index_total&&equal(canonical(f.groups),canonical(historical.categories)),"WORKBOOK_INDEX");
  // For the manual file, even one changed current category blocks use.
  // Never apply historical totals or trim rows to fit a fresh card.
  need(summary?.count===historical.index_total&&Array.isArray(summary.groups)&&
    equal(canonical(summary.groups),canonical(historical.categories)),"CURRENT_INDEX");
  const prior=inspectSabyIndexedWorkbookCategories({fleet:f,exportedRows:f.exported_rows,
    livePositiveTotal:summary.count,reference,summary});
  const baselineReference={inn:owner.inn,fleet:{count:historical.index_total,
    categories:historical.categories,groups:historical.groups},
    trucks:{count:historical.truck_model_sha256?historical.truck_count:null,
      model_year_sha256:historical.truck_model_sha256}};
  const matched=inspectSabyIndexedWorkbookCategories({fleet:f,exportedRows:f.exported_rows,
    livePositiveTotal:summary.count,reference:baselineReference,summary});
  const selected=(prior.plan?.groups||[]).filter(g=>matched.plan?.groups.some(x=>sameGroup(g,x)));
  return {kind:"operator_workbook_readonly_v1",file_sha256:observation.file_sha256,
    index_total:summary.count,categories:canonical(summary.groups),groups:selected,
    selected_categories:selected.map(g=>g.category),
    selected_rows:selected.reduce((n,g)=>n+g.count,0),
    remaining_categories:canonical(summary.groups.filter(g=>!g.vehicles&&!selected.some(x=>x.category===g.category))),
    prior_decisions:prior.categories,baseline_decisions:matched.categories,
    operator_supplied:true,automated_receipt:false};
}
export function historicalOperatorFleetAudit({observation,owner,reference,baseline}={}){
  const summary={count:baseline.fleet.index_total,
    groups:baseline.fleet.categories.map(g=>({...g,vehicles:null}))};
  const plan=planOperatorFleetCategories({observation,owner,reference,baseline,summary});
  const f=observation.fleet;
  return {inn:owner.inn,file_sha256:observation.file_sha256,exported_rows:f.exported_rows,
    model_rows:f.model_rows,year_rows:f.year_rows,duplicate_vin_rows:f.duplicate_vin_rows,
    phones:observation.contacts.phones.length,emails:observation.contacts.emails.length,
    employees:observation.financials.employees,annual_revenue_confirmed:false,
    categories:f.groups.map(g=>({category:g.category,rows:g.count,model_rows:g.model_rows,year_rows:g.year_rows})),
    possible_skip_categories:plan.selected_categories,possible_skip_rows:plan.selected_rows,
    remaining_categories:plan.remaining_categories,baseline_decisions:plan.baseline_decisions,
    prior_decisions:plan.prior_decisions,
    historical_only:true,fresh_inventory_verified:false,automated_receipt:false,new_exports:0};
}
export async function observeOperatorFleetProof({observation,owner,reference,baseline,summary,readOwner,
  now=()=>Date.now()}={}){
  const plan=planOperatorFleetCategories({observation,owner,reference,baseline,summary});
  if(!plan.selected_categories.length)return null;
  const fresh=await readOwner();
  const t=now(),at=Date.parse(fresh?.verified_at);
  if(!sameSabyExportVerifiedOwner(owner,fresh)||!Number.isSafeInteger(t)||!Number.isFinite(at)||at>t||t-at>15000||
    at<Date.parse(owner.verified_at))return null;
  return {...plan,owner:structuredClone(fresh),observed_at:new Date(t).toISOString(),
    summary:{count:summary.count,groups:summary.groups.map(g=>({category:g.category,count:g.count,
      vehicles:g.vehicles==null?null:g.vehicles.map(v=>({model:v.model,year:v.year??null}))}))}};
}
export function summarizeOperatorFleetRepair({observation,owner,reference,baseline,card,proof}={}){
  need(card?.status==="verified"&&card.owner_proof==="fresh_scoped_owner"&&card.owner?.inn===owner.inn&&
    card.owner.kpp===owner.kpp&&sabyNameMatches(owner.name,card.owner.name)&&
    compareSabyVerifiedFleetDetail(owner.source_url,card.owner.source_url).ok,"REPAIR_OWNER");
  let fleet=card.fleet,selected=[];
  if(proof){
    const rebuilt=planOperatorFleetCategories({observation,owner,reference,baseline,summary:proof.summary});
    const {owner:proofOwner,observed_at,summary,...actual}=proof;
    need(equal(actual,rebuilt)&&sameSabyExportVerifiedOwner(owner,proofOwner)&&
      Date.parse(proofOwner.verified_at)>=Date.parse(card.owner_verified_at)&&
      Date.parse(observed_at)>=Date.parse(proofOwner.verified_at)&&
      Date.parse(observed_at)-Date.parse(proofOwner.verified_at)<=15000&&
      !fleet.full_inventory&&fleet.index_total===rebuilt.index_total&&
      equal(canonical(fleet.categories),rebuilt.categories),"REPAIR_PROOF");
    const groups=[...fleet.groups];
    for(const g of rebuilt.groups){
      const current=groups.find(x=>x.category===g.category);
      need(!current||sameGroup(current,g),"REPAIR_CONFLICT");
      if(!current)groups.push(g);
      selected.push(g.category);
    }
    const truck=groups.find(g=>g.category==="Грузовые");
    need(!truck||!fleet.truck_model_sha256||truck.model_year_sha256===fleet.truck_model_sha256,"TRUCK_CONFLICT");
    fleet={...fleet,groups,full_inventory:groups.length===fleet.categories.length,
      truck_model_sha256:truck?.model_year_sha256??fleet.truck_model_sha256};
  }
  // Report only exact digest equality and counts. No model or contact
  // values, no promotion of an operator-supplied workbook to automation.
  const priorLost=reference.fleet.groups.filter(g=>!fleet.groups.some(x=>sameGroup(g,x)));
  const baselineLost=baseline.fleet.groups.filter(g=>!fleet.groups.some(x=>sameGroup(g,x)));
  const phones=new Set([...card.phones,...observation.contacts.phones.map(hash)]),
    emails=new Set([...card.emails,...observation.contacts.emails.map(x=>hash(x.toLowerCase()))]);
  return {inn:owner.inn,operator_supplied:true,automated_receipt:false,
    index_total:fleet.index_total,complete_model_inventory:fleet.full_inventory,
    reconciled_categories:selected,verified_categories:fleet.groups.map(g=>({category:g.category,count:g.count})),
    unresolved_categories:fleet.categories.filter(g=>!fleet.groups.some(x=>x.category===g.category)),
    baseline_categories_lost:baselineLost.length,prior_categories_lost:priorLost.length,
    baseline_phones_lost:baseline.phones.filter(x=>!phones.has(x)).length,
    baseline_emails_lost:baseline.emails.filter(x=>!emails.has(x)).length,
    fresh_contact_union_phones:phones.size,fresh_contact_union_emails:emails.size,
    annual_revenue_comparable:baseline.revenue_rub===null||baseline.revenue_rub===card.revenue_rub&&baseline.revenue_year===card.revenue_year,
    employees_comparable:baseline.employees===null||baseline.employees===card.employees,
    baseline_card_ms:baseline.elapsed_ms,operator_repair_ms:card.elapsed_ms,
    regional_speed_measured:false,acceptance_pass:false,new_exports:0,production_writes:0};
}
