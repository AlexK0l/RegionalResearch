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
  const files=fs.readdirSync(dir),seeds=run.seed_index??[];
  need(Array.isArray(seeds)&&seeds.length<=1000&&new Set(seeds.map(x=>x.inn)).size===seeds.length&&
    same(seeds,report.seed_index??[])&&(run.input_sha256===undefined||hex(run.input_sha256)&&
      run.input_sha256===report.input_sha256)&&same(run.retired_experiments??[],report.retired_experiments??[]),"SEED_MANIFEST");
  for(const s of seeds){
    need(/^\d{10}$/.test(s.inn)&&hex(s.sha)&&["archived_export","operator_supplied"].includes(s.route)&&
      !ledger.items.some(t=>t.owner.inn===s.inn),"SEED_SCOPE");
    const x=load("seed-"+s.inn+".json");
    need(x.inn===s.inn&&x.route===s.route&&hash(x)===s.sha&&x.record?.identity?.inn===s.inn&&
      x.record.identity.verified===true&&x.provenance?.file_sha256===x.record.workbook_import?.file_sha256,"SEED_HASH");
  }
  need(!files.some(n=>n.endsWith(".tmp")),"PARTIAL_WRITE");
  const routes=report.route_index??[];
  need(run.route_policy===undefined||run.route_policy==="workbook_first_visible_complete_v1"&&
    report.route_policy===run.route_policy&&Array.isArray(routes)&&new Set(routes.map(x=>x.inn)).size===routes.length,"ROUTE_MANIFEST");
  for(const r of routes){
    need(excel.includes(r.inn)&&hex(r.sha)&&["card","excel"].includes(r.route),"ROUTE_INDEX");
    const x=load("route-"+r.inn+".json");
    need(x.inn===r.inn&&hash(x)===r.sha&&x.owner?.inn===r.inn&&x.owner.verified===true&&
      x.decision?.route===r.route&&x.decision.policy===run.route_policy&&
      (r.route==="excel"?ledger.items.some(t=>t.owner.inn===r.inn):!ledger.items.some(t=>t.owner.inn===r.inn)&&
        report.row_index.some(z=>z.inn===r.inn&&z.route==="card_visible")),"ROUTE_BINDING");
  }
  if(run.route_policy)need(ledger.items.every(t=>routes.some(r=>r.inn===t.owner.inn&&r.route==="excel"))&&
    report.row_index.filter(x=>x.route==="card_visible").every(x=>routes.some(r=>r.inn===x.inn&&r.route==="card")),"ROUTE_COVERAGE");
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
    if(f.startsWith("seed-"))need(seeds.some(s=>f==="seed-"+s.inn+".json"),"ORPHAN");
    if(f.startsWith("route-"))need(routes.some(r=>f==="route-"+r.inn+".json"),"ORPHAN");
  }
  return {owners:ledger.items.map(t=>t.owner.inn),receiptKeys:ledger.items.map(t=>t.receipt_key),
    companies:ids.length,parsed:ledger.items.filter(t=>t.state==="parsed").length,
    fallback:ledger.items.filter(t=>t.state==="fallback").length};
}
