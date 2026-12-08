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
