# Stage12 redesign — 2026-12-04

Status: development branch only. The deployed regional sweep is NOT a speed-test harness.

## Evidence and bounds

The actual poll sample processed 60 visits at 52.7 s/visit; measured search averaged 25.6 s. The cycle sample processed 15 visits at 54.8 s/visit; measured search rose to ~35.6 s and three of four orders succeeded before an unknown-key Save blocked the account. Simulated concurrency correctness did not establish browser compatibility. No more cycle/transfer experiments in the active Ryazan job.

The original target, 648 companies in 7–8 h improved by 5–10x, implies 7.8–8.9 or 3.9–4.4 seconds/company end-to-end. One sequential search lane at 25.6 s has a theoretical ceiling of ~141 search completions/h, before exports. The observed roughly 11 s Save-to-ready is not a pure server latency measurement, but even this order path is longer than the 5x target. The target therefore cannot be promised by rearranging waits within the measured one-slot design.

## Replacement architecture

1. Local data plane: verified receipt and observation keyed by exact owner; local import independent of browser, gap calculation on current row, no unnecessary second Save. Existing receipts and checkpoint data are retained. The currently missing local-import reconciliation across prior committed cursor entries is still to be implemented; this is not accomplished by the new scheduler alone.
2. Identity resolver: keep exact INN/name/KPP proof. Determine whether the actually rendered result exposes a unique ordinary safe detail link. If proven, keep a catalog mounted and open the observed route in the detail worker, with fresh scoped owner checks. Do not invent URLs, inspect private RPC, or assume this link exists. If unavailable, keep the existing guarded click and measure the actual resolver cost. Persist accepted route hints for subsequent jobs, not data ownership proof.
3. Export transaction: one foreground UI actor initially, no competing clicks or speculative reads, durable intent and exact receipt, separate transfer and parsing. New `owner` scheduler on this isolated branch implements this control flow and leaves systemic/uncertain operations unprocessed. Company-level reviews remain distinct. A confirmed parsed observation is retained even if cleanup fails. Existing production receipt guards remain mandatory.
4. Supplement only actual gaps. Do not turn missing/disabled fleet into a verified zero. Uncertain infrastructure state is not a company visit. Use targeted, bounded repairs rather than scanning all fields again.
5. For actual scale, measure permitted outstanding individual exports and independent worker resources separately. No assumption of multiple logins, additional licenses, or permission to exceed provider limits. Keep one slot until compatibility and authorization are established. No mass list export, no replacement of individual Excel, no OpenAI requests for Saby.

## Acceptance

Use a distinct controlled cohort, no duplicate Save on previously acknowledged/uncertain receipts. Compare elapsed wall-clock time, first pass AND repeat work, actual acknowledged and parsed individual reports, strict identity failures, source rows/model completeness, contact/finance coverage, all retries, checkpoint overhead, CPU/memory and global blocks. Zero silent card-only runs and zero new Saves on unknown receipts are hard requirements. Do not claim acceleration from a reduced timer, a larger attempted counter or offline tests. Do not promote the rebuild to the active VPS without measured benefit and preserved data quality. The unresolved 6221003459 incident must be reconciled independently before another live order.

## First implementation

`src/sabyStage12OwnerWindow.js` separates foreground transaction stages and records per-operation timing. It uses existing callbacks and receipt store, no new browser pages. `SABY_STAGE12_LOOKUP_OVERLAP=owner` explicitly selects it on this branch, forces one server slot and one UI lane. Added deterministic failure/commit tests and the existing actual XLSX-byte fixture under the new scheduler. This is the initial control-plane replacement, not a measured acceleration or finished data-plane redesign.

## Independent local replay implemented

The current sweep's atomic ledger is now readable without a browser or account-lock mutation. Only parsed, immutable, hash-checked automated observations qualify. Before browser admission and after recovery, the owner engine applies previously unapplied files via the existing workbook-first parser/record contract and regional phone-claim reconciliation. Exact matching INN, name, KPP and compatible private route are mandatory; different stored workbook hashes/owner conflicts are not overwritten. Newer independent financial evidence and card timestamps remain intact. Eight-file bounded local checkpoints are replayable by file hash. These operations do not alter any attempted key, full-card mask or retry budget, and expose a separate local-import count. They can salvage data even when a different receipt prevents new Saves. Once the same report is applied, a later retry can go directly to actual remaining field collection rather than reconstructing/reapplying that workbook. No mass export or repeat Save. Other production modes remain unchanged.

This is local reconciliation for the current sweep, not permission to copy arbitrary historical data from other sweeps. An unknown submission is still blocked, and an unresolved file/owner conflict is not silently resolved.

## Catalog / detail separation implemented, capability-gated

The development owner engine has an additional OFF-by-default option, `SABY_STAGE12_CATALOG_LINK_RESOLVER_ENABLED=true`. It may retain one inert authenticated catalog page while using one foreground detail/export page, with strictly sequential browser operations. It does not use a second export lane or run an independent action during an outstanding receipt. The 512 MiB spare-memory guard remains.

Only a real visible anchor at the original selected result's click point can supply the ordinary first-party detail URL. Two fresh observations of the same selected exact result, matching name, stable exact-query UI, idle observed traffic and same document are required. The actual destination must pass the existing strict detail gate and independent KPP binding. The catalog retains only a one-use mounted-query hint, not identity facts. No guessed link, private API, hidden app state, or unverified card is accepted. If the result has no safe anchor or its destination cannot be verified, the catalog is retired for that session and the original guarded search remains available. A no-anchor result may complete the ordinary click once, then reopen its positively verified route on the detail page without repeating the search.

This route is an alternative to repeated list and versioned-detail hydration, NOT established to be available on the live Saby UI. The test verifies explicit URL and fresh owner boundaries, not Saby's actual link availability or throughput. Measure capability hits, warm reuse, full owner-step wall time and failures separately. Do not enable this on the live region before resolving its existing unknown receipt.

## Receipt transaction recovery implemented

The serial receipt predicates are separated from the UI adapter. An actual post-click recognized notification is durably recorded before opening history. A positively selected pending key is also durably recorded before returning it to the separate ledger acknowledgement. The original fast-ready three-window proof remains unchanged. On startup, a single outstanding unknown-key reservation across the entire account may recover a lost acknowledgement ONLY from a validated complete persisted proof, with the original pre-click baseline, exact ticket/owner and a globally unused key. Invalid, missing, concurrent or competing proof remains blocked.

If the process stopped after a recognized post-click notification but before observing the key, a new exclusive read-only recovery can establish the same single prepend using three fresh exact-owner READY history windows, the original settled baseline and that durable notice. Any competing novel key or old pending row fails closed. The new proof is fsynced and validated before the ledger can become READY and the original exact transfer/parser can run. No new Save. This requires evidence actually written before the failure; the December 4 cycle incident predates the durable-notice change. Do not infer the missing notice/key from its log or fabricate a sidecar to unblock it.

This work addresses failure isolation and resumability, not the speed target. The current live incident still needs its actual durable sidecars inspected.

## Compact account navigation registry implemented

The owner rebuild reads only the validated native account ledger files, once before browser admission. A reserved ticket's independently verified INN/name/KPP/card route becomes a navigation observation, not a completed export or factual import. For the selected regional owners, all ledger observations are reconciled by the existing strict historical hint policy; conflicting KPPs, card IDs, names or explicit target KPP block reuse. Existing local hints are not overwritten. If any account source exceeds the bounded scan or fails validation, the projection is discarded rather than applying a partial index. No workbook observation, large regional SQLite payload, phone, financial or vehicle data is loaded for this registry.

For the owner rebuild this replaces the previous checkpoint-history scan (the Ryazan trace spent ~81 s finding one usable route in 12 sources). Other production modes remain unchanged. Actual benefit depends on repeated owners: an INN never previously verified still needs normal discovery. The new catalog resolver is a separate capability-gated path for such owners.

## Durable owner-task deferral implemented

The owner scheduler now returns an explicit unconsumed deferred task on a transient transaction failure, rather than spending a company visit or ending the entire queue at the first pre-Save error. The regional collector durably records its operation and count, closes the context, and places that owner behind fresh work in the next safe context. Phone priority still applies within each recovery cohort. The account-wide receipt guard is evaluated before any new work, so an unknown Save still blocks every later Save until exact recovery.

Each owner/phase gets at most two such transient deferrals per invocation; a configured consecutive-error limit also prevents one browser rotation per owner during a service outage. Held tasks remain pending in the same pass, not completed or silently skipped. A later invocation may recover them with their original per-section visit budget intact. Parsed and already committed partial records remain available. No raw browser error or private page text enters the cursor.

## Scope-limited real acceptance after the recovered Ryazan incident

The recovered 2026-12-04 exact report for INN 6221003459 reached `parsed` with 70 exported rows, no new Save, and the original source checkpoint still at 364/413 full attempts. The stable incident recovery files are retained in the rebuild branch. The candidate does not change the default poll mode. A scoped Saby-only acceptance matches one explicit original source-job ID and sweep ID (including cooperative memory resume), uses owner mode with one export slot and the capability-gated catalog probe, and disables optional GIRBO and Stage13 AI for that run. It preserves the full frozen plan and original attempt ledger, applies existing parsed observations locally, and stops at the first-pass boundary rather than consuming the retry pass. A paused child checkpoint is durable and can be continued via the normal UI. No temporary replacement of the regional data or artificial repeat export is required.

The acceptance assesses the remaining real workload, which is not the same cohort as the earlier poll sample; comparisons are descriptive, not a paired performance proof. No promotion or promised acceleration before a real measured result. The acceptance selector rejects a mismatched phase/sweep instead of silently starting a new sweep.
