// Cross-research reuse of an original, immutable, automated workbook.
// Registry rows are an index, not independent proof of a historical file.
// Re-read the exact native receipt and its validated observation before
// applying anything. Bulk positives can never satisfy a vehicle gap.
import fs from "node:fs";
import path from "node:path";
import {sabyRegistryRuntimeConfig} from "./sabyCompanyRegistryRuntime.js";
import {openSabyCompanyRegistry} from "./sabyCompanyRegistry.js";
import {readSabyStage12LocalReceipts} from "./sabyStage12ExportStore.js";
import {planSabyLocalReceiptImport,sabyLocalReceiptDisposition} from "./sabyStage12LocalReplay.js";
import {normalizeSabyWorkbookFleet} from "./sabyWorkbookInventory.js";
import {sameSabyExportVerifiedOwner} from "./sabyExportOwnerRecovery.js";
import {compareSabyVerifiedFleetDetail} from "./sabyFleetRouteContinuity.js";
import {sabyInn,sabyFinancialGaps} from "./sabyEnrichment.js";
import {validSabyFinancialEvidence} from "./sabyFinancials.js";
import {parsePhoneEntries} from "./phoneExport.js";
import {companyEmailCell} from "./emailContact.js";
const uuid=x=>typeof x==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const label=x=>String(x??"").trim();

export function sabyRegistryReceiptMaxAgeDays(env={}){
  // Explicit opt-in; zero is the default. Acceptance/retry runs used for
  // measuring the old owner pipeline must keep their original workload.
  if(["full","retry"].includes(env.SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE)||
    env.SABY_INTERNAL_OWNER_ACCEPTANCE_FIRST_PASS==="true")return 0;
  const n=Number(env.SABY_COMPANY_REGISTRY_RECEIPT_MAX_AGE_DAYS??0);
  return Number.isInteger(n)&&n>=1&&n<=90?n:0;
}
export function createSabyRegistryReceiptReplay({env=process.env,sweepId,now=Date.now(),
  phoneOwners=new Map()}={}){
  const maxAgeDays=sabyRegistryReceiptMaxAgeDays(env);
  if(!maxAgeDays||!uuid(sweepId)||!Number.isFinite(now))return null;
  const cfg=sabyRegistryRuntimeConfig(env);
  if(!cfg||!fs.existsSync(cfg.filename))return null;
  const registry=openSabyCompanyRegistry({...cfg,readOnly:true}),cache=new Map();
  const directory=path.resolve(env.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports");
  const fresh=value=>{
    const stamp=Date.parse(value);
    return Number.isFinite(stamp)&&stamp<=now&&now-stamp<=maxAgeDays*86400000;
  };
  async function ledger(id){
    if(cache.has(id))return cache.get(id);
    // Keep an explicit bound; a large history is ordinary live fallback,
    // not permission to load every old inventory or replay an old Save.
    if(cache.size>=32)return null;
    const value=await readSabyStage12LocalReceipts({directory,account:env.SABY_LOGIN,sweepId:id});
    cache.set(id,value);return value;
  }
  async function plan(entry,gaps){
    const row=entry?.row,inn=sabyInn(row?.["ИНН"]);
    const skip=reason=>({disposition:reason});
    // A genuinely new research row has no accepted previous Saby record.
    // In-progress rows keep their existing current-sweep replay policy.
    // Never use an older report to replace newer card observations.
    if(!row||!entry.transport||!gaps?.trucks||row.__evidence?.saby)return skip("not_needed");
    try{
      const resolved=registry.resolve(row);
      if(resolved.status!=="matched"||resolved.fleet!=="positive"||!resolved.hint)
        return skip(resolved.status==="review"?"owner_conflict":"no_receipt");
      const candidates=resolved.observations.filter(x=>
        x.fleet_status==="reported_positive"&&fresh(x.verified_at)&&
        ["receipt","live_card"].includes(x.source.kind));
      if(!candidates.length)return skip("no_receipt");
      if(candidates.length>8)return skip("history_conflict");
      const accepted=[];
      for(const candidate of candidates){
        const source=candidate.source;
        const detail=registry.observation({sourceId:source.id,payloadHash:source.payload_hash});
        const receipt=detail?.raw?.receipt,imported=detail?.raw?.workbook_import;
        const wb=normalizeSabyWorkbookFleet(detail?.raw?.workbook_fleet);
        if(!wb||wb.file_source!=="automated"||!fresh(wb.owner_verified_at)||
          imported?.file_source!=="automated"||imported.file_sha256!==wb.file_sha256||
          imported.owner_verified_at!==wb.owner_verified_at)continue;
        const origin=source.kind==="receipt"?receipt?.sweep_id:source.source_ref?.split(":")[0];
        if(!uuid(origin)||origin===sweepId)continue;
        if(source.kind==="receipt"&&(source.source_ref!==origin||receipt?.state!=="parsed"||
          !uuid(receipt.ticket_id)||receipt.file_sha256!==wb.file_sha256))return skip("receipt_conflict");
        if(source.kind==="live_card"&&source.source_ref!==origin+":"+inn)return skip("receipt_conflict");
        const local=await ledger(origin);
        const cached=await local?.cached(inn);
        if(!cached)continue;
        const ticket=cached.ticket,owner={...ticket.owner,verified:true};
        if(!sameSabyExportVerifiedOwner(owner,owner)||!fresh(owner.verified_at)||!fresh(ticket.updated_at)||
          Date.parse(ticket.updated_at)<Date.parse(owner.verified_at)||
          ticket.file_sha256!==wb.file_sha256||owner.verified_at!==wb.owner_verified_at||
          owner.kpp!==resolved.kpp||detail.inn!==owner.inn||detail.kpp!==owner.kpp||
          !compareSabyVerifiedFleetDetail(detail.route,owner.source_url).ok||
          !compareSabyVerifiedFleetDetail(resolved.hint.source_url,owner.source_url).ok||
          (source.kind==="receipt"&&ticket.id!==receipt.ticket_id)||
          sabyLocalReceiptDisposition(row,ticket)!=="local_import")
          return skip("receipt_conflict");
        const plan=planSabyLocalReceiptImport({...cached,row,transport:true,phoneOwners});
        const report=normalizeSabyWorkbookFleet(plan.record?.workbook_fleet);
        if(!report||report.file_sha256!==wb.file_sha256||
          JSON.stringify(report.groups)!==JSON.stringify(wb.groups))
          return skip("receipt_conflict");
        accepted.push({origin,source,ticket,record:plan.record});
      }
      if(!accepted.length)return skip("no_receipt");
      if(new Set(accepted.map(x=>x.ticket.file_sha256)).size!==1)return skip("history_conflict");
      accepted.sort((a,b)=>Date.parse(b.ticket.updated_at)-Date.parse(a.ticket.updated_at));
      const {origin,source,ticket,record}=accepted[0];
      // A newer independent inventory or partial observation must not be
      // displaced by this older workbook, even when total counts agree.
      // Later navigation or contact-only updates are not fleet evidence.
      // A later reference to the identical workbook remains compatible.
      const newer=resolved.observations.filter(x=>x.source.kind!=="bulk"&&
        Date.parse(x.verified_at)>Date.parse(ticket.updated_at)&&
        ["verified_positive","partial_positive","reported_positive"].includes(x.fleet_status));
      if(newer.length>8||newer.some(x=>x.fleet_status!=="reported_positive"))return skip("history_conflict");
      for(const x of newer){
        const body=registry.observation({sourceId:x.source.id,payloadHash:x.source.payload_hash});
        const later=normalizeSabyWorkbookFleet(body?.raw?.workbook_fleet);
        if(!later||later.file_sha256!==ticket.file_sha256)return skip("history_conflict");
      }
      // The registry can contain competing claims outside this region.
      // Retain every claim in the original immutable observation and
      // register its regional claims, but never promote a globally
      // disputed number to the new row's accepted Saby phone evidence.
      const originalPhones=record.contacts.phones||[];
      const allowed=new Set(resolved.phones);
      const phones=parsePhoneEntries(row["Телефон"]).length?[]:
        originalPhones.filter(p=>allowed.has(p)&&
          (!phoneOwners.has(p)||[...phoneOwners.get(p)].every(r=>r===row)));
      const emails=companyEmailCell(row)?[]:record.contacts.emails||[];
      const claimsRecord={...record,contacts:{...record.contacts,phones:originalPhones}};
      record.contacts={status:phones.length||emails.length?"collected":"missing",phones,emails,phone_details:[]};
      const missing=sabyFinancialGaps(row),finance=validSabyFinancialEvidence(record.financials);
      record.financials=validSabyFinancialEvidence({status:"collected",
        ...(missing.revenue&&finance?.revenue_rub!=null?{revenue_rub:finance.revenue_rub,revenue_year:finance.revenue_year}:{}),
        ...(missing.employees&&finance?.employees!=null?{employees:finance.employees}:{})})??{status:"missing"};
      // Reported rows retain original source/owner timestamps; local
      // application is NOT a fresh card visit or a new receipt.
      record.workbook_import={...record.workbook_import,registry_reuse:{
        version:1,source_id:source.id,payload_hash:source.payload_hash,origin_sweep_id:origin,
        ticket_id:ticket.id,source_observed_at:ticket.updated_at,
        owner_verified_at:ticket.owner.verified_at,max_age_days:maxAgeDays}};
      return {disposition:"replay",record,claimsRecord};
    }catch{
      // Missing/tampered/corrupt historical sources never consume work
      // or close a data gap. The existing live workflow is the fallback.
      return skip("historical_unavailable");
    }
  }
  return {plan,close:()=>registry.close(),maxAgeDays};
}
