#!/usr/bin/env node
// Ops-only selector: metadata first, bounded exact payloads second.
// Preserve the UI's newest finalized source rule. A previously started
// Saby run is not eligible even if an older untouched parent exists.
import {DatabaseSync} from "node:sqlite";
import path from "node:path";
import {createHash} from "node:crypto";
const MAX_BYTES=64*1024*1024;
const sha=s=>createHash("sha256").update(s).digest("hex");
const progress=(stage,data={})=>console.error("CANDIDATE_SCAN "+JSON.stringify({stage,...data}));
const reject=(meta,reason)=>({...meta,eligible_source:false,reason});
const slim=m=>({region:m.region,checkpoint_id:m.id,phase:m.phase,updated_at:m.updated_at});
function finalized(c){
  return c.status!=="superseded"&&(["saby","completed"].includes(c.phase)||
    c.mode==="full"&&c.status==="resumable"&&c.phase==="priority");
}
async function scan(){
  const began=performance.now(),db=new DatabaseSync(path.resolve(process.env.CHECKPOINT_DB_PATH||"data/checkpoints.sqlite"),{readOnly:true});
  const counts={regions:0,latest_sources:0,metadata_rejected:0,payloads_read:0,
    payload_bytes:0,freshness_rejected:0,full_validations:0};
  try{
    db.exec("PRAGMA query_only=ON;PRAGMA busy_timeout=5000;PRAGMA cache_size=-8192;");
    for(const table of ["queued_research_jobs","memory_paused_jobs"])
      if(db.prepare("SELECT count(*) n FROM "+table).get().n!==0)throw Error("QUEUE_NOT_IDLE");
    // No length(payload), JSON extraction, or payload materialization in
    // this query. The original implementation did that for ten snapshots
    // per mode/region before it even knew which snapshot was relevant.
    const metadata=db.prepare("SELECT id,region,mode,status,phase,updated_at FROM research_checkpoints WHERE region=? AND mode=? ORDER BY updated_at DESC LIMIT 10");
    const regions=db.prepare("SELECT DISTINCT region FROM research_checkpoints WHERE mode IN ('full','saby') ORDER BY region").all();
    counts.regions=regions.length;
    progress("metadata_begin",{regions:counts.regions});
    const rows=[],pending=[];
    for(const {region} of regions){
      const candidates=[...metadata.all(region,"full"),...metadata.all(region,"saby")]
        .filter(finalized).sort((a,b)=>Date.parse(b.updated_at)-Date.parse(a.updated_at));
      const m=candidates[0];
      if(!m)continue;
      counts.latest_sources++;
      const summary=slim(m);
      if(candidates[1]?.updated_at===m.updated_at){
        counts.metadata_rejected++;rows.push(reject(summary,"LATEST_TIE"));continue;
      }
      if(m.mode!=="full"){
        counts.metadata_rejected++;rows.push(reject(summary,"PREVIOUS_SABY_OR_CURSOR"));continue;
      }
      pending.push(m);
    }
    progress("metadata_done",{...counts,pending:pending.length,elapsed_ms:Math.round(performance.now()-began)});
    // Load only a single latest full-study payload at a time. SQLite
    // checks the bound before transferring a large value to Node.
    const load=db.prepare("SELECT CASE WHEN length(CAST(payload AS BLOB))<=? THEN payload ELSE NULL END AS payload FROM research_checkpoints WHERE id=?");
    let owner=null,validator=null;
    async function inspect(m){
      const summary=slim(m),row=load.get(MAX_BYTES,m.id);
      if(!row)throw Error("CANDIDATE_DISAPPEARED");
      if(row.payload==null)return reject(summary,"PAYLOAD_TOO_LARGE");
      const raw=row.payload;counts.payloads_read++;counts.payload_bytes+=Buffer.byteLength(raw);
      let p;
      try{p=JSON.parse(raw);}catch{return reject(summary,"CHECKPOINT_INVALID_JSON");}
      if(!p||p.region!==m.region||p.phase!==m.phase)return reject(summary,"METADATA_PAYLOAD_MISMATCH");
      // Cheap top-level rejection before loading the continuation module
      // or deep-copying a full research. For a priority snapshot, the
      // existing exact offline recovery still has the final say.
      if(!owner)owner=await import("../src/sabyWholeRegionOwner.js");
      const freshProbe=p.phase==="priority"?{...p,phase:"completed"}:p;
      if(!owner.sabyWholeRegionFreshSource(freshProbe)){
        counts.freshness_rejected++;return reject(summary,"PREVIOUS_SABY_OR_CURSOR");
      }
      if(!validator)validator=await import("../src/sabyOnlyContinuation.js");
      counts.full_validations++;
      const checked=validator.validateSabyOnlySource(p,{contactFirst:true,env:process.env});
      if(!checked.ok)return reject(summary,checked.code);
      const source=checked.checkpoint;
      if(!owner.sabyWholeRegionFreshSource(source)){
        counts.freshness_rejected++;return reject(summary,"PREVIOUS_SABY_OR_CURSOR");
      }
      const b=owner.sabyWholeRegionBaseline(source.final_result);
      return {...summary,...b,prior_attempts:0,eligible_source:b.eligible>0&&b.unresolved>0,reason:"FRESH",
        ...(b.eligible>0&&b.unresolved>0?{checkpoint_sha256:sha(raw)}:{})};
    }
    for(const m of pending){
      const start=performance.now();
      progress("inspect_begin",{region:m.region,checkpoint_id:m.id});
      const result=await inspect(m);rows.push(result);
      progress("inspect_done",{region:m.region,eligible_source:result.eligible_source,reason:result.reason,
        elapsed_ms:Math.round(performance.now()-start)});
      // The reference to the full payload is gone after inspect().
      // Reclaim only when there is material heap pressure.
      if(process.memoryUsage().heapUsed>256*1024*1024&&typeof global.gc==="function")global.gc();
    }
    const eligible=rows.filter(x=>x.eligible_source&&x.eligible>0)
      .sort((a,b)=>Number(a.prior_saby_evidence>0)-Number(b.prior_saby_evidence>0)||
        Math.abs(a.eligible-648)-Math.abs(b.eligible-648)||b.unresolved-a.unresolved||a.region.localeCompare(b.region,"ru"));
    return {version:1,read_only:true,provider_requests:0,candidates:rows,selected:eligible[0]??null,
      selection_rule:"prefer no prior Saby evidence, nearest 648 eligible, then most gaps",
      scan:{...counts,elapsed_ms:Math.round(performance.now()-began)}};
  }finally{db.close();}
}
try{
  const result=await scan();
  // Explicitly terminate after flushing the sole JSON result. Imported
  // modules' timers/handles cannot keep the read-only subprocess alive.
  await new Promise((resolve,reject)=>process.stdout.write(JSON.stringify(result)+"\n",err=>err?reject(err):resolve()));
  process.exit(0);
}catch(error){
  const code=/^[A-Z][A-Z0-9_]{2,100}$/.test(error?.message||"")?error.message:String(error?.code||error?.name||"UNKNOWN");
  console.error("CANDIDATE_SCAN_FAILED "+code);
  process.exit(2);
}
