// Observed visible UI primitives, deliberately not wired to Stage12.
// Evidence: operator's v2 structural probe, 2026-12-01. No hidden APIs.
import {createHash} from "node:crypto";
import {matchesSabyExportRequest} from "./sabyExportPolicy.js";
export const SABY_EXPORT_UI=Object.freeze({
  additional:'[data-qa="AdditionalAction"]',
  menu:'[templateforlog="ContractorCard/_toolbarActions/Actions/AdditionalAction/Menu"]',
  expand:".controls-Menu__additional",
  menuItem:'[data-qa="item"][data-name="menu"]',
  dialog:'[templateforlog="ContractorCard/Cards/ToolBar/SaveToFile"]',
  all:'[data-qa="ContractorCard-SaveToFile__allSections"]',
  groups:'[data-qa="ContractorCard-SaveToFile__checkboxGroup"],[data-qa="ContractorCard-SaveToFile__checkboxGroup_second"]',
  checkbox:".controls-Checkbox",
  format:'[data-qa="ContractorCard-SaveToFile__tumbler"] [data-qa="controls-Tumbler__button"]',
  save:'[data-qa="ContractorCard-SaveToFile__saveButton"]',
  toast:'[templateforlog="LongOperations/notifier:View"] [data-qa="longOperations_notifier__popup"]',
  history:'[templateforlog="LongOperations/history:InStack"] [data-qa="longOperations_history__popup"]',
  row:'[data-qa="row"][item-key]',
  download:'[data-qa="LongOperations-history__actionButton"]'
});
const need=(ok,code)=>{if(!ok)throw Error("SABY_EXPORT_UI_"+code);};
const norm=v=>String(v??"").replace(/\s+/gu," ").trim();
const hash=v=>createHash("sha256").update("saby-export-history-v1\0"+v).digest("hex");

// DOM state must be positively observed for every section. Custom
// checkbox CSS glyphs have not yet been captured; never guess them.
// The menu may show two checkbox groups. Missing group evidence blocks.
export function attestSabyExportDialog(snapshot){
  if(snapshot?.groups!==2||snapshot?.all!==false||!Array.isArray(snapshot.sections)||
    !snapshot.sections.length||snapshot.sections.length>100||
    !snapshot.sections.every(s=>typeof s.name==="string"&&s.name&&typeof s.checked==="boolean")||
    new Set(snapshot.sections.map(s=>s.name)).size!==snapshot.sections.length||
    snapshot.sections.some(s=>s.checked&&s.disabled===true)||
    !Array.isArray(snapshot.formats))return null;
  const formats=snapshot.formats;
  if(formats.length!==2||new Set(formats.map(f=>f.name)).size!==2||
    !formats.every(f=>typeof f.selected==="boolean")||
    !formats.some(f=>f.name==="PDF"&&f.selected===false)||
    !formats.some(f=>f.name==="XLS"&&f.selected===true))return null;
  const request={format:"xlsx",sections:snapshot.sections.filter(s=>s.checked).map(s=>s.name)};
  return matchesSabyExportRequest(request)?request:null;
}

const visible=locator=>locator.filter({visible:true});
async function unique(locator,code,timeout=4000){
  const found=visible(locator);
  await found.first().waitFor({state:"visible",timeout});
  need(await found.count()===1,code);
  return found;
}

// Card scope and verifyOwner are supplied by the existing strict card
// resolver. No search/navigation, no click on Save, no notification writes.
// Fail closed on ambiguous actions or a changed card.
export async function openSabyExportDialog({page,card,verifyOwner,timeout=4000}={}){
  need(page&&card&&typeof verifyOwner==="function","CONFIG");
  const owner=async()=>need(await verifyOwner()===true,"OWNER_CHANGED");
  await owner();
  need(await visible(page.locator(SABY_EXPORT_UI.dialog)).count()===0,"DIALOG_ALREADY_OPEN");
  const additional=await unique(card.locator(SABY_EXPORT_UI.additional),"ADDITIONAL",timeout);
  await owner();await additional.click({timeout});
  const menu=await unique(page.locator(SABY_EXPORT_UI.menu),"MENU",timeout);
  const items=()=>visible(menu.locator(SABY_EXPORT_UI.menuItem).filter({hasText:/^\s*Сохранить в файл\s*$/u}));
  if(await items().count()===0){
    const expand=await unique(menu.locator(SABY_EXPORT_UI.expand),"EXPAND",timeout);
    await owner();await expand.click({timeout});
  }
  const item=await unique(items(),"MENU_ITEM",timeout);
  await owner();await item.click({timeout});
  const dialog=await unique(page.locator(SABY_EXPORT_UI.dialog),"DIALOG",timeout);
  await owner();return dialog;
}

export async function readSabyExportDialog(dialog){
  return dialog.evaluate((root,s)=>{
    const text=el=>String(el?.textContent||"").replace(/\s+/gu," ").trim();
    const isVisible=el=>{
      const r=el.getBoundingClientRect(),c=getComputedStyle(el);
      return r.width>0&&r.height>0&&c.visibility!=="hidden"&&c.display!=="none";
    };
    const state=el=>{
      const candidates=[el,...el.querySelectorAll('input[type="checkbox"],[aria-checked],[role="checkbox"]')];
      const values=[];
      for(const node of candidates){
        if(node instanceof HTMLInputElement&&node.type==="checkbox")
          values.push(node.indeterminate?"mixed":node.checked);
        const aria=node.getAttribute("aria-checked");
        if(aria==="true"||aria==="false")values.push(aria==="true");
        else if(aria==="mixed")values.push("mixed");
      }
      return values.length&&new Set(values).size===1?values[0]:null;
    };
    const groups=[...root.querySelectorAll(s.groups)].filter(isVisible);
    const all=[...root.querySelectorAll(s.all)].filter(isVisible);
    const sections=groups.flatMap(g=>[...g.querySelectorAll(s.checkbox)].filter(isVisible).map(el=>({
      name:text(el.querySelector(".controls-Checkbox__caption")||el),checked:state(el),
      disabled:el.matches('[disabled],[aria-disabled="true"]')||
        Boolean(el.querySelector('[disabled],[aria-disabled="true"]'))
    })));
    const formats=[...root.querySelectorAll(s.format)].filter(isVisible).map(el=>{
      const yes=el.classList.contains("controls-Tumbler__button-selected");
      const no=el.classList.contains("controls-Tumbler__button-unselected");
      return {name:text(el),selected:yes!==no?yes:null};
    });
    return {groups:groups.length,all:all.length===1?state(all[0]):null,sections,formats};
  },SABY_EXPORT_UI);
}

// A history row key is evidence of a stable row only; NOT evidence of a
// new submission or of company ownership. Never use row order or toast
// timing to authorize a download. Return hashes instead of raw item keys.
export function summarizeSabyExportHistory(rows){
  need(Array.isArray(rows)&&rows.length<=250,"HISTORY_SIZE");
  const keys=new Set(),out=[];
  for(const row of rows){
    if(row.title!=="Выгрузка: Экспорт сведений по контрагенту")continue;
    need(typeof row.key==="string"&&row.key.length>0&&row.key.length<=200,"HISTORY_KEY");
    const receipt_key=hash(row.key);
    need(!keys.has(receipt_key),"HISTORY_DUPLICATE_KEY");keys.add(receipt_key);
    out.push({receipt_key,ready:row.ready===true&&row.download===true});
  }
  return out;
}

export async function readSabyExportHistory(page,{timeout=4000}={}){
  const history=await unique(page.locator(SABY_EXPORT_UI.history),"HISTORY",timeout);
  const rows=await history.evaluate((root,s)=>{
    const normalize=v=>String(v||"").replace(/\s+/gu," ").trim();
    const isVisible=el=>{const r=el.getBoundingClientRect(),c=getComputedStyle(el);
      return r.width>0&&r.height>0&&c.display!=="none"&&c.visibility!=="hidden";};
    return [...root.querySelectorAll(s.row)].filter(row=>[...row.querySelectorAll('[data-qa="cell"]')].some(isVisible)).map(row=>{
      const elements=[...row.querySelectorAll("span,div")].filter(isVisible);
      const title=elements.some(el=>normalize(el.textContent)==="Выгрузка: Экспорт сведений по контрагенту")?
        "Выгрузка: Экспорт сведений по контрагенту":null;
      const ready=elements.some(el=>/^Сформирована печатная форма /u.test(normalize(el.textContent))&&
        /Сведения по контрагенту/u.test(normalize(el.textContent)));
      const buttons=[...row.querySelectorAll(s.download)].filter(el=>isVisible(el)&&normalize(el.textContent)==="Скачать");
      return {key:row.getAttribute("item-key"),title,ready,download:buttons.length===1};
    });
  },SABY_EXPORT_UI);
  return summarizeSabyExportHistory(rows);
}
