# Saby export pipeline (experimental, not deployed)

## Evidence and operator scope (2026-12-01)

The operator confirmed the licensed Profile Maximum UI can form two
contractor workbooks independently, and explicitly limited new exports
to ONLY **О компании** and **Автопарк компании**, in Excel/XLSX format.
Do not select all sections, Реквизиты, Положение на рынке or Контракты.
Only the two requested sheets are read, even if a workbook contains other
sheets. Two actual reduced exports were supplied and inspected independently
with a read-only XLSX reader on 2026-12-01. Both contain 35 template sheets.
The large-fleet example has visible About and Fleet sheets, 13 phone rows,
10 email rows, 2922 employees, a rounded 37.3 billion RUB revenue banner and
546 fleet rows. The no-fleet example has only About visible, one phone row,
one email row, 9 employees, a rounded 25.1 million RUB banner, and a hidden
Fleet sheet with only its headers. The operator confirms the latter has no
fleet. The files retain stale template dimensions. No actual workbook,
personal contact values or raw VINs are committed.

A hidden header-only fleet is a valid export outcome. Persist the own
contacts and financial candidates independently, record fleet sheet_status
and unknown inventory, and do not resubmit solely because the sheet is
hidden. A hidden sheet alone never proves zero for arbitrary companies.
V3 proves that Fleet is explicitly disabled on the no-fleet sample. The
desired scope remains two sections, but actual selection is About-only
when the visible Fleet checkbox is positively disabled and unchecked.
This is evidence of section unavailability, not proof of zero inventory.

The earlier full-card exports showed stale template dimensions (A1:K2
for 546 fleet rows), 481 records dated August 2026 and 65 dated March 2024,
and some missing/numeric vehicle models. A hidden or empty fleet is
unknown, not zero. About shows a rounded revenue banner without fiscal
year. The exact amount on Market is now deliberately out of scope.
Do not promote the rounded banner to an exact or dated revenue.

This branch is based on deployed 187, not unaccepted 188/189. No .env,
server, database, dependency, production pipeline or checkpoint changes.

## Implementation and safety

- Fixed desired request policy: XLSX, exactly the two allowed section names;
  actual selection may omit Fleet only with observed disabled evidence.
  Adapter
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
- Durable two-slot ledger, version 3 bound to fixed export_request and
  the exact observed per-ticket selected_request. Experimental v1/v2
  cursors lack this evidence and are rejected, not replayed. One UI action at a time; at most two pending ordinary exports.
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

The two original reduced XLSX files have now been received and structurally
inspected: they retain the expected About fields and fleet headers. The
synthetic regression covers the real 35-sheet, one-visible-sheet layout.
The original files have not yet been run through the Node parser in this
environment; acceptance requires that check as well.

The v2 operator probe was complete (76 events, not truncated). Both save
clicks, menu expansion, XLS selected and two history download clicks were
observed. First ready message was observed 9.144 s after first save;
second 6.566 s after second save (observation latency, not server timing).
The first company About and Fleet captions were clicked; the second About
caption only. No actual checkbox checked/disabled attributes were captured.
History row keys remained stable within the open history view, but a
pre-submit baseline and pending receipt keys were not captured. The toast
has no observed stable receipt key. No claim of receipt/owner correlation
or simultaneous pending exports is supported by this run.

New isolated visible UI primitives open the observed menu/dialog under a
caller-supplied verified card scope, read native/ARIA selection state,
and summarize history row keys as hashes. They do not click Save or
Download or authorize new receipts. If custom checkbox state is unknown,
selection attestation fails closed. Probe v3 captures bounded checkbox
subtrees and history state changes; only aliases for the two test owners,
not raw text or IDs. Inspect no-fleet dialog without submission, then one
new controlled large-fleet export with history baseline and completion.
No need to send XLSX samples again. If the
reduced workbook omits critical evidence, stop or fall back to the
existing scoped collector rather than auto-selecting extra sections.

A concrete visible UI adapter, real durable observation sink, Stage12
integration, licensed limits confirmation and matched quality/time
acceptance are still required. No hidden APIs or rate-limit bypass.
Measure wall time including lookup, downloads and fallback. Two independent
exports are not yet evidence of any speedup. Do not merge/deploy.

## Observed UI anchors (v2)

- AdditionalAction, ContractorCard/_toolbarActions/Actions/AdditionalAction/Menu,
  .controls-Menu__additional, exact menu item Сохранить в файл.
- ContractorCard/Cards/ToolBar/SaveToFile, ContractorCard-SaveToFile__allSections,
  __checkboxGroup, __checkboxGroup_second, __tumbler, __saveButton.
- LongOperations/notifier:View and longOperations_notifier__popup;
  LongOperations/history:InStack and longOperations_history__popup;
  [data-qa=row][item-key], LongOperations-history__actionButton (Скачать).

## V3 evidence and implementation (2026-12-01)

Full operator probe: 24 events, not truncated. On the no-fleet sample,
the two groups contain 16+19 controls and the Fleet wrapper has
controls-Checkbox__disabled with marker state-false. About is enabled.
On the large-fleet sample both targets are enabled. Selecting About
(and later Fleet) changes the master marker to state-null (mixed).
Unrelated duplicate captions exist; they do not justify rejecting a
fully observed unchecked control. The SVG data-qa corroborates each
marker state. The visible Save button appears after selecting a section.
Exact observed group sizes are an intentional experimental guard:
layout changes must fail closed instead of exporting additional sections.

Single large-fleet save observed at 161525 ms; new incomplete history row
at 165758 ms; same row ready with a download action and sample owner
at 166840 ms (5.315 s save-to-observed-ready). Initial history contained
23 old rows; post-submit visible history varied between 20 and 24 rows,
so visibility is not an exhaustive baseline. No before_download event
was captured by V3. V2 previously observed two download clicks.

The new UI module decodes custom marker state, plans and executes ordinary
selection clicks under owner guard, waits for hydration, and re-attests
exact selection before returning. It DOES NOT click Save or Download.
History diff identifies a candidate only, never submission/owner proof.
No raw diagnostic file or identifiers are committed. Per-ticket selection
must be durable and unchanged in receipt attestation. No-fleet company
exports About only and must preserve contacts/finance candidates.

No further manual probe is required for this stage. Remaining blockers:
live integration with existing verified-card resolver, ordinary history
opener and receipt reconciliation including virtualized history,
download/file identity, real durable sink and Stage12 integration.
Start live acceptance with one outstanding export and an isolated
session; do not enable parallel submissions until fresh receipt
correlation and two outstanding exports are demonstrated. Measure full
wall time, not just report generation. Keep production 187 unchanged.

## Isolated serial live adapter

The exact V2 history opener was the visible notification header
`controls-Header__caption` with title "Выгрузка: Экспорт сведений по
контрагенту", within the ordinary notification popup (V2 events 67, 70).
The V3 baseline and pending transition were independently re-read from
the original diagnostic files. The history row may have zero geometry
while its cells are visible. This implementation clicks the observed
notification header, not a guessed toolbar/history control or URL.

New `createSabySerialExportAdapter` uses the existing verified card
resolver via the opt-in `openSabyExportCard` entry point. Production
withSabyBrowser still defaults to acceptDownloads:false. Only the
explicit smoke enables downloads. Require scoped owner and KPP, exact
persisted selection, no existing matching notification, one Save click,
a new incomplete row in the exclusive session, the SAME key becoming
ready with an explicit report INN/legal name, and a single row-local
Download action. Match the downloaded XLSX filename and then independently
validate the workbook owner (INN/KPP/name) in the existing parser. No
direct URL/private requests, raw files in the repo or replay of uncertain
clicks. Exact ready-message owner format is intentionally strict and
still needs live verification; the v3 probe only exposed owner aliases.

The first run can lack the history baseline because the history control
disappears. This is allowed only with an explicit smoke flag, one exclusive
session and observation of an incomplete-to-ready row. This is experimental
correlation, not production proof; no production data is written. Later
requests use the remembered ready baseline. The adapter returns a receipt
only after observing ready, so it is serialized, not a speed claim for
parallel exports. The scheduler refuses maxPending>1 with this adapter.
An interrupted live receipt cannot be resumed by this in-memory adapter:
the ledger prevents replay and requires reconciliation.

`scripts/saby-export-live-smoke.js` is an explicit Linux-only acceptance
runner for the two already agreed sample companies. It requires the
service to be stopped, operator confirmation of exclusive account use,
a clean separate git checkout at the exact supplied commit, existing
absolute profile dir, headed browser and a new private output directory.
Ledger is atomically persisted before Save; count-only observations and
a report are stored separately. No production SQLite, OpenAI or CRM
writes. Do not retry an uncertain run or enable two pending exports.
No live run has yet been performed. Existing source and tests require CI.

The serial adapter re-captures and closes any open history before the
next card via ordinary Escape, with a positive hidden-state check. If
Escape is unsupported on the real surface it stops safely. Download
locators are bound to a CSS-escaped row key, not a row position, even
during actionability waits. Ambiguous scoped KPP evidence is never
overridden by the accepted registered KPP. The smoke checks the existing
profile and canonical output parent before creating a private output dir.

## First VPS acceptance and focused UI diagnostics

The initial live launch failed before browser startup. The normal VPS
drop-in supplies writable XDG_CONFIG_HOME and XDG_CACHE_HOME; copying
the effective browser environment from the production process resolved
that launch failure. The following run reached exact verified markup
ownership of Bashneftegeofizika in 26.251 s and stopped in preparation
with selection_unverified (33.755 s total). No reservation, export,
production SQLite write or OpenAI request occurred; all three services
were restored, production remained 187. KPP verification also succeeded
under the current strict export-card entry point.

The exact preparation failure was hidden by the coarse pipeline review
code. Re-inspection of the actual v2/v3 traces confirms the operator
clicked the inner AdditionalAction BaseButton, exact menu caption and
checkbox caption; v3 showed groups initially absent then 16+19 controls.
The next revision uses those exact clickable descendants, waits for
either the export menu item or observed expander, and emits privacy-safe
stage/count/state diagnostics before and after each preparation action.
A missing scoped button, owner change, hydration failure or ambiguous
selection still stops before Save. The full 35-control and owner guards
are unchanged. Errors from all adapter operations are reported as
allowlisted machine codes or generic timeout/redacted failure, not raw
Playwright logs. The exact live cause remains unconfirmed until the
next instrumented run. No automatic replay.

## Reconcile a preexisting notification before the first export

The ff9cc55 live VPS run verified the exact company and KPP in 22.220 s,
then failed with SABY_EXPORT_SERIAL_PREEXISTING_NOTIFICATION before any
toolbar click, reservation or Save. No export was sent; production 187
and all three services were restored. This is a persistent UI notification,
not evidence of a failed checkbox.

The original V2 trace events 53, 65 and 68 show the success notification,
its ready message, exact header and `controls-stack-Button__close`
with title "Закрыть"; events 68–75 show the history's distinct close
button within `controls-StackTemplate__rightPanel`. V3's initial history
shows 11 ready export rows and other unrelated operations. Use the existing
notification as an ordinary entry point to capture an OLD history baseline,
not as the new request. Require a recognized success/pending visual state,
capture two consecutive ready snapshots, retain all observed old keys
including any temporarily virtualized incomplete row, and close history
through its observed scoped Close control. A pending notification is never
closed. A remaining positively completed notification can be dismissed
through its own observed Close button only after the history has settled.
Require a quiet zero-notification state before selection and before Save.
Do not reuse any known old receipt. No new export is sent by reconciliation.
If old pending rows never become positively ready or the UI changes,
stop safely. Added bounded state/timing diagnostics for the actual Save
and receipt transition as well. This is still experimental serial
acceptance, not proof of an exhaustive server-side history or parallel
export safety.

The repetitive root-side VPS wrapper is now committed as
`scripts/saby-export-vps-test.sh`, for the existing /var/tmp/saby-export-190.*
isolated worktree only. It verifies the pinned production and candidate
commits, clean worktree, unchanged lockfile, private directory, no prior
ledger, idle API queue (including active/pending scheduler counts),
effective production HOME/DISPLAY/Chromium/XDG environment, service stop
and browser exclusivity. A bounded transient service runs the explicit
two-company smoke and restores the normal production unit via EXIT
trap. It never fetches/updates production, installs packages, deletes
test artifacts or automatically resubmits. The script has a Bash syntax
and nonmutating help regression test on Linux. Only run it when the
operator has closed other Saby sessions and will not submit new jobs.

## Verified detail toolbar is a sibling surface

The a9fec52 live acceptance positively reconciled 12 existing ready
export rows, closed history and the old notification, then failed
before Save with page_wrappers=1, scoped_wrappers=0, scoped_buttons=0
(46.300 s total). The card/INN/KPP was verified. The previously assumed
content-root scope is demonstrably wrong on this VPS. The original V2
events 16 and 52 show the exact clickable BaseButton within the
AdditionalAction toolbar item, with matching data-qa/data-name,
immediate controls-Toolbar_content-vertical and controls-Toolbar
ancestors. Neither recorded click is inside the card content root.
Reinspection of V3 events 3, 5, 9, 11, 13 and 15 confirms 35 decoded
checkboxes (16+19), the expected marker/icon/wrapper states and XLS
format state. The no-fleet sample has 12 enabled and 23 disabled
controls; the positive sample has 28 enabled and 7 disabled controls.

Resolve the exact observed vertical toolbar on the verified canonical
detail route, even when it is a sibling of the card content. Require
exactly one visible AdditionalAction across the page, exactly one
matching observed toolbar item and clickable descendant, exactly one
verified content root, and unchanged route and full owner proof before
clicking. Recheck counts immediately before action. No broad page-wide
first-match fallback. Test both sibling and nested layouts, unknown
structure, duplicates, route/owner changes and the complete menu-opening
sequence without Save. The actual live checkbox interaction and receipt
path still need acceptance. No new export, no production data writes,
all services restored and production revision unchanged.

## Successful two-company live acceptance (d3ed95e, 2026-12-01)

Operator VPS run: exit 0, both ledger entries parsed, no review or
unprocessed companies, no production SQLite writes or OpenAI calls.
Total browser/session wall time 102466 ms. Production revision remained
fcc849f and all three services active. First verified-card/prepare/
save-to-ready/download timings 23292/7692/7820/739 ms; second
37768/5195/6217/930 ms. Search and owner verification alone took 61060 ms
(~60% of total), so parallel export generation alone cannot establish
the requested 5–10x improvement. The first run used explicit isolated
no-baseline smoke correlation (unique pending row, same-key ready and
owner); the second matched all 13 prior rows and a new pending row.

Bashneftegeofizika: matched owner, 13 phones, 10 emails, 2922 employees,
546 exported vehicles, 529 usable model labels. Kem-Les: matched owner,
one phone/email, 9 employees, About-only with positively disabled Fleet.
Both match the previously supplied files on these aggregate facts.
Neither rounded About banner is confirmed annual revenue. The large
export has no independently reconciled fleet index in this smoke, and
17 rows lack a usable label; do not promote it to a whole verified
fleet. The no-fleet hidden template remains unknown, not verified zero.

Next explicit pilot: up to eight NEW stratified direct-buyer legal
entities from the latest completed Karelia checkpoint (read-only
SQLite); validate the successful prior ledger, report and observations,
exclude all previously exported INNs, and stop if any previous receipt
requires reconciliation. Use existing fresh-verification saved-card
navigation hints and catalog-history reuse when available, measure
separately. Read only the independent live fleet summary and verified
annual finance on the same freshly verified card before the two-section
export. Bind that observation to exact owner and ticket; compare
candidate file visibility to the selected scope. Keep every source
vehicle model/year row in private evidence (no VIN/registration numbers).
Compare against previously trusted Saby contacts, numeric stored facts,
and saved fleet controls; missing/differing facts require review, never
overwrite or delete them. The diagnostic runner remains serial and
isolated; no production integration or new matched 32-company speed
claim. The selected checkpoint cohort is NOT the old matched
benchmark, and saved hints are not a representative cold-start sample.

The planner checks the prior run manifest and exact per-ticket observation
selection, performs queue checks before and after bounded checkpoint planning,
and refuses payloads larger than 64 MiB. The pilot additionally compares
previously verified truck counts/model-year multisets even when no saved
all-category inventory existed. A known KPP conflict disallows navigation
hint acceptance; live evidence time must fall between owner verification
and durable reservation. Serialized workbook, read-only SQLite planning,
prior-ledger rejection and positive reconciliation have regression tests.

The hidden-fleet pipeline fixture now attests the actual About-only
selection rather than the desired two-section scope. The stricter file
selection check correctly rejected that earlier inconsistent mock; it is
not a reason to weaken the real file guard. Parse failures now emit only
safe machine codes and preserve the no-replay terminal fallback.

## Pilot stopped at the first completed receipt (5de57e3, 2026-12-01)

Eight companies were planned read-only from Karelia, excluding both
already parsed controls. The first saved-card hint was freshly verified
in 3591 ms. The summary index was unavailable (6636 ms); exact-year
finance and staff were found (11868 ms). Both selected sections and XLS
were proven; all 14 baseline ready rows overlapped the new pending row,
which became same-key owner-matched ready in 7162 ms. The subsequent
download failed with a redacted error (1509 ms). No observation was
committed. The ledger correctly retained a known receipt with
uncertain/download_failed; the other seven companies were untouched.
Production revision and services were restored; no DB writes/OpenAI.

The earlier download routine validated ZIP structure twice and hid
workbook-specific error codes behind REDACTED_FAILURE. That is one
possible cause, not a confirmed diagnosis. The next revision logs safe
transfer/path/open/read phases and checks transfer completion. A bounded
completed byte buffer goes to the existing strict parser; corrupt or
unsafe archives are terminal parse failures, never repeat Save.
Explicit resume verifies the original plan SHA, run/report/ledger and
previous observations, archives the previous report and ledger, and
requires the identical stored receipt hash and exact ready owner in
the ordinary visible history before downloading. If missing, stop; no
substitute same-INN ready report, no new export. After recovery, continue
only unprocessed companies from the original plan. Newly captured
pre-submit supplements are durable before reservation. A fresh card
read after an older failed submission is separately dated and cannot
reconcile the previously exported fleet as a fresh whole. A failed
receipt or inconsistent previous report remains blocked. Saved-card
fleet-index failure reasons are now logged without raw DOM or names.

The recovery route hint comes from the original durable verified owner,
not an older checkpoint route. A different freshly read KPP/route is
rejected before accepting history. Offline tests cover original plan byte
hash, remaining companies, no uncertain-Save recovery, preexisting sink
writes, same-ticket transfer retry and post-submission evidence separation.

## Same-receipt recovery and manually retrieved control workbook

965aaec resumed the original pilot, verified the persisted exact ready
receipt (15 visible ready exports, no pending), and made no new Save
request. The browser emitted the download event with the expected
filename, but download.failure() was non-null before file path or XLSX
parsing. The other seven companies remain untouched and the acknowledged
receipt remains recoverable. All production services and revision 187
were restored. The operator then retrieved that existing XLSX on their
own computer. Independent read-only ZIP/XML workbook inspection: 113634
bytes, 185 archive members, valid CRC, 35 sheets with only the two
requested sheets visible, exact INN and KPP, four employees, one phone,
two email rows, three fleet rows (two trucks and one commercial),
all three years present. One truck has an explicit unknown model and a
known make. Preserve its row, make and year, but do not claim a complete
model inventory; a new synthetic regression covers this shape. The
rounded About revenue is not verified annual revenue. The original
operator workbook is not committed. These facts show that a valid file
exists and is accessible from the operator's browser, not that the VPS
network or Playwright artifact handling is healthy.

Investigate the already failed browser downloads using the authorized
persistent profile's Chromium downloads history, query only state,
interrupt_reason, danger_type, byte counts and the isolated time window
of the two test units. Do not print URLs, target paths, cookies or
unrelated history, and do not resubmit. Browser download history may
omit temporary Playwright downloads; absence is inconclusive. The
exact transfer error remains unknown until this read-only diagnostic
or another instrumented download. Keep browser safety and download
policies unchanged. The diagnostic classifier now preserves only the
literal canceled state or a strictly formatted Chromium network code.

## Live transfer diagnosis after empty Chromium History

The operator's read-only History query returned one database and zero
matching downloads. This is inconclusive; Playwright temporary downloads
can be absent from persisted browser history. The supplied valid
operator workbook proves access from their computer, not the cause of
the VPS failure. Both previous attempts reached the correct ready
receipt and emitted the correct download filename before transfer
cancellation; the actual HTTP/browser interruption remains unproven.

The next isolated resume uses a new private downloadsPath beneath the
test result directory, via the documented Playwright option. It does
not change production browser settings, TLS, download safety, browser
version, permissions or authentication. Before touching the existing
Saby receipt, the same browser downloads a generated synthetic XLSX
twice: once as a local HTTP attachment and once through a local Blob
link, then validates exact bytes. The local server binds only loopback
and serves no files from disk or production data. If either transfer
fails, preserve the original ledger/report state and stop before the
Saby download. If both succeed, retry only the same previously
acknowledged receipt, never Save for that company.

A bounded temporary context network observer records exact-URL/redirect
chain HTTP statuses and strict Chromium error codes, plus aggregate
first-party failures. URL digests are used only in memory and never
logged. ERR_ABORTED can be normal for attachment navigation; lack of
request events is inconclusive for browser-level transfers. On a
transfer failure, inspect the current Chromium downloads UI in a
separate tab before artifact cleanup, matching URL, filename and fresh
start time, returning only safe state/flags/classified reason. Some
Playwright transfers may not appear in that UI either. Do not retry
unsafe/blocked downloads by changing security policy. No interception,
private endpoint requests, raw network logs, HAR files, or secret data.
The diagnostic does not claim that the download failure is fixed.

The local assistant runtime blocked the synthetic loopback page through
its own administrator browser policy; this is not evidence about the VPS
and the restriction was not bypassed. The probe now classifies that
specific Playwright navigation error without logging the URL. The offline
observer fixture uses Playwright's actual response.status() method (an
initial test incorrectly mocked it as a numeric property).

## Separate clean profile after failed local controls (e6f9649)

On the VPS all 47 targeted offline tests passed. The local HTTP control
failed at transfer with an unclassified non-null failure; the Blob
control failed at click on the same page. Both failed before any Saby
receipt access or Save in that run. Existing report remains
reconciliation_required with the same acknowledged ticket and seven
untouched companies; production 187 and all services were restored.
The problem therefore reproduces with a locally generated file, although
this does not yet distinguish persistent-profile state, browser closure,
policy, environment or a browser/Playwright defect.

Review of the pinned Playwright v1.63.0 client artifact.ts, server
artifact.ts/download.ts/errors.ts and chromium/crBrowser.ts confirms
that failure() returns null for success, a specific context-denial
message for disabled downloads, the target-close message when the
artifact is closed, or the canceled/network failure. Classify those
exact known messages (including TargetClosedError) instead of hiding
them as unclassified. Record context/page close/crash and browser
disconnect independently. A completed transfer still requires exact
file bytes; do not treat an unknown status as success. The two local
controls now use independent pages, record completed/interrupted local
HTTP responses, and inspect current Chromium UI before cleanup.
Completed downloads are deleted without unnecessary cancellation.

Before any existing-profile launch on explicit resume, run both
synthetic controls using the same installed browser/wrapper with a
fresh temporary persistent profile, no login and no Saby navigation.
Close and remove only that temporary profile before launching the
real one. If it fails, stop with the existing receipt and original
plan unchanged, without opening the real profile. If it passes,
compare with the existing profile, then only resume the exact receipt
if both sets pass. No browser flags, security settings, installed
versions, existing profile files or production code are changed.
The clean-profile comparison remains a live acceptance test, not
a confirmed remedy.

## Positive clean control, existing browser disconnect (535c005)

The VPS passed all 49 targeted regression tests. The fresh profile
downloaded and byte-compared both synthetic XLSX controls (97,940
bytes each). The existing authenticated profile received a completed
HTTP 200 loopback response but failed with target_closed; its browser
disconnected and context closed. The independent Blob test could not
even create a page. Kernel scan reported zero OOM and process-crash
events. No Saby history transfer or Save occurred in that attempt,
the original uncertain/acknowledged receipt and seven remaining
companies were preserved, all services active, production unchanged.

This is strong evidence for a session/profile-dependent browser exit,
not corrupt XLSX, failed server transfer, or a generally broken
Chromium/Playwright installation. It is not proof of profile
corruption: the clean control also differed in authentication and
page/application state. Do not repair or reset the existing profile,
disable security policies, reinstall the browser or keep retrying
that same failing session.

Explicit operator opt-in --resume-pilot-clean=RUN_STAMP creates a
brand-new private temporary profile for the resumed export pilot.
It runs both controls BEFORE login, performs the existing configured
first-party Saby authentication at most once (manual confirmation
stops), verifies the real Saby session, runs both controls again in
that very browser, then verifies the session once more. Only after
all checks succeed is the normal exact-receipt recovery adapter
called; a different/missing receipt cannot authorize a replacement
Save. It continues the original remaining cohort only after successful
recovery. The existing profile is not opened, copied or modified by
this mode. New normal authentication can affect an account's server-side
sessions; operator opt-in is therefore required. No credentials,
cookie contents, token values or raw auth errors reach logs. Only the
new temporary profile/download directory is removed at session end.
If credentials are not configured, MFA is required, or history is
not visible in the new session, stop and request operator assistance.
The underlying cause of the existing-profile exit is still unknown;
the isolated mode is a controlled alternative, not a confirmed fix.

## Clean authenticated browser passes, prior history entry point absent

The f69c347 VPS run passed all 64 targeted tests. Both 97,940-byte
synthetic HTTP/Blob controls succeeded before and after the normal
Saby login in the same isolated browser; the saved card and current
annual finance were verified, but the old receipt recovery timed out
without opening history or clicking Download. Seven untouched
companies remain. The original profile exit is not reproduced in
the clean authenticated browser. No new Save or DB write occurred,
production 187 restored. In the new session the old toast/history
entry point is unavailable; this does not prove the old server file
is missing.

Operator already supplied the original manually downloaded XLSX for
the acknowledged failed receipt. Explicit --resume-pilot-file mode
requires that original file copied into the private runroot, exact
known SHA256, operator confirmation, matching persisted receipt,
owner (INN/name/KPP) and exact visible sheet selection. Prevalidate
before service stop and validate again before using it. No arbitrary
same-company workbook, no symlink, no overwrite of original ledger
intent, no fresh Save for that owner. The ledger transitions directly
from uncertain/download_failed to parsed with file_source
operator_supplied, NOT an automated download claim. The original
report/ledger are archived and the source is preserved in observation,
vehicle evidence and subsequent restore checks. A later fresh finance
observation remains dated after the original submission, cannot prove
historical fleet completeness. A bad or unrelated operator file stops
before any new submission. For the first new export only, in the
explicit exclusive isolated session, permit the same pending-to-ready
observation used in the original successful initial smoke if no
baseline is visible; exclude all prior persisted receipt keys.
Subsequent exports require the established baseline. Record the
operator-assisted case separately from automatic timing.

## Immutable operator workbook input (2026-12-01)

The 0fbd86d VPS run verified the operator file's SHA256, then stopped at
67/68 offline tests, before the service stop or any browser action.
The failing deepStrictEqual showed SheetJS cursor properties (l, chk,
read_shift, write_shift) attached to the parsed Buffer, not differing
archive bytes. Compute the original file hash before decoding and give
SheetJS a private bounded copy. Keep the original strict comparison and
add repeated success/rejected-owner parsing assertions for unchanged
bytes, object keys, hash, and on-disk file. This is a parser-side fix,
not a weakened assertion or a change to receipt/owner safeguards.

## Successful isolated Saby transfer; resume a pre-reservation stop

The bdf4d5a operator run passed 68/68 tests and validated the original
manual XLSX SHA/owner/sheet selection. Isolated HTTP and Blob controls
passed before and after authentication. The AБЗ Сегежа observation
was committed as operator_supplied, with annual revenue 7,577,000 rubles
for 2025 and four employees matching stored facts. A NEW company
(1000004600) was found, verified, exported About-only (Fleet explicitly
disabled), downloaded from the exact ready receipt with HTTP 200,
113162 bytes in 652 ms, parsed and durably recorded. Annual revenue
7,149,000 rubles for 2025 and nine staff match stored facts. This is
the first automated Saby transfer demonstrated in the isolated newly
authenticated profile. No prior contacts were lost in these two cases.

The next company (1000001542) failed exact owner re-verification after
the full finance attempt, before selection/reserve/Save. The log does
not prove that the underlying company changed; finance scrolling may
unmount/recreate scoped identity markup. There are two parsed tickets,
one reviewed unsubmitted company and five other unprocessed companies.
No unresolved active ticket; production 187 and all services restored.

Resume in the isolated profile from a card_open_error or
selection_unverified only when the ledger contains the exact parsed
prefix, report review matches the next company, remaining plan matches,
all prior observation and vehicle evidence identities/hashes/provenance
match, and no orphan artifacts exist. Archive original report/ledger.
No new operator workbook, no second submission for parsed tickets,
all old receipt keys excluded. Retry the reviewed company FIRST.
Failed preflight preserves the pre-submit stop/review, not an invented
uncertain receipt. Actual pending/uncertain Save states remain blocked.

Bounded same-route owner proof retries allow transient remounts but do
not waive scoped INN/name/KPP checks. If full supplement still loses
proof on that same route, discard it and reopen the same previously
verified card once, positively verify the exact same owner, and read
only already visible finance on that new attempt. Record visible-only
mode separately, and never turn missing revenue into zero or use the
unverified previous amount. A different route or KPP, or second failed
proof, stops before Save. Log safe failed-proof phase and reason. One
extra passive fleet summary read after successful finance may see a
newly mounted widget, without additional scrolling. No independent
index was observed for the two processed companies; completeness of
positive fleets remains a quality gate, not established by download.

## Three consecutive automated reports; isolate a company-local name review

The c965034 VPS run passed 73/73 targeted tests and all prior
receipts/observations were restored. Three more companies exported
without a repeat Save (1000001542, 1000012304, 1000007329).
Save-to-ready took 6.101, 7.117 and 6.517 s; download 1.171,
1.107 and 0.713 s, respectively, all successful. The two positive
fleet files have 2 and 3 rows. Across the five parsed companies,
five exact annual revenue reads, four known staff values, one
phone, six emails, eight fleet rows, seven model rows were obtained.
No prior Saby contacts were lost. One annual revenue differs from
the previous reference. No independent live fleet index yet; none
of the positive inventories is classified complete. Two unavailable
fleet selections remain unknown rather than asserted zero.

1000012456 stopped before reservation because the private card had
scoped INN but unverified legal name and independent alias proof
failed. Do not equate exact INN alone with the required legal
identity. Retry through the normal guarded path. If and only if
the actual typed SabyReview is company-local and
card_legal_name_unverified, durably write the per-company review
before continuing to the next original planned company. All other
open failures still stop; unknown/systemic failures, selection,
receipt and download guards unchanged. Resume validates each
deferred review against the original plan SHA, private review
artifact, order, and disjointness from ledger receipts. It refuses
an orphan review or conflicting evidence. Prior deferred reviews
remain separate from successful exports and cannot silently turn
an incomplete pilot into a completed quality acceptance. No
production update; no second export of five parsed companies.

The live summary widget was missing on all five parsed pilot companies,
even after finance. Reuse the already implemented exact navigation
counter and bounded in-card fleet-heading recovery only when a positive
counter is actually observed. No new drawer clicks, row expansion or
guessed DOM. A stable independent total without a reconciled category
summary is a separate observation, not an inventory. Strict owner proof
before and after recovery remains mandatory. This new recovery path is
not yet validated against the live export pilot. In the report, compute
candidate-only historical truck/total comparisons from all previously
persisted raw model/year evidence, without rereading an XLSX, reordering
the plan, promoting unverified data or modifying prior observations.

## Dec 2: successful local deferral; remove route-changing optional scroll

The 087267e VPS run passed 79/79 targeted tests. Company 1000012456
again lacked legal-name proof; the explicit company-local deferral
was durably recorded and the runner advanced. The next company
1001236956 verified its saved card and both annual financial fields.
Its independent navigation counter showed exactly 1 vehicle. The
optional fleet-heading scroll then triggered OWNER_CHANGED before
reservation; no new Save/download occurred. The five existing parsed
tickets and deferred review survived; one reviewed unsubmitted company
and one unprocessed company remain. Production 187 restored, zero
SQLite writes and OpenAI requests. Candidate comparisons now show
2 vs 2 and 3 vs 3 prior truck rows for the two positive references;
the latter also matches the model/year multiset, the former has an
unknown model. This does not yet prove an independent category index.

Remove the extra fleet-heading recovery entirely from the export
supplement. Retain one early exact passive summary scan, normal annual
finance and strict exact owner proof. If the summary is missing,
perform one passive nav-counter read; only on a positive count,
read the exact category summary once, then independently read the
counter again. Verify ownership and exact route throughout. Conflicting
or disappearing counters/categories are inconclusive; stable count
without categories remains count-only. No scrolling, clicking or
opening of the fleet drawer, no route guard relaxation. Report
contemporaneous navigation-to-XLSX row comparison separately from
full inventory; do not reinterpret a historical/post-submit count
as contemporaneous or an empty/hidden sheet as verified zero.
This intentionally prioritizes finishing the two remaining companies
without further speculative UI actions. Positive full-category
coverage still requires its own live acceptance; do not deploy
the pilot or claim the requested speed/quality target is met.

## Consolidated acceptance package — 2026-12-02

Audit baseline: deployed 187 (fcc849f), experimental PR190 originally
40 commits / 34 changed files at 030db0d. Latest real eight-company
pilot had five parsed receipts (one operator file, four automatic),
one durable legal-name review and two remaining unsubmitted companies.
Seven resumes, 548,493 ms cumulative wall time. This is diagnostic
history, NOT a speed claim. Automated download proved viable only in
the clean authenticated profile. The optional fleet scroll caused a
route change; strict owner checks prevented any Save. Prior truck
counts matched 2/2 and 3/3, and one model/year multiset matched; no
complete positive fleet yet independently reconciled in that pilot.

Audit decisions and implemented package:
* Keep the serial exclusive browser, exact two requested sheets, strict
  legal identity, durable reserve before Save and receipt/file identity.
  Do not enable the generic two-slot scheduler with the serial UI
  adapter. Browser policy/authentication unchanged; do not copy the
  broken profile. No private endpoints or quota circumvention.
* One bounded pre-reservation UI reset/retry on explicit owner or
  selection errors, not on arbitrary history/auth/transport failures.
  Typed company-local search/legal-name reviews are durable, with a
  three-consecutive-review circuit. Repeated local identity failure
  can defer only after a positively quiet reset. A reserved/uncertain
  post-Save operation still stops the entire export pipeline. Existing
  partial sink/orphan artifacts remain a hard reconciliation blocker.
* The original plan and prior parsed receipts remain immutable; safely
  complete only the two unsubmitted companies in the old pilot. A
  terminal reviewed/failed company is not a quality pass. New plans
  exclude every previously accounted company and known receipt key.
  A completed run with reviews requires matching original plan,
  manifest, ledger, private review records and parsed observations.
  Filter exclusions before stratified sampling, require 30 new
  checksum-valid legal entities for the extended test; do not silently
  shrink or pick only successful companies.
* No additional scroll to mount fleet summary. Passive exact nav
  count remains count-only. For the extended 30-company test only,
  one click on the existing exact fleet navigation control may expose
  the already-supported drawer category index. No expansion of
  individual vehicle rows. After any drawer interaction, reopen
  original verified private route and verify legal owner again.
  Keep separate original observation timestamps; require matching
  independent total and strict category index. On a local failure,
  the single safe pre-Save retry disables this optional drawer probe
  for that company. Missing model, hidden fleet, contradictory count
  or unresolved category are not verified zero or full inventory.
  An About-only export with a contradictory positive live index
  retains exact own contacts/finance, but fails fleet quality.
* Staff can use a separately verified exact live card value if XLSX
  has none; conflicting sources fail the quality gate. Rounded,
  yearless XLSX revenue is never promoted. Keep new raw contact
  hashes and group model/year multiset hashes only in private
  comparison artifacts, bound by their SHA256 in each observation.
* Run the actual pinned 187 full-card collector on the identical
  fixed 30-company cohort, with a separate clean headed profile,
  ordinary auth, all categories and a fresh finance read. Both
  candidate and reference use configured inter-company pacing.
  The benchmark is one full-card collector visit per company vs
  the export pipeline, NOT a full Stage12 scheduler/end-to-end
  regional benchmark. Candidate wall includes authentication,
  preflight, export wait, writes and any resume time; baseline
  includes its fresh login, collector and pacing. No comparison
  of unequal/partial samples as a successful speedup. Require
  exact company/card, preserved prior and fresh baseline contacts,
  confirmed annual finance/staff, independently reconciled fleet
  counts and matching verified model/year multisets. A full
  acceptance requires quality pass AND measured >=5x ratio.
* scripts/saby-export-vps-suite.sh runs the old continuation, the
  new fixed 30-company pilot and the matched 187 collector in one
  operator command. Each phase has the existing idle/exclusive
  guard, private artifacts, bounded systemd unit and verified
  production restoration before starting the next. A persistent
  batch stamp prevents silently creating another cohort on rerun.
  No production checkout update, DB write, OpenAI call or automatic
  rollout, even if acceptance passes.

Open limitations: the extended drawer-only index and 30-company
suite have not yet had live VPS acceptance. The old profile exit
root cause remains unknown; clean profile is the demonstrated
alternative. Saby bulk quota is not established; use at most the
explicit original remaining and 30 new ordinary UI exports in
this suite, stop on service/limit/ambiguous receipt, do not replay.
Candidate parser still has bounded ZIP/XML constraints; a rejected
file needs explicit review, never a second Save. The direct 187
reference does not measure scheduler retries or all commercial
sheets; 12-digit INNs and production integration remain out of
scope. Meeting the 5x goal is unproven; do not treat green offline
tests as live speed/quality evidence.

### Actual VPS suite 4995f24 — 2026-12-02

All 91 focused tests passed on VPS. Original eight-company plan is
terminal: seven parsed (one operator file, six automatic), one
durable legal-name review; no remaining requests. Two last exact
receipt transfers took 618 and 698 ms. New isolated 30-company plan
1796191432 is frozen (SHA c3fc93d4bbc819739fa0070555ef35cfbeb140b04f330fb13210a8e57ddea0b3).
Two parsed, one durable legal-name review, one stopped pre-reservation
1001297740 (PLAYWRIGHT_TIMEOUT after a saved-card hit), 26 untouched.
The new drawer index reconciled all eight rows and three complete
category groups for 1000020337, but one prior email was absent and
one model plus two years unavailable. No quality/speed acceptance.
The drawer restoration spent 30.1 s including a 24.5 s full search.
Exact location of the raw timeout was not recorded. The initial
scoped owner read now retries a typed Playwright timeout once on the
same verified route; repeated scoped timeout can use existing quiet
pre-Save reset/retry, and then durable local review only with positive
reset and the existing circuit. Unrelated timeout/history/Save errors
remain hard stops. Fresh navigation hints now bind the exact plan name
string to a verified equivalent legal name (the old helper required
literal equality with the source row). This removes one possible
cause of unnecessary re-search without relaxing identity/KPP/route
checks. Existing comparisons and plan remain immutable. Resume the
same suite stamp; do not generate a new cohort or repeat prior files.

## Dec 2: spreadsheet-first separation and preserved card-only branch

The deployed card-only implementation is preserved verbatim on
backup/saby-card-187 (fcc849f05bfc4089fcdd4775ff34dd72041269e0).
PR190's latest live mixed test stopped on company_review_circuit, not
the previous raw timeout: 10 parsed, 2 identity-rejected XLSX, 11
company-local reviews, 7 unprocessed, 1,090,572 ms cumulative. Three
positive full fleets, and several partial/unknown cases. Actual
transfers worked, while finance and drawer reads before Save consumed
time and sometimes changed the SPA route. No production writes.

New extended visits now verify owner, perform passive count/visible
finance observations only, then export. No active finance scroll,
fleet disclosure, or full-card traversal before Save. The old
receipt recovery path retains its provenance checks. Missing passive
data is a gap; exact owner proof is mandatory. Distinct parser error
codes identify INN, KPP, OGRN, full/short or expected-name mismatch,
without logging private values. Rejected receipt hashes and bounded
byte counts are durable; no rejected workbook can be imported, and
orphan diagnostics block resumption. Legacy rejected files had no
durable diagnostic beyond the general code.

After the export phase, plan only the absent/inconsistent sections
and read them using the exact pinned 187 collector in a separate
private session (no new export). Incomplete or reviewed companies
can receive full card-only recovery. No fallback on an unresolved
Save or service/transfer stop. Card evidence requires the same
verified owner/KPP/private route where known. Preserve candidate
and historical contacts, report fresh and historical-only counts
separately. Do not use prior evidence as a fresh observation, infer
zero from disabled/hidden fleet or splice partial fleets from
different visits. A complete independently verified card inventory
is explicitly card-derived, not retroactive proof of the XLSX.
Conflicts remain review issues. Targeted results are private,
bound to the original export report SHA, with no production
application. Existing mixed 30-company cohort is diagnostic only;
no 5x acceptance claim and no automatic deployment. The standalone
matched baseline command remains available for a future fresh
cohort; the revised suite does not replay the full reference set
just to produce a misleading mixed-strategy speed ratio.

The final hardening applies passive-only evidence to every new pilot
request and fresh receipt-recovery observation, not just 30-company
runs. Test the exact observed 10+2+11+7 circuit manifest shape with
legacy and new rejection diagnostics and disallow wrong/orphan receipt
records. Test missing optional evidence and strict owner changes.
Bind separate gap-repair output to both immutable export report and
ledger hashes. The suite distinguishes diagnostic completion (exit 0)
from incomplete/blocked (exit 2); acceptance_pass remains false for
this mixed cohort. The standalone baseline cannot claim acceptance
from a mixed-strategy observation set. No automatic rollback or
production application; backup/saby-card-187 remains untouched.

### Actual completed diagnostic and owner-handoff regression, Dec 2

73f10d0: 105/105 VPS tests; all 30 export attempts accounted for,
13 parsed, 3 rejected and 14 deferred, no unresolved receipt.
Last 7 yielded 3 parsed, 1 exact FULL_SHORT_NAME parser rejection,
3 pre-Save reviews. The subsequent separate repair completed 27
visits (3 not needed), 14 projected verified and 13 review. Of
14 verified only one merged; 13 card_identity_conflict. Final 40
fresh phones / 39 emails, 46/47 retained including historical-only,
10 annual revenues, 12 employee counts, 4 complete fleets, 26
unresolved companies, 2,169,096 ms combined. No production writes,
no OpenAI calls, no acceptance. The actual 187 code returns only
inn/name/verified from its common saved-card and direct identity
branches; projection deliberately sets missing KPP to null. The
strict merge requires the exact KPP from the export ticket. This
is a real interface defect, not permission to assume the 13 old
projections have the same KPP: inspect the durable private rows
and distinguish missing KPP from contradictory values/routes.

The experimental card collector now binds fresh scoped INN/KPP/name
and the exact existing private route BEFORE reading sections, using
the same scoped verifier as export. Opt-in only; backup/saby-card-187
and deployed code unchanged. The new handoff audit reconstructs
every old projection and aggregate summary against immutable plan,
export report and ledger, then selects ONLY verified same-owner
route/name projections whose KPP is missing, never a real mismatch.
The --gap-repair-owner mode writes a new repair-owner-* directory,
retains all untouched previous rows, uses fresh strict proof for
those selected retries and makes zero new exports. No retrospective
KPP inference and no repeat of the full 30-company experiment.
Old and new diagnostic results remain separate; no speed claim.

The handoff verifier also checks the exact old row-file set and wall
accounting. Unit tests reconstruct a legacy missing-KPP row and reject
tampered row/report/ledger evidence or an extra row file, while
excluding a genuine KPP mismatch from retry. The launcher prints the
read-only reason histogram and the selected INNs BEFORE stopping the
service; if there are zero safe retries, it exits without a browser
or login. No automatic repeat of other review cases.

### 2026-12-02 completed handoff and decision to change architecture

Live 6328d23, 107/107 tests, prior handoff reconstruction identifies
exactly 13 missing KPP fields and no other mismatch among these
13. All 13 fresh scoped KPP checks and card projections succeeded.
Final 17 verified identities, 14 accepted card projections, 11 full
fleets, 15 annual revenues, 14 staff counts; 44 fresh phones across
11 companies, 42 emails across 12, 46/47 retained including 2/5
historical-only. 24 companies have findings, of which 13 have no
verified identity and 11 have field gaps or conflicts. Missing data
is not itself proof of a collector defect (e.g. unavailable fleet
or contact); do not count unknown as zero. Only 6/30 have no
findings, 3/30 did not require a separate repair visit. Handoff
342279 ms, previous repair 829246 ms, export phase 1339850 ms,
total diagnostic time 2511375 ms (not a fresh matched benchmark).
Zero new exports, production SQLite writes or OpenAI calls; production
restored fcc849f, service exit 0. No release acceptance.

Do NOT rerun the previous 30-company experiment. In the proposed
single-visit mode the independently observed receipt and XLSX must
be durably terminal BEFORE the optional gap collection. Consume the
already opened exact same card once, clear the existing verified
notification/history, re-verify strict INN/KPP/name and original route,
and run the existing section-scoped collector WITHOUT a second initial
navigation. No automatic alternative navigation when the card is lost.
A failed workbook may use fresh same-card evidence only, not its
rejected data. A failure to persist the supplemental result stops
before any new Save while preserving the previous parsed receipt.
No concurrent pending exports, old receipt recovery, or resumed use
in this experimental mode. No changes to the backup 187 branch.
New explicit --single-visit-batch flag is diagnostic only; not a
production deployment or 5x acceptance. New inline manifest and
sidecars are deliberately blocked from older resume/planning and
paired benchmarking until their separate validator is ready. This
work is not yet a live test. The next comparison needs to account
for actual source availability and the 13 unresolved legal/search
cases; the existing raw all-fields-present counter is not by itself
a valid regression criterion.

### Resumable single-visit journal v2 (offline acceptance required)

The new opt-in strategy is single_visit_gaps_v2; v1 is deliberately not
silently migrated. A separate read-only validator reconstructs the fixed
30-company plan, exact ordered prefix of terminal receipts and durable
local reviews, observation/comparison/vehicle/supplement hashes, rejected
file diagnostics and every merged same-visit row. A fully terminal
receipt with an interrupted final supplement is reconstructed from its
accepted XLSX projection only, as same_visit_interrupted (or not_needed
when no gap existed); it never authorizes another Save or claims fresh
card evidence. All earlier partial or orphan artifacts, unresolved
receipts, service-limit stops, inconsistent reports and altered hashes
block continuation. The runner archives the previous report and removes
the old report pointer before appending new work. A crash without a
report loses timing completeness and can never produce a speed claim.
Use --resume-single-visit=RUN_STAMP on the same isolated experiment,
never --single-visit-batch with a new stamp to bypass reconciliation.

Explicitly disabled Fleet plus no prior positive/zero truck evidence,
no prior inventory and no positive live count/rows can skip active
fleet traversal in v2. This stays unknown with an explicit
fleet_section_unavailable finding, never zero or accepted full inventory.
Any contradiction restores the normal gap collection. Legacy projections
retain their original interpretation. Completion of diagnostic accounting
(including local reviews and terminal rejected files) is distinct from
quality and speed acceptance. The old paired benchmark cannot claim
acceptance from v2; a separate matched protocol is still required.
No production config, dependency, SQLite or backup-187 branch change.

### Matched one-visit acceptance and scoped identity correction

The export browser retains SMOKE_ONLY=true and Stage12 disabled for
isolated transfers. The full-card gap collector previously inherited that
setting and therefore silently lost the full-category fleet tree opt-in.
The isolated, authenticated callback derives its own full-category
collection settings; it does not change process env or enable production
Stage12. It uses no tail probe or screenshot.

The registered-name alias path may already have established strict
independent public/private legal identity. The export owner binder now
rechecks that established name link against the unique own private
markup title/INN and a fresh scoped labelled INN/KPP pair, without
re-running the external verifier or accepting a new fuzzy alias. Same-
visit handoff retains the established in-memory proof. A prior explicit
KPP conflict cannot be erased by discarding a saved route. Safe owner
diagnostics identify missing scope, missing KPP, ambiguous/mismatching
requisites and prior KPP conflict and are tagged to the exact pilot INN.
The XLSX identity parser remains strict.

The single-visit suite selects one fixed new 30-company plan, runs the
single-visit experiment, then the pinned 187 full-card baseline on the
same ordered cohort. A read-only validator checks both runs before
reporting final fresh phone/email hashes, exact annual revenue, employees,
truck counts and model-year multiset, category inventories and wall time.
A rejected workbook may contribute ONLY independently verified card
fields; it is marked card_only, not a parsed export. Historical-only
contacts never count as fresh. Conflicts and prior losses block quality.
The speed target is still 5x AND quality must pass. Resumed or missing-
timing candidates are diagnostic only. The suite retains a fixed stamp;
no automatic new cohort/replay on rerun, no production deployment.

### Excel-first optimization after the matched 1796203123 experiment

The ordinary two-section XLSX is still requested for every eligible
verified legal entity. The 30-company pilot measured 49 fresh phones
vs 17 for 187, but 1304727 ms vs 918286 ms; no speed acceptance.
Do not rerun or overwrite that completed cohort.

When the existing fleet navigation yields a validated independent total
and category index, the same-visit collector can reconcile the already
accepted workbook before opening or traversing the vehicle drawer.
It must match every category/count, every complete live preview
model-year multiset, and any prior verified model/count controls. It
requires all exported model labels, visible nontruncated nonduplicate
inventory, exact file/receipt/vehicle-artifact bindings and a fresh
positive scoped owner proof on the same allowed private-card route.
If any requirement fails, the original full card collector runs. The
new optional fleet_index_proof is reconstructed from immutable raw
vehicle evidence during journal validation; existing v2 rows do not
acquire a new source or get rewritten. Source xlsx_same_visit_index
is distinct from card_187. The paired gate still checks all model/year
hashes, not just totals.

For new inline comparisons, also read the currently visible own card
contacts even if both Excel contact fields are populated. Do not open
the additional-contact overlay solely for this crosscheck; the normal
gap-driven disclosure remains when phones, email or prior facts are
missing. This targets the two lost email hashes in the previous matched
test without weakening loss accounting.

The history cleanup fast path reuses the already open, reconciled
history only when two fresh snapshots contain the exact positively
ready own receipt, no observed unfamiliar/pending rows, and the
remaining single toast is positively ready. All ambiguous or still-
pending states use the original reconciliation. No pending notification
is dismissed and no Save/receipt-recovery rules are relaxed.

New inline timing distinguishes contact, finance, readiness and fleet
collection. Finance remains independently verified. Concurrent browser
actions or multiple pending requests are not enabled. The full-card
187 branch, existing production configuration and database are untouched.

### Bounded early REVIEW for a demonstrably settled no-row search

The matched pilot had six search_zero_unconfirmed outcomes with the
global busy indicator already visible before submission and all
observed exact-INN requests completed. For a new isolated Excel pilot
ONLY, and only without a trusted saved-card hint, the search may end
its original 18-second poll early after at least 10 seconds, at least
three fresh exact-input/no-row observations, and 2.5 seconds of
unchanged fully idle observed HTTP traffic. Any candidate, query/route
change, new traffic, service error, uncertain transport, WebSocket
dispatch or a stale gap resets the watch. The existing final two
DOM samples and candidate rescan still run. The outcome remains
search_zero_unconfirmed (review), never confirmed absence. This is
not enabled for the production or baseline collector. Matched quality
acceptance must detect any late-candidate regression before rollout.

### Atomic owner-bound passive snapshot

The full 1796203123 log contained 22 distinct export_first_passive
events totalling 133896 ms; 0 complete category indexes, 0 verified
annual revenues, 18 employee observations, 15 positive nav totals.
The experimental export binding now tries one synchronous scoped DOM
read of the existing exact own INN row, legal heading and labelled
requisites. The same read can include finance and the independent fleet
navigation/summary. A second owner-bound navigation read is required
when the initial count is positive. No proof is cached or borrowed:
the existing final pre-Save guard and immutable supplement stay in
place. A missing positive KPP, unknown layout, registered-alias mismatch,
or route change cannot authorize the fast path. Existing strict reads
remain the fallback. No new export, server request, or active UI
interaction is issued by the snapshot reader.

### Read-only overlap during the exact pending receipt

In the isolated inline pilot, after the new pending history key has
been observed, at most one passive owner-bound snapshot may read an
already mounted annual finance report behind the ordinary history
panel. No scroll, disclosure, history close, additional browser tab,
new network request, new Save or overlapping browser action is
introduced. Missing annual data leaves the normal card supplement
unchanged. A fresh positive INN/name/KPP proof, the identical route,
time bounds and the exact observed receipt key bind this optional
annual value. It is not accepted until the same receipt is READY,
the workbook passes exact identity checks, and any staff values
agree. The original pre-Save supplement remains unchanged. The
private hashed vehicle-evidence sidecar holds the separate proof;
the journal validator reconstructs the combined financial value.
Revenue source pending_same_visit is distinct from pre-Save
verified_export_supplement and card_187. This is safe passive
overlap only; active finance widget navigation during generation
remains disabled until an independently proven UI mechanism can
retain the receipt correlation and recover the same history.

### Offline historical replay (no new Saby actions)

Before requesting another matched browser run, use
scripts/saby-export-replay-audit.js --runroot=<existing-private-runroot>
--stamp=<completed-single-visit-stamp>. It validates the prior v2
journal, the independent 187 baseline artifact hashes and the exact
stored comparison. It then applies the new fleet reconciliation rule
to the historical same-visit independently verified category index,
and compares all model/year digests with both the original card
supplement and the complete 187 baseline. A match is a possible
traversal skip, NOT proof that the live index will be obtainable
without that traversal, a new acceptance pass or a measured speedup.
Unrecognized models, prior contradictions, mismatched totals,
unverified ownership and differing model hashes are reported rather
than promoted. The tool reads only existing private artifacts, writes
no files, opens no browser, reads no production SQLite and makes no
new exports or paid requests.

### Partial XLSX categories after the historical replay

The actual offline replay of completed run 1796203123 confirmed
11/17 positive workbooks, 39/103 vehicle rows, with exact independent
full-card model/year digests. Six positive workbooks (64 rows) were
blocked by incomplete model labels. No new export, production write
or paid request was made. This is a historical counterfactual, not a
measured speedup.

A separate version-2 category proof now permits the isolated same-
visit collector to skip a complete XLSX category while still collecting
the other categories. Every count must reconcile with the full live
index, the receipt/file/raw-evidence hashes and fresh scoped legal
owner must match, and prior count/known-group controls are preserved.
A disagreement with a complete live preview blocks the optimization.
A missing or invalid model never authorizes skipping its category.
The card collector keeps an independent partial result; it never
injects XLSX models into the card's evidence. The journal recomputes
both the category plan and the disjoint combined projection from
the bound proof, actual card categories and immutable workbook.
A whole combined fleet is reported only when every category is
complete. Incomplete combined fleets stay partial; source
xlsx_card_same_visit_categories is distinct from a whole XLSX,
and export_full_inventory remains false for this hybrid. Old v2
journal rows and reports retain their exact prior meaning.
The offline replay tool also reports the theoretical maximum count
of complete categories matching both historical card projections.
The actual number of avoided traversals can be smaller if live
previews were already complete. No production settings, baseline
collector behavior or new export protocol is enabled.

### Next matched run: size-stratified Excel optimization

The first matched run included at most 19 vehicles per company.
It is not a meaningful sole benchmark for long category traversal.
The existing suite now has an explicit --optimized opt-in. Before
any new Saby operation it runs offline regressions and replays the
immutable first paired cohort (including the partial-category audit).
It retains the original v2 stamp and uses a separate durable
suite-single-visit-size-v1.stamp. An existing optimized stamp is
reused; neither the old nor the new cohort is automatically replayed.

The size-balanced planner reads at most twelve latest completed
regional checkpoints, one bounded payload at a time, via SQLite
readOnly/query_only. Prior completed export INNs and receipt hashes
are excluded globally before selection. Existing verified all-fleet
counts, validated partial category indices, or positive truck lower
bounds determine three positive strata: 1-19, 20-99, 100+ vehicles.
Unknown/review and zero-truck controls remain in the round-robin;
a zero truck count is not interpreted as zero total vehicles. The
fixed cohort must have 30 new legal entities, at least three
known-20+ controls, a small positive control and an unknown/review/
zero-truck control. A deterministic ranking chooses the available
region with the strongest positive-band diversity, then large and
medium coverage, before the service is stopped. No suitable source
means STOP, no new exports. The plan binds the prior size evidence
to each reference and includes aggregate availability. Both arms
use exactly that same plan, not selected successful export rows.
This deliberately tests different fleet sizes; it is not a random
nationally representative sample or a guarantee of 5x speed.
The independent pinned 187 baseline and strict existing quality
and timing gates are unchanged. No production rollout or paid
regional research is performed by this suite.

For the new size-stratified run only, per-company monotonic begin/end
events span the full search, verified export, durable receipt, parse
and same-card supplement or explicit deferred result. Inter-company
throttle, login and other outer wall time are excluded from those
diagnostic intervals, not from the unchanged strict wall-time gate.
The paired report independently reconstructs disjoint intervals and
aggregates work time, verified owners and contact losses by size band.
Relative preservation of previously verified baseline rows and shared
review outcomes are shown separately from strict quality acceptance;
joint review never becomes a verified company or an acceptance pass.
Old report/replay formats are unchanged. During auto selection only
the winning bounded plan and the current checkpoint's candidate
survive each iteration, rather than retaining all private plans.

The actual optimized-plan CLI is tested against completed and unfinished
SQLite checkpoints plus a durable preceding two-owner receipt history.
It must choose the suitable completed source, exclude prior owners,
preserve the database byte-for-byte, refuse overwriting an existing
plan and produce no plan for an unsuitable source. The launcher
revalidates the committed size plan before the production service stop.
A relative no-regression diagnostic also requires complete matched
per-owner timing coverage; absent baseline timings cannot turn it true.

### 2026-12-02 optimized matched run and independent category repair

The 30-company Tatarstan run 1796208943 at 7fe21bf completed both
arms: 1,389,219 ms vs 1,094,325 ms for pinned 187. Fresh phones
295 vs 24 and emails 354 vs 26, with one phone and two emails lost;
23 verified companies in both arms. No acceptance. Historical replay
confirmed 138 rows in five whole fleets and 181 rows in twelve other
complete categories. Four workbooks had 74 surplus vehicle rows in
total. No whole-fleet or category skip was realized live. A historical
match does not establish that the real live preview or post-navigation
fresh owner proof was available.

Version 3 independent category proof permits matching complete groups
even when another category has a count disagreement. It requires the
current independent all-category index, agreement of any positive
pre-Save total with that index (mandatory for discrepant workbooks),
exact original receipt/workbook/sidecar/owner, complete same-count
groups and their prior evidence controls. It preserves the current
full-preview disagreement veto. Changed prior aggregate controls
require corroboration of each selected category. Conflicting groups
must still be collected on the actual card; export-only groups are
not current inventory. The v2 validator remains available unchanged
for historical journals. A discrepant workbook still reports
export_total_conflict and cannot pass the unchanged strict gate.
Detailed proof diagnostics distinguish model/preview/prior/index
rejection from fresh scoped owner or proof timing failure.
The fresh-contact gap path no longer treats a historical CRM phone
or email as satisfying a missing freshly observed field. It allows
at most two additional scoped passive reads if the ordinary contact
collector still lacks that requested field. No second disclosure,
historical promotion, new visit or production setting change.

For the existing paired results only, add --detail to the replay
audit. It checks each independently eligible category against BOTH
complete historical card projections. It also reports counts by
publication date in surplus categories and checks whether a unique
whole-date newest prefix happens to match both independent model/year
digests. This is diagnostic only. It never authorizes filtering by
date, guessing which records are current, discarding surplus source
rows, making a new export or changing the old quality/time verdict.

### Correct original regional speed objective (2026-12-02)

The user's original reference was approximately seven hours for a
648-company regional database, recorded before PR171 (archive
Automation 24 pp146,148). Later discussion (pp193-195) estimated seven
hours including two passes and expressly warned about restarts.
Automation 25 pp325-326 established 5-10x relative to seven hours.
The user has now clarified the reference range as seven to eight
hours. The primary planning target is 84 minutes / 42 minutes for
648 companies; the eight-hour sensitivity is 96 / 48 minutes.
It is NOT five to ten times faster than the already revised 187
single-visit pilot.

The older archive audit (Automation 25 pp31,33-36,283-286) recorded
Tatarstan 648 planned owners, 1494 attempts, 475 verified owners;
12h32 of measured visits and 15h06 between the first Saby plan and
completion. That run spans multiple versions, restarts and incomplete
telemetry. Four later runs with durations of about 5-7h suffered
serious card_changed data loss. Neither is an equivalent, controlled
baseline. At pinned 187, src/pipeline.js still calculates
stage12_duration_ms after Stage13, so that legacy field is not
accepted as an independently measured Saby wall clock. Do not repair
historic time values by guessing or subtracting another overlapping
legacy counter.

Two complete matched 30-owner December 2 single-visit reports:
- Karelia stamp 1796203123: 918286 ms (187), 1304727 ms (Excel);
  22 verified each; phones 17->49, emails 14->18, two emails lost.
- Size-stratified Tatarstan stamp 1796208943: 1094325 ms (187),
  1389219 ms (Excel); 23 verified each; phones 24->295,
  emails 26->354, one phone and two emails lost.

Linear scaling to 648 is only arithmetic illustration. It does not
include the actual mix of first-time searches, repeated visits, IPs,
the full pass schedule, memory interruptions and production checkpoint
costs. The latest one-visit pilot must not be described as a completed
regional stage. The new SABY_EXPORT_REGIONAL_GOAL companion is emitted
by the paired benchmark and by read-only historical replay after
validation. It labels the original planning reference, reports
measured paired speed separately, and never claims the full-region
goal has been measured or met. It does not modify the old persisted
reports, receipt ledgers, quality gates, exit codes, or their strict
legacy relative-to-187 acceptance fields. The latter are historical
technical comparison criteria, not the user's regional target.

For a real regional measurement, require a fixed eligible owner roster
and documented workload/version, stage-specific elapsed wall time
through completion of all required passes, repeated visits and
checkpoint/delay/browser costs, explicit pause/restart accounting, and
independent no-loss quality checks (owner, company coverage with
phones, individual phone/email, year-specific finance and fleet).
Do not approve production or claim fivefold improvement from a sample
projection. Keep Excel as the principal experimental data source and
the separately preserved 187 card branch as fallback.

### True regional stage timing

The experimental branch fixes stage12_duration_ms in full, late-resume
and Saby-only paths: a monotonic timer stops at Stage12 return, before
post-Saby contacts and Stage13. stage12_duration_scope identifies this
invocation, not the entire history of a resumed job. Independent prepasses
inside Stage12 are included; the browser sweep has its own regionalTiming
clock. The scheduler records a frozen-plan digest, cumulative recorded
active time, segment count and component times in the durable cursor.
A checkpoint snapshot ends before its own write; the returned clock
includes final checkpoint, browser closure and reservation release.
Resumes mark unmeasured gaps; legacy cursors never acquire invented time.
Only an uninterrupted returned completed sweep can set full_elapsed_measured;
this is not completeness of individual fields or proof of the 648-company
goal. Repeated-visit counts and section masks distinguish targeted retries
from full reads. Existing retry budgets, pacing, identity checks and the
pinned 187 release/backup are unchanged.

### Durable pending receipt boundary

The serial inline adapter now returns SUBMITTED immediately after the
positively observed new pending history key, before the READY wait.
The scheduler durably records that exact key before polling or the
optional one passive read of already mounted same-card finance.
Readiness retains a bounded 45-second deadline, checks the same key
and owner, and refuses a disappeared, foreign or second pending
receipt. Download still requires a positively READY row and a durable
ready ticket. A lost proof stops the run, retaining the known key;
the existing resume guard does not authorize another Save or
automatic navigation for an outstanding receipt. Version 2 pending
finance proof records the durable submission boundary; old version
1 proofs remain readable. This is still a ONE-slot ordinary UI
session. It provides the safe durable boundary required for future
overlap; it does not yet permit navigation to another company or
concurrent native exports. The older serial mode is unchanged.

### Actual record handoff and contact retention

The validated pilot reports contact/model digests; a successful count
was not proof of CRM application. applySabyEnrichment previously
truncated verified Saby email evidence to ten addresses. The
experimental branch now retains all distinct accepted addresses and
carries them through later same-owner retries. Existing visible-cell
and comment limits remain; large lists are in the JSON evidence.

The isolated materializer reconstructs real source values from the
exact in-memory workbook and guarded same-visit card record only
after rebuilding the existing comparison and category proofs. It
checks contact/model digests against that accepted projection;
conflicting finance/fleet fields are not promoted, unconfirmed
workbook rows cannot become verified fleets, and the rounded banner
cannot become annual revenue. The CRM merge runs on a private row
copy with existing phone-owner claims from the selected cohort.
shadow_row_application counts evidence loss, visible-cell exclusions
and phone conflicts. No raw contacts are logged and no production
SQLite write is performed. This is diagnostic only: a real rollout
still requires whole-region phone-owner checks, durable application
and validated live evidence. The existing acceptance verdict and
pinned 187 branches remain unchanged.

### Offline regional architecture audit

The original objective is a complete regional Saby stage at 84/42
minutes for the reported seven-hour 648-company reference. A fixed
counterfactual replay compares card-only, all Excel and six routing
policies using only frozen pre-run phone/email coverage and trusted
known fleet size. It reports fresh phone coverage, new phone counts,
baseline losses, identity/finance/fleet issues and competing phone
claims in the selected sample. Work time is reported only if the
existing strictly validated disjoint per-owner intervals are present.
It cannot estimate mixed wall time or select a production policy.
The serial prepare+generation arithmetic is explicitly conditional
on the observed mean and excludes all other work; no extrapolation
is a demonstrated speedup.

The independent regional-readiness CLI reads at most twelve latest
completed region checkpoints one at a time (64 MiB payload cap),
using readOnly/query_only SQLite. It reports all three commercial
sheets, current missing sections, legal entity/IP scope, stored
attempt counts, exact legacy timing counters and shared visible phone
claims, without logging private contacts or models. A post-Stage13
snapshot is not the original frozen roster. Historical stage duration
without the new scope marker remains unreliable. The report never
retroactively infers continuous full-region wall time.

### Isolated two-page read-only lookahead (experimental, 2026-12-03)

The December 2 regional audit showed 3531 attempts for 1797 owners in
four problematic legacy sweeps. The measured search and identity
components dominate; serial report generation alone also exceeds the
original full-region time budget. Do not claim a fivefold improvement
from this optimization.

The new explicit --overlap-lookup mode in the isolated single-visit
runner leaves the actual export owner page and its exact pending
receipt in place. Only after the SUBMITTED ledger write completes may
one spare page in the same authenticated context run the ordinary
read-only resolver for the next frozen owner. There are never two
outstanding native exports, no guessed routes, additional profile,
private API, or increased concurrency of Save actions. The normal
configured lookup delay remains. The spare page never gets export
controls. On terminal receipt and completed same-visit repair,
reconcile old notifications on both pages, switch to the exact
prefetched page, recheck scoped owner/KPP and collect current passive
evidence before the usual reservation/selection. On failure retain
the original ledger and use existing review/stop rules. The
coordinator drains on exit; no automatic replay of an uncertain
submission. Existing 187 and serial mode are unchanged.

The run manifest explicitly records the overlap mode. Disjoint
per-owner timing cannot be inferred in overlapping runs, so historical
routing replay omits that estimate while aggregate wall and strict
matched quality checks remain applicable. Live validation is still
required for browser focus, cross-tab notification behavior, account
limits, RAM and elapsed improvement; no production enablement.

### Full-region phone ownership gate and one-command overlap acceptance

New pilot plans freeze a hash-only contact-claim index from all three
commercial sheets, including visible contacts and existing trusted Saby
contacts outside the selected cohort. Invalid or duplicate-INN rows are
distinct unresolved claimants. The isolated materializer's shadow merge
now checks all frozen regional claimants. The paired acceptance also
checks all fresh candidate owners simultaneously, so a phone claimed
by two new owners cannot win merely because one was visited first.
Uncontested does NOT establish independent ownership; conflicts remain
review, not automatically reassigned. The new gate disallows lost
uncontested baseline phones/first-phone coverage and increased
conflicting assignments. Historical plans without the index keep their
original comparison semantics. The overlap mode cannot produce valid
disjoint size timings; both the matched acceptance and routing audit
omit them, not invent timings.

Use the existing exclusive VPS suite with --overlap to run a fresh
fixed size-stratified cohort, the full offline regression suite and
the matched 187 baseline in one invocation. A separate immutable
marker prevents recycling the older completed cohort. Production
is restarted by the existing guarded wrapper. This test remains an
architecture capability and matched quality test, not a 648-owner
regional speed acceptance. Do not spend hundreds of exports before
proving the cross-tab ordinary UI is safe and actually faster.

### Historical navigation reuse without transferring company data

The new overlap planner also scans the already-read latest completed
regional checkpoints for historical exact INN/name, nine-digit KPP
and safe observed private card route. Only a consistent same-owner
route can become a candidate navigation hint; conflicting route IDs,
KPPs or names block the shortcut. No phone, email, finance or vehicle
value is imported from another regional study. Existing own navigation
hints are not overwritten. The historical verification timestamp is
preserved, and the live export resolver still proves the current
scoped owner and matching KPP. The immutable pilot records the
candidate-only hints separately from the original baseline rows.
This reuses existing bounded read-only planning, with no second
SQLite scan and no extra Saby request to discover the hint. The
aggregate preflight reports usable hints; it does not claim that a
historical route will still be live or that a full region is faster.

Resource and contact safeguards for the live overlap suite: two worker
pages may coexist with the existing short-lived public registered-name
verification tab (not two total browser pages). The isolated VPS unit
has a 1500 MiB memory and 512 MiB swap limit; before service stop the
ordinary queue guards remain mandatory, after stop the overlap
preflight checks at least 1 GiB available memory and 2 GiB free disk.
Before each speculative lookup require at least 512 MiB host available
RAM; otherwise skip only lookahead, not the next sequential company.
An OOM or uncertain export still stops and requires ledger
reconciliation; never automatically replay Save. For overlap
acceptance, allow the full existing owner-scoped contact disclosure
when the workbook requires cross-checking, not just the previously
visible fields. This is intended to address lost fresh baseline
contacts and must be measured, not presumed.

### Interrupted overlap run 1796277846 (December 3)

The actual 8da5f1a run stopped after 673160 ms: eight parsed
workbooks and five explicit company reviews, ninth submission for
1607000388 uncertain, sixteen untouched owners. The production service
was restored at fcc849f. Five prefetched cards were handed off with
zero recorded wait; three prefetches ended in company review. Across
the eight accepted workbooks prepare took 83148 ms and generation
73870 ms (19.627 s per export together); downloads 16835 ms and
same-visit repair 246507 ms. Six positive complete fleet observations
came from the card reader, none from a promoted XLSX index. The final
13 phones and 10 emails equal the workbook contact counts in this
partial run. No known prior Saby contacts lost in those eight;
a matched 187 baseline was never run. No full regional or quality
acceptance, and no evidence that simply exporting every company
meets the original 7-8 hour to 42-96 minute objective.

For the ninth owner the first hydrated history showed 20 READY
rows, one owner match and 19 overlapping old keys. The strict
pending-only receipt path then timed out. This is consistent with
generation finishing before the pending row was observed, not proof
of that request's exact key. Do not reclassify this old unknown-key
ticket or repeat Save. The original journal remains locked.

For future explicitly isolated overlap runs only, retain two stable
ordered settled history windows, persist the exact hashed baseline
under the reserved ticket BEFORE Save, and accept a fast READY only
with a positively new pending notice or exact-owner READY notice,
a unique new exact-owner first row, unchanged ordered old prefix
(at least three old keys), no pending or additional new rows, no
excluded key, and three successive matching READY observations with
a fresh card guard. Persist the proof before returning SUBMITTED;
the existing durable submitted/ready/download/workbook gates remain.
No unbaselined fast READY, unknown notice, same-name-only proof,
automatic repeat, or retroactive claim from the interrupted run.

The stopped-run audit has an explicit diagnostic-only path for one
last uncertain submission with no acknowledged key. It validates the
original plan, report, ledger, terminal evidence, and unknown owner's
pre-Save supplement without changing any artifact or permitting resume.
It may check an already-downloaded operator workbook against exact
reserved owner/KPP and selected sections, but does NOT associate it
with the historical receipt or accept it as an automated benchmark.
The ordinary completed-run gate still rejects the old unresolved
submission. New fast-ready sidecars are checked in journal replay;
an orphan, conflicting owner/key, or nonreproducible proof is rejected.

### No-new-export completion of the stopped overlap cohort

The operator provided an exact-INN/KPP workbook for the unresolved
owner; without the historical fresh receipt key it is independent
operator evidence only. Do not copy the workbook into Git, associate
it with the unknown ticket, or release the original receipt guard.
The new stopped-card-continuation mode validates the frozen original
journal and retains the eight parsed rows and five local reviews.
It reads only the unresolved owner and untouched suffix (17 owners)
through normal verified cards, with one next-owner lookup in a spare
page during the current section read. No export adapter, Save or
download is reachable. It uses exact historical navigation hints
only, rechecks actual page/INN/name/KPP at handoff, applies the
configured pacing and memory limits, and never retries a failed
speculative lookup. If the read-only continuation completes, it runs
the exact 187 baseline on the original 30 owners. Both profiles are
separate and the same frozen order is retained. The original hashes
must remain unchanged. The result is a mixed-route quality diagnostic
and a suffix-only elapsed comparison, not uninterrupted acceptance
or a measured regional speedup. It is intentionally impossible to
promote the unknown Save from this mode.

The original 648-company objective cannot be met by the previous
serial all-owner export path alone: the eight completed overlap
exports spent 157018 ms in prepare/generation, already 19.6 s per
export before reading sections or searching cards. Retain Excel for
selective future use where independent live evidence warrants it,
rather than require an export for every company. Use the same
operator wrapper and one --stopped-card-continuation=1796277846
invocation to exercise the optimized card route and compare the
existing mixed cohort without generating another workbook.

### 2026-12-03 completed stopped-cohort diagnostic: reject card lookahead

The VPS completed the preserved 30-owner diagnostic at e8f3577.
All 183 local export regressions passed. The original eight workbooks,
five review dispositions and unknown Save were preserved. No new
exports, production SQLite writes or OpenAI calls occurred.
Pinned 187: 1690257 ms. Mixed interrupted export + continuation:
1929433 ms (14.15% longer). The 17-owner serial baseline suffix was
1236716 ms; read-only lookahead was 1236566 ms. Both had 21 verified
owners overall. The mixed result added six uncontested phone pairs and
five emails without losing matched contacts, but gained no phone owner,
lost three annual revenues and one complete fleet. The phone owner QA
passed; overall quality and speed did not. The 2601-vehicle owner
(1644037241) consumed 657242 ms in the experimental card route and
627206 ms in 187. Neither completed it, and the parallel route lost the
415-row verified category available to 187. Do not promote either
lookahead route or run another identical benchmark.

The prior archive's bulk workbook experiment (Automation 25 pp335-346)
found shared contacts across unrelated organizations and only 106 of
359 valid-INN Karelia companies in the regional fleet-filtered file.
Bulk absence is not evidence of absent vehicles; these files cannot
replace owner checks or justify removing any regional row. No claim
about a 10,000 export quota or automatic partner-list modification.

Add a strictly opt-in selective serial scheduler. A freshly verified
same-owner passive total >=500, or a reconciled category >=250, routes
only a requested fleet to XLSX. Smaller and unknown fleets use the
same verified card and original section collector, without any export
reservation. The thresholds are conservative engineering defaults, not
an empirically optimized cutoff. Decisions and card-only observations
have explicit durable callbacks before the next owner. The serial
adapter can consume a quiet unsubmitted verified card exactly once.
No overlap, no snapshot/receipt recovery, no hidden endpoint, no change
to the existing pipeline defaults, and no new production integration.
The old unknown receipt remains unresolved; no new live selective run
is authorized by this change. A real large-fleet workbook and its
independent counts/model completeness must be checked before activation.

### Real 2601-row large-fleet sample: operator workbook, 2026-12-03

The supplied Tagras-Transservice workbook (INN 1644037241, KPP
164401001) has SHA-256 04567125a3cb6c2e9babde977eed8fad996fb18b7dd920a4d53de227f92058a5.
Exactly two visible sheets, 35 templates total, fleet template
dimension A1:K2 but 2601 actual vehicle records. Independent local
read-only inspection gives the same category counts as the 187 card:
415 passenger, 964 commercial, 541 trucks, 671 buses, 10 special.
Of these 2380 pass the existing model-label rules (533 trucks and 458
buses); 221 do not, including 210 buses with both make/model blank and
11 explicit unknown-model rows. 2600 valid production years. 168
nonblank VIN fields, no duplicates; no VIN values retained. Six
valid distinct-format phone rows and four emails; headcount is a range
and annual revenue is a rounded banner without a fiscal year.
A count match is NOT complete model coverage or phone ownership proof.

Three complete-model categories cover 1389 rows, so at most those
categories can be skipped, subject to prior model hash and actual
current category/owner proof. Trucks (541, eight missing models) and
buses (671, 213 missing) remain required. Do not silently use make as
an unknown model or declare full model inventory. The new synthetic
real-sized regression reproduces these counts without copying source
contact, vehicle or VIN values. Separate operator proof and historical
audit reuse the existing pure category candidate check without a
synthetic receipt. For either proven workbook-assisted path, permit
release of a reconciled expanded category under the original exact
header/count/route guard, preserving its separate evidence source;
prioritize the unresolved truck category without dropping any other
required category. Ordinary 187 card path is unchanged. No new export
or authorization to replay the existing unknown receipt.

The guarded VPS wrapper now has a single-company
--operator-large-fleet=RUN_STAMP INN SHA256 mode. Supply the original
manual XLSX at RUNROOT/operator-INN.xlsx. Before service stop it
validates the old unresolved journal unchanged, the completed
continuation manifest and both exact hashed card rows, the original
workbook SHA, strict workbook owner/selection, identical historical
category counts and the candidate skip plan. No skip candidates means
no service stop. Live uses one isolated ordinary authenticated card,
no Save or download (acceptDownloads false), retains the strict fresh
KPP/name/route guard and independently confirms the current category
index. If the proof is unavailable the diagnostic does not launch a
ten-minute fallback traversal. It repairs only the unresolved
categories with truck-first priority, compares against the already
saved 187 baseline (no rerun), records lost category/contact digests
and finance comparability, and restores production. Manual file
generation time is not measured; no claim of automated or regional
speedup and no relaxation of the unresolved receipt gate.

### Excel-first data model (not a card-model completeness requirement)

The previous partial-category repair is no longer the default desired
data path. The real user files have the same 35-template structure,
two visible sheets, stale A1:K2 fleet template dimensions and
owner-scoped About fields. The 2601-row file includes 2380 usable
model labels, 221 unknown models and 2600 production years; the
six-bus file has all six models. Preserve all records, separate make,
model, year and publication date, and do not invent labels for blank
model fields. Source-reported positive row counts and unknown-model
counts are separate from the legacy strictly verified model inventory.
A valid positive XLSX row inventory satisfies the all-category
collection task; the scheduler no longer reopens it just for blank
models. Existing strict verified statistics remain strict; reported
counts have separate statistics and visible export provenance. An
empty/hidden, duplicate-ID, truncated or contradictory workbook is
not proof of absent vehicles. An actual changed prior index or fresh
live count conflict can require targeted card fallback.

The direct importer verifies the expected INN/KPP/name and selected
sheets against real bytes. Automated files additionally require the
original parsed durable receipt and SHA. Operator-supplied files
remain independent evidence, never reconcile an unknown Save. Exact
employees and independently supported annual revenue are eligible;
rounded revenue without a year remains a candidate. Phone conflicts
use the existing CRM ownership guard. Previously known contacts and
other source data are carried under the same owner check. Preserve
the old card backup branch and strict card reader. No new VPS tests,
production deployment or new Saby exports in this change.

The regional scheduler now uses the new import record rather than the
old same-visit full-model acceptance for every successful receipt.
Every fleet-needed legal entity can use the serial native Excel path;
contact/finance-only owners and individual entrepreneurs stay on the
existing card route. A valid populated file with unknown models does
not schedule another vehicle read. Missing/contradictory requested
data may use the retained exact same card once. The existing unknown
receipt guard remains mandatory. All fresh records are staged in
private per-owner artifacts before applying them: a two-pass claim
index includes all existing and fresh regional phones, so conflicting
fresh numbers never win by traversal order. No raw VIN/GRZ is stored.
The full-region diagnostic is not enabled in production. Its new
receipt journal is deliberately fail-closed in the old pilot gate;
never bypass an unresolved old or new receipt by changing directory
names or creating another experimental profile.

### Full regional Excel-first execution path and real numeric model codes

Local inspection of the original two XLSX files (not a synthetic
browser export) exposed a further distinction: the six-bus Arslan
file contains four PAZ models and two explicitly populated numeric
model codes 222700 with no make. The old strict card-label validator
excluded the latter from model coverage. Excel-first preserves them
as source model codes with make unknown, not guessed model names.
The 2601-row sample still has 2380 usable source models. A staff
range is retained as a range; it never becomes a fabricated exact
employee count. The rounded revenue remains separate.

The new --workbook-region=REGION path uses the existing idle-queue,
exclusive account, service restoration and resource guard. It
freezes a saved completed regional result by exact payload SHA,
runs the whole remaining-work plan rather than a 30-company sample,
writes private per-owner records and generates the established CRM
XLSX plus full JSON. It neither writes production SQLite nor repeats
OpenAI or Stage13. The existing prior-receipt audit is mandatory
BEFORE service stop or browser login. A complete new journal is
validated separately; an unknown/incomplete receipt remains locked.
This is a remaining-gap sweep on a saved result, not a fresh matched
648-owner baseline. The 7-8h goal has not been measured. No additional
VPS or Saby request is needed to validate the file structure, and
the previously supplied manual workbook does not unlock the old
unacknowledged historical receipt.

An independent offline importer is now available for already saved
workbooks: scripts/saby-workbook-import.js. It requires the existing
commercial JSON and a SHA-bound manifest of local files; the CLI
derives the exact expected owner from existing stored verified Saby
evidence, not from filenames or the imported file. Validate all
files first, stage regional phone claims and then apply to a private
copy. Export the established CRM workbook layout and full JSON in a
new directory. No browser, Saby login, VPS service stop or historical
receipt correlation is needed. A library caller can instead supply
the independent owner proof from a validated historical journal.
The new mode retains original input and conflicting claims, and
cannot unlock an unknown submission. Real source-row validation
with the exact new inventory module: 2601/2380/2600 rows/models/years
for Tagras and 6/6/6 for Arslan. The local container decoded actual
XLSX cells using openpyxl because the project's Node xlsx dependency
was not installed there; the committed SheetJS integration regression
uses synthetic files with the actual schema and stale dimensions.

### Authorized retirement of the exact stopped Arslan experiment

The operator expressly authorized discontinuing the old trial on
2026-12-03, after the read-only continuation and provision of the
independent Arslan workbook. The original unknown receipt was never
acknowledged. The new narrowly scoped retirement policy pins the
actual manifest/report/ledger hashes, pilot SHA, run commit, unknown
INN, and SHA of the complete continuation report printed in the
operator's log. It validates all 47 saved card-row hashes as well as
all original terminal artifacts. It never writes, renames, or
reclassifies the old journal and does not add it to completed runs.
All nine owners for whom Save was reserved (eight parsed and Arslan
unknown) and every known old receipt key are excluded from future
new exports. Unsubmitted owners may be processed on a new regional
plan. The exception must be expressly enabled by the new regional
runner; ordinary pilot/resume paths continue to reject the unknown
ticket. This decision does not establish server-side completion
or an exact receipt key for the manual file. The ordinary exclusive
session, visible-notification guard, single new outstanding request,
and exact receipt-to-owner/file checks remain mandatory. No live
request is made by retirement itself.

The approved retired journal is now an input source for the new
regional runner. Restore raw model/year/publication rows and exact
finance candidates from the eight already parsed vehicle sidecars;
the old experiment intentionally saved only phone/email digests,
so those are NOT converted back to numbers or addresses. The two
original operator files (Arslan and Tagras) are independently parsed
against the exact prior owner proof, SHA-bound, and staged as manual
sources, never as the old unknown receipt. The planning copy uses
these inputs before scheduling remaining work; no duplicate Save is
permitted for either manual file or the nine old reserved owners.
All seed and live phone claims participate in a common final
whole-region ownership pass. Original input rows are unchanged
until that pass. The new journal stores exact seed hashes and
provenance separately from live receipt observations.

Regional preflight now binds both the original SQLite payload and
the entire archival/manual/navigation input proof across service
stop. The new runner reuses compatible exact historical navigation
hints from at most 12 completed checkpoints; it still verifies the
actual current card and never copies another region's facts. The
private source files are required only for relevant seed owners and
validated by their original SHA before the browser or service stop.
The plan prints a separate illustrative transfer-time budget from
the measured eight completed transfers (157018 ms prepare/generation
alone), not a regional speed claim. Sequential exports for hundreds
of owners can exceed the fivefold budget even before search, repair
and downloads; do not claim the target from an unmatched remaining
gap run. The ordinary card backup remains pinned at 187.

Excel-first does not mean creating an Excel file when the complete
strict model inventory is already mounted in the exact verified card.
For a fresh positive small count (<=50), inspect the existing
summary once, without clicking or waiting for the fleet drawer.
Only a complete validated inventory with identical independent
total and category counts skips Save. Missing, partial, unknown,
or mismatched summaries stay on the XLSX path. This avoids duplicate
fleet traversals and unnecessary report generation without claiming
that absent widgets imply zero. The same-card contact/finance
collector may supplement the already validated models. Durable
route sidecars distinguish these card-only owners from actual
receipt owners in the full-region report. The initial local-review
circuit is bounded at ten consecutive company-specific reviews for
this full regional plan, not three as in the small pilot.

### Stage12 asynchronous transport capability

The new two-slot transport extension does not reuse the failed concurrent card-lookahead benchmark. It serializes UI actions and permits one additional server-side generation only when the exact already acknowledged peer remains visible and the second card has no competing notification/history. Before the second Save it captures two stable ordered history reads from the peer page. After Save, a unique new first key, unchanged older ordered keys, known peer visibility, positive notice and three reads are required; a ready row must match its own owner. Foreign pending entries are never ignored. A busy peer UI is a pre-Save deferral, not permission to dismiss a pending toast. Existing serial callers retain their original semantics. Actual two-pending Saby behavior is not yet demonstrated; this capability alone is not a speed claim or a production rollout.

Stage12 now has a concrete bounded two-lane transport/record engine, with a durable account-scoped export journal and reusable parsed observations. It does not need the old diagnostic cohort or its logs to run. The ordinary UI actions remain serialized; server generation can overlap the next card preparation, a contact/finance-only task, and the previous file's local processing. A second outstanding generation is explicitly configured (SABY_STAGE12_EXPORT_MAX_PENDING=2); default remote capacity is one, with two UI lanes under the memory guard. A local synthetic download check precedes the first real Save in a session. An unresolved intent blocks further native exports across sweeps, while ordinary card collection remains possible. Receipt keys and source bytes are never guessed or replayed. The adapter can re-attest a prepared dialog before reserving after the peer finishes.

### Integration into the actual checkpointed Stage12

Enable the new code path with SABY_STAGE12_XLSX_PIPELINE_ENABLED=true (not enabled in the existing release). It runs inside runSabyContactFirst's normal full/retry phases, browser lease, cancellation, bounded section attempts, progress and per-company checkpoint writes. It is not a separate saved-region diagnostic. The cursor pins a sweep UUID before the browser opens. Each native receipt is durably journaled under the account, and a parsed observation can be reused after a memory pause without another Save. The default clean authenticated profile is separate from the existing card profile and retained across routine rotations; failed authentication switches to the ordinary card path. Both lanes use the normal UI, serialized actions and available-memory guard. A later competing regional phone claim retracts only a number appended provisionally by this sweep, retaining every raw source claim and original visible phone. Unknown models in a positive own workbook do not reopen the fleet task. Existing completed research, A/B/C, sections, export layout and paid stages remain unchanged. Two remote slots are available only with explicit SABY_STAGE12_EXPORT_MAX_PENDING=2 and the fresh peer-window proof. No live speed measurement or rollout is implied by these offline changes.

Ordinary pre-Save peer contention now drains the acknowledged export and retries only the unreserved preparation once, rather than automatically opening the long fleet traversal. A failed pre-reservation recheck also drains peers first. Each UI action is brought to the intended browser tab. A durable, hash-bound observation written before the parsed ledger transition is recovered locally after restart; unknown remote receipt outcomes remain blocked. Normal Stage12 stats distinguish actual acknowledged and parsed transfers, cached records, visible-card shortcuts, fallbacks and pre-Save deferrals; overlapped per-visit durations must not be added as wall time.

### Continuous production window

Stage12 now hands an entire bounded browser-session window (at most the existing recycle limit) to a rolling two-lane scheduler. It durably delivers and releases each finished result rather than holding all observations until a pair ends. In the default one-server-slot mode the spare page resolves the next owner without opening the export dialog, then reuses that verified card after the predecessor's exact receipt is downloaded and its history released. A prior contact/finance-only repair can overlap the next acknowledged generation; full fleet repair drains outstanding receipts first. Two-slot operation remains explicitly enabled and positively attested. A completed lane may release early only if the other exact peer is already visibly ready; otherwise it waits for the peer to drain. Settled ordered history evidence and excluded receipt keys are shared between the two adapters, not guessed on switching tabs. A pacing floor is enforced between actual new card lookups, not between cached records or after already elapsed work. A late observation of an exact ready receipt after local work does not extend the wait budget for a still-pending receipt. Existing per-company checkpointing, priorities and bounded attempts remain in force.

Historical navigation is now part of the production native sweep. A read-only SQLite connection projects only INN, exact legal name, KPP, verified route and historical verification time from at most twelve compatible completed studies (same region first). Oversized sources are skipped, the cache is bounded, and conflicting owner candidates block reuse. No old contact or fleet facts are loaded into the active row. Each reused route is freshly verified by the ordinary card resolver. Accepted hints are persisted in the existing checkpoint before browser acquisition; a missing or unavailable historical source leaves the normal exact-INN search intact.

Acknowledged production receipts interrupted by a cooperative pause or browser restart can now be recovered without a new Save. At session start, the store exposes only original tickets with an acknowledged exact receipt key; the adapter must reverify the owner and positively find that same ready receipt in visible history, and the original pre-submit supplement is required. Recovery can settle a prior sweep without mutating its research result. A successful durable parse restores the current sweep cache and unlocks native submissions only when every original unresolved intent is terminal. Unknown-key reservations, unavailable history, storage errors, and a stale account lock remain fail-closed. Each known receipt is tried at most once per stage invocation, and an unsafe recovery view is rotated away before ordinary card work.

The rolling spare-tab admission now uses the existing host/cgroup/heap memory measurement, and releases an unused spare renderer on pressure. A positively settled ordered history window can survive normal browser rotations within the same invocation only if it includes the latest acknowledged receipt; a stale window cannot replace it. Regional elapsed time remains a monotonic wall-clock measurement; overlapped per-visit components are marked non-additive and never subtracted from the wall clock to fabricate an unexplained-time metric.

### Regional run 2026-12-03: session recovery and search cost

The Ryazan production UI run processed 25 actual owners, imported 15/15 native XLSX files, and then disconnected Chromium at the first routine process rotation. Nine subsequent 2–10ms systemic reviews had no search at all. Native sessions now have a typed liveness boundary, including the local transfer preflight: an unusable browser is recovered as a session, not a sequence of company failures. The isolated profile is fresh for each browser process, with ordinary authentication and unchanged per-account receipt journal; no assumption is made that the profile was the sole cause of the disconnection. The exact stopped Ryazan child cursor is repaired on continuation only against the original job, full frozen-plan digest, tail keys, masks and counters; original SQLite source and positive observations are immutable. Atomic search-field discovery reduces repeated locator round trips while preserving exact-route, credential, ambiguity and fresh element checks. A recent same-context exact completed receipt may settle a matching READY toast on the peer tab without reopening history; pending or unmatched notifications use the original guarded reconciliation. The production historical route lookup is limited to two same-region completed snapshots; the cursor prevents repeated work on resume. No live speedup or uninterrupted rotation is claimed before the resumed full regional run.

### Regional Stage12 lookup/receipt overlap (2026-12-04)

The Ryazan production journal established that the old one-slot rolling window observed readiness only after the next lookup had returned. It also exposed starvation of a settled workbook during a stream of unsuccessful lookups. Individual card XLSX reports remain mandatory where required for fleet details; bulk company-list reports are not a substitute.

* `SABY_STAGE12_LOOKUP_OVERLAP=poll` (default): inspect the existing acknowledged receipt passively on its own page during the next read-only lookup. Stop/join that observer before ordinary serialized download. Any observer failure falls back to the existing exact-receipt checks. No extra Save, API call, changed receipt deadline, or increase in server slots.
* `off`: original serialized receipt polling (the starvation and early complete-record checkpoint fixes still apply).
* `transfer`: explicitly opt-in one-slot live-validation mode. Allow the exact download on the predecessor page while the next page performs only lookup/passive evidence. Both operations join before another Save, release, section collection, or cursor delivery. This mode requires successful real-browser regional acceptance; offline tests do not establish Saby/Chromium compatibility or speedup.
* A complete parsed record is checkpointed immediately, before history closure; incomplete records retain their durable exact-receipt observation, then receive the existing targeted same-card supplement. A failed next lookup cannot indefinitely defer a prior settled record. Release failure does not consume an already committed attempt twice.
* Two-server-slot mode remains unchanged and is not authorized by the one-slot overlap option.

Evaluate wall time per attempted AND verified company, actual ready observation latency, exact receipt uniqueness, phone coverage, fleet completeness, parse/review counts, and browser failures. Do not equate overlapping component durations with net runtime saved or claim a 5x improvement from offline tests. Do not interrupt an active production research job to deploy this change.

### Targeted supplements and completed receipt UI (2026-12-04)

Native workbook-first now derives separate phone, email, annual revenue and employee gap flags from the verified workbook plus existing row. The same-card/cached supplement receives the full production collection policy (including all vehicle categories) along with those exact remaining fields. A fully usable cached workbook requires no browser focus or new page. Typed failures before opening a card are reviewed once per visit, retaining the existing bounded retry pass rather than restarting the same resolver immediately.

The 08:19:41 Ryazan trace showed a durable parsed workbook, stable closed history and zero notifications immediately followed by INLINE_HISTORY. A delayed remount is a possible cause, not a proven site defect. The terminal receipt handoff now checks once after a 150ms wait and, only on the same route, permits at most one repeat of the existing strict notification/history reconciliation. Normal quiet handoffs incur no added wait; unknown or unsettled receipt errors still fail closed. No repeat Save is reachable. These changes do not treat unavailable Fleet as verified absence, do not remove the bounded retry pass, and preserve the original verified owner and all existing workbook data.

### Disabled Fleet: defer redundant first-pass traversal (2026-12-04)

In the resumed Ryazan journal through 09:22:01, 21 of 72 acknowledged individual exports had an explicitly disabled Fleet checkbox. Nineteen of those produced a parsed About-only workbook and a subsequent section_missing fleet outcome. This is measured redundant work on that sample, not a proof of absent vehicles. The first-pass-only policy now permits deferral of same-card fleet traversal when all of the following hold: exact owner/receipt and validated About-only selection, an empty hidden/missing Fleet sheet, contemporaneous pre-Save passive evidence with no positive navigation/index, and no existing Saby fleet or candidate facts. It retains missing transport, the existing independent retry, and all prior data. Rejected files, selected-but-empty visible sheets, contradictions, manual imports, and missing or stale evidence retain the original card fallback. The new reason is separately logged; opt out with SABY_STAGE12_DEFER_DISABLED_FLEET=false.

### Full Ryazan journal: stalled versioned details (2026-12-04)

The combined journal through 10:02:01 showed 25 valid initial visits and 156 new resumed visits; 9 invalid disconnected attempts had already been repaired. The last session from 09:34:41 had 24 finished visits and 40 measured search attempts, with repeated transient detail hydration failures. Across the resumed log 137 observed versioned-to-canonical transitions took 1–15 seconds; 15 terminal diagnostics were detail_hydration_wait. Multiple immediate second card searches recovered verified rows, so blanket suppression of systemic pre-card recovery is not safe for coverage. Company-level reviews remain distinct.

`SABY_STAGE12_DETAIL_RECOVERY_ENABLED=true` is an explicit live-acceptance option in native Excel only. At the original card deadline, only a still-pending positively selected same versioned route may authorize one ordinary browser navigation to its allowlisted canonical counterpart, with a 5s navigation cap and 12s additional verification window. The same initial gate requires two new consecutive scoped owner reads; the export still independently binds KPP. No guessed ID, API, persisted unverified URL, or relaxation of identity. Failure preserves the original card fallback. The old card-only collector is unchanged. This option is not a measured live speedup yet.

### Production restart incident: exact ready discarded at 15s (2026-12-04)

The actual resumed Ryazan log at 10:28:35 recorded recovery_history_open_requested at 13704ms, then recovery_history_state at 23287ms, visible_exports=20, exact_ready=true, pending=0. The old recovery loop expired before the second required read and emitted RECOVERY_RECEIPT_UNAVAILABLE. This was not proof that the report was absent. The account journal correctly forbade new Saves, but the regional scheduler incorrectly continued using ordinary card fallback for the remaining companies.

Recovery now has a separate bounded 60s history-read budget (capped by the configured receiptTimeout), still requires two consecutive exact ready observations, retains all known pending keys, and uses the existing exact download/owner/parser/durable receipt transition. No deletion, manual reclassification, new Save, or guessed key is permitted. If the account journal remains blocked after the existing unsafe-context rotation, the native regional stage pauses with xlsxBlocked=true rather than consuming ordinary-card visits. Per-company card fallback remains intact. The regression fixture reproduces the observed delayed first sample; it does not claim that a real Saby recovery has yet succeeded.

Already committed card-only visits from the incident are retained. The complete set of companies without their intended Excel observation must be audited against the durable cursor and receipt journal, not guessed from a partial log or indiscriminately reset.

### Full-cycle two-lane lookahead (2026-12-04)

The c29fcb6 Ryazan restart confirmed exact receipt recovery and first-party XLSX downloads. Passive readiness observation measured about 11 seconds from Save to ready; the old scheduler still completed the next lookup before download. This does NOT mean all of the 20-second ready-to-download interval is additive wall time, because lookup was already overlapping generation.

`SABY_STAGE12_LOOKUP_OVERLAP=cycle` (opt-in, one server slot only) uses two page-bound roles. Once the current owner is freshly verified, the spare lane can resolve the next distinct owner while the foreground lane performs the entire ordinary individual export cycle: menu selection, durable reservation, exact Save/receipt, readiness, download, parser, checkpoint, release and targeted supplementation. There is only one mutation-capable export cycle at a time. The background lane does not inspect or dismiss export notifications, reserve, submit or collect extra sections. The two operations always join before another cycle or rotation, including checkpoint exceptions. The prefetched row is cloned and eligibility/identity is checked again after the previous commit. No third tab, no API, no second server Save, and no reduced owner proof. The 512 MiB spare-memory guard remains. If the next task cannot be prefetched, the ordinary one-owner path handles it.

This mode targets overlap of entire cycles, not only the ~1-second transfer. Offline deterministic concurrency tests establish scheduling and failure handling, not actual browser timing or account compatibility. With one sequential lookup lane a ~25-second lookup remains a throughput floor; 5–10x is not established. Do not interrupt the live region to deploy an unaccepted scheduling mode.

### Full-cycle acceptance FAILED: 2026-12-04 Ryazan

Actual VPS trace, starting from 349/413: 15 committed visits in 822 seconds from section plan to final visit (54.8 s/visit versus the earlier poll sample 52.7). Twenty measured searches averaged 35.575 s (earlier poll 25.633). Seven speculative lookups, three positive joins; three successful parsed reports with two total exported vehicle rows. Three pre-Save preparation failures (one old-notification timeout, two menu/Playwright failures) and a systemic pre-Save lookup failure caused four fallback visits. A fourth Save for INN 6221003459 at 12:44:26 was followed by a new notification and history-open request, then PLAYWRIGHT_TIMEOUT before any new receipt key was acknowledged. The restarted browser could not recover it. The regional sweep correctly returned xlsxBlocked=true with 364 durable full visits, 49 first-pass owners left and 323 pending retry candidates. It did not silently finish in card-only mode. These samples do not establish the underlying browser/provider cause; full-cycle scheduling failed the production acceptance gate. The code no longer invokes the cycle scheduler in the native production path, including legacy cycle env settings. Standalone cycle scheduling tests are retained for diagnosis, not live endorsement.

The account ledger remains blocked if a Save may have happened but its receipt key is absent. The present incident differs from the earlier acknowledged-key recovery. The pre-click receipt-intent sidecar and any completed proof must be inspected as durable evidence. No receipt key may be invented from the journal, no ledger deletion, no guessed terminal transition, no duplicate Save. A configuration rollback alone does not clear an unknown submission. Read-only inspection must precede any incident-specific recovery procedure.
