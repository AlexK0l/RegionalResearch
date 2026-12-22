import {regionChips} from "./sabyCatalogScope.js";
// Direct regional workflow supplied by the account operator, 11 Dec.
// No OKVED, taxonomy selection, header checkbox fallback or private RPC.
import fs from "node:fs/promises";
import {createReadStream} from "node:fs";
import {SABY_REGION_DEFAULT_ROWS,SABY_REGION_LOCAL_MAX_ROWS,regionalBytes,checkSabyListExportSize} from "./sabyRegionalLimits.js";
import {setTimeout as sleep} from "node:timers/promises";
import {catalogFilterDigest,waitCatalogState,isCatalogRoute,catalogErrorCode,
  uniqueCatalogControl,inspectCatalogSurfaces} from "./sabyBulkCatalogUi.js";
const q={
 list:'[data-qa="contractorMain-listBrowser__list"]',
 toggle:'[data-qa="toggleOperationsPanel"]',
 ops:'[data-qa="controls-operationsPanelV"]',
 mark:'[data-qa="cell"].controls-Grid__row-cell-checkbox-default',
 counter:'[data-qa="controls-operations__simpleMultiSelector"]',
 popup:'[templateforlog="Controls/menu:Popup"]',
 menu:'.controls-Menu__popup-list',
 export:'[data-qa="export"][data-name="export"]'
};
const norm=x=>String(x??"").replace(/\s+/gu," ").trim();
const vis=l=>l.filter({visible:true});
const need=(ok,c)=>{if(!ok)throw Error("SABY_DIRECT_CATALOG_"+c);};
const unique=async l=>await l.count()===1?l:null;
async function until(fn,ms=12000){
 const deadline=Date.now()+ms;
 do{const x=await fn();if(x)return x;if(Date.now()>=deadline)return null;await sleep(300);}while(true);
}
async function click(l,name){
 need(l,name+"_CONTROL");
 try{await l.click({timeout:6000});}
 catch(e){throw Error(catalogErrorCode(e,name));}
}
const operation=(p,selector)=>unique(vis(p.locator(q.ops+" "+selector)));
function menuList(p){
 return vis(p.locator(q.popup+" "+q.menu));
}
// 11 Dec live markup: data-qa=item, data-name=menu, inside
// Controls/menu:Popup. Match the complete row caption and click the
// actual menu row, not a header or an unrelated "all" label.
async function menuItem(menu,caption){
 const rows=vis(menu.locator('[data-qa="item"]').filter({hasText:caption}));
 const n=await rows.count();
 if(n)return n===1?rows:null;
 return uniqueCatalogControl(vis(menu.getByText(caption)));
}
// Only bounded captions inside the actual provider menu are logged.
// Do not dump whole documents or company records.
async function menuCaptions(p,stage,emit){
 if(!emit)return;
 const labels=await menuList(p).evaluateAll(nodes=>nodes.flatMap(n=>String(n.innerText||"").split(/\r?\n/))
 .map(s=>s.replace(/\s+/gu," ").trim()).filter(s=>s.length>0&&s.length<=100&&
 /^[\p{L}\p{N}\s.*(),:«»–—/_+-]+$/u.test(s)&&!/\d{6,}|https?:|@/iu.test(s)).slice(0,30)).catch(()=>[]);
 emit({stage,labels});
}
// This is the actual operations-panel label, not a generic occurrence of
// "all" elsewhere on the page. A checked icon alone proves nothing.
export function directSelectedCount(snapshot){
 const text=norm(snapshot?.counterText);
 const n=text.match(/^(?:Отмечено|Выбрано)\s*:?\s*([0-9]+(?: [0-9]{3})*)$/iu);
 if(n){
   const count=Number(n[1].replace(/\s/gu,""));
   if(Number.isSafeInteger(count)&&count>=0)return count;
 }
 if(/^(?:Отмечено|Отмечены|Выбрано|Выбраны)\s*:?\s*вс[её]$/iu.test(text)&&
 Number.isSafeInteger(snapshot?.matchedCount)&&snapshot.matchedCount>0)return snapshot.matchedCount;
 return text==="Отметить"?0:null;
}
const sameScope=(s,observed)=>
  (observed.documentStamp===undefined||s.documentStamp===observed.documentStamp)&&
  regionChips(s,observed.statusChip??"")?.length===1&&catalogFilterDigest(s.chips)===observed.filterDigest;
async function sameSnapshot(p,observed,predicate,ms=15000){
 return waitCatalogState(p,s=>s.matchedCount===observed.count&&sameScope(s,observed)&&predicate(s),ms);
}
const unmarked=s=>!(s.selectedCount>0)&&(!norm(s.counterText)||directSelectedCount(s)===0);
async function chooseAll(p,observed,emit){
 // Enter selection mode, then deliberately mark ONE ordinary company.
 // Do not open the "Отметить" dropdown at zero selected records.
 const already=await unique(vis(p.locator(q.ops)));
 if(!already){
   const toggle=await until(()=>unique(vis(p.locator(q.toggle))));
   await click(toggle,"MARK_MODE");
 }
 const cell=await until(async()=>{
   const all=vis(p.locator(q.list+" "+q.mark));return await all.count()?all.first():null;
 });
 need(cell,"FIRST_ROW");
 await cell.hover({timeout:5000});
 const checkbox=await unique(vis(cell.getByRole("checkbox").or(cell.locator('[data-qa="checkbox"]'))));
 await click(checkbox||cell,"FIRST_ROW_MARK");
 const one=await sameSnapshot(p,observed,s=>directSelectedCount(s)===1);
 need(one,"FIRST_ROW_NOT_MARKED");
 emit?.({stage:"first_company_marked",selected:1,matched:observed.count});
 if(observed.count===1)return one;
 const counter=await operation(p,q.counter);
 need(counter,"SELECTED_COUNTER");
 await click(counter,"SELECTED_COUNTER");
 const menu=await until(()=>unique(menuList(p)));
 need(menu,"MARK_MENU");
 await menuCaptions(p,"mark_menu",emit);
 const all=await until(()=>menuItem(menu,/^(?:Отметить\s+)?вс[её]$/iu));
 need(all,"ALL_MENU_ITEM");
 await click(all,"MARK_ALL");
 // A provider-enforced numeric selection limit is recorded as a
 // partial source, never as complete regional coverage. No second order
 // or attempt to circumvent a real account limit is made.
 const selected=await sameSnapshot(p,observed,s=>{
   const n=directSelectedCount(s);
   return Number.isSafeInteger(n)&&n>1&&n<=observed.count;
 },20000);
 need(selected&&await menuList(p).count()===0,"ALL_SELECTION_NOT_CONFIRMED");
 return selected;
}
async function excelAction(p){
 const menu=await unique(menuList(p));
 if(!menu)return null;
 // Documented Excel format or the account's normal Excel template.
 // No custom template creation, PDF, or unrelated menu option.
 const standard=await menuItem(menu,/^Excel$/u);
 if(standard)return standard;
 return null;
}
// Keep timeout, multiple browser downloads and a failed transfer
// distinguishable. Never print a URL, a filename or the raw error.
export async function checkRegionalTransfer(file,extra){
 need(file,"DOWNLOAD_TIMEOUT");
 need(extra()===0,"DOWNLOAD_MULTIPLE");
 let error;
 try{error=await file.failure();}catch{need(false,"DOWNLOAD_STATE_UNKNOWN");}
 need(extra()===0,"DOWNLOAD_MULTIPLE");
 if(error!==null){
   if(/cancel(?:led|ed)/iu.test(String(error)))need(false,"DOWNLOAD_CANCELLED");
   if(/disk full|no space|insufficient space/iu.test(String(error)))need(false,"DOWNLOAD_DISK");
   need(false,"DOWNLOAD_TRANSFER_FAILED");
 }
}
export async function prepareDirectRegionalBatch(p,{observed,maxRows=SABY_REGION_DEFAULT_ROWS,emit=null,confirmCount=null}={}){
 need(isCatalogRoute(p)&&observed?.observed===true&&observed.scope==="all"&&observed.category===null&&
   regionChips(observed,observed.statusChip??"")?.length===1&&Number.isSafeInteger(observed.count)&&observed.count>0,"REGION_FILTER");
 need(Number.isSafeInteger(maxRows)&&maxRows>0&&maxRows<=SABY_REGION_LOCAL_MAX_ROWS,"LOCAL_LIMIT");
 checkSabyListExportSize(observed.count,emit);
 let previous="";
 // The national count may outlive the region chip. Require an unmarked
 // grid in this document. Only the pre-mark phase may rebind a count.
 const ready=await waitCatalogState(p,s=>sameScope(s,observed)&&unmarked(s)&&
   Number.isSafeInteger(s.matchedCount)&&s.matchedCount>0&&
   (!observed.nationalCount||s.matchedCount<observed.nationalCount),15000,s=>{
   const info={stage:"selection_state",expected_count:observed.count,visible:!!s,settled:s?.settled,
     search_empty:s?.searchEmpty,matched:s?.matchedCount,selected:s?.selectedCount,counter:directSelectedCount(s),
     filter_count:s?.chips.length,digest_matches:!!s&&catalogFilterDigest(s.chips)===observed.filterDigest,
     same_document:!!s&&s.documentStamp===observed.documentStamp,
     unmarked:!!s&&unmarked(s),region_matches:!!s&&sameScope(s,observed)};
   const key=JSON.stringify(info);
   if(previous!==key)emit?.(info);
   previous=key;
 });
 need(ready,"REGION_NOT_READY");
 if(ready.matchedCount!==observed.count){
   checkSabyListExportSize(ready.matchedCount,emit);
   need(typeof confirmCount==="function"&&Number.isFinite(observed.documentStamp)&&
     ready.matchedCount<=maxRows,"UNCONFIRMED_COUNT_CHANGE");
   const next={...observed,count:ready.matchedCount};
   need(await sameSnapshot(p,next,unmarked,6000),"UNCONFIRMED_COUNT_CHANGE");
   need(confirmCount(next.count)===true,"COUNT_CHANGE_REFUSED");
   emit?.({stage:"count_confirmed_before_mark",previous_count:observed.count,matched:next.count});
   observed=next;
 }
 const marked=await chooseAll(p,observed,emit),count=directSelectedCount(marked);
 emit?.({stage:"regional_selection",matched:observed.count,selected:count,local_limit:maxRows,partial:count!==observed.count});
 need(Number.isSafeInteger(count)&&count<=maxRows,"LOCAL_ROW_LIMIT");
 checkSabyListExportSize(count,emit);
 const batch={region:observed.region,scope:"all",filterDigest:observed.filterDigest,count,
   regional:true,matchedCount:observed.count};
 const proof=async()=>sameSnapshot(p,observed,s=>directSelectedCount(s)===count);
 const exportButton=async()=>{
   const control=await operation(p,q.export);
   return control&&norm(await control.getAttribute("title"))==="Выгрузить"?control:null;
 };
 need(await until(exportButton),"EXPORT_CONTROL");
 return {batch,adapter:{
   async select(b){need(b===batch&&await proof(),"SELECTION_CHANGED");},
   async attest(b){need(b===batch&&await proof(),"SELECTION_CHANGED");
     return {region:batch.region,scope:batch.scope,filterDigest:batch.filterDigest,
       matchedCount:observed.count,selectedCount:count,settled:true,exactFilters:true,allSelected:true};},
   async exportSelected(b){
     need(b===batch&&await proof(),"SELECTION_CHANGED");
     const button=await exportButton();need(button,"EXPORT_CONTROL");
     let downloaded=null,extra=0;
     const started=Date.now();
     const listener=d=>{
       if(downloaded)extra++;else downloaded=d;
       emit?.({stage:"excel_browser_event",downloads:1+extra,elapsed_ms:Date.now()-started});
     };
     p.on("download",listener);
     try{
       // A durable account reservation has already been written by the
       // acquisition layer. Never resend a potentially executed order.
       await click(button,"EXPORT");
       const next=await until(async()=>downloaded?{download:true}:
         (await excelAction(p))?{excel:true}:null,15000);
       await menuCaptions(p,"export_menu",emit);
       await inspectCatalogSurfaces(p,"direct_export_menu",emit);
       need(next,"EXCEL_TEMPLATE");
       if(!downloaded){
         need(await proof(),"EXPORT_SELECTION_CHANGED");
         const excel=await excelAction(p);need(excel,"EXCEL_TEMPLATE_CHANGED");
         await click(excel,"EXCEL_TEMPLATE");
       }
       emit?.({stage:"excel_requested",selected:count});
       // The account's actual 11 Dec regional export starts a
       // LongOperations notification, then downloads automatically.
       // There is no separate download button in the observed path.
       // A disappearing notification alone does not certify success.
       let processingSeen=false,nextLog=Date.now()+30000;
       const file=await until(async()=>{
         if(downloaded)return downloaded;
         if(Date.now()>=nextLog){
           emit?.({stage:"excel_wait",processing_seen:processingSeen,elapsed_ms:Date.now()-started});
           nextLog=Date.now()+30000;
         }
         if(!processingSeen){
           // Use exact text rather than constructing CSS with embedded quotes.
           const header=vis(p.locator(".LongOperations-Notifier__header__title").filter({hasText:/^Выгрузка в Excel - "Компании"$/u}));
           if(await header.count()===1){processingSeen=true;emit?.({stage:"excel_processing"});}
         }
         return null;
       },360000);
       await inspectCatalogSurfaces(p,file?"direct_download_observed":"direct_download_unconfirmed",emit);
       await checkRegionalTransfer(file,()=>extra);
       const filename=await file.path();
       need(typeof filename==="string"&&/\.xlsx?$/i.test(file.suggestedFilename()),"DOWNLOAD_FORMAT");
       const stat=await fs.lstat(filename);
       need(extra===0,"DOWNLOAD_MULTIPLE");
       need(stat.isFile()&&stat.size>0&&stat.size<=regionalBytes(count),"DOWNLOAD_SIZE");
       emit?.({stage:"excel_downloaded",bytes:stat.size});
       return count>10000?createReadStream(filename):fs.readFile(filename);
     }finally{p.off("download",listener);}
   }
 }};
}
