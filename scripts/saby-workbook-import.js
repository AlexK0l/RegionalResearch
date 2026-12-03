#!/usr/bin/env node
// Offline source file import; can be run on an ordinary local machine
// with project dependencies. No Saby account, service stop, SQLite or
// API credentials required. Outputs the original CRM workbook layout.
import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import {importSabyWorkbookRegion} from "../src/sabyWorkbookOfflineImport.js";
import {normalizeSabyExportSelection} from "../src/sabyExportPolicy.js";
import {buildWorkbookBuffer} from "../src/xlsx.js";
import {decorateCompanyBasisForExport} from "../src/companyBasisNarrative.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_OFFLINE_IMPORT_"+c);};
const arg=k=>process.argv.find(x=>x.startsWith("--"+k+"="))?.slice(k.length+3);
async function read(file,max){
  const st=await fs.lstat(file);need(st.isFile()&&st.size>0&&st.size<=max,"FILE_SIZE");
  const bytes=await fs.readFile(file);need(bytes.length===st.size,"FILE_CHANGED");return bytes;
}
async function main(){
  const source=arg("input"),manifest=arg("manifest"),out=arg("out");
  if(process.argv.includes("--help")){
    console.log("Offline: --input=/private/result.json --manifest=/private/workbooks.json --out=/private/new-output-dir");
    console.log('Manifest: {"version":1,"files":[{"inn":"10-digit INN","file":"local.xlsx","sha256":"64 hex","selection":{"format":"xlsx","sections":["О компании","Автопарк компании"]}}]}');
    return;
  }
  need([source,manifest,out].every(x=>path.isAbsolute(x||"")),"PATH");
  const root=await fs.realpath(path.dirname(manifest)),m=JSON.parse((await read(manifest,1024*1024)).toString("utf8"));
  need(m.version===1&&Array.isArray(m.files)&&m.files.length>=1&&m.files.length<=1000,"MANIFEST");
  const result=JSON.parse((await read(source,64*1024*1024)).toString("utf8")),files=[];
  let total=0;
  for(const f of m.files){
    need(/^\d{10}$/.test(f.inn||"")&&typeof f.file==="string"&&f.file===path.basename(f.file)&&
      /\.xlsx$/i.test(f.file)&&/^[a-f0-9]{64}$/.test(f.sha256||"")&&normalizeSabyExportSelection(f.selection),"MANIFEST_FILE");
    const bytes=await read(path.join(root,f.file),32*1024*1024);
    need(createHash("sha256").update(bytes).digest("hex")===f.sha256,"FILE_HASH");
    total+=bytes.length;need(total<=128*1024*1024,"AGGREGATE_SIZE");
    files.push({inn:f.inn,bytes,sha256:f.sha256,selection:f.selection});
  }
  const x=await importSabyWorkbookRegion({result:result.final_result??result,files});
  // Write a new exclusive output directory only after all imports pass.
  await fs.mkdir(out,{mode:0o700});
  await fs.writeFile(path.join(out,"regional-result.json"),JSON.stringify(x.result,null,2)+"\n",{flag:"wx",mode:0o600});
  await fs.writeFile(path.join(out,"regional-result.xlsx"),buildWorkbookBuffer(decorateCompanyBasisForExport(x.result)),{flag:"wx",mode:0o600});
  await fs.writeFile(path.join(out,"report.json"),JSON.stringify(x.report,null,2)+"\n",{flag:"wx",mode:0o600});
  console.log("[SABY_OFFLINE_IMPORT_RESULT] "+JSON.stringify(x.report));
}
main().catch(e=>{console.error("[SABY_OFFLINE_IMPORT_FAILED] "+(/^SABY_EXPORT_[A-Z_]{1,120}$/.test(e?.message||"")?e.message:"REDACTED_FAILURE"));process.exitCode=2;});
