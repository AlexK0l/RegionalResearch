// Frozen all-sheet ownership claims: never treat a unique claimed number
// as independent ownership proof. Hashes stay in private pilot files.
import {createHash} from "node:crypto";
import {parsePhoneEntries} from "./phoneExport.js";
import {sabyInn,sabyStoredSectionCoverage} from "./sabyEnrichment.js";
import {verifiedInnChecksum} from "./sabyMissingInnRecovery.js";
const sheets=["direct_buyers","intermediaries","leasing"];
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_PHONE_CLAIMS_"+c);};
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
export const sabyPhoneDigest=phone=>createHash("sha256").update(String(phone)).digest("hex");
const hashes=value=>parsePhoneEntries(value).map(x=>sabyPhoneDigest(x.phone));
const uniq=a=>[...new Set(a)].sort();
const ownerKey=x=>typeof x==="string"&&(/^(?:\d{10}|\d{12})$/.test(x)||/^unresolved:(?:direct_buyers|intermediaries|leasing):\d+$/.test(x));
export function buildSabyRegionalPhoneClaims(result){
  need(sheets.every(s=>Array.isArray(result?.[s])),"SOURCE");
  const rows=sheets.flatMap(s=>result[s].map((row,i)=>({s,i,row,inn:sabyInn(row?.["ИНН"])})));
  need(rows.length<=50000,"ROW_LIMIT");
  const counts=new Map();
  for(const {inn} of rows)counts.set(inn,(counts.get(inn)||0)+1);
  const claims=new Map();
  for(const {s,i,row,inn} of rows){
    const owner=verifiedInnChecksum(inn)&&counts.get(inn)===1?inn:"unresolved:"+s+":"+i;
    const saved=sabyStoredSectionCoverage(row).contacts?row.__evidence.saby.phones:[];
    for(const h of uniq([...hashes(row["Телефон"]),...(Array.isArray(saved)?saved.flatMap(hashes):[])])){
      if(!claims.has(h))claims.set(h,new Set());
      claims.get(h).add(owner);
    }
  }
  return {version:1,scope:"all_commercial_sheets",source_rows:rows.length,
    claims:[...claims].sort(([a],[b])=>a.localeCompare(b)).map(([phone_sha256,owners])=>({phone_sha256,owners:[...owners].sort()}))};
}
export function readSabyRegionalPhoneClaims(index){
  need(index?.version===1&&index.scope==="all_commercial_sheets"&&Number.isSafeInteger(index.source_rows)&&
    index.source_rows>=0&&index.source_rows<=50000&&Array.isArray(index.claims)&&index.claims.length<=500000,"INDEX");
  const map=new Map();
  let last="";
  for(const c of index.claims){
    need(hex(c?.phone_sha256)&&c.phone_sha256>last&&Array.isArray(c.owners)&&c.owners.length>0&&
      c.owners.length<=index.source_rows&&c.owners.every(ownerKey)&&
      JSON.stringify(c.owners)===JSON.stringify(uniq(c.owners)),"CLAIM");
    last=c.phone_sha256;map.set(c.phone_sha256,new Set(c.owners));
  }
  return map;
}
export function validateSabyRegionalPhonePlan(index,selected){
  const map=readSabyRegionalPhoneClaims(index);
  need(Array.isArray(selected)&&index.source_rows>=selected.length,"PLAN");
  for(const {row} of selected){
    const inn=sabyInn(row?.["ИНН"]);
    // The full region index must contain the selected visible contacts
    // even if an unresolved duplicate blocks acceptance for that number.
    for(const h of hashes(row["Телефон"]))
      need(map.has(h)&&(map.get(h).has(inn)||[...map.get(h)].some(o=>o.startsWith("unresolved:"))),"SELECTED_CLAIM");
  }
  return map;
}
// Adapt hash-only frozen claims to the existing in-memory CRM merger.
// A sentinel is never mistaken for the current actual row.
export function addFrozenSabyPhoneCompetitors(owners,map,row,record){
  if(!map)return;
  const inn=sabyInn(row?.["ИНН"]);
  for(const phone of (record?.contacts?.phones||[]).flatMap(v=>parsePhoneEntries(v).map(x=>x.phone))){
    const claims=map.get(sabyPhoneDigest(phone));
    if(!claims||![...claims].some(o=>o!==inn))continue;
    if(!owners.has(phone))owners.set(phone,new Set());
    owners.get(phone).add({regional_competitor:true});
  }
}
function coverage(index,selected,observations){
  const map=validateSabyRegionalPhonePlan(index,selected);
  const source=new Map(selected.map(e=>[sabyInn(e.row["ИНН"]),e.row]));
  const claimed=new Map(),byOwner=new Map();
  need(Array.isArray(observations),"OBSERVATIONS");
  for(const r of observations){
    need(source.has(r?.inn)&&!byOwner.has(r.inn)&&["verified","review"].includes(r.status),"OWNER");
    const phones=r.status==="verified"?r.phones:[];
    need(Array.isArray(phones)&&phones.every(hex)&&new Set(phones).size===phones.length,"PHONES");
    byOwner.set(r.inn,new Set(phones));
    for(const h of phones){if(!claimed.has(h))claimed.set(h,new Set());claimed.get(h).add(r.inn);}
  }
  const safe=new Map(),shared=new Set(),competing=new Set();
  let conflicting_pairs=0,uncontested_pairs=0,uncontested_phone_companies=0,first_visible_phone_companies=0;
  for(const [inn,row] of source){
    const accepted=new Set();
    for(const h of byOwner.get(inn)||[]){
      const overlap=claimed.get(h).size>1,foreign=[...(map.get(h)||[])].some(o=>o!==inn);
      if(overlap)shared.add(h);if(foreign)competing.add(h);
      if(overlap||foreign){conflicting_pairs++;continue;}
      accepted.add(h);
    }
    safe.set(inn,accepted);uncontested_pairs+=accepted.size;
    if(accepted.size){uncontested_phone_companies++;if(!hashes(row["Телефон"]).length)first_visible_phone_companies++;}
  }
  return {safe,summary:{observed_companies:byOwner.size,uncontested_pairs,uncontested_phone_companies,
    first_visible_phone_companies,shared_fresh_numbers:shared.size,competing_frozen_numbers:competing.size,conflicting_pairs}};
}
export function compareSabyRegionalPhoneClaims({index,selected,baseline,candidate}={}){
  const b=coverage(index,selected,baseline),c=coverage(index,selected,candidate);
  let lost_uncontested_baseline_pairs=0,lost_uncontested_baseline_companies=0,lost_first_phone_companies=0;
  for(const {row} of selected){
    const inn=sabyInn(row["ИНН"]),old=b.safe.get(inn),fresh=c.safe.get(inn);
    lost_uncontested_baseline_pairs+=[...old].filter(h=>!fresh.has(h)).length;
    if(old.size&&!fresh.size){
      lost_uncontested_baseline_companies++;
      if(!hashes(row["Телефон"]).length)lost_first_phone_companies++;
    }
  }
  const complete=b.summary.observed_companies===selected.length&&c.summary.observed_companies===selected.length;
  return {version:1,scope:index.scope,source_rows:index.source_rows,companies:selected.length,complete,
    baseline:b.summary,candidate:c.summary,lost_uncontested_baseline_pairs,lost_uncontested_baseline_companies,lost_first_phone_companies,
    gate_pass:complete&&lost_uncontested_baseline_pairs===0&&lost_uncontested_baseline_companies===0&&
      lost_first_phone_companies===0&&c.summary.conflicting_pairs<=b.summary.conflicting_pairs,
    independent_ownership_proof:false,production_writes:0};
}
