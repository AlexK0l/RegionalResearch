// Durable observation of actual retry decisions; never a scheduling
// input or a replacement for factual coverage. Old cursors have no
// measured suppressions and are explicitly marked incomplete.
const keys=["contacts","trucks","visit"];
export function restoreSabyRetryScheduling(raw,planned,attempted){
  const ids=new Set(planned),seen=attempted instanceof Set?attempted:new Set(attempted);
  const out={version:1,prior_unknown:Boolean(seen.size&&!raw)||raw?.prior_unknown===true,items:{}};
  if(raw==null)return out;
  if(raw.version!==1||typeof raw.prior_unknown!=="boolean"||!raw.items||typeof raw.items!=="object"||Array.isArray(raw.items))
    throw Error("SABY_RETRY_SCHEDULING_CURSOR");
  for(const [id,v] of Object.entries(raw.items)){
    if(!ids.has(id)||!v||!keys.every(k=>typeof v[k]==="boolean")||!v.contacts&&!v.trucks||
      v.visit===seen.has("retry:"+id))throw Error("SABY_RETRY_SCHEDULING_CURSOR");
    out.items[id]={contacts:v.contacts,trucks:v.trucks,visit:v.visit};
  }
  return out;
}
export function recordSabyRetryScheduling(ledger,id,before,after,visitOmitted){
  const contacts=before.contacts===true&&after.contacts!==true,trucks=before.trucks===true&&after.trucks!==true;
  if(!contacts&&!trucks)return;
  if(visitOmitted&&(after.contacts||after.financials||after.trucks))throw Error("SABY_RETRY_SCHEDULING_MASK");
  if(Object.hasOwn(ledger.items,id))throw Error("SABY_RETRY_SCHEDULING_DUPLICATE");
  ledger.items[id]={contacts,trucks,visit:visitOmitted};
}
export function summarizeSabyRetryScheduling(ledger){
  const values=Object.values(ledger.items);
  return {version:1,prior_unknown:ledger.prior_unknown,companies:values.length,
    contact_sections_avoided:values.filter(v=>v.contacts).length,
    fleet_sections_avoided:values.filter(v=>v.trucks).length,
    visits_avoided:values.filter(v=>v.visit).length};
}
