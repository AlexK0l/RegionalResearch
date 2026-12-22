// Observed visible UI primitives, deliberately not wired to Stage12.
// Evidence: operator's v2 and v3 structural probes, 2026-12-01. No hidden APIs.
import {createHash} from "node:crypto";
import {SABY_EXPORT_SHEETS,normalizeSabyExportSelection,sameSabyExportSelection} from "./sabyExportPolicy.js";
import {setTimeout as sleep} from "node:timers/promises";
export const SABY_EXPORT_UI=Object.freeze({
  additional:'[data-qa="AdditionalAction"]',
  // V2 events 16/52: the vertical toolbar is mounted outside the
  // contractorCard-dialog-Stack content in the live VPS layout.
  additionalToolbar:'.controls-Toolbar > .controls-Toolbar_content.controls-Toolbar_content-vertical > [data-qa="AdditionalAction"][data-name="AdditionalAction"].controls-Toolbar__item',
  additionalButton:".controls-BaseButton.controls-Button_clickable",
  menuCaption:'.controls-Menu__content[title="Сохранить в файл"]',
  menu:'[templateforlog="ContractorCard/_toolbarActions/Actions/AdditionalAction/Menu"]',
  expand:".controls-Menu__additional",
  menuItem:'[data-qa="item"][data-name="menu"]',
  dialog:'[templateforlog="ContractorCard/Cards/ToolBar/SaveToFile"]',
  all:'[data-qa="ContractorCard-SaveToFile__allSections"]',
  groups:'[data-qa="ContractorCard-SaveToFile__checkboxGroup"],[data-qa="ContractorCard-SaveToFile__checkboxGroup_second"]',
  checkbox:".controls-Checkbox",
  marker:'[data-qa="controls-CheckboxMarker"]',
  wrapper:".controls-Checkbox__wrapper",
  caption:".controls-Checkbox__caption",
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

// A real 11 Dec dialog has 17+19 controls, whereas the older native
// dialogs had 16+19. Completeness is a property of the actual control
// inventory, not the historical number of sections. The two exact
// group scopes, one master, every state and every control's ownership
// are attested. Legacy pure snapshots (not real browser reads) retain
// their old 16+19 contract for backward-compatible offline replay.
const completeCounts=Object.freeze([16,19]);
const [ABOUT,FLEET]=SABY_EXPORT_SHEETS;
export function decodeSabyExportCheckbox(evidence){
  const invalid={checked:null,disabled:null};
  if(evidence?.visible!==true||evidence.markers?.length!==1||evidence.wrappers?.length!==1)return invalid;
  const marker=evidence.markers[0],wrapper=evidence.wrappers[0];
  if(marker.visible!==true||wrapper.visible!==true||!Array.isArray(marker.classes)||
     !Array.isArray(wrapper.classes)||!Array.isArray(marker.icon_qa)||marker.icon_qa.length!==1)return invalid;
  const states=["true","false","null"].filter(s=>marker.classes.includes("controls-CheckboxMarker__state-"+s));
  if(states.length!==1||marker.icon_qa[0]!=="controls-CheckboxMarker_state-"+states[0])return invalid;
  const enabled=wrapper.classes.includes("controls-Checkbox__enabled");
  const disabled=wrapper.classes.includes("controls-Checkbox__disabled");
  if(enabled===disabled)return invalid;
  const checked=states[0]==="null"?"mixed":states[0]==="true";
  if(!Array.isArray(evidence.native_states)||evidence.native_states.some(x=>x!==checked)||
    (evidence.explicit_disabled===true&&!disabled))return invalid;
  return {checked,disabled};
}

function completeSectionInventory(snapshot){
  if(snapshot?.groups!==2||!Array.isArray(snapshot.group_counts)||snapshot.group_counts.length!==2||
    !snapshot.group_counts.every(n=>Number.isSafeInteger(n)&&n>=1&&n<=96)||
    !Array.isArray(snapshot.sections)||snapshot.sections.length>128||
    snapshot.group_counts.reduce((a,b)=>a+b,0)!==snapshot.sections.length)return false;
  // Every real DOM read includes coverage (including incomplete
  // coverage). No count-only fallback is reachable for a browser.
  if(!Object.hasOwn(snapshot,"coverage"))
    return snapshot.group_counts.every((n,i)=>n===completeCounts[i]);
  const c=snapshot.coverage;
  return c?.complete===true&&c.grouped_controls===snapshot.sections.length&&
    [0,1].includes(c.master_controls)&&c.total_controls===c.grouped_controls+c.master_controls&&
    c.uncovered_controls===0&&c.unbound_state_controls===0;
}
function inspectSelection(snapshot){
  if(!completeSectionInventory(snapshot)||
    !["mixed",true,false].includes(snapshot.all)||snapshot.all_disabled!==false||
    !snapshot.sections.every(s=>typeof s.name==="string"&&s.name&&typeof s.checked==="boolean"&&typeof s.disabled==="boolean")||
    snapshot.sections.some(s=>s.checked&&s.disabled)||
    !Array.isArray(snapshot.formats))return null;
  const formats=snapshot.formats;
  if(formats.length!==2||!formats.every(f=>typeof f.selected==="boolean"&&f.disabled===false)||
    formats.filter(f=>f.name==="PDF").length!==1||formats.filter(f=>f.name==="XLS").length!==1||
    formats.filter(f=>f.selected).length!==1)return null;
  const about=snapshot.sections.filter(s=>s.name===ABOUT),fleet=snapshot.sections.filter(s=>s.name===FLEET);
  if(about.length!==1||fleet.length!==1||about[0].disabled)return null;
  const enabled=snapshot.sections.filter(s=>!s.disabled),checked=enabled.filter(s=>s.checked);
  const expectedMaster=checked.length===0?false:checked.length===enabled.length?true:"mixed";
  if(snapshot.all!==expectedMaster)return null;
  const desired=fleet[0].disabled?{format:"xlsx",sections:[ABOUT],fleet_unavailable:true}:
    {format:"xlsx",sections:[ABOUT,FLEET]};
  return {desired,checked,formats};
}

export function attestSabyExportDialog(snapshot){
  const info=inspectSelection(snapshot);
  if(!info||!info.formats.some(f=>f.name==="XLS"&&f.selected))return null;
  // Duplicate captions among unrelated, unchecked controls were observed.
  // Only the two target captions must be unique; every other control
  // must be individually proven unchecked.
  const actual={format:"xlsx",sections:info.checked.map(s=>s.name)};
  if(info.desired.fleet_unavailable===true)actual.fleet_unavailable=true;
  return sameSabyExportSelection(actual,info.desired)?normalizeSabyExportSelection(actual):null;
}

// Choose one normal UI click, never a submission. Refuse ambiguous
// duplicate captions if they would need a click. Re-read all controls
// after each click rather than assuming a toggle succeeded.
export function nextSabyExportSelectionAction(snapshot){
  const info=inspectSelection(snapshot);
  if(!info)return null;
  if(!info.formats.some(f=>f.name==="XLS"&&f.selected))return {type:"format",name:"XLS"};
  const extra=info.checked.find(s=>!info.desired.sections.includes(s.name));
  if(extra)return snapshot.sections.filter(s=>s.name===extra.name).length===1?
    {type:"section",name:extra.name,checked:false}:null;
  const missing=info.desired.sections.find(name=>!info.checked.some(s=>s.name===name));
  return missing?{type:"section",name:missing,checked:true}:{type:"done",request:info.desired};
}

// Diagnostic projection: never log arbitrary section captions, raw HTML,
 // account information, routes, Playwright call logs or exception messages.
export function summarizeSabyExportSelectionState(s){
  const sections=Array.isArray(s?.sections)?s.sections:[];
  const state=v=>[true,false,"mixed"].includes(v)?v:null;
  const target=name=>sections.filter(x=>x.name===name).slice(0,4)
    .map(x=>({checked:state(x.checked),disabled:state(x.disabled)}));
  return {
    groups:Number.isInteger(s?.groups)?s.groups:null,
    group_counts:Array.isArray(s?.group_counts)?s.group_counts.slice(0,8).map(n=>Number.isInteger(n)?n:null):[],
    master:state(s?.all),master_disabled:state(s?.all_disabled),
    sections:sections.length,
    ...(s?.coverage?{coverage:{complete:s.coverage.complete===true,
      grouped_controls:s.coverage.grouped_controls,master_controls:s.coverage.master_controls,
      total_controls:s.coverage.total_controls,uncovered_controls:s.coverage.uncovered_controls,
      unbound_state_controls:s.coverage.unbound_state_controls}}:{}),
    unknown_checked:sections.filter(x=>typeof x.checked!=="boolean").length,
    unknown_disabled:sections.filter(x=>typeof x.disabled!=="boolean").length,
    selected:sections.filter(x=>x.checked===true).length,
    extra_selected:sections.filter(x=>x.checked===true&&!SABY_EXPORT_SHEETS.includes(x.name)).length,
    selected_disabled:sections.filter(x=>x.checked===true&&x.disabled===true).length,
    about:target(ABOUT),fleet:target(FLEET),
    formats:["PDF","XLS"].map(name=>({name,controls:(Array.isArray(s?.formats)?s.formats:[])
      .filter(x=>x.name===name).slice(0,4).map(x=>({selected:state(x.selected),disabled:state(x.disabled)}))})),
    layout_valid:inspectSelection(s)!==null,
    selection_valid:attestSabyExportDialog(s)!==null
  };
}
export function safeSabyExportError(error){
  const value=typeof error?.message==="string"?error.message:"";
  return /^SABY_EXPORT_(?:UI|SERIAL|SMOKE|OWNER|KPP|QUEUE|PIPELINE)_[A-Z_]{1,70}$/.test(value)?
    value:error?.name==="TimeoutError"?"PLAYWRIGHT_TIMEOUT":"REDACTED_FAILURE";
}
const visible=locator=>locator.filter({visible:true});
async function unique(locator,code,timeout=4000,{knownCount,page,selector}={}){
  const found=visible(locator);
  const count=knownCount??await found.count();
  if(count===1)return found;
  need(count===0,code+"_AMBIGUOUS");
  // For a late popup, wake on its first visible frame instead of the
  // locator retry backoff. Only a fresh strict locator may be used.
  try{
    if(selector&&typeof page?.waitForFunction==="function"){
      const handle=await page.waitForFunction(css=>[...document.querySelectorAll(css)].some(el=>{
        const box=el.getBoundingClientRect();
        return box.width>0&&box.height>0&&getComputedStyle(el).visibility==="visible";
      }),selector,{polling:70,timeout});
      await handle.dispose();
    }else await found.first().waitFor({state:"visible",timeout});
  }
  catch(error){
    if(error?.name==="TimeoutError")throw Error("SABY_EXPORT_UI_"+code+"_WAIT_TIMEOUT");
    throw error;
  }
  need(await found.count()===1,code+"_AMBIGUOUS");
  return found;
}

// An active verified card may have its toolbar rendered in a separate
// sibling surface. This is not a generic page-wide button fallback.
// Require the exact observed toolbar ancestry, a single visible action
// across the page, the same canonical detail route, and a unique verified
// card. Recheck before the click; never use first()/nth() for the action.
export async function resolveSabyExportToolbar({page,card,timeout=4000,onDiagnostic=()=>{}}={}){
  const wrappers=visible(page.locator(SABY_EXPORT_UI.additional));
  const exact=visible(page.locator(SABY_EXPORT_UI.additionalToolbar));
  const exactButtons=visible(exact.locator(SABY_EXPORT_UI.additionalButton));
  const scoped=visible(card.locator(SABY_EXPORT_UI.additional));
  // Read only. Keep both snapshots and every cardinality check, without
  // serializing six independent Playwright round trips per snapshot.
  const diagnose=async()=>{
    const [page_wrappers,toolbar_wrappers,toolbar_buttons,scoped_wrappers,scoped_buttons,cards]=await Promise.all([
      wrappers.count(),exact.count(),exactButtons.count(),scoped.count(),
      visible(scoped.locator(SABY_EXPORT_UI.additionalButton)).count(),card.count()
    ]);
    return {page_wrappers,toolbar_wrappers,toolbar_buttons,scoped_wrappers,scoped_buttons,cards};
  };
  const until=Date.now()+timeout;
  let d=await diagnose();
  // Allow the toolbar to hydrate, but never choose a first candidate
  // among duplicates or accept an unexpected toolbar structure.
  while((d.page_wrappers===0||d.toolbar_wrappers===0||d.toolbar_buttons===0)&&
    d.page_wrappers<=1&&d.toolbar_wrappers<=1&&d.toolbar_buttons<=1&&
    d.cards===1&&Date.now()<until){
    await sleep(100);d=await diagnose();
  }
  onDiagnostic({stage:"ui_toolbar",...d});
  need(d.cards===1,"TOOLBAR_CARD_AMBIGUOUS");
  need(d.page_wrappers===1&&d.toolbar_wrappers===1,"TOOLBAR_SCOPE_UNVERIFIED");
  need(d.toolbar_buttons===1,"ADDITIONAL_BUTTON_UNVERIFIED");
  need(d.scoped_wrappers<=1&&d.scoped_buttons<=1,"TOOLBAR_SCOPE_AMBIGUOUS");
  return {button:exactButtons,scope:d.scoped_wrappers===1?"card":"verified_detail_toolbar",
    assertUnique:async()=>{
      const next=await diagnose();
      need(next.cards===1&&next.page_wrappers===1&&next.toolbar_wrappers===1&&next.toolbar_buttons===1&&
        next.scoped_wrappers===d.scoped_wrappers&&next.scoped_buttons===d.scoped_buttons,
        "TOOLBAR_CHANGED");
    }};
}
export function canonicalSabyExportDetailRoute(url){
  try{
    const u=new URL(String(url||""));
    return u.origin==="https://profile.saby.ru"&&!u.username&&!u.password&&
      u.pathname==="/page/contractor-info"&&!u.searchParams.has("v")&&
      u.searchParams.getAll("id").length===1&&
      /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(u.searchParams.get("id"))?
      u.href:null;
  }catch{return null;}
}
// Use a single render signal for either the collapsed menu or its
// already-expanded Save-to-file item. It can only wake the reader.
// Click targets and uniqueness are always resolved again by Playwright.
export async function awaitExportMenuPaint(page,timeout,captionOnly=false){
  if(typeof page?.waitForFunction!=="function")return false;
  const {menu,menuItem,menuCaption,expand}=SABY_EXPORT_UI;
  const handle=await page.waitForFunction(({menu,menuItem,menuCaption,expand,captionOnly})=>{
    const visible=n=>{
      const box=n.getBoundingClientRect();
      return box.width>0&&box.height>0&&getComputedStyle(n).visibility==="visible";
    };
    const roots=[...document.querySelectorAll(menu)].filter(visible);
    if(roots.length!==1)return roots.length>1;
    const root=roots[0];
    if(!captionOnly&&[...root.querySelectorAll(expand)].some(visible))return true;
    return [...root.querySelectorAll(menuItem)].some(el=>visible(el)&&
      /^\s*Сохранить в файл\s*$/u.test(el.textContent)&&
      (!captionOnly||[...el.querySelectorAll(menuCaption)].some(visible)));
  },{menu,menuItem,menuCaption,expand,captionOnly},{polling:50,timeout});
  await handle.dispose();
  return true;
}

// Card scope and verifyOwner are supplied by the existing strict card
// resolver. No search/navigation, no click on Save, no notification writes.
// Fail closed on ambiguous actions or a changed card.
export async function openSabyExportDialog({page,card,verifyOwner,timeout=4000,onDiagnostic=()=>{}}={}){
  need(page&&card&&typeof verifyOwner==="function"&&typeof onDiagnostic==="function","CONFIG");
  // verifyOwner still performs the existing full INN/name/KPP check.
  // Route continuity is additional to it, never a substitute.
  const owner=async phase=>{
    const start=performance.now();
    const verified=await verifyOwner()===true;
    onDiagnostic({stage:"ui_owner",phase,verified,check_ms:Math.round(performance.now()-start)});
    need(verified,"OWNER_CHANGED");
  };
  await owner("before_menu");
  const route=canonicalSabyExportDetailRoute(page.url());
  need(route,"TOOLBAR_ROUTE");
  const sameRoute=()=>need(canonicalSabyExportDetailRoute(page.url())===route,"TOOLBAR_ROUTE_CHANGED");
  sameRoute();
  const [dialogCount,menuCount]=await Promise.all([
    visible(page.locator(SABY_EXPORT_UI.dialog)).count(),visible(page.locator(SABY_EXPORT_UI.menu)).count()
  ]);
  need(dialogCount===0,"DIALOG_ALREADY_OPEN");
  need(menuCount===0,"MENU_ALREADY_OPEN");
  const toolbar=await resolveSabyExportToolbar({page,card,timeout,onDiagnostic});
  await owner("before_additional_click");
  sameRoute();
  await toolbar.assertUnique();
  sameRoute();
  onDiagnostic({stage:"ui_click_additional",scope:toolbar.scope});
  const start=performance.now();
  await toolbar.button.click({timeout});
  const clicked=performance.now();
  sameRoute();
  const menu=await unique(page.locator(SABY_EXPORT_UI.menu),"MENU",timeout,{page,selector:SABY_EXPORT_UI.menu});
  sameRoute();
  onDiagnostic({stage:"ui_menu_open",click_ms:Math.round(clicked-start),render_ms:Math.round(performance.now()-clicked)});
  const items=visible(menu.locator(SABY_EXPORT_UI.menuItem).filter({hasText:/^\s*Сохранить в файл\s*$/u}));
  const expanders=visible(menu.locator(SABY_EXPORT_UI.expand));
  const controls=()=>Promise.all([items.count(),expanders.count()]);
  let [itemCount,expandCount]=await controls();
  if(!itemCount&&!expandCount){
    // One browser-side readiness check. The first match is only a wake-up
    // signal, never a click target.
    if(await awaitExportMenuPaint(page,timeout)){
      sameRoute();
      need(await menu.count()===1,"MENU_AMBIGUOUS");
      [itemCount,expandCount]=await controls();
    }else if(typeof items.or==="function"){
      await items.or(expanders).first().waitFor({state:"visible",timeout});
      [itemCount,expandCount]=await controls();
    }else{
      const until=Date.now()+timeout;
      while(!itemCount&&!expandCount&&Date.now()<until){
        await sleep(100);[itemCount,expandCount]=await controls();
      }
    }
  }
  onDiagnostic({stage:"ui_menu_controls",export_items:itemCount,expanders:expandCount});
  need(itemCount<=1,"MENU_ITEM_AMBIGUOUS");
  if(!itemCount){
    need(expandCount===1,"EXPAND_AMBIGUOUS");
    await owner("before_expand_click");
    sameRoute();
    // The full menu can arrive during owner validation. Do not toggle it
    // closed or hit another expander when the item is already there.
    [itemCount,expandCount]=await controls();
    need(itemCount<=1,"MENU_ITEM_AMBIGUOUS");
    if(!itemCount){
      need(expandCount===1&&await menu.count()===1,"EXPAND_AMBIGUOUS");
      sameRoute();
      onDiagnostic({stage:"ui_click_expand"});
      const expandStart=performance.now();
      await expanders.click({timeout});
      sameRoute();
      onDiagnostic({stage:"ui_expanded",click_ms:Math.round(performance.now()-expandStart)});
    }
  }
  const captions=visible(items.locator(SABY_EXPORT_UI.menuCaption));
  const paintStart=performance.now();
  let pair=await Promise.all([items.count(),captions.count()]);
  if(pair.some(n=>n===0)&&pair.every(n=>n<=1)&&await awaitExportMenuPaint(page,timeout,true)){
    sameRoute();
    need(await menu.count()===1,"MENU_AMBIGUOUS");
    pair=await Promise.all([items.count(),captions.count()]);
    need(pair[0]===1&&pair[1]===1,"MENU_CHANGED");
  }
  const [item,caption]=await Promise.all([
    unique(items,"MENU_ITEM",timeout,{knownCount:pair[0]}),unique(captions,"MENU_CAPTION",timeout,{knownCount:pair[1]})
  ]);
  onDiagnostic({stage:"ui_caption_ready",render_ms:Math.round(performance.now()-paintStart)});
  await owner("before_menu_item_click");
  const counts=await Promise.all([menu.count(),item.count(),caption.count()]);
  need(counts.every(n=>n===1),"MENU_CHANGED");
  sameRoute();
  onDiagnostic({stage:"ui_click_export_item"});
  const itemStart=performance.now();
  await caption.click({timeout});
  const itemClicked=performance.now();
  sameRoute();
  const dialog=await unique(page.locator(SABY_EXPORT_UI.dialog),"DIALOG",timeout,{page,selector:SABY_EXPORT_UI.dialog});
  sameRoute();
  onDiagnostic({stage:"ui_dialog_open",click_ms:Math.round(itemClicked-itemStart),render_ms:Math.round(performance.now()-itemClicked)});
  await owner("after_dialog_open");
  sameRoute();
  return dialog;
}

export async function readSabyExportDialog(dialog){
  const raw=await dialog.evaluate((root,s)=>{
    const text=el=>String(el?.textContent||"").replace(/\s+/gu," ").trim();
    const isVisible=el=>{
      const r=el.getBoundingClientRect(),c=getComputedStyle(el);
      return r.width>0&&r.height>0&&c.visibility!=="hidden"&&c.display!=="none";
    };
    const shape=el=>({visible:isVisible(el),classes:[...el.classList]});
    const evidence=el=>{
      const candidates=[el,...el.querySelectorAll('input[type="checkbox"],[aria-checked],[role="checkbox"]')];
      const native_states=[];
      for(const node of candidates){
        if(node instanceof HTMLInputElement&&node.type==="checkbox")
          native_states.push(node.indeterminate?"mixed":node.checked);
        const aria=node.getAttribute("aria-checked");
        if(aria==="true"||aria==="false")native_states.push(aria==="true");
        else if(aria==="mixed")native_states.push("mixed");
      }
      return {visible:isVisible(el),native_states,explicit_disabled:el.matches('[disabled],[aria-disabled="true"]')||
        Boolean(el.querySelector('[disabled],[aria-disabled="true"]')),
        wrappers:[...el.querySelectorAll(s.wrapper)].map(shape),
        markers:[...el.querySelectorAll(s.marker)].map(m=>({...shape(m),
          icon_qa:[...m.querySelectorAll("svg[data-qa]")].map(x=>x.getAttribute("data-qa"))}))};
    };
    const groupNodes=[...root.querySelectorAll(s.groups)],groups=groupNodes.filter(isVisible);
    const masterNodes=[...root.querySelectorAll(s.all)],all=masterNodes.filter(isVisible);
    const groupControls=groups.map(g=>[...g.querySelectorAll(s.checkbox)]);
    const controls=groupControls.flat(),controlSet=new Set(controls);
    const everyControl=[...root.querySelectorAll(s.checkbox)];
    const masterControls=all.length===1?everyControl.filter(el=>all[0]===el||all[0].contains(el)):[];
    const accounted=new Set([...controls,...masterControls]);
    const scopes=[...controls,...all];
    const disjoint=scopes.every((el,i)=>scopes.every((other,j)=>i===j||!el.contains(other)));
    // Include native/ARIA controls and the provider's actual markers
    // and wrappers, even if they are hidden or outside either group.
    // Unknown state-bearing elements cannot hide selected extra sheets.
    const stateNodes=[...root.querySelectorAll(s.marker+","+s.wrapper+
      ',input[type="checkbox"],[aria-checked],[role="checkbox"]')];
    const unbound=stateNodes.filter(el=>scopes.filter(scope=>scope===el||scope.contains(el)).length!==1).length;
    const uncovered=everyControl.filter(el=>!accounted.has(el)).length;
    const coverage={grouped_controls:controls.length,master_controls:masterControls.length,
      total_controls:everyControl.length,uncovered_controls:uncovered,unbound_state_controls:unbound,
      complete:groupNodes.length===2&&groups.length===2&&
        new Set(groups.map(el=>el.getAttribute("data-qa"))).size===2&&
        masterNodes.length===1&&all.length===1&&controlSet.size===controls.length&&
        masterControls.length<=1&&disjoint&&uncovered===0&&unbound===0&&
        accounted.size===everyControl.length&&controls.every(el=>isVisible(el))};
    const grouped=groupControls.map(list=>list.map(el=>({
      name:text(el.querySelector(s.caption)||el),evidence:evidence(el)
    })));
    const formats=[...root.querySelectorAll(s.format)].filter(isVisible).map(el=>{
      const yes=el.classList.contains("controls-Tumbler__button-selected");
      const no=el.classList.contains("controls-Tumbler__button-unselected");
      const enabled=el.classList.contains("controls-Tumbler__button-enabled");
      return {name:text(el),selected:yes!==no?yes:null,disabled:!enabled||
        el.matches('[disabled],[aria-disabled="true"]')};
    });
    return {groups:groups.length,all:all.length===1?evidence(all[0]):null,
      grouped,formats,coverage};
  },SABY_EXPORT_UI);
  const master=decodeSabyExportCheckbox(raw.all);
  return {groups:raw.groups,group_counts:raw.grouped.map(g=>g.length),
    all:master.checked,all_disabled:master.disabled,
    sections:raw.grouped.flat().map(s=>({name:s.name,...decodeSabyExportCheckbox(s.evidence)})),
    formats:raw.formats,coverage:raw.coverage??null};
}

async function waitDialogState(dialog,predicate,timeout,onDiagnostic){
  const deadline=Date.now()+timeout;
  let snapshot,initial=true,previous=null;
  do{
    snapshot=await readSabyExportDialog(dialog);
    if(initial){
      onDiagnostic({stage:"ui_dialog_state_initial",...summarizeSabyExportSelectionState(snapshot)});
      initial=false;
    }
    if(predicate(snapshot)){
      const key=JSON.stringify(snapshot);
      if(previous===key){
        onDiagnostic({stage:"ui_dialog_state_ready",...summarizeSabyExportSelectionState(snapshot)});
        return snapshot;
      }
      previous=key;
    }else previous=null;
    if(Date.now()>=deadline)break;
    await sleep(100);
  }while(Date.now()<deadline);
  onDiagnostic({stage:"ui_dialog_state_timeout",...summarizeSabyExportSelectionState(snapshot)});
  throw Error("SABY_EXPORT_UI_STATE_UNVERIFIED");
}

// Concrete preparation primitive for the observed ordinary UI. No Save
// click. Every click is scoped to the visible dialog and owner guard;
// hydration or an unrecognized CSS state times out without submission.
export async function configureSabyExportDialog({dialog,verifyOwner,timeout=4000,onDiagnostic=()=>{}}={}){
  need(dialog&&typeof verifyOwner==="function"&&typeof onDiagnostic==="function","CONFIG");
  const owner=async phase=>{
    const start=performance.now();
    const verified=await verifyOwner()===true;
    onDiagnostic({stage:"ui_owner",phase,verified,check_ms:Math.round(performance.now()-start)});
    need(verified,"OWNER_CHANGED");
  };
  await owner("before_selection");
  let snapshot=await waitDialogState(dialog,s=>inspectSelection(s)!==null,timeout,onDiagnostic);
  for(let n=0;n<40;n++){
    await owner("before_selection_action");
    const action=nextSabyExportSelectionAction(snapshot);
    need(action,"SELECTION_UNVERIFIED");
    if(action.type==="done"){
      const result=attestSabyExportDialog(snapshot);
      need(result,"SELECTION_UNVERIFIED");
      await unique(dialog.locator(SABY_EXPORT_UI.save),"SAVE",timeout);
      await owner("before_final_selection_read");
      const finalSnapshot=await readSabyExportDialog(dialog);
      onDiagnostic({stage:"ui_final_selection",...summarizeSabyExportSelectionState(finalSnapshot)});
      const final=attestSabyExportDialog(finalSnapshot);
      need(sameSabyExportSelection(result,final),"SELECTION_CHANGED");
      return final;
    }
    const exact=new RegExp("^\\s*"+action.name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+"\\s*$","u");
    const control=action.type==="format"?
      dialog.locator(SABY_EXPORT_UI.format).filter({hasText:exact}):
      dialog.locator(SABY_EXPORT_UI.groups).locator(SABY_EXPORT_UI.checkbox)
        .locator(SABY_EXPORT_UI.caption).filter({hasText:exact});
    // V2 clicks landed on the caption itself. Never click the center of
    // an unrelated part of the checkbox wrapper or a disabled control.
    const knownCount=await visible(control).count();
    onDiagnostic({stage:"ui_selection_action",action:action.type,
      target:action.name===ABOUT?"about":action.name===FLEET?"fleet":action.type==="format"?"xls":"other",
      checked:typeof action.checked==="boolean"?action.checked:null,
      visible_controls:knownCount});
    const item=await unique(control,"CONTROL",timeout,{knownCount});
    await owner("before_selection_click");
    const before=await readSabyExportDialog(dialog);
    need(JSON.stringify(before)===JSON.stringify(snapshot),"SELECTION_CHANGED");
    await item.click({timeout});
    snapshot=await waitDialogState(dialog,s=>inspectSelection(s)!==null&&(
      action.type==="format"?s.formats.some(f=>f.name==="XLS"&&f.selected):
        s.sections.filter(c=>c.name===action.name).length===1&&
        s.sections.some(c=>c.name===action.name&&c.checked===action.checked)
    ),timeout,onDiagnostic);
  }
  throw Error("SABY_EXPORT_UI_ACTION_LIMIT");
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
    out.push({receipt_key,ready:row.ready===true&&row.download===true,
      incomplete:row.ready===false&&row.download===false});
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

// V3 shows a single newly visible incomplete row with a stable key that
// later becomes ready. History is virtualized (20-24 visible rows), so
// this difference is a CANDIDATE only. It cannot authorize submission
// acknowledgment, download or ownership by itself, even with one producer.
export function freshSabyExportReceiptCandidate(before,after){
  if(!Array.isArray(before)||!Array.isArray(after)||!before.length||
    before.some(r=>r.incomplete||!r.ready)||
    !before.every(r=>/^[a-f0-9]{64}$/.test(r.receipt_key))||
    !after.every(r=>/^[a-f0-9]{64}$/.test(r.receipt_key)))return null;
  const old=new Set(before.map(r=>r.receipt_key)),current=new Set(after.map(r=>r.receipt_key));
  if(old.size!==before.length||current.size!==after.length||!after.some(r=>old.has(r.receipt_key)))return null;
  const fresh=after.filter(r=>!old.has(r.receipt_key));
  return fresh.length===1&&fresh[0].incomplete===true&&fresh[0].ready===false?
    {receipt_key:fresh[0].receipt_key,status:"candidate_only"}:null;
}
