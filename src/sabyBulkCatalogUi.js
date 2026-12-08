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
function requireRoute(p){need(trusted(p)&&new URL(p.url()).pathname==="/page/company-list-prof","ROUTE");}
const surfaces=p=>p.context().pages().flatMap(x=>x.frames()).filter(trusted);
async function poll(fn,timeout=12000){
  const end=Date.now()+timeout;
  do{const result=await fn();if(result)return result;if(Date.now()>=end)return null;await sleep(400);}while(true);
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
  need(l,"OBSERVED_CONTROL");await l.click({timeout:5000});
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
export async function inspectCatalogSurfaces(page,stage,emit=()=>{}){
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
async function state(p){
  requireRoute(p);
  if(!await unique(vis(p.locator(S.list)))||!await unique(vis(p.locator(S.view))))return null;
  const chips=(await vis(p.locator(S.chips)).allInnerTexts()).map(norm);
  const body=await p.locator("body").innerText({timeout:3000});
  const busy=await p.evaluate(()=>{
    const root=document.querySelector('[data-qa="contractorMain-listBrowser__list"]');
    if(!root)return true;
    const scope=root.closest(".controls-Scroll-Container")||root.parentElement;
    const visible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none";};
    return !scope||[...scope.querySelectorAll('[aria-busy="true"],[role="progressbar"],[class*="loading-indicator_overlay"]')].some(visible);
  });
  return {chips,...parseCatalogCounts(body),settled:!busy};
}
async function stable(p,accept){
  return poll(async()=>{
    const a=await state(p);if(!a?.settled||!accept(a))return null;
    await sleep(900);const b=await state(p);
    return b?.settled&&accept(b)&&JSON.stringify(a)===JSON.stringify(b)?b:null;
  },15000);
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
// First useful bounded partition. Never infer all-region completeness or
// zero fleet. All selection and count must be proven, including after menu.
export async function prepareRegionalCatalogPilot(p,{region,regionLabel,maxRows=2000,emit=()=>{}}={}){
  need(Number.isSafeInteger(maxRows)&&maxRows>=2&&maxRows<=10000,"LIMIT");
  requireRoute(p);await p.bringToFront();
  const initial=await stable(p,s=>(catalogFilterProof(s.chips,regionLabel)||catalogFilterProof(s.chips,regionLabel,true))&&Number.isSafeInteger(s.matchedCount)&&s.matchedCount>0);
  await inspectCatalogSurfaces(p,"initial",emit);
  need(initial,"REGION_FILTER");
  emit({stage:"initial_verified",matched:initial.matchedCount});
  let bounded;
  if(catalogFilterProof(initial.chips,regionLabel,true)){
    // Account-side search preferences may survive a clean profile.
    // Reuse only the exact already-applied filter, not an arbitrary history.
    need(initial.matchedCount>=2&&initial.matchedCount<=maxRows,"BOUNDED_FILTER");
    bounded=initial;
  }else{
    let f=await panel(p);
    if(!f){await clickObserved(p,S.filter);f=await poll(()=>panel(p),15000);}
    await inspectCatalogSurfaces(p,"filter_panel",emit);
    need(f,"FILTER_PANEL");
    const chosen=vis(f.region.locator('[data-qa="SelectedCollection__item"]'));
    need(await chosen.count()===1&&norm(await chosen.innerText())===regionLabel,"PANEL_REGION");
    need(await f.popup.locator('.contractor-ActivitiesChooseLookup [data-qa="SelectedCollection__item"]').count()===0,"CATEGORY_ALREADY_SELECTED");
    await f.field.fill("49.41");
    const option=await poll(async()=>{
      if(!trusted(f.s))return null;
      const l=vis(f.s.getByRole("option").filter({hasText:categoryRE}));
      if(await l.count())return uniqueCatalogControl(l);
      return uniqueCatalogControl(vis(f.s.getByText(categoryRE)));
    },10000);
    await inspectCatalogSurfaces(p,"category_options",emit);
    need(option&&isCatalogCategory(await option.innerText()),"CATEGORY_OPTION");
    await option.click({timeout:5000});
    const selectedCategory=await poll(async()=>{
      const l=vis(f.popup.locator('.contractor-ActivitiesChooseLookup [data-qa="SelectedCollection__item"]'));
      return await l.count()===1&&isCatalogCategory(await l.innerText())?l:null;
    });
    need(selectedCategory,"CATEGORY_NOT_APPLIED");
    // Only the actual verified filter action, scoped to the current panel.
    need(await f.find.count()===1&&norm(await f.find.innerText())==="Найти","FIND_ACTION");
    await f.find.click({timeout:5000});
    bounded=await stable(p,s=>catalogFilterProof(s.chips,regionLabel,true)&&Number.isSafeInteger(s.matchedCount)&&s.matchedCount>=2&&s.matchedCount<=maxRows&&s.matchedCount<initial.matchedCount);
  }
  await inspectCatalogSurfaces(p,"filtered_results",emit);
  need(bounded,"BOUNDED_FILTER");
  emit({stage:"bounded_filter_verified",count:bounded.matchedCount});
  await clickObserved(p,S.selection);
  const all=await control(p,allLabels);
  await inspectCatalogSurfaces(p,"selection_panel",emit);
  need(all,"SELECT_ALL_CONTROL");await all.click({timeout:5000});
  const exact=s=>catalogFilterProof(s.chips,regionLabel,true)&&catalogFilterDigest(s.chips)===catalogFilterDigest(bounded.chips)&&s.matchedCount===bounded.matchedCount&&s.selectedCount===bounded.matchedCount;
  const selected=await stable(p,exact);
  await inspectCatalogSurfaces(p,"selected_all",emit);
  need(selected,"SELECTION_COUNT");
  const batch={region,scope:"all",count:selected.matchedCount,filterDigest:catalogFilterDigest(selected.chips)};
  need(await control(p,exportLabels,{text:false}),"EXPORT_MENU_CONTROL");
  return {batch,adapter:{
    select:async b=>{need(b===batch&&await stable(p,exact),"SELECTION_CHANGED");},
    attest:async b=>{
      const s=await stable(p,exact);need(b===batch&&s,"ATTESTATION");
      return {region,scope:"all",filterDigest:catalogFilterDigest(s.chips),matchedCount:s.matchedCount,selectedCount:s.selectedCount,settled:true,exactFilters:true,allSelected:true};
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
        await button.click({timeout:5000});
        const next=await poll(async()=>{if(download)return {download};const x=await across(p,s=>controls(s,excelLabels));return x?{excel:x}:null;},12000);
        await inspectCatalogSurfaces(p,"export_menu",emit);need(next,"EXPORT_MENU");
        if(!next.download){
          need(await stable(p,exact),"MENU_SELECTION_CHANGED");
          const excel=await across(p,s=>controls(s,excelLabels));need(excel,"EXCEL_CONTROL_CHANGED");
          // Never send a second action if a direct download started.
          if(!download)await excel.click({timeout:5000});
        }
        const file=await poll(()=>download,90000);
        await inspectCatalogSurfaces(p,file?"download_observed":"download_unconfirmed",emit);
        need(file&&extra===0&&await file.failure()===null,"DOWNLOAD_UNCONFIRMED");
        const filename=await file.path();
        need(typeof filename==="string"&&/\.xlsx$/i.test(file.suggestedFilename()),"DOWNLOAD_FORMAT");
        const st=await fs.stat(filename);need(st.isFile()&&st.size>0&&st.size<=64*1024*1024&&extra===0,"DOWNLOAD_SIZE");
        return fs.readFile(filename);
      }finally{p.off("download",observe);}
    }
  }};
}
