// Optional navigation-only integration for live Stage12. The database
// is an independent accelerator, never an authority over the durable
// regional attempt cursor or a substitute for fresh UI owner proof.
import fs from "node:fs";
import path from "node:path";
import {openSabyCompanyRegistry,sabyRegistryPath,sabyRegistryAccount,sabyRegistryDigest,
  applySabyRegistryNavigation,projectSabyRegistryCheckpointRow} from "./sabyCompanyRegistry.js";
export function sabyRegistryRuntimeConfig(env){
  if(String(env.SABY_COMPANY_REGISTRY_ENABLED??"false").toLowerCase()!=="true")return null;
  const filename=sabyRegistryPath(env),checkpoint=path.resolve(env.CHECKPOINT_DB_PATH||
    (env.RENDER?"/tmp/regionalresearch/checkpoints.sqlite":"data/checkpoints.sqlite"));
  if(filename===checkpoint)throw Error("SABY_REGISTRY_SEPARATE_DB");
  return {filename,account:sabyRegistryAccount(env.SABY_LOGIN)};
}
export function lookupSabyRegistryNavigation(env,entries){
  const cfg=sabyRegistryRuntimeConfig(env);
  if(!cfg)return null;
  if(!fs.existsSync(cfg.filename))return {checked:entries.length,applied:0,conflicts:0,status:"not_initialized"};
  const registry=openSabyCompanyRegistry({...cfg,readOnly:true});
  try{return applySabyRegistryNavigation(registry,entries);}
  finally{registry.close();}
}
export function saveSabyRegistryRow(env,row,{sweepId,region=""}={}){
  const cfg=sabyRegistryRuntimeConfig(env);if(!cfg)return null;
  const projected=projectSabyRegistryCheckpointRow(row);if(!projected)return null;
  const registry=openSabyCompanyRegistry(cfg);
  try{
    // Never bump actual verification timestamps or rewrite historical
    // observations. Replays deduplicate even after a process restart.
    return registry.importSource({kind:"live_card",scope:"verified_saby",region,sourceRef:sweepId+":"+projected.inn,
      digest:sabyRegistryDigest(JSON.stringify(projected)),rows:[projected]});
  }finally{registry.close();}
}

// Same-sweep availability review uses only the absence of a *known
// positive* as a veto check. It never writes a negative fleet fact.
export function lookupSabyRegistryFleetRetryClear(env,entries){
  const cfg=sabyRegistryRuntimeConfig(env);
  if(!cfg||!fs.existsSync(cfg.filename))return new Set();
  const registry=openSabyCompanyRegistry({...cfg,readOnly:true}),clear=new Set();
  try{
    for(const {row} of entries){
      const inn=String(row["ИНН"]??"").trim();
      if(/^\d{10}$/.test(inn)&&!registry.hasPositiveFleet(inn))clear.add(inn);
    }
    return clear;
  }finally{registry.close();}
}
