// Read-only historical counterfactual. No date-based filtering is
// authorized for new live data. Counts and publication dates only.
import {inspectSabyIndependentCategories} from "./sabyExportSameVisitFleet.js";
import {fleetProjection} from "./sabyExportAcceptance.js";
import {verifiedSabyVehicleFleet} from "./sabyVehicleInventory.js";
import {sabyNameMatches} from "./sabyEnrichment.js";
import {compareSabyVerifiedFleetDetail} from "./sabyFleetRouteContinuity.js";
const ownerMatch=(a,b)=>a&&b&&a.inn===b.inn&&sabyNameMatches(a.name,b.name)&&
  (!b.kpp||a.kpp===b.kpp)&&compareSabyVerifiedFleetDetail(a.source_url,b.source_url).ok;
const match=(a,b)=>a&&b&&a.category===b.category&&a.count===b.count&&a.model_year_sha256===b.model_year_sha256;
const date=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&
  Number.isFinite(Date.parse(s))&&new Date(Date.parse(s)).toISOString().slice(0,10)===s;
function project(g,rows){
  const f=verifiedSabyVehicleFleet({status:"verified",count:rows.length,
    groups:[{category:g.category,count:rows.length,vehicles:rows.map(x=>({model:x.label,year:x.year??null}))}]});
  return f?fleetProjection(f,null,null).groups[0]:null;
}
export function auditSabyPublicationPartition(group,cardGroup,baselineGroup){
  const rows=group?.vehicles;
  if(!Array.isArray(rows)||!cardGroup||!match(cardGroup,baselineGroup)||
    group.count!==rows.length||group.category!==cardGroup.category||group.count<=cardGroup.count)
    return null;
  const byDate=new Map();let unknown=0;
  for(const v of rows){
    if(!date(v.published)){unknown++;continue;}
    byDate.set(v.published,(byDate.get(v.published)||0)+1);
  }
  const distribution=[...byDate].sort((a,b)=>b[0].localeCompare(a[0])).map(([date,count])=>({date,count}));
  const result={category:group.category,export_count:group.count,live_count:cardGroup.count,
    surplus:group.count-cardGroup.count,unknown_dates:unknown,distribution,
    newest_exact_boundary:null,matching_both_card_digests:false};
  if(unknown)return result;
  let total=0;
  for(const d of distribution){
    total+=d.count;
    if(total>cardGroup.count)break;
    if(total===cardGroup.count){
      result.newest_exact_boundary=d.date;
      const proposed=project(group,rows.filter(v=>v.published>=d.date));
      result.matching_both_card_digests=Boolean(match(proposed,cardGroup)&&match(proposed,baselineGroup));
      break;
    }
  }
  return result;
}
export function inspectSabyHistoricalCategoryDetails({ticket,evidence,reference,inline,baseline}={}){
  const row={inn:reference.inn,reason:"no_accepted_workbook",matched_categories:0,matched_rows:0,
    publication_partitions:[],categories:[]};
  const f=evidence?.vehicle?.fleet,card=inline?.card_evidence;
  if(ticket?.state!=="parsed"||!f)return row;
  if(card?.status!=="verified"||card.owner_proof!=="fresh_scoped_owner"||
    card.owner.kpp!==ticket.owner.kpp||!ownerMatch(ticket.owner,card.owner)||
    baseline?.status!=="verified"||!ownerMatch(ticket.owner,baseline.owner)||
    card.fleet?.full_inventory!==true||baseline.fleet?.full_inventory!==true||
    card.fleet.index_total!==baseline.fleet.index_total||
    card.fleet.categories.length!==baseline.fleet.categories.length||
    !card.fleet.categories.every(g=>baseline.fleet.categories.some(x=>x.category===g.category&&x.count===g.count))){
    row.reason="independent_full_card_unavailable";return row;
  }
  const summary={count:card.fleet.index_total,groups:card.fleet.categories.map(g=>({...g,vehicles:null}))};
  const d=inspectSabyIndependentCategories({ticket,evidence,reference,summary});
  row.reason=d.reason;
  row.categories=d.categories.map(g=>{
    const proposed=d.plan?.groups.find(x=>x.category===g.category);
    const both=Boolean(proposed&&match(proposed,card.fleet.groups.find(x=>x.category===g.category))&&
      match(proposed,baseline.fleet.groups.find(x=>x.category===g.category)));
    if(both){row.matched_categories++;row.matched_rows+=g.live_count;}
    return {...g,matching_both_card_digests:both};
  });
  for(const g of f.groups){
    const p=auditSabyPublicationPartition(g,card.fleet.groups.find(x=>x.category===g.category),
      baseline.fleet.groups.find(x=>x.category===g.category));
    if(p)row.publication_partitions.push(p);
  }
  return row;
}
