// Public, rendered company-list controls confirmed by the operator's
// 11 Dec HTML. No provider scripts, hidden state, RPC or guessed URLs.
// The mass catalog intentionally has a regional filter; individual INN
// lookup must not inherit that filter or mistake the active-only empty
// result for a missing legal entity.
import {setTimeout as sleep} from "node:timers/promises";
export const DIRECT_CATALOG_LIST='[data-qa="contractorMain-listBrowser__list"]';
const FILTER='[data-qa="ContractorCommon-filterCompany__view"]';
const CHIP='[data-qa="FilterView__block"]';
const RESET='[data-qa="FilterView__iconReset"]';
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
 const chips=[...filter.querySelectorAll('[data-qa="FilterView__block"]')].filter(show).map(x=>clean(x.innerText));
 const scope=root.closest(".controls-Scroll-Container")||root.parentElement;
 // .controls-LoadingIndicator is also the normal mounted list wrapper,
 // as seen in the supplied actual empty-list document. Only visible
 // overlays/aria busy/progress in this list count as loading.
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
 return {inputExact:/^(?:\d{10}|\d{12})$/.test(inn)&&input.value===inn,
   chips:chips.length,chipLabels:chips,busy,explicitEmpty,activeEmpty,emptyOther};
}
export async function readDirectSabyCatalog(p,inn=""){
 if(!route(p))return null;
 const r=await p.evaluate(inspectDirectSabyCatalogDOM,{inn}).catch(()=>null);
 return route(p)?r:null;
}
async function waitFor(p,predicate,timeout=8000){
 const end=Date.now()+timeout;
 do{
   const a=await readDirectSabyCatalog(p);
   if(a&&predicate(a)){
     await sleep(350);
     const b=await readDirectSabyCatalog(p);
     if(b&&predicate(b)&&JSON.stringify(a)===JSON.stringify(b))return b;
   }
   if(Date.now()>=end)return null;
   await sleep(250);
 }while(true);
}
export async function prepareUnfilteredSabySearch(p,{timeoutMs=8000}={}){
 const initial=await waitFor(p,s=>!s.busy,timeoutMs);
 need(initial,"CATALOG_NOT_READY");
 if(!initial.chips)return {changed:false};
 // Observed cloud-reset icon with exact nested "Сбросить" caption.
 // Deliberately clear catalog filters once BEFORE entering a new INN.
 // Multiple unrelated reset icons or residual chips fail closed.
 const view=visible(p.locator(FILTER));
 need(await view.count()===1,"FILTER_VIEW");
 const chip=visible(view.locator(CHIP));
 if(await chip.count()===1)await chip.hover({timeout:3000});
 const reset=visible(view.locator(RESET).filter({has:p.locator('[title="Сбросить"]')}));
 need(await reset.count()===1,"FILTER_RESET_CONTROL");
 await reset.click({timeout:5000});
 const done=await waitFor(p,s=>!s.busy&&s.chips===0,timeoutMs);
 need(done,"FILTER_NOT_CLEARED");
 return {changed:true};
}
export async function expandSabyAnyStatus(p,inn,{settled=()=>false,wait=sleep}={}){
 // A stable explicit empty result and completed exact query, not a
 // missing INN fragment or unrelated global spinner, authorize the
 // ordinary public UI action. The caller allows ONE attempt per search.
 const read=()=>readDirectSabyCatalog(p,inn);
 const a=await read();
 const eligible=x=>x?.inputExact===true&&x.activeEmpty===true&&x.busy===false;
 if(!eligible(a)||!settled())return false;
 await wait(650);
 const b=await read();
 if(!eligible(b)||JSON.stringify(a)!==JSON.stringify(b)||!settled())return false;
 const l=visible(p.locator(DIRECT_CATALOG_LIST+" "+EMPTY+" "+LINK).filter({hasText:/^любом$/u}));
 need(await l.count()===1&&route(p),"ANY_STATUS_CONTROL");
 // Recheck the real current query immediately before the single click.
 if(!eligible(await read())||!settled())return false;
 await l.click({timeout:5000});
 need(route(p),"ANY_STATUS_ROUTE");
 return true;
}
