// Production rolling window, bounded by browser lanes, not batches of
// two owners. One exact server receipt by default. Passive receipt polling
// can overlap a lookup; concurrent transfer is separately opt-in. Save,
// release, supplement and cursor delivery stay serialized.
const need=(ok,c)=>{if(!ok)throw Error("SABY_STAGE12_WINDOW_"+c);};
export async function runSabyStage12RollingWindow({tasks,capacity=1,prepare,submit,finish,release,repair,readCard,
  canUseSpare=async()=>true,canRepairWhilePending=()=>false,onError,abort=()=>{},onEvent=()=>{},
  onOutcome=null,shouldStop=()=>false,refreshTask=t=>t,
  watchReady=null,finishWhileLookup=false,canDeliverParsed=()=>false,preferSpare=()=>false}={}){
  need(Array.isArray(tasks)&&tasks.length<=200&&[1,2].includes(capacity)&&
    new Set(tasks.map(t=>t.key)).size===tasks.length&&
    [prepare,submit,finish,release,repair,readCard,canUseSpare,canRepairWhilePending,onError,abort,onEvent,
      shouldStop,refreshTask,canDeliverParsed,preferSpare].every(f=>typeof f==="function")&&
    (onOutcome===null||typeof onOutcome==="function")&&
    (watchReady===null||typeof watchReady==="function")&&typeof finishWhileLookup==="boolean","CONFIG");
  const slots=new Map(),results=new Map(),skipped=new Set();
  let stopped=false,stoppedByPolicy=false;
  const policyStop=()=>{if(shouldStop())stoppedByPolicy=true;return stoppedByPolicy;};
  const active=()=>[...slots.values()].filter(x=>x.state==="active");
  const tickets=()=>active().map(x=>x.ticket);
  const elapsed=x=>Math.max(1,Math.round(performance.now()-x.started));
  async function deliver(x,fields){
    need(!results.has(x.task.key),"DUPLICATE_RESULT");
    const result={key:x.task.key,elapsed_ms:elapsed(x),...fields};
    if(onOutcome){
      await onOutcome(result,x.task);
      // Do not retain potentially large fleets after durable delivery.
      results.set(x.task.key,{key:x.task.key,elapsed_ms:result.elapsed_ms,delivered:true});
    }else results.set(x.task.key,result);
  }
  async function fail(x,error,rotate=true){
    const failure=await onError(error,x);
    if(rotate)stopped=true;
    slots.delete(x.lane);
    if(!results.has(x.task.key))await deliver(x,x.record?{record:x.record}:{error:failure});
  }
  async function settle(x,done){
    need(done&&Object.hasOwn(done,"record"),"FINISH");
    Object.assign(x,done,{state:"settled"});
    // An exact parsed workbook that already satisfies the requested
    // sections must not wait for another owner or history closure.
    // The slot stays occupied until the UI is safely released.
    if(x.record&&canDeliverParsed(x)){
      await deliver(x,{record:x.record});
      onEvent({stage:"stage12_parsed_delivered",inn:x.task.inn});
    }
  }
  async function finishOne(){
    const x=active()[0];if(!x||stopped)return;
    abort();let done;
    try{done=await finish(x);}
    catch(error){await fail(x,error);return;}
    // Cursor/storage failures are fatal, not browser retries.
    await settle(x,done);
  }
  async function releaseOne(x){
    if(stopped||x.state!=="settled")return false;
    abort();
    try{
      const r=await release(x,{peers:tickets()});
      if(r?.status==="blocked"){
        need(active().length>0,"BLOCK_WITHOUT_PEER");return false;
      }
      need(r?.status==="taken","RELEASE");
      x.card=r.card;x.state="released";return true;
    }catch(error){await fail(x,error);return false;}
  }
  async function repairOne(x){
    if(stopped||x.state!=="released")return;
    if(results.has(x.task.key)){slots.delete(x.lane);return;}
    if(active().length&&!canRepairWhilePending(x))await drainActive();
    if(stopped)return;
    abort();
    let record;
    try{record=await repair(x);}
    catch(error){await fail(x,error);return;}
    slots.delete(x.lane);
    await deliver(x,{record});
  }
  async function drainActive(){
    while(active().length&&!stopped)await finishOne();
  }
  async function releaseSettled(){
    for(const x of [...slots.values()].filter(x=>x.state==="settled")){
      if(stopped)break;
      if(!await releaseOne(x)&&!stopped){
        await drainActive();
        if(!stopped)await releaseOne(x);
      }
    }
  }
  async function flushIdle(){
    if(active().length||stopped)return;
    await releaseSettled();
    for(const x of [...slots.values()].filter(x=>x.state==="released")){
      if(stopped)break;
      await repairOne(x);
    }
  }
  async function room(){
    while(!stopped){
      // A stream of failed or card-only lookups must not indefinitely
      // occupy a spare slot with an already parsed predecessor.
      await flushIdle();
      if(stopped)return null;
      if(!slots.has(0)){
        // Both lanes are free: keep a proven mounted search page warm,
        // rather than always sending the next owner through lane zero.
        if(!slots.has(1)&&preferSpare()===true&&await canUseSpare()===true){
          onEvent({stage:"stage12_mounted_lane_preferred",lane:1});return 1;
        }
        return 0;
      }
      if(!slots.has(1)&&await canUseSpare()===true)return 1;
      const released=[...slots.values()].find(x=>x.state==="released");
      if(released){await repairOne(released);continue;}
      const settled=[...slots.values()].find(x=>x.state==="settled");
      if(settled){
        if(!await releaseOne(settled)&&!stopped)await drainActive();
        continue;
      }
      need(active().length>0,"NO_PROGRESS");
      await finishOne();
    }
    return null;
  }
  async function waitForCapacity(){
    while(active().length>=capacity&&!stopped)await finishOne();
    // In one-slot mode the completed predecessor's UI is now safe to
    // release BEFORE the next Save. Its gap repair can follow that Save.
    if(!active().length&&!stopped)await releaseSettled();
    // Do not start a report just before an unbounded full-fleet repair.
    for(const x of [...slots.values()].filter(x=>x.state==="released"&&!canRepairWhilePending(x))){
      if(stopped)break;await repairOne(x);
    }
  }
  async function initialPreparation(x,run){
    const peers=active(),ctx={active:tickets(),lookupOnly:peers.length>=capacity};
    const peer=peers[0];
    const lookup=()=>Promise.resolve().then(()=>run(ctx));
    // Only the existing single-slot read-only lookup path can overlap
    // an acknowledged receipt. No new reservation or Save can run here.
    if(capacity!==1||!ctx.lookupOnly||!peer||peer.lane===x.lane)
      return (await Promise.allSettled([lookup()]))[0];
    if(finishWhileLookup){
      const start=performance.now(),times={};
      const timed=(key,fn)=>Promise.resolve().then(fn).finally(()=>{
        times[key]=Math.round(performance.now()-start);
      });
      // Always join BOTH operations, even after a failure, before
      // delivering a cursor, rotating or issuing any subsequent UI action.
      const [next,done]=await Promise.allSettled([
        timed("lookup_ms",lookup),timed("finish_ms",()=>finish(peer,{background:true}))
      ]);
      onEvent({stage:"stage12_lookup_transfer_overlap",inn:x.task.inn,
        ...times,wall_ms:Math.round(performance.now()-start)});
      if(done.status==="rejected"){await fail(peer,done.reason);return null;}
      await settle(peer,done.value);
      return next;
    }
    if(!watchReady)return (await Promise.allSettled([lookup()]))[0];
    const stop=new AbortController();
    const observer=Promise.resolve().then(()=>watchReady(peer,stop.signal)).catch(()=>{
      // Observation alone cannot authorize a download or a second Save.
      // The serialized finish path revalidates the exact receipt.
      onEvent({stage:"stage12_background_poll_deferred",inn:peer.task.inn});
    });
    try{return (await Promise.allSettled([lookup()]))[0];}
    finally{stop.abort();await observer;}
  }
  async function prepareWithBackpressure(x){
    let prepared;
    const run=ctx=>prepare(x.task,x.lane,ctx);
    const initial=await initialPreparation(x,run);
    if(!initial||stopped)return null;
    if(initial.status==="fulfilled")prepared=initial.value;
    else{
      const error=initial.reason;
      await onError(error,{...x,preSave:true});
      if(active().length&&error?.message==="SABY_EXPORT_SERIAL_PARALLEL_UI_BUSY"){
        onEvent({stage:"stage12_pre_save_deferred",inn:x.task.inn});
        await drainActive();if(stopped)return null;
        await releaseSettled();if(stopped)return null;
        try{return await run({active:[],lookupOnly:false,retryPreSave:true});}
        catch(e){await onError(e,{...x,preSave:true});return {kind:"card",preError:e};}
      }
      return {kind:"card",preError:error};
    }
    if(prepared?.kind==="lookup"){
      onEvent({stage:"stage12_lookup_overlapped",inn:x.task.inn});
      await waitForCapacity();if(stopped)return null;
      try{prepared=await run({active:tickets(),lookupOnly:false,resumeLookup:true});}
      catch(e){await onError(e,{...x,preSave:true});prepared={kind:"card",preError:e};}
    }
    return prepared;
  }
  async function cardOutcome(x,prepared){
    // Expensive card-only work is never allowed to hold an outstanding
    // report indefinitely. A real missing contact/finance read can overlap.
    if(prepared.preError||(prepared.mask??x.task.sections).trucks){
      await drainActive();if(stopped)return;
      await releaseSettled();if(stopped)return;
      await flushIdle();if(stopped)return;
    }
    let record;
    try{record=await readCard(x.task,x.lane,prepared.preError??null,prepared);}
    catch(e){await fail(x,e,false);return;}
    await deliver(x,{record});
  }
  for(const original of tasks){
    abort();if(stopped||policyStop())break;
    const lane=await room();
    if(lane===null||stopped||policyStop())break;
    const task=refreshTask(original);
    if(!task){skipped.add(original.key);continue;}
    need(task.key===original.key,"TASK_REFRESH");
    const x={task,lane,started:performance.now()};
    let prepared=await prepareWithBackpressure(x);
    if(!prepared||stopped)break;
    if(prepared.kind==="record"){await flushIdle();if(stopped)break;await deliver(x,{record:prepared.record});continue;}
    if(prepared.kind==="card"){await cardOutcome(x,prepared);continue;}
    need(prepared.kind==="export","PREPARE");
    await waitForCapacity();if(stopped)break;
    if(policyStop())break;
    let ticket;
    try{ticket=await submit(prepared,task,lane);}
    catch(e){await fail(x,e);break;}
    if(!ticket){
      // Null is a positively unsubmitted pre-reservation recheck.
      // Retry the preparation once, never a click or uncertain receipt.
      onEvent({stage:"stage12_pre_save_deferred",inn:task.inn});
      await drainActive();if(stopped)break;
      await releaseSettled();if(stopped)break;
      try{prepared=await prepare(task,lane,{active:[],lookupOnly:false,retryPreSave:true});}
      catch(e){await onError(e,{...x,preSave:true});prepared={kind:"card",preError:e};}
      if(prepared.kind==="record"){await deliver(x,{record:prepared.record});continue;}
      if(prepared.kind==="export"){
        if(policyStop())break;
        try{ticket=await submit(prepared,task,lane);}
        catch(e){await fail(x,e);break;}
      }
      if(!ticket){await cardOutcome(x,prepared);continue;}
    }
    need(ticket.state==="submitted"&&/^[a-f0-9]{64}$/.test(ticket.receipt_key),"ACKNOWLEDGED_RECEIPT");
    slots.set(lane,{...x,prepared,ticket,state:"active"});
    onEvent({stage:"stage12_export_in_flight",active:active().length,inn:task.inn});
    // A previous terminal file no longer occupies a server slot. Repair
    // only its missing fields, on its own released card, while the next
    // server report is forming. Never poll or close the peer's UI here.
    for(const old of [...slots.values()].filter(v=>v.state==="released"&&canRepairWhilePending(v))){
      if(stopped)break;await repairOne(old);
    }
  }
  if(!stopped){
    await drainActive();await releaseSettled();
    for(const x of [...slots.values()].filter(v=>v.state==="released")){
      if(stopped)break;await repairOne(x);
    }
  }
  // An unsafe stop cannot authorize another browser operation. Preserve
  // already parsed observations; unprocessed owners do not consume visits.
  for(const x of slots.values())if(x.state!=="active"&&x.record&&!results.has(x.task.key))
    await deliver(x,{record:x.record});
  return {outcomes:tasks.flatMap(t=>results.has(t.key)?[results.get(t.key)]:[]),
    skipped:[...skipped],rotate:stopped,stoppedByPolicy,
    unprocessed:tasks.filter(t=>!results.has(t.key)&&!skipped.has(t.key)).map(t=>t.key)};
}
