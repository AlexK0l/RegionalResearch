import test from "node:test";
import assert from "node:assert/strict";
import {fleetProjection} from "../src/sabyExportAcceptance.js";
import {auditSabyPublicationPartition} from "../src/sabyExportReplayDetails.js";
const category="Грузовые",current=[{label:"КАМАЗ 5490",year:2020,published:"2026-08-01"},
  {label:"MAN TGX",year:2021,published:"2026-08-01"}];
const projection=fleetProjection({status:"verified",count:2,groups:[{category,count:2,
  vehicles:current.map(v=>({model:v.label,year:v.year}))}]},null,null).groups[0];
test("publication date partition is checked against both independent digests, never selected by count alone",()=>{
  const group={category,count:3,vehicles:[...current,{label:"DAF XF",year:2018,published:"2024-03-01"}]};
  const a=auditSabyPublicationPartition(group,projection,projection);
  assert.equal(a.newest_exact_boundary,"2026-08-01");
  assert.equal(a.matching_both_card_digests,true);
  group.vehicles[2].published="2026-08-01";
  assert.equal(auditSabyPublicationPartition(group,projection,projection).newest_exact_boundary,null);
  group.vehicles[2].published=null;
  assert.equal(auditSabyPublicationPartition(group,projection,projection).unknown_dates,1);
  group.vehicles[2].published="2024-03-01";
  group.vehicles[0]={...current[0],label:"Different model"};
  assert.equal(auditSabyPublicationPartition(group,projection,projection).matching_both_card_digests,false);
  assert.equal(auditSabyPublicationPartition(group,projection,{...projection,count:1}),null);
});
