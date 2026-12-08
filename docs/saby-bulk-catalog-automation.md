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
