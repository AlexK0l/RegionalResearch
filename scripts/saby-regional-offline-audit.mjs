#!/usr/bin/env node
// Run from the deployed application's working directory with its env
// file, but import the candidate code from an isolated Git archive.
// Only read-only SQLite handles and immutable local receipt readers.
import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {sabyRegistryRuntimeConfig} from "../src/sabyCompanyRegistryRuntime.js";
import {openSabyCompanyRegistry} from "../src/sabyCompanyRegistry.js";
import {sabyRegistryBulkPolicy} from "../src/sabyCompanyRegistryBulk.js";
import {createSabyRegistryReceiptReplay} from "../src/sabyCompanyRegistryReplay.js";
import {readSabyStage12LocalReceipts} from "../src/sabyStage12ExportStore.js";
import {projectSabyOfflineRegion} from "../src/sabyOfflineRegionalProjection.js";
import {auditSabyRegistryOptimization} from "../src/sabyCompanyRegistryOptimizationAudit.js";
const need=(v,c)=>{if(!v)throw Error("SABY_OFFLINE_AUDIT_"+c);};
const hash=x=>createHash("sha256").update(x).digest("hex");
const out=(kind,value)=>console.log(kind+" "+JSON.stringify(value));
const uuid=x=>/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x||"");
const [region,expected,...extra]=process.argv.slice(2);
need(typeof region==="string"&&region.trim()&&region.length<=200&&uuid(expected)&&!extra.length,"ARGUMENTS");
const env=process.env,dbPath=path.resolve(env.CHECKPOINT_DB_PATH||"data/checkpoints.sqlite"),
  dir=path.resolve(env.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports");
function checkpoint(){
  const db=new DatabaseSync(dbPath,{readOnly:true});
  try{
    db.exec("PRAGMA query_only=ON;PRAGMA busy_timeout=5000;PRAGMA cache_size=-8192;");
    for(const table of ["queued_research_jobs","memory_paused_jobs"])
      need(db.prepare("SELECT count(*) n FROM "+table).get().n===0,"QUEUE");
    const x=db.prepare("SELECT id,region,phase,status,payload,updated_at FROM research_checkpoints WHERE region=? AND phase='saby' AND status='resumable' ORDER BY updated_at DESC,id DESC LIMIT 1").get(region);
    need(x?.id===expected&&Buffer.byteLength(x.payload)<=64*1024*1024,"LATEST_CHECKPOINT");
    const p=JSON.parse(x.payload),state=p.saby_pass_state;
    need(state?.strategy==="full_card_v3"&&uuid(state.xlsx_pipeline_id)&&Array.isArray(state.planned_inns)&&
      Array.isArray(state.attempted)&&Array.isArray(p.final_result?.direct_buyers),"CURSOR");
    return {result:p.final_result,cursor:state,stamp:{id:x.id,updated_at:x.updated_at,sha256:hash(x.payload)}};
  }finally{db.close();}
}
async function absent(file){
  try{await fs.lstat(file);return false;}catch(e){if(e.code==="ENOENT")return true;throw e;}
}
async function main(){
  const cfg=sabyRegistryRuntimeConfig(env);
  need(cfg&&env.SABY_LOGIN,"REGISTRY_CONFIG");
  const lock=path.join(dir,hash(env.SABY_LOGIN.trim().toLowerCase()),"account.lock");
  need(await absent(lock),"ACCOUNT_BUSY");
  const initial=checkpoint(),now=Date.now();
  const registry=openSabyCompanyRegistry({...cfg,readOnly:true});
  const db=new DatabaseSync(cfg.filename,{readOnly:true});
  let reader=null;
  try{
    db.exec("PRAGMA query_only=ON;PRAGMA busy_timeout=5000;PRAGMA cache_size=-8192;");
    const query=db.prepare("SELECT DISTINCT p.projection,s.kind,s.scope,s.observed_at FROM observations o JOIN sources s ON s.id=o.source_id JOIN payloads p ON p.hash=o.payload_hash WHERE o.inn=? AND s.account=? ORDER BY s.kind,s.observed_at LIMIT 501");
    function candidateRows(inn){
      const data=query.all(inn,cfg.account);
      if(data.length>500)return [{name:"",kpp:"",ogrn:"",history_limit:true}];
      const groups=new Map();
      for(const x of data){
        need(Buffer.byteLength(x.projection)<=8*1024*1024,"PROJECTION_SIZE");
        const p=JSON.parse(x.projection);
        need(p.inn===inn&&typeof p.name==="string"&&typeof p.kpp==="string"&&typeof p.ogrn==="string","PROJECTION_OWNER");
        const key=JSON.stringify([p.name,p.kpp,p.ogrn]);
        if(!groups.has(key))groups.set(key,{name:p.name,kpp:p.kpp,ogrn:p.ogrn,source_kinds:new Set(),
          scopes:new Set(),observations:0,latest:null,phones:0,emails:0,staff_observed:false,fleet_states:new Set(),native_route:false});
        const g=groups.get(key);
        g.source_kinds.add(x.kind);g.scopes.add(x.scope);g.observations++;
        if(x.observed_at&&(!g.latest||x.observed_at>g.latest))g.latest=x.observed_at;
        g.phones=Math.max(g.phones,Array.isArray(p.phones)?p.phones.length:0);
        g.emails=Math.max(g.emails,Array.isArray(p.emails)?p.emails.length:0);
        g.staff_observed||=Number.isSafeInteger(p.employees);
        if(p.fleet_status)g.fleet_states.add(p.fleet_status);
        g.native_route||=Boolean(x.kind!=="bulk"&&p.route&&p.verified_at);
      }
      return [...groups.values()].slice(0,40).map(g=>({...g,source_kinds:[...g.source_kinds],scopes:[...g.scopes],
        fleet_states:[...g.fleet_states],group_limit:groups.size>40}));
    }
    const startRegistry=registry.summary();
    out("SABY_OFFLINE_CHECKPOINT",{...initial.stamp,region,sweep_id:initial.cursor.xlsx_pipeline_id,
      planned:initial.cursor.planned_inns.length,attempted:initial.cursor.attempted.length,phase_index:initial.cursor.phase_index,
      registry:startRegistry});
    const local=await readSabyStage12LocalReceipts({directory:dir,account:env.SABY_LOGIN,sweepId:initial.cursor.xlsx_pipeline_id});
    need(local,"LOCAL_LEDGER");
    const policy=sabyRegistryBulkPolicy(env);
    // This reader is read-only. It gets the same complete regional claim
    // map as the projection (assigned lazily at first plan below).
    // For current historical candidates it also requires original exact
    // immutable receipt evidence. No age policy is invented here.
    const receiptFactory=opts=>createSabyRegistryReceiptReplay(opts);
    // Run production cursor projection separately: an exhausted cursor
    // must not be confused with full factual coverage.
    out("SABY_OFFLINE_PENDING_CURSOR",auditSabyRegistryOptimization(registry,initial.result,initial.cursor,{policy,now}));
    // The full unresolved-region projection creates its own global
    // phone tracker. Give the historical reader that very map.
    const p=await projectSabyOfflineRegion({original:initial.result,cursor:initial.cursor,registry,local,
      receiptReaderFactory:owners=>{
        reader=receiptFactory({env,sweepId:initial.cursor.xlsx_pipeline_id,now,phoneOwners:owners});
        return reader;
      },bulkPolicy:policy,candidateRows,now});
    const {rows,...summary}=p;
    for(const row of rows)out("SABY_OFFLINE_OWNER",row);
    out("SABY_OFFLINE_REGIONAL_PROJECTION",summary);
    need(JSON.stringify(startRegistry)===JSON.stringify(registry.summary()),"REGISTRY_CHANGED");
    need(await absent(lock),"ACCOUNT_BECAME_BUSY");
    const last=checkpoint();
    need(JSON.stringify(last.stamp)===JSON.stringify(initial.stamp),"CHECKPOINT_CHANGED");
    out("SABY_OFFLINE_AUDIT_COMPLETE",{checkpoint_unchanged:true,registry_counts_unchanged:true,receipt_writes:0,
      registry_writes:0,crm_writes:0,browser_visits:0,new_saves:0,openai_requests:0,diagnostic_rows:rows.length});
  }finally{reader?.close();db.close();registry.close();}
}
main().catch(e=>{console.error(/^SABY_[A-Z0-9_]+$/.test(e?.message||"")?e.message:"SABY_OFFLINE_AUDIT_FAILED");process.exitCode=2;});
