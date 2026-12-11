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
export function inspectDirectSabyCatalogDOM({inn=""}={}){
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
 if(!root||!filter||!input||input.disabled||input.readOnly)return null;
 // The actual 11 Dec post-reset screen has ONE standard FilterView__block,
 // not zero. Its text_state_enabled is not a selected cloud filter.
 // Identify an applied filter by its named/titled text wrapper or cloud,
 // not by counting all FilterView__block nodes. Unknown shapes stay
 // restricted. The default block has no named field or title.
 const blocks=[...filter.querySelectorAll('[data-qa="FilterView__block"]')].filter(show);
 const restrictions=[],defaults=[];
 for(const b of blocks){
   const wrappers=[...b.querySelectorAll(".controls-FilterView__text-wrapper")].filter(show);
   const w=wrappers.length===1?wrappers[0]:null;
   const label=clean(b.innerText);
   const named=w?.getAttribute("name")||"";
   const title=w?.getAttribute("title")||"";
   const cloud=b.closest(".controls-FilterView__cloud")||w?.classList.contains("controls-FilterView__text_state_cloud");
   const standard=w&&w.classList.contains("controls-FilterView__text_state_enabled")&&!named&&!title&&!cloud;
   const anyStatus=/^status$/i.test(named)&&/^(?:все|всё|любой|в любом статусе|любой статус)$/iu.test(label);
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
 if(inputExact&&!busy&&!explicitEmpty){
   const nodes=[...root.querySelectorAll('[data-qa="contractorMain-listBrowser__cellMain"]')].filter(show);
   for(const node of nodes.slice(0,200)){
     const id=one(node,".contractor-common-Templates__mainCell_Inn");
     if(!id||clean(id.innerText)!==inn)continue;
     const line=one(node,".contractor-common-Templates__mainCell_line")||node;
     const display=clean(String(line.innerText||"").split(inn,1)[0]);
     if(display.length<2||display.length>300)continue;
     const branch=/(?:^|[^\p{L}])(?:филиал(?:а|ы|ов|е|у)?|подразделени(?:е|я|й|и|ю|ем)|представительств(?:о|а))(?=$|[^\p{L}])/iu.test(display);
     rows.push({display,branch});
   }
   if(nodes.length>200)return {inputExact,chips:restrictions.length,rawChips:blocks.length,defaults:defaults.length,
     restrictions,busy,explicitEmpty,activeEmpty,emptyOther,serviceError,rows:[],capped:true};
 }
 return {inputExact,chips:restrictions.length,rawChips:blocks.length,defaults:defaults.length,
   restrictions,busy,explicitEmpty,activeEmpty,emptyOther,serviceError,rows,capped:false};
}
export async function readDirectSabyCatalog(p,inn=""){
 if(!route(p))return null;
 const r=await p.evaluate(inspectDirectSabyCatalogDOM,{inn}).catch(()=>null);
 return route(p)?r:null;
}
export async function waitDirectCatalog(p,inn,predicate,timeout=8000){
 const end=Date.now()+timeout;
 do{
   const a=await readDirectSabyCatalog(p,inn);
   if(a&&predicate(a)){
     await sleep(350);
     const b=await readDirectSabyCatalog(p,inn);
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
 const eligible=x=>x?.inputExact===true&&x.activeEmpty===true&&x.busy===false&&!x.serviceError&&!x.chips;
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
// The only allowed scope change after a nationwide query is the
// explicit user-visible "любом" status action. An unfamiliar newly
// rendered status chip cannot prove absence, but does not prevent
// navigation to a positively observed exact-INN result. Recheck it
// unchanged before the click; still reject a reintroduced region.
export function directResultScope(state,expanded=false){
 return !!state&&(state.chips===0||expanded===true&&state.chips===1&&
   state.restrictions.every(x=>(!x.field||/status/i.test(x.field))&&
     !/область|\bобл\.?\s|республика|край|регион|округ/iu.test(x.label)));
}
export async function clickDirectResult(p,inn,snapshot,index,{expanded=false}={}){
 const now=await readDirectSabyCatalog(p,inn);
 need(now?.inputExact&&!now.busy&&directResultScope(now,expanded)&&!now.capped&&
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
