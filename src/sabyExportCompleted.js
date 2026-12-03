// Read-only gate for starting another explicitly opted-in pilot. A
// completed experiment may contain documented company-local reviews or
// definite parse failures; neither is a quality pass. Never start a new
// plan if any previous Save/receipt is unresolved or an artifact orphaned.
// Only the explicitly opted-in, exact hash-pinned retired Arslan pilot
// is accounted separately; it never becomes a completed receipt.
import fs from "node:fs";
import path from "node:path";
import {createSabyExportQueue} from "./sabyExportQueue.js";
import {sameSabyExportSelection} from "./sabyExportPolicy.js";
import {validSabyExportDeferredReview} from "./sabyExportDeferred.js";
import {readSabyResumeFile} from "./sabyExportResume.js";
import {validateSabyExportPilot} from "./sabyExportPilot.js";
import {validateSabyExportRejections} from "./sabyExportRejection.js";
import {SABY_SINGLE_VISIT,loadSabySingleVisitJournal} from "./sabyExportSingleVisit.js";
import {auditSabyWorkbookRegionJournal} from "./sabyWorkbookRegionJournal.js";
import {loadRetiredArslanPilot,SABY_RETIRED_ARSLAN} from "./sabyRetiredArslanPilot.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_PILOT_"+c);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const hex=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const load=p=>readSabyResumeFile(p).value;
const terminal=t=>t.state==="parsed"||t.state==="fallback"&&
  ["parse_failed","file_mismatch","export_failed"].includes(t.reason)&&hex(t.receipt_key);

export function auditCompletedSabyExports(root,{allowRetiredArslanPilot=false}={}){
  need(typeof allowRetiredArslanPilot==="boolean","RETIREMENT_OPT_IN");
  const excluded=new Set(),receiptKeys=new Set(),runs=[],retired=[];
  for(const entry of fs.readdirSync(root,{withFileTypes:true})){
    if(!/^result(?:-[a-z0-9-]+)?$/i.test(entry.name))continue;
    need(entry.isDirectory(),"PRIOR_PRIVATE_DIRECTORY");
    const dir=path.join(root,entry.name),ledgerPath=path.join(dir,"ledger.json");
    const files=fs.readdirSync(dir);
    if(allowRetiredArslanPilot&&entry.name==="result-"+SABY_RETIRED_ARSLAN.stamp){
      const x=loadRetiredArslanPilot(root),d=x.decision;
      for(const inn of d.excluded_owners){need(!excluded.has(inn),"PRIOR_DUPLICATE_OWNER");excluded.add(inn);}
      for(const key of d.known_receipt_keys){need(!receiptKeys.has(key),"PRIOR_DUPLICATE_RECEIPT");receiptKeys.add(key);}
      // Do not add a completed/terminal run. The untouched suffix and
      // pre-reservation reviews did not Save and may be processed by a
      // regional plan; all nine actual/reserved Saves stay excluded.
      retired.push(d);continue;
    }
    if(!fs.existsSync(ledgerPath)){
      // Legacy attempts before any reservation cannot have clicked Save.
      // Refuse to ignore a partial durable review/evidence write.
      need(!files.some(n=>/^(review-|observation-|vehicle-evidence-|supplement-|comparison-|rejected-|inline-repair-|seed-|record-|receipt-)/.test(n)),
        "PRIOR_ORPHAN_ARTIFACT");
      continue;
    }
    const ledger=createSabyExportQueue({snapshot:load(ledgerPath),maxPending:1,persist:async()=>{}}).snapshot();
    const run=load(path.join(dir,"run.json"));
    if(run.strategy==="workbook_first_region_v1"){
      const x=auditSabyWorkbookRegionJournal(dir);
      for(const inn of x.owners){need(!excluded.has(inn),"PRIOR_DUPLICATE_OWNER");excluded.add(inn);}
      for(const key of x.receiptKeys){need(!receiptKeys.has(key),"PRIOR_DUPLICATE_RECEIPT");receiptKeys.add(key);}
      runs.push({run:entry.name,companies:x.companies,parsed:x.parsed,fallback:x.fallback,strategy:run.strategy});continue;
    }
    if(run.strategy===SABY_SINGLE_VISIT){
      const x=loadSabySingleVisitJournal(dir,path.join(root,"pilot-"+entry.name.slice(7)+".json"),{requireComplete:true});
      for(const inn of x.run.companies){need(!excluded.has(inn),"PRIOR_DUPLICATE_OWNER");excluded.add(inn);}
      for(const t of x.ledger.items){need(!receiptKeys.has(t.receipt_key),"PRIOR_DUPLICATE_RECEIPT");receiptKeys.add(t.receipt_key);}
      const parsed=x.ledger.items.filter(t=>t.state==="parsed").length;
      runs.push({run:entry.name,companies:x.run.companies.length,parsed,review:x.deferred.length,
        fallback:x.ledger.items.length-parsed,strategy:SABY_SINGLE_VISIT});
      continue;
    }
    const report=load(path.join(dir,"report.json"));
    // Legacy v1 never had a complete journal contract.
    need(run.strategy!=="single_visit_gaps_v1","INLINE_RECONCILIATION_REQUIRED");
    const ids=run.companies,items=ledger.items;
    need(run.version===1&&report.version===1&&run.commit===(report.origin_commit??report.commit)&&
      /^[a-f0-9]{40}$/.test(run.commit)&&/^[a-f0-9]{40}$/.test(report.commit)&&
      run.max_pending===1&&report.max_pending===1&&
      Array.isArray(ids)&&ids.length>=2&&ids.length<=30&&ids.every(x=>/^\d{10}$/.test(x))&&new Set(ids).size===ids.length&&
      report.stopped===null&&items.every(terminal)&&Array.isArray(report.states)&&
      report.states.length===items.length&&Array.isArray(report.review)&&report.review.every(validSabyExportDeferredReview)&&
      Array.isArray(report.unprocessed)&&report.unprocessed.length===0&&Array.isArray(report.observations),
      "PRIOR_RECONCILIATION_REQUIRED");
    const reviews=report.review,parsed=items.filter(t=>t.state==="parsed");
    const accounted=[...items.map(t=>t.owner.inn),...reviews.map(r=>r.inn)];
    need(accounted.length===ids.length&&new Set(accounted).size===ids.length&&ids.every(id=>accounted.includes(id))&&
      same(items.map(t=>t.owner.inn),ids.filter(inn=>!reviews.some(r=>r.inn===inn)))&&
      report.observations.length===parsed.length,"PRIOR_RECONCILIATION_REQUIRED");
    let planSha=null;
    if(run.pilot_sha256!=null){
      need(hex(run.pilot_sha256)&&report.pilot_sha256===run.pilot_sha256&&/^result-\d+$/.test(entry.name)&&
        report.production_sqlite_writes===0&&report.openai_requests===0,"PRIOR_PLAN");
      const p=readSabyResumeFile(path.join(root,"pilot-"+entry.name.slice(7)+".json"));
      const plan=validateSabyExportPilot(p.value);
      need(p.sha===run.pilot_sha256&&same(plan.references.map(r=>r.inn),ids),"PRIOR_PLAN");
      planSha=p.sha;
    }else need(reviews.length===0&&items.every(t=>t.state==="parsed"),"PRIOR_PLAN");
    for(const t of items){
      need(report.states.some(x=>x.inn===t.owner.inn&&x.state===t.state&&
        (x.reason??null)===(t.reason??null)&&(x.file_source??null)===(t.file_source??null)),"PRIOR_STATE");
      if(t.receipt_key){need(!receiptKeys.has(t.receipt_key),"PRIOR_DUPLICATE_RECEIPT");receiptKeys.add(t.receipt_key);}
      if(t.state!=="parsed")continue;
      const s=load(path.join(dir,"observation-"+t.id+".json"));
      need(s.id===t.id&&s.inn===t.owner.inn&&s.file_sha256===t.file_sha256&&
        s.identity==="matched_export"&&(s.file_source??null)===(t.file_source??null)&&
        sameSabyExportSelection(s.selected_request,t.selected_request)&&report.observations.some(x=>same(x,s)),"PRIOR_FILE");
      if(planSha){
        const e=load(path.join(dir,"vehicle-evidence-"+t.id+".json"));
        need(e.id===t.id&&e.inn===t.owner.inn&&e.file_sha256===t.file_sha256&&
          (e.file_source??null)===(t.file_source??null),"PRIOR_VEHICLE_EVIDENCE");
        if(ids.length===30){
          const comparison=readSabyResumeFile(path.join(dir,"comparison-"+t.id+".json")),c=comparison.value;
          need(s.comparison_sha256===comparison.sha&&c.id===t.id&&c.inn===t.owner.inn&&c.file_sha256===t.file_sha256&&
            c.owner?.kpp===t.owner.kpp&&c.owner?.source_url===t.owner.source_url&&
            c.file_source===(t.file_source??"automated"),"PRIOR_COMPARISON");
        }
      }
    }
    for(const review of reviews){
      const r=load(path.join(dir,"review-"+review.inn+".json"));
      need(r.version===1&&r.pilot_sha256===planSha&&r.new_save===false&&same(r.review,review),"PRIOR_REVIEW");
    }
    validateSabyExportRejections(dir,items,readSabyResumeFile);
    for(const name of files){
      const a=name.match(/^(observation|vehicle-evidence|supplement|comparison)-([a-f0-9-]{36})\.json$/);
      if(a)need(items.some(t=>t.id===a[2]&&(a[1]==="supplement"||t.state==="parsed")),"PRIOR_ORPHAN_ARTIFACT");
      const b=name.match(/^review-(\d{10})\.json$/);
      if(b)need(reviews.some(r=>r.inn===b[1]),"PRIOR_ORPHAN_ARTIFACT");
    }
    for(const inn of ids){need(!excluded.has(inn),"PRIOR_DUPLICATE_OWNER");excluded.add(inn);}
    runs.push({run:entry.name,companies:ids.length,parsed:parsed.length,review:reviews.length,fallback:items.length-parsed.length});
  }
  need(excluded.size>=2,"FIRST_SMOKE_REQUIRED");
  return {excluded:[...excluded],receiptKeys:[...receiptKeys],runs,...(retired.length?{retired}: {})};
}
