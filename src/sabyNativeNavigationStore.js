// Account-scoped navigation registry derived from SMALL native receipt
// ledgers, not large SQLite regional payloads or workbook observations.
// Every reserved owner had fresh card/INN/name/KPP proof at reservation.
// These are only hints: destination identity must be freshly verified.
import fs from "node:fs/promises";
import path from "node:path";
import {createHash} from "node:crypto";
import {createSabyExportQueue} from "./sabyExportQueue.js";
import {createSabyHistoricalNavigationIndex} from "./sabyHistoricalNavigation.js";
import {sabyInn} from "./sabyEnrichment.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_NATIVE_NAVIGATION_"+c);};
const uuid=x=>/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x||"");
export async function loadSabyNativeNavigation({directory,account,selected}={}){
  need(path.isAbsolute(directory||"")&&typeof account==="string"&&account.trim()&&
    Array.isArray(selected)&&selected.length<=20000,"CONFIG");
  const targets=selected.filter(e=>/^\d{10}$/.test(sabyInn(e.row?.["ИНН"])||"")),
    byInn=new Map(targets.map(e=>[sabyInn(e.row["ИНН"]),e.row]));
  need(byInn.size===targets.length,"DUPLICATE_TARGET");
  const root=path.join(directory,createHash("sha256").update(account.trim().toLowerCase()).digest("hex"));
  const idx=createSabyHistoricalNavigationIndex(),projected=[];
  let ledger_sweeps=0,ledger_items=0,scan_bytes=0;
  const result=()=>{
    if(projected.length)idx.addResult({direct_buyers:projected,intermediaries:[],leasing:[]});
    const plan=idx.plan(targets);
    // Historical navigation hints can never displace a separately
    // stored explicit row KPP. Treat that discrepancy as a conflict.
    plan.hints=plan.hints.filter(h=>{
      const kpp=String(byInn.get(h.inn)?.["КПП"]??"").trim();
      if(kpp&&kpp!==h.kpp){plan.summary.blocked++;return false;}
      return true;
    });
    plan.summary.reusable=plan.hints.length;
    return {...plan,ledger_sweeps,ledger_items,scan_bytes};
  };
  if(!byInn.size)return result();
  for(const d of [directory,root]){
    let s;try{s=await fs.lstat(d);}catch(e){if(e?.code==="ENOENT")return result();throw e;}
    need(s.isDirectory()&&await fs.realpath(d)===d,"PATH");
  }
  const dirs=(await fs.readdir(root,{withFileTypes:true})).filter(x=>x.name.startsWith("sweep-"));
  need(dirs.length<=1024&&dirs.every(x=>x.isDirectory()&&uuid(x.name.slice(6))),"SWEEP_LIMIT");
  const receiptKeys=new Set();
  for(const entry of dirs){
    const dir=path.join(root,entry.name),file=path.join(dir,"ledger.json");
    need(await fs.realpath(dir)===dir,"SWEEP_PATH");
    const stat=await fs.lstat(file);
    need(stat.isFile()&&stat.size>0&&stat.size<=64*1024*1024,"FILE");
    scan_bytes+=stat.size;
    // Refuse the ENTIRE projection if a bound prevents inspecting an
    // account ledger. Do not select a hint while a skipped source
    // might contain a contradictory owner.
    need(scan_bytes<=128*1024*1024,"SCAN_LIMIT");
    const ledger=createSabyExportQueue({snapshot:JSON.parse(await fs.readFile(file,"utf8")),maxPending:2,
      persist:async()=>{throw Error("READ_ONLY_NAVIGATION");}}).snapshot();
    ledger_sweeps++;ledger_items+=ledger.items.length;
    need(ledger_items<=100000,"ITEM_LIMIT");
    for(const t of ledger.items){
      if(t.receipt_key){need(!receiptKeys.has(t.receipt_key),"DUPLICATE_RECEIPT");receiptKeys.add(t.receipt_key);}
      const o=t.owner;
      if(!byInn.has(o.inn))continue;
      need(projected.length<50000,"OWNER_LIMIT");
      // Do not copy contacts, financial facts, receipt keys or workbook
      // data. Unknown submission cannot be treated as a completed job;
      // its previously verified owner is nevertheless a navigation
      // observation and can also block a contradictory route.
      projected.push({"ИНН":o.inn,"Организация":o.name,__evidence:{saby_navigation_hint:{
        inn:o.inn,name:o.name,kpp:o.kpp,source_url:o.source_url,verified_at:o.verified_at}}});
    }
  }
  return result();
}
