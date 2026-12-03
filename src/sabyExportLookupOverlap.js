// Isolated two-page lookahead. One ordinary export receipt at a time.
// The spare page may ONLY perform the normal read-only card resolver.
// It never receives the export adapter or its Save/download controls.
import {setTimeout as sleep} from "node:timers/promises";
export const SABY_LOOKUP_OVERLAP="two_page_one_receipt_v1";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_LOOKUP_"+c);};
const key=r=>JSON.stringify([r?.inn,r?.name]);
export function createSabyLookupOverlap({initialPage,openPage,lookup,delayMs=1500,wait=sleep,canLookup=async()=>true,onEvent=()=>{}}={}){
  need(initialPage&&typeof openPage==="function"&&typeof lookup==="function"&&typeof wait==="function"&&
    typeof onEvent==="function"&&typeof canLookup==="function"&&Number.isInteger(delayMs)&&delayMs>=250&&delayMs<=30000,"CONFIG");
  let active=initialPage,spare=null,pending=null,closed=false;
  const seen=new Set(),emit=(stage,inn,fields={})=>{try{onEvent({stage,inn,...fields});}catch{/* diagnostics only */}};
  function start(ticket,next){
    need(!closed&&!pending&&ticket?.state==="submitted"&&/^[a-f0-9]{64}$/.test(ticket.receipt_key||"")&&
      /^\d{10}$/.test(ticket.owner?.inn||"")&&!seen.has(ticket.receipt_key),"DURABLE_RECEIPT");
    seen.add(ticket.receipt_key);
    if(!next)return;
    need(/^\d{10}$/.test(next.inn||"")&&typeof next.name==="string"&&next.name.trim()&&
      next.inn!==ticket.owner.inn,"NEXT_OWNER");
    const row=structuredClone(next),started=performance.now(),ownerPage=active;
    const job={key:key(row),row,promise:null};
    pending=job;
    // Store both success and failure immediately: no floating rejection
    // and no second speculative query after an unsuccessful lookup.
    job.promise=(async()=>{
      try{
        emit("lookup_overlap_started",row.inn,{after_durable_receipt:true});
        await wait(delayMs);
        if(closed)return {cancelled:true};
        if(await canLookup()!==true){emit("lookup_overlap_skipped",row.inn,{reason:"resource_guard"});return {skipped:true};}
        if(closed)return {cancelled:true};
        if(!spare)spare=await openPage();
        need(spare&&spare!==ownerPage&&active===ownerPage,"PAGE_ISOLATION");
        const card=await lookup(spare,row);
        need(card?.owner?.verified===true&&card.owner.inn===row.inn&&typeof card.verifyOwner==="function","OWNER");
        emit("lookup_overlap_completed",row.inn,{elapsed_ms:Math.round(performance.now()-started)});
        return {page:spare,card};
      }catch(error){
        emit("lookup_overlap_failed",row.inn,{elapsed_ms:Math.round(performance.now()-started)});
        return {error};
      }
    })();
  }
  async function take(row,currentPage){
    need(!closed&&currentPage===active,"ACTIVE_PAGE");
    if(!pending)return null;
    const job=pending;
    need(job.key===key(row),"PLAN_ORDER");
    const began=performance.now(),result=await job.promise;
    pending=null;
    if(result.error)throw result.error;
    if(result.skipped)return null;
    need(!result.cancelled&&result.page===spare&&spare!==active,"HANDOFF");
    // The adapter will independently check browser context, bind the
    // live card again and reconcile old notifications before any Save.
    const previous=active;active=spare;spare=previous;
    emit("lookup_overlap_handoff",row.inn,{wait_ms:Math.round(performance.now()-began)});
    return {page:active,card:result.card};
  }
  async function drain(){
    closed=true;
    if(pending){await pending.promise;pending=null;}
  }
  return {start,take,drain};
}
