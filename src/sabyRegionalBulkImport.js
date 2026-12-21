// An entire regional export contains legal entities, entrepreneurs,
// subdivisions and records without sufficient requisites. Keep the exact
// original workbook; index only validated observations. Never manufacture
// an INN/KPP, merge branch contacts, or discard the whole valid source.
import {SABY_REGION_LOCAL_MAX_ROWS} from "./sabyRegionalLimits.js";
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
const sha=x=>createHash("sha256").update(x).digest("hex");
const need=(ok,c)=>{if(!ok)throw Error("SABY_REGIONAL_BULK_"+c);};
const label=x=>String(x??"").trim();
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
export function regionalImportInfo(db,account,id){
 if(!hex(id))return null;
 if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='regional_import_stats'").get())return null;
 const x=db.prepare("SELECT t.stats FROM regional_import_stats t JOIN sources s ON s.id=t.source_id WHERE s.account=? AND t.source_id=?").get(account,id);
 return x?JSON.parse(x.stats):null;
}
export async function importRegionalBulkRows({
 db,account,filename,readOnly,scope,region,digest,observedAt,rowCount,rows,
 normalizeRow,validateRow,contacts,validInn
}){
 need(!readOnly&&hex(account)&&scope==="all"&&typeof region==="string"&&region.length>0&&region.length<=200&&hex(digest)&&
  typeof observedAt==="string"&&Number.isFinite(Date.parse(observedAt))&&
  Number.isSafeInteger(rowCount)&&rowCount>0&&rowCount<=SABY_REGION_LOCAL_MAX_ROWS&&
  (typeof rows?.[Symbol.asyncIterator]==="function"||typeof rows?.[Symbol.iterator]==="function"),"SOURCE");
 const at=new Date(observedAt).toISOString(),id=sha(JSON.stringify([account,"bulk",digest,digest]));
 const stats={raw_rows:0,accepted_rows:0,excluded_identity_rows:0,missing_inn_rows:0,
  missing_or_invalid_kpp_rows:0,other_identity_rows:0,duplicate_owner_rows:0,exact_duplicate_rows:0};
 const mib=1024*1024,seenOwners=new Set(),seenPayloads=new Set();
 const disk=(extra=0)=>{
  const stat=fs.statfsSync(path.dirname(filename));
  need(stat.bavail*stat.bsize>576*mib+4*extra,"DISK_RESERVE");
 };
 disk();
 db.exec("BEGIN IMMEDIATE");
 try{
  db.exec("CREATE TABLE IF NOT EXISTS regional_import_stats (source_id TEXT PRIMARY KEY REFERENCES sources(id),stats TEXT NOT NULL) STRICT;");
  const prior=db.prepare("SELECT * FROM sources WHERE id=?").get(id);
  if(prior){
   need(prior.scope===scope&&prior.region===region&&prior.observed_at===at&&prior.row_count===rowCount,"SOURCE_METADATA_CONFLICT");
   const saved=regionalImportInfo(db,account,id);
   // Older strict sources admitted every row, so their count must
   // agree with the observations if no regional metadata exists.
   const n=db.prepare("SELECT count(*) n FROM observations WHERE source_id=?").get(id).n;
   need(saved?saved.raw_rows===rowCount&&saved.accepted_rows===n&&
    saved.accepted_rows+saved.excluded_identity_rows+saved.exact_duplicate_rows===rowCount:n===rowCount,"SOURCE_COUNT");
   db.exec("COMMIT");return {id,inserted:0,already_imported:true,stats:saved};
  }
  db.prepare("INSERT INTO sources VALUES (?,?,?,?,?,?,?,?,?,?)").run(
   id,account,"bulk",scope,region,digest,digest,at,new Date().toISOString(),rowCount);
  const body=db.prepare("INSERT INTO payloads VALUES (?,?,?) ON CONFLICT(hash) DO NOTHING"),
   insert=db.prepare("INSERT INTO observations VALUES (?,?,?,?,?)"),
   claim=db.prepare("INSERT INTO phone_claims VALUES (?,?,?) ON CONFLICT DO NOTHING");
  let buffered=0;
  for await(const raw of rows){
   const ordinal=stats.raw_rows++;
   need(ordinal<rowCount,"ROW_COUNT");
   if(ordinal%128===0){disk(buffered);buffered=0;}
   let r;
   try{r=normalizeRow(raw);}
   catch(e){
    // Structural errors, parser failures and unexpected exceptions
    // are not exclusions: they invalidate and roll back the file.
    if(e?.message!=="SABY_BULK_IDENTITY")throw e;
    stats.excluded_identity_rows++;
    const inn=label(raw["ИНН"]),kpp=label(raw["КПП"]);
    if(!inn)stats.missing_inn_rows++;
    else if(validInn(inn)&&inn.length===10&&!/^\d{9}$/.test(kpp))stats.missing_or_invalid_kpp_rows++;
    else stats.other_identity_rows++;
    // Excluded rows cannot supply contact facts, but their competing
    // phone claims must not vanish. An unknown owner uses an empty
    // sentinel, which blocks reuse rather than inventing an INN.
    for(const p of contacts(raw).phones)claim.run(account,validInn(inn)?inn:"",p);
    continue;
   }
   const encoded=validateRow(r,"bulk",scope),size=Buffer.byteLength(encoded);
   const key=r.inn+":"+r.kpp,hash=sha(encoded);
   if(seenOwners.has(key))stats.duplicate_owner_rows++;
   seenOwners.add(key);
   if(seenPayloads.has(hash)){stats.exact_duplicate_rows++;continue;}
   seenPayloads.add(hash);
   if(buffered+size>2*mib){disk(buffered+size);buffered=0;}
   buffered+=size;
   const {raw:original,...projection}=r;
   body.run(hash,encoded,JSON.stringify(projection));insert.run(id,ordinal,r.inn,r.kpp,hash);
   for(const p of r.phones)claim.run(account,r.inn,p);
   stats.accepted_rows++;
  }
  need(stats.raw_rows===rowCount&&stats.accepted_rows+stats.excluded_identity_rows+stats.exact_duplicate_rows===rowCount,"ROW_COUNT");
  disk(buffered);
  db.prepare("INSERT INTO regional_import_stats VALUES (?,?)").run(id,JSON.stringify(stats));
  db.exec("COMMIT");return {id,inserted:stats.accepted_rows,already_imported:false,stats};
 }catch(e){db.exec("ROLLBACK");throw e;}
}
