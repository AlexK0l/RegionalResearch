import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {DatabaseSync} from "node:sqlite";
import {loadSabyHistoricalNavigation,applySabyHistoricalNavigationPlan} from "../src/sabyHistoricalNavigationStore.js";
const a="7707083893",b="7702070139",at="2026-11-28T10:00:00Z",
  url=n=>"https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-00000000000"+n;
const row=(inn,kpp,n)=>({"ИНН":inn,"Организация":inn===a?"ООО Альфа":"ООО Бета","Телефон":"OLD",
  __evidence:{saby:{inn,kpp,source_url:url(n),verified_at:at,collection:{contacts:"collected"},
    phones:["74951234567"],vehicle_fleet:{private_fixture:"not_navigation"}}}});
const target=inn=>({"ИНН":inn,"Организация":inn===a?"ООО Альфа":"ООО Бета","Телефон":"",
  __evidence:{source_urls:["https://example.test/"]}});
test("completed SQLite projection reuses only consistent identity routes; active and incompatible sources excluded",()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"rr-nav-store-")),file=path.join(dir,"cp.sqlite");
  let db=new DatabaseSync(file);
  try{
    db.exec("CREATE TABLE research_checkpoints(id TEXT,region TEXT,mode TEXT,status TEXT,phase TEXT,pipeline_version INTEGER,updated_at TEXT,payload TEXT)");
    const add=(id,region,status,version,rows)=>db.prepare("INSERT INTO research_checkpoints VALUES(?,?,?,?,?,?,?,?)")
      .run(id,region,"full",status,status==="completed"?"completed":"saby",version,at,
        JSON.stringify({final_result:{direct_buyers:rows,intermediaries:[],leasing:[]}}));
    add("1","Target","completed",1,[row(a,"770101001",1),row(b,"770201001",2)]);
    add("2","Other","completed",1,[row(b,"770202001",3)]);
    add("3","Target","resumable",1,[row(a,"770102001",4)]);
    add("4","Target","completed",2,[row(a,"770102001",4)]);
    db.close();db=null;
    const selected=[{row:target(a)},{row:target(b)}],plan=loadSabyHistoricalNavigation({selected,region:"Target",dbPath:file,pipelineVersion:1});
    assert.equal(plan.summary.sources,2);
    assert.equal(plan.summary.blocked,1);
    assert.equal(applySabyHistoricalNavigationPlan(selected,plan),1);
    assert.equal(selected[0].row.__evidence.saby_navigation_hint.source_url,url(1));
    assert.equal(selected[0].row.__evidence.saby,undefined);
    assert.equal(selected[0].row["Телефон"],"");
    assert.equal(selected[1].row.__evidence.saby_navigation_hint,undefined);
    assert.ok(!JSON.stringify(plan).includes("74951234567"));
    assert.ok(!JSON.stringify(plan).includes("private_fixture"));
  }finally{db?.close();fs.rmSync(dir,{recursive:true,force:true});}
});
