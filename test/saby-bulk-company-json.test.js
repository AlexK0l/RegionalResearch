import test from "node:test";
import assert from "node:assert/strict";
import {createCipheriv,createHash} from "node:crypto";
import {gzipSync} from "node:zlib";
import {spawnSync} from "node:child_process";
import {DatabaseSync} from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import XLSX from "xlsx";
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


// Test the command line, not merely the parser. The first VPS execution
// failed before opening SQLite because sha256 includes numeric characters.
// Exercise the same argument vector, stdin key, two-source scale,
// idempotency, historical bootstrap and read-only coverage audit.
test("CLI end-to-end 3 + 4107 rows, exact hash flags and checkpoint/receipt bootstrap",t=>{
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"saby-bulk-cli-")));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const database=path.join(dir,"registry.sqlite"),checkpoint=path.join(dir,"checkpoints.sqlite");
  const file=path.join(dir,"transfer.json"),script=fileURLToPath(new URL("../scripts/saby-company-registry.mjs",import.meta.url));
  const env={...process.env,SABY_LOGIN:"registry-cli-test",SABY_COMPANY_REGISTRY_PATH:database,
    CHECKPOINT_DB_PATH:checkpoint,SABY_STAGE12_EXPORT_STATE_DIR:path.join(dir,"receipts")};
  const run=(args,{input="",failure=null}={})=>{
    const r=spawnSync(process.execPath,[script,...args],{env,input,encoding:"utf8",timeout:60000,maxBuffer:2*1024*1024});
    if(failure){
      assert.notEqual(r.status,0);assert.match(r.stderr,failure);
      return;
    }
    assert.equal(r.error,undefined);
    assert.equal(r.status,0,r.stderr);
    return r.stdout.trim().split(/\r?\n/).filter(Boolean).map(s=>JSON.parse(s));
  };
  function sample(i){
    const digits="62"+String(i).padStart(7,"0");
    const inn=digits+[2,4,10,3,5,9,4,6,8].reduce((sum,w,k)=>sum+w*Number(digits[k]),0)%11%10;
    return SABY_BULK_COLUMNS.map(k=>({"Название":"ООО Тестовая компания "+i,"ИНН":inn,
      "КПП":"620101001","Телефоны":"",email:"","Количество сотрудников":20,"Выручка":100})[k]??null);
  }
  const fleet=Array.from({length:4107},(_,i)=>sample(i+1));
  const general=[fleet[0],fleet[1],sample(4108)];
  const sources=[
    {scope:"all",region:"Рязанская область",source_sha256:"a".repeat(64),columns:[...SABY_BULK_COLUMNS],row_count:3,rows:general},
    {scope:"fleet_any",region:"Рязанская область",source_sha256:"b".repeat(64),columns:[...SABY_BULK_COLUMNS],row_count:4107,rows:fleet}
  ];
  const raw={version:1,sources},b=envelope(raw),manifest=sources.map(({rows,columns,...s})=>s);
  fs.writeFileSync(file,b);
  const args=["import-json","--file",file,"--expected-sha256",hash(b),
    "--expected-plaintext-sha256",hash(Buffer.from(JSON.stringify(raw))),"--expected-manifest",JSON.stringify(manifest)];
  run([...args,"--expected-sha256",hash(b)],{input:key+"\n",failure:/SABY_REGISTRY_CLI_ARGUMENT/});
  run([...args,"--unknown-42","x"],{input:key+"\n",failure:/SABY_REGISTRY_CLI_UNKNOWN_ARGUMENT/});
  run(args,{input:"bc".repeat(32)+"\n",failure:/SABY_BULK_JSON_DECRYPTION/});
  assert.equal(fs.existsSync(database),false);
  const first=run(args,{input:key+"\n"});
  assert.deepEqual(first.map(x=>[x.scope,x.expected_rows,x.inserted]),[["all",3,3],["fleet_any",4107,4107]]);
  assert.equal(first[1].companies,4108);
  assert.deepEqual(run(args,{input:key+"\n"}).map(x=>[x.inserted,x.already_imported]),[[0,true],[0,true]]);
  const inn=fleet[0][SABY_BULK_COLUMNS.indexOf("ИНН")],name=fleet[0][0],kpp=fleet[0][2];
  const id="00000000-0000-4000-8000-000000000001";
  const result={direct_buyers:[{"ИНН":inn,"Организация":name,"КПП":kpp,
    __evidence:{saby_navigation_hint:{inn,name,kpp,source_url:"https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000002",
      verified_at:"2026-12-01T10:00:00.000Z"}}}],intermediaries:[],leasing:[]};
  const cp=new DatabaseSync(checkpoint);
  try{
    cp.exec("CREATE TABLE research_checkpoints (id TEXT PRIMARY KEY,region TEXT,phase TEXT,updated_at TEXT,payload TEXT)");
    cp.prepare("INSERT INTO research_checkpoints VALUES (?,?,?,?,?)").run(id,"Рязанская область","saby","2026-12-01T10:00:00.000Z",
      JSON.stringify({final_result:result,saby_pass_state:{planned_inns:[inn]}}));
  }finally{cp.close();}
  const before=fs.readFileSync(checkpoint);
  assert.equal(run(["audit-checkpoint","--id",id])[0].planned.saved_route,0);
  assert.equal(run(["bootstrap-receipts"])[0].imported,0);
  assert.equal(run(["bootstrap-checkpoints"])[0].imported,1);
  assert.equal(run(["bootstrap-checkpoints"])[0].imported,0);
  const audit=run(["audit-checkpoint","--id",id])[0];
  assert.equal(audit.planned.matched,1);assert.equal(audit.planned.saved_route,1);
  assert.equal(audit.planned.positive,1);assert.equal(audit.planned.crm_writes,0);
  assert.deepEqual(run(["status"])[0],{sources:3,observations:4111,companies:4108});
  assert.ok(fs.readFileSync(checkpoint).equals(before));
  // The legacy Excel CLI uses the same hash option and must also work.
  const wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([SABY_BULK_COLUMNS, ...general]),"Таблица");
  const xb=XLSX.write(wb,{type:"buffer",bookType:"xlsx",compression:true}),xf=path.join(dir,"general.xlsx");
  fs.writeFileSync(xf,xb);
  assert.equal(run(["import-bulk","--file",xf,"--region","Рязанская область","--scope","all","--expected-count","3",
    "--expected-sha256",hash(xb)])[0].inserted,3);
  const db=new DatabaseSync(database,{readOnly:true});
  try{
    assert.equal(db.prepare("PRAGMA quick_check").get().quick_check,"ok");
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
  }finally{db.close();}
});
