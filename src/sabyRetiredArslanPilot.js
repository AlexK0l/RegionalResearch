// Explicit operator decision (2026-12-03): discontinue ONLY the
// stopped Arslan experiment. The historical ledger and receipt are not
// modified, acknowledged, recovered or reclassified. All owners with a
// reserved/actual Save remain excluded from a new export. This exception
// is opt-in only for the new regional runner, not legacy pilot/resume.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {isDeepStrictEqual as equal} from "node:util";
import {loadSabySingleVisitJournal} from "./sabyExportSingleVisit.js";
import {planStoppedSabyCardContinuation} from "./sabyExportStoppedContinuation.js";
import {readSabyResumeFile} from "./sabyExportResume.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_RETIRED_ARSLAN_"+c);};
const hash=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
export const SABY_RETIRED_ARSLAN=Object.freeze({
  stamp:"1796277846",inn:"1607000388",run_commit:"8da5f1a32d12e925fe39bebe1264295a103576c0",
  pilot_sha256:"c409a6987b2eb32b9a1438d1922a89a2817b67a4e3b670274af296837fc3fb52",
  original_hashes:Object.freeze({
    manifest:"44a889892b1cbf04bc7f151d2d7dec686042bfef2918cb88dd1e2066927a478d",
    report:"a1901027ca052edd3dcb9a860e54c5f8cb8e9335a116370b0463622643093330",
    ledger:"b3af0a81f7121f3ccf00b8f9bd8bf316ef749fdc05be307b8196756b08a67145"
  }),
  continuation_commit:"e8f3577a6d2d5be57e0e240a9a463d69cd22dae7",
  continuation_report_json_sha256:"1deceed9a6464ae5da72c474247aa7bba1be88dc0a623082b977af3a873af958",
  baseline_commit:"fcc849f05bfc4089fcdd4775ff34dd72041269e0",
  operator_workbook_sha256:"33d3690764ee7a70376df851bdef7f2f27e9f4b87666ed7315c1f3a07003dc39",
  large_fleet_inn:"1644037241",
  large_fleet_workbook_sha256:"04567125a3cb6c2e9babde977eed8fad996fb18b7dd920a4d53de227f92058a5"
});
export function verifyRetiredArslanDecision({journal,continuationManifest:m,continuationReport:r}={}){
  const d=SABY_RETIRED_ARSLAN;
  need(journal?.mode==="diagnostic_only"&&journal.complete===false&&journal.run?.commit===d.run_commit&&
    journal.pilotSha===d.pilot_sha256&&equal(journal.originalHashes,d.original_hashes)&&
    journal.ticket?.owner?.inn===d.inn&&journal.ticket.state==="uncertain"&&
    journal.ticket.reason==="submission_uncertain"&&!journal.ticket.receipt_key&&
    journal.report?.stopped==="submission_uncertain","EXACT_ORIGINAL");
  const plan=planStoppedSabyCardContinuation(journal);
  need(plan.prefix.length===13&&plan.suffix.length===17&&plan.settled.length===8&&
    plan.settled.every(t=>t.state==="parsed"&&hex(t.receipt_key)&&!t.file_source)&&journal.deferred.length===5,
    "EXACT_SCOPE");
  need(m?.version===1&&m.stamp===d.stamp&&m.rev===d.continuation_commit&&m.base===d.baseline_commit&&
    m.diagnostic_only===true&&m.new_exports===0&&equal(m.original_hashes,d.original_hashes)&&
    equal(m.full_cohort,plan.ids)&&equal(m.suffix,plan.suffix),"CONTINUATION_MANIFEST");
  // SHA of the actual compact JSON printed in the operator's complete
  // log; independently retain/verify the private sidecar hashes below.
  need(r&&hash(r)===d.continuation_report_json_sha256&&r.complete===true&&r.diagnostic_only===true&&
    r.original_uncertain_ticket_unresolved===true&&r.acceptance_pass===false&&
    r.new_exports===0&&r.openai_requests===0&&r.production_sqlite_writes===0&&
    r.uncertain_inn===d.inn&&r.base_commit===d.baseline_commit&&r.continuation_commit===d.continuation_commit&&
    r.continuation?.complete===true&&r.baseline_run?.complete===true&&equal(r.original_hashes,d.original_hashes),
    "CONTINUATION_REPORT");
  return {version:1,kind:"retired_stopped_experiment_v1",stamp:d.stamp,inn:d.inn,
    decision:"operator_authorized_discontinue",original_hashes:d.original_hashes,pilot_sha256:d.pilot_sha256,
    continuation_report_json_sha256:d.continuation_report_json_sha256,
    original_receipt_state:"submission_uncertain",receipt_key:null,
    server_completion_proven:false,old_receipt_replay_authorized:false,old_ledger_modified:false,
    excluded_owners:journal.ledger.items.map(t=>t.owner.inn),known_receipt_keys:plan.settled.map(t=>t.receipt_key)};
}
export function loadRetiredArslanPilot(root){
  const d=SABY_RETIRED_ARSLAN,dir=path.join(root,"result-"+d.stamp),
    continuationDir=path.join(root,"card-continuation-"+d.stamp);
  need(path.isAbsolute(root)&&fs.realpathSync(root)===root&&fs.lstatSync(continuationDir).isDirectory()&&
    fs.realpathSync(continuationDir)===continuationDir,"PATH");
  const journal=loadSabySingleVisitJournal(dir,path.join(root,"pilot-"+d.stamp+".json"),{diagnosticUncertain:true});
  const m=readSabyResumeFile(path.join(continuationDir,"manifest.json")).value,
    r=readSabyResumeFile(path.join(continuationDir,"report.json")).value;
  const decision=verifyRetiredArslanDecision({journal,continuationManifest:m,continuationReport:r});
  const plan=planStoppedSabyCardContinuation(journal),rows={baseline:new Map(),continuation:new Map()};
  for(const [kind,ids] of [["baseline",plan.ids],["continuation",plan.suffix]]){
    const keys=r[kind+"_row_hashes"];
    need(Array.isArray(keys)&&equal(keys.map(k=>k.inn),ids)&&keys.every(k=>hex(k.sha256)),"CONTINUATION_INDEX");
    for(const k of keys){
      const x=readSabyResumeFile(path.join(continuationDir,kind+"-"+k.inn+".json"));
      need(x.sha===k.sha256&&x.value.inn===k.inn,"CONTINUATION_ROW");
      rows[kind].set(k.inn,x.value);
    }
  }
  return {decision,journal,plan,dir,rows};
}
