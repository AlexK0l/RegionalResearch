// Pilot-only, pre-reservation company-local legal name review. No
// identity relaxation, no new export or transfer, no systemic skip.
export const SABY_EXPORT_DEFERRED_REASON="card_legal_name_unverified";
export function validSabyExportDeferredReview(r){
  return r&&Object.keys(r).length===2&&/^\d{10}$/.test(r.inn||"")&&r.reason===SABY_EXPORT_DEFERRED_REASON;
}
