#!/usr/bin/env node
// Full-sized regional remaining-gap sweep, not a 30-owner pilot.
// Read only the saved checkpoint; private new journal + normal final
// XLSX layout. The existing wrapper holds the idle/exclusive lease.
// No production SQLite writes, paid research, or receipt replay.
import fs from "node:fs/promises";
import path from "node:path";
import {DatabaseSync} from "node:sqlite";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {setTimeout as sleep} from "node:timers/promises";
import {fileURLToPath} from "node:url";
import {auditCompletedSabyExports} from "../src/sabyExportCompleted.js";
import {loadRetiredWorkbookSeeds} from "../src/sabyRetiredWorkbookSeeds.js";
import {planSabyWorkbookRegion,runSabyWorkbookFirstRegion,describeSabySerialTransferBudget} from "../src/sabyWorkbookFirstRegion.js";
import {createSabyExportQueue} from "../src/sabyExportQueue.js";
import {readSabyResumeFile} from "../src/sabyExportResume.js";
import {createSabySerialExportAdapter} from "../src/sabyExportSerialAdapter.js";
import {prepareSabyIsolatedExportSession} from "../src/sabyExportIsolatedSession.js";
import {sabySingleVisitCollectionSettings} from "../src/sabyExportSingleVisit.js";
import {parseSabyExportPilot} from "../src/sabyExportPilot.js";
import {isSabyExportDeferredReason} from "../src/sabyExportDeferred.js";
import {decorateCompanyBasisForExport} from "../src/companyBasisNarrative.js";
import {buildWorkbookBuffer} from "../src/xlsx.js";
import {createSabyHistoricalNavigationIndex,withSabyHistoricalNavigationHint} from "../src/sabyHistoricalNavigation.js";
import {readSabyVehicleSummary} from "../src/sabyVehicleSummary.js";
import {verifiedSabyVehicleFleet} from "../src/sabyVehicleInventory.js";
import {SABY_WORKBOOK_VISIBLE_POLICY} from "../src/sabySelectiveExportPolicy.js";
const APP="/opt/regionalresearch",BASE="fcc849f05bfc4089fcdd4775ff34dd72041269e0";
const has=k=>process.argv.includes("--"+k),arg=k=>process.argv.find(x=>x.startsWith("--"+k+"="))?.slice(k.length+3);
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_WORKBOOK_REGION_"+c);};
const sha=v=>createHash("sha256").update(v).digest("hex");
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const emit=(stage,obj)=>console.log("["+stage+"] "+JSON.stringify(obj));
const cmd=(p,a)=>{const r=spawnSync(p,a,{encoding:"utf8",timeout:10000});need(r.status===0&&!r.error,"GUARD");return r.stdout.trim();};
async function write(dir,name,value,{replace=false,binary=false}={}){
  const dst=path.join(dir,name),tmp=dst+".tmp",h=await fs.open(tmp,"wx",0o600);
  try{await h.writeFile(binary?value:JSON.stringify(value,null,2)+"\n");await h.sync();}finally{await h.close();}
  if(replace)await fs.rename(tmp,dst);
  else {await fs.link(tmp,dst);await fs.unlink(tmp);}
  const d=await fs.open(dir,"r");try{await d.sync();}finally{await d.close();}
}
function source(region){
  const db=new DatabaseSync(APP+"/data/checkpoints.sqlite",{readOnly:true});
  try{
    db.exec("PRAGMA query_only=ON; PRAGMA busy_timeout=5000;");
    const m=db.prepare("SELECT id,region,updated_at,length(CAST(payload AS BLOB)) AS bytes FROM research_checkpoints WHERE region=? AND phase='completed' AND status='completed' ORDER BY updated_at DESC,id ASC LIMIT 1").get(region);
    need(m&&m.bytes>0&&m.bytes<=64*1024*1024,"CHECKPOINT");
    const x=db.prepare("SELECT payload FROM research_checkpoints WHERE id=? AND region=? AND phase='completed' AND status='completed' AND length(CAST(payload AS BLOB))<=?").get(m.id,region,64*1024*1024);
    need(x?.payload&&Buffer.byteLength(x.payload)===m.bytes,"CHECKPOINT_CHANGED");
    const cp=JSON.parse(x.payload);need(cp.region===region&&cp.phase==="completed","CHECKPOINT_REGION");
    const nav=createSabyHistoricalNavigationIndex();
    const latest=db.prepare("SELECT region,MAX(updated_at) AS latest FROM research_checkpoints WHERE phase='completed' AND status='completed' GROUP BY region ORDER BY latest DESC,region ASC LIMIT 12").all();
    const otherMeta=db.prepare("SELECT id,length(CAST(payload AS BLOB)) AS bytes FROM research_checkpoints WHERE region=? AND phase='completed' AND status='completed' ORDER BY updated_at DESC,id ASC LIMIT 1");
    const otherRead=db.prepare("SELECT payload FROM research_checkpoints WHERE id=? AND region=? AND phase='completed' AND status='completed' AND length(CAST(payload AS BLOB))<=?");
    nav.addResult(cp.final_result);
    // One bounded historical payload at a time; only navigation hints,
    // never transfer finance, fleet or contact data from other regions.
    for(const {region:other} of latest.filter(z=>z.region!==region).slice(0,11)){
      try{const meta=otherMeta.get(other);if(!meta||meta.bytes<=0||meta.bytes>64*1024*1024)continue;
        const raw=otherRead.get(meta.id,other,64*1024*1024);if(!raw?.payload)continue;
        const prior=JSON.parse(raw.payload);if(prior.region===other)nav.addResult(prior.final_result);
      }catch{/* Historical hint unavailable: ordinary search remains. */}
    }
    return {checkpoint:m.id,source_sha256:sha(x.payload),result:cp.final_result,navigation:nav};
  }finally{db.close();}
}
async function main(){
  const code=path.resolve(fileURLToPath(new URL("..",import.meta.url))),root=path.dirname(code),
    out=arg("out"),region=arg("region"),rev=arg("expected-sha");
  need(process.platform==="linux"&&code===path.join(root,"code")&&root===await fs.realpath(root)&&
    path.dirname(root)==="/var/tmp"&&/^saby-export-190\.[A-Za-z0-9]+$/.test(path.basename(root))&&
    path.dirname(out||"")===root&&/^result-workbook-region-\d{9,12}$/.test(path.basename(out||""))&&
    region&&region.length<=100&&/^[a-f0-9]{40}$/.test(rev||""),"PATH");
  need(cmd("git",["-C",APP,"rev-parse","HEAD"])===BASE&&cmd("git",["-C",code,"rev-parse","HEAD"])===rev&&
    cmd("git",["-C",code,"status","--porcelain"])==="","CODE");
  const s=source(region);
  // This guard is deliberately BEFORE any browser, output journal or Save.
  // Never start from a new directory/profile to evade an older unknown receipt.
  // This is the only caller opting into the exact approved historical
  // retirement; other unknown receipts still block before any browser.
  const prior=auditCompletedSabyExports(root,{allowRetiredArslanPilot:true});
  const old=prior.retired?.length?loadRetiredWorkbookSeeds(root,s.result):{seeds:[],skipped:[],decision:null};
  const seedRecords=old.seeds;
  const excluded=[...new Set([...prior.excluded,...seedRecords.map(x=>x.inn)])];
  const plan=planSabyWorkbookRegion(s.result,{excludedInns:excluded,seedRecords});
  const nav=s.navigation.plan(plan.entries),hints=new Map(nav.hints.map(h=>[h.inn,h]));
  const seedIndex=seedRecords.map(x=>({inn:x.inn,sha:sha(JSON.stringify(x)),route:x.route}));
  // Source SHA freezes SQLite; input proof additionally freezes exact
  // archival/manual source files independent of import-time timestamps.
  const inputProof=sha(JSON.stringify({checkpoint:s.source_sha256,retired:prior.retired??[],
    seeds:seedRecords.map(x=>({inn:x.inn,provenance:x.provenance})),skipped:old.skipped,navigation:nav}));
  const manifest={version:1,strategy:"workbook_first_region_v1",commit:rev,max_pending:1,region,
    source_checkpoint:s.checkpoint,source_sha256:s.source_sha256,companies:plan.entries.map(e=>e.inn),
    excel_inns:plan.excel.map(e=>e.inn),card_inns:plan.card.map(e=>e.inn),
    excluded_receipt_keys:prior.receiptKeys,
    ...(old.decision?{retired_experiments:prior.retired}:{}),input_sha256:inputProof,
    ...(seedIndex.length?{seed_index:seedIndex}:{}),seed_reviews:old.skipped,navigation_summary:nav.summary,
    route_policy:SABY_WORKBOOK_VISIBLE_POLICY};
  if(has("verify-only")){
    emit("SABY_WORKBOOK_REGION_PLAN",{source_checkpoint:s.checkpoint,source_sha256:s.source_sha256,region,
      input_sha256:inputProof,scheduled:plan.entries.length,excel:plan.excel.length,card:plan.card.length,
      archived_seed_companies:seedRecords.filter(x=>x.route==="archived_export").length,
      manual_seed_companies:seedRecords.filter(x=>x.route==="operator_supplied").length,
      retired_experiments:prior.retired?.map(x=>({stamp:x.stamp,inn:x.inn,receipt_still_unknown:true}))??[],
      navigation:nav.summary,serial_transfer_budget:describeSabySerialTransferBudget(plan.excel.length),
      original_goal_measured:false,production_sqlite_writes:0,new_exports:0});return;
  }
  need(has("idle-confirmed")&&has("exclusive-session-confirmed")&&has("live-confirmed")&&
    arg("source-sha256")===s.source_sha256&&arg("input-sha256")===inputProof&&cmd("systemctl",["show","regionalresearch","-p","ActiveState","--value"])==="inactive","OPT_IN");
  await fs.mkdir(out,{mode:0o700});
  await write(out,"run.json",manifest);
  await write(out,"ledger.json",createSabyExportQueue({maxPending:1,persist:async()=>{}}).snapshot());
  for(const seed of seedRecords)await write(out,"seed-"+seed.inn+".json",seed);
  const profile=await fs.mkdtemp(path.join(out,"profile-")),downloads=await fs.mkdtemp(path.join(out,"downloads-"));
  await fs.chmod(profile,0o700);await fs.chmod(downloads,0o700);
  let report=null;
  try{
    const browser=await import("../src/sabyBrowser.js");
    const log=e=>emit("SABY_WORKBOOK_REGION_TIMING",e),supplements=new Map(),routingEvidence=new Map(),
      sourceRows=new Map(plan.entries.map(e=>[e.inn,hints.has(e.inn)?withSabyHistoricalNavigationHint(e.row,hints.get(e.inn)):e.row]));
    emit("SABY_WORKBOOK_REGION_NAVIGATION",nav.summary);
    await browser.withSabyBrowser(async({page,context,settings})=>{
      const ready=await prepareSabyIsolatedExportSession({page,context,settings,onDiagnostic:log});
      need(ready.ready===true,"PREFLIGHT");
      const collectionSettings=sabySingleVisitCollectionSettings(settings,{isolated:true,ready:true});
      const adapter=createSabySerialExportAdapter({page,exclusiveSession:true,retainCompletedCard:true,durablePending:true,
        allowFirstUnbaselinedSmoke:has("first-unbaselined-smoke"),excludedReceiptKeys:prior.receiptKeys,
        openVerifiedCard:async(row,{page:cardPage=page}={})=>{
          const c=await browser.openSabyExportCard(cardPage,row,collectionSettings,{sourceRow:sourceRows.get(row.inn),
            onEvent:e=>log({...e,inn:row.inn})});
          const evidence=await browser.readSabyExportFirstEvidence(cardPage,c,{onEvent:e=>log({...e,inn:row.inn})});
          supplements.set(row.inn,evidence);
          // One no-click DOM read only when the passive positive total
          // is small enough to plausibly have every model mounted.
          // A missing/partial summary falls straight through to Excel.
          if(evidence.index&&evidence.navigation_total>0&&evidence.navigation_total<=50&&await c.verifyOwner()===true){
            const summary=await readSabyVehicleSummary(cardPage,c.owner.source_url);
            const fleet=summary?verifiedSabyVehicleFleet({status:"verified",count:summary.count,groups:summary.groups}):null;
            if(fleet&&await c.verifyOwner()===true)routingEvidence.set(row.inn,{...evidence,visible_fleet:fleet});
          }
          return c;
        },resetCardUi:p=>browser.resetSabyExportCardUi(p,settings),onEvent:log,
        persistReceiptIntent:(t,proof)=>write(out,"receipt-intent-"+t.id+".json",proof),
        persistFastReadyProof:(t,proof)=>write(out,"receipt-fast-ready-"+t.id+".json",proof)});
      let visits=0;
      const classify=e=>e instanceof browser.SabyReview&&e.scope==="company"&&isSabyExportDeferredReason(e.code)?e.code:null;
      report=await runSabyWorkbookFirstRegion({result:s.result,excludedInns:excluded,seedRecords,adapter,
        parse:(bytes,owner,t)=>parseSabyExportPilot(bytes,owner,t,supplements.get(owner.inn)),
        readRoutingEvidence:async owner=>routingEvidence.get(owner.inn)??supplements.get(owner.inn)??null,
        persistRoute:async x=>{await write(out,"route-"+x.inn+".json",x);routingEvidence.delete(x.inn);if(x.decision.route==="card")supplements.delete(x.inn);},
        persistLedger:async ledger=>{
          for(const t of ledger.items.filter(x=>x.state==="reserved"))
            await write(out,"supplement-"+t.id+".json",supplements.get(t.owner.inn));
          await write(out,"ledger.json",ledger,{replace:true});
        },
        persistRejected:async(t,d)=>write(out,"rejected-"+t.id+".json",{version:1,id:t.id,inn:t.owner.inn,receipt_key:t.receipt_key,...d}),
        persistObservation:async(t,o)=>{
          await write(out,"observation-"+t.id+".json",o);supplements.delete(t.owner.inn);
        },
        persistRecord:r=>write(out,"record-"+r.inn+".json",r),
        readRecord:async inn=>readSabyResumeFile(path.join(out,"record-"+inn+".json")).value,
        beforeCompany:async()=>{if(visits++)await sleep(settings.delayMs);},
        classifyCardError:classify,onDiagnostic:log,
        collectOnCard:(e,c,mask)=>browser.collectSabySectionsOnExportCard(page,structuredClone(e.row),collectionSettings,mask,c),
        collectCard:(e,mask)=>browser.collectSabySections(page,structuredClone(sourceRows.get(e.inn)??e.row),collectionSettings,mask)
      });
    },{env:{...process.env,SABY_SMOKE_ONLY:"true",SABY_HEADLESS:"false",SABY_STAGE12_ENABLED:"false",
      SABY_REUSE_CATALOG_HISTORY_ENABLED:"true",SABY_PUBLIC_IDENTITY_FALLBACK_ENABLED:"true",
      SABY_PROFILE_DIR:profile},autoLogin:false,acceptDownloads:true,downloadsPath:downloads});
  }finally{
    await fs.rm(profile,{recursive:true,force:true}).catch(()=>emit("SABY_PROFILE_CLEANUP_REQUIRED",{}));
    await fs.rm(downloads,{recursive:true,force:true}).catch(()=>{});
  }
  // Existing CRM sheets/columns, A/B/C, known data and all source rows
  // remain intact. This is a separate private regional output, not a
  // new paid Stage13 run and not an overwrite of the production export.
  need(report,"REPORT");
  await write(out,"regional-result.json",s.result);
  await write(out,"regional-result.xlsx",buildWorkbookBuffer(decorateCompanyBasisForExport(s.result)),{binary:true});
  const result={...report,commit:rev,region,source_sha256:s.source_sha256,source_checkpoint:s.checkpoint,
    input_sha256:inputProof,retired_experiments:prior.retired??[],seed_reviews:old.skipped,
    navigation_summary:nav.summary,serial_transfer_budget:describeSabySerialTransferBudget(plan.excel.length),
    baseline_scope:"saved_region_remaining_gaps",original_goal_measured:false,regional_speed_measured:false};
  await write(out,"report.json",result);
  emit("SABY_WORKBOOK_REGION_RESULT",result);
  if(!report.complete)process.exitCode=2;
}
main().catch(e=>{emit("SABY_WORKBOOK_REGION_FAILED",{reason:/^SABY_EXPORT_[A-Z0-9_]{1,120}$/.test(e?.message||"")?e.message:"REDACTED_FAILURE"});process.exitCode=2;});
