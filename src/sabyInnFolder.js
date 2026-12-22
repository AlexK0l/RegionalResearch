// Offline comparison only. No account access, folder mutations, order,
// receipt handling, regional-coverage claims or updates to research rows.
import {createHash} from "node:crypto";
import XLSX from "xlsx";
import {sabyEligibleRows, sabyInn} from "./sabyEnrichment.js";
import {verifiedInnChecksum} from "./sabyMissingInnRecovery.js";
import {sameRegisteredName} from "./sabyRegisteredName.js";
import {sameSabyIpFullName} from "./sabyIpOwner.js";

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

function ownerReview(target, row) {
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
  const {eligible} = sabyEligibleRows(input.final_result, {
    includeAll:true, allCompanyFleets:true, includeFinanceGaps:true
  });
  need(eligible.length === count, "INPUT_COUNT");
  const targets = new Map(eligible.map(({row}, i) => {
    const inn = ids[i];
    need(sabyInn(row["ИНН"]) === inn, "INPUT_DRIFT");
    return [inn, {index:i + 1, inn, kpp:String(row["КПП"] ?? "").trim(), name:String(row["Организация"])}];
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
  return Object.freeze({
    count, digest, compare,
    // Only the text INN column belongs in the prospective XLS import.
    // Keep identifiers out of default JSON/log output.
    inputXls:() => makeInputXls(ids)
  });
}
