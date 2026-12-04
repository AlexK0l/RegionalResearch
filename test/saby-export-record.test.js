import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {applySabyEnrichment} from "../src/sabyEnrichment.js";
import {companyEmailCell,parseEmailEntries} from "../src/emailContact.js";
import {materializeSabyExportRecord,auditSabyExportRowApplication} from "../src/sabyExportRecord.js";
import {projectSabyExportAcceptance,projectSaby187Acceptance} from "../src/sabyExportAcceptance.js";
import {summarizeSabyExportPilot} from "../src/sabyExportPilot.js";
import {makeSabySingleVisitRow} from "../src/sabyExportSingleVisit.js";
import {observeSabyIndependentCategoryProof} from "../src/sabyExportSameVisitFleet.js";
const h=x=>createHash("sha256").update(x).digest("hex");
const inn="1000001084",name="ООО Альфа",source_url="https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000001";
const owner={inn,name,kpp:"100001001",source_url,verified:true,verified_at:"2026-12-02T10:00:00Z"};
const emails=Array.from({length:35},(_,i)=>"sales"+i+"@example.test");
function fixture(){
  const ticket={id:"00000000-0000-4000-8000-000000000002",state:"parsed",owner,receipt_key:h("receipt"),
    file_sha256:h("xlsx"),selected_request:{fleet_unavailable:false},updated_at:"2026-12-02T10:00:20Z"};
  const group={category:"Грузовые",count:2,model_rows:2,year_rows:2,
    vehicles:[{label:"КАМАЗ 5490",year:2020},{label:"MAN TGX",year:2021}]};
  const fleet={status:"exported",sheet_status:"visible",duplicate_vin_rows:0,exported_rows:3,
    model_rows:2,year_rows:3,groups:[group,{category:"Прицепы",count:1,model_rows:0,year_rows:1,
      vehicles:[{label:null,year:2018}]}]};
  const observation={identity:{status:"matched_export",inn,name,kpp:owner.kpp},file_sha256:ticket.file_sha256,
    contacts:{status:"candidates",phones:["74951234567"],emails:[...emails]},
    financials:{employees:4,revenue:null,revenue_candidate:{display_rub:123000,year:null}},fleet,
    live_evidence:{navigation_total:3,index:null,financials:null}};
  const reference={inn,phones:[],emails:[],revenue:null,employees:null,
    fleet:{status:"unknown",count:null,categories:[],groups:[]},trucks:{status:"unknown",count:null}};
  const row={"ИНН":inn,"Организация":name,"Телефон":"74951111111","Электронная почта":"prior@example.test",
    "Численность":"","Выручка последнего подтвержденного года":9000,"Наличие транспорта":""};
  const evidence={candidate:projectSabyExportAcceptance(observation,ticket,summarizeSabyExportPilot(observation,reference),
    {availabilityAware:true,crosscheckContacts:true}),
    vehicle:{id:ticket.id,inn,file_sha256:ticket.file_sha256,fleet},vehicle_sha256:h("vehicle"),
    comparison_sha256:h("comparison"),supplement_sha256:h("supplement"),rejection_sha256:null};
  const trailer={category:"Прицепы",count:1,vehicles:[{model:"Schmitz S01",year:2018}]};
  const summary={count:3,groups:[{category:"Грузовые",count:2,vehicles:null},trailer]};
  const cardRecord={identity:{...owner},source:"SABY",source_url,verified_navigation_url:source_url,
    collected_at:"2026-12-02T10:00:45Z",repair_owner_proof:{...owner,verified_at:"2026-12-02T10:00:25Z"},
    contacts:{status:"collected",phones:["74957654321"],emails:["card@example.test"],phone_details:[]},
    financials:{status:"collected",revenue_rub:123000,revenue_year:2025,employees:4},
    trucks:{status:"missing"},vehicle_fleet_partial:{status:"partial",announced_count:3,
      categories:summary.groups.map(({category,count})=>({category,count})),groups:[trailer]},errors:[]};
  const planSha=h("plan");
  return {ticket,observation,evidence,reference,row,summary,cardRecord,planSha};
}
async function withEntry(){
  const f=fixture(),proof=await observeSabyIndependentCategoryProof({...f,
    readOwner:async()=>({...owner,verified_at:"2026-12-02T10:00:30Z"}),now:()=>"2026-12-02T10:00:31Z"});
  assert.ok(proof);
  const card=projectSaby187Acceptance(f.cardRecord,f.row,1000,{requireRepairOwner:true});
  const entry=makeSabySingleVisitRow({...f,card,categoryProof:proof,
    repairStatus:"same_visit_attempted",elapsedMs:1000});
  return {...f,entry};
}
test("native workbook plus same-visit category proof materializes actual values and applies existing CRM policy without writes",async()=>{
  const f=await withEntry(),before=structuredClone(f.row),record=materializeSabyExportRecord(f);
  assert.equal(record.contacts.phones.length,2);
  assert.equal(record.contacts.emails.length,36);
  assert.equal(record.vehicle_fleet.count,3);assert.equal(record.trucks.count,2);
  assert.equal(record.financials.revenue_rub,123000);
  const audit=auditSabyExportRowApplication({record,row:f.row});
  assert.equal(audit.status,"applied_in_memory");assert.equal(audit.evidence_phones_missing,0);
  assert.equal(audit.evidence_emails_missing,0);
  assert.ok(audit.visible_emails_missing>0,"legacy display cap is not evidence loss");
  assert.equal(audit.previously_visible_emails_lost,0);
  assert.equal(audit.revenue_added,false,"existing Stage10 value remains authoritative");
  assert.equal(audit.verified_vehicles,3);assert.deepEqual(f.row,before);
  const peer={"ИНН":"7707083893"};
  const owners=new Map([["74951234567",new Set([peer])]]);
  const conflict=auditSabyExportRowApplication({record,row:f.row,phoneOwners:owners});
  assert.equal(conflict.phone_conflicts,1);assert.equal(conflict.visible_phones_missing,1);
  assert.equal(conflict.evidence_phones_missing,0);assert.equal(owners.size,1);
});
test("raw values cannot be swapped behind a validated receipt or promoted with a foreign stored owner",async()=>{
  const f=await withEntry();
  const changed=structuredClone(f.observation);changed.contacts.phones=["74959999999"];
  assert.throws(()=>materializeSabyExportRecord({...f,observation:changed}),/WORKBOOK_PROJECTION/);
  const wrong=structuredClone(f.cardRecord);wrong.vehicle_fleet_partial.groups[0].vehicles[0].model="Krone SD";
  assert.throws(()=>materializeSabyExportRecord({...f,cardRecord:wrong}),/CARD_PROJECTION/);
  assert.throws(()=>materializeSabyExportRecord({...f,entry:{...f.entry,receipt_key:h("wrong")}}),/MERGE_PROJECTION/);
  const foreign=structuredClone(f.row);
  foreign.__evidence={saby:{inn,kpp:"100002001",source_url}};
  assert.throws(()=>materializeSabyExportRecord({...f,row:foreign}),/STORED_OWNER/);
});
test("unreconciled workbook rows cannot become fleet facts or rounded annual revenue",()=>{
  const f=fixture();
  const entry=makeSabySingleVisitRow({...f,repairStatus:"same_visit_unavailable",elapsedMs:1000});
  const r=materializeSabyExportRecord({...f,entry,cardRecord:null});
  assert.equal(r.vehicle_fleet,undefined);assert.equal(r.vehicle_fleet_partial,undefined);
  assert.equal(r.trucks.status,"missing");assert.equal(r.financials.revenue_rub,undefined);
  assert.equal(r.financials.employees,4);
});
test("large verified email evidence survives an ordinary later fleet-only retry",async()=>{
  const f=await withEntry(),r=materializeSabyExportRecord(f);
  applySabyEnrichment(f.row,r,{transport:true});
  assert.equal(f.row.__evidence.saby.emails.length,36);
  assert.ok(parseEmailEntries(companyEmailCell(f.row)).length<=20);
  assert.match(f.row.__comment,/всего email 36/);
  applySabyEnrichment(f.row,{...r,contacts:{status:"missing"},financials:{status:"missing"}},{transport:true});
  assert.equal(f.row.__evidence.saby.emails.length,36);
});
