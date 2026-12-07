import test from "node:test";
import assert from "node:assert/strict";
import {createCipheriv,createHash} from "node:crypto";
import {gzipSync} from "node:zlib";
import {SABY_BULK_COLUMNS} from "../src/sabyBulkCompanyWorkbook.js";
import {parseSabyBulkCompanyJson,readSabyBulkJsonEnvelope} from "../src/sabyBulkCompanyJson.js";
const hash=b=>createHash("sha256").update(b).digest("hex");
const key="ab".repeat(32),nonce="cd".repeat(12);
function fixture(){
  const raw={version:1,sources:[{scope:"fleet_any",region:"fixture",source_sha256:"a".repeat(64),columns:[...SABY_BULK_COLUMNS],row_count:1,rows:[SABY_BULK_COLUMNS.map(k=>({"Название":"Имени Куйбышева, АО","ИНН":"6221003459","КПП":"622101001","Телефоны":"+7 4912 123456, +7 4912 123457","email":"a@example.org","Выручка":100,"Количество сотрудников":20})[k]??null)]}]};
  return raw;
}
function envelope(raw,keyHex=key){
  const plain=Buffer.from(JSON.stringify(raw)),cipher=createCipheriv("aes-256-gcm",Buffer.from(keyHex,"hex"),Buffer.from(nonce,"hex"));
  cipher.setAAD(Buffer.from("RR_SABY_REGISTRY_JSON_V1","ascii"));
  const ct=Buffer.concat([cipher.update(gzipSync(plain)),cipher.final()]);
  const chunks=ct.toString("base64").match(/.{1,8192}/g);
  return Buffer.from(JSON.stringify({version:1,cipher:"aes-256-gcm",compression:"gzip",nonce,tag:cipher.getAuthTag().toString("hex"),
    plaintext_sha256:hash(plain),ciphertext_sha256:hash(ct),ciphertext_bytes:ct.length,chunk_count:chunks.length,chunks}));
}
test("authenticated JSON preserves all original fields and workbook hash",()=>{
  const f=fixture(),b=envelope(f),r=readSabyBulkJsonEnvelope(b,key,{expectedSha256:hash(b),expectedSources:f.sources});
  assert.equal(r.length,1);assert.equal(r[0].digest,f.sources[0].source_sha256);
  const c=r[0].rows[0];assert.equal(c.inn,"6221003459");assert.equal(c.fleet_status,"filter_positive");
  assert.equal(c.fleet_count,null);assert.equal(c.route,null);assert.equal(c.revenue_year,null);
  assert.equal(c.employees,20);assert.equal(c.phones.length,2);
  assert.deepEqual(Object.values(c.raw),f.sources[0].rows[0]);
});
test("reject truncated, wrong-key, wrong-source and duplicate identity",()=>{
  const f=fixture(),b=envelope(f);
  assert.throws(()=>readSabyBulkJsonEnvelope(b,"bc".repeat(32),{expectedSha256:hash(b)}),/DECRYPTION/);
  assert.throws(()=>readSabyBulkJsonEnvelope(b.subarray(0,-1),key,{expectedSha256:hash(b)}),/ENVELOPE_HASH/);
  assert.throws(()=>readSabyBulkJsonEnvelope(b,key,{expectedSha256:hash(b),expectedSources:[{...f.sources[0],scope:"all"}]}),/SOURCE_MANIFEST/);
  f.sources[0].rows.push(f.sources[0].rows[0]);f.sources[0].row_count=2;
  const p=Buffer.from(JSON.stringify(f));
  assert.throws(()=>parseSabyBulkCompanyJson(p,{expectedSha256:hash(p)}),/DUPLICATE/);
});
