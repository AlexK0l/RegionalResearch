// A named "any status" chip belongs to the account, even though it does
// not narrow the list. Preserve it verbatim through selection and restore.
export const anyStatus=x=>typeof x==="string"&&/^(?:все|всё|любой|в любом статусе|любой статус)$/iu.test(x);
export function regionChips(snapshot,status=""){
  const chips=snapshot?.chips;
  if(typeof status!=="string"||!Array.isArray(chips)||(snapshot.statusChip??"")!==status)return null;
  if(!status)return chips;
  if(!anyStatus(status)||chips.filter(c=>c===status).length!==1)return null;
  return chips.filter(c=>c!==status);
}
export function sameRegionCaption(a,b){
  // Only interchange the full suffix and its standard abbreviation.
  const key=s=>s.replace(/ обл\.?$/u," область");
  return typeof a==="string"&&typeof b==="string"&&a.length>0&&key(a)===key(b);
}
