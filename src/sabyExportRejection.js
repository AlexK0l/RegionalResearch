// Optional diagnostics for new rejected downloads; legacy fallback
// tickets did not persist this file. Never infer identity from its hash.
import fs from "node:fs";
import path from "node:path";
export function validateSabyExportRejections(dir,items,read){
  for(const name of fs.readdirSync(dir)){
    if(!name.startsWith("rejected-"))continue;
    const id=name.match(/^rejected-([a-f0-9-]{36})\.json$/)?.[1];
    const t=items.find(x=>x.id===id);
    const r=read(path.join(dir,name)).value;
    if(!t||t.state!=="fallback"||!["parse_failed","file_mismatch"].includes(t.reason)||
      !t.receipt_key||r.version!==1||r.id!==t.id||r.inn!==t.owner.inn||
      r.receipt_key!==t.receipt_key||!(/^(?:SABY_EXPORT_[A-Z_]{1,90}|REDACTED_FAILURE)$/.test(r.reason||""))||
      t.reason==="file_mismatch"&&r.reason!=="SABY_EXPORT_FILE_MISMATCH"||
      !/^[a-f0-9]{64}$/.test(r.file_sha256||"")||!Number.isSafeInteger(r.byte_count)||
      r.byte_count<0||r.byte_count>32*1024*1024)throw Error("SABY_EXPORT_REJECTED_ARTIFACT");
  }
}
