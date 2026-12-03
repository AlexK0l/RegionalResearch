// Regional Excel-first data path. Uses the existing exact-owner serial
// native-export adapter, one outstanding receipt, and ordinary card
// collection only for gaps. No database or browser setup in this module.
// Durable per-owner sidecars permit two-pass whole-region phone claims.
import {createHash} from "node:crypto";
import {runSabyExportPipeline} from "./sabyExportPipeline.js";
import {buildSabyWorkbookFirstRecord,mergeSabyWorkbookCardFallback} from "./sabyWorkbookFirstRecord.js";
import {sabyInn,sabyNameMatches,isSabyProfileUrl,sabyEligibleRows,sabyWorkGaps,sabyHasWork,
  sabyStoredSectionCoverage,applySabyEnrichment,sabyStoredVehicleWorkbook} from "./sabyEnrichment.js";
import {parsePhoneEntries} from "./phoneExport.js";
import {acceptedLegalStatusProof} from "./qualificationSafety.js";
import {projectSaby187Acceptance} from "./sabyExportAcceptance.js";
import {validSabyExportDeferredReview,isSabyExportDeferredReason} from "./sabyExportDeferred.js";
import {SABY_WORKBOOK_VISIBLE_POLICY} from "./sabySelectiveExportPolicy.js";
import {verifiedSabyVehicleFleet} from "./sabyVehicleInventory.js";
import {sameSabyExportVerifiedOwner} from "./sabyExportOwnerRecovery.js";
const sheets=["direct_buyers","intermediaries","leasing"];
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_WORKBOOK_REGION_"+c);};
const hash=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const any=s=>s.contacts||s.financials||s.trucks;
const own=(record,row)=>record?.identity?.verified===true&&record.identity.inn===sabyInn(row["ИНН"])&&
  sabyNameMatches(record.identity.name,row["Организация"])&&isSabyProfileUrl(record.source_url);
const mask=g=>({contacts:g.contacts,financials:g.financials,trucks:g.trucks});
// Actual eight completed transfers in the stopped overlap trial spent
// 157018 ms in prepare + generation alone. This is a planning estimate,
// NOT a guaranteed bound or a live timing result. Do not equate it with
// the complete 648-owner target or silently call a serial run a 5x win.
export function describeSabySerialTransferBudget(exports){
  need(Number.isSafeInteger(exports)&&exports>=0&&exports<=10000,"TRANSFER_BUDGET");
  const mean=157018/8,estimate=Math.round(exports*mean);
  return {planned_exports:exports,observed_reference_exports:8,observed_mean_prepare_generation_ms:Math.round(mean),
    illustrative_serial_prepare_generation_ms:estimate,illustrative_exceeds_7h_div_5:estimate>5040000,
    illustrative_exceeds_8h_div_5:estimate>5760000,includes_search_download_repair:false,
    measured_current_region:false};
}
export function planSabyWorkbookRegion(result,{excludedInns=[],seedRecords=[]}={}){
  need(sheets.every(s=>Array.isArray(result?.[s]))&&Array.isArray(excludedInns)&&
    excludedInns.every(x=>/^\d{10}$/.test(x)),"PLAN");
  const seeded=prepareSeedPlanningRows(result,seedRecords),
    e=sabyEligibleRows(seeded.result,{includeAll:true,includeFinanceGaps:true,allCompanyFleets:true}),excluded=new Set(excludedInns);
  const entries=e.eligible.filter(x=>!acceptedLegalStatusProof(x.row)).flatMap(entry=>{
    const sections=mask(sabyWorkGaps(entry,{allVehicleCategories:true}));
    if(!any(sections))return [];
    const inn=sabyInn(entry.row["ИНН"]);
    return [{inn,name:String(entry.row["Организация"]).trim(),row:seeded.originals.get(inn)??entry.row,sections,
      route:inn.length===10&&sections.trucks&&!excluded.has(inn)?"excel":"card"}];
  });
  need(entries.length<=10000,"REGION_LIMIT");
  return {entries,seedEntries:seeded.entries,invalid:e.invalid.length,duplicate:e.duplicates.length,
    already_complete:e.eligible.length-entries.length,
    excel:entries.filter(e=>e.route==="excel"),card:entries.filter(e=>e.route==="card")};
}
function claim(map,phone,row){
  if(!map.has(phone))map.set(phone,new Set());map.get(phone).add(row);
}
function rowClaims(result){
  const map=new Map();
  for(const s of sheets)for(const row of result[s]){
    for(const {phone} of parsePhoneEntries(row["Телефон"]))claim(map,phone,row);
    if(sabyStoredSectionCoverage(row).contacts)for(const p of row.__evidence.saby.phones||[])
      for(const {phone} of parsePhoneEntries(p))claim(map,phone,row);
  }
  return map;
}
function recordClaims(map,record,row){
  if(record?.contacts?.status==="collected")for(const p of record.contacts.phones||[])
    for(const {phone} of parsePhoneEntries(p))claim(map,phone,row);
}
// Compute the remaining tasks using temporary row copies of only the
// seeded owners. Do not assign new phones in the real result until all
// live and archival claims have been collected together.
function prepareSeedPlanningRows(result,seeds){
  need(Array.isArray(seeds)&&seeds.length<=1000&&new Set(seeds.map(x=>x.inn)).size===seeds.length,"SEEDS");
  const originals=new Map(),entries=[];
  if(!seeds.length)return {result,originals,entries};
  const eligible=sabyEligibleRows(result,{includeAll:true,includeFinanceGaps:true,allCompanyFleets:true}).eligible;
  const byInn=new Map(eligible.map(e=>[sabyInn(e.row["ИНН"]),e.row])),copies=new Map();
  for(const s of seeds){
    const row=byInn.get(s.inn);
    need(row&&!acceptedLegalStatusProof(row)&&s.version===1&&["archived_export","operator_supplied"].includes(s.route)&&
      own(s.record,row)&&s.record.workbook_import&&s.provenance?.file_sha256===s.record.workbook_import.file_sha256,"SEED_OWNER");
    originals.set(s.inn,row);copies.set(row,structuredClone(row));entries.push({inn:s.inn,row});
  }
  const planning={...result};
  for(const s of sheets)planning[s]=result[s].map(row=>copies.get(row)??row);
  const claims=rowClaims(planning);
  for(const s of seeds)recordClaims(claims,s.record,copies.get(originals.get(s.inn)));
  for(const s of seeds)need(applySabyEnrichment(copies.get(originals.get(s.inn)),s.record,
    {phoneOwners:claims,transport:true}).status==="ok","SEED_APPLICATION");
  return {result:planning,originals,entries};
}
function newCardResult(row,record,elapsedMs,{strict=false}={}){
  const p=projectSaby187Acceptance(record,row,elapsedMs,{requireRepairOwner:strict});
  if(p.status!=="verified"||!own(record,row))return null;
  const old=row.__evidence?.saby;
  if(old?.inn===p.inn&&old.kpp&&record.identity.kpp&&old.kpp!==record.identity.kpp)return null;
  return record;
}
// Use exactly the stored, validated source records for both claim
// collection and application. A later fresh competing phone cannot win
// by traversal order. Existing visible phones are not removed.
export async function applySabyWorkbookRegionRecords({result,entries,index,readRecord,seedRecords=[]}={}){
  const claims=rowClaims(result),byInn=new Map(entries.map(e=>[e.inn,e]));
  const read=async item=>{
    const x=await readRecord(item.inn);
    need(x?.inn===item.inn&&hash(x)===item.sha&&byInn.has(x.inn)&&
      (!x.record||own(x.record,byInn.get(x.inn).row)),"RECORD_HASH");
    return x;
  };
  for(const s of seedRecords){need(byInn.has(s.inn)&&own(s.record,byInn.get(s.inn).row),"SEED_OWNER");
    recordClaims(claims,s.record,byInn.get(s.inn).row);}
  for(const item of index){
    const x=await read(item);if(x.record)recordClaims(claims,x.record,byInn.get(x.inn).row);
  }
  const applied=new Set();let phoneConflicts=0,reportedCompanies=0,reportedVehicles=0,reportedModels=0;
  let phonesAdded=0,emailsAdded=0,revenuesAdded=0,employeesAdded=0;
  const apply=x=>{
    if(!x.record)return;
    const entry=byInn.get(x.inn),r=applySabyEnrichment(entry.row,x.record,{phoneOwners:claims,transport:true});
    need(r.status==="ok","APPLICATION");applied.add(x.inn);phoneConflicts+=r.phoneConflicts||0;
    phonesAdded+=Number(r.phoneAdded);emailsAdded+=Number(r.emailAdded);
    revenuesAdded+=Number(r.revenueAdded);employeesAdded+=Number(r.employeesAdded);
  };
  for(const s of seedRecords)apply(s);
  for(const item of index)apply(await read(item));
  for(const inn of applied){const f=sabyStoredVehicleWorkbook(byInn.get(inn).row);
    if(f){reportedCompanies++;reportedVehicles+=f.count;reportedModels+=f.model_rows;}}
  return {applied:applied.size,phone_conflicts:phoneConflicts,phones_added:phonesAdded,emails_added:emailsAdded,
    revenues_added:revenuesAdded,employees_added:employeesAdded,
    reported_companies:reportedCompanies,reported_vehicles:reportedVehicles,reported_models:reportedModels};
}
export async function runSabyWorkbookFirstRegion({result,excludedInns=[],seedRecords=[],adapter,parse,collectOnCard,collectCard,
  persistLedger,persistObservation,persistRejected=null,persistRecord,readRecord,beforeCompany=async()=>{},
  readRoutingEvidence=null,persistRoute=null,
  classifyCardError=()=>null,onDiagnostic=()=>{},signal=null,allowCardOnlyAfterDefiniteFailure=true}={}){
  need(["openVerified","prepareExport","submit","poll","download","takeCompletedCard","currentPage"]
    .every(k=>typeof adapter?.[k]==="function")&&adapter.maxPending===1&&
    [parse,collectOnCard,collectCard,persistLedger,persistObservation,persistRecord,readRecord,beforeCompany,
      classifyCardError,onDiagnostic].every(f=>typeof f==="function")&&
    (persistRejected===null||typeof persistRejected==="function")&&
    (readRoutingEvidence===null&&persistRoute===null||typeof readRoutingEvidence==="function"&&
      typeof persistRoute==="function"&&typeof adapter.takeUnsubmittedCard==="function"),"CONFIG");
  // This is the isolated private regional result, never the active
  // production checkpoint. No mutation until the all-owner claim pass.
  const plan=planSabyWorkbookRegion(result,{excludedInns,seedRecords}),byInn=new Map(plan.entries.map(e=>[e.inn,e]));
  const claims=rowClaims(result),index=[],seen=new Set();
  for(const s of seedRecords)recordClaims(claims,s.record,plan.seedEntries.find(e=>e.inn===s.inn).row);
  const begin=performance.now();
  const abort=()=>{if(signal?.aborted)throw Error("JOB_CANCELLED");};
  const save=async(entry,record,route,reason,fields={})=>{
    abort();need(!seen.has(entry.inn)&&(!record||own(record,entry.row)),"OUTCOME_OWNER");
    const x={version:1,inn:entry.inn,route,reason,record:record??null,...fields};
    await persistRecord(x);index.push({inn:x.inn,sha:hash(x),route,reason});seen.add(x.inn);
    if(record)recordClaims(claims,record,entry.row);
    onDiagnostic({stage:"workbook_region_owner",inn:entry.inn,route,reason,
      reported_rows:record?.workbook_fleet?.count??null,unknown_models:record?.workbook_fleet?
        record.workbook_fleet.count-record.workbook_fleet.model_rows:null,
      processed:index.length,scheduled:plan.entries.length});
  };
  const fullMask=sections=>({...sections,optimized:true,combinedDetails:true,fullCard:true,allVehicleCategories:true});
  const runCard=async entry=>{
    abort();await beforeCompany(entry);
    let r=null,reason="card_fields_collected";const started=performance.now();
    try{
      r=newCardResult(entry.row,await collectCard(entry,fullMask(entry.sections)),Math.max(1,Math.round(performance.now()-started)));
      if(!r)reason="card_owner_unverified";
    }catch(error){
      const code=await classifyCardError(error,{row:{inn:entry.inn,name:entry.name}});
      if(!isSabyExportDeferredReason(code))throw error;
      reason=code;
    }
    await save(entry,r,"card",reason);
  };
  let transfer=null,stopped=null;
  const routeIndex=[],visibleRecords=new Map();
  const routing=readRoutingEvidence?{
    policy:SABY_WORKBOOK_VISIBLE_POLICY,
    readEvidence:readRoutingEvidence,needsFleet:row=>byInn.get(row.inn).sections.trucks,
    persistRoute:async({owner,decision})=>{
      const x={version:1,inn:owner.inn,owner,decision};
      await persistRoute(x);routeIndex.push({inn:x.inn,sha:hash(x),route:decision.route});
    },
    collectCard:async({owner,row,decision,card,page})=>{
      const entry=byInn.get(row.inn),fleet=verifiedSabyVehicleFleet(decision.visible_fleet);
      need(fleet&&decision.reason==="already_mounted_complete_inventory"&&
        sameSabyExportVerifiedOwner(owner,card?.owner)&&page.url()===owner.source_url&&
        await card.verifyOwner()===true,"VISIBLE_CARD_OWNER");
      // The exact mounted inventory was independently validated before
      // any menu/Save. Retain it even if the contact/finance panel later
      // fails. Do not reopen a fleet drawer just to duplicate this read.
      const current={source:"SABY",source_url:owner.source_url,verified_navigation_url:owner.source_url,
        identity:{inn:owner.inn,name:owner.name,kpp:owner.kpp,verified:true},repair_owner_proof:owner,
        collected_at:new Date().toISOString(),contacts:{status:"missing",phones:[],emails:[]},
        financials:{status:"missing"},trucks:{status:"missing"},vehicle_fleet:fleet,errors:[]};
      const sections={...entry.sections,trucks:false};
      let record=current;
      if(any(sections)){
        try{
          const extra=await collectOnCard(entry,card,fullMask(sections));
          const p=projectSaby187Acceptance(extra,entry.row,1,{requireRepairOwner:true});
          if(p.status==="verified"&&p.owner.kpp===owner.kpp&&p.owner.source_url===owner.source_url){
            record={...current,contacts:extra.contacts??current.contacts,financials:extra.financials??current.financials,
              errors:[...(extra.errors||[])],collected_at:extra.collected_at,repair_owner_proof:extra.repair_owner_proof};
          }
        }catch(error){
          const code=await classifyCardError(error,{row:{inn:entry.inn,name:entry.name}});
          if(!isSabyExportDeferredReason(code)){
            await save(entry,current,"card_visible","visible_fleet_saved_before_systemic_error");
            throw error;
          }
        }
      }
      const projection=projectSaby187Acceptance(record,entry.row,1,{requireRepairOwner:true});
      need(projection.status==="verified"&&projection.owner.source_url===owner.source_url,"VISIBLE_CARD_PROJECTION");
      visibleRecords.set(row.inn,record);return projection;
    },
    persistCard:async({owner,decision})=>{
      const entry=byInn.get(owner.inn),record=visibleRecords.get(owner.inn);
      need(record,"VISIBLE_CARD_RECORD");visibleRecords.delete(owner.inn);
      await save(entry,record,"card_visible",decision.reason);
    }
  }:null;
  // A durable empty ledger is required even if every legal owner needs
  // only contacts/finance or is already present in prior experiments.
  if(plan.excel.length){
    transfer=await runSabyExportPipeline({
      companies:plan.excel.map(({inn,name})=>({inn,name})),adapter,maxPending:1,pollMs:250,maxIdlePolls:200,maxConsecutiveDeferred:10,
      ...(routing?{selectiveRouting:routing}:{}),
      parse,persistLedger,persistObservation,persistRejected,
      beforeCompany:async row=>{abort();await beforeCompany(byInn.get(row.inn));},
      classifyCardError,
      persistDeferred:async review=>save(byInn.get(review.inn),null,"review",review.reason),
      onDiagnostic,
      afterTerminal:async(ticket,o)=>{
        abort();
        const entry=byInn.get(ticket.owner.inn),owner={...ticket.owner,verified:true};
        // A terminal parse failure can use the original card ONCE.
        // An unknown/pending receipt never reaches this callback.
        if(!o){
          const c=await adapter.takeCompletedCard(ticket);
          let record=null;
          if(c)record=newCardResult(entry.row,await collectOnCard(entry,c,fullMask(entry.sections)),1,{strict:true});
          await save(entry,record,"card_fallback",record?"workbook_rejected_card_collected":"workbook_rejected_card_unavailable");
          return;
        }
        const prepared=buildSabyWorkbookFirstRecord({row:entry.row,owner,observation:o,ticket,
          sections:entry.sections,phoneOwners:claims});
        let record=prepared.record,fallbackStatus="not_needed";
        if(any(prepared.fallback)){
          let c=null,supplement=null;
          try{c=await adapter.takeCompletedCard(ticket);}
          catch(error){await save(entry,record,"excel","fallback_cleanup_failed",{fallback:prepared.fallback});throw error;}
          if(c){
            try{supplement=await collectOnCard(entry,c,fullMask(prepared.fallback));}
            catch(error){
              const code=await classifyCardError(error,{row:{inn:entry.inn,name:entry.name}});
              if(!validSabyExportDeferredReview({inn:entry.inn,reason:code})){
                // Preserve validated XLSX fields before stopping the
                // entire session on a systemic repair failure.
                await save(entry,record,"excel","fallback_systemic",{fallback:prepared.fallback});
                throw error;
              }
            }
          }
          const merged=mergeSabyWorkbookCardFallback({row:entry.row,owner,plan:prepared,card:supplement});
          record=merged.record;fallbackStatus=merged.reason;
        }
        await save(entry,record,"excel",prepared.reason,{fallback:prepared.fallback,fallback_status:fallbackStatus});
        // Clear the last completed transfer before switching from the
        // export UI to ordinary card-only tasks. This is receipt cleanup,
        // not another fleet collection. Save the valid XLSX first.
        if(!any(prepared.fallback)&&plan.card.length&&ticket.owner.inn===plan.excel.at(-1)?.inn)
          await adapter.takeCompletedCard(ticket);
      }});
    stopped=transfer.stopped;
    // Do not continue browser activity after an unresolved receipt or
    // service/auth/storage failure. A positively terminal export failure
    // without an in-session completed-card handoff can use an ordinary
    // card read once, only if the entire export queue finished safely.
    if(!stopped&&allowCardOnlyAfterDefiniteFailure){
      for(const t of transfer.ledger.items.filter(t=>t.state==="fallback"&&!seen.has(t.owner.inn)))
        await runCard(byInn.get(t.owner.inn));
    }
  }else await persistLedger({version:3,max_pending:1,export_request:{format:"xlsx",sections:["О компании","Автопарк компании"]},items:[]});
  if(!stopped){
    try{for(const entry of plan.card)await runCard(entry);}
    catch{stopped="card_fallback_systemic";}
  }
  const allEntries=[...new Map([...plan.seedEntries,...plan.entries].map(e=>[e.inn,e])).values()];
  const applied=await applySabyWorkbookRegionRecords({result,entries:allEntries,index,readRecord,seedRecords});
  const unknown=plan.entries.filter(e=>!seen.has(e.inn)).map(e=>e.inn);
  const deferred=allEntries.filter(e=>sabyHasWork(sabyWorkGaps({row:e.row,transport:true},{allVehicleCategories:true}))).length;
  return {version:1,scope:"workbook_first_region_v1",scheduled:plan.entries.length,
    planned_excel:plan.excel.length,planned_card:plan.card.length,invalid:plan.invalid,duplicate:plan.duplicate,
    processed:index.length,unprocessed:unknown,remaining_gaps:deferred,complete:!stopped&&!unknown.length,
    stopped,wall_ms:Math.max(1,Math.round(performance.now()-begin)),row_index:index,
    ...(seedRecords.length?{seeded_companies:seedRecords.length,seed_index:seedRecords.map(s=>({inn:s.inn,sha:hash(s),route:s.route}))}:{}),
    ...(routing?{route_policy:SABY_WORKBOOK_VISIBLE_POLICY,route_index:routeIndex,
      visible_card_companies:index.filter(x=>x.route==="card_visible").length,actual_receipt_count:transfer?.ledger.items.length??0}:{}),
    receipts:transfer?.ledger.items.map(t=>({inn:t.owner.inn,state:t.state,reason:t.reason??null}))||[],
    ...applied,production_sqlite_writes:0,openai_requests:0};
}
