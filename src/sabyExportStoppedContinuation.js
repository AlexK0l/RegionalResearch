// Finish the frozen cohort with new verified card reads only. Keep the
// historical uncertain ticket unresolved; never imply that the supplied
// operator workbook is its acknowledged receipt.
import {projectSabySingleVisitAcceptance} from "./sabyExportSingleVisitAcceptance.js";
import {compareSabyExportAcceptance} from "./sabyExportAcceptance.js";
import {compareSabyRegionalPhoneClaims} from "./sabyRegionalPhoneClaims.js";
import {mergeSabyExportGapEvidence,planSabyExportGaps} from "./sabyExportGapPlan.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_STOPPED_CONTINUATION_"+c);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const critical=new Set(["card_identity_conflict","prior_trucks_unresolved_or_changed",
  "prior_fleet_groups_unresolved_or_changed","prior_contacts_not_freshly_reconfirmed"]);
export function planStoppedSabyCardContinuation(journal){
  const ids=journal?.run?.companies,t=journal?.ticket;
  need(journal?.mode==="diagnostic_only"&&journal.complete===false&&
    journal.report?.stopped==="submission_uncertain"&&t?.state==="uncertain"&&
    t.reason==="submission_uncertain"&&!t.receipt_key&&Array.isArray(ids)&&ids.length===30&&
    Array.isArray(journal.remaining)&&!journal.missingRows.length,"SCOPE");
  const suffix=[t.owner.inn,...journal.remaining],prefix=ids.slice(0,ids.length-suffix.length);
  need(prefix.length>=2&&same(ids.slice(prefix.length),suffix),"ORDER");
  const settled=journal.ledger.items.filter(x=>x.id!==t.id);
  need(settled.every(x=>["parsed","fallback"].includes(x.state)&&prefix.includes(x.owner.inn))&&
    settled.length===journal.inlineRows.length&&settled.length+journal.deferred.length===prefix.length,
    "PREFIX");
  return {ids,prefix,suffix,settled,uncertain_inn:t.owner.inn};
}
export function compareStoppedSabyCardContinuation({journal,candidates,continued,baseline,
  continuationMs,baselineMs,continuationComplete,baselineComplete}={}){
  const plan=planStoppedSabyCardContinuation(journal);
  need(Array.isArray(continued)&&continued.length<=plan.suffix.length&&
    same(continued.map(x=>x.inn),plan.suffix.slice(0,continued.length))&&
    Array.isArray(baseline)&&same(baseline.map(x=>x.inn),plan.ids.slice(0,baseline.length))&&
    Number.isSafeInteger(continuationMs)&&continuationMs>0&&
    (Number.isSafeInteger(baselineMs)&&baselineMs>0||baselineMs===null&&!baselineComplete&&baseline.length===0)&&
    typeof continuationComplete==="boolean"&&typeof baselineComplete==="boolean","OBSERVATIONS");
  const prefix=projectSabySingleVisitAcceptance({ids:plan.prefix,ledger:{items:plan.settled},
    inlineRows:journal.inlineRows,deferred:journal.deferred,candidates});
  const suffix=continued.map(card=>{
    if(card.status!=="verified")return card;
    need(card.owner_proof==="fresh_scoped_owner"&&/^\d{9}$/.test(card.owner?.kpp||"")&&
      Number.isFinite(Date.parse(card.owner_verified_at)),"CARD_PROOF");
    const i=plan.ids.indexOf(card.inn),reference=journal.pilot.references[i],row=journal.pilot.cohort.selected[i].row;
    const merged=mergeSabyExportGapEvidence({card,reference,row,
      expectedOwner:card.inn===plan.uncertain_inn?journal.ticket.owner:null,
      gaps:planSabyExportGaps(null,reference),repairStatus:"diagnostic_card_continuation"});
    if(!merged.card_verified)return {inn:card.inn,status:"review",reason:"card_identity_conflict"};
    return {...card,file_source:"card_only",single_visit_issues:merged.issues.filter(x=>critical.has(x))};
  });
  const final=[...prefix,...suffix],oldMs=journal.report.wall_ms;
  need(Number.isSafeInteger(oldMs)&&oldMs>0,"ORIGINAL_TIMING");
  const c=compareSabyExportAcceptance({ids:plan.ids,baseline,candidate:final,baselineMs:baselineMs??1,
    candidateMs:oldMs+continuationMs,baselineComplete,candidateComplete:continuationComplete,singleVisit:true});
  const regional=journal.pilot.regional_phone_claims?compareSabyRegionalPhoneClaims({
    index:journal.pilot.regional_phone_claims,selected:journal.pilot.cohort.selected,baseline,candidate:final}):null;
  return {...c,scope:"stopped_export_plus_read_only_card_continuation",
    diagnostic_only:true,original_uncertain_ticket_unresolved:true,uncertain_inn:plan.uncertain_inn,
    prior_export_companies:plan.prefix.length,continuation_companies:plan.suffix.length,
    prior_export_wall_ms:oldMs,continuation_wall_ms:continuationMs,
    baseline_ms:baselineMs,raw_wall_ratio:c.complete?c.raw_wall_ratio:null,
    mixed_observed_work_ratio:c.complete?c.raw_wall_ratio:null,complete:c.complete,
    comparable_quality_pass:c.quality_pass&&(!regional||regional.gate_pass),
    ...(regional?{regional_phone_qa:regional}:{}),
    speedup:null,quality_pass:false,target_5x_met:false,acceptance_pass:false,
    full_region_measured:false,operator_workbook_counted_as_automated:false,
    new_exports:0,production_sqlite_writes:0,openai_requests:0};
}
