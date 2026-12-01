// Fixed minimal native-export policy. No other sections are requested or read.
export const SABY_EXPORT_SHEETS=Object.freeze(["О компании","Автопарк компании"]);
export const SABY_EXPORT_REQUEST=Object.freeze({format:"xlsx",sections:SABY_EXPORT_SHEETS});

export function matchesSabyExportRequest(value){
  return value?.format==="xlsx"&&Array.isArray(value.sections)&&
    value.sections.length===SABY_EXPORT_SHEETS.length&&
    new Set(value.sections).size===SABY_EXPORT_SHEETS.length&&
    SABY_EXPORT_SHEETS.every(name=>value.sections.includes(name));
}

// Actual selection may omit Fleet ONLY with a positively observed disabled
// checkbox. The fixed request above remains the desired scope, not the
// per-company selected set. Missing/hidden/unchecked alone is not proof.
export function normalizeSabyExportSelection(value){
  if(matchesSabyExportRequest(value)&&value.fleet_unavailable===undefined)
    return structuredClone(SABY_EXPORT_REQUEST);
  if(value?.format==="xlsx"&&value.fleet_unavailable===true&&
    Array.isArray(value.sections)&&value.sections.length===1&&value.sections[0]===SABY_EXPORT_SHEETS[0])
    return {format:"xlsx",sections:[SABY_EXPORT_SHEETS[0]],fleet_unavailable:true};
  return null;
}
export function sameSabyExportSelection(a,b){
  const x=normalizeSabyExportSelection(a),y=normalizeSabyExportSelection(b);
  return x!==null&&y!==null&&JSON.stringify(x)===JSON.stringify(y);
}
