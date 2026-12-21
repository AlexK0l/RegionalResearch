import {anyStatus,regionChips,sameRegionCaption} from "./sabyCatalogScope.js";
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
  selection:'[data-qa="toggleOperationsPanel"]',
  operations:'[data-qa="controls-operationsPanelV"]',
  counter:'[data-qa="controls-operations__simpleMultiSelector"]',
  headerMark:'[data-qa="controls-CheckboxMarker"].controls-MultiSelector__checkbox',
  export:'[data-qa="export"][data-name="export"]'
};
const fieldLabel="Введите наименование или ОКВЭД";
const categoryRE=/^(?:49\.41(?:[ \u00a0:–—-]+Деятельность автомобильного грузового транспорта)?|Деятельность автомобильного грузового транспорта(?:[ \u00a0:–—-]+49\.41)?)$/iu;
const allLabels=["Отметить все","Отметить всё","Выбрать все","Выбрать всё","Отметить все записи","Выбрать все записи","Отметить все компании","Выбрать все компании","Отметить все организации","Выбрать все организации","Отметить все найденные","Выбрать все найденные"];
const exportLabels=["Выгрузить","Выгрузить в файл"];
const excelLabels=["Excel","XLS","XLSX","*.xls","*.xlsx","В Excel"];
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
    let l=surface.getByRole("button",{name,exact:true})
      .or(surface.getByRole("menuitem",{name,exact:true}))
      .or(surface.getByRole("checkbox",{name,exact:true}))
      .or(surface.locator("[title="+JSON.stringify(name)+"],[aria-label="+JSON.stringify(name)+"]"));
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
      const known=x=>{const v=norm(x);return allow.has(v)||
        /^(?:Найдено|Отмечено|Выбрано)\s*:?\s*(?:[0-9]{1,5}(?: [0-9]{3})?|вс[её])$/iu.test(v)||
        /^(?:Отметить|Выбрать) вс[её](?: (?:записи|компании|организации|найденные))?(?:\s*\([0-9 ]{1,8}\)|\s+[0-9 ]{1,8})?$/iu.test(v)||
        /^(?:49\.41[ :–—-]+Деятельность автомобильного грузового транспорта|Деятельность автомобильного грузового транспорта[ :–—-]+49\.41)$/iu.test(v)?v:null;};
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
      const blocks=[...document.querySelectorAll(selectors.chips)].filter(visible);
      const chips=[];
      let neutral=0;const statusCandidates=[];
      const shape={};
      for(const block of blocks){
        const clean=v=>String(v||"").replace(/\s+/gu," ").trim();
        const label=clean(block.innerText);
        const wrappers=[...block.querySelectorAll(".controls-FilterView__text-wrapper")].filter(visible);
        const w=wrappers.length===1?wrappers[0]:null;
        // Wasaby exposes the field on the caption, its wrapper or the block.
        // Never infer an unrestricted list from the visible word "Все" alone.
        const fields=[...new Set([block,...block.querySelectorAll('[name]'),...block.querySelectorAll('[data-name]')])].filter(visible);
        const binding=n=>[n.getAttribute("name"),n.getAttribute("data-name")].filter(t=>t&&
          !(t===n.getAttribute("data-qa")&&/^FilterView__/u.test(t)));
        const named=fields.filter(n=>binding(n).length);
        const fieldIs=(n,re)=>binding(n).length>0&&binding(n).every(t=>re.test(t));
        const titles=[...new Set([block,w,...named,...block.querySelectorAll(".controls-FilterView__text[title]")].filter(Boolean)
          .filter(visible).map(node=>clean(node.getAttribute("title"))).filter(Boolean))];
        const enabled=!!w&&w.classList.contains("controls-FilterView__text_state_enabled");
        const cloud=!!(w?.classList.contains("controls-FilterView__text_state_cloud")||block.closest(".controls-FilterView__cloud"));
        const removable=!!block.querySelector('[data-qa="FilterView__iconReset"],[data-qa*="cross" i],[aria-label="Удалить"],[title="Удалить"]');
        const all=/^(?:Все|Всё)$/iu.test(label);
        const captions=w?[...w.querySelectorAll(".controls-FilterView__text")].filter(visible):[];
        const frequent=block.classList?.contains("controls-FilterView__frequentFilter")===true&&
          captions.length===1&&clean(captions[0].innerText)===label;
        const statusName=n=>fieldIs(n,/^(?:status|companyStatus)$/iu);
        // The same Status can be annotated on a wrapper and its child.
        // Sibling fields or a second different field are never one status.
        const statusField=named.length>=1&&named.length<=2&&named.every(statusName)&&
          (named.length===1||named[0].contains?.(named[1])===true||named[1].contains?.(named[0])===true);
        const isStatus=t=>/^статус(?: компании)?$/iu.test(t);
        const statusTitle=t=>isStatus(t)||t===label||
          (/^статус(?: компании)?\s*:/iu.test(t)&&clean(t.slice(t.indexOf(":")+1))===label);
        // An applied Status is also rendered as a cloud with no name
        // attribute. Its own caption must explicitly say "any status".
        // A bare "Все", an activity, or a hint outside this chip cannot
        // establish the status. Keep this cloud in the filter digest.
        const explicitAny=/^(?:в любом статусе|любой статус)$/iu.test(label);
        const statusCloud=cloud&&!named.length&&!!w&&explicitAny&&captions.length===1&&
          clean(captions[0].innerText)===label;
        const arrow=block.classList?.contains("controls-FilterView__block-withArrow")===true;
        const nativeAny=explicitAny&&frequent&&enabled&&arrow&&!cloud&&!removable&&!named.length;
        const labelled=!named.length&&!!w&&titles.some(t=>isStatus(t)||
          (/^статус(?: компании)?\s*:/iu.test(t)&&clean(t.slice(t.indexOf(":")+1))===label));
        const status=statusField||labelled||statusCloud||nativeAny;
        if(blocks.length===1)Object.assign(shape,{all_label:all,enabled,frequent,cloud,removable,explicit_any:explicitAny,
          caption_count:captions.length,status_cloud:statusCloud,arrow,native_any:nativeAny,labelled_status:labelled,
          active_label:/^(?:действующие|только действующие|действующие компании)$/iu.test(label),
          all_partners_label:/^все контрагенты$/iu.test(label),
          wrapper_count:wrappers.length,named_count:named.length,status_field:statusField,
          title_count:titles.length,same_title:titles.length===1&&titles[0]===label,
          other_title:titles.some(t=>!statusTitle(t)),region_field:named.length===1&&fieldIs(named[0],/^region$/iu)});
        // Only the native frequent filter can repeat its own neutral
        // caption as a tooltip. Never suppress a cloud, field or cross.
        if(all&&enabled&&!named.length&&!cloud&&!removable&&
           (!titles.length||frequent&&titles.every(t=>t===label)))neutral++;
        else {
          chips.push(label);
          if(status&&wrappers.length<=1&&titles.every(statusTitle))statusCandidates.push(label);
        }
      }
      if(neutral>1)return null;
      const search=[...document.querySelectorAll(".contractor-Main-SearchString__Input input")].filter(visible);
      const counter=[...document.querySelectorAll(selectors.operations+" "+selectors.counter)].filter(visible);
      const counterText=counter.length===1?String(counter[0].innerText||"").replace(/\s+/gu," ").trim():"";
      return {chips,neutral,statusCandidates,shape,body:String(document.body.innerText||"").slice(0,100000),counterText,settled:!busy,
        searchEmpty:search.length===0||search.length===1&&String(search[0].value||"").trim()==="",
        documentStamp:performance.timeOrigin};
    },{selectors:S});
  }catch(e){if(remount(e))return null;throw e;}
  if(!snapshot||!isCatalogRoute(p))return null;
  const {body,statusCandidates=[],...rest}=snapshot;
  const statusChip=statusCandidates.length===1&&anyStatus(statusCandidates[0])?statusCandidates[0]:null;
  return {...rest,...(statusChip?{statusChip}:{}),...parseCatalogCounts(body)};
}
async function stable(p,accept,timeout=15000,observe=null){
  return poll(async()=>{
    const a=await state(p);observe?.(a);if(!a?.settled||!a.searchEmpty||!accept(a))return null;
    await sleep(900);const b=await state(p);observe?.(b);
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
  if(/ область$/u.test(n))variants.push(n.replace(/ область$/u," обл"),n.replace(/ область$/u," обл."));
  if(/ автономный округ$/u.test(n))variants.push(n.replace(/ автономный округ$/u," АО"));
  if(/^Республика /u.test(n)){variants.push(n.replace(/^Республика /u,"Респ "));variants.push(n.slice(11)+" респ");}
  if(/^город /iu.test(n))variants.push(n.slice(6),"г "+n.slice(6));
  return [...new Set(variants)];
}
// An OKVED query is a scheduling hint. Saby also returns its own
// commercial activity taxonomy, whose displayed labels need not be the
// official OKVED descriptions. The exact provider label actually chosen
// is carried forward, never represented as proof of a company's OKVED.
const taxonomyHints=Object.freeze({
  "49.41":{queries:["Деятельность автомобильного грузового транспорта","Грузовые перевозки"],match:/груз.{0,45}(?:перевоз|транспорт)|(?:перевоз|транспорт).{0,45}груз/iu},
  "01":{queries:["Сельское хозяйство","Растениеводство"],match:/сельск.{0,15}хозяйств|сельхоз|растениевод|животновод|аграр|фермер/iu},
  "02":{queries:["Лесоводство","Лесозаготовки"],match:/лесозаготов|лесовод|лесн.{0,15}хозяйств/iu},
  "08":{queries:["Добыча прочих полезных ископаемых","Добыча"],match:/добыч|карьер/iu},
  "16":{queries:["Обработка древесины","Деревообработка"],match:/деревообработ|обработ.{0,15}древесин|лесопил/iu},
  "41":{queries:["Строительство зданий"],match:/строительств.{0,20}(?:здан|жил|объект)/iu},
  "42":{queries:["Строительство инженерных сооружений","Строительство дорог"],match:/строительств.{0,30}(?:сооружен|дорог)|дорожн.{0,20}строитель/iu},
  "46":{queries:["Оптовая торговля"],match:/оптов.{0,20}торгов/iu},
  "52":{queries:["Складское хозяйство","Логистика"],match:/склад|логист|экспедиц|вспомогательн.{0,40}транспорт/iu},
  "64.91":{queries:["Финансовая аренда","Лизинг"],match:/лизинг|финансов.{0,15}аренд/iu},
  "77.12":{queries:["Аренда грузового транспорта","Аренда грузовых автомобилей"],match:/аренд.{0,40}груз|прокат.{0,40}груз/iu}
});
const taxonomyCode=/^\d{2}(?:\.\d{1,2}){0,2}$/u;
function taxonomyText(x){
  const n=norm(x);
  // Only short taxonomy captions from the activity lookup, not company
  // rows, addresses, arbitrary page content or credential-like strings.
  return n.length>0&&n.length<=220&&/^[\p{L}\p{N}\s.,:;()«»'"\/&+–—-]+$/u.test(n)&&
    !/\d{6,}|https?:|@/iu.test(n)?n:"";
}
function taxonomyParts(x){
  const text=taxonomyText(x);
  if(!text)return {text:"",codes:[],description:""};
  const found=[...text.matchAll(/(?<![\d.])\d{2}(?:\.\d{1,2}){0,2}(?![\d.])/gu)];
  const codes=[...new Set(found.map(m=>m[0]))];
  const description=codes.length===1?norm(text.replace(/(?<![\d.])\d{2}(?:\.\d{1,2}){0,2}(?![\d.])/gu," ")
    .replace(/^[\s:;(),.–—-]+|[\s:;(),.–—-]+$/gu,"").replace(/\(\s*\)/gu,"")):text;
  return {text,codes,description};
}
const sameTaxonomy=(a,b)=>norm(a).toLocaleLowerCase("ru")===norm(b).toLocaleLowerCase("ru");
function provenLabels(category){
  return Array.isArray(category?.providerLabels)?[...new Set(category.providerLabels.map(taxonomyText).filter(Boolean))].slice(0,8):[];
}
export function catalogTaxonomyMatch(text,category){
  if(!category||!taxonomyCode.test(String(category.code??"")))return false;
  const item=taxonomyParts(text),code=String(category.code),known=provenLabels(category);
  if(!item.text||item.codes.some(c=>c!==code))return false;
  if(known.length)return known.some(k=>sameTaxonomy(k,item.text)||sameTaxonomy(k,item.description));
  return item.codes.length===1&&item.codes[0]===code||
    Boolean(category.label&&sameTaxonomy(category.label,item.text));
}
const categoryMatches=catalogTaxonomyMatch;
export function catalogTaxonomyOptions(labels,category){
  if(!category||!taxonomyCode.test(String(category.code??""))||!Array.isArray(labels))return [];
  const known=provenLabels(category),code=String(category.code),hint=taxonomyHints[code];
  const items=labels.map((label,index)=>({...taxonomyParts(label),index})).filter(x=>x.text);
  // Independent rows with the same caption cannot be resolved by index.
  return items.filter(x=>items.filter(y=>sameTaxonomy(x.text,y.text)).length===1).map(x=>{
    if(x.codes.some(c=>c!==code))return null;
    const exactCode=x.codes.length===1&&x.codes[0]===code;
    const exactName=Boolean(category.label&&sameTaxonomy(category.label,x.description));
    let score=0,mode="";
    if(known.length){
      if(!catalogTaxonomyMatch(x.text,category))return null;
      score=200;mode="same_provider_category";
    }else if(exactCode){score=100+(exactName?10:0);mode="explicit_code";}
    else if(exactName){score=90;mode="exact_description";}
    else if(hint?.match.test(x.text)){score=70;mode="provider_category";}
    // Relevant provider taxonomy is sufficient for a sampling filter.
    // It is not sufficient for company identity, negative fleet evidence,
    // a verified economic code or inferred target coverage.
    if(!score)return null;
    return {index:x.index,label:x.text,description:x.description,score,mode};
  }).filter(Boolean).sort((a,b)=>b.score-a.score||a.label.localeCompare(b.label,"ru")||a.index-b.index);
}
const filterMatches=(s,labels,category,status="")=>{
  const chips=regionChips(s,status)?.map(norm)||[];
  return chips.length===(category?2:1)&&chips.filter(x=>labels.includes(x)).length===1&&
    (!category||chips.filter(x=>categoryMatches(x,category)).length===1);
};
async function selectedLabel(locator){
  const l=vis(locator.locator('[data-qa="SelectedCollection__item"]'));
  const n=await l.count();
  if(n===0)return "";
  return n===1?norm(await l.innerText())||null:null;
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
// Real region lookup contains both a selectable region and a breadcrumb
// with identical text. A breadcrumb is not a second selectable region.
// Inspect the exact region-name nodes in the current suggestion popup.
async function regionOption(f,labels){
  const popups=vis(f.s.locator('[data-qa="controls-suggestPopup"]'));
  const count=await popups.count();
  if(count>1)return null;
  const source=count===1?
    vis(popups.locator('[data-qa="regions-RegionItem__name"]')):
    vis(f.popup.getByRole("option"));
  const matches=await source.evaluateAll((elements,allowed)=>elements.map((e,index)=>{
    const text=String(e.innerText||"").replace(/\s+/gu," ").trim();
    return allowed.includes(text)&&!e.closest('[data-qa="breadcrumbs_view"],[data-qa="breadcrumbs_item"],[data-qa="SelectedCollection__item"],.controls-Grid__row-cell__content_colspaned')?index:-1;
  }).filter(i=>i>=0),labels);
  if(matches.length!==1)return null;
  return source.nth(matches[0]);
}
function regionQueries(labels){
  return [...new Set(labels.flatMap(x=>catalogRegionLabels(x.replace(/ обл\.?$/u," область"))))].slice(0,3);
}
async function selectRegion(f,labels){
  const existing=await selectedLabel(f.region);
  if(existing&&labels.includes(existing))return existing;
  need(existing==="","REGION_NOT_EMPTY");
  const input=await unique(vis(f.region.locator('input[type="text"]')));
  need(input,"REGION_INPUT");
  for(const query of regionQueries(labels)){
    await input.fill(query);
    const option=await poll(async()=>{
      if(norm(await input.inputValue())!==query)return null;
      const a=await regionOption(f,labels);
      if(!a)return null;
      const caption=norm(await a.innerText());
      await sleep(350);
      const b=await regionOption(f,labels);
      return b&&norm(await input.inputValue())===query&&norm(await b.innerText())===caption?b:null;
    },4500);
    if(!option)continue;
    await action("REGION_CHOICE",()=>option.click({timeout:5000}));
    const chip=await poll(async()=>{const v=await selectedLabel(f.region);return labels.includes(v)?v:null;},8000);
    need(chip,"REGION_NOT_APPLIED");return chip;
  }
  throw Error("SABY_CATALOG_UI_REGION_OPTION");
}
// The authenticated 8 Dec log shows this exact floating Wasaby
// suggestion box. It is mounted outside the filter panel. Read its
// logical rows, not their decorative children or unrelated page text.
async function activityRows(f){
  const boxes=vis(f.s.locator('[data-qa="controls-suggestPopup"] .contractor-ActivitiesChooseLookup__suggestBox'));
  const n=await boxes.count();
  if(n>1)return null;
  if(n===1)return vis(boxes.locator('[data-qa="item"]'));
  // Accessible options for other supported layouts, scoped to this
  // popup rather than to company rows in the surrounding catalog.
  return vis(f.popup.getByRole("option"));
}
async function activitySnapshot(f,query){
  if(norm(await f.field.inputValue())!==query)return null;
  const rows=await activityRows(f);
  if(!rows)return null;
  const n=await rows.count();
  if(n===0||n>40)return null;
  const raw=await rows.evaluateAll(nodes=>nodes.map(e=>{
    const text=String(e.innerText||"").replace(/\s+/gu," ").trim();
    if(text)return text;
    const titles=[e,...e.querySelectorAll("[title]")].map(x=>x.getAttribute("title")).filter(Boolean);
    return [...new Set(titles)].join(" ");
  }));
  return {rows,labels:raw.map(taxonomyText)};
}
async function stableActivity(f,query,category,timeout){
  let last=[];
  const selected=await poll(async()=>{
    const a=await activitySnapshot(f,query);
    if(!a)return null;
    last=a.labels;
    const options=catalogTaxonomyOptions(a.labels,category);
    if(!options.length)return null;
    await sleep(350);
    const b=await activitySnapshot(f,query);
    if(!b||JSON.stringify(a.labels)!==JSON.stringify(b.labels))return null;
    return {rows:b.rows,labels:b.labels,option:options[0]};
  },timeout);
  return {selected,labels:last};
}
async function selectCategory(f,category,emit=null){
  const container=f.popup.locator(".contractor-ActivitiesChooseLookup");
  need(await selectedLabel(container)==="","CATEGORY_ALREADY_SELECTED");
  const queries=[String(category.code),...provenLabels(category),category.label,...(taxonomyHints[category.code]?.queries||[])]
    .map(taxonomyText).filter(Boolean);
  for(const [index,query] of [...new Set(queries)].slice(0,3).entries()){
    // The short two-digit OKVED classes may not open a suggestions
    // list at all. Search the relevant human-readable terms as well.
    await f.field.fill(query);
    const {selected,labels}=await stableActivity(f,query,category,index===0&&query.length===2?2600:4500);
    emit?.({stage:"category_lookup",code:category.code,query,options:labels.slice(0,15),
      chosen:selected?.option.label??null,mode:selected?.option.mode??null});
    if(!selected)continue;
    const {option}=selected;
    const target=selected.rows.nth(option.index);
    const latest=await activitySnapshot(f,query);
    need(latest&&JSON.stringify(latest.labels)===JSON.stringify(selected.labels)&&
      latest.labels[option.index]===option.label,"CATEGORY_CHANGED");
    // All following proofs use the actual observed provider caption.
    // A code-looking caption with a conflicting code was excluded above.
    const exactLabels=[...new Set([option.label,option.description].map(taxonomyText).filter(Boolean))];
    const proof={...category,providerLabels:exactLabels,providerMode:option.mode};
    await action("CATEGORY_CHOICE",()=>target.click({timeout:5000}));
    const applied=await poll(async()=>{
      const v=await selectedLabel(container);
      return v&&catalogTaxonomyMatch(v,proof)?v:null;
    },8000);
    need(applied,"CATEGORY_NOT_APPLIED");
    const result={...proof,providerLabels:[...new Set([...exactLabels,applied])]};
    emit?.({stage:"category_selected",code:category.code,label:applied,mode:option.mode});
    return result;
  }
  throw Error("SABY_CATALOG_UI_CATEGORY_OPTION");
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
// The full filter panel reset/apply sequence was exercised on the real
// account during regional acquisition and restore. Reuse that exact
// control path for individual INN searches, even with multiple chips.
// Do not use the cloud's hover-dependent reset cross.
export async function clearCatalogFiltersForIndividualSearch(p){
  requireRoute(p);
  const f=await action("INDIVIDUAL_RESET",()=>resetPanel(p));
  need(await f.find.count()===1&&norm(await f.find.innerText())==="Найти","FIND_ACTION");
  await action("INDIVIDUAL_APPLY",()=>f.find.click({timeout:5000}));
}
async function regionRemovalControl(region){
  const button=vis(region.locator('[data-qa="SelectedCollection__item"] [data-qa="SelectedCollection__item__cross"]'));
  if(await button.count()===0){
    // Wasaby can render the cross only on hover. Never look outside
    // the one selected region, even if another field has a visible cross.
    const selected=await unique(vis(region.locator('[data-qa="SelectedCollection__item"]')));
    if(selected&&typeof selected.hover==="function")await selected.hover({timeout:1500});
  }
  return unique(button);
}
// Only remove the existing category when the region and all existing
// visible filters are independently accounted for. A full reset is
// the fallback for a different region or an unfamiliar filter state.
async function configureRegionPanel(p,initial,labels,status="",emit=null){
  // A reset would erase a user-selected status. With such a baseline
  // change only the proven region field. Never click a global reset.
  if(status){
    const original=regionChips(initial,status);
    need(original&&original.length<=1,"STATUS_SCOPE_CHANGED");
    const f=await openPanel(p);
    try{
      // The toolbar and popup are separate Wasaby components. A visible
      // input does not imply the SelectedCollection has mounted. Only an
      // absent expected value may be retried, never a conflicting one.
      const box=f.popup.locator(".contractor-ActivitiesChooseLookup");
      let seen=false,current,reads=0;
      const end=Date.now()+6500;
      for(;;){
        requireRoute(p);
        current=await selectedLabel(f.region);
        const category=await selectedLabel(box);
        const agrees=original.length===1?sameRegionCaption(current,original[0]):current==="";
        const pending=!seen&&original.length===1&&current===""&&category==="";
        reads++;
        if(reads===1||!pending||Date.now()>=end)emit?.({stage:"region_panel_check",reads,
          expected:original.length===1,present:!!current,ambiguous:current===null,region_matches:agrees,
          category_present:!!category,category_ambiguous:category===null,waiting:pending});
        if(!pending){
          need(agrees&&category==="","STATUS_PANEL_CHANGED");
          if(seen)break;
          seen=true;
        }
        need(Date.now()<end,"REGION_PANEL_NOT_MOUNTED");
        await sleep(220);
      }
      if(current&&!labels.some(label=>sameRegionCaption(label,current))){
        const remove=await regionRemovalControl(f.region);
        need(remove,"REGION_REMOVE_UNAVAILABLE");
        await action("CLEAR_REGION",()=>remove.click({timeout:5000}));
        need(await poll(async()=>await selectedLabel(f.region)==="",7000),"REGION_CLEAR_UNCONFIRMED");
      }
      if(labels.length&&!labels.some(label=>sameRegionCaption(label,current))){
        await selectRegion(f,labels);
        // The inverse operation must already be available BEFORE applying.
        need(await regionRemovalControl(f.region),
          "REGION_RESTORE_UNAVAILABLE");
      }
      const target=await selectedLabel(f.region);
      need((labels.length?labels.some(label=>sameRegionCaption(label,target)):target==="")&&
         await selectedLabel(f.popup.locator(".contractor-ActivitiesChooseLookup"))==="","STATUS_TARGET_UNCONFIRMED");
      return f;
    }catch(error){await closePanel(f);throw error;}
  }
  let f=await openPanel(p);
  const container=f.popup.locator(".contractor-ActivitiesChooseLookup");
  const region=await selectedLabel(f.region),category=await selectedLabel(container);
  const expected=[region,category].filter(Boolean).map(norm).sort();
  const targetRegion=region!==null&&(region?labels.includes(region):labels.length===0);
  const known=category!==null&&targetRegion&&JSON.stringify(initial.chips.map(norm).sort())===JSON.stringify(expected);
  if(known&&category==="")return f;
  // With a proven empty toolbar and panel, enter only the region.
  // Some Saby layouts omit the global Reset until a filter exists.
  if(region===""&&category===""&&!initial.chips.length&&labels.length){
    try{await action("SELECT_REGION",()=>selectRegion(f,labels));return f;}
    catch(error){await closePanel(f);throw error;}
  }
  if(!labels.length&&category===""&&region&&initial.chips.length===1&&sameRegionCaption(region,initial.chips[0])){
    // Inverse of selecting a single region on an empty toolbar. Prefer
    // the field's own cross to clearing every filter on the account.
    try{
      const remove=await regionRemovalControl(f.region);
      if(remove){
        await action("CLEAR_REGION",()=>remove.click({timeout:5000}));
        need(await poll(async()=>await selectedLabel(f.region)==="",7000),"REGION_CLEAR_UNCONFIRMED");
        return f;
      }
    }catch(error){await closePanel(f);throw error;}
  }
  if(known&&category){
    const remove=await unique(vis(container.locator('[data-qa="SelectedCollection__item"] [data-qa="SelectedCollection__item__cross"]')));
    if(remove){
      await action("CLEAR_CATEGORY",()=>remove.click({timeout:5000}));
      const cleared=await poll(async()=>await selectedLabel(container)===""&&await selectedLabel(f.region)===region,7000);
      need(cleared,"CATEGORY_CLEAR_UNCONFIRMED");
      return f;
    }
  }
  f=await resetPanel(p);
  if(labels.length)await action("SELECT_REGION",()=>selectRegion(f,labels));
  return f;
}
// Capture only states that the adapter can restore with exact controls.
// An unrelated saved search is left alone, rather than overwritten.
export async function captureCatalogBaseline(p,{emit=null}={}){
  requireRoute(p);
  let last;
  const s=await action("BASELINE_LIST",()=>stable(p,x=>ready(x)&&x.chips.length<=(x.statusChip?2:1)&&!(x.selectedCount>0),15000,x=>{last=x;}));
  await inspectCatalogSurfaces(p,"baseline_list",emit);
  const x=s||last;
  emit?.({stage:"baseline_state",settled:!!x?.settled,search_empty:x?.searchEmpty,
    filter_count:x?.chips?.length,neutral_count:x?.neutral,...x?.shape,selected:x?.selectedCount,matched:x?.matchedCount});
  need(s,!last?"BASELINE_MISSING":!last.settled?"BASELINE_BUSY":!last.searchEmpty?"BASELINE_SEARCH_ACTIVE":
    !ready(last)?"BASELINE_COUNT_UNKNOWN":last.selectedCount>0?"BASELINE_MARKED":
    last.chips.length>1?"BASELINE_MULTIPLE_FILTERS":"BASELINE_UNSTABLE");
  const f=await action("BASELINE_PANEL",()=>openPanel(p));
  let region,category;
  const status=s.statusChip??"",present=regionChips(s,status);
  try{
    await inspectCatalogSurfaces(p,"baseline_panel",emit);
    region=await action("BASELINE_REGION",()=>selectedLabel(f.region));
    const box=f.popup.locator(".contractor-ActivitiesChooseLookup");
    category=await action("BASELINE_CATEGORY",()=>selectedLabel(box));
    // A region chip can mount before its SelectedCollection. Wait only
    // for a named Region, never for a conflict to disappear.
    if(region===""&&category===""&&s.shape?.region_field&&present?.length===1&&present[0]){
      for(let i=0;i<6&&region==="";i++){
        await sleep(150);
        requireRoute(p);
        need(await selectedLabel(box)==="","BASELINE_PANEL_UNSTABLE");
        region=await selectedLabel(f.region);
      }
    }
    await sleep(180);
    need(region===await selectedLabel(f.region)&&category===await selectedLabel(box),"BASELINE_PANEL_UNSTABLE");
  }finally{await action("BASELINE_CLOSE",()=>closePanel(f));}
  // Safe structural evidence, never the saved search or its captions.
  emit?.({stage:"baseline_panel_proof",region_present:!!region,region_ambiguous:region===null,
    category_present:!!category,category_ambiguous:category===null,
    region_matches_chip:!!region&&present?.length===1&&sameRegionCaption(region,present[0]),
    status_preserved:!!status,
    filter_count:s.chips.length,neutral_count:s.neutral});
  need(category==="","BASELINE_CATEGORY_ACTIVE");
  need(region!==null,"BASELINE_REGION_AMBIGUOUS");
  if(!region&&present?.length){
    const a=s.shape||{};
    const reason=a.active_label?"active_only":a.region_field?"region_not_mounted":
      a.status_field||a.labelled_status?"unverified_status":a.named_count?"other_field":
      a.cloud?"unknown_cloud":a.removable?"removable":a.other_title?"unrecognized_title":
      a.all_label?"unverified_all":a.explicit_any?"unverified_any":"unknown";
    emit?.({stage:"baseline_refusal",reason});
  }
  need(present&&(region?present.length===1&&sameRegionCaption(region,present[0]):present.length===0),
    "BASELINE_FILTER_MISMATCH");
  // Keep the exact toolbar spelling. The panel may use the full suffix.
  return {chips:s.chips,region:present[0]||"",...(status?{statusChip:status}:{})};
}
export async function restoreCatalogBaseline(p,baseline,{emit=null,expectedRegion=null}={}){
  requireRoute(p);
  const status=baseline.statusChip??"";
  const same=s=>ready(s)&&regionChips(s,status)!==null&&catalogFilterDigest(s.chips)===catalogFilterDigest(baseline.chips)&&!(s.selectedCount>0);
  // A fresh ordinary catalog document clears ephemeral marks/popups.
  // Verify the account-restored filter, not just the old mounted DOM.
  await openCatalogDocument(p,{reload:true});
  const current=await stable(p,ready);
  need(current,"RESTORE_CATALOG_NOT_READY");
  const visible=regionChips(current,status);
  const target=visible?.length===1&&!!expectedRegion&&catalogRegionLabels(expectedRegion).includes(visible[0]);
  emit?.({stage:"restore_state",baseline:same(current),status_matches:(current.statusChip??"")===status,
    filter_count:current.chips.length,target_region:target,matched:current.matchedCount,selected:current.selectedCount});
  if(!same(current)){
    need((current.statusChip??"")===status,"RESTORE_STATUS_CHANGED");
    // A restore from the isolated runner must never erase another
    // operator's region. A changed filter keeps the recovery guard.
    if(expectedRegion)need(target&&!(current.selectedCount>0),"RESTORE_FOREIGN_SCOPE");
    const f=await configureRegionPanel(p,current,baseline.region?[...new Set([baseline.region,...regionQueries([baseline.region])])]:[],status,emit);
    await f.find.click({timeout:5000});
    need(await stable(p,same),"RESTORE_UNCONFIRMED");
    await openCatalogDocument(p,{reload:true});
  }
  need(await stable(p,same),"RESTORE_UNCONFIRMED_AFTER_RELOAD");
  if(expectedRegion){
    const restored=await captureCatalogBaseline(p,{emit});
    need(restored.region===baseline.region&&(restored.statusChip??"")===status&&
      catalogFilterDigest(restored.chips)===catalogFilterDigest(baseline.chips),"RESTORE_PANEL_UNCONFIRMED");
  }
  return true;
}
export async function observeRegionalCatalogFilter(p,{region,regionLabel,category=null,emit=null,baseline=null,onBaselineVerified=null}={}){
  requireRoute(p);await p.bringToFront();
  const labels=[...new Set([...(regionLabel?[regionLabel]:[]),...catalogRegionLabels(region)])];
  need(labels.length>0&&(!category||/^\d{2}(?:\.\d{1,2}){0,2}$/.test(category.code)),"FILTER_SPEC");
  const initial=await stable(p,s=>Number.isSafeInteger(s.matchedCount)&&s.matchedCount>=0);
  need(initial,"CATALOG_NOT_READY");
  const status=baseline?.statusChip??"";
  if(baseline)need((initial.statusChip??"")===status&&catalogFilterDigest(initial.chips)===catalogFilterDigest(baseline.chips)&&
      !(initial.selectedCount>0),"BASELINE_CHANGED_BEFORE_APPLY");
  if(status)need(!category&&regionChips(initial,status)!==null,"STATUS_SCOPE_CHANGED");
  // Only install the durable recovery guard once the captured panel
  // and a second stable list agree. Do not "restore" a foreign change.
  if(baseline)await onBaselineVerified?.(baseline);
  let selected=initial;
  let provenCategory=category;
  if(!filterMatches(initial,labels,category,status)){
    const f=await configureRegionPanel(p,initial,labels,status,emit);
    if(category){
      provenCategory=await action("SELECT_CATEGORY",()=>selectCategory(f,category,emit));
    }
    need(await f.find.count()===1&&norm(await f.find.innerText())==="Найти","FIND_ACTION");
    await action("APPLY_FILTER",()=>f.find.click({timeout:5000}));
    // A chip can settle well before the matching rows. Do not bind a
    // new regional selection to the previous national result count.
    const fromAll=!category&&regionChips(initial,status)?.length===0;
    let previous="";
    selected=await stable(p,s=>filterMatches(s,labels,provenCategory,status)&&ready(s)&&
      (!fromAll||initial.matchedCount===0||s.matchedCount<initial.matchedCount)&&
      catalogFilterDigest(initial.chips)!==catalogFilterDigest(s.chips),20000,s=>{
        if(!s)return;
        const diagnostic={stage:"region_count_check",matched:s.matchedCount,previous_count:initial.matchedCount,
          region_matches:filterMatches(s,labels,provenCategory,status),filter_count:s.chips.length,
          status_matches:(s.statusChip??"")===status,settled:s.settled,search_empty:s.searchEmpty};
        const key=JSON.stringify(diagnostic);
        if(key!==previous)emit?.(diagnostic);
        previous=key;
      });
  }
  await inspectCatalogSurfaces(p,"filtered_results",emit);
  need(selected&&filterMatches(selected,labels,provenCategory,status),"BOUNDED_FILTER");
  if(baseline&&!category){
    // Re-observe before freezing the order. The count may still change,
    // the filter, session and unmarked state may not.
    const first=selected;
    selected=await stable(p,s=>ready(s)&&s.documentStamp===first.documentStamp&&
      !(s.selectedCount>0)&&filterMatches(s,labels,null,status)&&
      catalogFilterDigest(s.chips)===catalogFilterDigest(first.chips)&&
      (regionChips(initial,status)?.length!==0||initial.matchedCount===0||s.matchedCount<initial.matchedCount));
    emit?.({stage:"region_confirmed",confirmed:!!selected,first_count:first.matchedCount,matched:selected?.matchedCount});
    need(selected,"REGIONAL_SNAPSHOT_CHANGED");
  }
  // A filter/count is a planning observation, never completeness proof.
  return {region,scope:"all",count:selected.matchedCount,filterDigest:catalogFilterDigest(selected.chips),
    ...(baseline&&!category?{documentStamp:selected.documentStamp,
      nationalCount:regionChips(initial,status)?.length===0?initial.matchedCount:null}:{}),
    chips:selected.chips,regionLabels:labels,category:provenCategory,observed:true,...(status?{statusChip:status}:{})};
}
// Real 9 December catalog log: the count link is a clickable span
// controls-operations__simpleMultiSelector, not a role=button and not
// a controls-Dropdown__content. The separate header checkbox is a
// Wasaby CheckboxMarker. Scope both to the actual operations panel.
async function operationControl(p,selector){
  const panel=await unique(vis(p.locator(S.operations)));
  return panel?unique(vis(panel.locator(selector))):null;
}
export function catalogAllAction(text,count){
  const n=norm(text);
  if(!Number.isSafeInteger(count)||count<1||count>10000)return false;
  const m=n.match(/^(?:Отметить|Выбрать) вс[её](?: (?:записи|компании|организации|найденные))?(?:\s*(?:\(([0-9 ]+)\)|([0-9 ]+)))?$/iu);
  return Boolean(m&&(!m[1]&&!m[2]||Number((m[1]||m[2]).replace(/\s/gu,""))===count));
}
async function allSelectionAction(p,count){
  const re=/^(?:Отметить|Выбрать) вс[её](?: (?:записи|компании|организации|найденные))?(?:\s*(?:\([0-9 \u00a0\u202f]+\)|[0-9 \u00a0\u202f]+))?$/iu;
  const found=await across(p,s=>controls(s,allLabels).or(vis(s.getByText(re))).or(vis(s.getByRole("menuitem",{name:re}))));
  if(!found)return null;
  const captions=await found.evaluate(e=>[e.innerText,e.getAttribute("title"),e.getAttribute("aria-label")]);
  return captions.some(x=>catalogAllAction(x,count))?found:null;
}
async function selectionCounter(p){
  const actual=await operationControl(p,S.counter);
  if(actual){
    const text=norm(await actual.innerText());
    // Known selector from the real catalog; the text is independently
    // checked, so a similarly named unrelated operation cannot match.
    if(/^(?:Отметить|Отмечено|Выбрано)(?:\s*:?\s*(?:[0-9]+(?: [0-9]{3})*|вс[её]))?$/iu.test(text))return actual;
  }
  const re=/^(?:Отмечено|Выбрано)(?:\s*:?\s*[0-9]+(?:[ \u00a0\u202f][0-9]{3})*)?$/u;
  return across(p,s=>vis(s.locator('[data-qa="controls-Dropdown__content"],[role="button"],button').filter({hasText:re})).or(vis(s.getByRole("button",{name:re}))));
}
async function exportControl(p){
  const actual=await operationControl(p,S.export);
  if(actual&&norm(await actual.getAttribute("title"))==="Выгрузить"){
    return await unique(vis(actual.locator(".controls-Button_clickable")))||actual;
  }
  return across(p,s=>controls(s,exportLabels,{text:false}));
}
// Ordinary list selection is reversible. No export button is clicked
// by this state machine. An explicit all-menu action, the real count
// link, and the header mark are tried only once each. The actual
// selected count must equal the entire filtered count, not the
// number of rows rendered on one page.
async function selectAllCatalog(p,bounded,exact,emit){
  await clickObserved(p,S.selection);
  const same=s=>s.matchedCount===bounded.matchedCount&&catalogFilterDigest(s.chips)===catalogFilterDigest(bounded.chips);
  const partial=s=>same(s)&&!(s.selectedCount>bounded.matchedCount);
  let current=await stable(p,partial,7000);
  need(current,"SELECTION_INITIAL_STATE");
  const count=bounded.matchedCount;
  if(exact(current))return current;
  async function clickAll(all){
    need(await stable(p,partial,6000),"SELECTION_CHANGED");
    await action("SELECT_ALL",()=>all.click({timeout:5000}));
    return stable(p,exact);
  }
  let all=await poll(()=>allSelectionAction(p,count),2500);
  if(all)return clickAll(all);
  let counter=await poll(()=>selectionCounter(p),1800);
  let header=await operationControl(p,S.headerMark);
  if(!counter&&!header){
    // If the toolbar is only instantiated after the first mark, use
    // precisely the observed checkbox column, never a generic cell.
    need(!(current.selectedCount>0),"SELECTION_INITIAL_STATE");
    const cells=vis(p.locator(S.list+' [data-qa="cell"].controls-Grid__row-cell-checkbox-default'));
    need(await cells.count()>0,"SELECT_ALL_CONTROL");
    const cell=cells.first();
    await action("FIRST_MARK_HOVER",()=>cell.hover({timeout:4000}));
    const box=await unique(vis(cell.getByRole("checkbox").or(cell.locator('[data-qa="checkbox"]'))));
    await action("FIRST_MARK",()=> (box||cell).click({timeout:4000}));
    current=await stable(p,s=>same(s)&&s.selectedCount===1);
    need(current,"FIRST_MARK_COUNT");
    if(exact(current))return current;
    counter=await poll(()=>selectionCounter(p),3500);
    header=await operationControl(p,S.headerMark);
    all=await allSelectionAction(p,count);
    if(all)return clickAll(all);
  }
  let counterClicked=false;
  async function useCounter(c){
    if(!c||counterClicked)return null;
    need(await stable(p,partial,6000),"SELECTION_CHANGED");
    counterClicked=true;
    emit?.({stage:"selection_method",method:"selected_count_link"});
    await action("OPEN_SELECTION_COUNTER",()=>c.click({timeout:5000}));
    // This link may directly mark all, or expose a popup. Wait for
    // either observable outcome, rather than assuming menu semantics.
    const outcome=await poll(async()=>{
      const s=await state(p);
      if(s?.settled&&s.searchEmpty&&exact(s))return {full:true};
      const l=await allSelectionAction(p,count);
      return l?{all:l}:null;
    },6500);
    await inspectCatalogSurfaces(p,"selection_count_menu",emit);
    if(outcome?.full)return stable(p,exact);
    if(outcome?.all)return clickAll(outcome.all);
    return null;
  }
  let selected=await useCounter(counter);
  if(selected)return selected;
  // The actual header marker can select all records directly, or only
  // the current page. Never infer completeness from its checked icon.
  // When the previous count-link action exposed an unresolved popup,
  // Playwright's ordinary hit-target check prevents a click through it.
  header=await operationControl(p,S.headerMark);
  if(header){
    current=await stable(p,partial,6000);
    need(current,"SELECTION_CHANGED");
    if(exact(current))return current;
    emit?.({stage:"selection_method",method:"header_checkbox",selected:current.selectedCount});
    await action("HEADER_MARK",()=>header.click({timeout:5000}));
    const after=await poll(async()=>{
      const s=await state(p);
      if(s?.settled&&s.searchEmpty&&exact(s))return {full:true};
      const l=await allSelectionAction(p,count);
      return l?{all:l}:null;
    },7000);
    await inspectCatalogSurfaces(p,"selection_header_result",emit);
    if(after?.full)return stable(p,exact);
    if(after?.all)return clickAll(after.all);
    if(!counterClicked)selected=await useCounter(await selectionCounter(p));
    if(selected)return selected;
  }
  await inspectCatalogSurfaces(p,"selection_panel",emit);
  throw Error("SABY_CATALOG_UI_SELECT_ALL_CONTROL");
}
export async function prepareVerifiedCatalogBatch(p,{observed,maxRows=10000,emit=null}={}){
  need(Number.isSafeInteger(maxRows)&&maxRows>=1&&maxRows<=10000,"LIMIT");
  requireRoute(p);
  need(observed?.observed===true&&observed.count>=1&&observed.count<=maxRows,"BOUNDED_FILTER");
  const region=observed.region,scope=observed.scope;
  const bounded=await stable(p,s=>filterMatches(s,observed.regionLabels,observed.category,observed.statusChip??"")&&catalogFilterDigest(s.chips)===observed.filterDigest&&s.matchedCount===observed.count);
  need(bounded,"FILTER_CHANGED");
  emit?.({stage:"bounded_filter_verified",count:bounded.matchedCount});
  const exact=s=>filterMatches(s,observed.regionLabels,observed.category,observed.statusChip??"")&&catalogFilterDigest(s.chips)===observed.filterDigest&&s.matchedCount===bounded.matchedCount&&s.selectedCount===bounded.matchedCount;
  const selected=await selectAllCatalog(p,bounded,exact,emit);
  await inspectCatalogSurfaces(p,"selected_all",emit);
  need(selected,"SELECTION_COUNT");
  const batch={region,scope,count:selected.matchedCount,filterDigest:catalogFilterDigest(selected.chips)};
  need(await poll(()=>exportControl(p),8000),"EXPORT_MENU_CONTROL");
  return {batch,adapter:{
    select:async b=>{need(b===batch&&await stable(p,exact),"SELECTION_CHANGED");},
    attest:async b=>{
      const s=await stable(p,exact);need(b===batch&&s,"ATTESTATION");
      return {region,scope,filterDigest:catalogFilterDigest(s.chips),matchedCount:s.matchedCount,selectedCount:s.selectedCount,settled:true,exactFilters:true,allSelected:true};
    },
    exportSelected:async b=>{
      need(b===batch&&await stable(p,exact),"PRE_EXPORT_SELECTION");
      const button=await exportControl(p);need(button,"EXPORT_CONTROL_CHANGED");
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
        // The help calls the export XLS; some accounts use the older
        // filename extension for an OOXML file. Preserve the bytes and
        // let the existing strict ZIP/header parser prove the format.
        need(typeof filename==="string"&&/\.xlsx?$/i.test(file.suggestedFilename()),"DOWNLOAD_FORMAT");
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

// Shared low-level readiness and restore helpers. The direct regional
// adapter deliberately does not use the former category/selection planner.
export {state as readCatalogState,stable as waitCatalogState};
