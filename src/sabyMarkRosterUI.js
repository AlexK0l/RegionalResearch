// One temporary Companies document. No card opening, toolbar menu,
// filter action, bulk selector, direct service call or file operation.
import {setTimeout as delay} from "node:timers/promises";
import {DIRECT_CATALOG_INPUT,activateDirectInput,liveDirectInput,pinDirectInput,readDirectSabyCatalog,returnedCatalogReady} from "./sabyDirectSearchCatalog.js";
import {isCatalogRoute} from "./sabyBulkCatalogUi.js";
import {observeSabySearchTransport} from "./sabySearchTransport.js";
import {submitSabyCompanySearch} from "./sabySearch.js";
import {readMarkCount,markPoint,dismissSuggestion,tapMarkOnce} from "./sabyMarkControls.js";
import {need,same,candidate,verifyVisible} from "./sabyMarkRoster.js";

// Playwright callback. The raw query and captions are in-memory only.
export function inspectMarkGrid({field,action}){
  if(location.origin!=="https://profile.saby.ru"||location.pathname!=="/page/company-list-prof"||
    location.search||location.hash||location.username||location.password)return null;
  const visible=e=>e.isConnected&&e.getClientRects().length&&e.getBoundingClientRect().width>0&&
    e.getBoundingClientRect().height>0&&getComputedStyle(e).visibility==="visible"&&getComputedStyle(e).opacity!=="0";
  const all=(scope,q)=>[...scope.querySelectorAll(q)].filter(visible);
  const one=(scope,q)=>{const a=all(scope,q);return a.length===1?a[0]:null;};
  const list=one(document,'[data-qa="contractorMain-listBrowser__list"]'),input=one(document,field);
  if(!list||!input||input.disabled||input.readOnly||list.closest('[aria-busy="true"]')||
    all(document,'[data-qa="contractorCard-dialog-Stack"],[data-qa="longOperations_history__popup"],[data-name="controls-FilterPanelPopup"],[templateforlog="ContractorCard/Cards/ToolBar/SaveToFile"],input[type="password"],input[autocomplete="one-time-code"]').length||
    all(list,'[aria-busy="true"],[role="progressbar"],[class*="loading-indicator_overlay"]').length)return null;
  const panels=all(document,'[data-qa="controls-operationsPanelV"]');
  const counts=all(document,'[data-qa="controls-operations__simpleMultiSelector"]');
  const toggle=one(document,'[data-qa="toggleOperationsPanel"]');
  if(panels.length>1||counts.length>1||counts.some(c=>!panels[0]?.contains(c)))return null;
  const main='[data-qa="contractorMain-listBrowser__cellMain"]',rowSel='[data-qa="row"]';
  const checkCell='[data-qa="cell"].controls-Grid__row-cell-checkbox-default';
  const marker='[data-qa="controls-CheckboxMarker"]';
  const cells=all(list,main),matches=[],checkedRows=[],controls=[],unfiltered=[];
  const clean=x=>String(x||"").replace(/\s+/gu," ").trim();
  if(cells.length>200)return null;
  let markers=0;
  for(const cell of cells){
    const row=cell.closest(rowSel);
    if(!row||!list.contains(row)||one(row,main)!==cell)return null;
    const inn=clean(one(cell,'.contractor-common-Templates__mainCell_Inn')?.innerText);
    const holder=one(row,checkCell),box=holder&&one(holder,marker);
    let checked=null;
    if(box&&box.closest(rowSel)===row&&holder.closest(rowSel)===row){
      markers++;
      const yes=box.classList.contains("controls-CheckboxMarker__state-true");
      const no=box.classList.contains("controls-CheckboxMarker__state-false");
      if(yes!==no&&(!box.hasAttribute("aria-checked")||box.getAttribute("aria-checked")===String(yes)))checked=yes;
      if(yes&&checked!==true)return null;
    }
    if(!checked&&input.value&&input.value!==inn)continue;
    const line=one(cell,".contractor-common-Templates__mainCell_line")||cell;
    const title=clean(String(line.innerText||"").split(inn,1)[0]);
    const caption=title.length>=2&&title.length<=300?title:"";
    const text=clean(line.innerText);
    const branch=/(?:^|[^\p{L}])(?:филиал(?:а|ы|ов|е|у)?|подразделени(?:е|я|й|и|ю|ем)|представительств(?:о|а)|дополнительный офис|обособленное подразделение)(?=$|[^\p{L}])/iu.test(title);
    const head=/(?:^|[^\p{L}])головн(?:ая компания|ая организация|ой офис)(?=$|[^\p{L}])/iu.test(title);
    const kpps=[...new Set([...text.matchAll(/(?:^|[^\p{L}])КПП\s*[:№]?\s*(\d{9})(?!\d)/giu)].map(m=>m[1]))].sort();
    const item={inn,caption,branch,head,kpps,checked};
    if(checked)checkedRows.push(item);
    if(!input.value){unfiltered.push(item);controls.push({holder,box});}
    else if(inn===input.value){matches.push(item);controls.push({holder,box});}
  }
  const state={doc:performance.timeOrigin,query:input.value,panel:!!panels.length,
    label:clean(counts[0]?.innerText),toggle:!!toggle,markers,matches,unfiltered,checkedRows,size:cells.length};
  if(!action)return state;
  if(JSON.stringify(state)!==JSON.stringify(action.before))return null;
  const unsafe='[data-qa="export"],[data-name="export"],a[href],[role="menuitem"],[aria-haspopup="menu"],[disabled],[aria-disabled="true"],[inert]';
  if(action.toggle)return toggle&&!toggle.closest(unsafe)?toggle:null;
  if(!state.panel||counts.length!==1||!action.inn)return null;
  // The unfiltered list is only an undo surface. Require one exact
  // dedicated cell and re-pin that same row before each real click.
  if(input.value?input.value!==action.inn:
    action.want!==false||unfiltered.filter(x=>x.inn===action.inn).length!==1)return null;
  const control=controls[action.index],item=(input.value?matches:unfiltered)[action.index];
  if(!control?.box||!item?.caption||item.inn!==action.inn||item.branch||item.checked!==!action.want||
    control.box.closest(unsafe)||control.holder.querySelector(unsafe))return null;
  return action.pinned?control.holder===action.pinned:control.holder;
}

export function createRosterUI(page,plan,{check=async()=>{},emit=()=>{},timeout=16000}={}){
  const field=DIRECT_CATALOG_INPUT,args={field},allowed=new Set(plan.map(t=>t.inn));
  const locator=()=>page.locator(field).filter({visible:true});
  let doc,scope,initialGrid;
  async function guard(){
    await check();
    need(isCatalogRoute(page),"ROUTE");
    if(doc!==undefined)need(await page.evaluate(()=>performance.timeOrigin)===doc,"DOCUMENT_CHANGED");
  }
  async function sample(){
    need(isCatalogRoute(page),"ROUTE");
    const dom=await page.evaluate(inspectMarkGrid,args);
    if(!dom)return null;
    need(doc===undefined||dom.doc===doc,"DOCUMENT_CHANGED");
    need(!dom.query||allowed.has(dom.query),"FOREIGN_QUERY");
    const v=await readDirectSabyCatalog(page,dom.query);
    if(!returnedCatalogReady(v)||v.documentStamp!==dom.doc||v.visibleRows!==dom.size||
      !(dom.query?v.inputExact:v.inputEmpty)||v.targetCells!==dom.matches.length)return null;
    const filters=[v.rawChips,v.defaults,v.restrictions];
    if(scope!==undefined)need(same(filters,scope),"FILTER_CHANGED");
    const count=readMarkCount(dom.label);
    need(count===null||count<=plan.length,"FOREIGN_COUNT");
    return {dom,filters,count,grid:v.gridStamp,empty:v.explicitEmpty};
  }
  const open=s=>s.dom.panel&&s.count!==null&&(s.dom.markers>0||s.empty);
  async function stable(test,code,ms=timeout){
    const end=Date.now()+ms;
    let last;
    do{
      const s=await sample();
      if(s&&test(s)){
        if(same(last,s))return s;
        last=s;
      }else last=undefined;
      await delay(280);
    }while(Date.now()<end);
    throw Error("SABY_MARK_"+code);
  }
  async function toggle(s){
    await guard();
    const h=await page.evaluateHandle(inspectMarkGrid,{...args,action:{before:s.dom,toggle:true}});
    try{
      const el=h.asElement();
      need(el,"TOGGLE_CHANGED");
      await el.click({timeout:5000});
    }finally{await h.dispose();}
  }
  async function beforeQuery(known,pending){
    await guard();
    const s=await stable(open,"SEARCH_BASE");
    verifyVisible(s.dom.checkedRows,known,pending);
    need(s.count<=known.size+(pending?1:0),"FOREIGN_COUNT");
    return s;
  }
  function result(t,s,proof,reason){
    const baseline=!s.dom.query;
    const rows=baseline?s.dom.unfiltered.filter(x=>x.inn===t.inn):s.dom.matches;
    const row=baseline&&rows.length!==1?{reason:"not_unique_visible"}:candidate(t,rows);
    if(baseline&&!row.reason)row.index=s.dom.unfiltered.indexOf(rows[0]);
    return {...row,reason:reason||row.reason,position:t.position,count:s.count,snapshot:s,
      matches:rows.length,sent:proof?.exact_dispatch_observed===true,transport:proof?.status||"current"};
  }
  function network(tx){
    const stats=tx.summary(),p=tx.dispatch();
    need(!stats.http_429&&!stats.http_401&&!stats.http_403,"HTTP_BLOCKED");
    need(!["http_failed","http_non_success"].includes(p.status),"HTTP_FAILED");
    return p;
  }
  return {
    async start(){
      await guard();
      const s=await stable(x=>!x.dom.query&&!x.empty,"BASELINE");
      need(!s.dom.panel&&!s.dom.label&&!s.dom.markers&&!s.dom.checkedRows.length&&s.dom.toggle,"ALREADY_OPEN");
      doc=s.dom.doc;scope=s.filters;
      await toggle(s);
      const ready=await stable(x=>open(x)&&!x.dom.query,"OPEN_PANEL");
      if(ready.count||ready.dom.checkedRows.length)
        emit("OCCUPIED",{marked:ready.count,visible:ready.dom.checkedRows.length,touched:false});
      need(ready.count===0&&!ready.dom.checkedRows.length,"EXISTING_SELECTION");
      initialGrid=ready.grid;
      emit("BASELINE",{marked:0,planned:plan.length});
    },
    async find(t,known,pending,phase,{forceQuery=false}={}){
      const inn=t.inn;
      need(allowed.has(inn),"TARGET");
      const prior=await beforeQuery(known,pending);
      if(phase!=="cleanup")need(prior.count===known.size,"TOTAL_BEFORE_QUERY");
      if(prior.dom.query===inn)return result(t,prior);
      if(!forceQuery&&phase==="cleanup"&&!prior.dom.query&&known.has(inn)){
        const visible=result(t,prior);
        if(!visible.reason&&visible.checked===true&&visible.key===known.get(inn)){
          emit("VISIBLE_UNDO",{position:t.position,count:prior.count});
          return {...visible,visibleUndo:true};
        }
      }
      const tx=observeSabySearchTransport(page,inn,{armed:false});
      let last;
      try{
        const activate=(el,afterFill)=>activateDirectInput(el,{stamp:doc,expected:inn,
          previousInn:prior.dom.query,afterFill,dispatchSeen:tx.hasExactInnEvidence});
        const sent=await submitSabyCompanySearch(page,inn,{
          isListRoute:()=>isCatalogRoute(page),findSearch:async()=>({field:await locator().count()===1?locator():null}),
          maxAttempts:1,pinInput:f=>pinDirectInput(f,doc),prepareInput:f=>activate(f,false),
          checkInput:async f=>(await activate(f,true))==="exact",
          beforeFirstFill:()=>tx.arm(),dispatchSeen:tx.hasExactInnEvidence
        });
        if(!sent.ok){
          network(tx);
          emit("QUERY_MISS",{position:t.position,phase,step:sent.stage,reason:sent.reason});
          need(false,"SEARCH_INPUT");
        }
        const start=Date.now();
        const s=await stable(x=>{
          const p=network(tx);
          last={query_same:x.dom.query===inn,grid_changed:x.grid!==prior.grid,matches:x.dom.matches.length,
            count:x.count,panel:open(x),empty:x.empty};
          if(!open(x)||x.dom.query!==inn)return false;
          const dt=Date.now()-start;
          const noRow=x.empty||!x.dom.matches.length;
          if(!x.empty&&x.grid===prior.grid&&dt<6500)return false;
          if(noRow&&dt<2500)return false;
          if(phase==="collect"&&!p.exact_dispatch_observed&&dt<3500)return false;
          return x.dom.matches.length>0||dt>=6500||p.exact_response_settled;
        },"SEARCH_UNSTABLE");
        verifyVisible(s.dom.checkedRows,known,pending);
        const reason=s.empty?"empty_result":s.grid===prior.grid&&phase!=="cleanup"?"stale_grid":undefined;
        // An unchanged grid cannot authorize a mark. A verified previous
        // mark can still be cleaned up on the same unique exact row.
        const r=result(t,s,network(tx),reason);
        if(r.reason)emit("QUERY_MISS",{position:t.position,phase,reason:r.reason,count:s.count,
          grid_changed:s.grid!==prior.grid,matches:r.matches,sent:r.sent,transport:r.transport});
        return r;
      }catch(e){
        if(e.message==="SABY_MARK_SEARCH_UNSTABLE"){
          const p=network(tx);
          emit("QUERY_MISS",{position:t.position,phase,reason:"unstable",sent:p.exact_dispatch_observed,
            transport:p.status,readable:!!last,...last});
        }
        throw e;
      }finally{tx.stop();}
    },
    async change(t,r,want,known,record){
      const s=r.snapshot,extra={inn:t.inn,key:r.key};
      const visibleUndo=!s.dom.query&&!want&&known.get(t.inn)===r.key;
      need(!r.reason&&(s.dom.query===t.inn||visibleUndo)&&r.checked===!want&&s.count===r.count&&
        (!want||r.sent&&known.size===r.count)&&r.key,"CHANGE_SCOPE");
      const action={before:s.dom,index:r.index,inn:t.inn,want};
      const confirm=async pinned=>same(await sample(),s)&&
        await page.evaluate(inspectMarkGrid,{...args,action:{...action,pinned}})===true;
      const dismiss=async(cell,method,suggestion)=>{
        await guard();
        const handle=await pinDirectInput(locator(),doc);
        need(handle,"DISMISS_FIELD");
        let outcome;
        try{
          outcome=await dismissSuggestion({field:handle,method,
            scope:{stamp:doc,selector:field,expected:t.inn},obstructed:async()=>{
              if(!await confirm(cell))return false;
              const p=await cell.evaluate(markPoint);
              return p.hit==="suggestions"&&!!p.suggestion&&!p.position;
            }});
        }finally{await handle.dispose();}
        emit("SUGGEST",{position:t.position,method,suggestion,outcome});
        need(!["foreign_focus","refused","focus_changed"].includes(outcome),"DISMISS_UNSAFE");
        await delay(method==="blur"?700:950);
        const current=await stable(open,"DISMISS_WAIT");
        if(!current.dom.query&&current.count===s.count)throw Error("SABY_MARK_DISMISS_RESET_QUERY");
        need(same(current,s),"DISMISS_STATE_CHANGED");
      };
      return tapMarkOnce({acquire:()=>page.evaluateHandle(inspectMarkGrid,{...args,action}),
        confirm,guard,dismiss:visibleUndo?undefined:dismiss,record,target:t.position,want,expected:s.count,
        emit:(k,v)=>{if(v.reason||v.outcome&&v.outcome!=="returned")emit(k,v);},
        readBack:async count=>{
          const a=await stable(x=>{
            if(!open(x)||x.dom.query!==s.dom.query||x.grid!==s.grid||x.count!==count)return false;
            const y=result(t,x);
            return y.key===r.key&&y.checked===want;
          },"CLICK_UNCONFIRMED",8500);
          verifyVisible(a.dom.checkedRows,known,extra);
          return result(t,a);
        }});
    },
    async clear(known,pending){
      const before=await beforeQuery(known,pending);
      if(before.dom.query){
        const h=await pinDirectInput(locator(),doc);
        need(h,"CLEAR_FIELD");
        try{
          need(await h.inputValue()===before.dom.query,"CLEAR_CHANGED");
          await h.fill("",{timeout:5000});
          need(isCatalogRoute(page)&&await h.evaluate(liveDirectInput,{selector:field,stamp:doc,expected:""}),"CLEAR_CHANGED");
          await h.press("Enter",{timeout:6000});
        }finally{await h.dispose();}
      }
      const end=await stable(x=>open(x)&&!x.empty&&!x.dom.query&&
        (!before.dom.query||x.grid!==before.grid||x.grid===initialGrid),"CLEAR_UNCONFIRMED");
      verifyVisible(end.dom.checkedRows,known,pending);
      return {empty:true,count:end.count,visible:new Set(end.dom.checkedRows.map(x=>x.inn))};
    },
    async close(){
      const s=await stable(x=>open(x)&&!x.dom.query,"END");
      need(s.count===0&&!s.dom.checkedRows.length&&s.dom.toggle,"CLOSE_UNSAFE");
      await toggle(s);
      await stable(x=>!x.dom.panel&&!x.dom.label&&!x.dom.markers&&!x.dom.query,"CLOSE");
    }
  };
}
