// Exact read-only projection of the outstanding full-card cursor.
 // Reuse the production gap and attempt rules; no browser, network,
 // receipt changes, or persistent checkpoint writes.
import {sabyEligibleRows,sabyInn,sabyWorkGaps,sabyHasWork,reconcileStoredSabyPhones} from "./sabyEnrichment.js";
import {sabyFleetScope,sabyVehicleCategoryScope,SABY_ALL_FLEETS_SCOPE,SABY_ALL_VEHICLE_CATEGORIES,
  storedSabyNavigationHint,safeSabyNavigationUrl,validSabyPassCursor} from "./sabyVisitPolicy.js";
import {SABY_FULL_CARD_STRATEGY,sabyPassPhases} from "./sabyPassCursor.js";
import {fullCardLedger,fullCardNeeds} from "./sabyFullCardPolicy.js";
import {acceptedLegalStatusProof} from "./qualificationSafety.js";
import {createSabyStage12PhoneClaims} from "./sabyStage12PhoneClaims.js";
import {parsePhoneEntries} from "./phoneExport.js";
import {applySabyRegistryNavigation} from "./sabyCompanyRegistry.js";
import {planSabyRegistryBulkFields,applySabyRegistryBulkPlan,storedBulkRegistryConflicts} from "./sabyCompanyRegistryBulk.js";
const any=sabyHasWork;
export function auditSabyRegistryOptimization(registry,original,cursor,{policy,now=Date.now()}={}){
  if(!validSabyPassCursor(cursor)||cursor.strategy!==SABY_FULL_CARD_STRATEGY||
    !Number.isInteger(cursor.phase_index)||cursor.phase_index<0||cursor.phase_index>2)
    throw Error("SABY_REGISTRY_AUDIT_REQUIRES_FULL_CARD_CURSOR");
  const result=structuredClone(original),state=structuredClone(cursor);
  const restoredFrom=new Map(["direct_buyers","intermediaries","leasing"].flatMap(k=>result[k]||[])
    .map(row=>[row,new Set(parsePhoneEntries(row["Телефон"]).map(x=>x.phone))]));
  reconcileStoredSabyPhones(result);
  const entries=sabyEligibleRows(result,{includeAll:true,includeFinanceGaps:true,
    allCompanyFleets:sabyFleetScope({},state)===SABY_ALL_FLEETS_SCOPE}).eligible;
  const allVehicles=sabyVehicleCategoryScope({},state)===SABY_ALL_VEHICLE_CATEGORIES;
  const byInn=new Map(entries.map(e=>[sabyInn(e.row["ИНН"]),e]));
  const planned=state.planned_inns.map(inn=>byInn.get(inn)).filter(Boolean);
  if(planned.length!==state.planned_inns.length)throw Error("SABY_REGISTRY_AUDIT_PLAN_MISMATCH");
  const counts=fullCardLedger(state),attempted=new Set(state.attempted);
  const phase=sabyPassPhases(state)[state.phase_index]||"completed";
  const active=e=>{
    const row=e.row,inn=sabyInn(row["ИНН"]),proof=state.scoped_empty_searches?.[inn];
    if(acceptedLegalStatusProof(row)||phase==="completed"||attempted.has(phase+":"+inn)||
      phase==="retry"&&proof?.kind==="scoped_exact_query_empty_v1"&&proof.name===String(row["Организация"]||"").trim()&&
      attempted.has("full:"+inn)&&Object.hasOwn(state.full_card_attempts,"full:"+inn))return null;
    const mask=fullCardNeeds(sabyWorkGaps(e,{allVehicleCategories:allVehicles}),phase,counts.get(inn));
    return any(mask)?mask:null;
  };
  const existingRoute=e=>Boolean(storedSabyNavigationHint(e.row)||
    (e.row.__evidence?.saby?.inn===sabyInn(e.row["ИНН"])&&safeSabyNavigationUrl(e.row.__evidence.saby.source_url)));
  const summarize=()=>{
    const out={visits:0,contacts:0,financials:0,trucks:0,known_route:0,search_required:0,masks:{}};
    for(const e of planned){
      const mask=active(e);if(!mask)continue;
      out.visits++;for(const k of ["contacts","financials","trucks"])if(mask[k])out[k]++;
      if(existingRoute(e))out.known_route++;else out.search_required++;
      const key=["contacts","financials","trucks"].filter(k=>mask[k]).join("+");
      out.masks[key]=(out.masks[key]||0)+1;
    }
    return out;
  };
  const tracker=createSabyStage12PhoneClaims({result,tracked:state.xlsx_phone_additions,restoredFrom});
  tracker.initialReconciliation();
  const before=summarize(),pendingBefore=planned.filter(e=>active(e)&&!existingRoute(e));
  const navigation=applySabyRegistryNavigation(registry,planned);
  navigation.new_routes_for_pending=pendingBefore.filter(existingRoute).length;
  const fields={applied:0,phones:0,emails:0,employees:0,external_retractions:0,skips:{}};
  if(policy){
    for(const e of entries)for(const p of storedBulkRegistryConflicts(registry,e.row))tracker.blockBulkPhone(e.row,p);
    fields.external_retractions=tracker.reconcile(null,[]).retracted;
    for(const e of planned){
      if(acceptedLegalStatusProof(e.row)||!any(sabyWorkGaps(e,{allVehicleCategories:allVehicles})))continue;
      const p=planSabyRegistryBulkFields({registry,row:e.row,phoneOwners:tracker.owners,policy,now});
      if(p.disposition!=="apply"){fields.skips[p.disposition]=(fields.skips[p.disposition]||0)+1;continue;}
      const beforePhones=parsePhoneEntries(e.row["Телефон"]).map(x=>x.phone);
      const applied=applySabyRegistryBulkPlan(e.row,p);if(!applied)continue;
      tracker.observeBulk(e.row);tracker.reconcile(e.row,beforePhones);
      fields.applied++;fields.phones+=Number(applied.phoneAdded);fields.emails+=Number(applied.emailAdded);fields.employees+=Number(applied.employeesAdded);
    }
  }
  const after=summarize();
  return {phase,planned:planned.length,attempted:attempted.size,before,after,navigation,fields,
    delta:{visits_avoided:before.visits-after.visits,searches_avoided:before.search_required-after.search_required,
      contacts_sections_avoided:before.contacts-after.contacts,financial_sections_avoided:before.financials-after.financials,
      fleet_sections_avoided:before.trucks-after.trucks},
    // No speculative future data, cross-research report imports or
    // timing multipliers: those depend on the actual next research.
    read_only:true,crm_writes:0,receipt_writes:0,new_saves:0,browser_visits:0};
}
