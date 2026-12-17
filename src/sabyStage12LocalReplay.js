// Local data plane for the rebuilt Stage12. The receipt journal is
// independent of the regional attempt cursor. A parsed report must not
// require another live visit simply because a checkpoint stopped before
// applying it, or because a previous visit already consumed its budget.
import {sabyInn,sabyNameMatches,sabyStoredSectionCoverage,sabyFinancialGaps} from "./sabyEnrichment.js";
import {sameSabyExportVerifiedOwner} from "./sabyExportOwnerRecovery.js";
import {safeSabyNavigationUrl} from "./sabyVisitPolicy.js";
import {compareSabyVerifiedFleetDetail} from "./sabyFleetRouteContinuity.js";
import {buildSabyWorkbookFirstRecord} from "./sabyWorkbookFirstRecord.js";
import {validSabyFinancialEvidence} from "./sabyFinancials.js";
import {parsePhoneEntries} from "./phoneExport.js";
import {companyEmailCell} from "./emailContact.js";
import {sabyBulkOwnerConflict} from "./sabyCompanyRegistryBulkEvidence.js";

const hex=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const date=v=>typeof v==="string"&&Number.isFinite(Date.parse(v));
export function sabyLocalReceiptDisposition(row,ticket){
  const owner={...ticket?.owner,verified:true},old=row?.__evidence?.saby;
  if(ticket?.state!=="parsed"||ticket.file_source||!hex(ticket.file_sha256)||
    !sameSabyExportVerifiedOwner(owner,owner)||sabyInn(row?.["ИНН"])!==owner.inn||
    !sabyNameMatches(row?.["Организация"],owner.name)||sabyBulkOwnerConflict(row,owner)||
    (String(row?.["КПП"]??"").trim()&&String(row["КПП"]).trim()!==owner.kpp))return "owner_conflict";
  // A local replay cannot replace existing evidence from an uncertain
  // or different owner. Do not use a route merely because INN matches.
  if(old&&(!sabyStoredSectionCoverage(row).trusted||old.inn!==owner.inn||
    (old.kpp&&old.kpp!==owner.kpp)||!safeSabyNavigationUrl(old.source_url)||
    !compareSabyVerifiedFleetDetail(old.source_url,owner.source_url).ok||
    !date(old.verified_at)))return "owner_conflict";
  const hint=row?.__evidence?.saby_navigation_hint;
  if(hint?.inn===owner.inn&&((hint.kpp&&hint.kpp!==owner.kpp)||
    !safeSabyNavigationUrl(hint.source_url)||!compareSabyVerifiedFleetDetail(hint.source_url,owner.source_url).ok))
    return "owner_conflict";
  const prior=[old?.workbook_import?.file_sha256,old?.workbook_fleet?.file_sha256].filter(v=>v!=null);
  if(prior.some(h=>h!==ticket.file_sha256))return "different_workbook";
  if(old?.workbook_import?.file_sha256===ticket.file_sha256&&old.kpp===owner.kpp)
    return "already_applied";
  return "local_import";
}

export function remainingSabyLocalReceiptSections(row,sections){
  const finance=sabyFinancialGaps(row);
  return {...sections,
    ...(sections.contacts?{freshContactFields:{phones:sections.freshContactFields?.phones!==false&&parsePhoneEntries(row["Телефон"]).length===0,
      emails:sections.freshContactFields?.emails!==false&&!companyEmailCell(row)}}:{}),
    ...(sections.financials?{freshFinancialFields:{revenue:finance.revenue,employees:finance.employees}}:{})};
}

// Produce the existing production import record, not an alternative
// parser or new proof. The caller must apply it via the regional phone
// claim policy and checkpoint it. No attempted key or section budget is
// touched. The original observation timestamp remains the source time.
export function planSabyLocalReceiptImport({row,transport,ticket,observation,phoneOwners,importedAt}={}){
  const disposition=sabyLocalReceiptDisposition(row,ticket);
  if(disposition!=="local_import")return {disposition};
  const old=row.__evidence?.saby;
  const owner={...ticket.owner,verified:true};
  const plan=buildSabyWorkbookFirstRecord({row,owner,ticket,observation,phoneOwners,importedAt,
    sections:{contacts:true,financials:true,trucks:transport===true}});
  // An older parsed file can add missing facts, but it must not replace
  // independently newer finance or card timestamps. Visible stage10
  // numbers are already preserved by applySabyEnrichment.
  const newer=old&&Date.parse(old.verified_at)>Date.parse(plan.record.collected_at);
  if(newer){
    const financials=validSabyFinancialEvidence(old.financials);
    if(financials)plan.record.financials=validSabyFinancialEvidence({...plan.record.financials,...financials})??{status:"missing"};
  }
  return {disposition,record:plan.record,preserveVerifiedAt:newer?old.verified_at:null};
}
