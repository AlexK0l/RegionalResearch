# Saby export pipeline (experimental, not deployed)

## Evidence and scope

The operator confirmed the licensed Profile Maximum UI can export two
different contractor workbooks asynchronously. Two original full-card XLSX
exports were inspected offline. The four relevant sheets use the observed
Russian headers. The declared sheet dimensions are stale template ranges,
including A1:K2 for a 546-row vehicle list. Do not rely on them.
The 546 records include 481 dated August 2026 and 65 dated March 2024.
Some older entries have only numeric or missing model/make fields.
A hidden empty fleet template is unknown, not zero. Market position has
exact-company revenue in rubles but no fiscal year.

This branch is based on deployed 187, not unaccepted 188/189. It contains
no .env, server, database, dependency, production pipeline or checkpoint
changes. It is not enabled for real studies.

## Implementation

- Strict read-only XLSX candidate projection: compare the own-company and
  requisites sheets, legal identifiers and exact names, use only own
  contact blocks, match the exact INN/KPP/name market row. Keep undated
  revenue as a candidate; keep dated fleet rows with missing model/year
  explicitly unknown. Do not ingest unrelated sheets, VINs or raw XML.
- Bound ZIP input and inflation; preserve actual cells outside template
  dimensions. Reject ambiguous identities, formulas in requested sheets,
  unknown categories, and conflicting evidence.
- Durable 2-slot ledger and adapter-driven scheduler. One UI action at a
  time, up to 2 ordinary server export requests outstanding. Persist intent
  before clicking; require new receipt identity; no automatic replay of
  ambiguous submissions. Match completed file to the exact ticket and
  workbook owner. Observations require an idempotent durable sink.
- Offline workbook audit: node scripts/saby-export-audit.mjs --file PATH
  --inn INN --name NAME --kpp KPP --ogrn OGRN. No network or CRM writes.
- UI probe: scripts/saby-export-ui-probe.js is a read-only browser snippet,
  not a production adapter. Capture the ordinary user-selected controls,
  format, sections, export confirmation, notifications and download
  controls. It exports only allowlisted labels and structure, no raw HTML,
  cookies, input values, URLs, credentials or contact values. Stable item
  identifiers are pseudonymized locally.

## Remaining live evidence and acceptance

The screenshot establishes selectable sections but not their DOM controls
or notification receipt identifiers. The concrete UI adapter must be
implemented from observed markup. Verify actual selected-only XLSX shape,
whether it retains identity sheets and vehicle dates, and whether a stable
notification identifier exists across card navigation and completion.
Confirm any license/usage restrictions before scaling beyond two pending
exports. Do not replay internal endpoints or circumvent service limits.

A live acceptance must compare per-company evidence and timing to 187/188,
including revenue year, phone ownership, exact model/year groups and
source dates. Candidate parser results must not directly overwrite CRM
fields. A yearless revenue is not the latest confirmed fiscal year; no
visible fleet or empty workbook is not proof of no transport. Reconcile
against fresh same-owner live data and retain the existing collector for
unresolved sections. Demonstrated asynchronous export is not demonstrated
speedup; measure actual wall time including lookup, downloads and fallback.
