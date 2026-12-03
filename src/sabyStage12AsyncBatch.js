// Bounded pipeline: one UI action at a time, independent server work
// overlaps the next owner's prepare and ordinary card-only reads.
// No speculative Save, no retry after reservation, no unbounded workers.
const need=(ok,c)=>{if(!ok)throw Error("SABY_STAGE12_ASYNC_"+c);};
export async function runSabyStage12AsyncBatch({tasks,capacity=1,lanes=2,prepare,submit,finish,repair,readCard,
  canUseSpare=async()=>true,onError,abort=()=>{},onEvent=()=>{},retryBusyPreSave=false}={}){
  need(Array.isArray(tasks)&&tasks.length<=lanes&&lanes>=1&&lanes<=2&&[1,2].includes(capacity)&&
    capacity<=lanes&&[prepare,submit,finish,repair,readCard,canUseSpare,onError,abort,onEvent]
      .every(f=>typeof f==="function"),"CONFIG");
  const active=[],settled=[],results=new Map();
  let stopped=false;
  const result=(task,fields)=>{need(!results.has(task.key),"DUPLICATE_RESULT");results.set(task.key,{key:task.key,...fields});};
  async function drain(){
    while(active.length&&!stopped){
      const x=active.shift();
      abort();
      try{
        const done=await finish(x);
        settled.push({...x,...done});
      }catch(error){
        stopped=true;
        result(x.task,{error:await onError(error,x),elapsed_ms:Math.max(1,Math.round(performance.now()-x.started))});
      }
    }
  }
  for(const task of tasks){
    abort();if(stopped)break;
    const started=performance.now();
    // A held card/history cannot be reused until its receipt and any
    // requested supplement are complete. No parallel browser actions.
    const used=new Set([...active,...settled].map(x=>x.lane));
    let lane=used.has(0)?1:0;
    if(lane===1&&(lanes<2||await canUseSpare()!==true)){
      await drain();
      if(stopped)break;
      for(const x of settled.splice(0)){
        try{result(x.task,{record:await repair(x),elapsed_ms:Math.max(1,Math.round(performance.now()-x.started))});}
        catch(error){const failure=await onError(error,x);result(x.task,{...(x.record?{record:x.record}:{error:failure}),elapsed_ms:Math.max(1,Math.round(performance.now()-x.started))});stopped=true;break;}
      }
      if(stopped)break;lane=0;
    }
    let prepared,preError;
    try{prepared=await prepare(task,lane,{active:active.map(x=>x.ticket)});}
    catch(error){
      await onError(error,{task,lane,preSave:true});
      const busy=retryBusyPreSave&&active.length>0&&error?.message==="SABY_EXPORT_SERIAL_PARALLEL_UI_BUSY";
      preError=error;
      await drain();if(stopped)break;
      if(busy){
        // No reservation or Save has happened for this owner. Apply
        // backpressure instead of turning ordinary peer contention
        // into an expensive full-fleet card traversal.
        onEvent({stage:"stage12_pre_save_deferred",inn:task.inn});
        try{prepared=await prepare(task,lane,{active:[],retryPreSave:true});preError=null;}
        catch(e){await onError(e,{task,lane,preSave:true});preError=e;}
      }
      if(preError){
        try{result(task,{record:await readCard(task,lane,preError),elapsed_ms:Math.max(1,Math.round(performance.now()-started))});}
        catch(e){result(task,{error:await onError(e,{task,lane}),elapsed_ms:Math.max(1,Math.round(performance.now()-started))});}
        continue;
      }
    }
    if(prepared.kind==="record"){
      result(task,{record:prepared.record,elapsed_ms:Math.max(1,Math.round(performance.now()-started))});continue;
    }
    if(prepared.kind==="card"){
      // Contact/finance work may overlap generation. A full expensive
      // fleet traversal may not hold a pending receipt beyond its wait.
      if(task.sections.trucks)await drain();
      if(stopped)break;
      try{result(task,{record:await readCard(task,lane,null,prepared),elapsed_ms:Math.max(1,Math.round(performance.now()-started))});}
      catch(e){result(task,{error:await onError(e,{task,lane}),elapsed_ms:Math.max(1,Math.round(performance.now()-started))});}
      continue;
    }
    need(prepared.kind==="export","PREPARE");
    if(active.length>=capacity)await drain();
    if(stopped)break;
    abort();
    try{
      let ticket=await submit(prepared,task,lane);
      if(!ticket){
        // A null return means the pre-reservation recheck failed; it
        // must never mean an uncertain post-click result. Drain peers
        // before any further modal or full-card work.
        await drain();if(stopped)break;
        if(retryBusyPreSave){
          onEvent({stage:"stage12_pre_save_deferred",inn:task.inn});
          try{prepared=await prepare(task,lane,{active:[],retryPreSave:true});}
          catch(e){
            await onError(e,{task,lane,preSave:true});
            result(task,{record:await readCard(task,lane,e),elapsed_ms:Math.max(1,Math.round(performance.now()-started))});
            continue;
          }
          if(prepared.kind==="record"){
            result(task,{record:prepared.record,elapsed_ms:Math.max(1,Math.round(performance.now()-started))});continue;
          }
          if(prepared.kind==="export")ticket=await submit(prepared,task,lane);
        }
        if(!ticket){
          result(task,{record:await readCard(task,lane,null,prepared),elapsed_ms:Math.max(1,Math.round(performance.now()-started))});
          continue;
        }
      }
      need(ticket.state==="submitted"&&/^[a-f0-9]{64}$/.test(ticket.receipt_key),"ACKNOWLEDGED_RECEIPT");
      active.push({task,lane,ticket,prepared,started});
      onEvent({stage:"stage12_export_in_flight",active:active.length,inn:task.inn});
    }catch(error){
      stopped=true;
      result(task,{error:await onError(error,{task,lane,prepared}),elapsed_ms:Math.max(1,Math.round(performance.now()-started))});
    }
  }
  if(!stopped)await drain();
  // Preserve every parsed record even if a different receipt is now
  // uncertain. Do not interact with its history after an unsafe stop.
  for(const x of settled){
    if(results.has(x.task.key))continue;
    try{result(x.task,{record:stopped?x.record:await repair(x),elapsed_ms:Math.max(1,Math.round(performance.now()-x.started))});}
    catch(error){
      const failure=await onError(error,x);
      if(x.record)result(x.task,{record:x.record,elapsed_ms:Math.max(1,Math.round(performance.now()-x.started))});
      else result(x.task,{error:failure,elapsed_ms:Math.max(1,Math.round(performance.now()-x.started))});
      stopped=true;
    }
  }
  return {outcomes:tasks.flatMap(t=>results.has(t.key)?[results.get(t.key)]:[]),rotate:stopped,
    unprocessed:tasks.filter(t=>!results.has(t.key)).map(t=>t.key)};
}
