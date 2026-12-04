// Read-only historical navigation candidates, never contact, finance
// or fleet evidence. Every actual card still requires live owner proof.
import {sabyInn,sabyStoredSectionCoverage} from "./sabyEnrichment.js";
import {verifiedInnChecksum} from "./sabyMissingInnRecovery.js";
import {safeSabyNavigationUrl,storedSabyNavigationHint,rememberSabyNavigationHint} from "./sabyVisitPolicy.js";
const sheets=["direct_buyers","intermediaries","leasing"];
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_HISTORICAL_NAVIGATION_"+c);};
const label=x=>String(x??"").trim();
const nameKey=x=>label(x).replace(/\s+/gu," ").toLowerCase();
const cardId=url=>new URL(url).searchParams.get("id").toLowerCase();
function observation(row,raw){
  const inn=sabyInn(row?.["ИНН"]),name=label(row?.["Организация"]),url=safeSabyNavigationUrl(raw?.source_url);
  // A cross-checkpoint shortcut is stricter than ordinary navigation
  // hints: a real historical KPP is required for a legal entity.
  if(inn.length!==10||!verifiedInnChecksum(inn)||raw?.inn!==inn||!name||!url||
    !/^\d{9}$/.test(raw.kpp||"")||!Number.isFinite(Date.parse(raw.verified_at)))return null;
  return {inn,name,kpp:raw.kpp,source_url:url,verified_at:raw.verified_at};
}
function historicalCandidates(row){
  const e=row?.__evidence,saved=e?.saby,raw=e?.saby_navigation_hint;
  const list=[];
  if(sabyStoredSectionCoverage(row).trusted){const x=observation(row,saved);if(x)list.push(x);}
  // Include a structurally valid but conflicting historical hint in the
  // index to BLOCK reuse, not to choose one of two plausible owners.
  if(raw?.name===label(row?.["Организация"])){const x=observation(row,raw);if(x)list.push(x);}
  return list;
}
function hasExisting(row){
  if(storedSabyNavigationHint(row))return true;
  const s=row?.__evidence?.saby;
  return s?.inn===sabyInn(row?.["ИНН"])&&!!safeSabyNavigationUrl(s.source_url)&&Number.isFinite(Date.parse(s.verified_at));
}
function compatible(a,b){
  return a.inn===b.inn&&nameKey(a.name)===nameKey(b.name)&&a.kpp===b.kpp&&cardId(a.source_url)===cardId(b.source_url);
}
export function withSabyHistoricalNavigationHint(row,hint){
  const inn=sabyInn(row?.["ИНН"]),name=label(row?.["Организация"]);
  const checked=observation(row,hint);
  need(checked&&hint.name===name&&checked.source_url===hint.source_url&&!hasExisting(row),"TARGET");
  const evidence=row.__evidence||{};
  for(const old of [evidence.saby,evidence.saby_navigation_hint]){
    if(old?.inn!==inn)continue;
    const url=safeSabyNavigationUrl(old.source_url);
    need((!url||cardId(url)===cardId(checked.source_url))&&(!old.kpp||old.kpp===checked.kpp),"TARGET_CONFLICT");
  }
  const copy=structuredClone(row);
  need(rememberSabyNavigationHint(copy,{identity:{inn,name,kpp:checked.kpp,verified:true},
    source_url:checked.source_url,collected_at:checked.verified_at}),"HINT");
  return copy;
}
export function createSabyHistoricalNavigationIndex(){
  const rows=new Map();let sources=0;
  return {
    addResult(result){
      need(sheets.every(s=>Array.isArray(result?.[s]))&&sources<12,"SOURCE");
      sources++;
      for(const sheet of sheets)for(const row of result[sheet]){
        for(const candidate of historicalCandidates(row)){
          const old=rows.get(candidate.inn);
          if(!old){need(rows.size<50000,"OWNER_LIMIT");rows.set(candidate.inn,{candidate,conflict:false});}
          else if(!old.conflict){
            if(!compatible(old.candidate,candidate))old.conflict=true;
            else if(Date.parse(candidate.verified_at)>Date.parse(old.candidate.verified_at))old.candidate=candidate;
          }
        }
      }
    },
    plan(selected){
      const hints=[],summary={sources,owners_indexed:rows.size,conflicting_source_owners:[...rows.values()].filter(x=>x.conflict).length,
        target_owners:selected.length,existing_hints:0,reusable:0,blocked:0};
      for(const {row} of selected){
        if(hasExisting(row)){summary.existing_hints++;continue;}
        const source=rows.get(sabyInn(row["ИНН"]));
        if(!source)continue;
        if(source.conflict||nameKey(source.candidate.name)!==nameKey(row["Организация"])){summary.blocked++;continue;}
        const hint={...source.candidate,name:label(row["Организация"])};
        try{withSabyHistoricalNavigationHint(row,hint);}
        catch{summary.blocked++;continue;}
        hints.push(hint);summary.reusable++;
      }
      return {version:1,scope:"historical_navigation_only",summary,hints};
    }
  };
}
export function validateSabyHistoricalNavigationPlan(plan,selected){
  need(plan?.version===1&&plan.scope==="historical_navigation_only"&&Array.isArray(plan.hints)&&
    plan.hints.length<=selected.length&&new Set(plan.hints.map(x=>x.inn)).size===plan.hints.length&&
    plan.summary?.target_owners===selected.length&&plan.summary.reusable===plan.hints.length&&
    Number.isInteger(plan.summary.sources)&&plan.summary.sources>=1&&plan.summary.sources<=12,"PLAN");
  const byInn=new Map(selected.map(e=>[sabyInn(e.row["ИНН"]),e.row]));
  for(const h of plan.hints){need(byInn.has(h.inn),"PLAN_OWNER");withSabyHistoricalNavigationHint(byInn.get(h.inn),h);}
  return plan;
}
