import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {createHash} from "node:crypto";
import {buildSabyExportPilot} from "../src/sabyExportPilot.js";
import {createSabyExportQueue} from "../src/sabyExportQueue.js";
import {loadSabySingleVisitJournal,SABY_SINGLE_VISIT,readSabySingleVisitTicket,
  makeSabySingleVisitRow,summarizeSabySingleVisit} from "../src/sabyExportSingleVisit.js";
import {auditCompletedSabyExports} from "../src/sabyExportCompleted.js";
const h=x=>createHash("sha256").update(x).digest("hex");
const at="2026-12-03T08:00:00Z",commit="a".repeat(40);
const url="https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000001";
const mk=n=>{const a=String(770000000+n).split("").map(Number),w=[2,4,10,3,5,9,4,6,8];
  return a.join("")+String(a.reduce((sum,d,i)=>sum+d*w[i],0)%11%10);};
const selection={format:"xlsx",sections:["О компании","Автопарк компании"]};
test("read-only diagnostic validates terminal evidence without unlocking unknown Save or altering its ledger",async()=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"rr-saby-stopped-")),root=fs.realpathSync(temp);
  try{
    const stamp="1796277846",dir=path.join(root,"result-"+stamp),pilotPath=path.join(root,"pilot-"+stamp+".json");
    fs.mkdirSync(dir);
    const rows=Array.from({length:30},(_,i)=>({"ИНН":mk(i+1),"Организация":"ООО Компания "+(i+1),"Телефон":"",
      __evidence:{notes:[],source_urls:[]}}));
    const cp={version:1,phase:"completed",source_mode:"full",region:"Карелия",
      final_result:{direct_buyers:rows,intermediaries:[],leasing:[],statistics:[]}};
    const plan=buildSabyExportPilot(cp,{sourceId:"test",limit:30}),bytes=JSON.stringify(plan,null,2)+"\n";
    fs.writeFileSync(pilotPath,bytes);
    const sha=h(bytes),ids=plan.references.map(r=>r.inn);
    const put=(name,data)=>fs.writeFileSync(path.join(dir,name),JSON.stringify(data,null,2)+"\n");
    let saved;const q=createSabyExportQueue({maxPending:1,persist:async s=>{saved=s;},now:()=>at});
    const owner=i=>({inn:ids[i],name:plan.cohort.selected[i].row["Организация"],verified:true,
      kpp:"770101001",source_url:url,verified_at:at});
    const a=await q.reserve(owner(0),selection);
    put("supplement-"+a.id+".json",{owner:a.owner,observed_at:at});
    const key=h("receipt");
    await q.submitted(a.id,key);await q.ready(a.id,key);
    const rejected=await q.fallback(a.id,"parse_failed",{confirmedTerminal:true});
    put("rejected-"+a.id+".json",{version:1,id:a.id,inn:ids[0],receipt_key:key,
      reason:"SABY_EXPORT_TEST_REJECTION",file_sha256:h("bad"),byte_count:100});
    const row=makeSabySingleVisitRow({ticket:rejected,evidence:readSabySingleVisitTicket(dir,rejected),
      reference:plan.references[0],row:plan.cohort.selected[0].row,planSha:sha,
      repairStatus:"same_visit_unavailable",elapsedMs:10});
    put("inline-repair-"+a.id+".json",row);
    const b=await q.reserve(owner(1),selection);
    put("supplement-"+b.id+".json",{owner:b.owner,observed_at:at});
    await q.uncertain(b.id,"submission_uncertain");
    put("ledger.json",saved);
    put("run.json",{version:1,commit,strategy:SABY_SINGLE_VISIT,max_pending:1,pilot_sha256:sha,
      lookup_overlap:"two_page_one_receipt_v1",companies:ids});
    const stopped="submission_uncertain",unprocessed=ids.slice(2),review=[];
    const report={version:1,commit,strategy:SABY_SINGLE_VISIT,max_pending:1,pilot_sha256:sha,
      lookup_overlap:"two_page_one_receipt_v1",profile_mode:"new_isolated",stopped,wall_ms:1000,
      cumulative_wall_ms:1000,timing_complete:true,states:saved.items.map(t=>({inn:t.owner.inn,state:t.state,reason:t.reason})),
      review,unprocessed,observations:[],production_sqlite_writes:0,openai_requests:0,
      inline_repair:summarizeSabySingleVisit({ids,ledger:saved,review,unprocessed,stopped,rows:[row]})};
    put("report.json",report);
    const original=fs.readFileSync(path.join(dir,"ledger.json"));
    assert.throws(()=>loadSabySingleVisitJournal(dir,pilotPath),/UNRESOLVED_RECEIPT/);
    assert.throws(()=>auditCompletedSabyExports(root),/UNRESOLVED_RECEIPT/);
    const diagnostic=loadSabySingleVisitJournal(dir,pilotPath,{diagnosticUncertain:true});
    assert.equal(diagnostic.mode,"diagnostic_only");assert.equal(diagnostic.ticket.id,b.id);
    assert.equal(diagnostic.complete,false);assert.equal(diagnostic.inlineRows.length,1);
    assert.deepEqual(diagnostic.remaining,unprocessed);assert.deepEqual(fs.readFileSync(path.join(dir,"ledger.json")),original);
    assert.throws(()=>loadSabySingleVisitJournal(dir,pilotPath,{diagnosticUncertain:true,requireComplete:true}),/DIAGNOSTIC_SCOPE/);
    put("report.json",{...report,stopped:null});
    assert.throws(()=>loadSabySingleVisitJournal(dir,pilotPath,{diagnosticUncertain:true}),/REPORT/);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
