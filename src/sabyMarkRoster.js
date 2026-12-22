// Temporary selections by INN only. This experiment supplies no owner,
// contact, registry, workbook or enrichment evidence.
import {verifiedInnChecksum} from "./sabyMissingInnRecovery.js";
import {sabyEligibleRows,sabyInn} from "./sabyEnrichment.js";
import {sabyExistingBulkTargetKpp} from "./sabyCompanyRegistryBulkEvidence.js";

export function need(ok,code){if(!ok)throw Error("SABY_MARK_"+code);}
export const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const unique=a=>new Set(a).size===a.length;

export function validatePlan(ids,original){
  need(Array.isArray(ids)&&ids.length===413&&unique(ids)&&same(ids,original),"PLAN");
  need(ids.every(id=>typeof id==="string"&&/^(?:\d{10}|\d{12})$/.test(id)&&verifiedInnChecksum(id)),"INN");
  need(ids.filter(x=>x.length===10).length===400,"PLAN_TYPES");
}
export function roster(input,cp){
  const ids=cp.saby_pass_state.planned_inns;
  validatePlan(ids,input.saby_deferred_inns);
  const rows=x=>sabyEligibleRows(x.final_result,{includeAll:true,allCompanyFleets:true}).eligible.map(e=>e.row);
  const before=rows(input),after=rows(cp),byInn=new Map(after.map(r=>[sabyInn(r["ИНН"]),r]));
  need(same(before.map(r=>sabyInn(r["ИНН"])),ids)&&after.length===413&&byInn.size===413,"ROSTER");
  return ids.map((inn,i)=>{
    const row=byInn.get(inn);
    need(row,"ROSTER_MEMBER");
    const a=sabyExistingBulkTargetKpp(before[i]),b=sabyExistingBulkTargetKpp(row);
    need(!(a&&b&&a!==b)&&!(inn.length===12&&(a!==""||b!=="")),"ROSTER_KPP");
    return {inn,kpp:a||b||"",position:i+1};
  });
}

// Never use the first row as a proxy for the company. In a multiple
// result a positive labelled KPP or an unambiguous head office is needed.
export function candidate(target,rows){
  if(!rows.length)return {reason:"no_exact_inn"};
  if(rows.some(r=>r.inn!==target.inn||!r.caption))return {reason:"row_unreadable"};
  const eligible=rows.filter(r=>!r.branch);
  if(!eligible.length)return {reason:"branch_only"};
  let match;
  if(rows.length===1)match=eligible[0];
  else{
    if(target.inn.length!==10)return {reason:"multiple_ip"};
    const exact=target.kpp?rows.filter(r=>r.kpps.includes(target.kpp)):[];
    const heads=eligible.filter(r=>r.head);
    if(exact.length===1&&!exact[0].branch&&(!heads.length||heads.length===1&&heads[0]===exact[0]))
      match=exact[0];
    else if(!exact.length&&heads.length===1&&eligible.length===1)match=heads[0];
    else return {reason:"multiple_exact_inn"};
  }
  if(match.kpps.length>1||match.kpps.length&&(target.inn.length!==10||target.kpp&&match.kpps[0]!==target.kpp))
    return {reason:"kpp_conflict"};
  if(typeof match.checked!=="boolean")return {reason:"checkbox_unavailable"};
  return {index:rows.indexOf(match),checked:match.checked,key:identity(match)};
}
export const identity=r=>JSON.stringify([r.inn,r.caption,r.kpps,r.branch,r.head]);
export function verifyVisible(marked,known,extra){
  const used=new Set();
  for(const row of marked){
    const key=known.get(row.inn)??(extra?.inn===row.inn?extra.key:undefined);
    need(key&&identity(row)===key&&!used.has(row.inn),"UNEXPECTED_MARK");
    used.add(row.inn);
  }
}

// Recover a missing search result once, before we even consider a click.
// The reset touches the search input only. Never retry a checkbox, ignore
// a missing mark on an identified owner, or suppress a changed total.
export async function locateMark(ui,t,known,pending,phase,emit){
  const expected=known.size,ctx={phase,position:t.position};
  const read=()=>ui.find(t,known,pending,phase);
  let reason;
  try{
    const r=await read();
    if(r.count!==expected||r.position!==t.position||pending||
      !["stale_grid","no_exact_inn","empty_result"].includes(r.reason))return r;
    reason=r.reason;
  }catch(e){
    if(pending||!["SABY_MARK_SEARCH_UNSTABLE","SABY_MARK_SEARCH_INPUT"].includes(e.message))throw e;
    reason=safeReason(e);
  }
  emit("RECOVERY",{...ctx,reason,step:"reset_search",count:expected});
  const reset=await ui.clear(known);
  need(reset.empty&&reset.count===expected,"COUNT_ON_RESET");
  const retry=await read();
  need(retry.count===expected,"COUNT_AFTER_RESET");
  emit("RECOVERY",{...ctx,step:"read_again",reason:retry.reason||"exact",
    matches:retry.matches,transport:retry.transport,count:retry.count});
  return retry;
}

// The driver owns the only record of attempted clicks. Put a row in
// pending before dispatch, including when a timeout might follow it.
export async function auditMarks(targets,ui,{emit=()=>{},stop=()=>false,pilot=false}={}){
  const known=new Map(),entries=[],skipped={},transport={};
  let phase="start",current=0,scanned=0,verified=0,removed=0,started=false,pending,failed,cleanup=false;
  let peak=0,clearProof=false,warm=false,unconfirmed=0;
  let phaseAt=Date.now();
  function begin(next){phase=next;phaseAt=Date.now();current=0;}
  function progress(done,total){
    if(done===total||done%10===0||done===1){
      const seconds=Math.round((Date.now()-phaseAt)/1000);
      emit("PROGRESS",{phase,done,total,marked:known.size,verified,removed,seconds,
        remaining_phase_sec:done>0?Math.round(seconds*(total-done)/done):null});
    }
  }
  function abortIfNeeded(){need(!stop(),"INTERRUPTED");}
  const remember=(e,where)=>{
    failed??=e;
    emit("ISSUE",{phase:where,position:current,reason:safeReason(e)});
  };
  const lookup=async(t,verify=false)=>{
    current=t.position;
    const r=await locateMark(ui,t,known,pending,phase,emit);
    need(r.position===t.position&&r.count===known.size,"TOTAL_CHANGED");
    if(verify){
      need(!r.reason&&r.key&&known.get(t.inn)===r.key,"VERIFY_UNCONFIRMED");
      need(r.checked===true,"LOST_MARK");
    }
    return r;
  };
  try{
    need(targets.length>1&&unique(targets.map(t=>t.inn))&&targets.every((t,i)=>t.position===i+1),"TARGETS");
    await ui.start();started=true;
    begin("collect");
    for(const t of targets){
      abortIfNeeded();
      const r=await lookup(t);
      scanned++;
      transport[r.transport]=(transport[r.transport]||0)+1;
      need(r.checked!==true,"PRESELECTED");
      let reason=r.reason||(!r.sent?"no_dispatch":null);
      if(!reason){
        need(r.key&&r.checked===false,"TARGET_UNPROVEN");
        abortIfNeeded();
        try{
          const after=await ui.change(t,r,true,known,()=>{
            need(!pending&&!known.has(t.inn),"REPLAY");
            pending={...t,key:r.key};
            emit("INTENT",{position:current,expected:known.size+1});
          });
          need(pending&&after.position===current&&after.checked===true&&after.key===r.key&&
            after.count===known.size+1,"MARK_UNCONFIRMED");
          known.set(t.inn,r.key);entries.push(t);pending=null;
          peak=known.size;
        }catch(e){
          if(pending||!["SABY_MARK_SUGGESTIONS_PERSIST","SABY_MARK_CELL_NOT_ACTIONABLE",
            "SABY_MARK_DISMISS_RESET_QUERY"].includes(e.message))throw e;
          reason=safeReason(e);
        }
      }
      if(reason)skipped[reason]=(skipped[reason]||0)+1;
      emit("ROW",{position:t.position,status:reason?"review":"marked",reason:reason||undefined,
        matches:r.matches,transport:r.transport,total:known.size});
      unconfirmed=(!r.sent||reason==="stale_grid"||reason?.startsWith("SABY_MARK_"))?unconfirmed+1:0;
      need(unconfirmed<4,"REPEATED_UI_FAILURE");
      if(!warm&&known.size===2){
        await lookup(entries[0],true);
        warm=true;emit("PAIR",{retained:2,first:entries[0].position,second:entries[1].position});
        if(pilot)break;
      }
      progress(scanned,targets.length);
    }
    if(pilot)need(warm,"PILOT_TOO_FEW");
    emit("PEAK",{planned:targets.length,scanned,peak,skipped,transport});
    abortIfNeeded();
    begin("verify");
    const cleared=await ui.clear(known);
    need(cleared.empty&&cleared.count===peak,"LOST_ON_CLEAR");
    clearProof=true;
    // Keep the entire set marked while re-querying EVERY selected INN.
    for(const t of entries){
      abortIfNeeded();
      await lookup(t,true);
      progress(++verified,entries.length);
    }
    emit("RETAINED",{after_clear:true,checked:verified,total:peak});
  }catch(e){remember(e,phase);}
  finally{
    if(started){
      begin("cleanup");
      const queue=[...(pending?[pending]:[]),...entries.slice().reverse()];
      let problems=0,consecutive=0;
      // In v3 a direct A -> B query failed after removing A, even though
      // both checked cells had already been visible in the unfiltered grid.
      // Prefer those cells. Every undo still needs a fresh identity proof.
      if(!pending&&clearProof&&verified===peak&&peak>1){
        try{
          const base=await ui.clear(known);
          need(base.empty&&base.count===known.size,"CLEANUP_COUNT");
          if(base.visible)queue.sort((a,b)=>Number(base.visible.has(b.inn))-Number(base.visible.has(a.inn)));
          emit("UNDO_START",{count:base.count,visible:base.visible?.size||0});
        }catch(e){remember(e,phase);}
      }
      for(const [i,t] of queue.entries()){
        current=t.position;
        try{
          const r=await locateMark(ui,t,known,pending,phase,emit);
          const isPending=pending?.inn===t.inn;
          const key=isPending?pending.key:known.get(t.inn);
          need(!r.reason&&r.position===current&&key&&r.key===key&&typeof r.checked==="boolean","CLEANUP_AMBIGUOUS");
          need(r.count>=0&&r.count<=known.size+(pending?1:0),"CLEANUP_COUNT");
          if(!pending&&r.count!==known.size)remember(Error("SABY_MARK_CLEANUP_DRIFT"),phase);
          if(r.checked){
            need(r.count>0,"CLEANUP_COUNT");
            let dispatched=false;
            const undo=row=>ui.change(t,row,false,known,()=>{need(!dispatched,"UNDO_REPLAY");dispatched=true;});
            let after;
            try{after=await undo(r);}
            catch(e){
              // A suggestion over the neutral grid cannot be dismissed by
              // pressing Escape in an empty input. Only a failed trial may
              // switch to a scoped search, never an attempted click.
              if(dispatched||!r.visibleUndo||pending||!["SABY_MARK_CELL_NOT_ACTIONABLE",
                "SABY_MARK_SUGGESTIONS_PERSIST"].includes(e.message))throw e;
              emit("RECOVERY",{position:current,phase,step:"covered_visible_row"});
              const next=await ui.find(t,known,null,phase,{forceQuery:true});
              need(!next.reason&&!next.visibleUndo&&next.position===current&&next.key===key&&
                next.checked===true&&next.count===r.count,"CLEANUP_AMBIGUOUS");
              after=await undo(next);
            }
            need(dispatched&&after.position===current&&after.checked===false&&after.key===key&&
              after.count===r.count-1,"CLEANUP_UNCONFIRMED");
            removed++;
          }else if(!isPending)remember(Error("SABY_MARK_LOST_BEFORE_REMOVAL"),phase);
          if(isPending)pending=null;
          else known.delete(t.inn);
          consecutive=0;
        }catch(e){
          problems++;remember(e,phase);
          if(++consecutive>=3||/BUSY|HTTP_|BLOCKED|DOCUMENT_CHANGED|ROUTE|UNEXPECTED_MARK|FILTER_CHANGED|FOREIGN|COUNT|SOURCE_CHANGED/.test(safeReason(e)))break;
        }
        progress(i+1,queue.length);
      }
      current=0;
      try{
        const end=await ui.clear(known,pending);
        need(end.empty&&end.count===0,"CLEANUP_NOT_EMPTY");
        await ui.close();
        cleanup=!problems&&!pending&&!known.size;
      }catch(e){remember(e,phase);}
      emit("CLEANUP",{verified:cleanup,removed,unconfirmed:known.size+(pending?1:0),problems,query_and_panel_restored:cleanup});
    }
  }
  const summary={planned:targets.length,scanned,peak,verified,removed,after_clear:clearProof,cleanup,
    skipped,transport,all_retained:!pilot&&!failed&&cleanup&&peak===targets.length&&verified===peak&&removed===peak};
  emit("SUMMARY",summary);
  if(failed)throw failed;
  need(cleanup,"CLEANUP_FAILED");
  return summary;
}

// Use only roster rows. The rehearsal must first demonstrate independent
// verification and removal of two real selections in this same document.
export async function gatedAudit(targets,ui,{emit=()=>{},stop=()=>false}={}){
  const pair=await auditMarks(targets,ui,{pilot:true,stop,emit:(k,v)=>emit("PILOT_"+k,v)});
  need(pair.cleanup&&pair.after_clear&&pair.peak===2&&pair.verified===2&&pair.removed===2,"PILOT");
  need(!stop(),"INTERRUPTED");
  emit("PILOT_OK",{marked:2,verified:2,removed:2,cleanup:true});
  return auditMarks(targets,ui,{emit,stop});
}
export function safeReason(e){
  return /^(?:SABY_MARK|COLD)_[A-Z0-9_]{1,90}$/.test(e?.message||"")?e.message:
    e?.name==="TimeoutError"?"timeout":"interaction_failed";
}
