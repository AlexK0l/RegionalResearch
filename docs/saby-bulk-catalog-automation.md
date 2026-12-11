# Autonomous regional Saby company-list acquisition
Base 1a69c3b, new isolated development branch. Preserve the existing
individual XLSX and fallback card workflows. Do not deploy or enable
this branch on the VPS yet.

The official supported UI is documented at
https://saby.ru/help/partner/unloading and https://saby.ru/help/partner/search.
Use the normal authenticated Companies catalog, filter, selection, then
standard Excel. No private RPC, no invented multi-INN search, no changes
to favorites, no license or quota bypass. The user reports that the
approximately 70k regional companies can be exported in parts, but
the current account UI and exact scope/count/selection semantics still
need live proof. Do not presume that 10k is a renewable quota.

The new acquisition module plans bounded, high-yield observed partitions
and ties the ordinary Excel action to two actual selection attestations.
It durably reserves each request before the export action, persists
the original workbook and timestamp, verifies its hash and exact row
count using the existing strict standard workbook parser, then imports
the source atomically using the existing registry. An interrupted or
ambiguous export is not reissued; a downloaded verified file can be
imported without another export. Estimated membership never becomes
an absence claim, a fleet completion, or an identity proof.

The module is NOT yet connected to Stage12. The adapter must be built
from real catalog UI observations. The one-time read-only catalog probe
uses a fresh authorized profile and emits bounded, sanitized control
shapes, not page data. It attempts only unique known filter/selection
controls, never selects the entire list or clicks Excel. It performs no
registry/checkpoint writes or paid OpenAI calls. Run only on an idle VPS.
Do not start a second research during the probe.

Next: bind actual selectors and exact region/filter/selection evidence,
prove one native general-list export of a bounded target-rich partition,
then run read-only gap projection on the existing Ryazan child. Integrate
acquisition into the existing exclusive Saby browser lifecycle, with
source freshness, real provider limits and disk reserve; measure whole
regional elapsed time and field coverage. No bulk-negative fleet
inference and no weakening of legal identity checks.

## Follow-up safeguards and observed interface

Original operator screenshots in the archived conversation 30, pages
152 and 155, show the exact region field placeholder "Введите область
или город", the chip "Рязанская обл", category/OKVED field, Find action
and five fleet checkboxes. They do not prove current DOM selectors.
The expanded probe follows those visible controls in an isolated profile
and records region-search and filter-panel structure, without export,
filter saving or account modifications. An account-wide pending
reservation now prevents a changed batch or new research ID from
reissuing an uncertain catalog export. Only the exact validated workbook
can clear it; an unresolved reservation remains a hard stop for new
bulk orders, without blocking ordinary verified card collection.

## Live observation and bounded native acquisition pilot, 8 December
The previous live probe exited 0 in 39.609 s: region chip
Рязанская обл, 77,160 matches, exact FilterView__icon and
toggleOperationsPanel controls. Neither panel contents were captured.
A fresh profile restored the regional filter; account-side search
preferences may survive profile isolation. The pilot never pins or
resets filters, but ordinary search can change remembered preferences.

The new UI module waits for actual panel state in all first-party
frames, supports the Wasaby custom placeholder wrapper, and checks
the exact selection count. The first target partition is the saved
Ryazan region plus OKVED 49.41 (road freight); this is a bounded trial,
not an optimal regional partition plan. The program refuses to order
unless the region, category, matched count (2–2,000), and full selection
are verified. No private endpoints or unchecked first 10,000 rows.

The staged pilot can import one validated standard workbook into the
existing registry; the original workbook and acquisition ledger are
retained under data. It reads the Ryazan child checkpoint for before/
after gap projection and does not change it, production HEAD or
service configuration. Pending/uncertain orders block further bulk
orders, and rerunning a completed pilot does not issue another order.
No production Stage12 integration or acceleration claim yet.

## Consolidated browser regression gate
The second live pilot passed all ten existing unit tests but exited at
FILTER_PANEL before export. The actual log contains the precise
FilterPanelPopup, FilterPanel__filterButton, region lookup and
ActivitiesChooseLookup selectors. The former union of text and title
matches treated nested Wasaby button markup as distinct controls.
Use the exact observed popup selectors and a single logical clickable
ancestor. Independent siblings still fail closed.

The browser fixture job uses Chromium with all requests intercepted
locally. It reproduces nested controls, selection proof, download,
strict XLSX parsing, durable import and no duplicate on resume,
including the restored filter case. Selection and download UI in the
fixture are synthetic, not an assertion of live Saby behavior. No
provider credentials or quota are used. This job is a separate gate
from the ordinary unit tests. Do not deploy Stage12 or ask for another
one-control VPS probe on the basis of a unit-test pass.

## Automatic preflight in the actual Stage12 lifecycle
The prior full browser fixture failed in CI during the download path;
normal Windows/Linux regressions passed. The fixture now uses a real
browser Blob attachment with the standard workbook bytes, rather than
assuming a routed download behaves like an ordinary fetch.

The consolidated implementation separates filter observation, selected
batch attestation, and acquisition. For an ordinary region it first
observes the whole-region count. If too large, it ranks candidate
activity filters from actual outstanding CRM rows (explicit codes,
registered prior list observations or conservative text scheduling
hints). Only an exact current count can enter the bounded plan.
Default per-sweep limit 10,000 rows, three exports, at least 12
potential target companies per candidate; these are conservative
local limits, not claims about the provider quota. Unknown targets
remain in the ordinary card plan. No fleet negatives are inferred.

SABY_CATALOG_AUTO_ENABLED is OFF by default and is excluded from
pinned owner acceptance and smoke runs. The new preflight runs in a
temporary tab inside the existing admitted browser context, before the
individual receipt engine opens card lanes. It only changes a baseline
it can independently restore (no filters or one region filter).
If restoration cannot be proven, fail the preflight rather than let
the card collector misinterpret a filtered empty search. The existing
bulk replay path applies only accepted identity-bound general fields
and handles competing phone claims; prior attempt keys are unchanged.
Known original sources are replayed from the persistent ledger after
registry recovery, fresh exact filter/count sources skip re-ordering,
and unresolved orders retain the account-wide guard.

The automatic flow is an implementation candidate, NOT live certified.
General region picker suggestions, category labels, selection and
download controls still require real UI acceptance. Browser fixtures
reconstruct known markup and synthetic downstream actions. They cannot
certify provider behavior, field coverage, or the 5–10x runtime goal.

## Full-scenario verification and crash-safe account restoration
The integrated revision passed all four real-browser fixture tests
and the ordinary Linux suite. Windows exposed a test cleanup bug:
the fixture tried deleting an open SQLite file. The consolidated
revision closes the registry handle before cleanup.

Catalog acquisition uses only frames belonging to its temporary tab;
it does not search for an export action in another card tab. A durable
account restore record is written before any applied filter changes.
After completion or error, the original baseline is restored and
confirmed after a new catalog navigation before clearing the guard.
If a process is killed, the next individual Stage12 session first
restores the saved original filter, including when acquisition is
subsequently disabled. No card visits start on unconfirmed restoration.

The preflight is lazy: no catalog tab for fully reused or pending
orders that can be handled locally. A soft 180-second default budget
prevents starting more batches after that budget (one acknowledged
download and verified restoration may still finish after it). Actual
whole-region elapsed time includes this work. The native receipt and
fallback card code remains unchanged when auto acquisition is disabled.

The regression suite also exercises the actual checkpoint integration:
a real temporary registry receives source rows before the first
individual lane, accepted contacts and staff are replayed, and vehicle
work and existing cursor semantics remain independent.

## Single real regional acceptance boundary
The 9129288 revision passed the three independent CI jobs: Linux,
Windows and full Chromium fixtures. The subsequent acceptance
revision additionally holds the already-existing individual export
account lock during any new catalog acquisition. If individual native
receipts are unresolved or the lock is held, no new bulk order starts.

scripts/regionalresearch-saby-catalog-acceptance.sh stages the exact
revision without replacing production. It uses the actual stopped
Ryazan child (413 full / 50 retry attempts), derives the outstanding
work from the same masks and rules as production, runs the integrated
automatic planner, downloads/imports only verified native batches,
then compares the real before/after registry/gap metrics. The child
payload hash and updated_at are checked, and the original catalog
filter must be restored. No manual filter choice, individual card
visits, checkpoint updates or OpenAI calls. New additive registry
sources and their acquisition/receipt ledgers are retained. The
10k row budget is an operator-authorized conservative cap, not a
claim that the provider permits 10k repeatedly.

A successful native import demonstrates the real acquisition path.
The observed avoided visits/sections, not just imported row counts,
determine its actual value. The separate 5–10x elapsed-time goal
requires a later full workload measurement; do not infer it from
this preflight or synthetic tests.

The final acceptance instrumentation emits sanitized UI diagnostics
only when SABY_CATALOG_AUTO_DIAGNOSTICS=true (the standalone real
acceptance enables it). Normal production skips these full DOM scans.
The real-data planner uses the same in-memory phone reconciliation as
the read-only audit; it verifies the exact outstanding visit count.

A separate real-Chromium fixture now models a remembered account
filter across reloads: it switches regions, downloads/imports a real
standard workbook into temporary SQLite, verifies the original region
after restoration, then recovers an interrupted filter mutation even
with the automatic feature disabled. Provider actions remain synthetic.

## Live acceptance 8 December, second failure and catalog lifecycle correction

The a9c7019 live acceptance passed 16 local tests but did not order a
workbook. The catalog was visible (77,167 matches), registry counts
and the Ryazan payload were unchanged, and there was no pending
filter restore. Its generic CATALOG_FAILED catch discarded the
underlying exception, so the exact failure cannot be established
from that log alone. The code needlessly opened a new cold page
after authentication and waited for DOMContentLoaded.

The catalog now uses commit plus atomic semantic readiness, like
the existing card search. A ready authorized catalog page is reused
in the exclusive Stage12 session before the individual engine;
otherwise a dedicated foreground page is opened. Restore requires
a different document timestamp on reload and stable verified filter
state. It never clicks through a known nonempty search query. All
provider operations now emit bounded timing and typed, sanitized
failure codes instead of an opaque catch-all. The filter panel,
header and selection diagnostics are retained for real acceptance.

The cross-region Chromium test now deliberately holds a deferred
script open across navigation, reproducing a useful mounted catalog
whose DOMContentLoaded never fires. Both borrowed and dedicated
page flows exercise the full workbook import, durable original
filter recovery, exact selected count, and no second order.
This is a simulated failure mechanism, not proof that the original
provider exception was a navigation timeout. No live Saby success
or performance result is claimed until native import is observed.

## Live 8 December: taxonomy, not catalog navigation
The ad2d1a1 VPS run passed 17 local tests, reused the authenticated
catalog (77,167 matches), verified/restored the baseline, but rejected
all five category lookups. No workbook was ordered and no registry or
checkpoint was modified. In the first and fourth rejected lookups the
actual floating .contractor-ActivitiesChooseLookup__suggestBox held
two data-qa=item rows. The previous predicate incorrectly required
an official OKVED description or code-first layout. The sanitized log
did not record their captions, so the precise real captions remain
unconfirmed.

The new adapter reads the actual logical rows from that activity
suggestion popup, handles an explicit code before/after the name,
and admits relevant commercial taxonomy names as *sampling hints*.
It records the exact selected provider caption, refuses conflicting
codes and duplicate captions, and requires the actual selected chip
and matched/selected count to remain exact before export. Short
two-digit queries fall back to relevant name queries. The planner
carries the proven provider label into re-observation, reserves time
for a useful batch, and does not report five rejected partitions as a
successful completed acquisition. Diagnostics report only bounded
taxonomy captions, query codes and failure stages.

Selection supports a directly displayed select-all command, the
selected-count dropdown, and an initial ephemeral mark in the real
observed checkbox column if needed. No export starts until the exact
matched count is selected. Native export reservations, workbook
validation, identity checks and filter restoration remain mandatory.
These UI variants are tested with synthetic Chromium fixtures; real
Saby success still requires the live integrated acceptance.

The provider's public manual distinguishes categories from OKVED
and documents filtered list export and remembered export templates.
The provider's actual account-wide quota is not established by that
manual. The conservative 10,000-row cap is kept for memory and
scope safety; this is not a claim that the account cannot export
the entire region.

## Live 8 December: admitted 4,292 freight companies, blocked restore
The 4fbef14 run proved real provider taxonomy selection: query 49.41
returned "Перевозки грузовые" and "Перевозки, логистика, таможня".
The exact first category and Ryazan filter returned 4,292 matches.
The subsequent 01 lookup unnecessarily reset the entire filter and
failed to reselect the region, as did rollback. The log shows a
selectable regions-RegionItem__name plus a nonselectable
breadcrumbs_item with the same region caption. The broad former
option selector conflated them. No export was sent; the original
checkpoint and registry are unchanged. The durable restore guard
remains pending and must be reconciled, not removed manually.

Region selection is now scoped to actual suggestion-popup region
names, excluding breadcrumbs and child regions with different names.
Same-region category switching and baseline restoration remove only
the exact selected category if available, verify the unchanged region,
and fall back to a checked full reset when needed. The complete
remembered filter is confirmed after a fresh document before clearing
the restore guard. Existing strict evidence, account locks and
selected count gates are unchanged.

The runtime now takes useful observed partitions in descending
potential-target count order and acquires them immediately while the
verified filter remains mounted. Optional later lookup failures
cannot erase the earlier import. There is no second lookup to
recreate the already observed filter. The planner still respects the
10,000-row cap and per-sweep batch limit, with no inferred coverage
or negative fleet evidence. A failed or uncertain export does not
permit a subsequent order. This changes scheduling preference from
global estimated density ranking to first useful high-target group.

Chromium fixtures now reproduce the duplicate breadcrumb and
selectable region markup from the real log, verify category-only
switching, recover the actual pending-filter scenario, complete a
native-shaped Excel download and SQLite import, and prove that the
original filter returns and no duplicate order is sent. The
provider's live selection/download controls are still unverified.

## Live 9 December: restored original catalog, verified 4,289 freight companies

The 0bedce6 live acceptance passed 20 tests. Disk space initially
prevented admission (742 MiB free, 97% used); apt package cache
cleanup allowed the same guarded run. It restored the previous
region-only catalog and cleared the pending restore marker. The
automatic freight filter then returned 4,289 companies. The first
ordinary row was successfully marked, but no export was ordered:
the real count link is a Wasaby span with
data-qa=controls-operations__simpleMultiSelector inside
controls-operationsPanelV, and the header mark is
controls-CheckboxMarker with class controls-MultiSelector__checkbox.
Neither has the generic role/button attributes previously required.
The export action itself is data-qa=export, data-name=export.
Restoration passed after the failed selection; no database or
checkpoint changes occurred.

The consolidated selection state machine now recognizes the observed
operations-panel controls, handles direct all marking or a count
link's popup and the header checkbox, and admits only the exact
complete filtered selected count. A count-bearing "mark all" caption
must match the filtered total. A checked checkbox with a partial
count is insufficient. Standard Excel and the provider's documented
XLS filename variant are accepted only as downloaded bytes; the
existing strict OOXML parser still verifies the actual content,
columns, identities and complete row count before import.

The new Chromium fixtures reproduce the observed div/span markup,
initial single mark, direct marking, counted menu and header
variants, full standard workbook import, and rejection of a partial
checked list. No provider quotas or account changes are used by
these fixtures. The real provider selection and download remain
unproven until an accepted native workbook is imported.

The acceptance launcher now prints the actual disk and memory gate,
and, if needed, cleans only the regenerable apt package cache before
rechecking the same thresholds. It does not lower disk/memory
requirements, remove database files or backups, or install a release.
The VPS root filesystem remains capacity-constrained and should be
expanded or safely maintained independently of Saby tuning.

## 11 December: direct operator workflow supersedes the experimental planner

The live 9 December journal confirms the exact selection dropdown
opened, but the prior generic adapter failed to identify its option
and then tried to click the obscured header checkbox. No export or
checkpoint update occurred. The account operator explicitly described
the correct sequence: Companies, region, mark one company, selected
count, All, Export, Excel template, wait for the workbook.

The production acquisition path now uses sabyRegionalCatalogUi.js.
The former category planner is no longer used. One normal regional
order, exact original workbook and SQLite source, no speculative
category filters, no repeated same-region order or guessed quota.
The local 100,000-row cap is a resource bound, not an assertion about
Saby's limit. If the provider marks fewer than the filtered total, the
exact selected count and actual file must agree; the source is partial,
never coverage proof. A fresh partial source does not trigger a repeat
order. A file with an unexplained count mismatch remains unresolved.

For a native workbook exceeding 10,000 rows, the original immutable
source digest is retained and the existing Python openpyxl read-only
runtime streams rows to a single SQLite transaction. Existing identity,
column, duplicate, count and disk-reserve checks remain. No entire
large workbook is converted to a JavaScript cell graph. Large-file
failures retain the original download for local replay. A prior
download and the account restore guard take precedence over new orders.

The individual workbook path tries the first exact-INN, exact-name
catalog candidate before the general scanner. The existing card
owner / KPP verification and fallback remain in force. The
card-only collector and previous branch remain available.

This is a new implementation candidate, not a claim of live success.
Provider UI, actual maximum selection and large regional file contents
still require one genuine native acceptance; no rate or fleet-completion
claim is made from the simulated tests.

The acceptance gate now includes a native-sized 77,193-row synthetic
standard workbook and real SQLite import in a separate Node process
limited to 256 MiB V8 heap. It verifies source count, row count,
idempotent restart and atomic rollback. Browser coverage includes
the actual Wasaby popup shape, bare "Все", no header click,
both numeric and "all" selection counts, and direct or delayed
Excel download. The Python dependency is checked before a large
native order. These tests contain no real company data.

### Live 11 December: exact selection menu

The 0f8faee VPS run found 77,211 companies in the region, marked
one and opened its count menu. The actual four captions are
"Отметить все", "Снять", "Инвертировать", "Отобрать отмеченные".
The previous direct adapter incorrectly expected only "Все".
The live markup confirms the exact clickable menu row is
data-qa=item, data-name=menu, inside Controls/menu:Popup.
It did not order a workbook, and the original filter and research
were restored unchanged. The new adapter selects the unique actual
menu row with the observed full caption (also accepting bare "Все").
Standard Excel captions are matched within the same menu, without
creating a template or clicking other actions. The fixtures now
reproduce the actual nested row and all four captions, plus
ambiguous-row rejection and standard Excel name variants. The
provider's export/download response has not yet been observed.

### Real 11 December operator capture and workbook

The manual regional export confirms the complete normal sequence:
"Отметить все", toolbar "Отмечено все", export item, exact "Excel",
then the LongOperations-Notifier header "Выгрузка в Excel - Компании"
and automatic file download. No separate template selection or
download-ready button appeared in the captured workflow. The direct
adapter uses the exact Excel row, no speculative save clicks, and
waits for the actual download event for up to six minutes.

The private supplied workbook contains exactly 77,211 data rows in
one visible "Таблица" sheet with the expected 21 columns, 54,918
distinct nonempty INNs, 97 rows without INN, and 12,978 legal-entity
rows without valid KPP. There are also repeated INN/KPP combinations
with different raw records, including branch names and addresses.
Rejecting the entire workbook on such ordinary catalog records
was incorrect. The raw workbook is retained unchanged; regional
imports index validated distinct observations, keep differing rows
separate (the existing strict owner resolver still rejects conflicts),
and count identity exclusions instead of accepting them as evidence.
Excluded records still contribute competing phone claims; an unknown
owner blocks the phone rather than acquiring a fabricated INN.
The source row_count is the physical workbook count, with accepted
and excluded counts stored atomically in regional_import_stats.
The old strict parser and importSource behavior for earlier sources
remain unchanged. No private workbook or company rows are committed.

### 11 December: individual search separated from regional export

The actual operator-supplied rendered company-list HTML confirms the
remembered "Рязанская обл" filter, its FilterView__iconReset control
with nested title "Сбросить", the uniquely scoped search input,
contractorMain-listBrowser__listTemplate, exact empty caption
"Не найдено ни одной записи" and hint-Template-Markup__link "любом".
The controls-LoadingIndicator class is also a normal mounted wrapper;
it is not by itself proof of ongoing list loading.

The native individual search now explicitly removes the regional
catalog filter before submitting each new INN, opens the first
exclusive exact-INN nonbranch candidate without treating the list
title plus locality as legal-name proof, and follows the exact
active-only empty result's any-status link once. Card owner and KPP
checks remain intact, including explicit target KPP when present.
No activity cessation or absence is inferred solely from missing rows.
The user showed that the head-company tab on a branch card retains
the branch title; this does not prove a distinct export owner and
must not bypass the existing identity gate. A real head-office
result should be sought nationally first.

The read-only native probe covers the eight completed failed lookups
from the 11 December retry, using exact CRM names from the immutable
checkpoint. It does not order an Excel, import data, or consume an
attempt. It reports name/KPP mismatch and real list state; unresolved
identity cases remain reviews. This candidate is not yet a deployed
or live-certified individual-search release.

#### Live probe correction: two remembered filter chips and real source names

The first individual acceptance (da70e94) did not submit ANY of eight
INNs: all eight attempts stopped at FILTER_RESET_CONTROL with two
visible filter chips. The original fixture had a single always-visible
reset cross; the account's cloud reset is hover-dependent. Reuse the
previously live-accepted full panel "Сбросить" / "Найти" sequence, and
verify the settled catalog has zero chips before proceeding. The fixture
has two chips and a hidden cloud cross, and also checks the exact panel
reset caption. The direct search requires current exact query text even
on cold navigation; the scoped permanent-empty proof is disabled for
this path until an all-status source is positively established.

The earlier log also establishes a real data discrepancy:
the saved target name for 6219009206 is ООО «Карьер», whereas the
operator's actual Saby screenshot is ООО «Дороги 62». This is not a
legal-form normalization issue. A same-INN navigation may diagnose it,
but existing independent name/owner proof is mandatory before collection.
No automatic CRM renaming or branch-to-parent contact transfer is added.

The new native probe stops immediately after a shared preflight error,
reports safe control diagnostics once, and exits nonzero if the known
ceased-company lookup is not verified, the documented name-conflict
case is not examined, fewer than all eight cases are attempted, or a
systemic search failure occurs. Review cases alone do not prove a
successful probe. The previous shell's four skipped local Chromium
tests are no longer presented as acceptance; actual browser regression
tests run in the CI Chromium job.

#### Standalone individual lookup

The dcacf4b live run successfully reset the catalog (10,822,185
records), then rejected the normal one remaining FilterView__block.
The actual post-reset block is controls-FilterView__text_state_enabled
without a named/titled cloud field. Only actual applied filters are
now restrictions; the native browser fixture retains that default
block. The earlier real authenticated log also records both
contractorMain-listBrowser__cellMain and its dedicated
contractor-common-Templates__mainCell_Inn child. Use those exact
rendered controls for navigation, rather than broad geometric
search heuristics.

The new sabyIndividualLookup.js is the ordinary sequential native
legal-entity lookup, separate from the previous legacy resolver.
It verifies the national scope, enters one INN, follows the explicit
active-only status link if needed, selects an exact dedicated INN
cell, opens the card and verifies its own title, INN and KPP.
A stable real card with a name conflict, incompatible KPP, branch
scope or cessation is a distinct company review, not a systemic
browser failure. A Saby cessation label is not an official EGRUL
proof and does not erase the CRM row. Only a genuinely independently
verified registered alias may bridge a name difference. The existing
durable report owner binder and receipt pipeline remain unchanged.

The isolated VPS acceptance examines all eight known failures and,
if they are classified without technical failure, selects up to
three pending active controls with a genuine fleet gap and no
existing ticket in the current sweep. It permits at most one
native report through the production receipt/account guard, and
applies a verified result only to the separate registry. It leaves
the latest regional checkpoint byte-identical. Card-only and
unresolved report outcomes cannot certify the native export route.
No browser run or production deployment is claimed by this commit.

The normal status-expansion action can introduce a status chip.
A stable exact-INN positive result remains navigable after that
one observed action; a newly reintroduced regional filter does
not. The acceptance command explicitly opts into at most one
native report. If the selected control's visible data already
satisfy its fleet gap, it may examine another already-pending
control (no duplicate Excel order). The individual acceptance
still fails overall if any required diagnostic or the guarded
native Excel/registry path remains unverified.

#### 243053b live failure and scope-independent positive navigation

All four CI jobs passed (26 browser fixtures), but the native probe
again submitted no INN. The account's one remaining block did not
match the synthetic default shape. A filter-dependent preflight is
the wrong invariant for positive identity search. A visible
authenticated list and its own dedicated search input now authorize
ordinary exact-INN search. A positively observed own INN cell can
be opened under any remembered search scope; only the full scoped
card proof authorizes data collection or a report. A current-query
active-only empty link can be followed regardless of existing filters.
A normal filter reset is attempted only for absent/branch-only
results and never requires a zero-chip result. Unknown or filtered
absence is not permanent negative evidence. The same unknown scope
is not reset repeatedly within a browser session. Logs distinguish
catalog readiness, query submission, result observation, status
action, optional scope widening, card opening and own requisites.
The native acceptance retains the existing one-report guard,
immutable regional checkpoint and separate registry import.
Three new browser fixtures explicitly forbid a filter preflight
even if the one default block cannot be classified, the filter
view is missing, or the inactive search has an unrecognized scope.
These fixtures do not certify the live service.

#### Native 62c7221 result and integrated production acceptance

The 62c7221 VPS log now shows two verified owners out of eight, three
actual card-name conflicts, one ambiguous same-INN list, and two
unresolved queries with 40 visible foreign/unchanged rows. The
additional positive control 6211008747 opened and bound its exact
owner in 11.716 seconds. No native report was ordered. The isolated
acceptance created its Excel session only AFTER the control detail
had opened. sabyProfileSessionReady's catalog readiness proof cannot
be established from an arbitrary detail; the session emitted
exports_enabled=false and the test aborted. This is a test-lifecycle
defect, not evidence that the Saby export button is broken, and the
ledger guard must not be bypassed.

The integrated acceptance now executes the actual production path:
read-only audit of all outstanding registry work, authenticated
catalog startup, exclusive receipt store and transfer preflight,
one bounded real pending owner through collectWindow, durable
ticket/parse validation, standard record application and separate
registry save. It logs the actual guard reason, distinguishing
authentication, account lock, unresolved receipts and transfer
readiness. At most one newly reserved native ticket is allowed,
and no further UI work follows an uncertain receipt. The verified
control from the real log is prioritized if it is still pending.
Only after a positive native report are the unresolved lookup
cases and the inactive-status discrepancy re-examined. Previously
verified and actual legal-name-conflict cases are not replayed.
A missing cessation label is explicitly unknown, not evidence of
active status. A first exact-INN result is navigation even with
multiple candidates; the existing own-card/KPP/legal-name gate
still controls every data transfer. The two unresolved result
queries use the existing bounded silent-dispatch recovery and
transport observer, not repeated speculative filter resets.
Nothing automatically corrects the CRM's name, merges branch
contacts, drops a lead, or changes the checkpoint.

#### 692700b live result: complete dialog inventory and real pending work

The actual 11 Dec acceptance initialized authentication, the
account ledger (211 known receipts, zero outstanding) and both
download probes correctly. The selected company 6211008747 had
no observed fleet index, and its actual export dialog contained
17+19 controls with Fleet positively disabled. All 36 control
states were decoded, but the historical 16+19 count rejected
the dialog. No reservation or Save was made. This is not a
reason to hardcode 36 instead of 35.

The visible UI reader now proves that every control, marker,
wrapper and native/ARIA state belongs to exactly one recognized
section or master, that the two actual groups and one master
are unique, and that all checkboxes have a decoded state. A
bounded variable number of fully enumerated sections is allowed.
Every unrequested section must remain unchecked and every actual
selection is reverified before reservation and Save. Two stable
snapshots establish readiness. Unknown or unaccounted controls
fail closed. An unsupported pre-Save layout may use the existing
verified reset/card route, never replay a Save. For fleet-only
work, a disabled Fleet checkbox cannot justify an About-only
order and does not prove a zero fleet.

The real pending workload was 225 visits (84 searches, 167 fleet
sections), with 0 additional visits avoided by bulk replay. The
registry now resolves navigation using independently verified
historical card observations separately from bulk field resolution.
Conflicting bulk records still block field import. A new read-only
head-owner projection calculates the actual upper-bound savings
if uniquely matching native main-office KPP candidates receive
independent verification. The projection uses a clone only,
requires exact names and a consistent validated OGRN, excludes
branch codes and conflicting identity, and never modifies a
checkpoint or imports candidate KPP. This is not proven savings.

The integrated acceptance now selects actual pending tasks with
their original per-section cursor budgets; it prefers positive
fleet history and excludes the specifically observed disabled-
fleet control. It does not repeat the fixed eight-case suite.
It retains a single newly reserved report limit and exact
receipt/owner/registry validation, and reports About-only and
fleet reports separately. It does not certify full-region speed
or repair the already documented identity conflicts.
