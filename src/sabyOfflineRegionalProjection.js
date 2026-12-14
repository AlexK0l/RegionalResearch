// Read-only forecast of the remaining DATA gaps, independent of the
// remaining visit cursor. A clone can apply accepted local observations
// even after its original two attempts were spent. The real result,
// pass state, receipt journals and source registry are never modified.
import {sabyInn,sabyEligibleRows,sabyWorkGaps,sabyFinancialGaps,reconcileStoredSabyPhones,applySabyEnrichment,
  sabyNameMatches,sabyStoredVehicleWorkbook} from "./sabyEnrichment.js";
import {companyEmailCell} from "./emailContact.js";
import {parsePhoneEntries} from "./phoneExport.js";
import {acceptedLegalStatusProof} from "./qualificationSafety.js";
import {applySabyRegistryNavigation} from "./sabyCompanyRegistry.js";
import {createSabyStage12PhoneClaims} from "./sabyStage12PhoneClaims.js";
import {planSabyLocalReceiptImport,sabyLocalReceiptDisposition} from "./sabyStage12LocalReplay.js";
import {planSabyRegistryBulkFields,applySabyRegistryBulkPlan,storedBulkRegistryConflicts} from "./sabyCompanyRegistryBulk.js";
import {sabyOfficialBulkOwner} from "./sabyOfficialBulkOwner.js";
import {sabyExistingBulkTargetKpp} from "./sabyCompanyRegistryBulkEvidence.js";
import {identityOgrns} from "./legalIdentity.js";
import {sameRegisteredName} from "./sabyIndependentNameBridge.js";
import {suspectedSabyWorkbookCategoryCap} from "./sabyWorkbookInventory.js";
import {storedSabyNavigationHint,sabyFleetScope,sabyVehicleCategoryScope,SABY_ALL_FLEETS_SCOPE,
  SABY_ALL_VEHICLE_CATEGORIES} from "./sabyVisitPolicy.js";
const sheets=["direct_buyers","intermediaries","leasing"];
const need=(v,c)=>{if(!v)throw Error("SABY_OFFLINE_PROJECTION_"+c);};
const phone=r=>parsePhoneEntries(r["Телефон"]).map(x=>x.phone);
const add=(o,k)=>{o[k]=(o[k]||0)+1;};
export async function projectSabyOfflineRegion({original,cursor,registry,local=null,receiptReader=null,receiptReaderFactory=null,bulkPolicy=null,
  candidateRows=()=>[],now=Date.now()}={}){
  need(registry&&sheets.every(k=>Array.isArray(original?.[k]))&&Array.isArray(cursor?.planned_inns)&&
    Array.isArray(cursor.attempted)&&Number.isFinite(now),"INPUT");
  const result=structuredClone(original),state=structuredClone(cursor),all=sheets.flatMap(k=>result[k]),
    restoredFrom=new Map(all.map(r=>[r,new Set(phone(r))]));
  need(all.length<=10000,"ROW_LIMIT");
  const allVehicles=sabyVehicleCategoryScope({},state)===SABY_ALL_VEHICLE_CATEGORIES;
  const entries=sabyEligibleRows(result,{includeAll:true,includeFinanceGaps:true,
    allCompanyFleets:sabyFleetScope({},state)===SABY_ALL_FLEETS_SCOPE}).eligible;
  const byInn=new Map(entries.map(e=>[sabyInn(e.row["ИНН"]),e]));
  const attempts=new Set(state.attempted),planned=new Set(state.planned_inns);
  const excluded=new Set(entries.filter(e=>acceptedLegalStatusProof(e.row)));
  const gap=e=>sabyWorkGaps(e,{allVehicleCategories:allVehicles});
  const fields=e=>{
    const f=sabyFinancialGaps(e.row);
    return {phones:!phone(e.row).length,emails:!companyEmailCell(e.row),
      revenue:f.revenue,employees:f.employees,fleet:gap(e).trucks};
  };
  const missing=e=>Object.values(fields(e)).some(Boolean);
  const summarize=()=>{
    const s={commercial:all.length,eligible:entries.length,unresolved:0,phones:0,emails:0,revenue:0,employees:0,fleet:0,
      fully_filled:0,unverified_owner:0};
    for(const e of entries){
      const f=fields(e);
      if(Object.values(f).some(Boolean))s.unresolved++;else s.fully_filled++;
      for(const k of Object.keys(f))s[k]+=Number(f[k]);
      if(e.row.__evidence?.saby?.inn!==sabyInn(e.row["ИНН"]))s.unverified_owner++;
    }
    return s;
  };
  const baseline=summarize(),beforeByInn=new Map(entries.map(e=>[e,fields(e)]));
  const restoration=reconcileStoredSabyPhones(result);
  const tracker=createSabyStage12PhoneClaims({result,tracked:state.xlsx_phone_additions,restoredFrom});
  let retractions=tracker.initialReconciliation().retracted;
  if(receiptReaderFactory)receiptReader=receiptReaderFactory(tracker.owners);
  const navigation=applySabyRegistryNavigation(registry,entries.filter(e=>!excluded.has(e)));
  const decisions=new Map(entries.map(e=>[e,{}]));
  const replay={same_sweep:{},historical:{},bulk:{}};
  const mark=(e,kind,status)=>{add(replay[kind],status);decisions.get(e)[kind]=status;};
  // This is a forecast only. In particular it must not write new
  // registry observations, ticket states, or even a temporary receipt.
  const accept=(entry,record,claimsRecord=record)=>{
    const old=phone(entry.row);
    tracker.observe(entry.row,claimsRecord);
    const a=applySabyEnrichment(entry.row,record,{phoneOwners:tracker.owners,transport:entry.transport});
    need(a.status==="ok","LOCAL_OWNER");
    retractions+=tracker.reconcile(entry.row,old).retracted;
  };
  const tickets=local?.items()||[],byTicket=new Map(tickets.map(t=>[t.owner.inn,t]));
  for(const t of tickets){
    const e=byInn.get(t.owner.inn);
    if(!e||!planned.has(t.owner.inn)||excluded.has(e)||t.state!=="parsed"||t.file_source)continue;
    const d=sabyLocalReceiptDisposition(e.row,t);
    if(d!=="local_import"){mark(e,"same_sweep",d);continue;}
    const cached=await local.cached(t.owner.inn);
    need(cached?.ticket.id===t.id,"LOCAL_RECEIPT");
    const plan=planSabyLocalReceiptImport({...cached,row:e.row,transport:e.transport,phoneOwners:tracker.owners});
    need(plan.record,"LOCAL_RECORD");
    accept(e,plan.record);
    if(plan.preserveVerifiedAt)e.row.__evidence.saby.verified_at=plan.preserveVerifiedAt;
    mark(e,"same_sweep","applied");
  }
  if(receiptReader)for(const e of entries){
    if(excluded.has(e)||!missing(e))continue;
    const p=await receiptReader.plan(e,gap(e));
    if(p.disposition==="replay"){accept(e,p.record,p.claimsRecord);mark(e,"historical","applied");}
    else mark(e,"historical",p.disposition);
  }
  if(bulkPolicy){
    for(const e of entries)for(const p of storedBulkRegistryConflicts(registry,e.row))tracker.blockBulkPhone(e.row,p);
    retractions+=tracker.reconcile(null,[]).retracted;
    for(const e of entries){
      if(excluded.has(e)||!missing(e))continue;
      const p=planSabyRegistryBulkFields({registry,row:e.row,phoneOwners:tracker.owners,policy:bulkPolicy,now});
      if(p.disposition!=="apply"){mark(e,"bulk",p.disposition);continue;}
      const old=phone(e.row),a=applySabyRegistryBulkPlan(e.row,p);
      if(!a){mark(e,"bulk","application_refused");continue;}
      tracker.observeBulk(e.row);
      retractions+=tracker.reconcile(e.row,old).retracted;
      mark(e,"bulk",p.official_owner?"applied_official_anchor":"applied_existing_owner");
    }
  }
  const after=summarize(),rows=[];
  for(const e of entries){
    const row=e.row,inn=sabyInn(row["ИНН"]),name=String(row["Организация"]||"").trim();
    const before=beforeByInn.get(e),remaining=fields(e),official=sabyOfficialBulkOwner(row,{now});
    const wb=sabyStoredVehicleWorkbook(row),cap=suspectedSabyWorkbookCategoryCap(wb);
    // Rows without any original or remaining data gaps and no
    // suspicious workbook do not need a detailed diagnostic.
    if(!Object.values(before).some(Boolean)&&!Object.values(remaining).some(Boolean)&&!cap.length)continue;
    const r=registry.resolve(row),native=registry.resolve(row,{navigationOnly:true}),t=byTicket.get(inn);
    // candidateRows deliberately returns redacted projections (no
    // phone/email strings, URLs, credentials, VINs or raw workbooks).
    const candidates=candidateRows(inn).map(c=>({...c,
      exact_name:sabyNameMatches(name,c.name),registered_name:sameRegisteredName(name,c.name),
      official_anchor_match:Boolean(official&&official.kpp===c.kpp&&official.ogrn===c.ogrn)}));
    rows.push({inn,name,missing_before:before,missing_after:remaining,legal_cessation:excluded.has(e),
      full_attempted:attempts.has("full:"+inn),retry_attempted:attempts.has("retry:"+inn),
      verified_saby:row.__evidence?.saby?.inn===inn,known_route:Boolean(storedSabyNavigationHint(row)),
      known_kpp:sabyExistingBulkTargetKpp(row),independent_ogrns:identityOgrns(row),
      official_anchor:official?{kpp:official.kpp,ogrn:official.ogrn}:null,
      registry_status:r.status,registry_reason:r.reason??null,navigation_status:native.status,
      candidates,receipt:t?{state:t.state,reason:t.reason??null,sections:t.selected_request?.sections??[],
        fleet_unavailable:t.selected_request?.fleet_unavailable===true}:null,
      decisions:decisions.get(e),suspected_category_cap:cap});
  }
  const delta=Object.fromEntries(["unresolved","phones","emails","revenue","employees","fleet"]
    .map(k=>[k,baseline[k]-after[k]]));
  return {baseline,after,delta,navigation,restoration,retractions,replay,rows,
    historical_policy_enabled:Boolean(receiptReader),bulk_policy_enabled:Boolean(bulkPolicy),
    read_only:true,crm_writes:0,receipt_writes:0,registry_writes:0,browser_visits:0,new_saves:0,openai_requests:0};
}
