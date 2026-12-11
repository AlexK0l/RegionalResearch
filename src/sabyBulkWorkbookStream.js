// The existing VPS installation includes .venv/bin/python + openpyxl.
// Use it only for regional workbooks above the ordinary 10k-row limit.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {spawn,spawnSync} from "node:child_process";
import readline from "node:readline";
import {normalizeSabyBulkRow} from "./sabyBulkCompanyWorkbook.js";
export function sabyBulkPython(env={}){
 const candidates=[env.SABY_CATALOG_PYTHON,env.EXCEL_PYTHON,
   path.resolve(".venv",process.platform==="win32"?"Scripts/python.exe":"bin/python3"),
   path.resolve(".venv",process.platform==="win32"?"Scripts/python.exe":"bin/python")];
 return candidates.find(p=>typeof p==="string"&&path.isAbsolute(p)&&fs.existsSync(p))||
   (process.platform==="win32"?"python":"python3");
}
// Check the dependency before a large provider order, not after it.
export function requireSabyBulkPython(python){
 const check=spawnSync(python,["-c","import openpyxl"],{timeout:10000,stdio:"ignore",windowsHide:true});
 if(check.status!==0)throw Error("SABY_BULK_STREAM_PYTHON_UNAVAILABLE");
}
export async function* streamSabyBulkWorkbook(filename,{python,expectedRows,rawRows=false}={}){
 if(!Number.isSafeInteger(expectedRows)||expectedRows<=0||expectedRows>100000)throw Error("SABY_BULK_STREAM_ROWS");
 const script=fileURLToPath(new URL("./sabyBulkWorkbookStream.py",import.meta.url));
 const proc=spawn(python,[script,filename,String(expectedRows)],{stdio:["ignore","pipe","pipe"],windowsHide:true,
   env:{...process.env,PYTHONIOENCODING:"utf-8",PYTHONUTF8:"1"}});
 // Never echo raw subprocess exceptions or spreadsheet contents.
 let code=null,failed=false,errorCode="";
 const done=new Promise(resolve=>{
   proc.on("error",()=>{failed=true;resolve();});
   proc.on("close",c=>{code=c;resolve();});
 });
 proc.stderr.on("data",chunk=>{
   if(errorCode.length<160)errorCode+=chunk.toString("utf8").slice(0,160);
 });
 const timer=setTimeout(()=>proc.kill(),360000);timer.unref?.();
 const lines=readline.createInterface({input:proc.stdout,crlfDelay:Infinity});
 let rows=0;
 try{
   for await(const line of lines){
     if(line.length>8*1024*1024||++rows>expectedRows)throw Error("SABY_BULK_STREAM_BOUNDS");
     const raw=JSON.parse(line);
     yield rawRows?raw:normalizeSabyBulkRow(raw);
   }
   await done;
   if(failed||code!==0||rows!==expectedRows){
     const m=errorCode.trim().match(/^SABY_BULK_STREAM_[A-Z_]{1,60}$/);
     throw Error(m?.[0]||"SABY_BULK_STREAM_INCOMPLETE");
   }
 }finally{
   clearTimeout(timer);lines.close();
   if(proc.exitCode===null&&proc.signalCode===null)proc.kill();
   await done;
 }
}
