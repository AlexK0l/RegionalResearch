/* Read-only browser console probe for the operator's ordinary Saby export.
 * Run as a reviewed DevTools Snippet on profile.saby.ru, then manually
 * open Save to file, deselect all, select ONLY About and Fleet, export, open notifications.
 * No fetch/XHR, downloads, cookies, credentials, page HTML or input values.
 * Report only structural control attributes and local pseudonyms for IDs.
 */
(() => {
  "use strict";
  if (location.origin !== "https://profile.saby.ru") throw Error("SABY_PROFILE_REQUIRED");
  window.__rrSabyExportProbe?.stop?.();
  const labels = new Set([
    "Сохранить в файл", "Все разделы", "О компании", "Положение на рынке",
    "Реквизиты", "Автопарк компании", "Контракты", "PDF", "XLS", "XLSX", "Excel",
    "Снять все", "Выбрать все",
    "Сохранить", "Выгрузить", "Выбрать", "Скачать", "Закрыть",
    "Уведомления", "Выгрузка: Экспорт сведений по контрагенту"
  ]);
  const known = value => {
    const s = String(value || "").replace(/\s+/gu, " ").trim();
    if (labels.has(s)) return s;
    if (/^Выгрузка:\s*Экспорт сведений по контрагенту$/u.test(s)) return "export_notification";
    if (/^Сформирована печатная форма /u.test(s) && /Сведения по контрагенту/u.test(s)) return "export_ready_message";
    return undefined;
  };
  const safeToken = value => {
    const s = String(value || "");
    return /^[A-Za-z][A-Za-z0-9_.:/-]{1,100}$/.test(s) &&
      !/[a-f0-9]{16,}|\d{6,}|token|password|cookie|secret|session/i.test(s) ? s : undefined;
  };
  const ids = new Map(), events = [], timers = new Set();
  const pseudonym = (key, value) => {
    if (!value || value.length > 200) return undefined;
    const k = key + "\0" + value;
    if (!ids.has(k)) ids.set(k, "key-" + (ids.size + 1));
    return ids.get(k);
  };
  const visible = el => {
    if (!(el instanceof Element) || !el.isConnected) return false;
    const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && !["none"].includes(s.display) &&
      !["hidden","collapse"].includes(s.visibility) && s.opacity !== "0";
  };
  function shape(el) {
    const out = {tag: el.tagName.toLowerCase(), visible: visible(el)};
    for (const k of ["data-qa", "data-name", "templateforlog", "role", "type"]) {
      const v = safeToken(el.getAttribute(k));
      if (v) out[k] = v;
    }
    const classes = Array.from(el.classList || []).filter(c =>
      /^(?:controls|contractor|Contractor|notification|Notification|export|Export|ws)-/.test(c)
      && safeToken(c)).slice(0, 10);
    if (classes.length) out.classes = classes;
    for (const k of ["item-key","item-parent-key","data-id","data-item-key","data-task-id","data-notification-id"]) {
      const v = el.getAttribute(k);
      if (v) out[k] = pseudonym(k, v);
    }
    for (const k of ["title","aria-label"]) {
      const v = known(el.getAttribute(k));
      if (v) out[k] = v;
    }
    const text = el.childElementCount <= 4 ? known(el.textContent) : undefined;
    if (text) out.label = text;
    if (el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true") out.disabled = true;
    if (el instanceof HTMLInputElement && el.type === "checkbox") out.checked = el.checked;
    if (["true","false","mixed"].includes(el.getAttribute("aria-checked")))
      out.checked = el.getAttribute("aria-checked");
    return out;
  }
  function ancestry(el, limit=9) {
    const result=[];
    for (let i=0;el instanceof Element && i<limit;i++,el=el.parentElement)
      result.push(shape(el));
    return result;
  }
  const route=()=>location.pathname==="/page/company-list-prof"?"catalog":
    location.pathname==="/page/contractor-info"?"card":"other";
  const record=event=>{
    if(events.length<120)events.push({ms:Math.round(performance.now()-started),route:route(),...event});
  };
  const started=performance.now();
  function snapshot(reason="manual") {
    const selector='button,[role="button"],[role="checkbox"],input[type="checkbox"],label,[data-qa],[title],[aria-label]';
    const nodes=[];
    // Only structurally relevant and visible nodes, never full page text.
    for(const el of document.querySelectorAll(selector)){
      if(nodes.length>=100)break;
      const text=el.childElementCount<=4?known(el.textContent):undefined;
      const label=text||known(el.getAttribute("title"))||known(el.getAttribute("aria-label"));
      if(label&&visible(el))nodes.push({label,ancestry:ancestry(el)});
    }
    record({kind:"snapshot",reason,nodes});
    return nodes.length;
  }
  function click(event) {
    if(!event.isTrusted||!(event.target instanceof Element))return;
    record({kind:event.type,target:ancestry(event.target)});
    for(const delay of [200,900]){
      const t=setTimeout(()=>{timers.delete(t);snapshot("after_"+event.type);},delay);
      timers.add(t);
    }
  }
  document.addEventListener("click",click,true);
  document.addEventListener("change",click,true);
  const api={
    snapshot:()=>snapshot(),
    report:()=>({version:2,requested:{format:"xlsx",sections:["О компании","Автопарк компании"]},
      events:JSON.parse(JSON.stringify(events)),truncated:events.length>=120}),
    stop(){
      document.removeEventListener("click",click,true);
      document.removeEventListener("change",click,true);
      for(const t of timers)clearTimeout(t);
      timers.clear();
    }
  };
  window.__rrSabyExportProbe=api;
  snapshot("initial");
  console.info("RR_SABY_EXPORT_PROBE_READY. Select ONLY О компании and Автопарк компании; Excel. Then copy(JSON.stringify(__rrSabyExportProbe.report(),null,2))");
})();
