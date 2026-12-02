// Read-only reanalysis of an already completed diagnostic. Rebuild every
// previous merged row and match the original aggregate report. Never
// silently relabel rejected legacy evidence as freshly KPP-verified.
import fs from "node:fs";
import path from "node:path";
import {readSabyResumeFile} from "./sabyExportResume.js";
import {planSabyExportGaps,mergeSabyExportGapEvidence,summarizeSabyExportGapRepair,
  classifySabyGapOwnerHandoff} from "./sabyExportGapPlan.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_HANDOFF_"+c);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function auditSabyGapHandoff({dir,plan,planSha,exportReport,exportReportSha,exportLedgerSha,candidates,ledger}){
  need(fs.lstatSync(dir).isDirectory(),"DIRECTORY");
  const source=readSabyResumeFile(path.join(dir,"report.json")),r=source.value;
  need(r.version===1&&r.complete===true&&r.stopped===null&&r.status==="diagnostic_complete"&&
    r.scope==="spreadsheet_first_targeted_card_repair_diagnostic"&&r.pilot_sha256===planSha&&
    r.export_report_sha256===exportReportSha&&r.export_ledger_sha256===exportLedgerSha&&
    r.candidate_commit===exportReport.commit&&r.base_commit==="fcc849f05bfc4089fcdd4775ff34dd72041269e0"&&
    r.new_exports===0&&r.production_sqlite_writes===0&&r.openai_requests===0&&r.acceptance_pass===false&&
    Number.isSafeInteger(r.repair_wall_ms)&&r.repair_wall_ms>0&&
    Number.isSafeInteger(r.export_wall_ms)&&r.export_wall_ms===(exportReport.cumulative_wall_ms??exportReport.wall_ms)&&
    r.total_wall_ms===r.export_wall_ms+r.repair_wall_ms&&
    r.companies===plan.references.length&&plan.references.length===plan.cohort.selected.length,"REPORT");
  const expectedFiles=new Set(plan.references.map(x=>"row-"+x.inn+".json"));
  const actualFiles=fs.readdirSync(dir).filter(x=>x.startsWith("row-"));
  need(actualFiles.length===expectedFiles.size&&actualFiles.every(x=>expectedFiles.has(x)),"ROW_SET");
  const cs=new Map(candidates.map(x=>[x.inn,x])),rs=new Map(plan.references.map(x=>[x.inn,x])),
    ts=new Map(ledger.items.map(x=>[x.owner.inn,x.owner])),previous=[],retry=[],counts={};
  for(const entry of plan.cohort.selected){
    const row=entry.row,inn=String(row["ИНН"]),reference=rs.get(inn),candidate=cs.get(inn)||null,expectedOwner=ts.get(inn)||null;
    const stored=readSabyResumeFile(path.join(dir,"row-"+inn+".json")),old=stored.value;
    const card=old.card_evidence||null,gaps=planSabyExportGaps(candidate,reference);
    need(old.repair_status===(gaps.reasons.length?"attempted":"not_needed")&&Boolean(card)===Boolean(gaps.reasons.length),"ROW_STATUS");
    const rebuilt=mergeSabyExportGapEvidence({candidate,card,reference,row,expectedOwner,gaps,repairStatus:old.repair_status});
    const {card_evidence,...projection}=old;
    need(same(rebuilt,projection),"ROW_PROJECTION");
    previous.push({...rebuilt,...(card?{card_evidence:card}:{})});
    const code=classifySabyGapOwnerHandoff({card,row,expectedOwner,candidate});
    counts[code]=(counts[code]||0)+1;
    if(code==="kpp_missing"&&rebuilt.issues.includes("card_identity_conflict"))
      retry.push(inn);
  }
  const summary=summarizeSabyExportGapRepair(previous);
  need(Object.keys(summary).every(k=>same(summary[k],r[k])),"REPORT_SUMMARY");
  return {previous,retry,counts,report_sha256:source.sha,previous_wall_ms:r.repair_wall_ms};
}
