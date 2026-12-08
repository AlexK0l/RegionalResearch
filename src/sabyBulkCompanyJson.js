// Read a bounded, authenticated JSON projection of the two standard
// Saby workbooks. Do not fetch any network resource or infer a card
// URL or zero fleet from list membership. The transport key is never
// stored in the repository or included in an error message.
import {createDecipheriv,createHash} from "node:crypto";
import {gunzipSync} from "node:zlib";
import {SABY_BULK_COLUMNS,normalizeSabyBulkRow} from "./sabyBulkCompanyWorkbook.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_BULK_JSON_"+c);};
const hash=x=>createHash("sha256").update(x).digest("hex");
const hex=(x,n)=>typeof x==="string"&&x.length===n&&/^[0-9a-f]+$/.test(x);
export function parseSabyBulkCompanyJson(bytes,{expectedSha256,expectedSources}={}){
  need(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=16*1024*1024,"SIZE");
  need(hex(expectedSha256,64)&&hash(bytes)===expectedSha256,"PLAINTEXT_HASH");
  let raw;try{raw=JSON.parse(bytes.toString("utf8"));}catch{throw Error("SABY_BULK_JSON_FORMAT");}
  need(raw?.version===1&&Array.isArray(raw.sources)&&raw.sources.length>0&&raw.sources.length<=32,"VERSION");
  if(expectedSources!==undefined)need(Array.isArray(expectedSources)&&expectedSources.length===raw.sources.length,"SOURCE_MANIFEST");
  const digests=new Set();
  return raw.sources.map((s,i)=>{
    need(s&&["all","fleet_any"].includes(s.scope)&&typeof s.region==="string"&&s.region.trim()&&s.region.length<=200&&
      hex(s.source_sha256,64)&&!digests.has(s.source_sha256),"SOURCE");
    digests.add(s.source_sha256);
    need(Array.isArray(s.columns)&&s.columns.length===SABY_BULK_COLUMNS.length&&new Set(s.columns).size===s.columns.length&&
      SABY_BULK_COLUMNS.every(k=>s.columns.includes(k)),"HEADER");
    need(Array.isArray(s.rows)&&s.rows.length===s.row_count&&s.rows.length>=1&&s.rows.length<=10000,"COUNT");
    if(expectedSources){
      const e=expectedSources[i];
      need(e.scope===s.scope&&e.region===s.region&&e.source_sha256===s.source_sha256&&e.row_count===s.row_count,"SOURCE_MANIFEST");
    }
    const seen=new Set(),rows=s.rows.map((cells,j)=>{
      need(Array.isArray(cells)&&cells.length===s.columns.length&&cells.every(v=>v===null||
        typeof v==="string"&&v.length<=32767||typeof v==="number"&&Number.isSafeInteger(v)),"CELL");
      let r;try{r=normalizeSabyBulkRow(Object.fromEntries(s.columns.map((k,c)=>[k,cells[c]])),{fleetFiltered:s.scope==="fleet_any"});}
      catch{throw Error("SABY_BULK_JSON_INVALID_ROW_"+(i+1)+"_"+(j+2));}
      const k=r.inn+":"+r.kpp;need(!seen.has(k),"DUPLICATE");seen.add(k);return r;
    });
    return {kind:"bulk",scope:s.scope,region:s.region,sourceRef:s.source_sha256,digest:s.source_sha256,rows};
  });
}
export function readSabyBulkJsonEnvelope(bytes,key,{expectedSha256,expectedPlaintextSha256,expectedSources}={}){
  need(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=24*1024*1024&&hex(expectedSha256,64)&&hash(bytes)===expectedSha256,"ENVELOPE_HASH");
  need(hex(key,64),"KEY");
  let m;try{m=JSON.parse(bytes.toString("utf8"));}catch{throw Error("SABY_BULK_JSON_ENVELOPE_FORMAT");}
  need(m?.version===1&&m.cipher==="aes-256-gcm"&&m.compression==="gzip"&&hex(m.nonce,24)&&hex(m.tag,32)&&
    hex(m.plaintext_sha256,64)&&hex(m.ciphertext_sha256,64)&&Number.isSafeInteger(m.ciphertext_bytes)&&
    m.ciphertext_bytes>0&&m.ciphertext_bytes<=16*1024*1024&&Array.isArray(m.chunks)&&m.chunks.length===m.chunk_count&&
    m.chunks.length>=1&&m.chunks.length<=4096&&m.chunks.every(c=>typeof c==="string"&&c.length>0&&c.length<=8192&&/^[A-Za-z0-9+/]+={0,2}$/.test(c)),"ENVELOPE");
  if(expectedPlaintextSha256!==undefined)need(m.plaintext_sha256===expectedPlaintextSha256,"PLAINTEXT_MANIFEST");
  const b64=m.chunks.join(""),ct=Buffer.from(b64,"base64");
  need(ct.length===m.ciphertext_bytes&&ct.toString("base64")===b64&&hash(ct)===m.ciphertext_sha256,"CIPHERTEXT_HASH");
  let bytesPlain;
  try{
    const decipher=createDecipheriv("aes-256-gcm",Buffer.from(key,"hex"),Buffer.from(m.nonce,"hex"));
    decipher.setAAD(Buffer.from("RR_SABY_REGISTRY_JSON_V1","ascii"));decipher.setAuthTag(Buffer.from(m.tag,"hex"));
    bytesPlain=gunzipSync(Buffer.concat([decipher.update(ct),decipher.final()]),{maxOutputLength:16*1024*1024});
  }catch{throw Error("SABY_BULK_JSON_DECRYPTION");}
  return parseSabyBulkCompanyJson(bytesPlain,{expectedSha256:m.plaintext_sha256,expectedSources});
}
