import test from "node:test";
import assert from "node:assert/strict";
import XLSX from "xlsx";
import {planSabyInnFolder} from "../src/sabyInnFolder.js";
import {verifiedInnChecksum} from "../src/sabyMissingInnRecovery.js";

// Generate synthetic text IDs with leading zeros. No production roster.
function synthetic(n, ip = false) {
  const suffix = ip ? 2 : 1;
  for (let i = 0; i < 10 ** suffix; i++) {
    const inn = String(n).padStart(ip ? 10 : 9, "0") + String(i).padStart(suffix, "0");
    if (verifiedInnChecksum(inn)) return inn;
  }
  throw Error("fixture");
}
const ids = Array.from({length:413}, (_, i) => synthetic(i + 1, i === 412));
function fixture() {
  const region = "Рязанская область", root = "test-root", pipelineId = "test-pipeline";
  const rows = ids.map((inn, i) => ({inn, selected:true,
    name:i === 412 ? "ИП Васильев Василий Васильевич" : "ООО Пример " + i,
    kpp:i === 412 ? "" : "001001001"}));
  const input = {region, saby_deferred_inns:[...ids], final_result:{
    direct_buyers:rows.map(r => ({"ИНН":r.inn, "КПП":r.kpp, "Организация":r.name})),
    intermediaries:[{"ИНН":"", "Организация":"нет ИНН"}], leasing:[]}};
  const cp = {region, source_mode:"saby", saby_continuation_root_job_id:root,
    saby_continuation_source_job_id:root, saby_whole_region_run:{root_source_id:root},
    saby_deferred_inns:ids.slice(411), saby_pass_state:{xlsx_pipeline_id:pipelineId,
      planned_inns:[...ids], attempted:ids.slice(0,411).map(inn => "full:" + inn)}};
  return {args:{input, cp, region, root, pipelineId, count:413},
    view:{folderId:"separate", complete:true, unfiltered:true, total:413, selectedCount:413, rows}};
}
test("the full 413-row plan survives 411 attempts, preserves text and contains no extra columns", () => {
  const {args, view} = fixture(), before = structuredClone(args);
  const plan = planSabyInnFolder(args), bytes = plan.inputXls();
  assert.equal(bytes.subarray(0, 8).toString("hex"), "d0cf11e0a1b11ae1");
  const book = XLSX.read(bytes, {type:"buffer"});
  assert.deepEqual(book.SheetNames, ["ИНН"]);
  const sheet = book.Sheets["ИНН"];
  const table = XLSX.utils.sheet_to_json(sheet, {header:1});
  assert.deepEqual(table, [["ИНН"], ...ids.map(x => [x])]);
  assert.ok(table[1][0].startsWith("0"));
  assert.equal(table.at(-1)[0].length, 12);
  assert.ok(ids.every((_, i) => sheet["A" + (i + 2)].t === "s"));
  bytes.fill(0);
  assert.deepEqual(args, before);
  assert.equal(JSON.stringify(plan).includes(ids[0]), false);
  view.rows.reverse();
  assert.deepEqual(plan.compare("separate", view), {enumerated:true, exactMembership:true,
    exactSelection:true, invalid:0, unexpected:0, duplicates:0, missing:[], reviews:[]});
});
test("set fingerprint ignores order while the original input and checkpoint must agree in order", () => {
  const {args} = fixture(), before = planSabyInnFolder(args);
  args.cp.saby_pass_state.planned_inns.reverse();
  assert.throws(() => planSabyInnFolder(args), /PLAN_DRIFT/);
  args.input.saby_deferred_inns.reverse();
  assert.throws(() => planSabyInnFolder(args), /INPUT_DRIFT/);
  args.input.final_result.direct_buyers.reverse();
  assert.equal(planSabyInnFolder(args).digest, before.digest);
});
test("scope and expected size cannot silently follow another run", () => {
  const {args} = fixture();
  for (const patch of [{root:"other"}, {region:"other"}, {pipelineId:"other"}, {count:411}])
    assert.throws(() => planSabyInnFolder({...args, ...patch}), /SCOPE|COUNT/);
});
test("mixed numeric IDs, whitespace, invalid checksums and duplicate source IDs block preparation", () => {
  for (const v of [Number(ids[0]), " " + ids[0], ids[0].slice(0,9) + (1 + Number(ids[0][9])) % 10, ids[1]]) {
    const {args} = fixture();
    args.cp.saby_pass_state.planned_inns[0] = args.input.saby_deferred_inns[0] = v;
    assert.throws(() => planSabyInnFolder(args), v === ids[1] ? /DUPLICATE/ : /BAD_INN_AT_1$/);
  }
});
test("the same counter with one replacement fails without printing any company identifiers", () => {
  const {args, view} = fixture(), plan = planSabyInnFolder(args);
  view.rows[4].inn = synthetic(700);
  const result = plan.compare("separate", view);
  assert.equal(result.exactMembership, false);
  assert.equal(result.exactSelection, false);
  assert.deepEqual(result.missing, [5]);
  assert.equal(result.unexpected, 1);
  assert.ok(!JSON.stringify(result).includes(view.rows[4].inn));
});
test("35 or 40 rows for one INN do not substitute for distinct companies", () => {
  const {args, view} = fixture(), plan = planSabyInnFolder(args);
  for (const count of [35, 40]) {
    for (let i = 1; i < count; i++) view.rows[i].inn = ids[0];
    const diff = plan.compare("separate", view);
    assert.equal(diff.duplicates, count - 1);
    assert.equal(diff.missing.length, count - 1);
    assert.equal(diff.exactSelection, false);
  }
});
test("a viewport, a hidden filter, an unconfirmed end or a different folder cannot attest membership", () => {
  const {args, view} = fixture(), plan = planSabyInnFolder(args);
  assert.throws(() => plan.compare("elsewhere", view), /FOLDER/);
  for (const patch of [{rows:view.rows.slice(0,40)}, {complete:false}, {unfiltered:false}, {total:414}])
    assert.equal(plan.compare("separate", {...view,...patch}).exactMembership, false);
  view.rows[2].inn = "0000000000";
  assert.equal(plan.compare("separate", view).invalid, 1);
});
test("the selected rows and selection counter must both cover the roster", () => {
  const {args, view} = fixture(), plan = planSabyInnFolder(args);
  assert.equal(plan.compare("separate", {...view,selectedCount:414}).exactSelection, false);
  view.rows[1].selected = false;
  const result = plan.compare("separate", view);
  assert.equal(result.exactMembership, true);
  assert.equal(result.exactSelection, false);
});
test("set equality does not resolve a branch, an unknown KPP or an incomplete IP name", () => {
  const {args, view} = fixture();
  delete args.input.final_result.direct_buyers[1]["КПП"];
  const plan = planSabyInnFolder(args);
  view.rows[0].kpp = "001001002";
  view.rows[2].name = "АО Пример 2";
  view.rows[3].kpp = "";
  view.rows.at(-1).name = "ИП Васильев В. В.";
  const diff = plan.compare("separate", view);
  assert.equal(diff.exactMembership, true);
  assert.deepEqual(diff.reviews, [
    {position:1,reason:"kpp_mismatch"}, {position:2,reason:"unconfirmed_target_kpp"},
    {position:3,reason:"name_mismatch"}, {position:4,reason:"missing_folder_kpp"},
    {position:413,reason:"ip_name"}]);
  view.rows.at(-1).kpp = "001001003";
  assert.equal(plan.compare("separate", view).reviews.at(-1).reason, "ip_kpp");
});

function withCheckpoint() {
  const {args, view} = fixture();
  for (const row of args.input.final_result.direct_buyers) delete row["КПП"];
  args.cp.final_result = structuredClone(args.input.final_result);
  const saved = args.cp.final_result.direct_buyers;
  for (const [i, row] of saved.slice(0, -1).entries()) {
    row.__evidence = {saby:{inn:row["ИНН"], kpp:view.rows[i].kpp,
      source_url:"https://profile.saby.ru/page/contractor-info", collection:{contacts:"collected"}}};
  }
  return {args, view, saved};
}

test("a saved company key is matched by INN after priority reordering and never enters the upload", () => {
  const {args, view, saved} = withCheckpoint();
  saved[0].__evidence.saby.kpp = view.rows[0].kpp = "002002002";
  saved.reverse();
  const before = structuredClone(args), plan = planSabyInnFolder(args);
  assert.deepEqual(plan.ownerPreflight(), {original_kpp:0, checkpoint_kpp:412, ip_full_name:1, reviews:[]});
  assert.deepEqual(plan.compare("separate", view).reviews, []);
  view.rows[0].kpp = "001001001";
  assert.deepEqual(plan.compare("separate", view).reviews, [{position:1, reason:"kpp_mismatch"}]);
  const sheet = XLSX.read(plan.inputXls(), {type:"buffer"}).Sheets["ИНН"];
  assert.deepEqual(XLSX.utils.sheet_to_json(sheet, {header:1}), [["ИНН"], ...ids.map(x=>[x])]);
  assert.deepEqual(args, before);
});

test("a folder KPP, edited value, foreign claim or external page cannot establish an expected KPP", () => {
  const {args, view, saved} = withCheckpoint();
  delete saved[0].__evidence;
  delete saved[1].__evidence;
  saved[1]["КПП"] = view.rows[1].kpp;
  saved[2].__evidence.saby.inn = ids[3];
  saved[3].__evidence.saby.source_url = "https://example.org/";
  const plan = planSabyInnFolder(args), check = plan.ownerPreflight();
  assert.equal(check.checkpoint_kpp, 408);
  assert.deepEqual(check.reviews, [1,2,3,4].map(position=>({position,reason:"unconfirmed_target_kpp"})));
  assert.deepEqual(plan.compare("separate", view).reviews, check.reviews);
  check.reviews.length = 0;
  assert.equal(plan.ownerPreflight().reviews.length, 4);
});

test("KPP conflicts, replacement owners and incomplete IP names stay in the set and require review", () => {
  const {args, view, saved} = withCheckpoint();
  const source = args.input.final_result.direct_buyers;
  source[0]["КПП"] = "002002002";
  saved[1]["КПП"] = "003003003";
  saved[2]["Организация"] = "ЗАО Подмена";
  source[3].__canonical_id = "source";
  saved[3].__canonical_id = "other";
  source.at(-1)["Организация"] = "ИП Васильев В.В.";
  const plan = planSabyInnFolder(args), result = plan.compare("separate", view);
  assert.equal(result.exactMembership, true);
  assert.deepEqual(result.reviews, [
    {position:1,reason:"conflicting_target_kpp"}, {position:2,reason:"conflicting_target_kpp"},
    {position:3,reason:"checkpoint_name_mismatch"}, {position:4,reason:"checkpoint_row_mismatch"},
    {position:413,reason:"ip_name_incomplete"}]);
  assert.deepEqual(result.reviews, plan.ownerPreflight().reviews);
  assert.equal(plan.inputXls().length > 0, true);
});

test("the saved result must cover exactly the input owners even if the plan array is intact", () => {
  for (const inn of [ids[1], synthetic(900)]) {
    const {args, saved} = withCheckpoint();
    saved[0]["ИНН"] = inn;
    assert.throws(() => planSabyInnFolder(args), /CHECKPOINT_MEMBERSHIP/);
  }
});

test("a Saby navigation hint must belong to this exact record and agree with any card KPP", () => {
  const {args, saved} = withCheckpoint();
  for (const [i, row] of saved.slice(0, 3).entries()) {
    if (i < 2) delete row.__evidence.saby;
    row.__evidence.saby_navigation_hint = {inn:row["ИНН"], name:row["Организация"],
      kpp:i === 2 ? "003003003" : "001001001", verified_at:"2020-01-01T00:00:00Z",
      source_url:"https://profile.saby.ru/page/contractor-info?id=11111111-2222-4333-8444-555555555555"};
  }
  saved[1].__evidence.saby_navigation_hint.name = "Другая компания";
  const preflight = planSabyInnFolder(args).ownerPreflight();
  assert.equal(preflight.checkpoint_kpp, 410);
  assert.deepEqual(preflight.reviews, [
    {position:2, reason:"unconfirmed_target_kpp"}, {position:3, reason:"conflicting_target_kpp"}]);
});
