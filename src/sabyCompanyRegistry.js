// Persistent, account-scoped, additive Saby registry. Sources are
// immutable observations; the registry never overwrites a checkpoint,
// modifies an export receipt, or declares absence from list nonmembership.
import fs from "node:fs";
import path from "node:path";
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
import {verifiedInnChecksum} from "./sabyMissingInnRecovery.js";
import {sameRegisteredName} from "./sabyIndependentNameBridge.js";
import {safeSabyNavigationUrl,storedSabyNavigationHint,rememberSabyNavigationHint} from "./sabyVisitPolicy.js";
import {sabyInn,sabyStoredSectionCoverage,sabyStoredVehicleFleet,sabyStoredVehicleWorkbook,sabyStoredVehiclePartial,sabyFinancialGaps} from "./sabyEnrichment.js";
import {validSabyFinancialEvidence} from "./sabyFinancials.js";
import {parsePhoneEntries} from "./phoneExport.js";
import {normalizeEmail,companyEmailCell} from "./emailContact.js";
import {normalizeSabyBulkRow,bulkContacts} from "./sabyBulkCompanyWorkbook.js";
import {importRegionalBulkRows,regionalImportInfo} from "./sabyRegionalBulkImport.js";
import {sabyOfficialBulkOwner} from "./sabyOfficialBulkOwner.js";
import {sabyAnchoredHeadNames} from "./sabyOfficialHeadMatch.js";

const need=(ok,c)=>{if(!ok)throw Error("SABY_REGISTRY_"+c);};
const label=x=>String(x??"").trim(),unique=x=>[...new Set(x)];
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const date=x=>typeof x==="string"&&Number.isFinite(Date.parse(x));
const canonicalDate=x=>date(x)?new Date(x).toISOString():null;
const nonnegative=x=>Number.isSafeInteger(x)&&x>=0;
const cardId=x=>new URL(x).searchParams.get("id").toLowerCase();
const stages=["direct_buyers","intermediaries","leasing"];
const statusSet=new Set(["unknown","filter_positive","reported_positive","verified_positive","verified_zero","partial_positive"]);
export const sabyRegistryDigest=x=>createHash("sha256").update(x).digest("hex");
export const sabyRegistryAccount=login=>{
  need(typeof login==="string"&&login.trim(),"ACCOUNT");
  return sabyRegistryDigest(login.trim().toLowerCase());
};
export function sabyRegistryPath(env=process.env){return path.resolve(env.SABY_COMPANY_REGISTRY_PATH||"data/saby_companies.sqlite");}

function validRoute(row,inn,kpp){
  if(inn.length===10?!/^\d{9}$/.test(kpp):inn.length!==12||kpp!=="")return null;
  const old=row.__evidence?.saby,hint=row.__evidence?.saby_navigation_hint;
  const candidates=[];
  if(sabyStoredSectionCoverage(row).trusted&&label(old.kpp)===kpp&&date(old.verified_at)){
    const u=safeSabyNavigationUrl(old.source_url);
    if(u)candidates.push({route:u,verified_at:canonicalDate(old.verified_at)});
  }
  const hinted=hint?.inn===inn&&hint.name===label(row["Организация"])&&
    label(hint.kpp)===kpp&&date(hint.verified_at)?safeSabyNavigationUrl(hint.source_url):null;
  if(hinted)candidates.push({route:hinted,verified_at:canonicalDate(hint.verified_at)});
  if(unique(candidates.map(x=>cardId(x.route))).length!==1)return null;
  return candidates.sort((a,b)=>b.verified_at.localeCompare(a.verified_at))[0];
}
export function projectSabyRegistryCheckpointRow(row){
  const inn=sabyInn(row?.["ИНН"]),name=label(row?.["Организация"]);
  if(!verifiedInnChecksum(inn)||!name||name.length>1000)return null;
  const old=row.__evidence?.saby,hint=row.__evidence?.saby_navigation_hint;
  const explicit=label(row["КПП"]),prior=[old?.inn===inn?label(old.kpp):"",hint?.inn===inn?label(hint.kpp):""].filter(Boolean);
  if(unique([explicit,...prior].filter(Boolean)).length>1)return null;
  const kpp=explicit||prior[0]||"";
  if(inn.length===10?!/^\d{9}$/.test(kpp):kpp!=="")return null;
  const route=validRoute(row,inn,kpp);
  // Only previously accepted Saby-scoped sections, never guessed
  // research fields, become Saby observations. Missing-section reviews
  // may still contribute a positively verified route.
  const trusted=Boolean(route&&sabyStoredSectionCoverage(row).trusted&&label(old.kpp)===kpp&&
    safeSabyNavigationUrl(old.source_url)&&cardId(route.route)===cardId(safeSabyNavigationUrl(old.source_url)));
  if(!route)return null;
  const contacts=trusted&&sabyStoredSectionCoverage(row).contacts;
  const phones=contacts?unique((old.phones||[]).flatMap(x=>parsePhoneEntries(x).map(p=>p.phone))):[];
  const emails=contacts?unique((old.emails||[]).map(normalizeEmail).filter(Boolean)):[];
  const f=trusted?validSabyFinancialEvidence(old.financials):null;
  const whole=trusted?sabyStoredVehicleFleet(row):null,wb=trusted?sabyStoredVehicleWorkbook(row):null,
    partial=trusted?sabyStoredVehiclePartial(row):null;
  let fleet_status="unknown",fleet_count=null;
  if(whole){fleet_count=whole.count;fleet_status=whole.count>0?"verified_positive":"verified_zero";}
  else if(wb){fleet_count=wb.count;fleet_status="reported_positive";}
  else if(partial?.announced_count>0){fleet_count=partial.announced_count;fleet_status="partial_positive";}
  const ogrn=label(row["ОГРН"]);
  return {inn,kpp,name,ogrn:(inn.length===10?/^\d{13}$/:/^\d{15}$/).test(ogrn)?ogrn:"",
    phones,emails,employees:f?.employees??null,revenue_rub:f?.revenue_rub??null,revenue_year:f?.revenue_year??null,
    fleet_status,fleet_count,...route,
    raw:{collection:trusted?old.collection:null,data_verified_at:trusted?canonicalDate(old.verified_at):null,
      // Preserve source models, years, categories and report hash as
      // previously accepted. These remain historical observations.
      ...(whole?{vehicle_fleet:whole}:{}),...(wb?{workbook_fleet:wb}:{}),
      ...(partial?{vehicle_fleet_partial:partial}:{}),
      ...(trusted&&old.workbook_import?{workbook_import:old.workbook_import}:{}),
      ...(f?{financials:f}:{})}};
}
function validateRow(r,kind,scope){
  need(r&&verifiedInnChecksum(r.inn)&&typeof r.name==="string"&&r.name.trim()&&r.name.length<=1000&&
    typeof r.kpp==="string"&&(r.inn.length===10?/^\d{9}$/.test(r.kpp):r.kpp==="")&&
    typeof r.ogrn==="string"&&(!r.ogrn||(r.inn.length===10?/^\d{13}$/:/^\d{15}$/).test(r.ogrn))&&
    r.raw&&typeof r.raw==="object"&&!Array.isArray(r.raw),"ROW");
  need(Array.isArray(r.phones)&&r.phones.length<=2000&&unique(r.phones).length===r.phones.length&&
    r.phones.every(p=>parsePhoneEntries(p).some(x=>x.phone===p))&&
    Array.isArray(r.emails)&&r.emails.length<=2000&&unique(r.emails).length===r.emails.length&&
    r.emails.every(e=>normalizeEmail(e)===e&&e),"CONTACTS");
  need([r.employees,r.revenue_rub].every(v=>v===null||nonnegative(v))&&
    (r.revenue_year===null||Number.isInteger(r.revenue_year)&&r.revenue_year>=1900&&r.revenue_year<=new Date().getUTCFullYear())&&
    statusSet.has(r.fleet_status)&&
    (r.fleet_count===null||nonnegative(r.fleet_count)),"FIELDS");
  if(kind==="bulk"){
    need(r.route===null&&r.verified_at===null&&r.revenue_year===null&&r.fleet_count===null&&
      r.fleet_status===(scope==="fleet_any"?"filter_positive":"unknown"),"BULK_PROOF");
  }else{
    need((kind!=="receipt"||r.inn.length===10)&&safeSabyNavigationUrl(r.route)===r.route&&date(r.verified_at)&&
      r.fleet_status!=="filter_positive"&&
      (r.fleet_status==="unknown"?r.fleet_count===null:r.fleet_status==="verified_zero"?r.fleet_count===0:r.fleet_count>0),"OWNER_PROOF");
  }
  const json=JSON.stringify(r);
  need(Buffer.byteLength(json)<=8*1024*1024,"ROW_LIMIT");
  return json;
}
export function openSabyCompanyRegistry({filename,account,readOnly=false}={}){
  need(path.isAbsolute(filename||"")&&hex(account),"CONFIG");
  if(!fs.existsSync(filename)){
    need(!readOnly,"NOT_FOUND");
    fs.mkdirSync(path.dirname(filename),{recursive:true,mode:0o700});
    try{fs.closeSync(fs.openSync(filename,"wx",0o600));}catch(e){if(e.code!=="EEXIST")throw e;}
  }
  need(fs.lstatSync(filename).isFile()&&fs.realpathSync(filename)===filename,"PATH");
  const db=new DatabaseSync(filename,{readOnly});
  try{
    db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA cache_size=-8192;");
    const v=db.prepare("PRAGMA user_version").get().user_version;
    if(v===0&&!readOnly){
      // An existing foreign database is never migrated or commandeered.
      need(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").get().n===0,"FOREIGN_DB");
      db.exec("BEGIN IMMEDIATE");
      try{
        db.exec("CREATE TABLE sources (id TEXT PRIMARY KEY,account TEXT NOT NULL,kind TEXT NOT NULL,scope TEXT NOT NULL,region TEXT NOT NULL,source_ref TEXT NOT NULL,digest TEXT NOT NULL,observed_at TEXT,imported_at TEXT NOT NULL,row_count INTEGER NOT NULL,UNIQUE(account,kind,source_ref,digest)) STRICT;"+
          // Identical per-owner projections across old regional snapshots
          // share one body. Detailed historical vehicle arrays are never
          // loaded by the normal indexed route/field lookup.
          "CREATE TABLE payloads (hash TEXT PRIMARY KEY,body TEXT NOT NULL,projection TEXT NOT NULL) STRICT;"+
          "CREATE TABLE observations (source_id TEXT NOT NULL REFERENCES sources(id),ordinal INTEGER NOT NULL,inn TEXT NOT NULL,kpp TEXT NOT NULL,payload_hash TEXT NOT NULL REFERENCES payloads(hash),PRIMARY KEY(source_id,ordinal)) STRICT;"+
          "CREATE INDEX observation_inn ON observations(inn,source_id,payload_hash);"+
          "CREATE TABLE phone_claims (account TEXT NOT NULL,inn TEXT NOT NULL,phone TEXT NOT NULL,PRIMARY KEY(account,phone,inn)) STRICT;"+
          "PRAGMA application_id=1381126983; PRAGMA user_version=1;");
        db.exec("COMMIT");
      }catch(e){db.exec("ROLLBACK");throw e;}
    }
    need(db.prepare("PRAGMA user_version").get().user_version===1&&db.prepare("PRAGMA application_id").get().application_id===1381126983,"SCHEMA");
    if(readOnly)db.exec("PRAGMA query_only=ON");
    const importSource=({kind,scope,region="",sourceRef,digest,observedAt=null,rows}={})=>{
      need(!readOnly&&["bulk","checkpoint","live_card","receipt"].includes(kind)&&
        (kind==="bulk"?["all","fleet_any"].includes(scope):scope==="verified_saby")&&
        typeof sourceRef==="string"&&sourceRef.length>0&&sourceRef.length<=512&&
        typeof region==="string"&&region.length<=200&&hex(digest)&&
        (observedAt===null||date(observedAt))&&Array.isArray(rows)&&
        rows.length>0&&rows.length<=(kind==="bulk"?10000:20000),"SOURCE");
      const at=canonicalDate(observedAt);
      // Bulk source IDs use the actual workbook bytes, not its filename.
      // Renaming it or rerunning the import cannot duplicate or relabel it.
      const ref=kind==="bulk"?digest:sourceRef;
      const id=sabyRegistryDigest(JSON.stringify([account,kind,ref,digest]));
      const seen=new Set(),encoded=rows.map(r=>{
        const key=r.inn+":"+r.kpp;need(!seen.has(key),"DUPLICATE_OWNER");seen.add(key);
        return validateRow(r,kind,scope);
      });
      db.exec("BEGIN IMMEDIATE");
      try{
        const prior=db.prepare("SELECT * FROM sources WHERE id=?").get(id);
        if(prior){
          need(prior.scope===scope&&prior.region===region&&prior.observed_at===at&&prior.row_count===rows.length,"SOURCE_METADATA_CONFLICT");
          db.exec("COMMIT");return {id,inserted:0,already_imported:true};
        }
        // Keep disk headroom for the existing regional DB and its
        // WAL/journal. Reject a new source atomically before allocating
        // its payloads; a completed import remains available for retry.
        const stat=fs.statfsSync(path.dirname(filename));
        const estimated=encoded.reduce((n,x)=>n+Buffer.byteLength(x),0)*4+16*1024*1024;
        need(Number.isFinite(stat.bavail*stat.bsize)&&stat.bavail*stat.bsize>512*1024*1024+estimated,"DISK_RESERVE");
        db.prepare("INSERT INTO sources VALUES (?,?,?,?,?,?,?,?,?,?)").run(
          id,account,kind,scope,region,ref,digest,at,new Date().toISOString(),rows.length);
        const body=db.prepare("INSERT INTO payloads VALUES (?,?,?) ON CONFLICT(hash) DO NOTHING");
        const insert=db.prepare("INSERT INTO observations VALUES (?,?,?,?,?)");
        const claim=db.prepare("INSERT INTO phone_claims VALUES (?,?,?) ON CONFLICT DO NOTHING");
        for(let i=0;i<rows.length;i++){
          const r=rows[i],hash=sabyRegistryDigest(encoded[i]),{raw,...projection}=r;
          body.run(hash,encoded[i],JSON.stringify(projection));insert.run(id,i,r.inn,r.kpp,hash);
          for(const p of r.phones)claim.run(account,r.inn,p);
        }
        db.exec("COMMIT");return {id,inserted:rows.length,already_imported:false};
      }catch(e){db.exec("ROLLBACK");throw e;}
    };
    // Large native company-list workbooks retain ONE original digest and
    // one atomic source. Rows are validated and inserted incrementally;
    // an invalid identity/count or disk shortage rolls back the source.
    const importBulkStream=async({scope,region,digest,observedAt,rowCount,rows}={})=>{
      need(!readOnly&&scope==="all"&&typeof region==="string"&&region.length>0&&region.length<=200&&hex(digest)&&
        date(observedAt)&&Number.isSafeInteger(rowCount)&&rowCount>10000&&rowCount<=100000&&
        rows&&typeof rows[Symbol.asyncIterator]==="function","STREAM_SOURCE");
      const at=canonicalDate(observedAt),id=sabyRegistryDigest(JSON.stringify([account,"bulk",digest,digest]));
      const seen=new Set(),mib=1024*1024;
      function disk(extra=0){
        const stat=fs.statfsSync(path.dirname(filename));
        need(stat.bavail*stat.bsize>512*mib+64*mib+4*extra,"DISK_RESERVE");
      }
      disk();
      db.exec("BEGIN IMMEDIATE");
      try{
        const prior=db.prepare("SELECT * FROM sources WHERE id=?").get(id);
        if(prior){
          need(prior.scope===scope&&prior.region===region&&prior.observed_at===at&&prior.row_count===rowCount,"SOURCE_METADATA_CONFLICT");
          db.exec("COMMIT");return {id,inserted:0,already_imported:true};
        }
        db.prepare("INSERT INTO sources VALUES (?,?,?,?,?,?,?,?,?,?)").run(
          id,account,"bulk",scope,region,digest,digest,at,new Date().toISOString(),rowCount);
        const body=db.prepare("INSERT INTO payloads VALUES (?,?,?) ON CONFLICT(hash) DO NOTHING"),
          insert=db.prepare("INSERT INTO observations VALUES (?,?,?,?,?)"),
          claim=db.prepare("INSERT INTO phone_claims VALUES (?,?,?) ON CONFLICT DO NOTHING");
        let index=0,buffered=0;
        for await(const r of rows){
          need(index<rowCount,"STREAM_COUNT");
          const key=r.inn+":"+r.kpp;need(!seen.has(key),"DUPLICATE_OWNER");seen.add(key);
          const encoded=validateRow(r,"bulk",scope),size=Buffer.byteLength(encoded);
          if(index%128===0||buffered+size>2*mib){disk(buffered+size);buffered=0;}
          buffered+=size;
          const hash=sabyRegistryDigest(encoded),{raw,...projection}=r;
          body.run(hash,encoded,JSON.stringify(projection));insert.run(id,index++,r.inn,r.kpp,hash);
          for(const p of r.phones)claim.run(account,r.inn,p);
        }
        need(index===rowCount,"STREAM_COUNT");disk(buffered);
        db.exec("COMMIT");return {id,inserted:index,already_imported:false};
      }catch(e){db.exec("ROLLBACK");throw e;}
    };
    const lookup=db.prepare("WITH selected AS (SELECT o.payload_hash,s.id,s.kind,s.scope,s.region,s.source_ref,s.observed_at,s.imported_at,"+
      "row_number() OVER (PARTITION BY o.payload_hash ORDER BY s.observed_at DESC,s.imported_at DESC,s.id) AS rn "+
      "FROM observations o JOIN sources s ON s.id=o.source_id WHERE o.inn=? AND s.account=?) "+
      "SELECT s.*,p.projection AS body FROM selected s JOIN payloads p ON p.hash=s.payload_hash WHERE s.rn=1 "+
      "ORDER BY s.observed_at DESC,s.imported_at DESC,s.id LIMIT 501");
    const positiveFleet=db.prepare("SELECT 1 FROM observations o JOIN sources s ON s.id=o.source_id JOIN payloads p ON p.hash=o.payload_hash WHERE o.inn=? AND s.account=? AND json_extract(p.projection,'$.fleet_status') IN ('filter_positive','verified_positive','reported_positive','partial_positive') LIMIT 1");
    const hasPositiveFleet=inn=>Boolean(positiveFleet.get(inn,account));
    const phoneOwners=db.prepare("SELECT inn FROM phone_claims WHERE phone=? AND account=? LIMIT 2");
    const getObservation=db.prepare("SELECT p.body FROM observations o JOIN sources s ON s.id=o.source_id JOIN payloads p ON p.hash=o.payload_hash WHERE s.account=? AND s.id=? AND o.payload_hash=?");
    const observation=({sourceId,payloadHash})=>{
      need(hex(sourceId)&&hex(payloadHash),"OBSERVATION_ID");
      const x=getObservation.get(account,sourceId,payloadHash);
      if(!x)return null;
      need(sabyRegistryDigest(x.body)===payloadHash,"OBSERVATION_HASH");
      return JSON.parse(x.body);
    };
    // A numeric search hint only. Scope to one account and require one
    // unambiguous bulk identity. A native observation can veto the hint,
    // never supply it. Validate the original hashed payload, not just
    // the fast projection, before using that number in a registry lookup.
    const registrationHint=inn=>{
      if(!readOnly||!/^\d{10}$/.test(inn)||!verifiedInnChecksum(inn))return null;
      const records=lookup.all(inn,account);
      if(!records.length||records.length>500)return null;
      const bulk=records.filter(x=>x.kind==="bulk");
      if(!bulk.length||bulk.length>32)return null;
      let first=null;
      for(const x of bulk){
        if(!["all","fleet_any"].includes(x.scope)||!hex(x.source_ref)||
           x.id!==sabyRegistryDigest(JSON.stringify([account,"bulk",x.source_ref,x.source_ref])))return null;
        const body=observation({sourceId:x.id,payloadHash:x.payload_hash});
        if(!body||body.inn!==inn||!body.ogrn||!body.name||!body.kpp)return null;
        const {raw,...projection}=body;
        if(JSON.stringify(projection)!==x.body)return null;
        if(first&&(first.kpp!==body.kpp||first.ogrn!==body.ogrn||first.name!==body.name))return null;
        first??={inn,kpp:body.kpp,ogrn:body.ogrn,name:body.name,payload_hash:x.payload_hash};
      }
      for(const x of records){
        const p=JSON.parse(x.body);
        if(p.inn!==inn||p.kpp!==first.kpp||p.ogrn&&p.ogrn!==first.ogrn)return null;
      }
      return first;
    };
    const resolve=(row,{navigationOnly=false}={})=>{
      const inn=sabyInn(row?.["ИНН"]),name=label(row?.["Организация"]);
      if(!verifiedInnChecksum(inn)||!name)return {status:"unmatched"};
      const records=lookup.all(inn,account);
      if(!records.length)return {status:"missing"};
      if(records.length>500)return {status:"review",reason:"history_limit"};
      const old=row.__evidence?.saby,h=row.__evidence?.saby_navigation_hint;
      const kp=unique([label(row["КПП"]),old?.inn===inn?label(old.kpp):"",h?.inn===inn?label(h.kpp):""].filter(Boolean));
      if(kp.length>1)return {status:"review",reason:"target_kpp_conflict"};
      const all=records.map(x=>({...JSON.parse(x.body),source:{id:x.id,payload_hash:x.payload_hash,kind:x.kind,scope:x.scope,region:x.region,source_ref:x.source_ref,observed_at:x.observed_at}}));
      // A bulk list can contain branch names or changed administrative
      // details. It must not erase a previously verified exact card
      // route. Navigation is NOT permission to import facts: preserve
      // all strict target/KPP/OGRN/route checks over verified sources,
      // and the live owner binder still verifies the actual card.
      // General-field resolution below continues to consider ALL sources.
      const native=all.filter(x=>x.source.kind!=="bulk"&&safeSabyNavigationUrl(x.route)===x.route&&date(x.verified_at));
      const basis=navigationOnly&&native.length?native:all;
      const candidates=kp.length?basis.filter(x=>x.kpp===kp[0]):basis;
      if(!candidates.length||unique(candidates.map(x=>x.kpp)).length!==1||
        candidates.some(x=>!sameRegisteredName(name,x.name)))
        return {status:"review",reason:"owner_conflict"};
      const og=unique([label(row["ОГРН"]),...candidates.map(x=>x.ogrn)].filter(Boolean));
      if(og.length>1)return {status:"review",reason:"ogrn_conflict"};
      const routes=candidates.filter(x=>x.route&&date(x.verified_at));
      const existing=[old?.inn===inn?safeSabyNavigationUrl(old.source_url):null,storedSabyNavigationHint(row)].filter(Boolean);
      const routeIds=unique([...routes.map(x=>x.route),...existing].map(cardId));
      if(routeIds.length>1)return {status:"review",reason:"route_conflict"};
      const best=routes.sort((a,b)=>b.verified_at.localeCompare(a.verified_at))[0];
      const positives=candidates.filter(x=>["filter_positive","verified_positive","reported_positive","partial_positive"].includes(x.fleet_status));
      const zero=candidates.some(x=>x.fleet_status==="verified_zero");
      const fleet=positives.length?zero?"conflict":"positive":zero?"historical_zero":"unknown";
      const hint=best?{inn,name,kpp:best.kpp,source_url:best.route,verified_at:best.verified_at}:null;
      if(navigationOnly)return {status:"matched",inn,kpp:candidates[0].kpp,hint,fleet};
      const allPhones=unique(candidates.flatMap(x=>x.phones));
      const phones=allPhones.filter(p=>{
        const owners=phoneOwners.all(p,account);return owners.length===1&&owners[0].inn===inn;
      });
      return {status:"matched",inn,kpp:candidates[0].kpp,
        hint,
        fleet,phones,blocked_phones:allPhones.length-phones.length,
        emails:unique(candidates.flatMap(x=>x.emails)),
        employees:unique(candidates.map(x=>x.employees).filter(nonnegative)),
        dated_revenue:candidates.filter(x=>x.revenue_rub!==null&&x.revenue_year!==null).map(x=>({rub:x.revenue_rub,year:x.revenue_year,source:x.source})),
        undated_revenue:candidates.filter(x=>x.revenue_rub!==null&&x.revenue_year===null).map(x=>({rub:x.revenue_rub,source:x.source})),
        // Full observation provenance, not a merged "latest fact".
        observations:candidates};
    };
    // A separate general-field route, never exposed by resolve() or its
    // navigation/fleet callers. Re-derive the official proof from the
    // actual row and preserve all competing global phone claims.
    const resolveOfficialBulk=(row,{now=Date.now()}={})=>{
      const anchor=sabyOfficialBulkOwner(row,{now});
      if(!anchor)return {status:"review",reason:"official_anchor_missing"};
      const {inn,kpp,ogrn}=anchor,name=label(row["Организация"]);
      const records=lookup.all(inn,account);
      if(!records.length)return {status:"missing"};
      if(records.length>500)return {status:"review",reason:"history_limit"};
      const all=records.map(x=>({...JSON.parse(x.body),source:{id:x.id,payload_hash:x.payload_hash,kind:x.kind,
        scope:x.scope,region:x.region,source_ref:x.source_ref,observed_at:x.observed_at}}));
      const scoped=all.filter(x=>x.kpp===kpp);
      if(scoped.some(x=>x.ogrn&&x.ogrn!==ogrn))return {status:"review",reason:"ogrn_conflict"};
      const candidates=scoped.filter(x=>x.source.kind==="bulk"&&x.ogrn===ogrn);
      if(!candidates.length)return {status:"missing"};
      if(candidates.some(x=>!sabyAnchoredHeadNames(name,x.name,anchor.registered_names)))
        return {status:"review",reason:"official_name_conflict"};
      // Do not ignore a competing native owner for the exact KPP.
      if(scoped.some(x=>x.source.kind!=="bulk"&&
        !sabyAnchoredHeadNames(name,x.name,anchor.registered_names)&&!sameRegisteredName(name,x.name)))
        return {status:"review",reason:"native_owner_conflict"};
      const allPhones=unique(candidates.flatMap(x=>x.phones));
      const phones=allPhones.filter(p=>{
        const owners=phoneOwners.all(p,account);return owners.length===1&&owners[0].inn===inn;
      });
      return {status:"matched",inn,kpp,phones,
        employees:unique(scoped.map(x=>x.employees).filter(nonnegative)),
        observations:candidates,official_head_only:true};
    };
    function summary(){
      return {sources:db.prepare("SELECT count(*) n FROM sources WHERE account=?").get(account).n,
        observations:db.prepare("SELECT count(*) n FROM observations o JOIN sources s ON s.id=o.source_id WHERE s.account=?").get(account).n,
        companies:db.prepare("SELECT count(DISTINCT o.inn) n FROM observations o JOIN sources s ON s.id=o.source_id WHERE s.account=?").get(account).n};
    }
    const hasCompetingPhoneClaim=(inn,phone)=>phoneOwners.all(phone,account).some(x=>x.inn!==inn);
    const sourceInfo=id=>{
      if(!hex(id))return null;
      return db.prepare("SELECT id,kind,scope,region,digest,observed_at,row_count FROM sources WHERE account=? AND id=?").get(account,id)||null;
    };
    return {importSource,importBulkStream,
      importRegionalBulkRows:input=>importRegionalBulkRows({...input,db,account,filename,readOnly,
        normalizeRow:normalizeSabyBulkRow,validateRow,contacts:bulkContacts,validInn:verifiedInnChecksum}),
      regionalImportInfo:id=>regionalImportInfo(db,account,id),
      resolve,resolveOfficialBulk,registrationHint,hasPositiveFleet,observation,summary,sourceInfo,hasCompetingPhoneClaim,close:()=>db.close()};
  }catch(e){db.close();throw e;}
}

// Produce only an aggregate, read-only candidate budget. Compare phone
// claims against all original regional rows as well as registry sources.
// The actual CRM, fleet evidence and attempt cursor remain unchanged.
export function auditSabyRegistryCoverage(registry,result,{plannedInns=null}={}){
  need(stages.every(k=>Array.isArray(result?.[k])),"RESULT");
  const rows=stages.flatMap(k=>result[k]),plan=plannedInns?new Set(plannedInns):null;
  const claims=new Map(),counts=new Map();
  for(const row of rows){
    const inn=sabyInn(row["ИНН"]);if(inn)counts.set(inn,(counts.get(inn)||0)+1);
    const sourcePhones=[...parsePhoneEntries(row["Телефон"]),
      ...(sabyStoredSectionCoverage(row).contacts?(row.__evidence.saby.phones||[]).flatMap(parsePhoneEntries):[])];
    for(const {phone} of sourcePhones){
      if(!claims.has(phone))claims.set(phone,new Set());claims.get(phone).add(row);
    }
  }
  const out={rows:0,matched:0,missing:0,review:0,unmatched:0,positive:0,historical_zero:0,unknown:0,conflict:0,
    saved_route:0,missing_phone:0,phone_candidates:0,missing_email:0,email_candidates:0,
    missing_employees:0,employees_candidates:0,missing_revenue:0,dated_revenue_candidates:0,undated_revenue_candidates:0,blocked_phones:0};
  for(const row of rows){
    const inn=sabyInn(row["ИНН"]);if(plan&&!plan.has(inn))continue;
    out.rows++;
    const p=parsePhoneEntries(row["Телефон"]),g=sabyFinancialGaps(row);
    if(!p.length)out.missing_phone++;if(!companyEmailCell(row))out.missing_email++;
    if(g.employees)out.missing_employees++;if(g.revenue)out.missing_revenue++;
    if(counts.get(inn)>1){out.review++;continue;}
    const r=registry.resolve(row);
    out[r.status]++;
    if(r.status!=="matched")continue;
    out[r.fleet]++;if(r.hint)out.saved_route++;out.blocked_phones+=r.blocked_phones;
    if(!p.length&&r.phones.some(n=>!claims.has(n)||[...claims.get(n)].every(x=>x===row)))out.phone_candidates++;
    if(!companyEmailCell(row)&&r.emails.length)out.email_candidates++;
    if(g.employees&&r.employees.length===1)out.employees_candidates++;
    if(g.revenue&&r.dated_revenue.length)out.dated_revenue_candidates++;
    if(g.revenue&&r.undated_revenue.length)out.undated_revenue_candidates++;
  }
  return {...out,read_only:true,crm_writes:0,new_saves:0};
}
export function applySabyRegistryNavigation(registry,entries){
  const summary={checked:entries.length,applied:0,conflicts:0};
  for(const {row} of entries){
    const r=registry.resolve(row,{navigationOnly:true});
    if(r.status==="review"){summary.conflicts++;continue;}
    if(!r.hint||storedSabyNavigationHint(row)||safeSabyNavigationUrl(row.__evidence?.saby?.source_url))continue;
    const h=r.hint;
    if(rememberSabyNavigationHint(row,{identity:{inn:h.inn,name:h.name,kpp:h.kpp,verified:true},source_url:h.source_url,collected_at:h.verified_at}))summary.applied++;
  }
  return summary;
}
