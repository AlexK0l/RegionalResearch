// Read-only inventory of an actual saved regional result, independent
// of the deliberately stratified 30-owner experimental cohorts.
import {createHash} from "node:crypto";
import {sabyInn,sabyEligibleRows,sabyWorkGaps,sabyHasWork,sabyStoredSectionCoverage,
  sabyStoredVehicleFleet,sabyStoredVehiclePartial} from "./sabyEnrichment.js";
import {parsePhoneEntries} from "./phoneExport.js";
import {companyEmailCell} from "./emailContact.js";
import {acceptedLegalStatusProof} from "./qualificationSafety.js";
import {verifiedInnChecksum} from "./sabyMissingInnRecovery.js";
import {validSabyPassCursor} from "./sabyVisitPolicy.js";
import {summarizeSabySweepAttempts,SABY_STAGE12_DURATION_SCOPE} from "./sabyStageTiming.js";
const sheets=["direct_buyers","intermediaries","leasing"];
const count=x=>Number.isSafeInteger(x)&&x>=0?x:null;
const hash=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const need=(ok,c)=>{if(!ok)throw Error("SABY_REGIONAL_AUDIT_"+c);};
const blank=()=>({rows:0,eligible:0,invalid:0,duplicate:0,legal_entities:0,individual_entrepreneurs:0,
  invalid_inn_checksum:0,ceased:0,with_phone:0,phone_numbers:0,with_email:0,missing_phone:0,
  missing_email:0,missing_financials:0,missing_all_vehicle_inventory:0,
  trusted_saby_card:0,complete_vehicles:0,partial_vehicles:0,known_20_plus:0,known_100_plus:0,
  remaining_work:0,remaining_legal_entities:0,remaining_individual_entrepreneurs:0,work_masks:{}});
export function auditSabyRegionalWorkload(cp){
  need(cp?.phase==="completed"&&typeof cp.region==="string"&&
    sheets.every(s=>Array.isArray(cp.final_result?.[s])),"CHECKPOINT");
  const result=cp.final_result;
  // Deliberately show the requested full all-sheet/all-category scope.
  // Stored legacy cursor scope is reported separately, never recast.
  const plan=sabyEligibleRows(result,{includeAll:true,includeFinanceGaps:true,allCompanyFleets:true});
  const total=blank(),bySheet=Object.fromEntries(sheets.map(s=>[s,blank()])),
    owners=new Map(),sheetOf=new Map();
  for(const sheet of sheets){
    for(const row of result[sheet]){
      sheetOf.set(row,sheet);
      const phones=parsePhoneEntries(row["Телефон"]);
      for(const b of [total,bySheet[sheet]]){
        b.rows++;b.with_phone+=Number(phones.length>0);b.phone_numbers+=phones.length;
        b.with_email+=Number(Boolean(companyEmailCell(row)));
      }
      for(const {phone} of phones){
        if(!owners.has(phone))owners.set(phone,new Set());
        owners.get(phone).add(row);
      }
    }
  }
  const remaining=[],eligibleIds=new Set();
  for(const [kind,entries] of [["invalid",plan.invalid],["duplicate",plan.duplicates],["eligible",plan.eligible]]){
    for(const entry of entries){
      const {row}=entry,inn=sabyInn(row["ИНН"]),bins=[total,bySheet[sheetOf.get(row)]];
      for(const b of bins)b[kind]++;
      if(kind!=="eligible")continue;
      eligibleIds.add(inn);
      const legal=inn.length===10,checksum=verifiedInnChecksum(inn),ceased=Boolean(acceptedLegalStatusProof(row));
      const coverage=sabyStoredSectionCoverage(row,{transport:true});
      const full=sabyStoredVehicleFleet(row),partial=full?null:sabyStoredVehiclePartial(row);
      const size=full?.count??partial?.announced_count??(coverage.trucks?row.__evidence.saby.trucks.count:null);
      const gaps=sabyWorkGaps(entry,{allVehicleCategories:true});
      const phone=parsePhoneEntries(row["Телефон"]).length>0,email=Boolean(companyEmailCell(row));
      const work=!ceased&&sabyHasWork(gaps);
      if(work)remaining.push(inn);
      for(const b of bins){
        b[legal?"legal_entities":"individual_entrepreneurs"]++;
        b.invalid_inn_checksum+=Number(!checksum);b.ceased+=Number(ceased);
        b.trusted_saby_card+=Number(coverage.trusted);
        b.complete_vehicles+=Number(Boolean(full));b.partial_vehicles+=Number(Boolean(partial));
        b.known_20_plus+=Number(size!==null&&size>=20);
        b.known_100_plus+=Number(size!==null&&size>=100);
        if(!ceased){
          b.missing_phone+=Number(!phone);b.missing_email+=Number(!email);
          b.missing_financials+=Number(gaps.financials);b.missing_all_vehicle_inventory+=Number(gaps.trucks);
        }
        if(work){
          b.remaining_work++;b[legal?"remaining_legal_entities":"remaining_individual_entrepreneurs"]++;
          const mask=["contacts","financials","trucks"].filter(k=>gaps[k]).join("+");
          b.work_masks[mask]=(b.work_masks[mask]||0)+1;
        }
      }
    }
  }
  const cursor=cp.saby_pass_state,stats=cp.saby_stats||{},valid=validSabyPassCursor(cursor);
  const oldPlan=valid?cursor.planned_inns:null;
  const attempts=valid?summarizeSabySweepAttempts(cursor.attempted,cursor.full_card_attempts||{}):null;
  const timing=cursor?.timing??stats.timing??{};
  const scope=cp.stage12_duration_scope??null;
  const timingFields=["visits","timed_visits","visit_ms","search_ms","identity_ms","ready_ms","contacts_ms",
    "financials_ms","fleet_ms","saved_card_ms","full_searches","saved_card_hits","saved_card_misses",
    "checkpoint_ms","delay_ms","session_open_ms","session_close_ms","admission_ms"];
  const metrics=Object.fromEntries(timingFields.map(k=>[k,count(timing[k])]));
  return {version:1,scope:"saved_completed_result_not_fresh_regional_baseline",
    region:cp.region,total,by_sheet:bySheet,
    shared_visible_phone_numbers:[...owners.values()].filter(s=>s.size>1).length,
    remaining_roster_sha256:hash([...remaining].sort()),
    old_sweep:{strategy:cursor?.strategy??stats.visitStrategy??null,
      fleet_scope:cursor?.fleet_scope??stats.fleetScope??null,
      vehicle_categories:cursor?.fleet_categories??stats.fleetCategoryScope??null,
      cursor_available:valid,planned_companies:oldPlan?.length??count(stats.scheduled),
      old_plan_still_present_in_saved_result:oldPlan?oldPlan.filter(x=>eligibleIds.has(x)).length:null,
      attempts,reported_total_attempts:count(stats.totalAttempts),verified_companies:count(stats.verified),
      deferred_companies:count(stats.deferred),full_sweep_completed:typeof stats.fullSweepCompleted==="boolean"?stats.fullSweepCompleted:null,
      measured_visit_ms:metrics.visit_ms,recorded_timing:metrics,
      stage12_duration_ms:count(cp.stage12_duration_ms),stage12_duration_scope:scope,
      stage12_invocation_clock_trusted:scope===SABY_STAGE12_DURATION_SCOPE&&count(cp.stage12_duration_ms)!==null,
      legacy_duration_may_include_later_stages:scope!==SABY_STAGE12_DURATION_SCOPE,
      full_continuous_regional_wall_ms:null},
    original_reference:{companies:648,estimated_hours:[7,8],target_5x_ms:5040000,target_10x_ms:2520000},
    no_new_exports:true,production_sqlite_writes:0,openai_requests:0};
}
