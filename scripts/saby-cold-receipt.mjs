// Pure original-receipt checks shared by the read-only probe and the
// stopped-run profile verifier. Import no browser or test runner here.
import {createHash} from "node:crypto";
import {parseSabyExportPilot} from "../src/sabyExportPilot.js";
import {takeSabyRejectedLabels} from "../src/sabyExportWorkbook.js";
const mismatch="SABY_EXPORT_IDENTITY_MISMATCH_FULL_SHORT_NAME";
const digest=b=>createHash("sha256").update(b).digest("hex");
const check=(ok,code)=>{if(!ok)throw Error("COLD_"+code);};

export function inspectFile(t,r,bytes,evidence){
  check(t.state==="fallback"&&t.reason==="parse_failed"&&r.version===1&&r.reason===mismatch&&
    /^[a-f0-9]{64}$/.test(t.receipt_key)&&r.receipt_key===t.receipt_key&&t.id===r.id&&
    t.owner.inn===r.inn&&bytes.length===r.byte_count&&digest(bytes)===r.file_sha256,"DIAG_FILE_BINDING");
  const parse=owner=>parseSabyExportPilot(bytes,owner,t,evidence);
  try{parse(t.owner);}
  catch(e){
    check(e.message===mismatch&&e.nameReview,"DIAG_REJECTION_CHANGED");
    const sheet=takeSabyRejectedLabels(e);
    check(sheet&&sheet.inn===t.owner.inn&&sheet.kpp===t.owner.kpp,"DIAG_SHEET_OWNER");
    return {sheet,flags:e.nameReview,owner:t.owner,verify(proof){
      check(proof.ok&&proof.ogrn&&proof.alias&&digest(bytes)===r.file_sha256,"DIAG_PROOF");
      const parsed=parse({...t.owner,ogrn:proof.ogrn,registered_alias:proof.alias});
      const a=parsed.identity;
      return parsed.file_sha256===r.file_sha256&&a?.basis==="about_inn_kpp_independent_registered_names"&&
        a.inn===sheet.inn&&a.kpp===sheet.kpp&&a.ogrn===sheet.ogrn&&digest(bytes)===r.file_sha256;
    }};
  }
  throw Error("COLD_DIAG_REJECTION_CHANGED");
}
