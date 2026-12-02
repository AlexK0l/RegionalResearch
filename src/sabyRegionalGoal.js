// The original project objective is a COMPLETE regional Saby stage,
// not a fivefold improvement over the already revised 187 card reader.
// This is an explicitly user-reported planning reference, not a
// measured matched baseline. Keep the existing immutable pilot
// comparisons and their historical strict acceptance fields intact.
const COMPANIES=648;
const HOUR_MS=3600000;
const ORIGINAL_MS=7*HOUR_MS;
const UPPER_MS=8*HOUR_MS;
const round2=n=>Math.round(n*100)/100;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const count=n=>Number.isSafeInteger(n)&&n>=0;
const reference=()=>({
  source:"user_reported_regional_reference",
  reference_kind:"planning_estimate_not_matched_measurement",
  companies:COMPANIES,
  original_ms:ORIGINAL_MS,
  sensitivity_upper_ms:UPPER_MS,
  source_pages:["Automation 24 p146,148,193-195","Automation 25 p325-326"],
  original_mean_ms_per_company:round2(ORIGINAL_MS/COMPANIES),
  goals:[5,10].map(factor=>({factor,original_target_ms:ORIGINAL_MS/factor,
    sensitivity_upper_target_ms:UPPER_MS/factor,
    original_target_ms_per_company:round2(ORIGINAL_MS/factor/COMPANIES),
    sensitivity_upper_target_ms_per_company:round2(UPPER_MS/factor/COMPANIES)}))
});
function projection(wall,n){
  const estimated=wall*COMPANIES/n;
  return {measured_pilot_wall_ms:wall,mean_ms_per_planned_company:round2(wall/n),
    linear_projection_ms_for_648:Math.round(estimated),
    illustrative_ratio_to_7h:round2(ORIGINAL_MS/estimated),
    illustrative_ratio_to_8h:round2(UPPER_MS/estimated)};
}
export function describeSabyRegionalGoal(report){
  // Call only AFTER recomputing/validating the matched comparison.
  // Never claim measured regional performance even for a fast pilot.
  const ref=reference();
  const complete=report?.complete===true&&positive(report.companies)&&
    positive(report.baseline_ms)&&positive(report.candidate_ms);
  const scope={version:1,scope:"original_regional_goal_diagnostic",
    reference:ref,full_region_measured:false,full_region_goal_met:null,
    projection_is_not_forecast:true,old_matched_report_unchanged:true,
    sample_complete:complete};
  if(!complete)return {...scope,sample:null};
  const b=report.baseline,c=report.candidate;
  const coverage=b&&c&&[b,c].every(x=>count(x.verified)&&x.verified<=report.companies&&
    count(x.phones)&&count(x.emails));
  return {...scope,sample:{
    companies:report.companies,scope:report.scope??"matched_pilot",
    baseline:projection(report.baseline_ms,report.companies),
    candidate:projection(report.candidate_ms,report.companies),
    measured_relative_ratio_to_187:round2(report.baseline_ms/report.candidate_ms),
    quality_pass:report.quality_pass===true,
    legacy_relative_5x_met:report.target_5x_met===true,
    legacy_matched_acceptance_pass:report.acceptance_pass===true,
    coverage:coverage?{baseline_verified:b.verified,candidate_verified:c.verified,
      baseline_phones:b.phones,candidate_phones:c.phones,baseline_emails:b.emails,candidate_emails:c.emails,
      lost_phones:count(report.lost_phones)?report.lost_phones:null,
      lost_emails:count(report.lost_emails)?report.lost_emails:null,
      baseline_fresh_phone_companies:count(report.baseline_fresh_phone_companies)?report.baseline_fresh_phone_companies:null,
      candidate_fresh_phone_companies:count(report.candidate_fresh_phone_companies)?report.candidate_fresh_phone_companies:null}:null
  }};
}
