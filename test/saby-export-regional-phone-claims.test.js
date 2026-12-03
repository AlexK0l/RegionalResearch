import test from "node:test";
import assert from "node:assert/strict";
import {buildSabyRegionalPhoneClaims,readSabyRegionalPhoneClaims,compareSabyRegionalPhoneClaims,
  addFrozenSabyPhoneCompetitors,sabyPhoneDigest} from "../src/sabyRegionalPhoneClaims.js";
import {parsePhoneEntries} from "../src/phoneExport.js";
const a={"ИНН":"7707083893","Организация":"Alpha","Телефон":""};
const b={"ИНН":"7702070139","Организация":"Beta","Телефон":""};
const c={"ИНН":"1000002634","Организация":"Gamma","Телефон":"+7 921 111-22-33"};
const normal=s=>parsePhoneEntries(s)[0].phone;
const p=sabyPhoneDigest(normal("+7 921 111-22-33")),q=sabyPhoneDigest(normal("+7 921 222-33-44"));
const result={direct_buyers:[a,b],intermediaries:[],leasing:[c]};
const obs=(row,phones)=>({inn:row["ИНН"],status:"verified",phones});
test("whole-region claims block phones already associated with non-cohort owners",()=>{
  const index=buildSabyRegionalPhoneClaims(result),map=readSabyRegionalPhoneClaims(index);
  assert.ok(map.get(p).has(c["ИНН"]));
  const owners=new Map();
  addFrozenSabyPhoneCompetitors(owners,map,a,{contacts:{phones:[normal("+7 921 111-22-33")]}});
  assert.equal(owners.get(normal("+7 921 111-22-33")).size,1);
  const qa=compareSabyRegionalPhoneClaims({index,selected:[{row:a},{row:b}],
    baseline:[obs(a,[q]),obs(b,[])],candidate:[obs(a,[p,q]),obs(b,[q])]});
  assert.equal(qa.candidate.shared_fresh_numbers,1);
  assert.equal(qa.candidate.competing_frozen_numbers,1);
  assert.equal(qa.candidate.uncontested_pairs,0);
  assert.equal(qa.lost_uncontested_baseline_pairs,1);
  assert.equal(qa.lost_first_phone_companies,1);
  assert.equal(qa.gate_pass,false);
});
test("new uncontested first phone passes without claiming independent ownership",()=>{
  const index=buildSabyRegionalPhoneClaims(result);
  const qa=compareSabyRegionalPhoneClaims({index,selected:[{row:a},{row:b}],
    baseline:[obs(a,[]),obs(b,[])],candidate:[obs(a,[q]),obs(b,[])]});
  assert.equal(qa.candidate.first_visible_phone_companies,1);
  assert.equal(qa.independent_ownership_proof,false);assert.equal(qa.gate_pass,true);
});
test("invalid or duplicate row owners cannot confer sole ownership",()=>{
  const index=buildSabyRegionalPhoneClaims({...result,intermediaries:[{...c}]});
  const map=readSabyRegionalPhoneClaims(index);
  assert.equal(map.get(p).size,2);
  assert.ok([...map.get(p)].every(x=>x.startsWith("unresolved:")));
  assert.throws(()=>readSabyRegionalPhoneClaims({...index,claims:[...index.claims,...index.claims]}),/CLAIM/);
});
