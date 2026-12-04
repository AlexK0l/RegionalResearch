import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {DatabaseSync} from "node:sqlite";
import {auditSabyRegionalWorkload} from "../src/sabyRegionalWorkloadAudit.js";
const row=(inn,name,phone="")=>({"ИНН":inn,"Организация":name,"Телефон":phone,
  "Электронная почта":"","Численность":"","Выручка последнего подтвержденного года":""});
function fixture(){
  return {version:1,region:"Тестовый регион",source_mode:"full",phase:"completed",stage12_duration_ms:500000,
    final_result:{direct_buyers:[row("1000002634","ООО Альфа","74951234567"),row("","ООО Нет ИНН")],
      intermediaries:[row("7707083893","ООО Бета","74951234567"),row("123456789012","ИП Тест")],
      leasing:[row("1000001084","ООО Дубль"),row("1000001084","ООО Дубль 2")]},
    saby_pass_state:{version:1,strategy:"full_card_v3",planned_inns:["1000002634","7707083893","1000001084"],
      attempted:["full:1000002634","retry:1000002634","full:7707083893"],
      full_card_attempts:{"full:1000002634":{contacts:true,financials:true,trucks:true},
        "retry:1000002634":{contacts:true,financials:false,trucks:false},
        "full:7707083893":{contacts:true,financials:true,trucks:true}},
      timing:{visits:3,visit_ms:120000}},
    saby_stats:{totalAttempts:3,verified:2,deferred:1,fullSweepCompleted:true}};
}
test("saved result audit counts all commercial sheets, IPs, shared phones and repeat visits, not a new baseline",()=>{
  const cp=fixture(),before=structuredClone(cp),r=auditSabyRegionalWorkload(cp);
  assert.deepEqual(cp,before);
  assert.equal(r.total.rows,6);assert.equal(r.total.eligible,3);
  assert.equal(r.total.invalid,1);assert.equal(r.total.duplicate,2);
  assert.equal(r.total.legal_entities,2);assert.equal(r.total.individual_entrepreneurs,1);
  assert.equal(r.total.remaining_work,3);assert.equal(r.total.remaining_individual_entrepreneurs,1);
  assert.equal(r.total.missing_phone,1);assert.equal(r.shared_visible_phone_numbers,1);
  assert.equal(r.old_sweep.old_plan_still_present_in_saved_result,2);
  assert.equal(r.old_sweep.attempts.repeat_visits,1);
  assert.equal(r.old_sweep.measured_visit_ms,120000);
  assert.equal(r.old_sweep.stage12_invocation_clock_trusted,false);
  assert.equal(r.old_sweep.full_continuous_regional_wall_ms,null);
  assert.equal(r.by_sheet.leasing.duplicate,2);
  assert.doesNotMatch(JSON.stringify(r),/74951234567|1000002634/);
});
test("actual read-only CLI reads latest completed checkpoints and leaves database byte-for-byte unchanged",()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"rr-saby-regional-"));
  try{
    const file=path.join(root,"checkpoints.sqlite"),db=new DatabaseSync(file);
    db.exec("CREATE TABLE research_checkpoints(id TEXT,region TEXT,phase TEXT,status TEXT,updated_at TEXT,payload TEXT)");
    const add=db.prepare("INSERT INTO research_checkpoints VALUES(?,?,?,?,?,?)"),cp=fixture();
    add.run("older",cp.region,"completed","completed","2026-11-01",JSON.stringify(cp));
    add.run("latest",cp.region,"completed","completed","2026-12-01",JSON.stringify(cp));
    add.run("running",cp.region,"saby","running","2026-12-02",JSON.stringify(cp));
    db.close();
    const before=fs.readFileSync(file);
    const script=fileURLToPath(new URL("../scripts/saby-regional-readiness-audit.js",import.meta.url));
    const r=spawnSync(process.execPath,[script,"--db="+file],{encoding:"utf8",timeout:20000,windowsHide:true});
    assert.equal(r.status,0,r.stdout+r.stderr);assert.match(r.stdout,/"checkpoint":"latest"/);
    assert.doesNotMatch(r.stdout,/"checkpoint":"older"|"checkpoint":"running"|74951234567/);
    assert.match(r.stdout,/"audited":1,"skipped":0/);
    assert.deepEqual(fs.readFileSync(file),before);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
