#!/usr/bin/env bash
# No checkout, service restart, research, import or export.
set -Eeuo pipefail
umask 077
trap 'rc=$?; echo "MARK_LAUNCH_ERROR line=$LINENO status=$rc"; exit "$rc"' ERR
cd /opt/regionalresearch
if [[ "$(id -un)" != regionalresearch || $# != 0 ]]; then
  echo "MARK_STOP expected regionalresearch user without arguments"
  exit 2
fi
rev=a440162b95caa97cb87f45b00438a06552689f1b
git cat-file -e "$rev^{commit}" || { echo MARK_BASE_MISSING; exit 1; }
test -d node_modules/playwright
test -d node_modules/xlsx
test -r .env
exec 8<data/.saby-ryazan-cold-20261217.lock
flock -n 8 || { echo MARK_COLD_BUSY; exit 1; }
exec 9<data/.saby-cold-confirm-20261217.lock
flock -n 9 || { echo MARK_CONFIRM_BUSY; exit 1; }
d=$(mktemp -d /tmp/rr-saby-marks.XXXXXXXX)
trap 'rm -rf -- "$d"' EXIT
unset NODE_OPTIONS NODE_PATH NODE_COMPILE_CACHE NODE_V8_COVERAGE
git archive "$rev" package.json src scripts test/saby-search-transport.test.js | tar -xf - -C "$d"
cat > "$d/src/sabyMarkRetention.js" <<'SABY_LOCAL_PRECHECK_0'
// A bounded, reversible selection experiment. No account data is imported.
// The two public legal entities also appear in the Saby Profile demo.
import {setTimeout as delay} from "node:timers/promises";
import {DIRECT_CATALOG_INPUT,activateDirectInput,liveDirectInput,pinDirectInput,readDirectSabyCatalog,returnedCatalogReady} from "./sabyDirectSearchCatalog.js";
import {isCatalogRoute} from "./sabyBulkCatalogUi.js";
import {observeSabySearchTransport} from "./sabySearchTransport.js";
import {submitSabyCompanySearch} from "./sabySearch.js";

const PAIR=Object.freeze(["0814131130","9705083130"]);
const ids=["A","B"];
function need(value,code){if(!value)throw Error("SABY_MARK_"+code);}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

export function readMarkCount(label){
  const text=String(label||"").replace(/\s+/gu," ").trim();
  if(/^(?:Отметить|Выбрать|Mark|Select)$/iu.test(text))return 0;
  const n=/^(?:Отмечено|Выбрано|Marked|Selected)\s*:?\s*(\d{1,6})$/iu.exec(text);
  return n?Number(n[1]):null;
}

// Executed within the same document. No substring matches in a founder,
// address, or title. Return just A/B flags, no company data or page text.
export function markSnapshot({pair,field,action=null}){
  if(location.origin!=="https://profile.saby.ru"||location.pathname!=="/page/company-list-prof"||
    location.search||location.hash||location.username||location.password)return null;
  const visible=e=>e.isConnected&&e.getClientRects().length&&e.getBoundingClientRect().width>0&&
    e.getBoundingClientRect().height>0&&getComputedStyle(e).visibility==="visible"&&getComputedStyle(e).opacity!=="0";
  const all=(scope,q)=>Array.from(scope.querySelectorAll(q)).filter(visible);
  const one=(scope,q)=>{const a=all(scope,q);return a.length===1?a[0]:null;};
  const list=one(document,'[data-qa="contractorMain-listBrowser__list"]');
  const input=one(document,field);
  if(!list||!input||input.disabled||input.readOnly||list.closest('[aria-busy="true"]')||
    all(document,'[data-qa="contractorCard-dialog-Stack"],[data-qa="longOperations_history__popup"],[data-name="controls-FilterPanelPopup"],[templateforlog="ContractorCard/Cards/ToolBar/SaveToFile"],input[type="password"],input[autocomplete="one-time-code"]').length||
    all(list,'[aria-busy="true"],[role="progressbar"],[class*="loading-indicator_overlay"]').length)return null;
  const panels=all(document,'[data-qa="controls-operationsPanelV"]');
  const counts=all(document,'[data-qa="controls-operations__simpleMultiSelector"]');
  const toggle=one(document,'[data-qa="toggleOperationsPanel"]');
  if(panels.length>1||counts.length>1||counts.some(c=>!panels[0]?.contains(c)))return null;
  const controls=[null,null],rows=[[],[]];
  const cells=all(list,'[data-qa="contractorMain-listBrowser__cellMain"]');
  if(!cells.length||cells.length>200)return null;
  let foreign=0,markers=0;
  for(const cell of cells){
    const row=cell.closest('[data-qa="row"]');
    if(!row||!list.contains(row)||one(row,'[data-qa="contractorMain-listBrowser__cellMain"]')!==cell)return null;
    const value=one(cell,'.contractor-common-Templates__mainCell_Inn')?.innerText.trim();
    const i=pair.indexOf(value);
    const box=one(row,'[data-qa="cell"].controls-Grid__row-cell-checkbox-default [data-qa="controls-CheckboxMarker"]');
    let flag=null;
    if(box){
      markers++;
      const yes=box.classList.contains("controls-CheckboxMarker__state-true");
      const no=box.classList.contains("controls-CheckboxMarker__state-false");
      if(yes!==no&&!box.closest('[aria-disabled="true"],[inert]')&&
        (!box.hasAttribute("aria-checked")||box.getAttribute("aria-checked")===String(yes)))flag=yes;
      if(yes&&i<0)foreign++;
    }
    if(i>=0){rows[i].push(flag);controls[i]=box;}
  }
  const query=input.value===""?-1:pair.indexOf(input.value)>=0?pair.indexOf(input.value):-2;
  const snapshot={doc:performance.timeOrigin,query,rows,foreign,markers,panel:!!panels.length,
    label:counts[0]?.innerText?.trim()||"",toggle:!!toggle};
  if(!action)return snapshot;
  // Do not retarget a replacement row after an asynchronous remount.
  if(JSON.stringify(snapshot)!==JSON.stringify(action.before))return null;
  const el=action.index===-1?toggle:controls[action.index];
  if(!el||el.closest('[data-qa="export"],[data-name="export"],a[href],[aria-disabled="true"],[inert]'))return null;
  if(action.index===-1)return el;
  if((action.index!==0&&action.index!==1)||(query!==action.index&&!(action.baseline&&query===-1))||
    rows[action.index].length!==1||typeof rows[action.index][0]!=="boolean"||
    foreign||!panels.length||!counts.length)return null;
  if(!action.cell)return el;
  const cell=el.closest('[data-qa="cell"].controls-Grid__row-cell-checkbox-default');
  const row=el.closest('[data-qa="row"]');
  const own=row&&one(row,'[data-qa="contractorMain-listBrowser__cellMain"]');
  if(!own||one(own,'.contractor-common-Templates__mainCell_Inn')?.innerText.trim()!==pair[action.index]||
    !cell||!visible(cell)||cell.closest('[data-qa="row"]')!==row||
    one(row,'[data-qa="cell"].controls-Grid__row-cell-checkbox-default')!==cell||
    one(cell,'[data-qa="controls-CheckboxMarker"]')!==el||
    cell.querySelector('a[href],[data-qa="export"],[data-name="export"],[role="menuitem"],[aria-haspopup="menu"]')||
    el.closest('[disabled],[aria-disabled="true"],[inert]'))return null;
  if(action.baseline){
    const name=String((one(own,".contractor-common-Templates__mainCell_line")||own).innerText||"").split(pair[action.index])[0].trim();
    if(query!==-1||name.length<2||name.length>300||
      /(?:^|[^\p{L}])(?:филиал(?:а|ы|ов|е|у)?|подразделени(?:е|я|й|и|ю|ем)|представительств(?:о|а))(?=$|[^\p{L}])/iu.test(name))return null;
  }
  return action.pinned?cell===action.pinned:cell;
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
export async function tapMarkOnce({acquire,confirm,guard,record,readBack,emit,target,want,expected,wait=delay,dismiss,baseline=false}){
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
        ready:!reason,reason,suggestion:p?.suggestion,baseline});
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
      const index=target==="A"?0:1;
      need(after.query===(baseline?-1:index)&&after.count===info.expected&&
        after.flags[index]===want,"CLICK_UNCONFIRMED");
      emit("CLICK_CONFIRMED",{target,marked:want,count:after.count,outcome});
      return after;
    }finally{await h.dispose();}
  }
  throw Error(blocked?"SABY_MARK_SUGGESTIONS_PERSIST":"SABY_MARK_CELL_NOT_ACTIONABLE");
}

export function createMarkUI(page,{check=async()=>{},emit=()=>{},timeout=18000}={}){
  const args={pair:PAIR,field:DIRECT_CATALOG_INPUT};
  let doc,scope,initialGrid,initialPair;
  const guard=async()=>{
    await check();
    need(isCatalogRoute(page),"ROUTE");
    if(doc!==undefined)need(await page.evaluate(()=>performance.timeOrigin)===doc,"DOCUMENT_CHANGED");
  };
  const read=async()=>{
    need(isCatalogRoute(page),"ROUTE");
    const s=await page.evaluate(markSnapshot,args);
    if(!s)return null;
    if(doc!==undefined)need(doc===s.doc,"DOCUMENT_CHANGED");
    need(s.query!==-2,"UNEXPECTED_QUERY");
    need(!s.foreign,"FOREIGN_MARK");
    const count=readMarkCount(s.label);
    need(count===null||count<=2,"FOREIGN_COUNT");
    return s;
  };
  async function stable(test,code){
    const end=Date.now()+timeout;
    let last=null;
    do{
      const s=await read();
      if(s&&await test(s)){
        if(same(last,s))return s;
        last=s;
      }else last=null;
      await delay(350);
    }while(Date.now()<end);
    throw Error("SABY_MARK_"+code);
  }
  async function toggle(before){
    const index=-1;
    await guard();
    const h=await page.evaluateHandle(markSnapshot,{...args,action:{before,index}});
    try{
      const element=h.asElement();
      need(element,"CONTROL_CHANGED");
      await element.click({timeout:5000});
    }finally{await h.dispose();}
  }
  const catalog=async (index,requireExact=true)=>{
    const v=await readDirectSabyCatalog(page,PAIR[index]||"");
    if(!returnedCatalogReady(v)||v.documentStamp!==doc||!v.visibleRows||v.explicitEmpty)return null;
    const key=[v.rawChips,v.defaults,v.restrictions];
    if(scope!==undefined)need(same(scope,key),"FILTER_CHANGED");
    if(index>=0&&(!v.inputExact||(requireExact&&(v.targetCells!==1||v.rows.length!==1||v.rows[0].branch))))return null;
    if(index===-1&&!v.inputEmpty)return null;
    return {key,grid:v.gridStamp};
  };
  const view=s=>({query:s.query,count:readMarkCount(s.label),flags:s.rows.map(r=>r.length===1?r[0]:null)});
  const ready=s=>s.panel&&readMarkCount(s.label)!==null&&s.markers>0;
  const exact=(s,i)=>s.rows[i].length===1&&typeof s.rows[i][0]==="boolean";
  const observe=async(i,code)=>{
    const s=await stable(v=>ready(v)&&v.query===i&&(i<0||exact(v,i)),code);
    need(await catalog(i),"GRID_UNCONFIRMED");
    return s;
  };
  return {
    async start(){
      await guard();
      const s=await stable(v=>v.query===-1,"BASELINE");
      need(!s.panel&&!s.label&&!s.markers&&s.toggle,"EXISTING_SELECTION_MODE");
      doc=s.doc;
      const base=await catalog(-1);
      need(base,"BASELINE_GRID");
      scope=base.key;
      await toggle(s);
      const opened=await observe(-1,"PANEL");
      need(readMarkCount(opened.label)===0&&opened.rows.flat().every(x=>x===false),"EXISTING_SELECTION");
      initialGrid=base.grid;
      initialPair=exact(opened,0)&&exact(opened,1);
      return view(opened);
    },
    async search(index){
      need(index===0||index===1,"TARGET");
      await guard();
      const before=await stable(ready,"SEARCH_BASE");
      // We may need to leave ambiguous results to release a different
      // previously confirmed row. Only a verified target can be clicked.
      const prior=await catalog(before.query,false);
      need(prior,"SEARCH_SCOPE");
      if(before.query===index)return view(await observe(index,"CURRENT_GRID"));
      const inn=PAIR[index],previousInn=PAIR[before.query]||"";
      const field=page.locator(DIRECT_CATALOG_INPUT).filter({visible:true});
      const tx=observeSabySearchTransport(page,inn,{armed:false});
      try{
        const activate=(el,afterFill)=>activateDirectInput(el,{stamp:doc,expected:inn,previousInn,afterFill,dispatchSeen:tx.hasExactInnEvidence});
        const sent=await submitSabyCompanySearch(page,inn,{
          isListRoute:()=>isCatalogRoute(page),findSearch:async()=>({field:await field.count()===1?field:null}),
          maxAttempts:1,pinInput:f=>pinDirectInput(f,doc),prepareInput:f=>activate(f,false),
          checkInput:async f=>(await activate(f,true))==="exact",
          beforeFirstFill:()=>tx.arm(),dispatchSeen:tx.hasExactInnEvidence
        });
        need(sent.ok,"SEARCH_INPUT");
        // The unfiltered top page may already contain the target, even
        // while a new query is still in flight. Wait for grid turnover.
        const s=await stable(async v=>{
          if(!ready(v)||v.query!==index||!exact(v,index))return false;
          const current=await catalog(index);
          return !!current&&current.grid!==prior.grid;
        },"NO_UNIQUE_CHANGED_RESULT");
        const now=await catalog(index);
        need(now&&now.grid!==prior.grid,"STALE_GRID");
        const wire=tx.dispatch();
        emit("QUERY",{target:ids[index],sent:wire.exact_dispatch_observed,transport:wire.status,method:sent.method==="observed_dispatch"?"observed_dispatch":"submitted",
          exact:true,marked:s.rows[index][0],count:readMarkCount(s.label)});
        need(!["http_failed","http_non_success"].includes(wire.status),"HTTP");
        // Repeat queries may come from the SPA cache. Report this distinctly.
        return {...view(s),sent:wire.exact_dispatch_observed};
      }finally{tx.stop();}
    },
    async set(index,want,expected,record,baseline=false){
      need(index===0||index===1,"TARGET");
      const query=baseline?-1:index;
      const s=await observe(query,"ROW");
      need(exact(s,index)&&s.rows[index][0]===!want&&readMarkCount(s.label)===expected,"STALE_MARK");
      const grid=await catalog(query);
      need(grid,"GRID_BEFORE_CLICK");
      if(baseline)need(initialPair&&grid.grid===initialGrid&&exact(s,0)&&exact(s,1)&&
        s.rows.flat().filter(Boolean).length===expected,"INITIAL_PAIR_UNAVAILABLE");
      const action={before:s,index,cell:true,baseline};
      const confirm=async pinned=>(await catalog(query))?.grid===grid.grid&&
        await page.evaluate(markSnapshot,{...args,action:{...action,pinned}})===true;
      const dismiss=async(cell,method,suggestion)=>{
        await guard();
        const field=await pinDirectInput(page.locator(DIRECT_CATALOG_INPUT).filter({visible:true}),doc);
        need(field,"DISMISS_FIELD");
        let result;
        try{
          result=await dismissSuggestion({field,method,scope:{selector:DIRECT_CATALOG_INPUT,stamp:doc,expected:PAIR[index]},
            obstructed:async()=>{
              if(!await confirm(cell))return false;
              const p=await cell.evaluate(markPoint);
              return p.hit==="suggestions"&&!!p.suggestion&&!p.position;
            }});
        }finally{await field.dispose();}
        emit("SUGGEST",{target:ids[index],method,suggestion,result});
        need(!["foreign_focus","refused","focus_changed"].includes(result),"DISMISS_UNSAFE");
        await delay(method==="blur"?750:1000);
        // After a Wasaby redraw an equivalent new cell is OK, but a
        // different INN, query, filter, mark or total is never OK.
        const after=await stable(v=>ready(v),"DISMISS_WAIT");
        const fresh=await catalog(after.query,false);
        const unchanged=same(s,after)&&fresh?.grid===grid.grid;
        emit("RECHECK",{target:ids[index],query_same:after.query===index,query_empty:after.query===-1,
          grid_same:fresh?.grid===grid.grid,mark_same:exact(after,index)&&after.rows[index][0]===!want,
          count:readMarkCount(after.label),unchanged:!!unchanged});
        if(after.query===-1&&fresh?.grid===initialGrid&&readMarkCount(after.label)===expected)
          throw Error("SABY_MARK_DISMISS_RESET_QUERY");
        need(unchanged,"DISMISS_STATE_CHANGED");
      };
      return tapMarkOnce({
        target:ids[index],want,expected,guard,record,emit,confirm,baseline,dismiss:baseline?undefined:dismiss,
        acquire:()=>page.evaluateHandle(markSnapshot,{...args,action}),
        readBack:async count=>{
          let last;
          try{
            const after=await stable(v=>{
              last=view(v);
              return ready(v)&&v.query===query&&exact(v,index)&&v.rows[index][0]===want&&last.count===count;
            },"CLICK_UNCONFIRMED");
            need((await catalog(query))?.grid===grid.grid,"GRID_AFTER_CLICK");
            return view(after);
          }catch(e){
            emit("CLICK_UNCONFIRMED",{target:ids[index],want,expected:count,
              query_matches:last?.query===query,marked:last?.flags[index]??null,count:last?.count??null});
            throw e;
          }
        }
      });
    },
    async clear(){
      await guard();
      const before=await stable(ready,"CLEAR_BASE");
      if(before.query===-1)return view(before);
      const prior=await catalog(before.query,false);
      need(prior,"CLEAR_SCOPE");
      const h=await pinDirectInput(page.locator(DIRECT_CATALOG_INPUT).filter({visible:true}),doc);
      need(h,"CLEAR_FIELD");
      try{
        need(await h.inputValue()===PAIR[before.query],"CLEAR_CHANGED");
        await h.fill("",{timeout:5000});
        need(isCatalogRoute(page)&&await h.evaluate(liveDirectInput,{selector:DIRECT_CATALOG_INPUT,stamp:doc,expected:""}),"CLEAR_CHANGED");
        await h.press("Enter",{timeout:6000});
      }finally{await h.dispose();}
      const end=Date.now()+timeout;
      do{
        const now=await catalog(-1);
        if(now&&now.grid!==prior.grid)return view(await observe(-1,"CLEAR_RESULT"));
        await delay(350);
      }while(Date.now()<end);
      throw Error("SABY_MARK_CLEAR_STALE");
    },
    async close(){
      const s=await observe(-1,"END");
      need(readMarkCount(s.label)===0&&!s.rows.flat().includes(true),"NOT_EMPTY");
      if(s.toggle){
        await toggle(s);
        await stable(x=>!x.panel&&!x.label&&!x.markers&&x.query===-1,"CLOSE");
      }
    }
  };
}

// A counter cannot identify the marked rows. Re-query each separate INN
// after clearing the search and require its own checked marker at count 2.
export async function testMarkRetention(ui,emit=()=>{}){
  const touched=new Set();
  const baselineMarks=[];
  let started=false,stage="baseline",failure,report,cleanup;
  const requireState=(s,i,flag,count)=>{
    need(s.query===i&&s.flags[i]===flag&&s.count===count,"MISMATCH_"+stage.toUpperCase());
  };
  const log=(event,s)=>emit(event,{count:s.count,A:s.flags[0],B:s.flags[1]});
  // If a hint cannot be dismissed at all, the two public companies
  // may both be present in the original list. This alternative measures
  // retention only. Never count it as collecting both while filtered.
  const change=async(i,want,count)=>{
    let attempted=false;
    const record=()=>{attempted=true;if(want)touched.add(i);};
    try{return await ui.set(i,want,count,record);}
    catch(e){
      if(attempted||!["SABY_MARK_SUGGESTIONS_PERSIST","SABY_MARK_DISMISS_RESET_QUERY"].includes(e.message))throw e;
      const base=await ui.clear();
      need(base.query===-1&&base.count===count&&base.flags[i]===!want&&
        base.flags.every(x=>typeof x==="boolean")&&base.flags.filter(Boolean).length===count,"BASELINE_PAIR_CHANGED");
      emit("BASELINE_ONLY",{target:ids[i],want,count,reason:e.message});
      const marked=await ui.set(i,want,count,record,true);
      need(marked.query===-1&&marked.count===count+(want?1:-1)&&marked.flags[i]===want,"BASELINE_UNCONFIRMED");
      if(!want)return marked;
      baselineMarks.push(ids[i]);
      return ui.search(i);
    }
  };
  try{
    const initial=await ui.start();
    need(initial.count===0&&initial.query===-1,"BASELINE");
    started=true;
    log("BASELINE",initial);
    for(const i of [0,1]){
      stage="search_"+ids[i];
      const found=await ui.search(i);
      log("BEFORE_"+ids[i],found);
      requireState(found,i,false,i);
      need(found.sent===true,"DISPATCH_"+ids[i]);
      stage="mark_"+ids[i];
      const marked=await change(i,true,i);
      log("AFTER_"+ids[i],marked);
      requireState(marked,i,true,i+1);
    }
    stage="return_A";
    const returned=await ui.search(0);
    log("RETURN_A",returned);
    requireState(returned,0,true,2);
    stage="clear";
    const cleared=await ui.clear();
    log("CLEARED",cleared);
    need(cleared.query===-1&&cleared.count===2&&!cleared.flags.includes(false),"LOST_ON_CLEAR");
    for(const i of [1,0]){
      stage="verify_"+ids[i];
      const found=await ui.search(i);
      log("VERIFY_"+ids[i],found);
      requireState(found,i,true,2);
    }
    report={tested:2,after_switch:true,after_clear:true,both_rows_checked:true,
      accumulated_in_search:baselineMarks.length===0,baseline_marks:baselineMarks};
  }catch(e){failure=e;}
  finally{
    if(started){
      const failed=[];
      function remember(step,e){
        failed.push(step);
        failure??=e;
      }
      for(const i of touched){
        try{
          const s=await ui.search(i);
          need(s.query===i&&typeof s.flags[i]==="boolean","CLEANUP_TARGET");
          if(s.flags[i]){
            need(s.count>0&&s.count<=touched.size,"CLEANUP_COUNT");
            const after=await change(i,false,s.count);
            log("REMOVED_"+ids[i],after);
            need(after.flags[i]===false&&after.count===s.count-1,"CLEANUP_ROW");
          }
        }catch(e){remember("restore_"+ids[i],e);}
      }
      try{
        const s=await ui.clear();
        need(s.query===-1&&s.count===0&&!s.flags.includes(true),"CLEANUP_SELECTION");
        await ui.close();
      }catch(e){remember("restore_search",e);}
      cleanup=failed.length?{verified:false,failed}:{verified:true,marked:0,query_empty:true};
      emit("CLEANUP",cleanup);
    }
  }
  if(failure){
    emit("INCONCLUSIVE",{stage,cleanup:cleanup?.verified??null});
    throw failure;
  }
  return {...report,cleanup:cleanup.verified};
}
SABY_LOCAL_PRECHECK_0
cat > "$d/test/saby-mark-retention.test.js" <<'SABY_LOCAL_PRECHECK_1'
import test from "node:test";
import assert from "node:assert/strict";
import {createMarkUI,testMarkRetention,readMarkCount} from "../src/sabyMarkRetention.js";
import {CATALOG} from "../src/sabyBulkCatalogUi.js";

import vm from "node:vm";
import {markSnapshot} from "../src/sabyMarkRetention.js";

// A minimal rendered grid for checking the DOM guard without a browser.
function fakeGrid(){
  const nodes=()=>({
    isConnected:true,getClientRects:()=>[1],getBoundingClientRect:()=>({width:8,height:8}),
    querySelectorAll(q){return this.children?.[q]||[];},closest:()=>null,
    hasAttribute:()=>false
  });
  const a="0814131130",b="9705083130",field="#query",input={...nodes(),value:a};
  const cells=[],markers=[],list={...nodes(),contains:()=>true,
    children:{'[data-qa="contractorMain-listBrowser__cellMain"]':cells}};
  function add(value,marked){
    const box={...nodes(),classList:{contains:c=>c==="controls-CheckboxMarker__state-"+marked}};
    const row=nodes(),cell={...nodes(),innerText:"Учредитель "+a,
      closest:q=>q==='[data-qa="row"]'?row:null,children:{'.contractor-common-Templates__mainCell_Inn':[{...nodes(),innerText:value}]}};
    const sel='[data-qa="cell"].controls-Grid__row-cell-checkbox-default';
    const mark={...nodes(),closest:q=>q==='[data-qa="row"]'?row:null,querySelector:()=>null,
      children:{'[data-qa="controls-CheckboxMarker"]':[box]}};
    box.closest=q=>q===sel?mark:q==='[data-qa="row"]'?row:null;
    row.children={[sel]:[mark],'[data-qa="contractorMain-listBrowser__cellMain"]':[cell],
      '[data-qa="cell"].controls-Grid__row-cell-checkbox-default [data-qa="controls-CheckboxMarker"]':[box]};
    cells.push(cell);markers.push(box);
  }
  add("4718000935",false);add(a,false);
  const document={...nodes(),children:{
    [field]:[input],'[data-qa="contractorMain-listBrowser__list"]':[list],
    '[data-qa="controls-operationsPanelV"]':[{...nodes(),contains:()=>true}],
    '[data-qa="controls-operations__simpleMultiSelector"]':[{...nodes(),innerText:"Отметить"}]
  }};
  const scope={document,performance:{timeOrigin:1234},location:new URL(CATALOG),
    getComputedStyle:()=>({opacity:"1",visibility:"visible"})};
  const read=action=>vm.runInNewContext("("+markSnapshot.toString()+")(args)",{...scope,args:{pair:[a,b],field,action}});
  return {input,scope,markers,read,add};
}
test("a related entity mentioning the queried INN cannot capture a mark",()=>{
  const {read,markers}=fakeGrid();
  const before=read();
  assert.equal(before.rows[0][0],false);
  assert.equal(read({before,index:0}),markers[1]);
  assert.equal(read({before,index:1}),null);
});
test("the cell must be unique, attached to its own INN and unchanged after trial",()=>{
  const {read,markers}=fakeGrid(),before=read(),act={before,index:0,cell:true};
  const cell=read(act);
  assert.ok(cell);
  assert.equal(read({...act,pinned:cell}),true);
  assert.equal(read({...act,pinned:{}}),false);
  cell.querySelector=()=>({}); // nested unrelated action
  assert.equal(read(act),null);
  cell.querySelector=()=>null;
  const row=markers[0].closest('[data-qa="row"]');
  const orig=markers[1].closest;
  markers[1].closest=q=>q==='[data-qa="row"]'?row:orig(q);
  assert.equal(read(act),null);
});
test("a second branch or changed query invalidates the previously pinned click",()=>{
  const {read,add,input}=fakeGrid(),before=read();
  input.value="9705083130";
  assert.equal(read({before,index:0}),null);
  input.value="0814131130";
  add(input.value,false);
  assert.equal(read().rows[0].length,2);
  assert.equal(read({before,index:0}),null);
});
test("detect foreign marks and reject a different document or origin",()=>{
  const {scope,read,add}=fakeGrid();
  add("4718000935",true);
  assert.equal(read().foreign,1);
  const before=read();
  scope.performance.timeOrigin++;
  assert.equal(read({before,index:0}),null);
  scope.location=new URL("https://example.invalid/page/company-list-prof");
  assert.equal(read(),null);
});

test("only explicit numeric totals are evidence",()=>{
  for(const [text,n] of [["Отметить",0],["Отмечено\u00a01",1],["Выбрано: 2",2],
      ["Marked 2",2],["Mark",0],["Отмечено все",null],["",null],["Найдено 2",null]])
    assert.equal(readMarkCount(text),n);
});
function mock(fault=""){
  const flags=[false,false],writes=[],events=[];
  let query=-1,n=0,cleared=false,closed=false;
  const state=()=>({query,count:flags.filter(Boolean).length,flags:flags.slice()});
  const ui={
    start:async()=>fault==="initial"?{query:-1,count:1}:state(),
    search:async i=>{
      n++;query=i;
      if(fault==="reset"&&n===2)flags[0]=false;
      if(fault==="timeout"&&n===2)throw Error("TIMEOUT");
      const s=state();
      if(fault==="counter"&&n===3)s.flags[0]=false;
      if(fault==="swapped"&&n===2)s.flags[1]=true;
      if(fault==="ambiguous"&&n===2)s.flags[1]=null;
      if(fault==="stale"&&n===2)s.query=0;
      if(fault==="cached_B"&&cleared&&n===4)s.flags[1]=false;
      return {...s,sent:fault!=="no_send"&&n<=2};
    },
    set:async(i,want,count,record,baseline=false)=>{
      if(!baseline&&i===1&&["suggestions","missing_in_baseline"].includes(fault))throw Error("SABY_MARK_SUGGESTIONS_PERSIST");
      if(baseline)assert.equal(query,-1);
      assert.equal(state().count,count);
      assert.equal(flags[i],!want);
      if(!want&&(fault==="cleanup"||fault==="cleanup_A"&&i===0))throw Error("CLEANUP");
      record();
      writes.push([i,want]);flags[i]=want;
      if(fault==="obscured_after_action"&&want)throw Error("SABY_MARK_SUGGESTIONS_PERSIST");
      if(fault==="interrupted"&&want)throw Error("INTERRUPTED_CLICK");
      return state();
    },
    clear:async()=>{
      query=-1;cleared=true;
      if(fault==="clear")flags.fill(false);
      if(fault==="missing_in_baseline")return {...state(),flags:[null,false]};
      return state();
    },
    close:async()=>{assert.equal(flags.some(Boolean),false);closed=true;}
  };
  return {run:()=>testMarkRetention(ui,(k,v)=>events.push([k,v])),flags,writes,events,closed:()=>closed};
}
test("A B A and two exact rechecks after empty search, then release only our marks",async()=>{
  const t=mock();
  assert.equal((await t.run()).after_switch,true);
  assert.deepEqual(t.writes,[[0,true],[1,true],[0,false],[1,false]]);
  assert.equal(t.closed(),true);
});
for(const fault of ["initial","no_send","reset","timeout","counter","swapped","ambiguous","stale","cached_B","interrupted","clear","cleanup"]){
  test("never report verified retention on "+fault,async()=>{
    const t=mock(fault);
    await assert.rejects(t.run());
    if(fault!=="cleanup")assert.deepEqual(t.flags,[false,false]);
    if(["initial","no_send"].includes(fault))assert.equal(t.writes.length,0);
    if(["reset","swapped","ambiguous","timeout","stale"].includes(fault))
      assert.equal(t.writes.some(([i])=>i===1),false);
    if(fault==="cleanup")assert.equal(t.events.at(-1)[1].cleanup,false);
  });
}

import {markPoint,tapMarkOnce,markFailure} from "../src/sabyMarkRetention.js";

function hitFixture(top){
  const node=(l,t,w,h)=>({isConnected:true,clientLeft:1,clientTop:1,getClientRects:()=>[1],
    getBoundingClientRect:()=>({left:l,top:t,width:w,height:h,right:l+w,bottom:t+h}),
    contains:()=>false,closest:()=>null});
  const marker=node(30,40,16,16),cell=node(20,30,36,36);
  const overlay={closest:q=>q.includes("toolbar")?{}:null};
  cell.querySelectorAll=()=>[marker];
  const scope={cell,window:{innerWidth:100,innerHeight:100},
    getComputedStyle:()=>({visibility:"visible",opacity:"1",pointerEvents:"none"}),
    document:{elementFromPoint:(x,y)=>top({cell,marker,overlay,x,y})}};
  return vm.runInNewContext("("+markPoint.toString()+")(cell)",scope);
}
test("a non-interactive marker is reachable via its own checkbox cell",()=>{
  const v=hitFixture(({cell})=>cell);
  assert.equal(v.marker_pointer,false);
  assert.equal(v.hit,"cell");
  assert.equal(v.position.x,17);assert.equal(v.position.y,17);
});
test("only an unobscured point inside the original marker is admissible",()=>{
  const v=hitFixture(({y,marker,overlay})=>y<48?marker:overlay);
  assert.equal(v.center,"toolbar");assert.equal(v.hit,"marker");
  assert.equal(v.position.y,13);
  assert.equal(hitFixture(({overlay})=>overlay).position,undefined);
});
test("Playwright errors are reduced to a fixed vocabulary",()=>{
  for(const [text,reason] of [["div intercepts pointer events","intercepted"],["Element is not attached","detached"],
    ["element is not stable","moving"],["element is not visible","hidden"],["not enabled","disabled"],
    ["click action done","post_click_wait"],["private value","timeout"]])
    assert.equal(markFailure({message:text+" PRIVATE",name:"TimeoutError"}),reason);
});
function scriptedClick(fault){
  const log=[],calls={trial:0,click:0,record:0,dispose:0,read:0};
  const err=()=>Object.assign(Error("PRIVATE"),{name:"TimeoutError"});
  const cell={
    scrollIntoViewIfNeeded:async()=>{},
    evaluate:async()=>fault==="overlay"?{hit:"popup"}:{hit:"cell",marker_pointer:false,position:{x:4,y:3}},
    click:async opts=>{
      assert.equal(opts.force,undefined);
      if(opts.trial){
        calls.trial++;
        if(fault==="intercept"&&calls.trial===1)throw Error("PRIVATE intercepts pointer events");
      }else{
        calls.click++;
        assert.equal(calls.record,1);
        if(fault.startsWith("timeout"))throw err();
      }
    }
  };
  return {calls,log,run:()=>tapMarkOnce({
    target:"B",want:true,expected:1,wait:async()=>{},guard:async()=>{},
    acquire:async()=>({asElement:()=>cell,dispose:async()=>{calls.dispose++;}}),
    confirm:async pinned=>pinned===cell&&fault!=="changed"&&!(fault==="remount"&&calls.trial===1),
    record:()=>{calls.record++;},emit:(k,v)=>log.push([k,v]),
    readBack:async count=>{
      calls.read++;assert.equal(count,2);
      return {query:1,flags:[null,fault!=="timeout_no_flag"],count:fault==="timeout_no_count"?1:2};
    }
  })};
}
for(const fault of ["intercept","remount"]){
  test("rebind during trial only on "+fault,async()=>{
    const r=scriptedClick(fault);
    assert.equal((await r.run()).count,2);
    assert.deepEqual(r.calls,{trial:2,click:1,record:1,dispose:2,read:1});
    assert.ok(!JSON.stringify(r.log).includes("PRIVATE"));
  });
}
for(const fault of ["overlay","changed"]){
  test("no real click when "+fault+" persists",async()=>{
    const r=scriptedClick(fault);
    await assert.rejects(r.run(),/CELL_NOT_ACTIONABLE/);
    assert.equal(r.calls.record,0);assert.equal(r.calls.click,0);assert.equal(r.calls.dispose,3);
  });
}
for(const fault of ["timeout_confirmed","timeout_no_count","timeout_no_flag"]){
  test("reconcile ambiguous click once without replay: "+fault,async()=>{
    const r=scriptedClick(fault);
    if(fault==="timeout_confirmed")assert.equal((await r.run()).count,2);
    else await assert.rejects(r.run(),/CLICK_UNCONFIRMED/);
    assert.deepEqual(r.calls,{trial:1,click:1,record:1,dispose:1,read:1});
    assert.ok(!JSON.stringify(r.log).includes("PRIVATE"));
  });
}
test("a cleanup failure on A does not block release of a separately confirmed B",async()=>{
  const t=mock("cleanup_A");
  await assert.rejects(t.run());
  assert.deepEqual(t.flags,[true,false]);
  assert.equal(t.closed(),false);
  assert.equal(t.events.at(-1)[1].cleanup,false);
});

import {searchFocus,dismissSuggestion} from "../src/sabyMarkRetention.js";
test("a detached Wasaby suggestion over a checkbox is not a click target",()=>{
  const parent={contains:()=>false};
  const v=hitFixture(()=>({closest:q=>q.includes('controls-suggestPopup')?parent:null}));
  assert.equal(v.hit,"suggestions");assert.equal(v.suggestion,"wasaby");assert.equal(v.position,undefined);
});
test("an option inside the catalog is not treated as a dismissible portal",()=>{
  const parent={contains:()=>false};
  const v=hitFixture(()=>({closest:q=>q.includes('listbox')||q.includes("contractorMain-listBrowser__list")?parent:null}));
  assert.notEqual(v.hit,"suggestions");assert.equal(v.position,undefined);
});
function searchFixture(fault){
  const events=[];
  const root={},other={};
  const el={value:"0814131130",isConnected:true,closest:()=>null,getClientRects:()=>[1],
    blur(){events.push("blur");doc.activeElement=root;},focus(){events.push("focus");doc.activeElement=el;}};
  const scope={selector:"#exact",stamp:99,expected:el.value};
  const doc={body:root,documentElement:{},activeElement:el,
    querySelectorAll:q=>q==="#exact"?(fault==="duplicate"?[el,el]:[el]):fault==="dialog"?[el]:[]};
  const env={document:doc,performance:{timeOrigin:99},location:new URL(CATALOG),
    getComputedStyle:()=>({opacity:"1",visibility:"visible"})};
  if(fault==="foreign_focus")doc.activeElement=other;
  if(fault==="query")el.value="9705083130";
  if(fault==="route")env.location.hash="#other";
  if(fault==="document")env.performance.timeOrigin++;
  const field={
    evaluate:async(fn,opts)=>{
      assert.equal(fn,searchFocus);
      return vm.runInNewContext("("+fn.toString()+")(el,opts)",{...env,el,opts});
    },
    press:async key=>{assert.equal(doc.activeElement,el);events.push(key);}
  };
  return {events,run:(method,obstructed=async()=>true)=>dismissSuggestion({field,scope,method,obstructed})};
}
test("blur is scoped to the exact search field and Escape is only sent after reproof",async()=>{
  const f=searchFixture();
  assert.equal(await f.run("blur"),"blur");
  assert.deepEqual(f.events,["blur"]);
  assert.equal(await f.run("escape"),"escape");
  assert.deepEqual(f.events,["blur","focus","Escape"]);
});
test("an overlay disappearing during focus does not send an Escape into the normal list",async()=>{
  const f=searchFixture();
  let n=0;
  await f.run("blur");
  assert.equal(await f.run("escape",async()=>++n===1),"gone_or_remounted");
  assert.deepEqual(f.events,["blur","focus"]);
});
for(const fault of ["foreign_focus","query","document","dialog","duplicate","route"]){
  test("suggestions: no focus or key action on "+fault,async()=>{
    const f=searchFixture(fault);
    for(const action of ["blur","escape"])assert.ok(["refused","foreign_focus"].includes(await f.run(action)));
    assert.deepEqual(f.events,[]);
  });
}
test("a persistent suggestion allows only the separate retention result",async()=>{
  const t=mock("suggestions"),r=await t.run();
  assert.equal(r.after_switch,true);assert.equal(r.accumulated_in_search,false);
  assert.deepEqual(r.baseline_marks,["B"]);assert.equal(r.cleanup,true);
  assert.deepEqual(t.writes,[[0,true],[1,true],[0,false],[1,false]]);
});
test("no baseline fallback for an ambiguous delivered click",async()=>{
  const t=mock("obscured_after_action");
  await assert.rejects(t.run(),/SUGGESTIONS_PERSIST/);
  assert.deepEqual(t.writes,[[0,true],[0,false]]);
  assert.ok(!t.events.some(([k])=>k==="BASELINE_ONLY"));
});
test("selection in the original list cannot be substituted if the other owner is missing",async()=>{
  const t=mock("missing_in_baseline");
  await assert.rejects(t.run(),/BASELINE_PAIR_CHANGED/);
  assert.deepEqual(t.writes,[[0,true],[0,false]]);
});
test("a cleared query cannot authorize a mark without an explicit baseline proof",()=>{
  const {input,read}=fakeGrid();
  input.value="";
  const before=read();
  assert.equal(read({before,index:0,cell:true}),null);
  assert.ok(read({before,index:0,cell:true,baseline:true}));
});

// Everything is fulfilled locally including the company search requests.
// Neither the app, the Saby login nor a user profile is used by this test.
test("browser: suggestions covering A and B, delayed search, redraw, selection, clear and undo",{
  skip:process.env.SABY_CATALOG_BROWSER_FIXTURES!=="1",timeout:80000
},async()=>{
  const {chromium}=await import("playwright");
  const browser=await chromium.launch();
  try{
    const ctx=await browser.newContext({acceptDownloads:false,serviceWorkers:"block"});
    const page=await ctx.newPage(),out=[];
    await ctx.route("**/*",route=>{
      const req=route.request();
      if(req.url()===CATALOG&&req.isNavigationRequest())
        return route.fulfill({contentType:"text/html",body:fixture});
      if(req.url()===new URL("/fixture",CATALOG).href&&req.method()==="POST")
        return route.fulfill({body:"ok"});
      out.push(req.resourceType());return route.abort();
    });
    await page.goto(CATALOG);
    const log=[];
    const ui=createMarkUI(page,{timeout:4500,emit:(k,v)=>log.push([k,v])});
    const result=await testMarkRetention(ui);
    assert.equal(result.cleanup,true);
    assert.equal(result.accumulated_in_search,true);
    assert.ok(log.some(([k,v])=>k==="SUGGEST"&&v.target==="A"&&v.result==="blur"));
    assert.ok(log.some(([k,v])=>k==="SUGGEST"&&v.target==="B"&&v.result==="escape"));
    assert.ok(log.filter(([k])=>k==="RECHECK").every(([,v])=>v.unchanged));
    assert.deepEqual(out.filter(v=>v!=="other"),[]);
    const searches=log.filter(([k])=>k==="QUERY");
    assert.ok(searches.length>=5&&searches.every(([,s])=>s.sent));
    assert.equal(log.filter(([k])=>k==="CLICK_CONFIRMED").length,4);
    assert.ok(log.some(([k,v])=>k==="CLICK_PROBE"&&v.ready&&v.target==="B"&&v.marker_pointer===false&&v.hit==="cell"));
    assert.deepEqual(await page.evaluate(()=>window.actions),["open","A+","B+","A-","B-","close"]);
    assert.equal(await page.locator("input").inputValue(),"");
  }finally{await browser.close();}
});
const fixture=`<!doctype html><meta charset="utf-8">
<style>button,span,div{min-width:16px;min-height:16px} [hidden]{display:none}
[data-qa="controls-CheckboxMarker"]{display:inline-block}
[data-row="1"] [data-qa="controls-CheckboxMarker"]{pointer-events:none}
#suggest{position:fixed;top:52px;left:0;bottom:0;width:180px;z-index:90;background:white}
</style>
<div data-name="sabyPage-MainLayout__searchTemplate"><div class="contractor-Main-SearchString__Input"><input type="text"></div></div>
<div data-qa="ContractorCommon-filterCompany__view">Все</div>
<button id="toggle" data-qa="toggleOperationsPanel">Mode</button>
<div id="panel" data-qa="controls-operationsPanelV" hidden>
<button data-qa="controls-operations__simpleMultiSelector" id="counter"></button>
<button data-qa="export">Export</button><button>Favorites</button></div>
<div data-qa="contractorMain-listBrowser__list" id="grid"></div>
<div data-qa="controls-suggestPopup" id="suggest" role="listbox" hidden><div role="option">hint</div></div>
<script>
const input=document.querySelector("input"),mode=document.querySelector("#toggle");
const items=["0814131130","9705083130","4718000935"],marked=new Set();
let q="";
window.actions=[];
function draw(){
 const panel=document.querySelector("#panel"),grid=document.querySelector("#grid");
 document.querySelector("#counter").textContent=marked.size?"Отмечено "+marked.size:"Отметить";
 const rows=q===""?[0,1,2]:[2,items.indexOf(q)];
 grid.innerHTML=rows.map(i=>'<div data-qa="row">'+(panel.hidden?'':'<button data-qa="cell" class="controls-Grid__row-cell-checkbox-default" data-row="'+i+'"><span data-qa="controls-CheckboxMarker" class="controls-CheckboxMarker controls-CheckboxMarker__state-'+marked.has(i)+'">□</span></button>')+
 '<div data-qa="contractorMain-listBrowser__cellMain"><span>ООО Фикстура '+(i===2?"учредитель "+q:"")+'</span><span class="contractor-common-Templates__mainCell_Inn">'+items[i]+'</span></div></div>').join("");
}
draw();
document.onclick=e=>{
 const cell=e.target.closest("[data-row]");
 if(e.target===mode){
   const panel=document.querySelector("#panel");
   panel.hidden=!panel.hidden;actions.push(panel.hidden?"close":"open");draw();
 }else if(cell){
   const i=+cell.dataset.row;
   if(marked.has(i))marked.delete(i);else marked.add(i);
   actions.push("ABC"[i]+(marked.has(i)?"+":"-"));draw();
   if(i===1&&marked.has(i)){
     document.querySelector("#counter").textContent="Отмечено 1";
     setTimeout(draw,800);
   }
 }else if(e.target!==input)actions.push("UNEXPECTED");
};
const popup=document.querySelector("#suggest");
input.onblur=()=>{
 if(!popup.hidden&&q===items[0]){popup.hidden=true;setTimeout(draw,120);}
};
input.onkeydown=async e=>{
 if(e.key==="Escape"){
   if(q!==items[1]||popup.hidden)actions.push("UNEXPECTED_ESCAPE");
   popup.hidden=true;draw();return;
 }
 if(e.key!=="Enter")return;
 const query=input.value;
 await fetch("/fixture",{method:"POST",body:query});
 setTimeout(()=>{q=query;popup.hidden=!q;draw()},query&&q===""?850:90);
};
</script>`;
SABY_LOCAL_PRECHECK_1
cat > "$d/scripts/saby-mark-retention.mjs" <<'SABY_LOCAL_PRECHECK_2'
// Standalone probe only. No job creation, filter/receipt recovery, or export.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {withSabyBrowser} from "../src/sabyBrowser.js";
import {sabyRegistryAccount} from "../src/sabyCompanyRegistry.js";
import {catalogRestorePending} from "../src/sabyBulkCatalogRuntime.js";
import {catalogAccountPending,listCatalogAcquisitions} from "../src/sabyBulkCatalogAcquisition.js";
import {openCatalogDocument,catalogErrorCode} from "../src/sabyBulkCatalogUi.js";
import {createMarkUI,testMarkRetention} from "../src/sabyMarkRetention.js";
import {coldRuntime,readProgress,assertCursor} from "./saby-ryazan-cold.mjs";

const send=(kind,data)=>fs.writeSync(1,"MARK_"+kind+" "+JSON.stringify(data)+"\n");
const need=(ok,c)=>{if(!ok)throw Error("SABY_MARK_"+c);};
const root="9ea795f4-a439-466a-8358-a17dc1616502";
const original="/opt/regionalresearch/data/saby-cold/ryazan-20261217";
const run=original+"-continued",batch=original+"-catalog";
const digest=b=>createHash("sha256").update(b).digest("hex");
function bytes(file){
  const s=fs.lstatSync(file);
  need(s.isFile()&&s.size>0&&s.size<=128*1024*1024&&fs.realpathSync(file)===file,"PIN_FILE");
  return fs.readFileSync(file);
}
const json=f=>JSON.parse(bytes(f));

async function main(){
  process.umask(0o077);
  need(process.argv.length===4&&process.argv[3]==="--pair-only"&&process.getuid()!==0&&
    process.cwd()==="/opt/regionalresearch","INVOCATION");
  const cfg=coldRuntime.readConfig(process.argv[2]);
  const account=sabyRegistryAccount(cfg.SABY_LOGIN);
  const meta=json(run+".json"),cp=readProgress(run+"/progress.json");
  assertCursor(cp,root,json(run+"/input.json").saby_deferred_inns);
  const state=cp.saby_pass_state,cycle=state?.xlsx_pipeline_id;
  need(meta.account===account&&meta.root===root&&state?.planned_inns.length===413&&
    state.attempted.length===411&&cycle===json(run+"/pipeline.json").id,"RUN_SCOPE");
  const dir=path.resolve(cfg.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports");
  need(dir==="/opt/regionalresearch/data/saby-native-exports","STATE_ROOT");
  const ownerDir=dir+"/"+account,ledger=ownerDir+"/sweep-"+cycle+"/ledger.json";
  const items=json(ledger).items;
  need(items.length===310&&items.every(x=>x.receipt_key&&["parsed","fallback"].includes(x.state)),"RECEIPTS");
  const catalog=batch+"/catalog",marker=batch+".intent.json",pending=catalog+"/pending-"+account+".json";
  const key=json(pending).ledgerKey;
  need(/^[0-9a-f]{64}$/.test(key),"CATALOG_KEY");
  const files=[".json","/progress.json","/input.json","/result.json","/result.xlsx","/diagnostics.json",
    "/events.jsonl","/pipeline.json"].map(s=>run+s).concat([ledger,marker,pending,catalog+"/"+key+"/state.json"]);
  const pin=()=>files.map(f=>digest(bytes(f))).join(",");
  const before=pin();
  async function check(){
    await coldRuntime.idle(cfg.API_ACCESS_TOKEN);
    need(!fs.existsSync(ownerDir+"/account.lock")&&!catalogRestorePending(cfg)&&
      !catalogRestorePending({...cfg,SABY_CATALOG_AUTO_STATE_DIR:catalog})&&
      !catalogAccountPending(path.resolve(cfg.SABY_CATALOG_AUTO_STATE_DIR||"data/saby-catalog-acquisition"),account),
      "ACCOUNT_BUSY");
    const records=listCatalogAcquisitions(catalog,account),order=records[0];
    need(records.length===1&&order.cycleId===cycle&&order.phase==="pending"&&order.reserved===true&&
      order.count===231992&&order.scope==="all"&&order.region==="Рязанская область"&&
      order.filterDigest===json(marker).filterDigest,"CATALOG_STATE");
  }
  await check();
  const profile=fileURLToPath(new URL("../probe-profile",import.meta.url));
  need(!fs.existsSync(profile)&&profile.startsWith("/tmp/rr-saby-marks."),"FRESH_PROFILE");
  const env={SABY_PROFILE_DIR:profile,SABY_HEADLESS:"false",SABY_BROWSER_CHANNEL:cfg.SABY_BROWSER_CHANNEL,
    SABY_LOGIN:cfg.SABY_LOGIN,SABY_PASSWORD:cfg.SABY_PASSWORD,SABY_REUSE_CATALOG_HISTORY_ENABLED:"true"};
  send("START",{mode:"pair_only",version:3,isolated:true,attempts:411,receipts:310,pending:true});
  let result;
  try{
    result=await withSabyBrowser(async({page})=>{
      await check();
      await openCatalogDocument(page);
      const ui=createMarkUI(page,{check,emit:send});
      return testMarkRetention(ui,send);
    },{env,acceptDownloads:false});
  }finally{
    need(before===pin(),"SOURCE_CHANGED");
    send("PRESERVED",{cursor:true,results:true,receipts:true,pending_unchanged:true});
  }
  send(result.accumulated_in_search?"OK":"RETENTION_ONLY",
    {...result,new_orders:0,favorites_changed:false,pass_started:false});
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  main().catch(e=>{
    const code=e.name==="SabyAuthError"?"SABY_LOGIN_REQUIRED":
      /^COLD_[A-Z0-9_]+$/.test(e.message)?e.message:catalogErrorCode(e,"MARK_TEST");
    send("STOP",{code,site:e.stack?.match(/saby[A-Za-z_-]+\.m?js:\d+:\d+/g)?.slice(0,3)});
    process.exitCode=1;
  });
}
SABY_LOCAL_PRECHECK_2
ln -s "$PWD/node_modules" "$d/node_modules"
export TMPDIR="$d"
echo MARK_TESTS_START
(
  cd "$d"
  node --check scripts/saby-mark-retention.mjs
  node --check src/sabyMarkRetention.js
  if ! SABY_CATALOG_BROWSER_FIXTURES=1 node --test --test-concurrency=1 --test-reporter=tap test/saby-mark-retention.test.js test/saby-search-transport.test.js </dev/null >checks.tap 2>&1; then
    grep -E '^not ok |^  (error|code|location):|Executable doesn.t exist' checks.tap | head -15 || :
    exit 1
  fi
  awk '/^# (tests|pass|fail|skipped|cancelled|todo) / {n[$2]=$3}
    END {
      if(n["tests"]+0!=60 || n["pass"]!=n["tests"] || n["skipped"]+n["fail"]+n["cancelled"]+n["todo"])exit 1
      print "MARK_TESTS_PASS",n["pass"]
    }' checks.tap
)
pid=$(systemctl show regionalresearch -p MainPID --value)
[[ "$pid" =~ ^[1-9][0-9]+$ ]]
launch=()
if command -v xvfb-run >/dev/null && command -v xauth >/dev/null; then
  launch=(xvfb-run -a -s "-screen 0 1600x1000x24 -nolisten tcp")
fi
if ! timeout -k 30s 480s "${launch[@]}" node --max-old-space-size=480 "$d/scripts/saby-mark-retention.mjs" "$pid" --pair-only \
  </dev/null 2>"$d/runtime.err" | grep --line-buffered '^MARK_'; then
  echo MARK_RUN_STOPPED
  exit 1
fi
