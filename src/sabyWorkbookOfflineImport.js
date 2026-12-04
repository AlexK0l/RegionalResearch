// Import already-available files into a private copy of the regional
// commercial result. No browser, receipt transition, paid stage or
// production write. Use existing whole-region phone ownership rules.
import {createHash} from "node:crypto";
import {importSabyWorkbookBytes} from "./sabyWorkbookFirstRecord.js";
import {sabyInn,sabyEligibleRows,sabyStoredSectionCoverage,sabyNameMatches} from "./sabyEnrichment.js";
import {safeSabyNavigationUrl,storedSabyNavigationHint} from "./sabyVisitPolicy.js";
import {sameSabyExportVerifiedOwner} from "./sabyExportOwnerRecovery.js";
import {applySabyWorkbookRegionRecords} from "./sabyWorkbookFirstRegion.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_OFFLINE_IMPORT_"+c);};
const hash=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
export function storedSabyWorkbookImportOwner(row){
  const inn=sabyInn(row?.["ИНН"]),name=String(row?.["Организация"]||"").trim(),s=row?.__evidence?.saby;
  const h=storedSabyNavigationHint(row);
  const known=sabyStoredSectionCoverage(row).trusted&&s?.inn===inn&&s.kpp&&s.source_url?s:
    h?.inn===inn&&sabyNameMatches(name,h.name)?h:null;
  if(!known)return null;
  const owner={inn,name,kpp:known.kpp,source_url:known.source_url,verified:true,verified_at:known.verified_at};
  return sameSabyExportVerifiedOwner(owner,owner)&&safeSabyNavigationUrl(owner.source_url)===owner.source_url?owner:null;
}
export async function importSabyWorkbookRegion({result,files,importedAt=new Date().toISOString()}={}){
  need(["direct_buyers","intermediaries","leasing"].every(k=>Array.isArray(result?.[k]))&&
    Array.isArray(files)&&files.length>=1&&files.length<=1000&&new Set(files.map(x=>x.inn)).size===files.length,"CONFIG");
  need(files.every(f=>Buffer.isBuffer(f.bytes)&&f.bytes.length>0&&f.bytes.length<=32*1024*1024)&&
    files.reduce((n,f)=>n+f.bytes.length,0)<=128*1024*1024,"AGGREGATE_SIZE");
  const output=structuredClone(result);
  const plan=sabyEligibleRows(output,{includeAll:true,includeFinanceGaps:true,allCompanyFleets:true});
  const byInn=new Map(plan.eligible.map(e=>[sabyInn(e.row["ИНН"]),e.row])),entries=[],records=new Map(),index=[],reports=[];
  for(const f of files){
    const row=byInn.get(f.inn);need(row&&/^\d{10}$/.test(f.inn)&&Buffer.isBuffer(f.bytes)&&
      /^[a-f0-9]{64}$/.test(f.sha256||"")&&createHash("sha256").update(f.bytes).digest("hex")===f.sha256,"FILE");
    // A caller can supply a prior independently verified owner from a
    // validated historical journal; the CLI below uses only existing
    // stored owner evidence. Never derive the expected owner from XLSX.
    const owner=f.owner??storedSabyWorkbookImportOwner(row);
    need(sameSabyExportVerifiedOwner(owner,owner),"OWNER");
    const prepared=importSabyWorkbookBytes({bytes:f.bytes,row,owner,selection:f.selection,importedAt,
      sections:{contacts:true,financials:true,trucks:true}});
    const x={version:1,inn:f.inn,route:"operator_supplied",reason:prepared.reason,record:prepared.record};
    entries.push({inn:f.inn,row});records.set(f.inn,x);index.push({inn:f.inn,sha:hash(x),route:x.route,reason:x.reason});
    reports.push({inn:f.inn,reason:prepared.reason,reported_vehicles:prepared.reported_vehicles,
      model_rows:prepared.known_models,fallback:prepared.fallback});
  }
  // Validate ALL files/owners before applying any row. If one fails,
  // the original result and all previously supplied files are intact.
  const stats=await applySabyWorkbookRegionRecords({result:output,entries,index,readRecord:async inn=>records.get(inn)});
  return {result:output,report:{version:1,scope:"offline_operator_workbooks",files:reports,...stats,
    original_result_changed:false,receipt_replay_authorized:false,production_sqlite_writes:0,new_exports:0,openai_requests:0}};
}
