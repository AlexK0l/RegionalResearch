import test from "node:test";
import assert from "node:assert/strict";
import {
  fullWebLimits, researchWebScope, costEnvLimitUsd, contactLimits,
  validBatchContactItem, mayRetryContactPhone, normalizeRussianPhone, contactResearchPriority, protectedContactAllowance,
  planContactGroups,planPriorityContactGroups,isPriorityPhoneGap,contactStageReserve,contactRequestReserve,runPriorityContactSchedule,planPhoneGapRecovery,mergeRecoveredPhoneResult
} from "../src/researchCostPolicy.js";
import { identitySnippetFact, reuseIdentityObservedFacts } from "../src/identityFactReuse.js";

test("default cost plan preserves discovery while capping optional phases", () => {
  const plan = fullWebLimits({});
  assert.equal(plan.total, 1850);
  assert.equal(plan.discovery, 1050);
  assert.ok(plan.identity >= 500);
  assert.equal(plan.contacts, 340);
  assert.equal(plan.enrichment, 120);
  assert.equal(costEnvLimitUsd({}), 25);
  assert.equal(costEnvLimitUsd({ OPENAI_MAX_RESEARCH_COST_USD: "27.5" }), 27.5);
  assert.equal(fullWebLimits({ OPENAI_FULL_WEB_MAX_CALLS: "1234" }).total, 1234);
  const contacts = contactLimits({});
  assert.equal(contacts.batchSize, 5);
  assert.ok(contacts.individualFallbacks <= 30);
  assert.ok(contacts.phoneRetries <= 12);
});
test("web requests are charged to the correct phase", () => {
  const cases = [
    ["этап 9 | направление", "discovery"],
    ["coverage gap | quarry", "discovery"],
    ["география региона | районы", "discovery"],
    ["entity census | carriers", "discovery"],
    ["identity | cluster 1", "identity"],
    ["final inn | 1/100", "identity"],
    ["enrichment batch | 5 companies", "enrichment"],
    ["targeted enrichment | single", "enrichment"],
    ["contact batch | 5 companies", "contacts"],
    ["contact web | ООО", "contacts"],
    ["contact phone retry | ООО", "contacts"],
    ["phone verify | 79000000000", "contacts"],
    ["regional statistics", "statistics"],
    ["unknown web step", "other"]
  ];
  for (const [name, scope] of cases) assert.equal(researchWebScope(name, "full"), scope, name);
  assert.equal(researchWebScope("этап 1 | quality", "quality"), "stage1");
  assert.equal(researchWebScope("этап 2 | quality", "quality"), "stage2");
});
const row = (name = "ООО «Перевозчик»", inn = "6732111122") =>
  ({ "Организация": name, "ИНН": inn, "__final_grade": "A" });
const validContact = {
  id: "k1", organization: "ООО «Перевозчик»", inn: "6732111122",
  phones: ["8 (900) 123-45-67"], leader: "Иванов И. И.",
  official_site: "https://carrier.example.org/contacts",
  source_urls: ["https://carrier.example.org/contacts"], note: "Контакты юрлица"
};
test("batch contact result accepted only with exact id, legal INN and URL", () => {
  const result = validBatchContactItem(validContact, row(), "k1");
  assert.equal(result.phones[0], "79001234567");
  assert.equal(result.leader, "Иванов И. И.");
  assert.equal(result.official_site, "https://carrier.example.org/contacts");
  assert.equal(result.status, "ok");
  assert.equal(normalizeRussianPhone("+7 900 123 45 67"), "79001234567");
  assert.equal(validBatchContactItem({ ...validContact, inn: "6732124140" }, row(), "k1"), null);
  assert.equal(validBatchContactItem({ ...validContact, id: "k2" }, row(), "k1"), null);
  assert.equal(validBatchContactItem({ ...validContact, organization: "ООО «Соседняя компания»" }, row(), "k1"), null);
  assert.equal(validBatchContactItem({ ...validContact, inn: "" }, row(), "k1"), null);
});
test("noncited phones and leaders from contact batch are discarded", () => {
  const untrusted = validBatchContactItem({
    ...validContact, source_urls: [], official_site: "https://carrier.example.org/contacts"
  }, row(), "k1");
  assert.equal(untrusted, null,
    "No cited page means the company was not actually verified in this batch");
});
test("only A with a sourced website and remaining quota can retry missing phone", () => {
  const a = row(), answer = { phones: [], official_site: "https://carrier.example.org/contacts",
    source_urls: ["https://carrier.example.org/contacts"], leader: "Директор найден" };
  assert.equal(mayRetryContactPhone(a, answer, 2, 10000), true);
  assert.equal(mayRetryContactPhone(a, answer, 0, 10000), false);
  assert.equal(mayRetryContactPhone(a, answer, 2, 5000), false);
  assert.equal(mayRetryContactPhone({ ...a, __final_grade: "B" }, answer, 2, 10000), false);
  assert.equal(mayRetryContactPhone(a, { ...answer, phones: ["79001234567"] }, 2, 10000), false);
  assert.equal(mayRetryContactPhone(a, { ...answer, source_urls: ["https://unrelated.example.com/"] }, 2, 10000), false);
  assert.equal(mayRetryContactPhone(a, { ...answer, official_site: "" }, 2, 10000), false);
});

function innResult() {
  return {
    confirmed_inn: "6732111122", source_urls: ["https://directory.example.org/6732111122"],
    observed_facts: [
      {
        field: "Телефон", value: "+7 900 123-45-67",
        source_url: "https://directory.example.org/6732111122",
        evidence_excerpt: "ООО Перевозчик ИНН 6732111122 телефон +7 900 123-45-67"
      },
      {
        field: "Руководитель / ЛПР", value: "Иванов И.И.",
        source_url: "https://directory.example.org/6732111122",
        evidence_excerpt: "ООО Перевозчик ИНН 6732111122 директор Иванов И.И."
      },
      {
        field: "Выручка последнего подтвержденного года", value: "5200000",
        source_url: "https://directory.example.org/6732111122",
        evidence_excerpt: "ИНН 6732111122 выручка 5200000 руб."
      }
    ]
  };
}
test("single source INN lookup can populate three strongly attributed fields without new web calls", () => {
  const source = innResult(), company = { ...row(), __evidence: { source_urls: [], notes: [] } };
  const accepted = reuseIdentityObservedFacts(company, source);
  assert.equal(accepted.length, 3);
  assert.equal(company["Телефон"], "79001234567");
  assert.equal(company["Руководитель / ЛПР"], "Иванов И.И.");
  assert.equal(company["Выручка последнего подтвержденного года"], 5200000);
  assert.equal(company.__evidence.identity_observed_facts.length, 3);
  assert.equal(company.__evidence.contact_verification.inn, company["ИНН"]);
  assert.equal(reuseIdentityObservedFacts(company, source).length, 0, "No overwriting or dupes");
});
test("different INN, source URL or missing excerpt never supplies identity-sourced contacts", () => {
  const r = innResult(), company = { ...row("ООО «Чужая компания»", "6732124140"), __evidence: {} };
  assert.equal(reuseIdentityObservedFacts(company, r).length, 0);
  assert.equal(company["Телефон"], undefined);
  const same = { ...row(), __evidence: {} };
  const altered = {
    ...r, observed_facts: [
      { ...r.observed_facts[0], source_url: "https://unknown.example.org/" },
      { ...r.observed_facts[1], evidence_excerpt: "Директор Иванов И.И. (без ИНН)" },
      { ...r.observed_facts[2], evidence_excerpt: "ИНН 6732111122 сумма 1 руб." }
    ]
  };
  assert.equal(reuseIdentityObservedFacts(same, altered).length, 0);
  assert.equal(identitySnippetFact(r, r.observed_facts[0], same)?.field, "Телефон");
});

test("phone gaps across all grades precede email and leader gaps; retain A/B/C within phone cohort", () => {
  const grade = "__final_grade";
  const phoneMissing = { [grade]: "A", "Телефон": "", "Руководитель / ЛПР": "И.И. Иванов" };
  const leaderMissing = { [grade]: "A", "Телефон": "79001234567", "Руководитель / ЛПР": "" };
  assert.ok(contactResearchPriority(phoneMissing) > contactResearchPriority(leaderMissing));
  assert.ok(contactResearchPriority({ ...phoneMissing, [grade]: "B" }) >
    contactResearchPriority(leaderMissing), "B without a phone precedes A with a phone");
  assert.ok(contactResearchPriority({ ...phoneMissing, [grade]: "C" }) >
    contactResearchPriority(leaderMissing));
  assert.ok(contactResearchPriority({ ...phoneMissing, [grade]: "C" }) <
    contactResearchPriority({ ...phoneMissing, [grade]: "B" }));
  assert.ok(contactResearchPriority({ ...phoneMissing, "Телефон": "не найден" }) >
    contactResearchPriority(leaderMissing));
});

test("contact priority never treats invalid telephone as a completed phone", () => {
  const a = { __final_grade: "A", "Телефон": "8999", "Руководитель / ЛПР": "Директор" };
  const b = { ...a, "Телефон": "8 (900) 123-45-67" };
  assert.ok(contactResearchPriority(a) > contactResearchPriority(b));
  const c = { ...a, "Телефон": "не указан; +7 900 123-45-67" };
  assert.equal(contactResearchPriority(c), contactResearchPriority(b));
});

test("protected contacts share is conditional and does not enlarge the global cap", () => {
  assert.deepEqual(protectedContactAllowance({}),
    { webCalls: 200, estimatedUsd: 2.4 });
  assert.deepEqual(protectedContactAllowance({
    OPENAI_CONTACTS_PROTECTED_WEB_CALLS: "0",
    OPENAI_CONTACTS_PROTECTED_ESTIMATED_USD: "0"
  }), { webCalls: 0, estimatedUsd: 0 });
  assert.deepEqual(protectedContactAllowance({
    OPENAI_CONTACTS_PROTECTED_WEB_CALLS: "500",
    OPENAI_CONTACTS_PROTECTED_ESTIMATED_USD: "10"
  }), { webCalls: 340, estimatedUsd: 5 });
  assert.equal(fullWebLimits({}).total, 1850);
  assert.deepEqual(protectedContactAllowance({OPENAI_CONTACTS_PROTECTED_WEB_CALLS:"145",OPENAI_CONTACTS_PROTECTED_ESTIMATED_USD:"1.2"}),{webCalls:145,estimatedUsd:1.2});
});


test("phone-first batches never mix phone gaps with secondary contacts",()=>{
  const a={...row(),id:"a",__final_grade:"A","Телефон":"79001234567"};
  const b={...row(),id:"b",__final_grade:"C","Телефон":""};
  const c={...row(),id:"c",__final_grade:"B","Телефон":""};
  const d={...row(),id:"d",__final_grade:"B","Телефон":"79001234568"};
  const groups=planContactGroups([a,b,c,d],3);
  assert.deepEqual(groups.phoneGroups.map(g=>g.map(x=>x.id)),[["c","b"]]);
  assert.deepEqual(groups.otherGroups.map(g=>g.map(x=>x.id)),[["a","d"]]);
});

test("phone-specific recovery includes received but uncommitted phone gaps, excludes omitted/retried/committed/known-phone rows",()=>{
  const rows=["good","omitted","retried","known","done","no-inn","no-source","already-returned"]
    .map(id=>({...row(),id,"Телефон":id==="known"?"79001234567":"","ИНН":id==="no-inn"?"":"6732111122"}));
  const first={status:"ok",phones:[],emails:["sales@carrier.example"],leader:"Иванов И.И.",
    source_urls:["https://carrier.example/contacts"],__needPhone:true};
  const answers=new Map(rows.filter(x=>x.id!=="omitted").map(x=>[x.id,{...first}]));
  answers.get("no-source").source_urls=[];
  answers.get("already-returned").phones=["79001234567"];
  assert.deepEqual(planPhoneGapRecovery(rows,answers,new Set(["done"]),new Set(["retried"]),r=>r.id)
    .map(r=>r.id),["good"]);
  assert.equal(mergeRecoveredPhoneResult(first,null),first);
  assert.equal(mergeRecoveredPhoneResult(first,{phones:["79001234567"],source_urls:[]}),first);
  const updated=mergeRecoveredPhoneResult(first,{phones:["8 900 1234567"],emails:["wrong@carrier.example"],
    leader:"Не заменять",source_urls:["https://other.example/contacts"]});
  assert.deepEqual(updated.phones,["79001234567"]);
  assert.deepEqual(updated.emails,first.emails);
  assert.equal(updated.leader,first.leader);
  assert.deepEqual(first.phones,[]);
  assert.deepEqual(updated.phone_recovery_source_urls,["https://other.example/contacts"]);
});

test("a paid phone retry with no phone retains only source hints, not a successful contact",()=>{
  const first={status:"not_found",phones:[],emails:[],leader:"",source_urls:["https://original.example/"]};
  const retry={phones:[],emails:["other@carrier.example"],leader:"Another",
    source_urls:["https://carrier.example/contacts"]};
  const merged=mergeRecoveredPhoneResult(first,retry);
  assert.deepEqual(merged,{...first,phone_recovery_source_urls:["https://carrier.example/contacts"]});
  assert.equal(mergeRecoveredPhoneResult(merged,retry),merged);
  assert.equal(first.phone_recovery_source_urls,undefined);
});


test("A/B telephone batches remain separate even with an incomplete last batch",()=>{
  const rows=[
    {...row(),id:"c",__final_grade:"C"},
    {...row(),id:"b",__final_grade:"B"},
    {...row(),id:"a",__final_grade:"A"},
    {...row(),id:"a-email",__final_grade:"A","Телефон":"79001234567"},
    {...row(),id:"b-invalid",__final_grade:"B","Телефон":"не найден"},
    {...row(),id:"legacy",__final_grade:"","Основание":"A — подтверждено"}
  ];
  const p=planPriorityContactGroups(rows,3), ids=groups=>groups.map(g=>g.map(x=>x.id));
  assert.deepEqual(ids(p.priorityPhoneGroups),[["a","legacy","b"],["b-invalid"]]);
  assert.deepEqual(ids(p.phoneGroups),[["c"]]);
  assert.deepEqual(ids(p.otherGroups),[["a-email"]]);
  assert.equal(isPriorityPhoneGap(rows[3]),false);
  assert.equal(isPriorityPhoneGap(rows[4]),true);
  assert.equal(new Set([...p.priorityPhoneGroups,...p.phoneGroups,...p.otherGroups].flat()).size,rows.length);
});

test("recovery hold is bounded by the actual remaining calls and enabled quotas",()=>{
  const wants={hasPhoneGaps:true,hasRecoveryCandidates:true,phoneRetries:12,omissionBatches:8};
  assert.deepEqual(contactStageReserve(200,wants),{conflictWebCalls:6,recoveryWebCalls:24});
  assert.deepEqual(contactStageReserve(10,wants),{conflictWebCalls:0,recoveryWebCalls:1});
  assert.deepEqual(contactStageReserve(2,wants),{conflictWebCalls:0,recoveryWebCalls:0});
  assert.deepEqual(contactStageReserve(0,wants),{conflictWebCalls:0,recoveryWebCalls:0});
  assert.deepEqual(contactStageReserve(200,{...wants,phoneRetries:0,omissionBatches:0}),{conflictWebCalls:6,recoveryWebCalls:0});
  assert.deepEqual(contactStageReserve(200,{...wants,hasRecoveryCandidates:false}),{conflictWebCalls:6,recoveryWebCalls:0});
  assert.deepEqual(contactStageReserve(200,{...wants,phoneRetries:1,omissionBatches:1}),{conflictWebCalls:6,recoveryWebCalls:5});
  for(let n=0;n<2000;n++){
    const hold=contactStageReserve(n,wants);
    assert.ok(hold.conflictWebCalls+hold.recoveryWebCalls<=Math.floor(n/4));
  }
});

test("primary and secondary calls cannot consume contact recovery and conflict reserves",()=>{
  const hold={conflictWebCalls:6,recoveryWebCalls:24};
  for(const label of ["contact batch | 5 companies","contact web | a","contact phone retry | b"]){
    assert.equal(contactRequestReserve(hold,label,"contacts"),30);
    assert.equal(contactRequestReserve({...hold,recoveryWebCalls:0},label,"contacts"),6);
  }
  assert.equal(contactRequestReserve(hold,"phone verify | 79001234567","contacts"),0);
  assert.equal(contactRequestReserve(hold,"identity | firm","identity"),0);
  assert.equal(contactRequestReserve(undefined,"contact batch | a","contacts"),0);
});

function scheduleFixture({interrupt=false}={}){
  const events=[];
  let hold=0,available=20,pauses=0;
  const priorityPhoneRows=[{id:"A"},{id:"B"}],remainingPhoneRows=[{id:"C"}];
  const p={
    priorityPhoneGroups:[priorityPhoneRows],phoneGroups:[remainingPhoneRows],otherGroups:[[{id:"secondary"}]],
    priorityPhoneRows,remainingPhoneRows,
    holdPrimaryRecovery:(cohort,rows)=>{events.push("hold:"+cohort);hold=cohort==="priority_ab"?6:4;},
    releaseRecoveryHold:()=>{events.push("release_recovery");hold=2;},
    runContactGroups:async groups=>{
      events.push("primary:"+groups.flat().map(x=>x.id).join(","));
      while(available-hold>=3)available-=3;
      assert.ok(available>=hold);
    },
    runContactGapRecovery:async(rows,cohort)=>{
      events.push("recover:"+cohort);
      if(available-hold>=2)available-=2;
      assert.ok(available>=hold);
    },
    contactSafePoint:async()=>{if(interrupt&&++pauses===1)throw Error("MEMORY_PAUSE");},
    clearHold:()=>{events.push("clear");hold=0;}
  };
  return {p,events,available:()=>available,hold:()=>hold};
}

test("actual scheduler waits for priority recovery before lower grades and secondary contacts",async()=>{
  const f=scheduleFixture();
  await runPriorityContactSchedule(f.p);
  assert.deepEqual(f.events,["hold:priority_ab","primary:A,B","release_recovery","recover:priority_ab",
    "hold:remaining_phone","primary:C","release_recovery","recover:remaining_phone","primary:secondary","clear"]);
  assert.ok(f.available()>=2,"ownership proof reserve remains after all primary work");
  assert.equal(f.hold(),0);
});

test("pause after primary drains before any recovery or lower-grade request",async()=>{
  const f=scheduleFixture({interrupt:true});
  await assert.rejects(runPriorityContactSchedule(f.p),/MEMORY_PAUSE/);
  assert.deepEqual(f.events,["hold:priority_ab","primary:A,B","clear"]);
  assert.equal(f.hold(),0);
});
