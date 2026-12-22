// Real rendered Wasaby company list. No hidden state, RPC, guessed
// card URL, broad document text scan or required HTTP instrumentation.
import {setTimeout as sleep} from "node:timers/promises";
import {clearCatalogFiltersForIndividualSearch} from "./sabyBulkCatalogUi.js";
export const DIRECT_CATALOG_LIST='[data-qa="contractorMain-listBrowser__list"]';
export const DIRECT_CATALOG_INPUT='[data-name="sabyPage-MainLayout__searchTemplate"] .contractor-Main-SearchString__Input input[type="text"]';
export const DIRECT_RESULT='[data-qa="contractorMain-listBrowser__cellMain"]';
export const DIRECT_RESULT_INN='.contractor-common-Templates__mainCell_Inn';
const EMPTY='[data-qa="contractorMain-listBrowser__listTemplate"]';
const LINK='[data-qa="hint-Template-Markup__link"]';
const visible=l=>l.filter({visible:true});
const route=p=>{try{const u=new URL(p.url());return u.origin==="https://profile.saby.ru"&&u.pathname==="/page/company-list-prof"&&!u.username&&!u.password;}catch{return false;}};
const need=(ok,c)=>{if(!ok)throw Error("SABY_DIRECT_SEARCH_"+c);};
export function inspectDirectSabyCatalogDOM({inn="",previousInn=""}={}){
 const clean=x=>String(x??"").replace(/\s+/gu," ").trim();
 const show=e=>{
   if(!e?.isConnected||!e.getClientRects().length)return false;
   const r=e.getBoundingClientRect(),s=getComputedStyle(e);
   return r.width>0&&r.height>0&&s.display!=="none"&&!["hidden","collapse"].includes(s.visibility)&&s.opacity!=="0";
 };
 const one=(r,s)=>{const a=[...r.querySelectorAll(s)].filter(show);return a.length===1?a[0]:null;};
 const root=one(document,'[data-qa="contractorMain-listBrowser__list"]'),
   filter=one(document,'[data-qa="ContractorCommon-filterCompany__view"]'),
   input=one(document,'[data-name="sabyPage-MainLayout__searchTemplate"] .contractor-Main-SearchString__Input input[type="text"]');
 if(!root||!input||input.disabled||input.readOnly)return null;
 // A late route change can expose the previous grid behind a live card.
 if([...document.querySelectorAll('[data-qa="contractorCard-dialog-Stack"],[data-qa="longOperations_history__popup"],'+
    '[templateforlog="ContractorCard/Cards/ToolBar/SaveToFile"],input[type="password"],input[autocomplete="one-time-code"]')].some(show))return null;
 // The actual 11 Dec post-reset screen has ONE standard FilterView__block,
 // not zero. Its text_state_enabled is not a selected cloud filter.
 // Identify an applied filter by its named/titled text wrapper or cloud,
 // not by counting all FilterView__block nodes. Unknown shapes stay
 // restricted. The default block has no named field or title.
 const blocks=filter?[...filter.querySelectorAll('[data-qa="FilterView__block"]')].filter(show):[];
 const restrictions=[],defaults=[];
 for(const b of blocks){
   const wrappers=[...b.querySelectorAll(".controls-FilterView__text-wrapper")].filter(show);
   const w=wrappers.length===1?wrappers[0]:null;
   const label=clean(b.innerText);
   const binding=n=>[n.getAttribute("name"),n.getAttribute("data-name")].filter(t=>t&&
     !(t===n.getAttribute("data-qa")&&/^FilterView__/u.test(t)));
   const fields=[...new Set([b,...b.querySelectorAll("[name]"),...b.querySelectorAll("[data-name]")])].filter(n=>show(n)&&binding(n).length);
   const named=fields.length===1?binding(fields[0])[0]:"";
   const titles=[b,w,...fields,...b.querySelectorAll(".controls-FilterView__text[title]")].filter(Boolean).filter(show).map(n=>clean(n.getAttribute("title"))).filter(Boolean);
   const cloud=b.closest(".controls-FilterView__cloud")||w?.classList.contains("controls-FilterView__text_state_cloud");
   const captions=w?[...w.querySelectorAll(".controls-FilterView__text")].filter(show):[];
   const frequent=b.classList?.contains("controls-FilterView__frequentFilter")===true&&
     captions.length===1&&clean(captions[0].innerText)===label;
   const removable=b.querySelector('[data-qa="FilterView__iconReset"],[data-qa*="cross" i],[aria-label="Удалить"],[title="Удалить"]');
   const standard=w&&w.classList.contains("controls-FilterView__text_state_enabled")&&
     !fields.length&&(!titles.length||frequent&&titles.every(t=>t===label))&&!cloud&&/^(?:все|всё)$/iu.test(label)&&
     !removable;
   const isStatus=t=>/^статус(?: компании)?$/iu.test(t);
   const statusField=fields.length>=1&&fields.length<=2&&fields.every(n=>binding(n).every(t=>/^(?:status|companyStatus)$/iu.test(t)))&&
     (fields.length===1||fields[0].contains?.(fields[1])===true||fields[1].contains?.(fields[0])===true);
   const statusCloud=cloud&&!fields.length&&!!w&&/^(?:в любом статусе|любой статус)$/iu.test(label)&&
     captions.length===1&&clean(captions[0].innerText)===label;
   const nativeAny=frequent&&b.classList?.contains("controls-FilterView__block-withArrow")===true&&
     w.classList.contains("controls-FilterView__text_state_enabled")&&!cloud&&!removable&&!fields.length&&
     /^(?:в любом статусе|любой статус)$/iu.test(label);
   const labelled=!fields.length&&w&&titles.some(t=>isStatus(t)||
     (/^статус(?: компании)?\s*:/iu.test(t)&&clean(t.slice(t.indexOf(":")+1))===label));
   const anyStatus=wrappers.length<=1&&(statusField||labelled||statusCloud||nativeAny)&&
     titles.every(t=>t===label||isStatus(t)||(/^статус(?: компании)?\s*:/iu.test(t)&&clean(t.slice(t.indexOf(":")+1))===label))&&/^(?:все|всё|любой|в любом статусе|любой статус)$/iu.test(label);
   if(standard||anyStatus)defaults.push(label);
   else restrictions.push({field:named.slice(0,40),label:label.slice(0,80)});
 }
 const scope=root.closest(".controls-Scroll-Container")||root.parentElement;
 const busy=!scope||scope.getAttribute("aria-busy")==="true"||root.getAttribute("aria-busy")==="true"||
   [...scope.querySelectorAll('[aria-busy="true"],[role="progressbar"],[class*="loading-indicator_overlay"]')].some(show);
 const empty=one(root,'[data-qa="contractorMain-listBrowser__listTemplate"]');
 const title=empty&&one(empty,'[data-qa="hint-EmptyView__title"]');
 const link=empty&&one(empty,'[data-qa="hint-Template-Markup__link"]');
 const explicitEmpty=!!title&&clean(title.innerText)==="Не найдено ни одной записи";
 const caption=empty?clean(empty.innerText):"";
 const activeEmpty=explicitEmpty&&!!link&&clean(link.innerText)==="любом"&&
   caption.includes("среди действующих компаний.")&&caption.includes("Показать компании в любом статусе.");
 const emptyOther=explicitEmpty&&!activeEmpty&&!caption.includes("среди действующих компаний.");
 const serviceError=!!empty&&/сервис временно недоступен|ошибка загрузки|не удалось загрузить|слишком много запросов|попробуйте позже/iu.test(caption);
 const inputExact=/^(?:\d{10}|\d{12})$/.test(inn)&&input.value===inn;
 // Both selectors below were recorded in the authenticated catalog
 // probe, 8 Dec: the actual company cell, and its own dedicated INN
 // child. No dimensions/ancestor-search/title guessing is necessary.
 const rows=[];
 const panelOpen=[...document.querySelectorAll('[data-name="controls-FilterPanelPopup"].contractor-FilterCompany__PanelExt')].some(show);
 let visibleRows=0,innCells=0,targetCells=0;
 // An ephemeral non-authoritative grid signature distinguishes an
 // unchanged foreign result page from a remounted exact result. It
 // contains no raw identifiers in the returned diagnostics.
 let gridHash=2166136261;
 if(!busy&&!explicitEmpty){
   const nodes=[...root.querySelectorAll('[data-qa="contractorMain-listBrowser__cellMain"]')].filter(show);
   visibleRows=nodes.length;
   for(const node of nodes.slice(0,200)){
     const id=one(node,".contractor-common-Templates__mainCell_Inn");
     const value=id?clean(id.innerText):"";
     if(id)innCells++;
     if(id&&inn&&value===inn)targetCells++;
     for(const c of value+";"){gridHash=Math.imul(gridHash^c.charCodeAt(0),16777619)>>>0;}
     if(!inputExact||!id||value!==inn)continue;
     const line=one(node,".contractor-common-Templates__mainCell_line")||node;
     const display=clean(String(line.innerText||"").split(inn,1)[0]);
     if(display.length<2||display.length>300)continue;
     const branch=/(?:^|[^\p{L}])(?:филиал(?:а|ы|ов|е|у)?|подразделени(?:е|я|й|и|ю|ем)|представительств(?:о|а))(?=$|[^\p{L}])/iu.test(display);
     rows.push({display,branch});
   }
   if(nodes.length>200)return {inputExact,chips:restrictions.length,rawChips:blocks.length,defaults:defaults.length,
     restrictions,busy,explicitEmpty,activeEmpty,emptyOther,serviceError,rows:[],capped:true,
     documentStamp:performance.timeOrigin,panelOpen,filterVisible:!!filter,visibleRows,innCells,gridStamp:visibleRows+":"+innCells+":"+gridHash};
 }
 // One ephemeral history entry of this exact rendered list. Never
 // persist it or carry it into the card identity, ledger or diagnostics.
 const entry=globalThis.navigation?.currentEntry;
 const listEntry=entry&&entry.url===location.href&&entry.sameDocument===true?entry.key:null;
 return {inputExact,inputEmpty:input.value==="",targetCells,
   inputRestored:!!previousInn&&previousInn!==inn&&input.value===previousInn,
   chips:restrictions.length,rawChips:blocks.length,defaults:defaults.length,
   listEntry,restrictions,busy,explicitEmpty,activeEmpty,emptyOther,serviceError,rows,capped:false,
   documentStamp:performance.timeOrigin,panelOpen,filterVisible:!!filter,visibleRows,innCells,gridStamp:visibleRows+":"+innCells+":"+gridHash};
}
// A Companies transition can restore the grid and the search input in
// different renders. Do not equate an idle empty shell with a list.
export function returnedCatalogReady(s){
 return !!s&&!s.busy&&!s.panelOpen&&!s.capped&&!s.serviceError&&
   (s.explicitEmpty===true||s.visibleRows>0&&s.innCells>0);
}
// All checks run against the same physical input, not a locator that
// could resolve to the next control between fill and Enter.
export function liveDirectInput(el,{selector,stamp,expected,previousInn,inspect=false}){
 const show=e=>{
   const r=e.getBoundingClientRect(),css=getComputedStyle(e);
   return e.isConnected&&r.width>0&&r.height>0&&css.display!=="none"&&
     css.visibility==="visible"&&css.opacity!=="0";
 };
 const only=s=>[...document.querySelectorAll(s)].filter(show);
 const refused=reason=>inspect?{reason}:false;
 if(!el.isConnected)return refused("detached");
 if(performance.timeOrigin!==stamp||location.origin!=="https://profile.saby.ru"||
    location.pathname!=="/page/company-list-prof"||location.username||location.password)return refused("document_changed");
 if(el.disabled||el.readOnly||el.closest('[inert],[aria-disabled="true"]'))return refused("not_editable");
 const fields=only(selector);
 if(fields.length!==1||fields[0]!==el)return refused("field_changed");
 if(only('[data-qa="contractorMain-listBrowser__list"]').length!==1)return refused("grid_changed");
 if(only('[data-qa="contractorCard-dialog-Stack"],[data-qa="longOperations_history__popup"],'+
     '[data-name="controls-FilterPanelPopup"],[templateforlog="ContractorCard/Cards/ToolBar/SaveToFile"],'+
     'input[type="password"],input[autocomplete="one-time-code"]').length)return refused("popup");
 const focused=document.activeElement===el;
 if(!inspect)return expected===undefined||focused&&el.value===expected;
 return {focused,value:el.value===expected?"exact":el.value===""?"empty":
   previousInn&&el.value===previousInn?"previous":"other"};
}
// A returning Wasaby list may move focus back to its grid or restore
// the previous value. Only re-focus the same, live search input. Never
// type through the page keyboard or infer dispatch from these samples.
export async function activateDirectInput(field,{stamp,expected,previousInn,afterFill,dispatchSeen,emit=()=>{}}){
 const read=()=>field.evaluate(liveDirectInput,{selector:DIRECT_CATALOG_INPUT,stamp,expected,previousInn,inspect:true});
 const phase=afterFill?"after_fill":"before_fill";
 const inspect=async action=>{
   const state=await read().catch(()=>({reason:"detached"}));
   emit({stage:"input_check",phase,action,focused:state.focused,value:state.value,reason:state.reason});
   if(state.reason)throw Error("SABY_INPUT_"+state.reason);
   if(state.value==="other")throw Error("SABY_INPUT_other_value");
   if(afterFill&&state.value!=="exact")
     throw Error(state.value==="previous"?"SABY_INPUT_previous_restored":"SABY_INPUT_value_cleared");
   return state;
 };
 let state=await inspect("read");
 if(!state.focused&&!dispatchSeen()){
   // A real click activates the mounted search control before editing.
   // After fill, restore focus without a click that could clear the text.
   if(afterFill)await field.focus();
   else await field.click({timeout:1500});
   state=await inspect(afterFill?"refocus":"activate");
 }
 if(!state.focused)throw Error("SABY_INPUT_focus_lost");
 return state.value;
}
export async function pinDirectInput(field,stamp){
 const handle=await field.elementHandle({timeout:1500});
 try{
   if(handle&&await handle.evaluate(liveDirectInput,{selector:DIRECT_CATALOG_INPUT,stamp}))return handle;
 }catch{/* detached during the transition */}
 await handle?.dispose().catch(()=>{});
 return null;
}
export async function readDirectSabyCatalog(p,inn="",previousInn=""){
 if(!route(p))return null;
 const r=await p.evaluate(inspectDirectSabyCatalogDOM,{inn,previousInn}).catch(()=>null);
 return route(p)?r:null;
}
export async function waitDirectCatalog(p,inn,predicate,timeout=8000,previousInn=""){
 const end=Date.now()+timeout;
 do{
   const a=await readDirectSabyCatalog(p,inn,previousInn);
   if(a&&predicate(a)){
     await sleep(350);
     const b=await readDirectSabyCatalog(p,inn,previousInn);
     if(b&&predicate(b)&&JSON.stringify(a)===JSON.stringify(b))return b;
   }
   if(Date.now()>=end)return null;
   await sleep(250);
 }while(true);
}
export async function prepareUnfilteredSabySearch(p,{timeoutMs=8000}={}){
 const initial=await waitDirectCatalog(p,"",s=>!s.busy,timeoutMs);
 need(initial,"CATALOG_NOT_READY");
 if(!initial.chips)return {changed:false,rawChips:initial.rawChips};
 await clearCatalogFiltersForIndividualSearch(p);
 const done=await waitDirectCatalog(p,"",s=>!s.busy&&s.chips===0,Math.max(15000,timeoutMs));
 need(done,"FILTER_NOT_CLEARED");
 return {changed:true,rawChips:done.rawChips};
}
export async function expandSabyAnyStatus(p,inn,{settled=()=>false,beforeClick=()=>{},wait=sleep}={}){
 const read=()=>readDirectSabyCatalog(p,inn);
 const a=await read();
 const eligible=x=>x?.inputExact===true&&x.activeEmpty===true&&x.busy===false&&!x.serviceError&&!x.panelOpen;
 if(!eligible(a)||!settled())return false;
 await wait(350);
 const b=await read();
 if(!eligible(b)||JSON.stringify(a)!==JSON.stringify(b)||!settled())return false;
 const l=visible(p.locator(DIRECT_CATALOG_LIST+" "+EMPTY+" "+LINK).filter({hasText:/^любом$/u}));
 need(await l.count()===1&&route(p),"ANY_STATUS_CONTROL");
 if(!eligible(await read())||!settled())return false;
 beforeClick();
 await l.click({timeout:5000});
 need(route(p),"ANY_STATUS_ROUTE");
 return true;
}
// Scope affects completeness of a list, never the identity of a
// positively observed dedicated INN cell. Search first even when
// the provider's default or current filter cannot be classified.
// A negative under an unknown scope must remain an unresolved review.
export function directResultScope(state){
 return !!state&&state.inputExact===true&&state.busy===false&&!state.serviceError&&!state.panelOpen&&!state.capped;
}
export async function clickDirectResult(p,inn,snapshot,index){
 const now=await readDirectSabyCatalog(p,inn);
 need(directResultScope(now)&&now.documentStamp===snapshot.documentStamp&&now.gridStamp===snapshot.gridStamp&&now.listEntry===snapshot.listEntry&&
   JSON.stringify(now.restrictions)===JSON.stringify(snapshot.restrictions)&&
   JSON.stringify(now.rows)===JSON.stringify(snapshot.rows),"RESULT_CHANGED");
 const rows=visible(p.locator(DIRECT_CATALOG_LIST+" "+DIRECT_RESULT).filter({has:
   p.locator(DIRECT_RESULT_INN).filter({hasText:new RegExp("^"+inn+"$")})}));
 need(await rows.count()===snapshot.rows.length&&index>=0&&index<snapshot.rows.length,"RESULT_CONTROL");
 const row=rows.nth(index);
 const box=await row.boundingBox();
 need(box&&box.width>60&&box.height>12,"RESULT_GEOMETRY");
 // Click the left side of the actual company cell, not its INN-copy
 // widget, financial cells, director link, or header.
 await row.click({position:{x:Math.min(24,box.width/4),y:Math.min(10,box.height/4)},timeout:5000});
}

// Widening is an optional recovery for an empty/branch-only query,
// not a precondition for entering the INN. Use the already observed
// public reset/apply controls, with no taxonomy/activity assumptions.
// If the account does not expose a reset button, leave the scope
// uncertain; the caller can still navigate a positive exact-INN row.
export async function widenDirectSabyCatalog(p){
 const before=await readDirectSabyCatalog(p);
 if(!before||before.panelOpen||!before.filterVisible)return {attempted:false,reason:"scope_unavailable"};
 try{
   await clearCatalogFiltersForIndividualSearch(p);
   const after=await waitDirectCatalog(p,"",s=>!s.busy&&!s.panelOpen,8000);
   return {attempted:true,applied:!!after,reason:after?"applied":"panel_not_settled"};
 }catch(e){
   return {attempted:true,applied:false,reason:/^SABY_CATALOG_[A-Z_]+$/.test(e?.message||"")?e.message:"scope_action_failed"};
 }
}
