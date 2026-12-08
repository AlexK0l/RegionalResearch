// Public catalog UI. December 8 live evidence provides the toolbar
// selectors. Every later click requires an exact current UI match.
import {createHash} from "node:crypto";
import {setTimeout as sleep} from "node:timers/promises";
import fs from "node:fs/promises";
export const CATALOG="https://profile.saby.ru/page/company-list-prof";
const norm=x=>String(x??"").replace(/\s+/gu," ").trim();
const vis=x=>x.filter({visible:true});
const need=(ok,c)=>{if(!ok)throw Error("SABY_CATALOG_UI_"+c);};
const S={
  filter:'[data-qa="ContractorCommon-filterCompany__view"] [data-qa="FilterView__icon"]',
  view:'[data-qa="ContractorCommon-filterCompany__view"]',
  chips:'[data-qa="ContractorCommon-filterCompany__view"] [data-qa="FilterView__block"]',
  list:'[data-qa="contractorMain-listBrowser__list"]',
  selection:'[data-qa="toggleOperationsPanel"]'
};
const fieldLabel="Введите наименование или ОКВЭД";
const categoryRE=/^(?:49\.41(?:[ \u00a0:–—-]+Деятельность автомобильного грузового транспорта)?|Деятельность автомобильного грузового транспорта(?:[ \u00a0:–—-]+49\.41)?)$/iu;
const allLabels=["Отметить все","Выбрать все","Отметить все записи","Выбрать все записи"];
const exportLabels=["Выгрузить","Выгрузить в файл"];
const excelLabels=["Excel","XLS","XLSX"];
export const isCatalogCategory=x=>categoryRE.test(norm(x));
function trusted(s){try{const u=new URL(s.url());return u.origin==="https://profile.saby.ru"&&!u.username&&!u.password;}catch{return false;}}
export function isCatalogRoute(p){
  try{const u=new URL(p.url());return trusted(p)&&u.pathname==="/page/company-list-prof"&&!u.search&&!u.hash;}catch{return false;}
}
function requireRoute(p){need(isCatalogRoute(p),"ROUTE");}
// Only read-only observations are retried across a remount. A failed
// click/submit is never automatically repeated by this helper.
const remount=e=>/execution context was destroyed|cannot find context with specified id|frame was detached|navigation.*interrupted/i.test(String(e?.message||""));
export function catalogErrorCode(error,operation="UNKNOWN"){
  const stage=/^[A-Z_]{1,48}$/.test(operation)?operation:"UNKNOWN";
  const message=String(error?.message||"");
  if(/^SABY_[A-Z0-9_]{1,100}$/.test(message))return message;
  if(error?.name==="TimeoutError")return "SABY_CATALOG_TIMEOUT_"+stage;
  if(remount(error))return "SABY_CATALOG_REMOUNT_"+stage;
  if(/target.*closed|page.*closed|browser.*closed/i.test(message))return "SABY_CATALOG_CLOSED_"+stage;
  if(/net::ERR_ABORTED/i.test(message))return "SABY_CATALOG_NAVIGATION_ABORTED_"+stage;
  if(/^(?:EACCES|ENOSPC|EPERM|EBUSY|EEXIST|ENOENT)$/.test(error?.code||""))return "SABY_CATALOG_"+error.code+"_"+stage;
  return "SABY_CATALOG_FAILED_"+stage;
}
async function action(operation,fn){
  try{return await fn();}
  catch(e){throw Error(catalogErrorCode(e,operation));}
}
// Never select controls from another research tab in the same context.
// Popups observed in the real catalog log were within the owning page.
const surfaces=p=>p.frames().filter(trusted);
async function poll(fn,timeout=12000){
  const end=Date.now()+timeout;
  do{
    let result;
    try{result=await fn();}catch(e){if(!remount(e))throw e;}
    if(result)return result;if(Date.now()>=end)return null;await sleep(400);
  }while(true);
}
async function unique(locator){return await locator.count()===1?locator:null;}
// Saby implements buttons as nested spans. A text match and its
// clickable ancestor are one logical control, not two. Separate
// siblings remain ambiguous; never select the first arbitrary match.
export async function uniqueCatalogControl(locator){
  const indices=await locator.evaluateAll(elements=>elements.map((e,i)=>
    elements.some(other=>other!==e&&other.contains(e))?-1:i).filter(i=>i>=0));
  return indices.length===1?locator.nth(indices[0]):null;
}
function controls(surface,names,{text=true}={}){
  let out=null;
  for(const name of names){
    let l=surface.getByRole("button",{name,exact:true}).or(surface.locator("[title="+JSON.stringify(name)+"],[aria-label="+JSON.stringify(name)+"]"));
    if(text)l=l.or(surface.getByText(name,{exact:true}));
    l=vis(l);out=out?out.or(l):l;
  }
  return out;
}
async function across(page,make){
  const matches=[];
  for(const s of surfaces(page)){
    const l=make(s),n=await l.count();
    if(!n)continue;
    const target=await uniqueCatalogControl(l);
    if(!target)return null;
    matches.push(target);
  }
  return matches.length===1?matches[0]:null;
}
const control=(p,names,opts)=>poll(()=>across(p,s=>controls(s,names,opts)),8000);
async function clickObserved(p,selector){
  requireRoute(p);const l=await poll(()=>unique(vis(p.locator(selector))));
  need(l,"OBSERVED_CONTROL");
  // Live Saby toolbar elements wrap an actual clickable span. Prefer
  // that unique child when present; never force an obstructed click.
  const child=await unique(vis(l.locator(".controls-Button_clickable")));
  await action("TOOLBAR_CLICK",()=> (child||l).click({timeout:5000}));
}
export function parseCatalogCounts(text){
  const found=[],selected=[];
  for(const m of String(text??"").slice(0,100000).matchAll(/(Найдено|Отмечено|Выбрано)\s*:?\s*([0-9]+(?:[ \u00a0\u202f][0-9]{3})*)/gu)){
    const n=Number(m[2].replace(/\s/gu,""));
    if(Number.isSafeInteger(n)&&n>=0)(m[1]==="Найдено"?found:selected).push(n);
  }
  const exact=values=>{const a=[...new Set(values)];return a.length===1?a[0]:null;};
  return {matchedCount:exact(found),selectedCount:exact(selected)};
}
export function catalogFilterProof(chips,regionLabel,category=false){
  if(!Array.isArray(chips))return false;
  const a=chips.map(norm).filter(Boolean);
  return a.length===(category?2:1)&&a.filter(x=>x===regionLabel).length===1&&(!category||a.filter(isCatalogCategory).length===1);
}
export const catalogFilterDigest=chips=>createHash("sha256").update(JSON.stringify(chips.map(norm).sort())).digest("hex");

// Small semantic diagnostics, including popup frames and nodes lacking
// title/data-qa. Never log list rows, INNs, URLs, input values or raw text.
export async function inspectCatalogSurfaces(page,stage,emit=null){
  if(typeof emit!=="function")return;
  const labels=["ФИЛЬТР","Фильтр","Регион","Категория","Найти","Сохранить","Сбросить","Рязанская обл","Рязанская область",
    "Введите область или город",fieldLabel,"Автопарк компаний","Легковые","Грузовые","Коммерческие","Автобусы","Спецтехника",
    "Все контрагенты","Статус компании","Дата регистрации","Телефон / E-mail / Сайт","Отметить",...allLabels,...exportLabels,...excelLabels,
    "Все поля","Колонки по шаблону","Применить","Скачать","Закрыть","Отмена","49.41","Деятельность автомобильного грузового транспорта"];
  const data=[];
  for(const s of surfaces(page).slice(0,8)){
    const v=await s.evaluate(({labels})=>{
      const allow=new Set(labels),norm=x=>String(x??"").replace(/\s+/gu," ").trim();
      const known=x=>{const v=norm(x);return allow.has(v)||/^(?:49\.41[ :–—-]+Деятельность автомобильного грузового транспорта|Деятельность автомобильного грузового транспорта[ :–—-]+49\.41)$/iu.test(v)?v:null;};
      const safe=v=>typeof v==="string"&&/^[A-Za-z][A-Za-z0-9_.:/-]{1,120}$/.test(v)&&!/[a-f0-9]{16,}|\d{6,}|token|password|cookie|secret|session/i.test(v);
      const visible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&r.bottom>0&&r.right>0&&r.top<innerHeight&&r.left<innerWidth&&s.visibility!=="hidden"&&s.display!=="none";};
      const result=[],keys=new Set();
      for(const e of [...document.querySelectorAll("body *")].slice(0,28000)){
        if(e.closest('[data-qa="contractorMain-listBrowser__list"],[data-qa="NavigationPanels-Accordion__container"],[data-qa="NavigationPanels-Sidebar__header"]')||!visible(e))continue;
        const r=e.getBoundingClientRect(),o={tag:e.tagName.toLowerCase(),x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)};
        for(const k of ["data-qa","data-name","role","type","templateforlog"]){const v=e.getAttribute(k);if(safe(v))o[k]=v;}
        for(const k of ["title","aria-label","placeholder"]){const v=known(e.getAttribute(k));if(v)o[k]=v;}
        if(e.childElementCount<=4){const v=known(e.innerText);if(v)o.label=v;}
        o.classes=[...e.classList].filter(x=>safe(x)&&/^(?:controls|icon|contractor|Contractor|ws|partner|Partner)-/i.test(x)).slice(0,8);
        if(!(o.label||o.title||o["aria-label"]||o.placeholder||e.matches("input,button,[role=button],[role=checkbox]")||
          /filter|category|region|popup|dialog|suggest|mark|select|unload|export|download|operation|checkbox/i.test([o["data-qa"],o["data-name"],o.templateforlog,...o.classes].join(" "))))continue;
        if(e instanceof HTMLInputElement&&e.type==="checkbox")o.checked=e.checked;
        for(const k of ["aria-checked","aria-selected","aria-disabled"]){const v=e.getAttribute(k);if(["true","false","mixed"].includes(v))o[k]=v;}
        const key=JSON.stringify(o);if(keys.has(key))continue;keys.add(key);
        if(result.length<160)result.push(o);
      }
      const counts=[];
      for(const m of String(document.body?.innerText||"").slice(0,100000).matchAll(/(Найдено|Отмечено|Выбрано)\s*:?\s*([0-9]+(?:[ \u00a0\u202f][0-9]{3})*)/gu)){
        const n=Number(m[2].replace(/\s/gu,""));if(Number.isSafeInteger(n))counts.push({label:m[1],count:n});
      }
      return {counts:counts.slice(0,10),controls:result,truncated:keys.size>160};
    },{labels}).catch(()=>({unavailable:true}));
    data.push({main:s===page.mainFrame(),...v});
  }
  emit({stage,surfaces:data});
}
// Read the actual catalog in a single document evaluation, rather than
// several independently timed locator queries during a SPA remount.
// No DOM text or search input contents leave the process diagnostics.
async function state(p){
  if(!isCatalogRoute(p))return null;
  let snapshot;
  try{
    snapshot=await p.evaluate(({selectors})=>{
      const visible=e=>{
        const r=e.getBoundingClientRect(),s=getComputedStyle(e);
        return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none";
      };
      const list=[...document.querySelectorAll(selectors.list)].filter(visible);
      const view=[...document.querySelectorAll(selectors.view)].filter(visible);
      if(list.length!==1||view.length!==1||!document.body)return null;
      if([...document.querySelectorAll('input[type="password"],input[autocomplete="one-time-code"]')].some(visible))return null;
      const scope=list[0].closest(".controls-Scroll-Container")||list[0].parentElement;
      const busy=!scope||[...scope.querySelectorAll('[aria-busy="true"],[role="progressbar"],[class*="loading-indicator_overlay"]')].some(visible);
      const chips=[...document.querySelectorAll(selectors.chips)].filter(visible).map(e=>String(e.innerText||"").replace(/\s+/gu," ").trim());
      const search=[...document.querySelectorAll(".contractor-Main-SearchString__Input input")].filter(visible);
      return {chips,body:String(document.body.innerText||"").slice(0,100000),settled:!busy,
        searchEmpty:search.length===0||search.length===1&&String(search[0].value||"").trim()==="",
        documentStamp:performance.timeOrigin};
    },{selectors:S});
  }catch(e){if(remount(e))return null;throw e;}
  if(!snapshot||!isCatalogRoute(p))return null;
  const {body,...rest}=snapshot;
  return {...rest,...parseCatalogCounts(body)};
}
async function stable(p,accept,timeout=15000){
  return poll(async()=>{
    const a=await state(p);if(!a?.settled||!a.searchEmpty||!accept(a))return null;
    await sleep(900);const b=await state(p);
    return b?.settled&&b.searchEmpty&&accept(b)&&JSON.stringify(a)===JSON.stringify(b)?b:null;
  },timeout);
}
const ready=s=>Number.isSafeInteger(s.matchedCount)&&s.matchedCount>=0;
// Saby is a long-lived SPA. The useful list is often already rendered
// while an unrelated resource still holds DOMContentLoaded. Follow the
// existing production INN search's commit + semantic readiness pattern.
// On reload, require a NEW document; never accept an old mounted list.
export async function openCatalogDocument(p,{reload=false}={}){
  await action("FOREGROUND",()=>p.bringToFront());
  let previous=null;
  if(isCatalogRoute(p)){
    if(!reload){
      const existing=await action("MOUNTED_READINESS",()=>stable(p,ready,7000));
      if(existing)return {mode:"mounted",matched:existing.matchedCount};
    }
    try{previous=await p.evaluate(()=>performance.timeOrigin);}catch(e){if(!remount(e))throw e;}
  }
  let navigationError;
  try{await p.goto(CATALOG,{waitUntil:"commit",timeout:15000});}
  catch(e){navigationError=e;if(!isCatalogRoute(p))throw Error(catalogErrorCode(e,"NAVIGATION"));}
  const result=await action("CATALOG_READINESS",()=>stable(p,s=>ready(s)&&Number.isFinite(s.documentStamp)&&
    (previous===null||s.documentStamp!==previous),20000));
  if(!result)throw Error(navigationError?catalogErrorCode(navigationError,"NAVIGATION"):"SABY_CATALOG_UI_CATALOG_NOT_READY");
  return {mode:"new_document",matched:result.matchedCount};
}
async function fieldFor(s){
  const direct=vis(s.getByPlaceholder(fieldLabel,{exact:true}));
  if(await direct.count()===1)return direct;
  // Custom Wasaby placeholders live beside, rather than on, the input.
  const markers=vis(s.locator('[data-qa="controls-Render__placeholder"]').filter({hasText:new RegExp("^"+fieldLabel+"$","u")}));
  if(await markers.count()!==1)return null;
  let ancestor=markers;
  for(let i=0;i<5;i++){
    ancestor=ancestor.locator("..");
    if(await ancestor.count()!==1)return null;
    const fields=vis(ancestor.locator('input:not([type]),input[type="text"],input[type="search"]'));
    const n=await fields.count();if(n>1)return null;if(n===1)return fields;
  }
  return null;
}
async function panel(p){
  const matches=[];
  for(const s of surfaces(p)){
    // Exact selectors from the authenticated catalog log, not guesses
    // based on screenshot captions or nested text occurrences.
    const popup=await unique(vis(s.locator('[data-name="controls-FilterPanelPopup"].contractor-FilterCompany__PanelExt')));
    if(!popup)continue;
    const find=await unique(vis(popup.locator('[data-qa="FilterPanel__filterButton"]')));
    const region=await unique(vis(popup.locator('.contractor-FilterAllPanel__Region-margin')));
    const field=await unique(vis(popup.locator('.contractor-ActivitiesChooseLookup input[type="text"]')));
    if(find&&region&&field&&norm(await find.innerText())==="Найти")matches.push({s,popup,region,field,find});
  }
  return matches.length===1?matches[0]:null;
}
// Region spellings are an exact-match allowlist, not a fuzzy match.
// The selected chip must be an actual label from the normal lookup.
export function catalogRegionLabels(region){
  const n=norm(region);
  if(!n||n.length>150||/[\x00-\x1f<>]/.test(n))return [];
  const variants=[n];
  if(/ область$/u.test(n))variants.push(n.replace(/ область$/u," обл"));
  if(/ автономный округ$/u.test(n))variants.push(n.replace(/ автономный округ$/u," АО"));
  if(/^Республика /u.test(n)){variants.push(n.replace(/^Республика /u,"Респ "));variants.push(n.slice(11)+" респ");}
  if(/^город /iu.test(n))variants.push(n.slice(6),"г "+n.slice(6));
  return [...new Set(variants)];
}
function categoryMatches(text,category){
  if(category===null)return false;
  const n=norm(text),code=String(category.code??"");
  if(!/^\d{2}(?:\.\d{1,2}){0,2}$/.test(code))return false;
  if(n===code)return true;
  if(n.startsWith(code+" ")||n.startsWith(code+":")||n.startsWith(code+" —")){
    const tail=n.slice(code.length).trim().replace(/^[:–—-]\s*/u,"");
    return /^\p{L}/u.test(tail)&&(!category.label||tail===category.label);
  }
  return Boolean(category.label&&n===category.label);
}
const filterMatches=(s,labels,category)=>{
  const chips=s?.chips?.map(norm)||[];
  return chips.length===(category?2:1)&&chips.filter(x=>labels.includes(x)).length===1&&
    (!category||chips.filter(x=>categoryMatches(x,category)).length===1);
};
async function selectedLabel(locator){
  const l=vis(locator.locator('[data-qa="SelectedCollection__item"]'));
  const n=await l.count();
  if(n===0)return "";
  return n===1?norm(await l.innerText()):null;
}
async function openPanel(p){
  let f=await panel(p);
  if(!f){
    // If a real popup is already mounting, do not toggle it closed.
    const mounted=await Promise.all(surfaces(p).map(s=>vis(s.locator('[data-name="controls-FilterPanelPopup"].contractor-FilterCompany__PanelExt')).count()));
    if(!mounted.some(Boolean))await clickObserved(p,S.filter);
    f=await poll(()=>panel(p),15000);
  }
  need(f,"FILTER_PANEL");return f;
}
async function closePanel(f){
  const close=await unique(vis(f.popup.locator('[data-qa="controls-stack-Button__close"]')));
  need(close,"PANEL_CLOSE");await close.click({timeout:5000});
  need(await poll(async()=>await f.popup.count()===0||!(await f.popup.isVisible()),5000),"PANEL_CLOSE_UNCONFIRMED");
}
async function findOption(surface,predicate){
  // Use provider-rendered options; ordinary row text is not a selector.
  const source=vis(surface.locator('[role="option"],[data-qa="regions-RegionItem__name"],[class*="controls-Suggest"] [class*="controls-ListView__item"],[class*="controls-Suggest"] [data-qa*="item"]'));
  const found=await source.evaluateAll((elements)=>elements.map(e=>(e.innerText||"").replace(/\s+/gu," ").trim()));
  const matches=[];
  for(let i=0;i<found.length;i++)if(predicate(found[i])){
    const l=source.nth(i);
    // A selected chip must not be re-used as a suggestion option.
    if(await l.evaluate(e=>!e.closest('[data-qa="SelectedCollection__item"]')))matches.push(i);
  }
  if(matches.length===1)return source.nth(matches[0]);
  if(matches.length>1){
    const roots=await source.evaluateAll((elements,ids)=>ids.filter(i=>!ids.some(j=>j!==i&&elements[j].contains(elements[i]))),matches);
    if(roots.length===1)return source.nth(roots[0]);
  }
  return null;
}
async function selectRegion(f,labels){
  const existing=await selectedLabel(f.region);
  if(existing&&labels.includes(existing))return existing;
  need(existing==="","REGION_NOT_EMPTY");
  const input=await unique(vis(f.region.locator('input[type="text"]')));
  need(input,"REGION_INPUT");
  await input.fill(labels[0]);
  const option=await poll(()=>findOption(f.s,x=>labels.includes(x)),10000);
  need(option,"REGION_OPTION");await option.click({timeout:5000});
  const chip=await poll(async()=>{const v=await selectedLabel(f.region);return labels.includes(v)?v:null;},10000);
  need(chip,"REGION_NOT_APPLIED");return chip;
}
async function selectCategory(f,category){
  const container=f.popup.locator(".contractor-ActivitiesChooseLookup");
  need(await selectedLabel(container)==="","CATEGORY_ALREADY_SELECTED");
  await f.field.fill(category.code);
  const option=await poll(()=>findOption(f.s,x=>categoryMatches(x,category)),10000);
  // Known text-only fallback is scoped to the filter popup; duplicates
  // are not resolved by selecting an arbitrary occurrence.
  const exact=option||await uniqueCatalogControl(vis(f.popup.getByText(category.label||category.code,{exact:true})));
  need(exact&&categoryMatches(await exact.innerText(),category),"CATEGORY_OPTION");
  await exact.click({timeout:5000});
  const selected=await poll(async()=>{const v=await selectedLabel(container);return categoryMatches(v,category)?v:null;});
  need(selected,"CATEGORY_NOT_APPLIED");
  return selected;
}
async function resetPanel(p){
  let f=await openPanel(p);
  const reset=await unique(vis(f.popup.locator('[data-qa="FilterPanel__resetButton"]')));
  need(reset&&norm(await reset.innerText())==="Сбросить","RESET_CONTROL");
  await reset.click({timeout:5000});
  f=await poll(()=>panel(p),10000)||await openPanel(p);
  need(await selectedLabel(f.region)===""&&await selectedLabel(f.popup.locator(".contractor-ActivitiesChooseLookup"))==="","RESET_UNCONFIRMED");
  return f;
}
// Capture only states that the adapter can restore with exact controls.
// An unrelated saved search is left alone, rather than overwritten.
export async function captureCatalogBaseline(p,{emit=null}={}){
  requireRoute(p);
  const s=await action("BASELINE_LIST",()=>stable(p,x=>ready(x)&&x.chips.length<=1&&!(x.selectedCount>0)));
  await inspectCatalogSurfaces(p,"baseline_list",emit);
  need(s,"BASELINE_UNSUPPORTED");
  const f=await action("BASELINE_PANEL",()=>openPanel(p));
  await inspectCatalogSurfaces(p,"baseline_panel",emit);
  const region=await action("BASELINE_REGION",()=>selectedLabel(f.region)),category=await action("BASELINE_CATEGORY",()=>selectedLabel(f.popup.locator(".contractor-ActivitiesChooseLookup")));
  const valid=category===""&&region!==null&&(region?s.chips.length===1&&s.chips[0]===region:s.chips.length===0);
  await action("BASELINE_CLOSE",()=>closePanel(f));
  need(valid,"BASELINE_UNSUPPORTED");
  return {chips:s.chips,region};
}
export async function restoreCatalogBaseline(p,baseline){
  requireRoute(p);
  const same=s=>JSON.stringify(s.chips)===JSON.stringify(baseline.chips)&&!(s.selectedCount>0);
  // A fresh ordinary catalog document clears ephemeral marks/popups.
  // Verify the account-restored filter, not just the old mounted DOM.
  await openCatalogDocument(p,{reload:true});
  const current=await stable(p,ready);
  need(current,"RESTORE_CATALOG_NOT_READY");
  if(!same(current)){
    const f=await resetPanel(p);
    if(baseline.region)await selectRegion(f,[baseline.region]);
    await f.find.click({timeout:5000});
    need(await stable(p,same),"RESTORE_UNCONFIRMED");
    await openCatalogDocument(p,{reload:true});
  }
  need(await stable(p,same),"RESTORE_UNCONFIRMED_AFTER_RELOAD");
  return true;
}
export async function observeRegionalCatalogFilter(p,{region,regionLabel,category=null,emit=null}={}){
  requireRoute(p);await p.bringToFront();
  const labels=[...new Set([...(regionLabel?[regionLabel]:[]),...catalogRegionLabels(region)])];
  need(labels.length>0&&(!category||/^\d{2}(?:\.\d{1,2}){0,2}$/.test(category.code)),"FILTER_SPEC");
  const initial=await stable(p,s=>Number.isSafeInteger(s.matchedCount)&&s.matchedCount>=0);
  need(initial,"CATALOG_NOT_READY");
  let selected=initial;
  let provenCategory=category;
  if(!filterMatches(initial,labels,category)){
    let f=await openPanel(p);
    const existingRegion=await selectedLabel(f.region);
    const existingCategory=await selectedLabel(f.popup.locator(".contractor-ActivitiesChooseLookup"));
    const regionOnly=initial.chips.length===1&&labels.includes(initial.chips[0])&&existingRegion===initial.chips[0]&&existingCategory==="";
    if(!regionOnly)f=await resetPanel(p);
    await action("SELECT_REGION",()=>selectRegion(f,labels));
    if(category){
      const label=await action("SELECT_CATEGORY",()=>selectCategory(f,category));
      // The exact label seen in the selected control may be used for
      // the filter chip, if the UI omits the numerical code there.
      const display=label===category.code?"":label.startsWith(category.code)?label.slice(category.code.length).trim().replace(/^[:–—-]\s*/u,""):label;
      provenCategory={...category,...(display?{label:display}:{})};
    }
    need(await f.find.count()===1&&norm(await f.find.innerText())==="Найти","FIND_ACTION");
    await action("APPLY_FILTER",()=>f.find.click({timeout:5000}));
    selected=await stable(p,s=>filterMatches(s,labels,provenCategory)&&Number.isSafeInteger(s.matchedCount)&&s.matchedCount>=0&&
      (initial.chips.length!==s.chips.length||catalogFilterDigest(initial.chips)!==catalogFilterDigest(s.chips)));
  }
  await inspectCatalogSurfaces(p,"filtered_results",emit);
  need(selected&&filterMatches(selected,labels,provenCategory),"BOUNDED_FILTER");
  // A filter/count is a planning observation, never completeness proof.
  return {region,scope:"all",count:selected.matchedCount,filterDigest:catalogFilterDigest(selected.chips),
    chips:selected.chips,regionLabels:labels,category:provenCategory,observed:true};
}
export async function prepareVerifiedCatalogBatch(p,{observed,maxRows=10000,emit=null}={}){
  need(Number.isSafeInteger(maxRows)&&maxRows>=1&&maxRows<=10000,"LIMIT");
  requireRoute(p);
  need(observed?.observed===true&&observed.count>=1&&observed.count<=maxRows,"BOUNDED_FILTER");
  const region=observed.region,scope=observed.scope;
  const bounded=await stable(p,s=>filterMatches(s,observed.regionLabels,observed.category)&&catalogFilterDigest(s.chips)===observed.filterDigest&&s.matchedCount===observed.count);
  need(bounded,"FILTER_CHANGED");
  emit?.({stage:"bounded_filter_verified",count:bounded.matchedCount});
  await clickObserved(p,S.selection);
  const all=await control(p,allLabels);
  await inspectCatalogSurfaces(p,"selection_panel",emit);
  need(all,"SELECT_ALL_CONTROL");await action("SELECT_ALL",()=>all.click({timeout:5000}));
  const exact=s=>filterMatches(s,observed.regionLabels,observed.category)&&catalogFilterDigest(s.chips)===observed.filterDigest&&s.matchedCount===bounded.matchedCount&&s.selectedCount===bounded.matchedCount;
  const selected=await stable(p,exact);
  await inspectCatalogSurfaces(p,"selected_all",emit);
  need(selected,"SELECTION_COUNT");
  const batch={region,scope,count:selected.matchedCount,filterDigest:catalogFilterDigest(selected.chips)};
  need(await control(p,exportLabels,{text:false}),"EXPORT_MENU_CONTROL");
  return {batch,adapter:{
    select:async b=>{need(b===batch&&await stable(p,exact),"SELECTION_CHANGED");},
    attest:async b=>{
      const s=await stable(p,exact);need(b===batch&&s,"ATTESTATION");
      return {region,scope,filterDigest:catalogFilterDigest(s.chips),matchedCount:s.matchedCount,selectedCount:s.selectedCount,settled:true,exactFilters:true,allSelected:true};
    },
    exportSelected:async b=>{
      need(b===batch&&await stable(p,exact),"PRE_EXPORT_SELECTION");
      const button=await across(p,s=>controls(s,exportLabels,{text:false}));need(button,"EXPORT_CONTROL_CHANGED");
      for(const s of surfaces(p))need(await controls(s,excelLabels).count()===0,"EXCEL_ALREADY_VISIBLE");
      // The acquisition ledger has reserved the account before this
      // click, including if this account directly initiates a download.
      let download=null,extra=0;
      const observe=d=>{if(download)extra++;else download=d;};
      p.on("download",observe);
      try{
        await action("EXPORT_MENU_CLICK",()=>button.click({timeout:5000}));
        const next=await poll(async()=>{if(download)return {download};const x=await across(p,s=>controls(s,excelLabels));return x?{excel:x}:null;},12000);
        await inspectCatalogSurfaces(p,"export_menu",emit);need(next,"EXPORT_MENU");
        if(!next.download){
          need(await stable(p,exact),"MENU_SELECTION_CHANGED");
          const excel=await across(p,s=>controls(s,excelLabels));need(excel,"EXCEL_CONTROL_CHANGED");
          // Never send a second action if a direct download started.
          if(!download)await action("EXCEL_CLICK",()=>excel.click({timeout:5000}));
        }
        const file=await poll(()=>download,90000);
        await inspectCatalogSurfaces(p,file?"download_observed":"download_unconfirmed",emit);
        need(file&&extra===0&&await action("DOWNLOAD_RESULT",()=>file.failure())===null,"DOWNLOAD_UNCONFIRMED");
        const filename=await file.path();
        need(typeof filename==="string"&&/\.xlsx$/i.test(file.suggestedFilename()),"DOWNLOAD_FORMAT");
        const st=await fs.stat(filename);need(st.isFile()&&st.size>0&&st.size<=64*1024*1024&&extra===0,"DOWNLOAD_SIZE");
        return fs.readFile(filename);
      }finally{p.off("download",observe);}
    }
  }};
}

export async function prepareRegionalCatalogPilot(p,{region,regionLabel,maxRows=2000,emit=()=>{}}={}){
  const observed=await observeRegionalCatalogFilter(p,{region,regionLabel,category:{code:"49.41",label:"Деятельность автомобильного грузового транспорта"},emit});
  return prepareVerifiedCatalogBatch(p,{observed,maxRows,emit});
}
