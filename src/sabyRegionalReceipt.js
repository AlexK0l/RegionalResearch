// Look only at the authenticated catalog and visible LongOperations rows.
// No generation control or private service call is used here.
import {createHash} from "node:crypto";
import {setTimeout as sleep} from "node:timers/promises";
import fs from "node:fs";
import {isCatalogRoute} from "./sabyBulkCatalogUi.js";
import {regionalBytes} from "./sabyRegionalLimits.js";

const need=(ok,c)=>{if(!ok)throw Error("SABY_HISTORY_"+c);};
const norm=x=>String(x??"").replace(/\s+/gu," ").trim();
const title=/^Выгрузка в Excel\s*[-–—]\s*["«“]Компании["»”]$/iu;
const keyOf=row=>createHash("sha256").update("catalog-history-v1\0"+row.key).digest("hex");
const visible=l=>l.filter({visible:true});
const historyButton=["История операций","История длительных операций","История выгрузок"];
const historySelector=[
 ...historyButton.flatMap(s=>['[title="'+s+'"]','[aria-label="'+s+'"]']),
 '[data-qa*="ongOperations"][title="История"]',
 '[templateforlog^="LongOperations/"] [title="История"]'
].join(",");
// Some Wasaby wrappers have no box; their actual caption or action
// can still be visible. Only recognize an explicit history caption.
const captionSelector='[templateforlog^="LongOperations/"] :is(button,[role="button"],[role="menuitem"]),'+
  ':is(button,[role="button"],[role="menuitem"])[data-qa*="longOperations" i]';
const historyText=/^\s*История (?:операций|длительных операций|выгрузок)\s*$/u;
export function inspectHistoryAccess(){
  const visible=e=>{
    const r=e.getBoundingClientRect(),s=getComputedStyle(e);
    return r.width>0&&r.height>0&&s.display!=="none"&&s.visibility==="visible"&&s.opacity!=="0";
  };
  const all=s=>[...document.querySelectorAll(s)].filter(e=>!e.closest(
    '[data-qa="contractorMain-listBrowser__list"],[data-qa="contractorCard-dialog-Stack"],form')&&visible(e));
  const text=e=>[e.getAttribute("title"),e.getAttribute("aria-label"),e.innerText].map(s=>String(s||"").trim());
  const tools=all('button,[role="button"],[role="menuitem"],[title],[aria-label]');
  return {
    operation_nodes:all('[data-qa*="longoperations" i],[templateforlog^="LongOperations/"],[class*="LongOperations-"]').length,
    history_labels:tools.filter(e=>text(e).some(t=>/^История (?:операций|длительных операций|выгрузок)$/u.test(t))).length,
    notification_labels:tools.filter(e=>text(e).some(t=>/^(?:Уведомления|Оповещения|Центр уведомлений)$/u.test(t))).length,
    download_labels:tools.filter(e=>text(e).some(t=>/^(?:Выгрузки|Загрузки|Фоновые операции|Длительные операции)$/u.test(t))).length,
    history_popups:all('[data-qa="longOperations_history__popup"]').length
  };
}
const classify=text=>{
  if(/превышен.{0,30}лимит|лимит.{0,30}(?:исчерпан|превышен)|ограничени[ея].{0,30}(?:выгруз|запис)|не более\s+[\d ]+(?:тыс|запис|строк)/iu.test(text))return "limit";
  if(/недостаточно прав|доступ запрещен|нет прав|недоступно по тарифу/iu.test(text))return "access";
  if(/ошибк|отменен|отменён|прерван|не удалось|не выполнен/iu.test(text))return "failed";
  if(/выполняется|формируется|в процессе|в очереди|подготовка файла|прервать операцию/iu.test(text))return "running";
  return "unknown";
};
const direct=page=>need(isCatalogRoute(page),"ROUTE");

// Wasaby virtual rows may have no box of their own. Require visible cells.
// Raw labels and keys are used in memory only, never in the journal.
export function readRegionalHistoryDOM(root,selectors){
  const shown=el=>{const r=el.getBoundingClientRect(),css=getComputedStyle(el);
    return r.width>0&&r.height>0&&css.visibility==="visible"&&css.display!=="none";};
  const text=el=>String(el.innerText||"").replace(/\s+/gu," ").trim();
  return [...root.querySelectorAll(selectors.row)].filter(row=>
    [...row.querySelectorAll('[data-qa="cell"]')].some(shown)).slice(0,101).map(row=>{
    const nodes=[...row.querySelectorAll('span,div,time')].filter(shown);
    const captions=nodes.map(text).filter(x=>/^Выгрузка в Excel/iu.test(x)&&x.length<100);
    const stamps=nodes.filter(n=>n.matches("time[datetime]")).map(n=>n.getAttribute("datetime"));
    const full=text(row);
    // Interpret complete wall-clock labels in the browser's own time
    // zone. A relative label or bare clock cannot bind an old order.
    if(!stamps.length)for(const m of full.matchAll(/\b(\d{2})\.(\d{2})\.(\d{4}),?\s+(\d\d?):(\d\d)(?::(\d\d))?\b/gu)){
      const [,d,mo,y,h,mi,s]=m.map(Number);
      const time=new Date(y,mo-1,d,h,mi,s||0);
      if(time.getFullYear()===y&&time.getMonth()===mo-1&&time.getDate()===d&&h<24&&mi<60&&(!s||s<60))
        stamps.push(time.toISOString());
    }
    const actions=[...row.querySelectorAll(selectors.download)].filter(shown);
    return {key:row.getAttribute("item-key"),captions,text:full,stamps,
      actions:actions.length,downloads:actions.filter(n=>text(n)==="Скачать").length};
  });
}
export function identifyRegionalReceipt(rows,pin){
  const info={visible:rows.length,catalog:0,ready:0,dated:0,time_match:0,scope_match:0};
  const result=(status,choice=null)=>({status,info,choice});
  if(!Number.isSafeInteger(pin?.count)||pin.count<=0||!Number.isFinite(pin.from)||!Number.isFinite(pin.to)||
    pin.to<pin.from||pin.to-pin.from>120000||rows.length>100)return result("invalid_scope");
  const matches=[];
  for(const row of rows){
    if(!row.captions.some(s=>title.test(norm(s))))continue;
    info.catalog++;
    const text=norm(row.text),cause=classify(text);
    const times=[...new Set(row.stamps.filter(x=>/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/u.test(x)).map(Date.parse).filter(Number.isFinite))];
    const timed=times.length===1&&times[0]>=Math.floor(pin.from/60000)*60000&&times[0]<(Math.floor(pin.to/60000)+1)*60000;
    const counts=[...text.matchAll(/(?:найдено|отмечено|выбрано|выгружено|записей|строк)\s*:?\s*(\d+(?: \d{3})*)\b/giu)]
      .map(m=>Number(m[1].replace(/ /gu,"")));
    const region=/Рязанская обл(?:асть|\.)?(?!\p{L})/iu.test(text);
    const scoped=counts.length===1&&counts[0]===pin.count&&region;
    const ready=row.downloads===1&&row.actions===1;
    if(times.length)info.dated++;
    if(timed)info.time_match++;
    if(scoped)info.scope_match++;
    if(ready)info.ready++;
    if(cause!=="unknown")info[cause]=(info[cause]||0)+1;
    if(!timed&&!scoped)continue;
    matches.push({row,ready,cause,timed,scoped,conflict:counts.some(x=>x!==pin.count)||
      row.stamps.length>0&&!timed||/Сведения по контрагенту/iu.test(text)||
      /область|обл[.]|регион\s*:/iu.test(text)&&!region});
  }
  if(!matches.length)return result(info.running?"running":info.catalog?"unbound":"not_visible");
  if(matches.length!==1||info.catalog!==1)return result("ambiguous_history");
  const {row,ready,cause,timed,scoped,conflict}=matches[0];
  if(conflict)return result("scope_conflict");
  if(cause!=="unknown")return result(cause);
  if(!ready)return result("no_unique_download");
  if(!/^[a-zA-Z0-9._:-]{1,200}$/u.test(row.key||"")||rows.filter(r=>r.key===row.key).length!==1)return result("ambiguous_key");
  return result("candidate",{key:keyOf(row),timed,scoped});
}

async function openHistory(page,ui,announce){
  const stack=visible(page.locator(ui.history));
  const header=".LongOperations-Notifier__header__title, .controls-Header__caption";
  for(let i=0;i<16;i++){
    direct(page);
    const count=await stack.count();
    if(count===1)return {stack};
    need(count===0,"MULTIPLE_PANELS");
    const controls=visible(page.locator(historySelector).or(page.locator(captionSelector).filter({hasText:historyText})));
    // V2 can nest the Caption inside the title. Prefer the visible
    // outer header; require just one toast for this exact list export.
    const notices=visible(page.locator(ui.toast));
    const outer=visible(notices.locator(".LongOperations-Notifier__header__title").filter({hasText:title}));
    const list=await outer.count()?outer:visible(notices.locator(".controls-Header__caption").filter({hasText:title}));
    const n=await list.count(),buttons=await controls.count();
    const containers=visible(page.locator(ui.toast).filter({has:page.locator(header).filter({hasText:title})}));
    const cause=n===1&&await containers.count()===1?classify(norm(await containers.innerText({timeout:2000}))):"unknown";
    if(i===0||n||buttons||i===15)announce("SURFACE",{catalog_notices:n,history_controls:buttons,cause,
      all_notices:await visible(page.locator(ui.toast)).count(),
      operations_visible:await visible(page.locator('[templateforlog^="LongOperations/"]')).count()});
    need(n<=1&&buttons<=1&&(!n||await containers.count()===1),"AMBIGUOUS_CONTROL");
    if(n===1||buttons===1){
      const target=n===1?list:controls;
      const handle=await target.elementHandle({timeout:2000});
      try{
        need(handle&&await handle.evaluate(el=>el.isConnected&&!el.closest(
          '[data-qa="export"],[data-qa*="abort" i],[data-qa*="actionButton" i],form,'+
          '[data-qa="contractorMain-listBrowser__list"],a[download],[aria-disabled="true"]')&&
          !el.querySelector('[data-qa="export"],[data-qa*="abort" i],[data-qa*="actionButton" i],a[download]')),"CONTROL");
        direct(page);
        await handle.click({timeout:5000});
      }finally{await handle?.dispose();}
      if(!await stack.waitFor({state:"visible",timeout:10000}).then(()=>true,()=>false)){
        announce("HISTORY",{status:"panel_not_opened",cause});
        return {status:cause==="unknown"?"panel_not_opened":cause};
      }
      return {stack};
    }
    if(i!==15)await sleep(600);
  }
  direct(page);
  announce("HISTORY_ACCESS",await page.evaluate(inspectHistoryAccess));
  return {status:"history_not_visible"};
}
export async function locateRegionalReceipt({page,ui,pin,check,announce,onFile}){
  direct(page);
  const opened=await openHistory(page,ui,announce);
  if(!opened.stack)return opened;
  const {stack}=opened;
  const snapshot=async()=>{
    direct(page);
    const rows=await stack.evaluate(readRegionalHistoryDOM,ui);
    return {...identifyRegionalReceipt(rows,pin),rows};
  };
  let prior,last;
  for(let i=0;i<10;i++){
    const {status,info,choice}=await snapshot();
    const line=JSON.stringify({status,...info});
    if(line!==last)announce("HISTORY",{status,...info});
    last=line;
    if(choice&&choice.key===prior?.key&&choice.timed===prior.timed&&choice.scoped===prior.scoped){
      await check();
      const final=await snapshot(),proof=final.choice;
      need(proof?.key===choice.key&&proof.timed===choice.timed&&proof.scoped===choice.scoped,"ROW_CHANGED");
      const key=final.rows.find(r=>r.key&&keyOf(r)===proof.key).key;
      const row=stack.locator(ui.row+'[item-key="'+key+'"]');
      need(await row.count()===1,"MISSING_ROW");
      const buttons=visible(row.locator(ui.download).filter({hasText:/^\s*Скачать\s*$/u}));
      need(await buttons.count()===1,"DOWNLOAD_COUNT");
      const handle=await buttons.elementHandle({timeout:2000});
      // Pin the exact DOM control and row. Never relocate a stale click.
      need(handle&&await handle.evaluate((el,key)=>el.isConnected&&el.closest('[item-key]')?.getAttribute("item-key")===key&&
        el.innerText.trim()==="Скачать"&&!el.closest('[data-qa="export"],[data-qa*="abort"]'),key),"DOWNLOAD_CHANGED");
      const downloads=[];
      const listener=d=>downloads.push(d);
      page.on("download",listener);
      try{
        direct(page);
        const event=page.waitForEvent("download",{timeout:90000});event.catch(()=>{});
        await handle.click({timeout:5000});
        const file=await event;
        need(await file.failure()===null,"TRANSFER");
        const filename=await file.path();
        need(downloads.length===1&&typeof filename==="string"&&/^Компании(?:\s*\(\d+\))?\.xlsx$/iu.test(file.suggestedFilename()),"DOWNLOAD_SCOPE");
        const st=fs.lstatSync(filename);
        need(st.isFile()&&st.size>0&&st.size<=regionalBytes(pin.count),"DOWNLOAD_SIZE");
        await check();
        need(downloads.length===1,"DOWNLOAD_COUNT");
        await onFile(filename,proof);
        return {status:"staged",bytes:st.size};
      }finally{page.off("download",listener);await handle.dispose();}
    }
    if(i===9)return {status};
    prior=choice;
    await sleep(650);
  }
}
