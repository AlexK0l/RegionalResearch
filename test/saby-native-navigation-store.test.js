import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {randomUUID} from "node:crypto";
import {loadSabyNativeNavigation} from "../src/sabyNativeNavigationStore.js";
import {openSabyStage12ExportStore} from "../src/sabyStage12ExportStore.js";
import {applySabyHistoricalNavigationPlan} from "../src/sabyHistoricalNavigationStore.js";
import {SABY_EXPORT_REQUEST} from "../src/sabyExportPolicy.js";
const route="https://profile.saby.ru/page/contractor-info?id=11111111-1111-4111-8111-111111111111";
const owner={inn:"7707083893",name:"ООО Альфа",kpp:"770101001",source_url:route,verified:true,verified_at:new Date().toISOString()};
const target=()=>({row:{"ИНН":owner.inn,"Организация":owner.name,"Телефон":"","КПП":owner.kpp,__evidence:{source_urls:[]}}});
async function withDirectory(fn){
  const directory=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"rr-native-route-index-")));
  const append=async(o=owner,account="test")=>{
    const s=await openSabyStage12ExportStore({directory,account,sweepId:randomUUID()});
    try{
      const t=await s.queue.reserve(o,SABY_EXPORT_REQUEST);
      await s.queue.fallback(t.id,"export_failed",{confirmedTerminal:true});
    }finally{await s.close();}
  };
  try{await fn(directory,append);}finally{await fs.rm(directory,{recursive:true,force:true});}
}
test("native registry uses exact prior owner routes, not facts, and is account scoped",async()=>withDirectory(async(directory,append)=>{
  await append();
  const selected=[target()],plan=await loadSabyNativeNavigation({directory,account:"test",selected});
  assert.equal(plan.ledger_sweeps,1);assert.equal(plan.ledger_items,1);assert.equal(plan.hints.length,1);
  assert.equal(plan.hints[0].source_url,route);assert.equal(applySabyHistoricalNavigationPlan(selected,plan),1);
  assert.equal(selected[0].row["Телефон"],"");
  assert.equal(selected[0].row.__evidence.saby,undefined);
  assert.equal(selected[0].row.__evidence.saby_navigation_hint.source_url,route);
  assert.equal((await loadSabyNativeNavigation({directory,account:"another",selected:[target()]})).hints.length,0);
  assert.equal((await loadSabyNativeNavigation({directory,account:"test",selected})).hints.length,0);
}));
test("different explicit target KPP or any competing prior owner prevents route reuse",async()=>withDirectory(async(directory,append)=>{
  await append();
  const selected=[target()];selected[0].row["КПП"]="999999999";
  let p=await loadSabyNativeNavigation({directory,account:"test",selected});
  assert.equal(p.hints.length,0);assert.equal(p.summary.blocked,1);
  await append({...owner,source_url:route.replace("11111111","22222222")});
  p=await loadSabyNativeNavigation({directory,account:"test",selected:[target()]});
  assert.equal(p.ledger_sweeps,2);assert.equal(p.hints.length,0);assert.equal(p.summary.conflicting_source_owners,1);
}));
