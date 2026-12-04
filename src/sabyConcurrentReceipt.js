// Two known server-side generations may overlap, but Save clicks never
// overlap. Every second receipt needs a fresh ordered history baseline
// from the first still-open history. No private API or hidden selector.
const hex=k=>typeof k==="string"&&/^[a-f0-9]{64}$/.test(k);
const keys=a=>a.map(x=>x.receipt_key);
const valid=(rows,active)=>{
  if(!Array.isArray(rows)||rows.length<3||rows.length>250||
    !Array.isArray(active)||active.length>2||!active.every(hex)||
    new Set(active).size!==active.length)return false;
  return rows.every(r=>hex(r?.receipt_key)&&typeof r.ready==="boolean"&&
    typeof r.pending==="boolean"&&r.ready!==r.pending&&
    (!r.pending||active.includes(r.receipt_key)))&&
    new Set(keys(rows)).size===rows.length&&active.every(k=>keys(rows).includes(k));
};
function monotonic(a,b){
  return a.every((r,i)=>r.receipt_key===b[i]?.receipt_key&&!(r.ready&&b[i].pending));
}
export function stableSabyConcurrentWindow(first,second,activeKeys){
  if(!valid(first,activeKeys)||!valid(second,activeKeys)||first.length!==second.length||
    !monotonic(first,second))return null;
  return second.map(({receipt_key,ready,pending})=>({receipt_key,ready,pending,owner_matched:false}));
}
export function selectSabyConcurrentReceipt({before,after,confirmation,activeKeys,excludedKeys=[],notice}={}){
  if(!valid(before,activeKeys)||!activeKeys.length||activeKeys.length!==1||
    !Array.isArray(after)||!Array.isArray(confirmation)||!after.length||
    !Array.isArray(excludedKeys)||!excludedKeys.every(hex))return null;
  const k=after[0]?.receipt_key,all=[...activeKeys,k];
  if(!hex(k)||keys(before).includes(k)||excludedKeys.includes(k)||
    !valid(after,all)||!valid(confirmation,all)||
    after.length!==confirmation.length||![before.length,before.length+1].includes(after.length)||
    after.length-1<3||!monotonic(after,confirmation)||
    !monotonic(before.slice(0,after.length-1),after.slice(1)))return null;
  // No other previously outstanding receipt can disappear from the
  // virtualized visible window. The only new key is the first row.
  if(!(notice?.state==="pending"||notice?.state==="ready"&&notice.owner_matched===true))return null;
  if((after[0].ready&&after[0].owner_matched!==true)||
    (confirmation[0].ready&&confirmation[0].owner_matched!==true))return null;
  if(confirmation[0].pending&&notice.state!=="pending")return null;
  return k;
}
