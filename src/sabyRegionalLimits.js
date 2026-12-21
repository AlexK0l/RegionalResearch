// Capacity of the local streaming reader. A larger regional order
// requires explicit opt-in. The ordinary list and default budgets stay put.
export const SABY_REGION_DEFAULT_ROWS=100000;
export const SABY_REGION_LOCAL_MAX_ROWS=300000;
export const regionalBytes=rows=>(rows>SABY_REGION_DEFAULT_ROWS?128:64)*1024*1024;
