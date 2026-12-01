# Saby export pipeline (experimental, not deployed)

## Evidence and operator scope (2026-12-01)

The operator confirmed the licensed Profile Maximum UI can form two
contractor workbooks independently, and explicitly limited new exports
to ONLY **О компании** and **Автопарк компании**, in Excel/XLSX format.
Do not select all sections, Реквизиты, Положение на рынке or Контракты.
Only the two requested sheets are read, even if an old full-card file
contains other sheets. The actual two-section file structure and live UI
controls have not yet been observed and must be validated before rollout.

The earlier full-card exports showed stale template dimensions (A1:K2
for 546 fleet rows), 481 records dated August 2026 and 65 dated March 2024,
and some missing/numeric vehicle models. A hidden or empty fleet is
unknown, not zero. About shows a rounded revenue banner without fiscal
year. The exact amount on Market is now deliberately out of scope.
Do not promote the rounded banner to an exact or dated revenue.

This branch is based on deployed 187, not unaccepted 188/189. No .env,
server, database, dependency, production pipeline or checkpoint changes.

## Implementation and safety

- Fixed request policy: XLSX, exactly the two section names. Adapter
  prepareExport(owner, request) configures the ordinary UI without
  submitting and returns the complete observed format/selection. If
  unverified, stop before reserving or submitting. The adapter must
  recheck both owner and exact selection immediately before submit(ticket,
  request), and attest selected_request on a successful new receipt.
  Unknown submission outcome blocks replay.
- Strict About identity: independently verified card INN/KPP/name
  required, compare the sheet's INN/KPP and full/short names. If OGRN is
  present on About, cross-check with independently known OGRN when
  supplied; never invent an OGRN from the expected owner when absent.
  Candidate evidence only, not a new identity verifier.
- Only own phone/email blocks and labelled employee count. Revenue
  remains null; revenue_candidate holds display_rub, precision_rub,
  year:null and source:about_banner. Use existing verified finances
  or targeted existing DOM finance collector if exact annual revenue
  is required and missing; no additional export section.
- Preserve actual cells beyond stale template dimensions, bounded ZIP
  input and inflation, reject formulas in the requested sheets and
  ambiguous identity. Keep dated vehicle rows, unknown labels/years
  and independent live category index reconciliation. No VIN persistence.
- Durable two-slot ledger, version 2 bound to fixed export_request.
  Experimental version 1 cursors are not interpreted as two-section
  exports. One UI action at a time; at most two pending ordinary exports.
  Intent is persisted before submit; receipt/file hash and owner proof
  remain required. No replay of ambiguous submits.
- Offline workbook audit: node scripts/saby-export-audit.mjs --file PATH
  --inn INN --name NAME --kpp KPP [--ogrn OGRN]. No network or CRM writes.
- UI probe: scripts/saby-export-ui-probe.js is a read-only browser
  diagnostic, not a concrete adapter. In DevTools run the snippet,
  open Save to file, deselect all, choose Excel and ONLY About and Fleet,
  submit two verified companies, open notifications and download.
  Capture report with copy(JSON.stringify(__rrSabyExportProbe.report(),null,2)).
  Only allowlisted labels, structure and local pseudonyms, no raw HTML,
  cookies, input values, URLs, credentials or contact values.

## Remaining live evidence and acceptance

Obtain two original XLSX files made with precisely the requested two
sections (one known large fleet and one without visible fleet), structural
probe report, and approximate submit-to-ready/download timings. Verify the
selected-only workbook still has the expected About owner fields and fleet
headers, and that notifications expose stable new receipt identifiers.
Do not assume the previous full-card shape is identical. If the reduced
workbook omits critical evidence, stop or fall back to existing scoped
collector rather than auto-selecting extra sections.

A concrete visible UI adapter, real durable observation sink, Stage12
integration, licensed limits confirmation and matched quality/time
acceptance are still required. No hidden APIs or rate-limit bypass.
Measure wall time including lookup, downloads and fallback. Two independent
exports are not yet evidence of any speedup. Do not merge/deploy.
