// Saby Profile, company lists, https://saby.ru/help/partner/unloading/
// This is the highest published single-export limit. An account's own
// tariff, remaining quota and configured local budget can be smaller.
export const SABY_LIST_EXPORT_MAX_ROWS=100000;
export function checkSabyListExportSize(count,emit){
  if(!Number.isSafeInteger(count)||count<=0)throw Error("SABY_DIRECT_CATALOG_INVALID_COUNT");
  if(count<=SABY_LIST_EXPORT_MAX_ROWS)return;
  const code="SABY_DIRECT_CATALOG_PROVIDER_ROW_LIMIT";
  emit?.({stage:"catalog_export_refused",code,requested:count,provider_limit:SABY_LIST_EXPORT_MAX_ROWS});
  throw Error(code);
}

// Keep the local capacity independent for historical reservations, import
// and recovery. It must never authorize a new export of this size.
export const SABY_REGION_DEFAULT_ROWS=100000;
export const SABY_REGION_LOCAL_MAX_ROWS=300000;
export const regionalBytes=rows=>(rows>SABY_REGION_DEFAULT_ROWS?128:64)*1024*1024;
