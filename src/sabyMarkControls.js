// Shared pointer checks for the isolated Saby catalog experiment.
// Two non-mutating dismissal attempts, a single real click, then read-back.
import {setTimeout as delay} from "node:timers/promises";
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function need(ok,reason){if(!ok)throw Error("SABY_MARK_"+reason);}
export function readMarkCount(label){
  const text=String(label||"").replace(/\s+/gu," ").trim();
  if(/^(?:Отметить|Выбрать|Mark|Select)$/iu.test(text))return 0;
  const n=/^(?:Отмечено|Выбрано|Marked|Selected)\s*:?\s*(\d{1,6})$/iu.exec(text);
  return n?Number(n[1]):null;
}

// Run in the browser. The marker may be a decorative span whose parent
// checkbox cell actually receives pointer events. Never click the row,
// an overlapping sibling, a menu, or any location outside the marker.
export function markPoint(cell){
  if(!cell.isConnected)return {hit:"detached"};
  const boxes=[...cell.querySelectorAll('[data-qa="controls-CheckboxMarker"]')].filter(e=>
    e.isConnected&&e.getClientRects().length&&getComputedStyle(e).visibility==="visible"&&getComputedStyle(e).opacity!=="0");
  if(boxes.length!==1)return {hit:"marker_changed"};
  const box=boxes[0],r=box.getBoundingClientRect(),c=cell.getBoundingClientRect();
  const marker_pointer=getComputedStyle(box).pointerEvents!=="none";
  if(!r.width||!r.height||!c.width||!c.height)return {hit:"no_box",marker_pointer};
  let suggestion;
  function hitAt(x,y){
    if(x<0||y<0||x>=window.innerWidth||y>=window.innerHeight)return "outside";
    const e=document.elementFromPoint(x,y);
    if(!e)return "outside";
    // A portal can contain links to companies. Never click it. Only a
    // suggestion surface separate from the catalog can qualify for blur.
    const popup=e.closest('[data-qa="controls-suggestPopup"],[role="listbox"],[role="option"],[class*="uggest"]');
    if(popup&&!cell.contains(e)&&!popup.contains(cell)&&
      !e.closest('[data-qa="contractorMain-listBrowser__list"],[data-qa="controls-operationsPanelV"],[data-qa="export"],[role="menu"],[role="dialog"],[aria-modal="true"]')){
      suggestion=e.closest('[data-qa="controls-suggestPopup"]')?"wasaby":
        e.closest('[role="listbox"],[role="option"]')?"listbox":"suggest_class";
      return "suggestions";
    }
    if(e.closest('a[href],[data-qa="export"],[role="menuitem"],[aria-haspopup="menu"],[disabled],[inert],[aria-disabled="true"]'))return "other_control";
    if(e===cell)return "cell";
    if(e===box||box.contains(e))return "marker";
    if(cell.contains(e)&&e.contains(box))return "wrapper";
    if(e.closest('[data-qa="controls-operationsPanelV"],[role="toolbar"]'))return "toolbar";
    if(e.closest('[aria-busy="true"],[role="progressbar"],[class*="loading-indicator_overlay"]'))return "loading";
    if(e.closest('[role="dialog"],[role="tooltip"],[class*="Popup"]'))return "popup";
    return cell.contains(e)?"other_in_cell":"foreign";
  }
  let center="outside";
  for(const [fx,fy] of [[.5,.5],[.5,.25],[.5,.75],[.25,.5],[.75,.5]]){
    const x=Math.floor(r.left+r.width*fx),y=Math.floor(r.top+r.height*fy);
    if(x<=c.left||x>=c.right-1||y<=c.top||y>=c.bottom-1||x<=r.left||x>=r.right-1||y<=r.top||y>=r.bottom-1)continue;
    const hit=hitAt(x,y);
    if(fx===.5&&fy===.5)center=hit;
    if(!["cell","marker","wrapper"].includes(hit))continue;
    const position={x:x-c.left-cell.clientLeft,y:y-c.top-cell.clientTop};
    if(position.x<0||position.y<0)continue;
    return {hit,center,marker_pointer,position};
  }
  return {hit:center,center,marker_pointer,suggestion};
}

// Only the already identified company search may lose or regain focus.
// Never clear or replace the input, close a generic popup or select a hint.
export function searchFocus(el,{selector,stamp,expected,action}){
  const visible=e=>e.isConnected&&e.getClientRects().length&&
    getComputedStyle(e).visibility==="visible"&&getComputedStyle(e).opacity!=="0";
  const only=q=>[...document.querySelectorAll(q)].filter(visible);
  const fields=only(selector);
  if(location.origin!=="https://profile.saby.ru"||location.pathname!=="/page/company-list-prof"||
    location.search||location.hash||performance.timeOrigin!==stamp||fields.length!==1||fields[0]!==el||
    el.disabled||el.readOnly||el.value!==expected||!expected||
    el.closest('[inert],[aria-disabled="true"]')||
    only('[role="dialog"],[aria-modal="true"],[role="menu"],[data-qa="contractorCard-dialog-Stack"],[data-name="controls-FilterPanelPopup"],[data-qa="longOperations_history__popup"],[templateforlog="ContractorCard/Cards/ToolBar/SaveToFile"],input[type="password"],input[autocomplete="one-time-code"]').length)
    return "refused";
  const active=document.activeElement;
  if(active!==el&&active!==document.body&&active!==document.documentElement)return "foreign_focus";
  if(action==="blur"){
    if(active!==el)return "unfocused";
    el.blur();
    return "blur";
  }
  if(action==="focus"&&active!==el)el.focus({preventScroll:true});
  return document.activeElement===el&&el.value===expected?"focused":"refused";
}

// Each action requires fresh evidence of obstruction. A disappearing
// suggestion must not turn Escape into a command on a clean grid.
export async function dismissSuggestion({field,scope,method,obstructed}){
  const act=action=>field.evaluate(searchFocus,{...scope,action});
  if(!await obstructed())return "gone_or_remounted";
  if(method==="blur")return act("blur");
  need(method==="escape","DISMISS_METHOD");
  const focus=await act("focus");
  if(focus!=="focused")return focus;
  if(!await obstructed())return "gone_or_remounted";
  if(await act("check")!=="focused")return "focus_changed";
  await field.press("Escape",{timeout:2000});
  return "escape";
}

export function markFailure(e){
  const msg=String(e?.message||"");
  if(/not attached|detached|context was destroyed/i.test(msg))return "detached";
  if(/intercepts pointer events|does not receive pointer events/i.test(msg))return "intercepted";
  if(/not stable/i.test(msg))return "moving";
  if(/not visible|outside of the viewport/i.test(msg))return "hidden";
  if(/not enabled|disabled/i.test(msg))return "disabled";
  if(/waiting for scheduled navigations|click action done/i.test(msg))return "post_click_wait";
  return e?.name==="TimeoutError"?"timeout":"interaction_failed";
}

// Only the non-mutating trial can be retried. Never repeat an ambiguous
// click. Its sole acknowledgement is the actual row AND the panel count.
export async function tapMarkOnce({acquire,confirm,guard,record,readBack,emit,target,want,expected,wait=delay,dismiss}){
  const info={target,want,before:expected,expected:expected+(want?1:-1)};
  let dismissals=0,settled=false,blocked=false,retries=0;
  for(let attempt=1;attempt<=5&&retries<3;attempt++){
    if(attempt>1&&!settled)await wait(retries===1?1200:4200);
    settled=false;
    await guard();
    const h=await acquire();
    try{
      const cell=h.asElement();
      let p,reason,step="pin";
      try{
        if(!cell)reason="changed";
        else{
          step="scroll";
          await cell.scrollIntoViewIfNeeded({timeout:1800});
          step="hit";
          p=await cell.evaluate(markPoint);
          if(!p.position)reason=p.hit;
          else{
            step="trial";
            await cell.click({position:p.position,trial:true,timeout:2000});
          }
        }
      }catch(e){
        reason=markFailure(e);
        if(reason==="intercepted"&&cell){
          const current=await cell.evaluate(markPoint).catch(()=>null);
          if(current?.hit==="suggestions"){p=current;reason=current.hit;}
        }
      }
      if(!reason){
        await guard();
        step="recheck";
        if(!await confirm(cell))reason=await cell.evaluate(e=>e.isConnected)?"changed":"detached";
        else{
          const next=await cell.evaluate(markPoint);
          if(!next.position||!same(p.position,next.position)){
            reason=next.position?"moved":next.hit;
            p=next;
          }
        }
      }
      emit("CLICK_PROBE",{...info,attempt,step,hit:p?.hit,center:p?.center,marker_pointer:p?.marker_pointer,
        ready:!reason,reason,suggestion:p?.suggestion});
      blocked=reason==="suggestions"&&!!p?.suggestion;
      if(blocked&&dismiss&&dismissals<2){
        const method=dismissals++===0?"blur":"escape";
        await dismiss(cell,method,p.suggestion);
        settled=true;
        continue; // release the old handle even if the same node is still mounted
      }
      if(reason){retries++;continue;}
      const start=Date.now();
      let outcome="returned";
      record();
      try{await cell.click({position:p.position,timeout:5000});}
      catch(e){outcome=markFailure(e);}
      emit("CLICK",{...info,outcome,ms:Date.now()-start});
      const after=await readBack(info.expected);
      need(after.position===target&&after.count===info.expected&&after.checked===want,"CLICK_UNCONFIRMED");
      emit("CLICK_CONFIRMED",{target,marked:want,count:after.count,outcome});
      return after;
    }finally{await h.dispose();}
  }
  throw Error(blocked?"SABY_MARK_SUGGESTIONS_PERSIST":"SABY_MARK_CELL_NOT_ACTIONABLE");
}

