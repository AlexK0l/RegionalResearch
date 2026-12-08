// Operator-controlled imports. No browser, paid request, or CRM mutation.
import fs from "node:fs";
import path from "node:path";
import {DatabaseSync} from "node:sqlite";
import {parseSabyBulkCompanyWorkbook} from "../src/sabyBulkCompanyWorkbook.js";
import {readSabyBulkJsonEnvelope} from "../src/sabyBulkCompanyJson.js";
import {bootstrapSabyRegistryReceipts} from "../src/sabyCompanyRegistryReceipts.js";
import {sabyRegistryBulkPolicy} from "../src/sabyCompanyRegistryBulk.js";
import {auditSabyRegistryOptimization} from "../src/sabyCompanyRegistryOptimizationAudit.js";
import {openSabyCompanyRegistry,sabyRegistryAccount,sabyRegistryDigest,sabyRegistryPath,
  projectSabyRegistryCheckpointRow,auditSabyRegistryCoverage} from "../src/sabyCompanyRegistry.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_REGISTRY_CLI_"+c);};
const [cmd,...args]=process.argv.slice(2);
const opts={};
need(args.length%2===0,"ARGUMENTS");
for(let i=0;i<args.length;i+=2){
  // SHA256 options contain digits; the command-specific allowlist below
  // still rejects unknown flags and the shared parser rejects duplicates.
  need(/^--[a-z][a-z0-9-]*$/.test(args[i])&&!Object.hasOwn(opts,args[i]),"ARGUMENT");
  opts[args[i]]=args[i+1];
}
const allow=keys=>need(Object.keys(opts).every(k=>keys.includes(k)),"UNKNOWN_ARGUMENT");
const account=sabyRegistryAccount(process.env.SABY_LOGIN);
const filename=sabyRegistryPath(),checkpointPath=path.resolve(process.env.CHECKPOINT_DB_PATH||"data/checkpoints.sqlite");
need(filename!==checkpointPath&&(!fs.existsSync(filename)||!fs.existsSync(checkpointPath)||
  fs.realpathSync(filename)!==fs.realpathSync(checkpointPath)),"SEPARATE_DB");
const out=x=>console.log(JSON.stringify(x));
let registry,source;
try{
  if(cmd==="import-bulk"){
    allow(["--file","--region","--scope","--observed-at","--expected-count","--expected-sha256"]);
    need(opts["--file"]&&opts["--region"]&&["all","fleet_any"].includes(opts["--scope"]),"BULK_ARGS");
    const file=path.resolve(opts["--file"]),stat=fs.statSync(file);
    need(stat.isFile()&&stat.size>0&&stat.size<=32*1024*1024,"FILE");
    const parsed=parseSabyBulkCompanyWorkbook(fs.readFileSync(file),{fleetFiltered:opts["--scope"]==="fleet_any"});
    if(opts["--expected-count"]!==undefined)need(/^\d+$/.test(opts["--expected-count"])&&
      Number(opts["--expected-count"])===parsed.rows.length,"EXPECTED_COUNT");
    if(opts["--expected-sha256"]!==undefined)need(opts["--expected-sha256"]===parsed.digest,"EXPECTED_HASH");
    registry=openSabyCompanyRegistry({filename,account});
    out({action:"import_bulk",...registry.importSource({kind:"bulk",scope:opts["--scope"],region:opts["--region"],
      sourceRef:path.basename(file),digest:parsed.digest,observedAt:opts["--observed-at"]??null,rows:parsed.rows}),...registry.summary()});
  }else if(cmd==="import-json"){
    allow(["--file","--expected-sha256","--expected-plaintext-sha256","--expected-manifest"]);
    need(opts["--file"]&&opts["--expected-sha256"]&&opts["--expected-plaintext-sha256"]&&opts["--expected-manifest"],"JSON_ARGS");
    const file=path.resolve(opts["--file"]),stat=fs.statSync(file);
    need(stat.isFile()&&stat.size>0&&stat.size<=24*1024*1024,"FILE");
    const key=fs.readFileSync(0,"utf8").trim();
    const manifest=JSON.parse(opts["--expected-manifest"]);
    const imports=readSabyBulkJsonEnvelope(fs.readFileSync(file),key,{expectedSha256:opts["--expected-sha256"],
      expectedPlaintextSha256:opts["--expected-plaintext-sha256"],expectedSources:manifest});
    // Validate every row in both sources before creating/writing SQLite.
    registry=openSabyCompanyRegistry({filename,account});
    for(const source of imports){
      const r=registry.importSource(source);
      out({action:"import_json",scope:source.scope,expected_rows:source.rows.length,...r,...registry.summary()});
    }
  }else if(cmd==="bootstrap-receipts"){
    allow([]);
    registry=openSabyCompanyRegistry({filename,account});
    const result=await bootstrapSabyRegistryReceipts({registry,login:process.env.SABY_LOGIN,
      directory:path.resolve(process.env.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports")});
    out({action:"bootstrap_receipts",...result,registry:registry.summary(),receipt_writes:0});
  }else if(cmd==="bootstrap-checkpoints"){
    allow([]);
    registry=openSabyCompanyRegistry({filename,account});
    source=new DatabaseSync(checkpointPath,{readOnly:true});
    source.exec("PRAGMA query_only=ON; PRAGMA busy_timeout=5000; PRAGMA cache_size=-8192;");
    const sources=source.prepare("SELECT id,region,updated_at,length(CAST(payload AS BLOB)) bytes FROM research_checkpoints WHERE phase IN ('saby','priority','completed') ORDER BY updated_at,id LIMIT 1001").all();
    need(sources.length<=1000,"SOURCE_LIMIT");
    const get=source.prepare("SELECT payload FROM research_checkpoints WHERE id=? AND updated_at=?");
    const report={sources:sources.length,imported:0,duplicate_sources:0,skipped_oversize:0,skipped_changed:0,skipped_empty:0,skipped_conflicts:0,projected:0};
    for(const m of sources){
      if(m.bytes>64*1024*1024){report.skipped_oversize++;continue;}
      const raw=get.get(m.id,m.updated_at);if(!raw){report.skipped_changed++;continue;}
      const r=JSON.parse(raw.payload).final_result;
      if(!["direct_buyers","intermediaries","leasing"].every(k=>Array.isArray(r?.[k]))){report.skipped_empty++;continue;}
      const rows=["direct_buyers","intermediaries","leasing"].flatMap(k=>r[k]).map(projectSabyRegistryCheckpointRow).filter(Boolean);
      const count=new Map();for(const x of rows){const k=x.inn+":"+x.kpp;count.set(k,(count.get(k)||0)+1);}
      const unique=rows.filter(x=>count.get(x.inn+":"+x.kpp)===1);
      report.skipped_conflicts+=rows.length-unique.length;
      if(!unique.length){report.skipped_empty++;continue;}
      const digest=sabyRegistryDigest(JSON.stringify(unique));
      const inserted=registry.importSource({kind:"checkpoint",scope:"verified_saby",region:m.region,sourceRef:m.id,digest,
        // A checkpoint update time is NOT a fresh Saby observation.
        // Each stored owner carries its original verified_at.
        rows:unique});
      report.imported+=inserted.inserted;report.projected+=unique.length;report.duplicate_sources+=Number(inserted.already_imported);
    }
    out({action:"bootstrap_checkpoints",...report,registry:registry.summary(),checkpoint_writes:0});
  }else if(cmd==="audit-checkpoint"||cmd==="audit-optimization"){
    allow(["--id"]);need(/^[a-f0-9-]{36}$/.test(opts["--id"]||""),"CHECKPOINT_ID");
    registry=openSabyCompanyRegistry({filename,account,readOnly:true});
    source=new DatabaseSync(checkpointPath,{readOnly:true});
    source.exec("PRAGMA query_only=ON; PRAGMA busy_timeout=5000; PRAGMA cache_size=-8192;");
    const m=source.prepare("SELECT region,length(CAST(payload AS BLOB)) bytes FROM research_checkpoints WHERE id=?").get(opts["--id"]);
    need(m&&m.bytes<=64*1024*1024,"CHECKPOINT");
    const p=JSON.parse(source.prepare("SELECT payload FROM research_checkpoints WHERE id=?").get(opts["--id"]).payload);
    if(cmd==="audit-optimization"){
      const policy=sabyRegistryBulkPolicy(process.env);
      out({action:"audit_optimization",id:opts["--id"],region:m.region,
        bulk_enabled:Boolean(policy),...auditSabyRegistryOptimization(registry,p.final_result,p.saby_pass_state,{policy})});
    }else out({action:"audit_checkpoint",id:opts["--id"],region:m.region,
      all:auditSabyRegistryCoverage(registry,p.final_result),
      planned:Array.isArray(p.saby_pass_state?.planned_inns)?auditSabyRegistryCoverage(registry,p.final_result,{plannedInns:p.saby_pass_state.planned_inns}):null});
  }else if(cmd==="status"){
    allow([]);registry=openSabyCompanyRegistry({filename,account,readOnly:true});out(registry.summary());
  }else throw Error("SABY_REGISTRY_CLI_COMMAND");
}finally{source?.close();registry?.close();}
