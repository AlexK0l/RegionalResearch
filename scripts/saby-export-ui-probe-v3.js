/* Focused read-only UI observation. Run once in DevTools Snippets.
 * Only DOM reads, trusted click observation, bounded local snapshots.
 * No fetch/XHR, downloads, input text, URLs, credentials or raw HTML.
 */
(()=>{
  "use strict";
  if(location.origin!=="https://profile.saby.ru")throw Error("SABY_PROFILE_REQUIRED");
  window.__rrSabyExportProbe?.stop?.();
  const S={dialog:'[templateforlog="ContractorCard/Cards/ToolBar/SaveToFile"]',
    groups:'[data-qa="ContractorCard-SaveToFile__checkboxGroup"],[data-qa="ContractorCard-SaveToFile__checkboxGroup_second"]',
    all:'[data-qa="ContractorCard-SaveToFile__allSections"]',
    format:'[data-qa="ContractorCard-SaveToFile__tumbler"] [data-qa="controls-Tumbler__button"]',
    save:'[data-qa="ContractorCard-SaveToFile__saveButton"]',
    toast:'[data-qa="longOperations_notifier__popup"]',
    history:'[data-qa="longOperations_history__popup"]',
    row:'[data-qa="row"][item-key]',download:'[data-qa="LongOperations-history__actionButton"]'};
  const start=performance.now(),events=[],keys=new Map();
  const labels=new Set(["Все разделы","О компании","Автопарк компании","Реквизиты","Положение на рынке","Контракты","PDF","XLS","Excel","Сохранить","Скачать","Выгрузка: Экспорт сведений по контрагенту"]);
  const txt=el=>String(el?.textContent||"").replace(/\s+/gu," ").trim();
  const visible=el=>{
    if(!el)return false;
    const r=el.getBoundingClientRect(),s=getComputedStyle(el);
    return r.width>0&&r.height>0&&s.display!=="none"&&s.visibility!=="hidden";
  };
  const id=(kind,value)=>{
    if(!value||String(value).length>300)return null;
    const key=kind+"\0"+value;
    if(!keys.has(key))keys.set(key,kind+"-"+(keys.size+1));
    return keys.get(key);
  };
  const safe=v=>typeof v==="string"&&/^[A-Za-z][A-Za-z0-9_.:/-]{1,100}$/.test(v)&&
    !/[a-f0-9]{8}-[a-f0-9]{4}|[a-f0-9]{16,}|\d{6,}|token|password|cookie|secret|session/i.test(v);
  function shape(el){
    const o={tag:el.tagName.toLowerCase(),visible:visible(el),
      classes:[...el.classList].filter(c=>/^(?:controls|icon|contractor|Contractor|ws)-/.test(c)&&safe(c)).slice(0,20)};
    for(const k of ["data-qa","data-name","role","type"]){const v=el.getAttribute(k);if(safe(v))o[k]=v;}
    for(const k of ["aria-checked","aria-selected","aria-disabled","aria-pressed"]){
      const v=el.getAttribute(k);if(["true","false","mixed"].includes(v))o[k]=v;
    }
    if(el.hasAttribute("disabled"))o.disabled=true;
    if(el instanceof HTMLInputElement&&el.type==="checkbox"){o.checked=el.checked;o.indeterminate=el.indeterminate;o.disabled=el.disabled;}
    return o;
  }
  function tree(el,depth=0){
    const out=shape(el);
    if(depth<6)out.children=[...el.children].slice(0,20).map(c=>tree(c,depth+1));
    return out;
  }
  const label=el=>{const s=txt(el.querySelector(".controls-Checkbox__caption")||el);return labels.has(s)?s:id("section",s);};
  function operation(el){
    const t=txt(el);
    // Only classify the two agreed test companies by aliases; no raw row text.
    const normalized=t.toLowerCase().replace(/ё/g,"е").replace(/[^а-яa-z0-9]+/gu,"");
    const owner=normalized.includes("0275009544")||normalized.includes("башнефтегеофизика")?"fleet_sample":
      normalized.includes("1000002634")||normalized.includes("кемьлес")?"no_fleet_sample":null;
    return {owner,export:t.includes("Выгрузка: Экспорт сведений по контрагенту"),
      ready:t.includes("Сформирована печатная форма")&&t.includes("Сведения по контрагенту"),
      downloads:[...el.querySelectorAll(S.download)].filter(x=>visible(x)&&txt(x)==="Скачать").length};
  }
  function inspect(){
    return {
      dialogs:[...document.querySelectorAll(S.dialog)].filter(visible).map(root=>({
        all:[...root.querySelectorAll(S.all)].map(tree0=>tree(tree0)),
        groups:[...root.querySelectorAll(S.groups)].map(g=>({
          visible:visible(g),controls:[...g.querySelectorAll(".controls-Checkbox")].slice(0,60).map(el=>({label:label(el),tree:tree(el)}))
        })),
        formats:[...root.querySelectorAll(S.format)].map(el=>({label:label(el),shape:shape(el)})),
        save:[...root.querySelectorAll(S.save)].map(shape)
      })),
      toasts:[...document.querySelectorAll(S.toast)].filter(visible).map(el=>({...operation(el),shape:shape(el)})),
      histories:[...document.querySelectorAll(S.history)].filter(visible).map(root=>
        [...root.querySelectorAll(S.row)].filter(row=>[...row.querySelectorAll('[data-qa="cell"]')].some(visible)).slice(0,80)
          .map(row=>({key:id("row",row.getAttribute("item-key")),...operation(row)})))
    };
  }
  let last="",truncated=false;
  function snap(reason="manual",force=false){
    const state=inspect(),serialized=JSON.stringify(state);
    if(!force&&serialized===last)return;
    last=serialized;
    if(events.length>=180){truncated=true;return;}
    events.push({ms:Math.round(performance.now()-start),reason,...state});
  }
  const click=e=>{
    if(!e.isTrusted||!(e.target instanceof Element))return;
    if(e.target.closest(S.save))snap("before_save",true);
    else if(e.target.closest(S.dialog))snap("before_dialog_click",true);
    else if(e.target.closest(S.download))snap("before_download",true);
  };
  document.addEventListener("click",click,true);
  const timer=setInterval(()=>snap("state_change"),250);
  const api={snapshot:()=>snap("manual",true),report:()=>{snap("final",true);return {version:3,events:JSON.parse(JSON.stringify(events)),truncated};},
    stop(){clearInterval(timer);document.removeEventListener("click",click,true);}};
  window.__rrSabyExportProbe=api;snap("initial",true);
  console.info("RR_SABY_EXPORT_PROBE_V3_READY");
})();
