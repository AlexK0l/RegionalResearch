// Native Excel full-cycle lookahead. Two page-bound lanes, exactly ONE
// export cycle (including reservation, Save, transfer, release and repair).
// The other page may only resolve a verified owner and passive evidence.
// Reuse the production one-owner scheduler for all receipt transitions.
import {runSabyStage12RollingWindow} from "./sabyStage12RollingWindow.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_STAGE12_CYCLE_"+c);};
const sameIdentity=(a,b)=>a.key===b.key&&a.inn===b.inn&&
  ["ИНН","Организация","КПП"].every(k=>String(a.row?.[k]??"")===String(b.row?.[k]??""));
const settled=fn=>Promise.resolve().then(fn).then(value=>({ok:true,value}),error=>({ok:false,error}));
export async function runSabyStage12CycleWindow(options={}){
  const {tasks,prepare,submit,finish,release,repair,readCard,onError,
    onOutcome=null,abort=()=>{},onEvent=()=>{},shouldStop=()=>false,
    refreshTask=t=>t,canPrefetch=()=>false,canStartLookahead=async()=>false}=options;
  need(options.capacity===1&&Array.isArray(tasks)&&tasks.length<=200&&
    new Set(tasks.map(t=>t.key)).size===tasks.length&&new Set(tasks.map(t=>t.inn)).size===tasks.length&&
    [prepare,submit,finish,release,repair,readCard,onError,abort,onEvent,shouldStop,
      refreshTask,canPrefetch,canStartLookahead].every(f=>typeof f==="function"),"CONFIG");
  const results=new Map(),skipped=new Set();
  let lane=0,prefetch=null,rotate=false,stoppedByPolicy=false;
  const readOnly=(t,i,backgroundLookup)=>prepare(t,i,{active:[],lookupOnly:true,backgroundLookup});
  for(let n=0;n<tasks.length;n++){
    abort();
    if(shouldStop()){stoppedByPolicy=true;break;}
    const original=tasks[n],task=refreshTask(original);
    if(!task){skipped.add(original.key);prefetch=null;continue;}
    need(task.key===original.key&&task.inn===original.inn,"TASK_REFRESH");
    const prior=prefetch;prefetch=null;
    const valid=prior&&sameIdentity(prior.task,task);
    // If the previous result changed the next task's gaps, re-evaluate
    // eligibility. A cached/nonfleet/now-complete row needs no new Save.
    const reuse=valid&&canPrefetch(task);
    if(reuse)lane=prior.lane;
    const started=reuse?prior.started:performance.now();
    let proof=reuse?prior.result:null;
    if(!proof&&canPrefetch(task))proof=await settled(()=>readOnly(task,lane,false));
    abort();
    if(shouldStop()){stoppedByPolicy=true;break;}
    let next=null;
    // Never prefetch an arbitrary next owner during an unresolved current
    // lookup. Both owners are distinct; next is a read-only cloned row.
    if(proof?.ok&&proof.value?.kind==="lookup"&&n+1<tasks.length){
      const candidate=refreshTask(tasks[n+1]),spare=1-lane;
      if(candidate&&canPrefetch(candidate)&&await canStartLookahead(spare,lane)===true){
        need(candidate.key===tasks[n+1].key&&candidate.inn===tasks[n+1].inn,"PREFETCH_REFRESH");
        const copy={...candidate,row:structuredClone(candidate.row),sections:{...candidate.sections}};
        const began=performance.now();
        next={task:copy,lane:spare,started:began,
          result:settled(()=>readOnly(copy,spare,true))};
        onEvent({stage:"stage12_cycle_lookup_started",inn:copy.inn,lane:spare});
      }
    }
    const physical=x=>({...x,lane});
    const first=proof;
    let used=false;
    const cycleStart=performance.now();
    // Single-owner rolling window retains all established strict
    // release, uncertain-Save, exact file and durable delivery rules.
    const current=settled(()=>runSabyStage12RollingWindow({...options,tasks:[task],capacity:1,
      watchReady:null,finishWhileLookup:false,canUseSpare:async()=>false,preferSpare:()=>false,
      refreshTask:t=>t,
      prepare:async(t,i,ctx)=>{
        if(!used){
          used=true;
          if(first&&!first.ok)throw first.error;
          // Nonlookup local/card result may only be reused for this
          // immediate fresh task, never across a previous row commit.
          if(first?.ok&&first.value.kind!=="lookup"&&!reuse)return first.value;
        }
        return prepare(t,lane,{...ctx,lookupOnly:false,resumeLookup:true});
      },
      submit:(p,t)=>submit(p,t,lane),finish:(x,ctx)=>finish(physical(x),ctx),
      release:(x,ctx)=>release(physical(x),ctx),repair:x=>repair(physical(x)),
      readCard:(t,i,error,p)=>readCard(t,lane,error,p),onError:(e,x)=>onError(e,physical(x)),
      onOutcome:async(out,t)=>{
        const record={...out,elapsed_ms:Math.max(1,Math.round(performance.now()-started))};
        if(onOutcome){
          await onOutcome(record,t);
          results.set(t.key,{key:t.key,elapsed_ms:record.elapsed_ms,delivered:true});
        }else results.set(t.key,record);
      }
    }));
    // ALWAYS join the other page, even after a checkpoint exception.
    // No browser rotation, new Save or context teardown can race it.
    const [done,looked]=await Promise.all([current,next?.result??null]);
    if(next){
      onEvent({stage:"stage12_cycle_join",inn:task.inn,next_inn:next.task.inn,
        elapsed_ms:Math.round(performance.now()-cycleStart),lookup_completed:looked.ok});
    }
    if(!done.ok)throw done.error;
    const r=done.value;
    need(r.outcomes.length===(results.has(task.key)?1:0),"OUTCOME");
    if(r.skipped.includes(task.key))skipped.add(task.key);
    if(r.rotate){rotate=true;break;}
    if(r.stoppedByPolicy){stoppedByPolicy=true;break;}
    need(results.has(task.key)||skipped.has(task.key),"NO_PROGRESS");
    if(next){prefetch={...next,result:looked};}
    abort();
  }
  return {outcomes:tasks.flatMap(t=>results.has(t.key)?[results.get(t.key)]:[]),
    skipped:[...skipped],rotate,stoppedByPolicy,
    unprocessed:tasks.filter(t=>!results.has(t.key)&&!skipped.has(t.key)).map(t=>t.key)};
}
