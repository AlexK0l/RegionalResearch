// Pilot-only, pre-reservation reviews. No ambiguous post-Save operation
// may enter this set. Keep the original legal-name code for old manifests.
export const SABY_EXPORT_DEFERRED_REASON="card_legal_name_unverified";
const local=new Set([SABY_EXPORT_DEFERRED_REASON,"search_ambiguous",
  "search_confirmed_empty","search_no_unique_result","search_zero_unconfirmed",
  "card_render_timeout","card_changed","export_owner_unverified"]);
export const isSabyExportDeferredReason=reason=>local.has(reason);
export function validSabyExportDeferredReview(r){
  return Boolean(r&&Object.keys(r).length===2&&/^\d{10}$/.test(r.inn||"")&&isSabyExportDeferredReason(r.reason));
}
