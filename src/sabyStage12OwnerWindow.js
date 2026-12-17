import {channel} from "node:diagnostics_channel";
const trace=channel("regionalresearch.saby.test");
// Rebuild: one foreground UI owner, one durable report transaction.
// Separate local completion from the visit counter. A failed Save,
// failed transfer, or unverified systemic state does not consume an
// owner visit. The existing receipt store remains the source of truth.
// No speculative lookup or concurrent UI interaction is reachable here.
const need=(ok,c)=>{if(!ok)throw Error("SABY_STAGE12_OWNER_"+c);};
const company=e=>e?.name==="SabyReview"&&e.scope==="company";
export async function runSabyStage12OwnerWindow({
  tasks,capacity=1,prepare,submit,finish,release,repair,readCard,onError,
  abort=()=>{},onEvent=()=>{},onOutcome=null,shouldStop=()=>false,
  refreshTask=t=>t,canDeliverParsed=()=>false
}={}){
  need(capacity===1&&Array.isArray(tasks)&&tasks.length<=200&&
    new Set(tasks.map(t=>t.key)).size===tasks.length&&new Set(tasks.map(t=>t.inn)).size===tasks.length&&
    [prepare,submit,finish,release,repair,readCard,onError,abort,onEvent,shouldStop,refreshTask,canDeliverParsed].every(f=>typeof f==="function")&&
    (onOutcome===null||typeof onOutcome==="function"),"CONFIG");
  const results=new Map(),skipped=[],deferredTasks=[];
  let rotate=false,stoppedByPolicy=false,recoveryRotation=false;
  async function deliver(x,fields){
    need(!results.has(x.task.key),"DUPLICATE_RESULT");
    const out={key:x.task.key,elapsed_ms:Math.max(1,Math.round(performance.now()-x.started)),...fields};
    if(onOutcome){await onOutcome(out,x.task);results.set(out.key,{key:out.key,elapsed_ms:out.elapsed_ms,delivered:true});}
    else results.set(out.key,out);
  }
  async function step(x,stage,fn){
    const began=performance.now();
    if(trace.hasSubscribers)trace.publish({event:"begin",key:x.task.key,operation:stage});
    try{return await fn();}
    finally{onEvent({stage:"stage12_owner_step",operation:stage,inn:x.task.inn,
      elapsed_ms:Math.round(performance.now()-began)});}
  }
  async function deferred(x,error,stage){
    if(trace.hasSubscribers)trace.publish({event:"failed",key:x.task.key,operation:stage,error});
    const classified=await onError(error,{...x,preSave:stage==="prepare"||stage==="card"});
    // An ordinary unambiguous per-company review can spend its
    // existing bounded attempt. An infrastructure error never does.
    if((stage==="prepare"||stage==="card")&&company(classified)){
      await deliver(x,{error:classified});return;
    }
    // Close the context at this transaction boundary. The regional
    // scheduler may move this owner behind fresh work in the next
    // context, only after the account receipt guard has passed.
    rotate=true;recoveryRotation=true;
    const consumed=results.has(x.task.key);
    if(!consumed)deferredTasks.push({key:x.task.key,operation:stage});
    onEvent({stage:"stage12_owner_deferred",inn:x.task.inn,operation:stage,
      new_save:false,visit_consumed:consumed});
  }
  for(const original of tasks){
    abort();if(shouldStop()){stoppedByPolicy=true;break;}
    const task=refreshTask(original);
    if(!task){skipped.push(original.key);continue;}
    need(task.key===original.key&&task.inn===original.inn,"TASK_REFRESH");
    const x={task,lane:0,started:performance.now()};
    let p;
    try{p=await step(x,"prepare",()=>prepare(task,0,{active:[],lookupOnly:false}));}
    catch(e){await deferred(x,e,"prepare");if(rotate)break;continue;}
    if(p?.kind==="record"){await deliver(x,{record:p.record});continue;}
    if(p?.kind==="card"){
      let record;try{record=await step(x,"card",()=>readCard(task,0,p.preError??null,p));}
      catch(e){await deferred(x,e,"card");if(rotate)break;continue;}
      await deliver(x,{record});continue;
    }
    need(p?.kind==="export","PREPARE");
    if(shouldStop()){stoppedByPolicy=true;break;}
    let ticket;
    try{ticket=await step(x,"submit",()=>submit(p,task,0));}
    catch(e){await deferred(x,e,"submit");break;}
    // Null means the pre-reservation recheck did not permit a click.
    // Leave the owner pending rather than immediately spending its
    // only visit on an expensive card traversal or a second modal.
    if(!ticket){
      await deferred(x,Error("SABY_STAGE12_OWNER_PRE_SAVE_NOT_READY"),"prepare");
      break;
    }
    need(ticket.state==="submitted"&&/^[a-f0-9]{64}$/.test(ticket.receipt_key),"ACKNOWLEDGED_RECEIPT");
    Object.assign(x,{prepared:p,ticket,state:"active"});
    onEvent({stage:"stage12_export_in_flight",active:1,inn:task.inn});
    let done;
    try{done=await step(x,"finish",()=>finish(x));}
    catch(e){await deferred(x,e,"finish");break;}
    need(done&&Object.hasOwn(done,"record"),"FINISH");
    Object.assign(x,done,{state:"settled"});
    // Commit a sufficient durable workbook before any history cleanup.
    if(x.record&&canDeliverParsed(x)){
      await deliver(x,{record:x.record});
      onEvent({stage:"stage12_parsed_delivered",inn:task.inn});
    }
    let released;
    try{
      released=await step(x,"release",()=>release(x,{peers:[]}));
      need(released?.status==="taken","RELEASE");
    }catch(e){
      if(x.record&&!results.has(task.key))await deliver(x,{record:x.record});
      await deferred(x,e,"release");break;
    }
    x.card=released.card;x.state="released";
    if(results.has(task.key))continue;
    let record;
    try{record=await step(x,"repair",()=>repair(x));}
    catch(e){
      if(x.record)await deliver(x,{record:x.record});
      await deferred(x,e,"repair");break;
    }
    if(!record){
      await deferred(x,Error("SABY_STAGE12_OWNER_REPAIR_RECORD"),"repair");break;
    }
    await deliver(x,{record});
  }
  return {outcomes:tasks.flatMap(t=>results.has(t.key)?[results.get(t.key)]:[]),
    skipped,rotate,stoppedByPolicy,recoveryRotation,deferredTasks,
    unprocessed:tasks.filter(t=>!results.has(t.key)&&!skipped.includes(t.key)).map(t=>t.key)};
}
