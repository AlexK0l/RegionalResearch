// Read-only counterfactual on a COMPLETED historical pilot. A stored
// independent card index is useful for checking the new reconciliation
// rule offline, but cannot prove that the index could have been obtained
// without the full traversal in a future live visit. Never emit a new
// receipt, live proof, quality acceptance or estimated wall-clock speed.
import {reconcileSabySameVisitFleet,planSabySameVisitFleetCategories} from "./sabyExportSameVisitFleet.js";
import {sabyNameMatches} from "./sabyEnrichment.js";
import {compareSabyVerifiedFleetDetail} from "./sabyFleetRouteContinuity.js";
const sameGroup=(a,b)=>a.category===b.category&&a.count===b.count&&a.model_year_sha256===b.model_year_sha256;
const sameCategory=(a,b)=>a.category===b.category&&a.count===b.count;
const compatibleOwner=(a,b)=>a&&b&&a.inn===b.inn&&sabyNameMatches(a.name,b.name)&&
  (!b.kpp||a.kpp===b.kpp)&&compareSabyVerifiedFleetDetail(a.source_url,b.source_url).ok;
const count=n=>Number.isSafeInteger(n)&&n>=0?n:null;
const missing=(old,fresh)=>old.filter(x=>!fresh.includes(x)).length;
function agreesWith(projection,card){
  if(!card||card.index_total!==projection.index_total||card.categories.length!==projection.categories.length||
    !card.categories.every(g=>projection.categories.some(x=>sameCategory(g,x)))||
    card.truck_count!==null&&card.truck_count!==projection.truck_count||
    card.truck_model_sha256!==null&&card.truck_model_sha256!==projection.truck_model_sha256||
    !card.groups.every(g=>projection.groups.some(x=>sameGroup(g,x))))return false;
  return !card.full_inventory||card.groups.length===projection.groups.length;
}

export function classifySabyExportReplay({ticket,evidence,reference,inline,baseline}={}){
  const c=evidence?.candidate,f=evidence?.vehicle?.fleet,card=inline?.card_evidence;
  const row={inn:ticket?.owner?.inn??reference?.inn??null,exported_rows:count(c?.exported_rows)??0,
    card_index_total:count(card?.fleet?.index_total),baseline_index_total:count(baseline?.fleet?.index_total),
    full_card_requested:inline?.sections?.trucks===true,
    old_contact_requested:inline?.sections?.contacts===true,
    baseline_lost_phones:baseline?.status==="verified"&&Array.isArray(inline?.fresh?.phones)?
      missing(baseline.phones,inline.fresh.phones):null,
    baseline_lost_emails:baseline?.status==="verified"&&Array.isArray(inline?.fresh?.emails)?
      missing(baseline.emails,inline.fresh.emails):null};
  const finish=(reason,extra={})=>({...row,reason,eligible_for_live_probe:false,...extra});
  if(!ticket||ticket.state!=="parsed"||!c||!f)return finish("no_accepted_workbook");
  if(c.fleet.full_inventory)return finish("already_reconciled_before_card");
  if(!row.exported_rows)return finish("no_positive_export_rows");
  if(f.status!=="exported"||f.sheet_status!=="visible"||f.duplicate_vin_rows!==0)
    return finish("invalid_or_partial_export");
  if(f.model_rows!==f.exported_rows){
    // Historical upper bound: assume the verified category index alone
    // is available; complete live previews may already cost no traversal.
    let matched=[];
    if(card?.status==="verified"&&card.owner_proof==="fresh_scoped_owner"&&
      compatibleOwner(ticket.owner,card.owner)&&card.owner.kpp===ticket.owner.kpp&&
      card.fleet?.full_inventory===true&&baseline?.status==="verified"&&
      compatibleOwner(ticket.owner,baseline.owner)&&baseline.fleet?.full_inventory===true&&
      card.fleet.index_total===f.exported_rows&&baseline.fleet.index_total===f.exported_rows&&
      card.fleet.categories.length===baseline.fleet.categories.length&&
      card.fleet.categories.every(g=>baseline.fleet.categories.some(x=>sameCategory(g,x)))){
      const summary={count:card.fleet.index_total,groups:card.fleet.categories.map(g=>({...g,vehicles:null}))};
      const plan=planSabySameVisitFleetCategories({ticket,evidence,reference,summary});
      matched=(plan?.groups||[]).filter(g=>card.fleet.groups.some(x=>sameGroup(g,x))&&
        baseline.fleet.groups.some(x=>sameGroup(g,x)));
    }
    return finish("incomplete_export_models",{matching_complete_categories:matched.length,
      matching_complete_category_rows:matched.reduce((n,g)=>n+g.count,0)});
  }
  if(c.live_positive_total!=null&&c.live_positive_total!==f.exported_rows)
    return finish("pre_export_total_conflict");
  // Use only the historical SAME-VISIT independently checked card
  // index. The baseline from the separate visit is an additional model
  // comparison, never a substitute for this first index.
  if(card?.status!=="verified"||card.owner_proof!=="fresh_scoped_owner"||
    !compatibleOwner(ticket.owner,card.owner)||card.owner.kpp!==ticket.owner.kpp||
    !row.card_index_total||!Array.isArray(card.fleet?.categories)||!card.fleet.categories.length)
    return finish("no_verified_same_visit_index");
  const summary={count:card.fleet.index_total,groups:card.fleet.categories.map(g=>({
    category:g.category,count:g.count,vehicles:null
  }))};
  if(summary.count!==row.exported_rows||summary.groups.length!==f.groups.length||
    !summary.groups.every(g=>f.groups.some(x=>sameCategory(g,x))))
    return finish("category_or_count_mismatch");
  const projection=reconcileSabySameVisitFleet({ticket,evidence,reference,summary});
  if(!projection)return finish("prior_or_model_validation_blocked");
  if(!agreesWith(projection,card.fleet))return finish("same_visit_model_difference");
  if(baseline?.status!=="verified"||!compatibleOwner(ticket.owner,baseline.owner)||
    baseline.fleet?.full_inventory!==true)return finish("no_complete_independent_baseline");
  if(!agreesWith(projection,baseline.fleet))return finish("baseline_model_difference");
  return finish("exact_historical_match",{eligible_for_live_probe:true});
}
export function summarizeSabyExportReplay(rows){
  const reasons={};
  for(const r of rows)reasons[r.reason]=(reasons[r.reason]||0)+1;
  return {version:1,scope:"historical_counterfactual_only",new_exports:0,
    production_sqlite_writes:0,openai_requests:0,live_speedup_measured:false,acceptance_pass:false,
    companies:rows.length,reasons,exact_historical_matches:rows.filter(r=>r.eligible_for_live_probe).length,
    matching_rows:rows.filter(r=>r.eligible_for_live_probe).reduce((n,r)=>n+r.exported_rows,0),
    possible_traversal_skips:rows.filter(r=>r.eligible_for_live_probe&&r.full_card_requested).length,
    matching_partial_categories:rows.reduce((n,r)=>n+(r.matching_complete_categories??0),0),
    matching_partial_category_rows:rows.reduce((n,r)=>n+(r.matching_complete_category_rows??0),0),
    previously_lost_phones:rows.reduce((n,r)=>n+(r.baseline_lost_phones??0),0),
    previously_lost_emails:rows.reduce((n,r)=>n+(r.baseline_lost_emails??0),0),rows};
}
