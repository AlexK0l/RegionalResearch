#!/usr/bin/env node
// Offline-only. Re-open the immutable paired pilot artifacts, validate
// their hashes and recompute the ORIGINAL quality/time comparison.
// No browser launch, SQLite access, production stop or new file writes.
import fs from "node:fs";
import path from "node:path";
import {readSabyResumeFile} from "../src/sabyExportResume.js";
import {loadSabySingleVisitJournal,readSabySingleVisitTicket} from "../src/sabyExportSingleVisit.js";
import {compareSabySingleVisitAcceptance} from "../src/sabyExportSingleVisitAcceptance.js";
import {classifySabyExportReplay,summarizeSabyExportReplay} from "../src/sabyExportReplayAudit.js";
import {inspectSabyHistoricalCategoryDetails} from "../src/sabyExportReplayDetails.js";
import {describeSabyRegionalGoal} from "../src/sabyRegionalGoal.js";
import {auditSabyRegionalRouting} from "../src/sabyRegionalRouteAudit.js";
const BASE="fcc849f05bfc4089fcdd4775ff34dd72041269e0";
const arg=k=>process.argv.slice(2).find(a=>a.startsWith("--"+k+"="))?.slice(k.length+3);
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_REPLAY_"+c);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function main(){
  const requested=arg("runroot"),stamp=arg("stamp");
  need(path.isAbsolute(requested||"")&&/^\d{9,12}$/.test(stamp||""),"INPUT");
  const root=fs.realpathSync(requested);
  need(root===requested&&fs.lstatSync(root).isDirectory(),"ROOT");
  const dir=path.join(root,"result-"+stamp),planPath=path.join(root,"pilot-"+stamp+".json"),
    base=path.join(root,"baseline-"+stamp);
  need(fs.lstatSync(base).isDirectory(),"BASELINE_DIR");
  const journal=loadSabySingleVisitJournal(dir,planPath,{requireComplete:true});
  const evidence=new Map(journal.ledger.items.map(t=>[t.owner.inn,readSabySingleVisitTicket(dir,t)]));
  const candidates=[...evidence.values()].map(e=>e.candidate).filter(Boolean);
  const ids=journal.run.companies,r=readSabyResumeFile(path.join(base,"report.json")).value;
  const files=fs.readdirSync(base).filter(n=>n.startsWith("row-"));
  const baseline=ids.map(inn=>readSabyResumeFile(path.join(base,"row-"+inn+".json")));
  need(files.length===ids.length&&r.stopped===null&&
    same(r.baseline_row_hashes,baseline.map(x=>({inn:x.value.inn,sha256:x.sha})))&&
    r.base_commit===BASE&&r.candidate_commit===journal.report.commit&&r.pilot_sha256===journal.pilotSha&&
    r.candidate_report_sha256===journal.originalHashes.report&&r.candidate_ledger_sha256===journal.originalHashes.ledger&&
    r.production_sqlite_writes===0&&r.openai_requests===0,"BASELINE_HASH");
  const original=compareSabySingleVisitAcceptance({journal,baseline:baseline.map(x=>x.value),
    candidates,baselineMs:r.baseline_ms,baselineComplete:true});
  need(Object.keys(original).every(k=>same(original[k],r[k])),"BASELINE_COMPARISON");
  console.log("[SABY_EXPORT_REGIONAL_GOAL] "+JSON.stringify({stamp,...describeSabyRegionalGoal(original)},null,2));
  if(process.argv.includes("--routing"))
    console.log("[SABY_EXPORT_ROUTING_AUDIT] "+JSON.stringify({stamp,...auditSabyRegionalRouting({
      journal,baseline:baseline.map(x=>x.value),candidates,comparison:original})},null,2));
  const rows=ids.map((inn,i)=>classifySabyExportReplay({
    ticket:journal.ledger.items.find(t=>t.owner.inn===inn),evidence:evidence.get(inn),
    reference:journal.pilot.references[i],inline:journal.inlineRows.find(x=>x.inn===inn),baseline:baseline[i].value
  }));
  if(process.argv.includes("--detail")){
    const details=ids.map((inn,i)=>inspectSabyHistoricalCategoryDetails({
      ticket:journal.ledger.items.find(t=>t.owner.inn===inn),evidence:evidence.get(inn),
      reference:journal.pilot.references[i],inline:journal.inlineRows.find(x=>x.inn===inn),baseline:baseline[i].value
    }));
    console.log("[SABY_EXPORT_CATEGORY_DETAIL_AUDIT] "+JSON.stringify({
      stamp,scope:"historical_counterfactual_only",new_exports:0,production_sqlite_writes:0,openai_requests:0,
      independent_category_matches:details.reduce((n,r)=>n+r.matched_categories,0),
      independent_category_rows:details.reduce((n,r)=>n+r.matched_rows,0),
      date_partition_matches:details.reduce((n,r)=>n+r.publication_partitions.filter(x=>x.matching_both_card_digests).length,0),
      date_filter_authorized:false,rows:details
    },null,2));
  }
  console.log("[SABY_EXPORT_REPLAY_AUDIT] "+JSON.stringify({
    stamp,original_candidate_commit:journal.report.commit,original_baseline_ms:r.baseline_ms,
    original_candidate_ms:journal.report.wall_ms,original_acceptance_pass:r.acceptance_pass,
    ...summarizeSabyExportReplay(rows)
  },null,2));
}
try{main();}catch(e){
  console.error("[SABY_EXPORT_REPLAY_FAILED] "+(/^(?:SABY_EXPORT|FLEET_ACCEPTANCE)_[A-Z_]{1,120}$/.test(e?.message||"")?
    e.message:"REDACTED_FAILURE"));
  process.exitCode=2;
}
