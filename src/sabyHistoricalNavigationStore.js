// Read only bounded navigation projections from completed research.
// Do not deserialize entire regional checkpoints or import factual fields.
import fs from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {CHECKPOINT_DB_PATH,PIPELINE_VERSION} from "./checkpointStore.js";
import {createSabyHistoricalNavigationIndex,withSabyHistoricalNavigationHint} from "./sabyHistoricalNavigation.js";
import {sabyInn} from "./sabyEnrichment.js";
const sheets=["direct_buyers","intermediaries","leasing"];
const need=(ok,c)=>{if(!ok)throw Error("SABY_HISTORY_NAVIGATION_"+c);};
const empty=()=>({version:1,scope:"historical_navigation_only",summary:{sources:0,owners_indexed:0,
  conflicting_source_owners:0,target_owners:0,existing_hints:0,reusable:0,blocked:0},hints:[]});
export function loadSabyHistoricalNavigation({selected,region,dbPath=CHECKPOINT_DB_PATH,
  pipelineVersion=PIPELINE_VERSION,maxSources=12,maxSourceBytes=64*1024*1024,sameRegionOnly=false}={}){
  need(Array.isArray(selected)&&selected.length<=20000&&typeof region==="string"&&region.trim()&&
    Number.isSafeInteger(maxSources)&&maxSources>=1&&maxSources<=12&&Number.isSafeInteger(maxSourceBytes)&&
    maxSourceBytes>=1024&&maxSourceBytes<=64*1024*1024,"CONFIG");
  const targets=selected.filter(e=>/^\d{10}$/.test(sabyInn(e.row?.["ИНН"])||""));
  const ids=[...new Set(targets.map(e=>sabyInn(e.row["ИНН"])))];
  if(!ids.length||!fs.existsSync(dbPath)){
    const plan=empty();plan.summary.target_owners=targets.length;
    return {...plan,skipped_oversize:0};
  }
  const db=new DatabaseSync(dbPath,{readOnly:true});
  try{
    db.exec("PRAGMA query_only=ON; PRAGMA busy_timeout=1000; PRAGMA cache_size=-8192;");
    const metadata=db.prepare("SELECT id,length(CAST(payload AS BLOB)) AS bytes FROM (SELECT id,payload FROM research_checkpoints "+
      "WHERE mode='full' AND status='completed' AND phase='completed' AND pipeline_version=? "+
      (sameRegionOnly?"AND region=? ORDER BY updated_at DESC,id DESC ":"ORDER BY CASE WHEN region=? THEN 0 ELSE 1 END,updated_at DESC,id DESC ")+
      "LIMIT ?)").all(pipelineVersion,region.trim(),maxSources);
    const query=db.prepare([
      "SELECT CAST(json_extract(j.value,'$.\"ИНН\"') AS TEXT) AS inn,",
      "json_extract(j.value,'$.\"Организация\"') AS name,",
      "json_extract(j.value,'$.__evidence.saby.inn') AS source_inn,",
      "json_extract(j.value,'$.__evidence.saby.kpp') AS source_kpp,",
      "json_extract(j.value,'$.__evidence.saby.source_url') AS source_url,",
      "json_extract(j.value,'$.__evidence.saby.verified_at') AS source_at,",
      "json_type(j.value,'$.__evidence.saby.collection') AS source_collection,",
      "json_extract(j.value,'$.__evidence.saby_navigation_hint.inn') AS hint_inn,",
      "json_extract(j.value,'$.__evidence.saby_navigation_hint.name') AS hint_name,",
      "json_extract(j.value,'$.__evidence.saby_navigation_hint.kpp') AS hint_kpp,",
      "json_extract(j.value,'$.__evidence.saby_navigation_hint.source_url') AS hint_url,",
      "json_extract(j.value,'$.__evidence.saby_navigation_hint.verified_at') AS hint_at",
      "FROM research_checkpoints AS c JOIN json_each(c.payload,?) AS j",
      "WHERE c.id=? AND CAST(json_extract(j.value,'$.\"ИНН\"') AS TEXT) IN (SELECT value FROM json_each(?))"
    ].join(" "));
    const idx=createSabyHistoricalNavigationIndex(),serializedIds=JSON.stringify(ids);
    let oversize=0;
    for(const source of metadata){
      if(!Number.isSafeInteger(source.bytes)||source.bytes>maxSourceBytes){oversize++;continue;}
      const projected={direct_buyers:[],intermediaries:[],leasing:[]};
      let n=0;
      for(const sheet of sheets){
        for(const v of query.iterate("$.final_result."+sheet,source.id,serializedIds)){
          need(++n<=50000,"SOURCE_LIMIT");
          const evidence={};
          if(v.source_collection==="object")evidence.saby={inn:v.source_inn,kpp:v.source_kpp,
            source_url:v.source_url,verified_at:v.source_at,collection:{}};
          if(v.hint_inn)evidence.saby_navigation_hint={inn:v.hint_inn,name:v.hint_name,kpp:v.hint_kpp,
            source_url:v.hint_url,verified_at:v.hint_at};
          projected[sheet].push({"ИНН":v.inn,"Организация":v.name,__evidence:evidence});
        }
      }
      idx.addResult(projected);
    }
    return {...idx.plan(targets),skipped_oversize:oversize};
  }finally{db.close();}
}
export function applySabyHistoricalNavigationPlan(selected,plan){
  need(Array.isArray(selected)&&plan?.version===1&&plan.scope==="historical_navigation_only"&&Array.isArray(plan.hints)&&
    plan.hints.length<=selected.length&&new Set(plan.hints.map(h=>h.inn)).size===plan.hints.length,"PLAN");
  const rows=new Map(selected.map(e=>[sabyInn(e.row["ИНН"]),e.row]));
  const validated=plan.hints.map(h=>{
    const row=rows.get(h.inn);need(row,"TARGET");
    const copy=withSabyHistoricalNavigationHint(row,h);
    return {row,hint:copy.__evidence.saby_navigation_hint};
  });
  for(const {row,hint} of validated)row.__evidence={...row.__evidence,saby_navigation_hint:hint};
  return validated.length;
}
