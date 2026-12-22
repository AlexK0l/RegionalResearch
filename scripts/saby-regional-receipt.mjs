// The first regional worker persisted intent but no provider key. A
// matching file can be audited separately without releasing its guard.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {openCatalogDocument} from "../src/sabyBulkCatalogUi.js";
import {locateRegionalReceipt} from "../src/sabyRegionalReceipt.js";
import {regionalBytes} from "../src/sabyRegionalLimits.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_RECEIPT_"+c);};
const hash=x=>createHash("sha256").update(x).digest("hex");
const source="73bdfa75a8533c46c1ec45de791ad877f8f51b71";
const invocation="a34840f116514e4a9e5789ded85926ee";
const originUnit="rr-saby-large-1797855781.service";
const count=231992;
const region="Рязанская область";

export function readPreviousBatch(text){
  need(text.length<2*1024*1024,"JOURNAL_SIZE");
  const entries=text.split(/\r?\n/).filter(Boolean).map(line=>{
    const item=JSON.parse(line),at=Math.floor(Number(item.__REALTIME_TIMESTAMP)/1000);
    need((item._SYSTEMD_INVOCATION_ID===invocation||item._SYSTEMD_UNIT===originUnit)&&
      (!item._SYSTEMD_INVOCATION_ID||item._SYSTEMD_INVOCATION_ID===invocation)&&
      Number.isSafeInteger(at)&&Math.abs(at-1797855781000)<3600000,"JOURNAL_SOURCE");
    const [tag,...rest]=item.MESSAGE.split(" ");
    const body=rest.join(" ");
    return {tag,at,body,data:body.startsWith("{")?JSON.parse(body):{}};
  });
  const one=(tag,predicate=()=>true)=>{
    const rows=entries.filter(e=>e.tag===tag&&predicate(e.data));
    need(rows.length===1,"JOURNAL_INCOMPLETE");
    return rows[0];
  };
  need(one("BATCH_LOCKED").body===source&&one("BATCH_PIN").data.scope===region,"VERSION");
  const auth=one("BATCH_AUTHORIZED"),request=one("BATCH_UI",s=>s.stage==="excel_requested");
  const restore=one("BATCH_UI",s=>s.operation==="RESTORE_FILTER"&&s.status==="start");
  const result=one("BATCH_ACQUIRED"),end=one("BATCH_PRESERVED").data;
  need(auth.data.matched===count&&auth.data.selected===count&&auth.data.max_orders===1&&request.data.selected===count&&
    auth.at<=request.at&&request.at-auth.at<=120000&&request.at<=restore.at&&restore.at<=result.at&&
    result.data.code==="SABY_DIRECT_CATALOG_DOWNLOAD"&&end.intent===true&&end.pending===true&&end.restore_pending===false&&
    end.receipts===310&&end.cursor===true&&end.result===true,"JOURNAL_SCOPE");
  const elapsed=restore.at-request.at;
  return {count,from:auth.at,to:request.at,wait_ms:elapsed,timeout_window_reached:elapsed>=720000,
    processing_seen:entries.some(e=>e.data.stage==="excel_processing"),
    downloaded_seen:entries.some(e=>e.data.stage==="excel_downloaded")};
}
function local(file,max){
  const s=fs.lstatSync(file);
  need(s.isFile()&&s.nlink===1&&s.uid===process.getuid()&&s.size>0&&s.size<=max&&
    fs.realpathSync(file)===file,"LOCAL_FILE");
  return s;
}
function json(file){
  local(file,16384);
  return JSON.parse(fs.readFileSync(file,"utf8"));
}
export function pinRegionalOrder({ledger,records,account,cycleId,marker,pin}){
  const order=records[0],intent=json(marker);
  need(records.length===1&&order.regional===true&&order.scope==="all"&&order.region===region&&
    order.count===count&&order.matchedCount===count&&order.phase==="pending"&&order.reserved===true&&
    order.account===account&&order.cycleId===cycleId&&intent.account===account&&intent.cycleId===cycleId&&
    intent.count===count&&intent.filterDigest===order.filterDigest,"NOT_EXACT_PENDING");
  const key=hash(JSON.stringify([account,cycleId,order.key]));
  const folder=path.join(ledger,key),file=path.join(folder,"state.json"),pending=path.join(ledger,"pending-"+account+".json");
  need(json(pending).ledgerKey===key&&fs.readdirSync(folder).length===1,"UNEXPECTED_ARTIFACT");
  for(const p of [file,marker,pending]){
    const at=local(p,16384).mtimeMs;
    need(at>=pin.from-15000&&at<=pin.to+2000,"INTENT_TIME");
  }
  return hash(JSON.stringify([pin,...[file,marker,pending].map(p=>hash(fs.readFileSync(p)))]));
}
async function digest(file){
  const size=local(file,regionalBytes(count)).size,h=createHash("sha256");
  let n=0;
  for await(const part of fs.createReadStream(file)){
    n+=part.length;need(n<=size,"SIZE");h.update(part);
  }
  need(n===size,"SIZE");
  return h.digest("hex");
}
export async function inspectExistingRegion({env,account,pin,binding,folder,session,check,announce,project}){
  await check();
  const {sabyBulkPython,requireSabyBulkPython,streamSabyBulkWorkbook}=await import("../src/sabyBulkWorkbookStream.js");
  const {openSabyCompanyRegistry}=await import("../src/sabyCompanyRegistry.js");
  const {SABY_EXPORT_UI:ui}=await import("../src/sabyExportVisibleUi.js");
  const {write}=await import("./saby-ryazan-cold.mjs");
  const file=path.join(folder,"companies.xlsx"),meta=path.join(folder,"candidate.json");
  const python=sabyBulkPython(env);
  requireSabyBulkPython(python);
  const space=fs.statfsSync(folder);
  need(space.bavail*space.bsize>3200*1024*1024,"SPACE");
  if(!fs.existsSync(meta)){
    need(!fs.existsSync(file),"UNBOUND_FILE");
    const observation=await session(async({page})=>{
      await check();
      await openCatalogDocument(page);
      return locateRegionalReceipt({page,ui,pin,check,announce,onFile:async(filename,proof)=>{
        fs.copyFileSync(filename,file,fs.constants.COPYFILE_EXCL);
        fs.chmodSync(file,0o600);
        const fd=fs.openSync(file,"r");
        try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
        write(meta,{version:1,binding,proof,digest:await digest(file)},{once:true});
      }});
    },{env,acceptDownloads:true});
    announce("LOCATE",{...observation,new_orders:0});
    if(observation.status!=="staged")return observation;
  }
  await check();
  const saved=json(meta);
  need(saved.version===1&&saved.binding===binding&&/^[a-f0-9]{64}$/.test(saved.proof?.key)&&
    (saved.proof.timed===true||saved.proof.scoped===true)&&saved.digest===await digest(file),"CANDIDATE_CHANGED");
  // No synthetic receipt or replacement for the pending ledger. Index
  // only this candidate in its own SQLite file, with exact row count.
  const filename=path.join(folder,"candidate.sqlite");
  const registry=openSabyCompanyRegistry({account,filename});
  try{
    let observed=0;
    const rows=async function*(){
      for await(const row of streamSabyBulkWorkbook(file,{python,expectedRows:count,rawRows:true})){
        if(++observed%25000===0)announce("ROWS",{observed,expected:count});
        yield row;
      }
    };
    let imported;
    try{
      imported=await registry.importRegionalBulkRows({scope:"all",region,digest:saved.digest,
        observedAt:new Date(pin.to).toISOString(),rowCount:count,rows:rows()});
    }catch(error){
      announce("FILE_REFUSED",{observed,expected:count,retained:true});
      throw error;
    }
    const summary=registry.summary();
    need(summary.sources===1&&imported.stats?.raw_rows===count&&imported.stats.accepted_rows>0&&
      imported.stats.accepted_rows===summary.observations&&saved.digest===await digest(file),"INCOMPLETE");
    await check();
    const projection=project(registry);
    write(path.join(folder,"projection.json"),{kind:"uncommitted_saby_history_candidate",
      binding,sha256:saved.digest,stats:imported.stats,...projection});
    announce("CANDIDATE",{...summary,...imported.stats,reused:imported.already_imported,coverage:projection.coverage,
      delta:projection.delta,pending_unchanged:true});
    return {status:"candidate_checked",pending:true};
  }finally{registry.close();}
}
