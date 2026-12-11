#!/usr/bin/env node
// One native bounded export, then existing strict registry import and
// read-only gap projection. No checkpoint or production code changes.
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {DatabaseSync} from "node:sqlite";
import {withSabyBrowser} from "../src/sabyBrowser.js";
import {sabyProfileSessionReady} from "../src/sabyAuth.js";
import {openSabyCompanyRegistry} from "../src/sabyCompanyRegistry.js";
import {sabyRegistryRuntimeConfig} from "../src/sabyCompanyRegistryRuntime.js";
import {sabyRegistryBulkPolicy} from "../src/sabyCompanyRegistryBulk.js";
import {auditSabyRegistryOptimization} from "../src/sabyCompanyRegistryOptimizationAudit.js";
import {acquireCatalogBatch} from "../src/sabyBulkCatalogAcquisition.js";
import {CATALOG,prepareRegionalCatalogPilot,inspectCatalogSurfaces} from "../src/sabyBulkCatalogUi.js";
const region="Рязанская область",regionLabel="Рязанская обл";
const cycleId="fa909203-f44f-45e0-934f-7aa8b6cd3ba4",maxRows=2000;
const root="/opt/regionalresearch/data/saby-catalog-acquisition";
const need=(ok,c)=>{if(!ok)throw Error("SABY_CATALOG_PILOT_"+c);};
const emit=x=>console.log("CATALOG_PILOT_UI "+JSON.stringify(x));
function audit(cfg,policy){
  const db=new DatabaseSync("/opt/regionalresearch/data/checkpoints.sqlite",{readOnly:true});
  try{
    db.exec("PRAGMA query_only=ON;PRAGMA busy_timeout=5000;PRAGMA cache_size=-8192;");
    const m=db.prepare("SELECT region,phase,status,length(CAST(payload AS BLOB)) bytes FROM research_checkpoints WHERE id=?").get(cycleId);
    need(m?.region===region&&m.phase==="saby"&&m.status==="resumable"&&m.bytes<=64*1024*1024,"CHECKPOINT");
    const cp=JSON.parse(db.prepare("SELECT payload FROM research_checkpoints WHERE id=?").get(cycleId).payload),state=cp.saby_pass_state;
    need(state?.planned_inns?.length===413&&state.phase_index===1&&state.attempted.filter(x=>x.startsWith("full:")).length===413&&state.attempted.filter(x=>x.startsWith("retry:")).length===50,"CURSOR");
    const registry=openSabyCompanyRegistry({...cfg,readOnly:true});
    try{return auditSabyRegistryOptimization(registry,cp.final_result,state,{policy});}finally{registry.close();}
  }finally{db.close();}
}
function previous(cfg){
  const matches=[];
  for(const name of fs.readdirSync(root)){
    if(!/^[a-f0-9]{64}$/.test(name))continue;
    const dir=path.join(root,name),file=path.join(dir,"state.json");
    if(!fs.existsSync(file))continue;
    need(fs.realpathSync(dir)===dir&&fs.realpathSync(file)===file&&fs.lstatSync(file).isFile()&&fs.statSync(file).size<=16384,"LEDGER");
    const s=JSON.parse(fs.readFileSync(file,"utf8"));
    if(s.account===cfg.account&&s.cycleId===cycleId)matches.push(s);
  }
  need(matches.length<=1,"MULTIPLE_PILOT_BATCHES");
  return matches[0]??null;
}
async function main(){
  need(process.argv.includes("--one-export"),"EXPLICIT_EXPORT");
  const cfg=sabyRegistryRuntimeConfig(process.env),policy=sabyRegistryBulkPolicy(process.env);
  need(cfg?.filename==="/opt/regionalresearch/data/saby_companies.sqlite"&&policy&&fs.existsSync(cfg.filename),"REGISTRY");
  fs.mkdirSync(root,{mode:0o700,recursive:true});
  need(fs.realpathSync(root)===root&&fs.lstatSync(root).isDirectory(),"LEDGER_ROOT");
  const before=audit(cfg,policy);console.log("CATALOG_PILOT_BEFORE "+JSON.stringify(before));global.gc?.();
  const existing=previous(cfg);
  async function importBatch(prepared,allowNewExport){
    const registry=openSabyCompanyRegistry(cfg);
    try{return await acquireCatalogBatch({...prepared,cycleId,account:cfg.account,ledgerRoot:root,registry,allowNewExport,maxRows});}
    finally{registry.close();}
  }
  let result;
  if(existing){
    // Replay the exact existing reservation/workbook, never order again.
    result=await importBatch({batch:{region:existing.region,scope:existing.scope,filterDigest:existing.filterDigest,count:existing.count}},false);
  }else{
    need(!fs.existsSync(path.join(root,"pending-"+cfg.account+".json")),"ACCOUNT_PENDING");
    const profile=await fsp.mkdtemp(path.join(os.tmpdir(),"rr-saby-catalog-pilot-"));
    try{
      result=await withSabyBrowser(async({page})=>{
        await page.goto(CATALOG,{waitUntil:"domcontentloaded",timeout:45000});
        let ready=false;
        for(let i=0;i<20;i++){if(await sabyProfileSessionReady(page)){ready=true;break;}await page.waitForTimeout(500);}
        need(ready,"AUTH");
        let prepared;
        try{prepared=await prepareRegionalCatalogPilot(page,{region,regionLabel,maxRows,emit});}
        catch(e){await inspectCatalogSurfaces(page,"not_admitted",emit).catch(()=>{});throw e;}
        return importBatch(prepared,true);
      },{env:{...process.env,SABY_PROFILE_DIR:profile,SABY_REUSE_CATALOG_HISTORY_ENABLED:"false"},acceptDownloads:true});
    }finally{await fsp.rm(profile,{recursive:true,force:true});}
  }
  console.log("CATALOG_PILOT_RESULT "+JSON.stringify(result));global.gc?.();
  const after=audit(cfg,policy);console.log("CATALOG_PILOT_AFTER "+JSON.stringify(after));
  console.log("CATALOG_PILOT_EFFECT "+JSON.stringify({visits:before.after.visits-after.after.visits,searches:before.after.search_required-after.after.search_required,
    contacts:before.after.contacts-after.after.contacts,financials:before.after.financials-after.after.financials,fleet:before.after.trucks-after.after.trucks,checkpointWrites:0,openaiRequests:0}));
  need(after.after.trucks===before.after.trucks,"FLEET_CHANGED");
  if(!["imported","already_imported"].includes(result.status))process.exitCode=2;
}
main().catch(e=>{console.error(/^SABY_[A-Z0-9_]+$/.test(e?.message||"")?e.message:"CATALOG_PILOT_FAILED");process.exitCode=2;});
