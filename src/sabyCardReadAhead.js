// Diagnostic read-only card scheduling. One next-owner resolver may
// overlap the current section collector; no export adapter, Save,
// download or receipt transition is exposed to this coordinator.
import {setTimeout as sleep} from "node:timers/promises";
const need=(ok,c)=>{if(!ok)throw Error("SABY_CARD_READ_AHEAD_"+c);};
export async function runSabyCardReadAhead({rows,initialPage,openPage,lookup,verify,collect,record,
  review,isSystemic,shouldStop=()=>false,canLookup=async()=>true,delayMs=1500,wait=sleep,onEvent=()=>{}}={}){
  need(Array.isArray(rows)&&rows.length>0&&rows.length<=10000&&rows.every(r=>/^\d{10}$/.test(r?.inn||"")&&
    typeof r.name==="string"&&r.name.trim())&&new Set(rows.map(r=>r.inn)).size===rows.length&&
    initialPage&&[openPage,lookup,verify,collect,record,review,isSystemic,shouldStop,canLookup,wait,onEvent]
      .every(f=>typeof f==="function")&&Number.isInteger(delayMs)&&delayMs>=250&&delayMs<=30000,"CONFIG");
  const plan=structuredClone(rows),emit=(stage,inn,fields={})=>{try{onEvent({stage,inn,...fields});}catch{}};
  let active=initialPage,spare=null,pending=null,closing=false,consecutive=0,processed=0,stopped=null;
  function launch(next){
    need(!pending&&!closing,"PENDING");
    const previous=active,started=performance.now();
    const job={inn:next.inn};
    pending=job;
    job.promise=(async()=>{
      try{
        await wait(delayMs);
        if(closing)return {skipped:true};
        if(await canLookup()!==true){emit("card_lookahead_skipped",next.inn,{reason:"resource_guard"});return {skipped:true};}
        if(closing)return {skipped:true};
        if(!spare)spare=await openPage();
        need(spare&&spare!==previous&&active===previous,"PAGE_ISOLATION");
        const card=await lookup(spare,structuredClone(next));
        emit("card_lookahead_completed",next.inn,{elapsed_ms:Math.round(performance.now()-started)});
        return {page:spare,card};
      }catch(error){
        emit("card_lookahead_failed",next.inn,{elapsed_ms:Math.round(performance.now()-started)});
        return {error};
      }
    })();
  }
  try{
    for(let i=0;i<plan.length;i++){
      const row=plan[i],started=performance.now();
      let value,card;
      try{
        if(pending){
          need(pending.inn===row.inn,"PLAN_ORDER");
          const began=performance.now(),next=await pending.promise;
          pending=null;
          if(next.error)throw next.error;
          if(!next.skipped){
            need(next.page===spare&&spare!==active,"HANDOFF");
            const previous=active;active=spare;spare=previous;card=next.card;
            emit("card_lookahead_handoff",row.inn,{wait_ms:Math.round(performance.now()-began)});
          }
        }else if(i>0)await wait(delayMs);
        if(!card)card=await lookup(active,structuredClone(row));
        need(await verify(active,structuredClone(row),card)===true,"OWNER");
        if(i+1<plan.length)launch(plan[i+1]);
        value=await collect(active,structuredClone(row),card);
        consecutive=0;
      }catch(error){
        value=review(error,structuredClone(row));
        consecutive=isSystemic(error)?consecutive+1:0;
      }
      need(value?.inn===row.inn&&["verified","review"].includes(value.status),"RESULT_OWNER");
      // A storage error is fatal, not a local browser retry. Any
      // already-running read-only lookup is drained in finally.
      value={...value,elapsed_ms:Math.max(1,Math.round(performance.now()-started))};
      await record(value);processed++;
      if(consecutive>=3||shouldStop(value,active)){
        stopped="collector_circuit";break;
      }
    }
  }finally{
    closing=true;
    if(pending){await pending.promise;pending=null;}
  }
  return {processed,stopped,complete:stopped===null&&processed===plan.length,new_exports:0};
}
