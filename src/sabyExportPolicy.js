// Fixed minimal native-export policy. No other sections are requested or read.
export const SABY_EXPORT_SHEETS=Object.freeze(["О компании","Автопарк компании"]);
export const SABY_EXPORT_REQUEST=Object.freeze({format:"xlsx",sections:SABY_EXPORT_SHEETS});

export function matchesSabyExportRequest(value){
  return value?.format==="xlsx"&&Array.isArray(value.sections)&&
    value.sections.length===SABY_EXPORT_SHEETS.length&&
    new Set(value.sections).size===SABY_EXPORT_SHEETS.length&&
    SABY_EXPORT_SHEETS.every(name=>value.sections.includes(name));
}
