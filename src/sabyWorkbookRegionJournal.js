// Terminal read-only validation of the new isolated regional run.
// Unknown or incomplete receipts remain a global no-new-Save guard.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {createSabyExportQueue} from "./sabyExportQueue.js";
import {readSabyResumeFile} from "./sabyExportResume.js";
import {validateSabyReceiptSidecars} from "./sabyExportReceiptAudit.js";
import {validateSabyExportRejections} from "./sabyExportRejection.js";
import {sabyNameMatches} from "./sabyEnrichment.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_WORKBOOK_REGION_JOURNAL_"+c);};
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const hash=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
export function auditSabyWorkbookRegionJournal(dir){
  need(fs.lstatSync(dir).isDirectory(),"DIRECTORY");
  const load=n=>readSabyResumeFile(path.join(dir,n)).value;
  const run=load("run.json"),report=load("report.json"),saved=load("ledger.json");
  const ledger=createSabyExportQueue({snapshot:saved,maxPending:1,persist:async()=>{}}).snapshot();
  const ids=run.companies,excel=run.excel_inns,card=run.card_inns;
  need(run.version===1&&run.strategy==="workbook_first_region_v1"&&/^[a-f0-9]{40}$/.test(run.commit)&&
    hex(run.source_sha256)&&run.max_pending===1&&Array.isArray(ids)&&ids.length<=10000&&
    ids.every(i=>/^(?:\d{10}|\d{12})$/.test(i))&&new Set(ids).size===ids.length&&
    Array.isArray(excel)&&excel.every(i=>/^\d{10}$/.test(i)&&ids.includes(i))&&
    Array.isArray(card)&&card.every(i=>ids.includes(i))&&new Set([...excel,...card]).size===ids.length&&
    excel.length+card.length===ids.length,"MANIFEST");
  need(report.version===1&&report.scope===run.strategy&&report.commit===run.commit&&report.source_sha256===run.source_sha256&&
    report.complete===true&&report.stopped===null&&report.production_sqlite_writes===0&&report.openai_requests===0&&
    report.scheduled===ids.length&&report.processed===ids.length&&report.unprocessed?.length===0&&
    Array.isArray(report.row_index)&&report.row_index.length===ids.length&&
    new Set(report.row_index.map(r=>r.inn)).size===ids.length&&report.row_index.every(r=>ids.includes(r.inn)&&hex(r.sha))&&
    ledger.items.every(t=>excel.includes(t.owner.inn)&&hex(t.receipt_key)&&
      (t.state==="parsed"||t.state==="fallback"&&["parse_failed","file_mismatch","export_failed"].includes(t.reason))),
    "UNRESOLVED");
  need(same(report.receipts,ledger.items.map(t=>({inn:t.owner.inn,state:t.state,reason:t.reason??null}))),"STATES");
  const files=fs.readdirSync(dir);
  need(!files.some(n=>n.endsWith(".tmp")),"PARTIAL_WRITE");
  validateSabyReceiptSidecars(dir,ledger.items,files,readSabyResumeFile);
  validateSabyExportRejections(dir,ledger.items,readSabyResumeFile);
  for(const entry of report.row_index){
    const row=load("record-"+entry.inn+".json");
    need(row.version===1&&row.inn===entry.inn&&hash(row)===entry.sha&&
      (!row.record||row.record.identity?.verified===true&&row.record.identity.inn===entry.inn),"ROW_HASH");
    const t=ledger.items.find(x=>x.owner.inn===entry.inn);
    if(t?.state==="parsed"){
      const o=load("observation-"+t.id+".json");
      need(o.file_sha256===t.file_sha256&&o.identity?.status==="matched_export"&&o.identity.inn===t.owner.inn&&
        o.identity.kpp===t.owner.kpp&&sabyNameMatches(t.owner.name,o.identity.name)&&
        row.record?.workbook_import?.file_sha256===t.file_sha256&&
        row.record.identity.kpp===t.owner.kpp&&row.record.source_url===t.owner.source_url,"WORKBOOK");
    }else need(!row.record?.workbook_import,"UNBOUND_WORKBOOK");
  }
  for(const f of files){
    const o=/^observation-([a-f0-9-]{36})\.json$/.exec(f),r=/^record-(\d{10}|\d{12})\.json$/.exec(f);
    if(f.startsWith("observation-"))need(o&&ledger.items.some(t=>t.id===o[1]&&t.state==="parsed"),"ORPHAN");
    if(f.startsWith("record-"))need(r&&ids.includes(r[1]),"ORPHAN");
  }
  return {owners:ledger.items.map(t=>t.owner.inn),receiptKeys:ledger.items.map(t=>t.receipt_key),
    companies:ids.length,parsed:ledger.items.filter(t=>t.state==="parsed").length,
    fallback:ledger.items.filter(t=>t.state==="fallback").length};
}
