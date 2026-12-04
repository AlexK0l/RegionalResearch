import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {observeSabyPendingFinance,combineSabyPendingFinance,attachSabyPendingFinance} from "../src/sabyExportPendingFinance.js";
import {projectSabyExportAcceptance} from "../src/sabyExportAcceptance.js";
import {planSabyExportGaps} from "../src/sabyExportGapPlan.js";
const h=x=>createHash("sha256").update(x).digest("hex");
const owner={inn:"1000001084",name:"ООО Альфа",kpp:"100001001",
  source_url:"https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000001",
  verified_at:"2026-12-02T10:00:00Z"};
const receiptKey=h("receipt"),created="2026-12-02T10:00:03Z";
const reserved={id:"00000000-0000-4000-8000-000000000002",state:"reserved",owner,created_at:created,updated_at:created};
const ready={...reserved,state:"ready",receipt_key:receiptKey,updated_at:"2026-12-02T10:00:11Z",selected_request:{fleet_unavailable:true}};
const fresh={...owner,verified:true,verified_at:"2026-12-02T10:00:05Z"};
const financials={status:"collected",revenue_rub:1230000,revenue_year:2025,employees:4};
const now=()=>"2026-12-02T10:00:06Z";
const pre={status:"collected",employees:4};
const observation={identity:{...owner,status:"matched_export"},file_sha256:h("xlsx"),
  financials:{employees:4},contacts:{phones:[],emails:[]},fleet:{exported_rows:0,inventory:null,partial:null},
  live_evidence:{financials:pre,index:null,navigation_total:null,observed_at:"2026-12-02T10:00:01Z"}};
const readVisible=async()=>({owner:fresh,financials});
test("one read during fresh pending receipt can fill missing annual finance and skip later finance traversal",async()=>{
  let reads=0;
  const proof=await observeSabyPendingFinance({ticket:reserved,receiptKey,now,readVisible:async()=>{reads++;return readVisible();}});
  assert.equal(reads,1);
  assert.deepEqual(combineSabyPendingFinance(ready,pre,proof,4),financials);
  const x=attachSabyPendingFinance(observation,ready,proof);
  assert.deepEqual(x.live_evidence.financials,financials);
  assert.equal(x.live_evidence.observed_at,observation.live_evidence.observed_at);
  assert.equal(x.live_evidence.index,observation.live_evidence.index);
  assert.equal(observation.live_evidence.pending_finance_proof,undefined);
  const candidate=projectSabyExportAcceptance(x,ready,null,{availabilityAware:true});
  assert.equal(candidate.revenue_evidence_source,"pending_same_visit");
  assert.equal(candidate.revenue_rub,1230000);
  const reference={inn:owner.inn,phones:[],emails:[],fleet:{count:null,groups:[]},trucks:{count:null}};
  assert.equal(planSabyExportGaps(candidate,reference).financials,false);
});
test("foreign, stale, unconfirmed or conflicting pending finance never replaces actual data",async()=>{
  const proof=await observeSabyPendingFinance({ticket:reserved,receiptKey,now,readVisible});
  for(const p of [{...proof,receipt_key:h("wrong")},{...proof,ticket_id:"other"},
    {...proof,owner:{...fresh,kpp:"100002001"}},{...proof,owner:{...fresh,verified:false}},
    {...proof,owner:{...fresh,source_url:owner.source_url.replace(/000001$/,"000003")}},
    {...proof,owner:{...fresh,verified_at:"2026-12-02T10:00:02Z"}},
    {...proof,observed_at:"2026-12-02T10:00:12Z"},
    {...proof,financials:{status:"collected",revenue_rub:1230000,employees:4}}]){
    assert.equal(combineSabyPendingFinance(ready,pre,p,4),null);
    assert.equal(attachSabyPendingFinance(observation,ready,p),observation);
  }
  assert.equal(combineSabyPendingFinance(ready,pre,proof,5),null);
  assert.equal(combineSabyPendingFinance(ready,financials,proof,4),null);
  assert.equal(combineSabyPendingFinance({...ready,state:"reserved"},pre,proof,4),null);
  assert.equal(combineSabyPendingFinance({...ready,state:"parsed",file_source:"operator_supplied"},pre,proof,4),null);
  assert.equal(await observeSabyPendingFinance({ticket:ready,receiptKey,now,readVisible}),null);
});

test("pending finance v2 binds the already durable receipt and fresh post-submission owner",async()=>{
  const submitted={...reserved,state:"submitted",receipt_key:receiptKey,updated_at:"2026-12-02T10:00:04Z"};
  const proof=await observeSabyPendingFinance({ticket:submitted,receiptKey,now,readVisible});
  assert.equal(proof.version,2);assert.equal(proof.receipt_durable_at,submitted.updated_at);
  assert.deepEqual(combineSabyPendingFinance(ready,pre,proof,4),financials);
  assert.equal(await observeSabyPendingFinance({ticket:submitted,receiptKey:h("wrong"),now,readVisible}),null);
  assert.equal(await observeSabyPendingFinance({ticket:{...submitted,updated_at:"2026-12-02T10:00:06Z"},
    receiptKey,now,readVisible}),null);
  assert.equal(combineSabyPendingFinance(ready,pre,{...proof,receipt_durable_at:"2026-12-02T10:00:06Z"},4),null);
});
