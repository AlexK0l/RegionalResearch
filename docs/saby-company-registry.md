# Persistent Saby company registry — offline foundation

Base: 53745b4, keep the current owner retry and its receipt ledger unchanged.
Separate local SQLite file data/saby_companies.sqlite. Account key is a hash
of the configured Saby login. No Saby credentials, workbooks, contact lists,
or SQLite data are committed to Git. Existing .gitignore excludes the database.

## Source boundaries

The supplied standard exports have a single sheet "Таблица" and 21 columns.
The 4,107-company file is the operator's five-category positive filter;
the three-company example is a general list. Neither contains a verified
private detail URL, fleet counts, or an accounting year. Some reported
headcounts/revenues are negative; retain raw values but don't use them as
confirmed nonnegative fields. Contacts are comma-separated; preserve the
full source cell even beyond CRM display limits.

Every import is append-only, atomic, scoped by account, deduplicated by the
actual workbook hash (checkpoint projections by source ID and hash). A
different scope cannot silently relabel the same workbook. No inference
of no fleet from missing list membership, missing rows, disabled widgets
or an empty file. Positive filter membership is not verified inventory.
Historical zero is not a permanent skip rule. Exact name, INN, KPP and
available OGRN conflicts block reuse; different private card IDs block
navigation. Registry-level competing phone claims and regional visible
phone claims are excluded from the dry-run candidate counts.

## Offline commands (Node 22, existing dependencies)

Use from the application directory, under its normal service user and
local env configuration. No browser or OpenAI calls are made.

    node --env-file=.env scripts/saby-company-registry.mjs import-bulk --file /path/to/companies.xlsx --region "Рязанская область" --scope fleet_any
    node --env-file=.env scripts/saby-company-registry.mjs bootstrap-checkpoints
    node --env-file=.env scripts/saby-company-registry.mjs audit-checkpoint --id 1a561994-dcd0-40d8-b3fa-4e64f688b3ff
    node --env-file=.env scripts/saby-company-registry.mjs status

For a general regional selection use scope all, not fleet_any. Optional
--observed-at is the actual export time, not the import time. Unknown
date remains unknown. Do not infer export freshness from upload time.

Bootstrap accepts only historically trusted Saby-scoped evidence with
a validated existing route, not every unverified CRM contact or guessed
INN. It reports skipped oversized/changed checkpoints and ambiguous
duplicate owners. Existing full and resumable snapshots stay untouched.

## Promotion gate

The first release is intentionally an offline foundation: import real
bulk lists and old verified checkpoints, inspect candidate gap coverage
and exact navigation reuse. It does NOT write mass contacts/finance into
CRM automatically or reduce existing fleet work. Test with actual VPS
checkpoint and both user workbooks before enabling live writes. Keep
the currently running retry version isolated. Future integration must
persist verified route observations at company boundaries, import exact
parsed receipts using existing hash/owner checks, reconcile all phone
claims (including later live claims), and use bulk data only where the
source/identity/field freshness policy is satisfied. No mass-only fleet
completion. The current tariff cap and UI bulk export automation remain
unverified.

## Receipt and live navigation integration

Additional command: node --env-file=.env scripts/saby-company-registry.mjs bootstrap-receipts.
This reads only the existing account's immutable native receipt snapshots,
verifies parsed observation hashes via the current production store, and
projects the already accepted workbook-first record. Nonparsed tickets
can supply an existing verified navigation hint, never a successful report.
Run only while the account is idle. No receipt or checkpoint is modified.

Identical detailed payloads are content-addressed, including fleet arrays;
ordinary indexed resolution reads compact field projections rather than
deserializing historical inventories. Full provenance remains addressable
by source ID and payload hash. Checkpoint source update time never becomes
the underlying Saby verification timestamp.

After offline acceptance, SABY_COMPANY_REGISTRY_ENABLED=true enables
navigation hints and durable per-company registry observations. It is
false by default. Existing Saby guard still freshly verifies the owner.
The regular regional checkpoint is saved before the optional registry
write. No mass contacts or finance are injected into CRM, and no fleet
or contact tasks are skipped by the registry in this version. Optional
--expected-count and --expected-sha256 bind imports to an independently
known actual source. The old owner retry can continue without any of
these changes.

The source files were independently inspected: 3 and 4,107 rows, one
visible sheet, all 21 columns, no formulas, valid INN/OGRN checksums.
The actual file hashes are not included here; pin them on the operator's
import command. Raw source bytes stay outside Git. The production parser
is exercised by offline XLSX fixtures, but the live VPS checkpoint and
actual user workbook import still require the local operator dry-run.

Each source transaction checks free disk space before new payloads are
allocated, reserving 512 MiB plus a conservative estimate for this
transaction. Previously imported sources stay valid on a later failure.
The coverage audit checks regional visible phones AND trusted Saby
phone claims, in addition to account-wide registry claims.

## Cross-research original receipt replay

An additional opt-in, SABY_COMPANY_REGISTRY_RECEIPT_MAX_AGE_DAYS (integer
1..90, disabled by default), permits a new research row with an unresolved
fleet gap and no existing Saby record to reuse a recent positive automated
workbook. A 30-day window is a proposed conservative operational setting,
not a provider guarantee of current vehicle ownership. The original owner
verification timestamp and original file hash stay unchanged. Both the
registry's indexed source and the actual native ledger/immutable parsed
observation must agree. Distinct eligible file hashes, incompatible
owners, age expiration, missing local files or integrity failures retain
the ordinary live workflow. Bulk membership alone never closes fleet.
Missing fields are filled only from the actual original validated report;
registry-wide phone conflicts are excluded from accepted evidence. Existing
regional claim reconciliation can still retract newly applied numbers if
a later conflicting claim appears. No attempt is charged or new Save sent.
Same-sweep replay remains first; pinned owner acceptance passes exclude
this new behavior. The caller still uses the normal account recovery guard
before starting any new exports. This optimization requires explicit
runtime enablement and has not been measured on the production VPS.

An independent newer accepted whole/partial fleet observation also prevents
historical workbook replay. A newer reference to the same workbook is
compatible only after verifying its original hash; the native owner route
must match both the registry source and the selected current navigation hint.

## Bulk field application and exact outstanding-work audit

SABY_COMPANY_REGISTRY_BULK_ENABLED=true (default false) permits filling
only missing telephone, email and employee count from a validated exact
company-list source. A legal entity must have an independently known KPP
(row or previously verified private card); a unique INN-only list hit is
insufficient. Conflicting headcounts stay open. Undated revenue is never
promoted to the confirmed accounting-year field. No bulk observation is
promoted to verified live-card evidence or fleet completion.

Dated list observations have a configurable 1..90 day validity window,
SABY_COMPANY_REGISTRY_BULK_MAX_AGE_DAYS (default 30). For the two original
files whose source time was not supplied, the operator can explicitly
pin the actual original workbook digests using
SABY_COMPANY_REGISTRY_UNDATED_BULK_SHA256 (comma-separated SHA256 values).
No import timestamp is substituted for source freshness. Unpinned
undated lists remain candidate evidence only. Keep an explicit expiry/
replacement policy for such pinned sources.

The separate saby_registry_bulk provenance records the source IDs,
original file hashes, exact identity and only those fields that were
added. The ordinary phone-claim ledger recognizes these additions,
retracts only provenance-backed additions when competing regional or
registry claims appear, and preserves original cell contents. Live
verified conflicting KPP records cannot silently merge into the
previous bulk owner. The pinned original owner-acceptance run does not
use this new bulk mode. After local native replay, new bulk fields update
the existing gap planner without consuming a visit or section attempt.

Use audit-optimization --id <checkpoint UUID> with the proposed runtime
registry/bulk configuration to measure the exact current outstanding
full-card phase before/after. It distinguishes already-known routes,
additional route hints, contact/finance/fleet masks and actual removable
visits. This CLI clones the result, does not alter either SQLite DB,
does not start Chromium, and does not make paid requests. It does not
estimate future-region receipt reuse from the current in-progress cursor.
A newly planned sweep with no remaining gaps after successful local
replay skips browser acquisition altogether; resumed sweeps retain the
existing native receipt-recovery guard.

The separately labelled owner acceptance phase registry_retry applies the
new registry policy to the exact pinned original source/sweep retry. It
retains isolated browser/one pending receipt/no paid continuation settings
and leaves the normal poll mode for unrelated research. It must not be
reported as the original unmodified retry benchmark.

The source pin for undated bulk lists also requires a concrete UTC expiry
SABY_COMPANY_REGISTRY_UNDATED_BULK_VALID_UNTIL. Expiration disables further
application; it never replaces the missing original observation date.
The initial user-provided files can be approved for a limited operational
window. Ordinary future poll-mode researches can use bulk fields and
cross-research receipt replay for new cursors without changing scheduling.
Owner-mode same-sweep receipt replay writes its newly accepted source to
the registry after the durable regional checkpoint. A verified card that
establishes a previously unknown KPP can fill remaining bulk gaps at its
normal commit boundary, not by opening another card.
