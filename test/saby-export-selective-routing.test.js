import test from "node:test";
import assert from "node:assert/strict";
import {selectSabyLargeFleetRoute} from "../src/sabySelectiveExportPolicy.js";
import {runSabyExportPipeline} from "../src/sabyExportPipeline.js";
const now=Date.now(),at=new Date(now-1000).toISOString(),seen=new Date(now-500).toISOString();
const owner=(inn,name)=>({inn,name,kpp:"770101001",verified:true,verified_at:at,
  source_url:"https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000001"});
const a=owner("7707083893","Сбербанк"),b=owner("7702070139","ВТБ");
const evidence=(o,n,categories=null)=>({owner:o,mode:"export_first_passive",observed_at:seen,
  navigation_total:n,index:categories?{count:n,categories}:null});
const selection={format:"xlsx",sections:["О компании","Автопарк компании"]};
test("fresh positive size is only a route hint; unknown, small and no requested fleet stay card-only",()=>{
  const pick=(e,needsFleet=true)=>selectSabyLargeFleetRoute({owner:a,evidence:e,needsFleet,now});
  assert.equal(pick(evidence(a,2601)).route,"excel");
  assert.equal(pick(evidence(a,198)).route,"card");
  assert.equal(pick(evidence(a,2601),false).route,"card");
  assert.equal(pick(null).reason,"fleet_size_unconfirmed");
  assert.equal(pick(evidence(a,null)).absence_verified,false);
  const x=pick(evidence(a,300,[{category:"Грузовые",count:250},{category:"Легковые",count:50}]));
  assert.equal(x.reason,"large_fleet_category");assert.equal(x.inventory_verified,false);
  assert.throws(()=>pick(evidence(b,2601)),/EVIDENCE_OWNER/);
  assert.throws(()=>pick(evidence(a,300,[{category:"Грузовые",count:301}])),/INDEX/);
  assert.throws(()=>selectSabyLargeFleetRoute({owner:a,evidence:evidence(a,2601),needsFleet:true,now:now+181000}),/OWNER_AGE/);
});
function harness(){
  const calls=[],rows=[a,b].map(({inn,name})=>({inn,name})),owners=new Map([[a.inn,a],[b.inn,b]]);
  const receipt="a".repeat(64),sha="b".repeat(64);
  const adapter={maxPending:1,currentPage:()=>({}),openVerified:async row=>{calls.push("open:"+row.inn);return owners.get(row.inn);},
    takeUnsubmittedCard:async o=>{calls.push("handoff:"+o.inn);return {owner:o};},
    prepareExport:async o=>{calls.push("prepare:"+o.inn);return selection;},
    submit:async t=>{calls.push("save:"+t.owner.inn);return {status:"submitted",receipt_key:receipt,selected_request:selection};},
    poll:async t=>({status:"ready",receipt_key:t.receipt_key}),
    download:async t=>({receipt_key:t.receipt_key,bytes:Buffer.from("synthetic")})};
  const selectiveRouting={readEvidence:async o=>evidence(o,o.inn===a.inn?12:2601),
    needsFleet:async()=>true,persistRoute:async({owner:o})=>{calls.push("route:"+o.inn);},
    collectCard:async({owner:o})=>{calls.push("collect:"+o.inn);return {inn:o.inn,status:"verified",owner:o,owner_proof:"fresh_scoped_owner"};},
    persistCard:async({owner:o})=>{calls.push("card-durable:"+o.inn);}};
  return {calls,opts:{companies:rows,adapter,maxPending:1,selectiveRouting,
    persistLedger:async l=>{calls.push("ledger:"+l.items.at(-1)?.state);},
    persistObservation:async t=>{calls.push("workbook-durable:"+t.owner.inn);},
    afterTerminal:async t=>{calls.push("repair:"+t.owner.inn);},
    parse:async(bytes,o)=>({identity:{status:"matched_export",inn:o.inn,kpp:o.kpp,name:o.name},file_sha256:sha}),
    wait:async()=>{}}};
}
test("one serial hybrid plan persists small card, then reserves and exports only the large fleet",async()=>{
  const h=harness(),r=await runSabyExportPipeline(h.opts);
  assert.equal(r.stopped,null);assert.deepEqual(r.unprocessed,[]);
  assert.deepEqual(r.card_only,[{inn:a.inn,status:"verified",reason:"below_large_fleet_threshold"}]);
  assert.equal(r.ledger.items.length,1);assert.equal(r.ledger.items[0].owner.inn,b.inn);
  assert.equal(r.ledger.items[0].state,"parsed");
  assert.equal(h.calls.filter(x=>x.startsWith("save:")).join(), "save:"+b.inn);
  assert.equal(h.calls.filter(x=>x.startsWith("prepare:")).join(), "prepare:"+b.inn);
  assert.ok(h.calls.indexOf("card-durable:"+a.inn)<h.calls.indexOf("open:"+b.inn));
  assert.ok(h.calls.indexOf("route:"+b.inn)<h.calls.indexOf("ledger:reserved"));
  assert.ok(h.calls.indexOf("ledger:reserved")<h.calls.indexOf("save:"+b.inn));
});
test("failed route/storage/owner never authorizes a new export or falls back to another owner",async()=>{
  const h=harness();h.opts.selectiveRouting.persistCard=async()=>{throw Error("disk");};
  await assert.rejects(runSabyExportPipeline(h.opts),/disk/);
  assert.ok(!h.calls.some(x=>x.startsWith("save:")||x==="open:"+b.inn));
  const q=harness();q.opts.selectiveRouting.readEvidence=async()=>evidence(b,2601);
  assert.equal((await runSabyExportPipeline(q.opts)).stopped,"selective_route_unverified");
  assert.ok(!q.calls.some(x=>x.startsWith("prepare:")||x.startsWith("save:")));
  const r=harness();r.opts.selectiveRouting.collectCard=async()=>({inn:b.inn,status:"verified",owner:b,owner_proof:"fresh_scoped_owner"});
  await assert.rejects(runSabyExportPipeline(r.opts),/SELECTIVE_CARD_RESULT/);
  assert.ok(!r.calls.some(x=>x.startsWith("save:")));
  await assert.rejects(runSabyExportPipeline({...harness().opts,maxPending:2}),/ADAPTER_CAPACITY|SELECTIVE_CONFIG/);
  await assert.rejects(runSabyExportPipeline({...harness().opts,snapshot:{}}),/INLINE_CONFIG|SELECTIVE_CONFIG/);
});
