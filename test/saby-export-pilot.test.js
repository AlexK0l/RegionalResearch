import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import XLSX from "xlsx";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {DatabaseSync} from "node:sqlite";
import {createSabyExportQueue} from "../src/sabyExportQueue.js";
import {applySabyEnrichment} from "../src/sabyEnrichment.js";
import {loadSabyExportResume} from "../src/sabyExportResume.js";
import {compareSabyExportCandidateFleet,summarizeSabyExportPilot,parseSabyExportPilot,parseSabyExportRecovered,buildSabyExportPilot,validateSabyExportPilot} from "../src/sabyExportPilot.js";
const h=x=>createHash("sha256").update(x).digest("hex");
test("pilot comparison distinguishes raw export rows from a verified inventory, annual finance from rounded banner and missing prior contacts",()=>{
  const inn="7707083893";
  const o={identity:{inn},contacts:{phones:["74951234567"],emails:["SALES@example.test"]},
    financials:{employees:12,revenue:null,revenue_candidate:{display_rub:25100000,year:null}},
    fleet:{status:"exported",exported_rows:3,model_rows:2,year_rows:3,groups:[{category:"Грузовые",count:3,model_rows:2,year_rows:3}],
      inventory:null,partial:null},
    live_evidence:{index:{count:3},financials:{status:"collected",revenue_rub:25137000,revenue_year:2025,employees:13}}};
  const reference={inn,phones:[h("74951234567"),h("74951234568")],emails:[h("sales@example.test")],
    employees:12,revenue:25137000,fleet:{status:"verified",count:3,groups:[{category:"Грузовые",count:3,model_year_sha256:h("old")}] }};
  const result=summarizeSabyExportPilot(o,reference);
  assert.equal(result.missing_prior_phones,1);
  assert.equal(result.missing_prior_emails,0);
  assert.equal(result.revenue_rub,25137000);
  assert.equal(result.revenue_year,2025);
  assert.equal(result.employee_source_conflict,true);
  assert.equal(result.fleet.prior_count_comparison,"match");
  assert.equal(result.fleet.full_inventory_verified,false);
  assert.equal(result.fleet.unresolved_prior_groups,1);
  assert.ok(!JSON.stringify(result).includes("74951234567"));
  o.live_evidence.financials=null;
  const missing=summarizeSabyExportPilot(o,reference);
  assert.equal(missing.revenue_rub,null);
  assert.equal(missing.revenue_comparison,"unavailable");
});
test("different card, KPP or observation time cannot authorize independent live index",()=>{
  const owner={inn:"7707083893",name:"ООО Альфа",kpp:"770101001",source_url:"https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000001",
    verified_at:"2026-12-01T10:00:00Z"};
  const t={owner,created_at:"2026-12-01T10:00:02Z",selected_request:{format:"xlsx",sections:["О компании","Автопарк компании"]}};
  for(const changed of [{kpp:"770201001"},{source_url:owner.source_url+"2"},{verified_at:"2026-11-30T10:00:00Z"}]){
    assert.throws(()=>parseSabyExportPilot(Buffer.from("not xlsx"),owner,t,{owner:{...owner,...changed},
      observed_at:"2026-12-01T10:00:01Z",index:{count:1}}),/SUPPLEMENT_OWNER/);
  }
});

const sourceUrl="https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000001";
const timestamp="2026-12-01T10:00:00Z";
const request={format:"xlsx",sections:["О компании","Автопарк компании"]};
const company=(inn,name)=>({"ИНН":inn,"Организация":name,"Телефон":"74951234567",
  "Выручка последнего подтвержденного года":1000000,"Численность":12,__evidence:{notes:[],source_urls:[]}});
const source=()=>{
  const a=company("7707083893","ООО Альфа"),b=company("7702070139","ООО Бета"),c=company("7710140679","ООО Гамма");
  applySabyEnrichment(a,{source:"SABY",source_url:sourceUrl,
    identity:{inn:a["ИНН"],name:a["Организация"],verified:true,kpp:"770101001"},
    collected_at:timestamp,contacts:{status:"collected",phones:["74951234567"],emails:["sales@example.test"]},
    trucks:{status:"verified",count:1,vehicles:[{model:"КАМАЗ 5490",year:2020}]}
  },{transport:true});
  return {version:1,phase:"completed",source_mode:"full",region:"Карелия",
    final_result:{direct_buyers:[a,b,c],intermediaries:[],leasing:[],statistics:[]}};
};
test("pilot plan excludes completed INNs, retains prior truck controls and never mutates completed checkpoint",()=>{
  const cp=source(),original=structuredClone(cp);
  const plan=buildSabyExportPilot(cp,{sourceId:"test",excluded:["7702070139"],limit:8});
  assert.equal(plan.cohort.selected.length,2);
  assert.equal(plan.references.some(r=>r.inn==="7702070139"),false);
  assert.equal(plan.references.find(r=>r.inn==="7707083893").trucks.count,1);
  assert.deepEqual(cp,original);
  assert.deepEqual(validateSabyExportPilot(plan),plan);
  const invalid=structuredClone(plan);invalid.references[0].inn="7702070139";
  assert.throws(()=>validateSabyExportPilot(invalid),/REFERENCE/);
});
test("pilot reconciles live count and exact ticket only, retains annual finance separate from banner",()=>{
  const owner={inn:"7707083893",name:"ООО Альфа",kpp:"770101001",source_url:sourceUrl,verified_at:timestamp};
  const ticket={owner,created_at:"2026-12-01T10:00:03Z",selected_request:request};
  const book=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([
    ["Наименование поля","Значение"],["Полное название","ООО Альфа"],["Краткое название","Альфа, ООО"],
    ["ИНН",owner.inn],["КПП",owner.kpp],["Численность сотрудников","12 чел."],["Выручка: 1.0 млн ₽",""],
    ["Телефоны","+7 (495) 123-45-67"]]),"О компании");
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([
    ["Категория","Марка","Модель","Год выпуска","VIN номер","Данные опубликованы"],
    ["Грузовые","КАМАЗ","5490","2020","","16.08.2026"]]),"Автопарк компании");
  const bytes=Buffer.from(XLSX.write(book,{type:"buffer",bookType:"xlsx"}));
  const evidence={owner,observed_at:"2026-12-01T10:00:02Z",
    index:{count:1,categories:[{category:"Грузовые",count:1}]},
    financials:{status:"collected",revenue_rub:1000012,revenue_year:2025,employees:12}};
  const o=parseSabyExportPilot(bytes,owner,ticket,evidence);
  assert.equal(o.fleet.inventory.count,1);
  assert.equal(o.financials.revenue,null);
  assert.equal(o.live_evidence.financials.revenue_rub,1000012);
  assert.throws(()=>parseSabyExportPilot(bytes,owner,ticket,{...evidence,observed_at:"2026-12-01T10:00:04Z"}),/SUPPLEMENT_OWNER/);
  const report=summarizeSabyExportPilot(o,buildSabyExportPilot(source(),{sourceId:"test"}).references.find(r=>r.inn===owner.inn));
  assert.equal(report.fleet.truck_count_comparison,"match");
  assert.equal(report.fleet.truck_model_comparison,"match");
  assert.equal(report.revenue_comparison,"changed");
  // A fresh reading after an older failed submission is retained as a
  // separate observation and cannot reconcile the historical workbook.
  const recovered={...evidence,owner:{...owner,verified_at:"2026-12-01T10:01:00Z"},
    observed_at:"2026-12-01T10:01:03Z"};
  const restored=parseSabyExportRecovered(bytes,owner,ticket,recovered);
  assert.equal(restored.fleet.status,"exported");
  assert.equal(restored.fleet.inventory,null);
  assert.equal(restored.live_evidence.financials.revenue_rub,1000012);
  assert.equal(restored.live_evidence.phase,"after_original_submission");
  assert.equal(summarizeSabyExportPilot(restored,buildSabyExportPilot(source(),{sourceId:"test"}).references.find(r=>r.inn===owner.inn)).supplement_phase,"after_original_submission");
  assert.throws(()=>parseSabyExportRecovered(bytes,owner,ticket,evidence),/RECOVERED_SUPPLEMENT_OWNER/);
  assert.throws(()=>parseSabyExportRecovered(bytes,owner,ticket,{...recovered,owner:{...recovered.owner,kpp:"770201001"}}),/RECOVERED_SUPPLEMENT_OWNER/);
});
test("offline planner verifies completed previous ledger, preserves read-only DB, blocks unresolved prior exports",async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"rr-saby-export-pilot-"));
  try{
    const previous=path.join(root,"result-1");fs.mkdirSync(previous);
    const sha="a".repeat(40);
    const ids=["0275009544","1000002634"];
    const put=(name,value)=>fs.writeFileSync(path.join(previous,name),JSON.stringify(value));
    let ledger;
    const queue=createSabyExportQueue({maxPending:1,persist:async s=>{ledger=s;},now:()=>timestamp});
    const observations=[];
    for(const inn of ids){
      const o={inn,name:"ООО Тест",verified:true,kpp:"770101001",source_url:sourceUrl,verified_at:timestamp};
      const t=await queue.reserve(o,request);
      const key=h(inn);await queue.submitted(t.id,key);await queue.ready(t.id,key);
      const obs={identity:{status:"matched_export",inn,kpp:o.kpp,name:o.name},file_sha256:h("file"+inn)};
      await queue.parsed(t.id,key,obs);
      const summary={id:t.id,inn,file_sha256:obs.file_sha256,selected_request:request,identity:"matched_export"};
      put("observation-"+t.id+".json",summary);observations.push(summary);
    }
    put("ledger.json",ledger);
    put("run.json",{version:1,commit:sha,max_pending:1,companies:ids});
    put("report.json",{version:1,commit:sha,max_pending:1,stopped:null,states:ids.map(inn=>({inn,state:"parsed"})),
      review:[],unprocessed:[],observations});
    const dbfile=path.join(root,"checkpoints.sqlite");
    const db=new DatabaseSync(dbfile);
    db.exec("CREATE TABLE research_checkpoints(id TEXT,region TEXT,phase TEXT,status TEXT,updated_at TEXT,payload TEXT)");
    db.prepare("INSERT INTO research_checkpoints VALUES(?,?,?,?,?,?)").run("test","Карелия","completed","completed",timestamp,JSON.stringify(source()));
    db.close();
    const before=fs.readFileSync(dbfile);
    const script=fileURLToPath(new URL("../scripts/saby-export-pilot-plan.js",import.meta.url));
    const call=n=>spawnSync(process.execPath,[script,"--runroot="+root,"--db="+dbfile,"--region=Карелия",
      "--out="+path.join(root,"pilot-"+n+".json")],{encoding:"utf8",timeout:20000,windowsHide:true});
    const r=call(1);
    assert.equal(r.status,0,r.stdout+r.stderr);
    assert.match(r.stdout,/SABY_EXPORT_PILOT_PLAN/);
    const plan=JSON.parse(fs.readFileSync(path.join(root,"pilot-1.json"),"utf8"));
    assert.equal(plan.references.length,3);
    assert.deepEqual(fs.readFileSync(dbfile),before);
    const broken=structuredClone(ledger);
    broken.items[0].state="uncertain";broken.items[0].reason="submission_uncertain";delete broken.items[0].file_sha256;
    put("ledger.json",broken);
    const blocked=call(2);
    assert.notEqual(blocked.status,0);
    assert.equal(fs.existsSync(path.join(root,"pilot-2.json")),false);
    assert.deepEqual(fs.readFileSync(dbfile),before);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test("resume validates original plan, manifest, acknowledged receipt and remaining companies without changing any input",async()=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"rr-saby-export-resume-"));
  const root=fs.realpathSync(temp);
  try{
    const stamp="1796126715",dir=path.join(root,"result-"+stamp),pilotPath=path.join(root,"pilot-"+stamp+".json");
    fs.mkdirSync(dir);
    const plan=buildSabyExportPilot(source(),{sourceId:"test"}),bytes=JSON.stringify(plan,null,2)+"\n";
    fs.writeFileSync(pilotPath,bytes);
    const planSha=h(bytes),ids=plan.references.map(x=>x.inn),first=plan.cohort.selected[0].row;
    const owner={inn:first["ИНН"],name:first["Организация"],verified:true,kpp:"770101001",source_url:sourceUrl,verified_at:timestamp};
    let saved;
    const q=createSabyExportQueue({maxPending:1,persist:async s=>{saved=s;},now:()=>timestamp});
    const ticket=await q.reserve(owner,request),key=h("ready-receipt");
    await q.submitted(ticket.id,key);await q.ready(ticket.id,key);await q.uncertain(ticket.id,"download_failed");
    const put=(name,data)=>fs.writeFileSync(path.join(dir,name),JSON.stringify(data,null,2)+"\n");
    const commit="a".repeat(40);
    const manifest={version:1,commit,max_pending:1,companies:ids,pilot_sha256:planSha};
    const report={version:1,commit,max_pending:1,pilot_sha256:planSha,wall_ms:1000,stopped:"download_failed",
      states:[{inn:owner.inn,state:"uncertain",reason:"download_failed"}],review:[],
      observations:[],unprocessed:ids.slice(1),production_sqlite_writes:0,openai_requests:0};
    put("run.json",manifest);put("report.json",report);put("ledger.json",saved);
    const original=fs.readFileSync(path.join(dir,"ledger.json"));
    const checked=loadSabyExportResume(dir,pilotPath);
    assert.equal(checked.ticket.id,ticket.id);
    assert.equal(checked.ticket.receipt_key,key);
    assert.equal(checked.priorSupplement,null);
    assert.deepEqual(checked.report.unprocessed,ids.slice(1));
    assert.deepEqual(fs.readFileSync(path.join(dir,"ledger.json")),original);
    // Altering the original plan bytes, even without changing semantics,
    // or substituting a different report/remaining set must fail closed.
    fs.writeFileSync(pilotPath,bytes+" ");
    assert.throws(()=>loadSabyExportResume(dir,pilotPath),/MANIFEST/);
    fs.writeFileSync(pilotPath,bytes);
    put("report.json",{...report,unprocessed:[...report.unprocessed].reverse()});
    assert.throws(()=>loadSabyExportResume(dir,pilotPath),/REMAINING_PLAN/);
    put("report.json",report);
    const bad=structuredClone(saved);bad.items[0].reason="submission_uncertain";
    put("ledger.json",bad);
    assert.throws(()=>loadSabyExportResume(dir,pilotPath),/NO_ACKNOWLEDGED_DOWNLOAD/);
    put("ledger.json",saved);
    put("observation-"+ticket.id+".json",{id:ticket.id});
    assert.throws(()=>loadSabyExportResume(dir,pilotPath),/OBSERVATION_ALREADY_EXISTS/);
    fs.unlinkSync(path.join(dir,"observation-"+ticket.id+".json"));
    const evidence={owner,observed_at:timestamp,index:null,financials:null};
    put("supplement-"+ticket.id+".json",evidence);
    assert.deepEqual(loadSabyExportResume(dir,pilotPath).priorSupplement,evidence);
    // The canonical original manifest remains the source of plan identity
    // when an attempted recovery itself safely stopped.
    put("report.json",{...report,commit:"b".repeat(40),origin_commit:commit,stopped:"reconciliation_required",resume_count:1,cumulative_wall_ms:2000});
    assert.equal(loadSabyExportResume(dir,pilotPath).report.resume_count,1);
  }finally{fs.rmSync(temp,{recursive:true,force:true});}
});

test("continue only unsubmitted companies after a pre-reservation stop, retain completed receipt provenance",async()=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"rr-saby-export-continue-")),root=fs.realpathSync(temp);
  try{
    const stamp="1796126715",dir=path.join(root,"result-"+stamp),pilotPath=path.join(root,"pilot-"+stamp+".json");
    fs.mkdirSync(dir);
    const plan=buildSabyExportPilot(source(),{sourceId:"test"}),bytes=JSON.stringify(plan,null,2)+"\n";
    fs.writeFileSync(pilotPath,bytes);
    const planSha=h(bytes),ids=plan.references.map(x=>x.inn),first=plan.cohort.selected[0].row;
    const owner={inn:ids[0],name:first["Организация"],verified:true,kpp:"770101001",source_url:sourceUrl,verified_at:timestamp};
    let saved;
    const q=createSabyExportQueue({maxPending:1,persist:async s=>{saved=s;},now:()=>timestamp});
    const t=await q.reserve(owner,request),key=h("ready-receipt"),sha=h("operator-xlsx");
    await q.submitted(t.id,key);await q.ready(t.id,key);await q.uncertain(t.id,"download_failed");
    await q.parsedFromOperatorFile(t.id,key,{identity:{status:"matched_export",inn:owner.inn,kpp:owner.kpp,name:owner.name},
      file_sha256:sha,file_source:"operator_supplied"},{operatorConfirmed:true,expectedSha256:sha});
    const obs={id:t.id,inn:owner.inn,file_sha256:sha,identity:"matched_export",selected_request:request,file_source:"operator_supplied"};
    const put=(name,data)=>fs.writeFileSync(path.join(dir,name),JSON.stringify(data,null,2)+"\n");
    const commit="a".repeat(40);
    put("run.json",{version:1,commit,max_pending:1,companies:ids,pilot_sha256:planSha});
    const report={version:1,commit,max_pending:1,pilot_sha256:planSha,wall_ms:1000,stopped:"card_open_error",
      states:[{inn:owner.inn,state:"parsed",file_source:"operator_supplied"}],
      review:[{inn:ids[1],reason:"card_unavailable"}],observations:[obs],unprocessed:ids.slice(2),
      production_sqlite_writes:0,openai_requests:0};
    put("report.json",report);put("ledger.json",saved);put("observation-"+t.id+".json",obs);
    put("vehicle-evidence-"+t.id+".json",{id:t.id,inn:owner.inn,file_sha256:sha,file_source:"operator_supplied"});
    const original=fs.readFileSync(path.join(dir,"ledger.json"));
    const checked=loadSabyExportResume(dir,pilotPath);
    assert.equal(checked.mode,"continue_unsubmitted");assert.equal(checked.ticket,null);
    assert.deepEqual(checked.remaining,ids.slice(1));assert.deepEqual(checked.ledger,saved);
    assert.deepEqual(fs.readFileSync(path.join(dir,"ledger.json")),original);
    put("report.json",{...report,review:[{inn:ids[0],reason:"card_unavailable"}]});
    assert.throws(()=>loadSabyExportResume(dir,pilotPath),/PRE_SUBMIT_CONTINUATION/);
    put("report.json",{...report,unprocessed:ids.slice(1)});
    assert.throws(()=>loadSabyExportResume(dir,pilotPath),/REMAINING_PLAN/);
    put("report.json",report);
    const orphan="supplement-00000000-0000-4000-8000-000000000999.json";
    put(orphan,{owner});
    assert.throws(()=>loadSabyExportResume(dir,pilotPath),/ORPHAN_ARTIFACT/);
    fs.unlinkSync(path.join(dir,orphan));
    put("vehicle-evidence-"+t.id+".json",{id:t.id,inn:owner.inn,file_sha256:h("different"),file_source:"operator_supplied"});
    assert.throws(()=>loadSabyExportResume(dir,pilotPath),/VEHICLE_EVIDENCE/);
    put("vehicle-evidence-"+t.id+".json",{id:t.id,inn:owner.inn,file_sha256:sha,file_source:"operator_supplied"});
    if(ids.length>=3){
      const deferred={inn:ids[1],reason:"card_legal_name_unverified"};
      const continued={...report,review:[deferred,{inn:ids[2],reason:"card_unavailable"}],unprocessed:ids.slice(3)};
      put("report.json",continued);
      put("review-"+ids[1]+".json",{version:1,pilot_sha256:planSha,review:deferred,new_save:false});
      const c=loadSabyExportResume(dir,pilotPath);
      assert.deepEqual(c.deferred,[deferred]);assert.deepEqual(c.remaining,ids.slice(2));
      put("review-"+ids[1]+".json",{version:1,pilot_sha256:planSha,review:deferred,new_save:true});
      assert.throws(()=>loadSabyExportResume(dir,pilotPath),/DEFERRED_EVIDENCE/);
      put("review-"+ids[1]+".json",{version:1,pilot_sha256:planSha,review:deferred,new_save:false});
      put("report.json",report);
      assert.throws(()=>loadSabyExportResume(dir,pilotPath),/ORPHAN_REVIEW/);
    }
  }finally{fs.rmSync(temp,{recursive:true,force:true});}
});

test("raw historical truck comparison remains candidate-only even when counts and models match",()=>{
  const ref={trucks:{count:2,model_year_sha256:h(JSON.stringify([
    JSON.stringify(["камаз 5490",2020]),JSON.stringify(["камаз 5490",2021])
  ].sort()))},fleet:{count:3}};
  const fleet={status:"exported",exported_rows:3,groups:[
    {category:"Грузовые",count:2,vehicles:[{label:"КАМАЗ 5490",year:2021},{label:"КАМАЗ 5490",year:2020}]},
    {category:"Коммерческие",count:1,vehicles:[{label:"ГАЗ",year:2010}]}
  ]};
  const r=compareSabyExportCandidateFleet(fleet,ref);
  assert.equal(r.truck_count_comparison,"match");assert.equal(r.truck_model_comparison,"match");
  assert.equal(r.candidate_total_comparison,"match");assert.equal(r.complete_inventory_claim,false);
  fleet.groups[0].vehicles[0].label=null;
  assert.equal(compareSabyExportCandidateFleet(fleet,ref).truck_model_comparison,"unavailable");
  fleet.status="duplicate_vehicle_id";
  assert.equal(compareSabyExportCandidateFleet(fleet,ref).candidate_truck_rows,null);
  assert.equal(compareSabyExportCandidateFleet({status:"unknown",exported_rows:0,groups:[]},ref).truck_count_comparison,"unavailable");
});

test("stable passive navigation count can match export rows without proving full inventory",()=>{
  const inn="7707083893";
  const o={identity:{inn},contacts:{phones:[],emails:[]},financials:{employees:null},
    fleet:{status:"exported",sheet_status:"visible",exported_rows:1,model_rows:1,year_rows:1,
      groups:[{category:"Грузовые",count:1,model_rows:1,year_rows:1}],inventory:null,partial:null},
    live_evidence:{index:null,navigation_total:1,financials:null}};
  const r={inn,phones:[],emails:[],employees:null,revenue:null,trucks:{count:1},
    fleet:{status:"unknown",count:null,groups:[]}};
  const s=()=>summarizeSabyExportPilot(o,r).fleet;
  assert.equal(s().navigation_row_comparison,"match");
  assert.equal(s().live_index_total,null);
  assert.equal(s().live_truck_count,null);
  assert.equal(s().full_inventory_verified,false);
  o.live_evidence.navigation_total=2;
  assert.equal(s().navigation_row_comparison,"changed");
  o.live_evidence.phase="after_original_submission";
  assert.equal(s().navigation_row_comparison,"not_contemporaneous");
  delete o.live_evidence.phase;
  o.fleet.sheet_status="hidden";
  assert.equal(s().navigation_row_comparison,"selection_conflict");
  o.fleet.sheet_status="visible";o.fleet.status="duplicate_vehicle_id";
  assert.equal(s().navigation_row_comparison,"invalid_export");
});

test("30-company plan excludes earlier attempts BEFORE deterministic stratification",()=>{
  // Generate checksum-valid, unique 10-digit legal entity INNs.
  const mk=n=>{
    const a=String(770000000+n).split("").map(Number),w=[2,4,10,3,5,9,4,6,8];
    return a.join("")+String(a.reduce((sum,d,i)=>sum+d*w[i],0)%11%10);
  };
  const cp=source();
  cp.final_result.direct_buyers=Array.from({length:45},(_,i)=>company(mk(i+1),"ООО Компания "+(i+1)));
  const excluded=cp.final_result.direct_buyers.slice(0,10).map(r=>r["ИНН"]);
  const plan=buildSabyExportPilot(cp,{sourceId:"test",excluded,excludedReceiptKeys:[h("old")],limit:30});
  assert.equal(plan.references.length,30);
  assert.ok(plan.references.every(r=>!excluded.includes(r.inn)));
  assert.deepEqual(plan.excluded_receipt_keys,[h("old")]);
  assert.deepEqual(validateSabyExportPilot(plan),plan);
});

test("real 30-company stop pattern (10 parsed, 2 rejected, 11 deferred, 7 untouched) permits only the untouched suffix",async()=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"rr-saby-export-circuit30-")),root=fs.realpathSync(temp);
  try{
    const stamp="1796191432",dir=path.join(root,"result-"+stamp),pilotPath=path.join(root,"pilot-"+stamp+".json");
    fs.mkdirSync(dir);
    const mk=n=>{const a=String(770000000+n).split("").map(Number),w=[2,4,10,3,5,9,4,6,8];
      return a.join("")+String(a.reduce((sum,d,i)=>sum+d*w[i],0)%11%10);};
    const cp=source();cp.final_result.direct_buyers=Array.from({length:30},(_,i)=>company(mk(i+1),"ООО Компания "+(i+1)));
    const plan=buildSabyExportPilot(cp,{sourceId:"test",limit:30}),bytes=JSON.stringify(plan,null,2)+"\n";
    fs.writeFileSync(pilotPath,bytes);
    const sha=h(bytes),ids=plan.references.map(r=>r.inn),commit="a".repeat(40);
    const put=(name,data)=>{const bytes=JSON.stringify(data,null,2)+"\n";fs.writeFileSync(path.join(dir,name),bytes);return h(bytes);};
    let saved;const q=createSabyExportQueue({maxPending:1,persist:async s=>{saved=s;},now:()=>timestamp});
    const pattern=["p","d","p","f","d","d","p","p","d","d","p","d","p","d","f","p","p","d","p","p","d","d","d"];
    const review=[],observations=[],rejections=[];
    for(const [i,state] of pattern.entries()){
      const inn=ids[i],row=plan.cohort.selected[i].row;
      if(state==="d"){
        const r={inn,reason:"card_legal_name_unverified"};review.push(r);
        put("review-"+inn+".json",{version:1,pilot_sha256:sha,review:r,new_save:false});continue;
      }
      const owner={inn,name:row["Организация"],verified:true,kpp:"770101001",source_url:sourceUrl,verified_at:timestamp};
      const t=await q.reserve(owner,request),key=h("receipt-"+inn),file=h("xlsx-"+inn);
      await q.submitted(t.id,key);await q.ready(t.id,key);
      put("supplement-"+t.id+".json",{owner});
      if(state==="f"){
        await q.fallback(t.id,"parse_failed",{confirmedTerminal:true});
        // First failure is legacy: no rejection artifact. New failure
        // is durably tied to the exact receipt and rejected file hash.
        if(rejections.length){
          const d={version:1,id:t.id,inn,receipt_key:key,reason:"SABY_EXPORT_IDENTITY_MISMATCH_KPP",file_sha256:file,byte_count:112980};
          put("rejected-"+t.id+".json",d);rejections.push(d);
        }else rejections.push({id:t.id});
        continue;
      }
      await q.parsed(t.id,key,{identity:{status:"matched_export",inn,kpp:owner.kpp,name:owner.name},file_sha256:file});
      const comparison={id:t.id,inn,owner:{inn,name:owner.name,kpp:owner.kpp,source_url:sourceUrl},file_sha256:file,file_source:"automated"};
      const obs={id:t.id,inn,file_sha256:file,identity:"matched_export",selected_request:request,
        comparison_sha256:put("comparison-"+t.id+".json",comparison)};
      put("observation-"+t.id+".json",obs);observations.push(obs);
      put("vehicle-evidence-"+t.id+".json",{id:t.id,inn,file_sha256:file});
    }
    put("run.json",{version:1,commit,max_pending:1,companies:ids,pilot_sha256:sha});
    put("ledger.json",saved);
    const report={version:1,commit,max_pending:1,pilot_sha256:sha,wall_ms:1000,stopped:"company_review_circuit",
      states:saved.items.map(t=>({inn:t.owner.inn,state:t.state,...(t.reason?{reason:t.reason}:{})})),
      review,observations,unprocessed:ids.slice(23),production_sqlite_writes:0,openai_requests:0};
    put("report.json",report);
    const checked=loadSabyExportResume(dir,pilotPath);
    assert.equal(checked.mode,"continue_unsubmitted");assert.equal(checked.ticket,null);
    assert.equal(checked.ledger.items.filter(t=>t.state==="parsed").length,10);
    assert.equal(checked.ledger.items.filter(t=>t.state==="fallback").length,2);
    assert.equal(checked.deferred.length,11);assert.deepEqual(checked.remaining,ids.slice(23));
    const d=rejections[1],filename="rejected-"+d.id+".json";
    put(filename,{...d,receipt_key:h("wrong")});
    assert.throws(()=>loadSabyExportResume(dir,pilotPath),/REJECTED_ARTIFACT/);
    put(filename,d);
    put("rejected-"+observations[0].id+".json",d);
    assert.throws(()=>loadSabyExportResume(dir,pilotPath),/REJECTED_ARTIFACT/);
    fs.unlinkSync(path.join(dir,"rejected-"+observations[0].id+".json"));
    assert.deepEqual(loadSabyExportResume(dir,pilotPath).remaining,ids.slice(23));
  }finally{fs.rmSync(temp,{recursive:true,force:true});}
});

import {describeSabySizePilot,chooseSabySizePilot} from "../src/sabyExportSizePilot.js";
function sizeSource(region="Размерный тест"){
  // Valid 10-digit INNs, never rely on arbitrary fabricated checksums.
  const inn=i=>{
    const first="770000"+String(i).padStart(3,"0");
    const k=[2,4,10,3,5,9,4,6,8].reduce((s,w,j)=>s+w*Number(first[j]),0)%11%10;
    return first+k;
  };
  const rows=Array.from({length:42},(_,i)=>company(inn(i+1),"ООО Компания "+(i+1)));
  for(let i=0;i<24;i++){
    const row=rows[i],count=i<8?125:i<16?35:3;
    applySabyEnrichment(row,{source:"SABY",source_url:sourceUrl,
      identity:{inn:row["ИНН"],name:row["Организация"],verified:true,kpp:"770101001"},
      collected_at:timestamp,contacts:{status:"collected",phones:["74951234567"],emails:["sales@example.test"]},
      trucks:{status:"verified",count,vehicles:Array.from({length:count},()=>({model:"КАМАЗ 5490",year:2020}))}
    },{transport:true});
  }
  return {version:1,phase:"completed",source_mode:"full",region,
    final_result:{direct_buyers:rows,intermediaries:[],leasing:[],statistics:[]}};
}
test("size-balanced pilot keeps small and unknown controls alongside large fleets and excludes old owners",()=>{
  const cp=sizeSource(),original=structuredClone(cp),excluded=[cp.final_result.direct_buyers[0]["ИНН"]];
  const plan=buildSabyExportPilot(cp,{sourceId:"size",limit:30,excluded,sizeBalanced:true});
  const d=describeSabySizePilot(plan);
  assert.equal(d.companies,30);assert.equal(d.suitable,true);
  assert.ok(d.selected.large>0&&d.selected.medium>0&&d.selected.small>0&&d.unknown_or_zero_truck_controls>0);
  assert.equal(plan.references.some(r=>excluded.includes(r.inn)),false);
  assert.deepEqual(cp,original);
  assert.deepEqual(buildSabyExportPilot(cp,{sourceId:"size",limit:30,excluded,sizeBalanced:true}),plan);
  const e=plan.cohort.selected.findIndex(x=>x.size_band==="large");
  const broken=structuredClone(plan);broken.cohort.selected[e].size_count++;
  assert.throws(()=>validateSabyExportPilot(broken),/SIZE_REFERENCE/);
});
test("automatic selection stays deterministic and refuses a cohort without useful large controls",()=>{
  const large=buildSabyExportPilot(sizeSource("Б"),{sourceId:"b",limit:30,sizeBalanced:true});
  const same=buildSabyExportPilot(sizeSource("А"),{sourceId:"a",limit:30,sizeBalanced:true});
  assert.equal(chooseSabySizePilot([large,same]).plan.cohort.region,"А");
  assert.equal(chooseSabySizePilot([same,large]).plan.cohort.region,"А");
  const tooSmall=buildSabyExportPilot(source(),{sourceId:"small",limit:30,sizeBalanced:true});
  assert.equal(describeSabySizePilot(tooSmall).suitable,false);
  assert.equal(chooseSabySizePilot([tooSmall]).plan,null);
  assert.throws(()=>chooseSabySizePilot([large,large]),/DUPLICATE_REGION/);
});
test("automatic size-cohort scan uses only completed SQLite checkpoints and fails closed before live work",()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"rr-saby-size-pilot-"));
  try{
    // Reuse a completed two-owner legacy smoke as mandatory prior history.
    // The full journal gate itself is covered by the existing planner test.
    const dbfile=path.join(root,"checkpoints.sqlite"),db=new DatabaseSync(dbfile);
    db.exec("CREATE TABLE research_checkpoints(id TEXT,region TEXT,phase TEXT,status TEXT,updated_at TEXT,payload TEXT)");
    const cp=sizeSource("Большой регион");
    db.prepare("INSERT INTO research_checkpoints VALUES(?,?,?,?,?,?)")
      .run("size",cp.region,"completed","completed",timestamp,JSON.stringify(cp));
    db.close();
    const before=fs.readFileSync(dbfile),out=path.join(root,"pilot-123.json");
    const script=fileURLToPath(new URL("../scripts/saby-export-pilot-plan.js",import.meta.url));
    const r=spawnSync(process.execPath,[script,"--runroot="+root,"--db="+dbfile,"--region=auto",
      "--size-balanced","--limit=30","--out="+out],{encoding:"utf8",timeout:20000,windowsHide:true});
    assert.notEqual(r.status,0);
    assert.match(r.stderr,/FIRST_SMOKE_REQUIRED/);
    assert.equal(fs.existsSync(out),false);
    assert.deepEqual(fs.readFileSync(dbfile),before);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

import {summarizeSabySizePerformance} from "../src/sabyExportSizePilot.js";
test("size report compares exact nonoverlapping same-owner intervals and retains strict wall gate",()=>{
  const plan=buildSabyExportPilot(sizeSource(),{sourceId:"size",limit:30,sizeBalanced:true});
  const ids=plan.references.map(r=>r.inn);
  const events=ids.flatMap((inn,i)=>[
    {stage:"size_company_begin",inn,offset_ms:i*100+10},
    {stage:"size_company_end",inn,offset_ms:i*100+50,elapsed_ms:40,outcome:i===0?"deferred":"terminal"}
  ]);
  const journal={pilot:plan,report:{events,wall_ms:3200},deferred:[{inn:ids[0]}],inlineRows:ids.slice(1).map(inn=>({
    inn,export_full_inventory:false,sources:{fleet:"xlsx_card_same_visit_categories",revenue:"pending_same_visit"}
  }))};
  const baseline=ids.map((inn,i)=>({inn,status:i===0?"review":"verified",elapsed_ms:80}));
  const candidate=ids.map((inn,i)=>({inn,status:i===0?"review":"verified"}));
  const comparison={rows:ids.map((inn,i)=>({inn,issues:i===0?["candidate_unverified","baseline_unverified"]:[],
    lost_phones:0,lost_emails:0}))};
  const args={journal,baseline,candidate,comparison};
  const result=summarizeSabySizePerformance(args);
  assert.equal(result.candidate_company_work_ms,1200);
  assert.equal(result.candidate_other_wall_ms,2000);
  assert.equal(result.jointly_unverified,1);
  assert.equal(result.relative_no_regression_on_verified_baseline,true);
  assert.equal(result.hybrid_category_fleet,29);
  assert.equal(result.pending_finance,29);
  assert.equal(result.wall_acceptance_unchanged,true);
  assert.ok(result.groups.every(g=>g.work_ratio===2));
  comparison.rows[1].issues=["emails_lost"];comparison.rows[1].lost_emails=1;
  assert.equal(summarizeSabySizePerformance(args).relative_no_regression_on_verified_baseline,false);
  const invalid=structuredClone(journal);
  invalid.report.events[1].elapsed_ms++;
  assert.throws(()=>summarizeSabySizePerformance({...args,journal:invalid}),/TIMING_END/);
  const incomplete=structuredClone(journal);incomplete.report.events.pop();
  assert.throws(()=>summarizeSabySizePerformance({...args,journal:incomplete}),/TIMING_COVERAGE/);
});

test("real automatic planner selects the suitable completed source with prior history and leaves SQLite unchanged",async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"rr-saby-size-plan-"));
  try{
    const cp=sizeSource("Большой регион"),old=source();
    const previous=path.join(root,"result-1");fs.mkdirSync(previous);
    let ledger;const q=createSabyExportQueue({maxPending:1,persist:async s=>{ledger=s;},now:()=>timestamp});
    const ids=[cp.final_result.direct_buyers[0]["ИНН"],"0275009544"],observations=[];
    const put=(name,value)=>fs.writeFileSync(path.join(previous,name),JSON.stringify(value));
    for(const inn of ids){
      const o={inn,name:"ООО Тест",verified:true,kpp:"770101001",source_url:sourceUrl,verified_at:timestamp};
      const t=await q.reserve(o,request),key=h("size-receipt"+inn);
      await q.submitted(t.id,key);await q.ready(t.id,key);
      const obs={identity:{status:"matched_export",inn,kpp:o.kpp,name:o.name},file_sha256:h("size-file"+inn)};
      await q.parsed(t.id,key,obs);
      const s={id:t.id,inn,file_sha256:obs.file_sha256,selected_request:request,identity:"matched_export"};
      put("observation-"+t.id+".json",s);observations.push(s);
    }
    const rev="a".repeat(40);
    put("ledger.json",ledger);
    put("run.json",{version:1,commit:rev,max_pending:1,companies:ids});
    put("report.json",{version:1,commit:rev,max_pending:1,stopped:null,
      states:ids.map(inn=>({inn,state:"parsed"})),review:[],unprocessed:[],observations});
    const dbfile=path.join(root,"checkpoints.sqlite"),db=new DatabaseSync(dbfile);
    db.exec("CREATE TABLE research_checkpoints(id TEXT,region TEXT,phase TEXT,status TEXT,updated_at TEXT,payload TEXT)");
    const add=(id,region,phase,status,date,payload)=>db.prepare("INSERT INTO research_checkpoints VALUES(?,?,?,?,?,?)")
      .run(id,region,phase,status,date,JSON.stringify(payload));
    add("size",cp.region,"completed","completed",timestamp,cp);
    add("small",old.region,"completed","completed",timestamp,old);
    add("unfinished",cp.region,"stage12","running","2026-12-02T10:00:00Z",sizeSource(cp.region));
    db.close();
    const before=fs.readFileSync(dbfile),out=path.join(root,"pilot-123.json");
    const script=fileURLToPath(new URL("../scripts/saby-export-pilot-plan.js",import.meta.url));
    const args=[script,"--runroot="+root,"--db="+dbfile,"--region=auto","--size-balanced","--limit=30"];
    const r=spawnSync(process.execPath,[...args,"--out="+out],{encoding:"utf8",timeout:20000,windowsHide:true});
    assert.equal(r.status,0,r.stdout+r.stderr);
    assert.match(r.stdout,/SABY_EXPORT_SIZE_COHORT_SCAN/);
    const plan=validateSabyExportPilot(JSON.parse(fs.readFileSync(out,"utf8")));
    assert.equal(plan.cohort.source_checkpoint,"size");
    assert.equal(plan.references.length,30);
    assert.ok(plan.references.every(x=>!ids.includes(x.inn)));
    assert.deepEqual(fs.readFileSync(dbfile),before);
    const beforePlan=fs.readFileSync(out);
    const repeated=spawnSync(process.execPath,[...args,"--out="+out],{encoding:"utf8",timeout:20000,windowsHide:true});
    assert.notEqual(repeated.status,0);assert.deepEqual(fs.readFileSync(out),beforePlan);
    const impossible=spawnSync(process.execPath,[script,"--runroot="+root,"--db="+dbfile,
      "--region="+old.region,"--size-balanced","--limit=30","--out="+path.join(root,"pilot-124.json")],
      {encoding:"utf8",timeout:20000,windowsHide:true});
    assert.notEqual(impossible.status,0);
    assert.match(impossible.stderr,/NO_SUITABLE_SIZE_COHORT/);
    assert.equal(fs.existsSync(path.join(root,"pilot-124.json")),false);
    assert.deepEqual(fs.readFileSync(dbfile),before);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
