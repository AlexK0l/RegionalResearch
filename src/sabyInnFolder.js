// Offline comparison only. No account access, folder mutations, order,
// receipt handling, regional-coverage claims or updates to research rows.
import {createHash} from "node:crypto";
import XLSX from "xlsx";
import {sabyEligibleRows, sabyInn} from "./sabyEnrichment.js";
import {verifiedInnChecksum} from "./sabyMissingInnRecovery.js";
import {sameRegisteredName} from "./sabyRegisteredName.js";
import {sameSabyIpFullName} from "./sabyIpOwner.js";
import {sabyExistingBulkTargetKpp} from "./sabyCompanyRegistryBulkEvidence.js";

function need(ok, code) {
  if (!ok) throw Error("SABY_INN_FOLDER_" + code);
}
const valid = inn => typeof inn === "string" && inn === sabyInn(inn) && verifiedInnChecksum(inn);
const kppFormat = value => typeof value === "string" && /^\d{9}$/.test(value);

// Local import file only. Verify the serialized workbook, including cell
// types, so spreadsheet conversion cannot silently strip leading zeros.
function makeInputXls(ids) {
  const book = XLSX.utils.book_new();
  const column = ["ИНН", ...ids];
  const sheet = XLSX.utils.aoa_to_sheet(column.map(value => [value]));
  XLSX.utils.book_append_sheet(book, sheet, "ИНН");
  const bytes = XLSX.write(book, {type:"buffer", bookType:"xls"});
  const copy = XLSX.read(bytes, {type:"buffer", cellFormula:true});
  const parsed = copy.Sheets["ИНН"];
  need(copy.SheetNames.length === 1 && parsed?.["!ref"] === "A1:A" + column.length &&
    column.every((value, i) => {
      const cell = parsed["A" + (i + 1)];
      return cell?.t === "s" && cell.v === value && cell.f === undefined;
    }), "XLS_ROUNDTRIP");
  return bytes;
}

// A checkpoint can supply an independent comparison key. Never derive it
// from the folder being checked, or use a bare edited KPP as new evidence.
function bindOwner(row, saved, index) {
  const inn = sabyInn(row["ИНН"]), name = String(row["Организация"]).trim();
  const base = {index, inn, name};
  if (saved && row.__canonical_id && row.__canonical_id !== saved.__canonical_id)
    return {...base, issue:"checkpoint_row_mismatch"};
  const original = String(row["КПП"] ?? "").trim();
  const current = String(saved?.["КПП"] ?? "").trim();
  const evidence = saved?.__evidence;
  const keys = [original, current, evidence?.saby?.kpp, evidence?.saby_navigation_hint?.kpp]
    .map(x => String(x ?? "").trim()).filter(Boolean);
  if (inn.length === 12) {
    if (keys.length) return {...base, issue:"ip_kpp"};
    if (!sameSabyIpFullName(name, name)) return {...base, issue:"ip_name_incomplete"};
    if (saved && !sameSabyIpFullName(name, saved["Организация"]))
      return {...base, issue:"checkpoint_name_mismatch"};
    return {...base, basis:"ip_full_name"};
  }
  if (saved && !sameRegisteredName(name, saved["Организация"]))
    return {...base, issue:"checkpoint_name_mismatch"};
  if (new Set(keys).size > 1) return {...base, issue:"conflicting_target_kpp"};
  if (kppFormat(original)) return {...base, basis:"original_kpp", kpp:original};
  const kpp = saved && sabyExistingBulkTargetKpp({...saved, "КПП":""});
  if (!kppFormat(kpp)) return {...base, issue:"unconfirmed_target_kpp"};
  return {...base, basis:"checkpoint_kpp", kpp};
}

function ownerReview(target, row) {
  if (target.issue) return target.issue;
  if (typeof row.name !== "string" || !row.name.trim()) return "missing_name";
  if (target.inn.length === 12) {
    if (target.kpp || row.kpp !== "") return "ip_kpp";
    return sameSabyIpFullName(target.name, row.name) ? null : "ip_name";
  }
  if (!kppFormat(row.kpp)) return "missing_folder_kpp";
  if (!kppFormat(target.kpp)) return "unconfirmed_target_kpp";
  if (row.kpp !== target.kpp) return "kpp_mismatch";
  return sameRegisteredName(target.name, row.name) ? null : "name_mismatch";
}

// Use the original cold input and its integrity-checked checkpoint. The
// attempt log and the outstanding work list are deliberately irrelevant.
export function planSabyInnFolder({input, cp, region, root, pipelineId, count} = {}) {
  const state = cp?.saby_pass_state;
  need(typeof region === "string" && region.trim() && input?.region === region &&
    cp?.region === region && cp.source_mode === "saby" &&
    typeof root === "string" && root.trim() && cp.saby_whole_region_run?.root_source_id === root &&
    cp.saby_continuation_root_job_id === root && cp.saby_continuation_source_job_id === root &&
    typeof pipelineId === "string" && pipelineId.trim() && state?.xlsx_pipeline_id === pipelineId, "SCOPE");
  const plan = state.planned_inns, original = input.saby_deferred_inns;
  need(Number.isSafeInteger(count) && count > 0 && count <= 10000 &&
    Array.isArray(plan) && plan.length === count &&
    Array.isArray(original) && original.length === count, "COUNT");
  const ids = Array.from(plan);
  need(ids.every((inn, i) => original[i] === inn), "PLAN_DRIFT");
  need(new Set(ids).size === count, "DUPLICATE");
  const bad = ids.flatMap((inn, i) => valid(inn) ? [] : [i + 1]);
  need(!bad.length, "BAD_INN_AT_" + bad.join("_"));
  const options = {includeAll:true, allCompanyFleets:true, includeFinanceGaps:true};
  const {eligible} = sabyEligibleRows(input.final_result, options);
  need(eligible.length === count, "INPUT_COUNT");
  // Enrichment changes priority order. Never zip the two arrays by index.
  const saved = new Map();
  if (Object.hasOwn(cp, "final_result")) {
    for (const {row} of sabyEligibleRows(cp.final_result, options).eligible)
      saved.set(sabyInn(row["ИНН"]), row);
    need(saved.size === count && ids.every(inn => saved.has(inn)), "CHECKPOINT_MEMBERSHIP");
  }
  const targets = new Map(eligible.map(({row}, i) => {
    const inn = ids[i];
    need(sabyInn(row["ИНН"]) === inn, "INPUT_DRIFT");
    return [inn, bindOwner(row, saved.get(inn), i + 1)];
  }));
  const digest = createHash("sha256").update(JSON.stringify(["saby_inn_folder_v1", [...ids].sort()])).digest("hex");

  // The caller must supply a complete enumeration of one folder. Neither
  // the displayed counter nor the first viewport proves list membership.
  function compare(folderId, snapshot) {
    need(typeof folderId === "string" && folderId.trim() && snapshot?.folderId === folderId, "FOLDER");
    const {rows, total, complete, unfiltered, selectedCount} = snapshot;
    need(Array.isArray(rows) && rows.length <= 10000, "ROWS");
    const seen = new Set(), reviews = [];
    let invalid = 0, unexpected = 0, duplicates = 0, marked = 0;
    for (const row of rows) {
      if (!valid(row?.inn)) { invalid++; continue; }
      if (seen.has(row.inn)) { duplicates++; continue; }
      seen.add(row.inn);
      const target = targets.get(row.inn);
      if (!target) { unexpected++; continue; }
      if (row.selected === true) marked++;
      const reason = ownerReview(target, row);
      if (reason) reviews.push({position:target.index, reason});
    }
    const missing = ids.flatMap((inn, i) => seen.has(inn) ? [] : [i + 1]);
    const enumerated = complete === true && unfiltered === true && total === rows.length;
    const exactMembership = enumerated && total === count && !invalid && !unexpected &&
      !duplicates && !missing.length;
    // This reports set equality only. It never grants permission to export
    // or to transfer data, even when there are no owner discrepancies.
    return {enumerated, exactMembership, exactSelection:exactMembership &&
      selectedCount === count && marked === count, invalid, unexpected, duplicates, missing, reviews};
  }
  function ownerPreflight() {
    const report = {original_kpp:0, checkpoint_kpp:0, ip_full_name:0, reviews:[]};
    for (const target of targets.values()) {
      if (target.issue) report.reviews.push({position:target.index, reason:target.issue});
      else report[target.basis]++;
    }
    return report;
  }
  return Object.freeze({
    count, digest, compare, ownerPreflight,
    // Only the text INN column belongs in the prospective XLS import.
    // Keep identifiers out of default JSON/log output.
    inputXls:() => makeInputXls(ids)
  });
}
