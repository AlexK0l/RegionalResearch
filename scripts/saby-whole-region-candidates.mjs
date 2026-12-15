#!/usr/bin/env node
// Read-only enumeration of the same latest finalized sources as the
// server/UI. Never reset a cursor, call a provider or load all payloads
// into memory simultaneously. Run from the deployed app directory.
import {DatabaseSync} from "node:sqlite";
import path from "node:path";
import {createHash} from "node:crypto";
import {validateSabyOnlySource} from "../src/sabyOnlyContinuation.js";
import {sabyWholeRegionFreshSource,sabyWholeRegionBaseline} from "../src/sabyWholeRegionOwner.js";
const db=new DatabaseSync(path.resolve(process.env.CHECKPOINT_DB_PATH||"data/checkpoints.sqlite"),{readOnly:true});
const sha=s=>createHash("sha256").update(s).digest("hex");
try{
  db.exec("PRAGMA query_only=ON;PRAGMA busy_timeout=5000;PRAGMA cache_size=-8192;");
  for(const table of ["queued_research_jobs","memory_paused_jobs"])
    if(db.prepare("SELECT count(*) n FROM "+table).get().n!==0)throw Error("QUEUE_NOT_IDLE");
  const metadata=db.prepare("SELECT id,region,mode,status,phase,updated_at,length(CAST(payload AS BLOB)) AS bytes FROM research_checkpoints WHERE region=? AND mode=? ORDER BY updated_at DESC LIMIT 10");
  const load=db.prepare("SELECT payload FROM research_checkpoints WHERE id=?");
  const rows=[];
  for(const {region} of db.prepare("SELECT DISTINCT region FROM research_checkpoints WHERE mode IN ('full','saby') ORDER BY region").iterate()){
    const candidates=[...metadata.all(region,"full"),...metadata.all(region,"saby")].filter(c=>c.status!=="superseded"&&
      (["saby","completed"].includes(c.phase)||c.mode==="full"&&c.status==="resumable"&&c.phase==="priority"))
      .sort((a,b)=>Date.parse(b.updated_at)-Date.parse(a.updated_at));
    const meta=candidates[0];
    if(!meta)continue;
    let summary={region,checkpoint_id:meta.id,phase:meta.phase,updated_at:meta.updated_at};
    if(candidates[1]?.updated_at===meta.updated_at){rows.push({...summary,eligible_source:false,reason:"LATEST_TIE"});continue;}
    if(meta.bytes>64*1024*1024){rows.push({...summary,eligible_source:false,reason:"PAYLOAD_TOO_LARGE"});continue;}
    const raw=load.get(meta.id).payload,p=JSON.parse(raw);
    const checked=validateSabyOnlySource(p,{contactFirst:true,env:{...process.env,
      SABY_ALL_COMPANY_FLEETS_ENABLED:"true",SABY_ALL_VEHICLE_CATEGORIES_ENABLED:"true"}});
    if(!checked.ok){rows.push({...summary,eligible_source:false,reason:checked.code});continue;}
    const source=checked.checkpoint,b=sabyWholeRegionBaseline(source.final_result);
    const fresh=sabyWholeRegionFreshSource(source);
    rows.push({...summary,...b,prior_attempts:source.saby_pass_state?.attempted?.length??source.saby_stats?.totalAttempts??0,
      eligible_source:fresh&&b.unresolved>0,reason:fresh?"FRESH":"PREVIOUS_SABY_OR_CURSOR",
      ...(fresh&&b.unresolved>0?{checkpoint_sha256:sha(raw)}:{})});
  }
  const eligible=rows.filter(x=>x.eligible_source&&x.eligible>0)
    .sort((a,b)=>Number(a.prior_saby_evidence>0)-Number(b.prior_saby_evidence>0)||
      Math.abs(a.eligible-648)-Math.abs(b.eligible-648)||b.unresolved-a.unresolved||a.region.localeCompare(b.region,"ru"));
  console.log(JSON.stringify({version:1,read_only:true,provider_requests:0,candidates:rows,
    selected:eligible[0]??null,selection_rule:"prefer no prior Saby evidence, nearest 648 eligible, then most gaps"}));
}finally{db.close();}
