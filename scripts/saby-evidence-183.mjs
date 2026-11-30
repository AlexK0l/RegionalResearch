// Diagnostic ONLY. Run as stdin ESM from the pinned isolated 183 checkout.
// Never import the research pipeline, write SQLite, or start OpenAI requests.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {withSabyBrowser,collectSabySections,sabyBrowserSettings,
  shouldUseSabyFleetTree,SabyReview} from "./src/sabyBrowser.js";
import {runSabyContactFirst} from "./src/sabyContactFirst.js";
import {sabyStage12Settings} from "./src/sabyStage12.js";
import {sabyEligibleRows,sabyStoredSectionCoverage,sabyStoredVehicleFleet,
  sabyStoredVehiclePartial,sabyInn,sabyNameMatches,verifiedTrucks} from "./src/sabyEnrichment.js";
import {verifiedSabyVehicleFleet,verifiedSabyVehiclePartial} from "./src/sabyVehicleInventory.js";
import {validSabyFinancialEvidence,scanSabyFinancialDOM,parseSabyFinancialSnapshot} from "./src/sabyFinancials.js";
import {scanSabyMarkupSnapshotDOM,readSabyMarkupSnapshot} from "./src/sabyMarkupSnapshot.js";
import {parseSabyFleetTreeRow} from "./src/sabyFleetTree.js";
import {scanSabyVehicleSummaryDOM} from "./src/sabyVehicleSummary.js";
import {sabyCardRoute} from "./src/sabyCard.js";
import {compareSabyVerifiedFleetDetail} from "./src/sabyFleetRouteContinuity.js";
import {extractSabyPhoneDetails} from "./src/phoneExport.js";
import {isSabyVehicleCategory} from "./src/sabyVehicleInventory.js";
import {sabyVisitStrategy,sabyVehicleCategoryScope,sabyFleetScope} from "./src/sabyVisitPolicy.js";
import {parsePhoneEntries} from "./src/phoneExport.js";
import {companyEmailCell} from "./src/emailContact.js";

const ROOT="/opt/regionalresearch";
const mode=process.env.RR_ACCEPTANCE_MODE;
const dir=process.env.RR_ACCEPTANCE_DIR;
const sections=["direct_buyers","intermediaries","leasing"];
const PRODUCTION="efc5b7c3c8ec4b429d3f014ebcbaac281d4d7ad9";
const CANDIDATE="c7c52d4cf99dba407af55c9fdf952af1d5d57cde";
// No repeat of the large successfully paginated categories.
const targets=Object.freeze({
  "5948040525":"fleet",
  "1646027030":"fleet",
  "1627005779":"fleet",
  "4815007118":"fleet",
  "1657012290":"finance",
  "6906012246":"finance",
  "7826705374":"finance",
  "0275009544":"contacts",
  "1000002634":"identity",
  "1660248360":"identity"
});
const log=(event,data)=>console.log("["+event+"] "+JSON.stringify(data));
const need=(ok,code)=>{if(!ok)throw Error(code);};
const hash=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const number=x=>Number.isSafeInteger(x)&&x>=0?x:null;
const phoneCount=x=>parsePhoneEntries(x).length;
const emailCount=x=>new Set((Array.isArray(x)?x:[]).filter(y=>
  typeof y==="string"&&/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(y)).map(y=>y.toLowerCase())).size;
const intOrNull=x=>typeof x==="string"&&/^\d+$/.test(x)?number(Number(x)):number(x);
const safeErrors=r=>(r?.errors||[]).map(x=>
  typeof x==="string"&&/^(?:contacts|financials|trucks|vehicle_fleet): [a-z_]{1,60}$/.test(x)?
    x:"other_section_error");
function inventory(groups){
  return groups.map(g=>({
    category:g.category,count:g.count,rows:g.vehicles.length,
    years_known:g.vehicles.filter(v=>Number.isInteger(v.year)).length,
    inventory_sha256:hash(g.vehicles.map(v=>[v.model,v.year??null])
      .sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))))
  }));
}
function facts({contacts,financials,trucks,whole,partial}){
  const f=validSabyFinancialEvidence(financials);
  return {
    contact_status:contacts?.status==="collected"?"collected":"missing",
    phones:contacts?.status==="collected"?phoneCount(contacts.phones):0,
    emails:contacts?.status==="collected"?emailCount(contacts.emails):0,
    revenue_rub:f?.revenue_rub??null,revenue_year:f?.revenue_year??null,
    employees:f?.employees??null,
    trucks:trucks?.count??null,
    truck_years_known:trucks?trucks.vehicles.filter(v=>Number.isInteger(v.year)).length:null,
    truck_inventory_sha256:trucks?inventory([{category:"trucks",...trucks}])[0].inventory_sha256:null,
    fleet:whole?.count??null,fleet_groups:whole?inventory(whole.groups):[],
    partial_announced:partial?.announced_count??null,
    partial_categories:partial?.categories??[],
    partial_groups:partial?inventory(partial.groups):[]
  };
}
function stored(row){
  const c=sabyStoredSectionCoverage(row,{transport:true}),s=row.__evidence?.saby;
  const empty={};
  return {
    trusted:c.trusted,
    ...facts(c.trusted?{
      contacts:c.contacts?{status:"collected",phones:s.phones,emails:s.emails}:null,
      financials:s.financials,trucks:c.trucks?verifiedTrucks({trucks:{...s.trucks,status:"verified"}}):null,
      whole:sabyStoredVehicleFleet(row),partial:sabyStoredVehiclePartial(row)
    }:empty),
    crm_phones:phoneCount(row["Телефон"]),
    crm_emails:companyEmailCell(row).split("; ").filter(Boolean).length,
    crm_revenue:intOrNull(row["Выручка последнего подтвержденного года"]),
    crm_employees:intOrNull(row["Численность"]),
    phone_conflicts:c.trusted&&Array.isArray(s.phone_conflicts)?s.phone_conflicts.length:0
  };
}
function freshRecord(r,row){
  const verified=r?.identity?.verified===true&&sabyInn(r.identity.inn)===sabyInn(row["ИНН"])&&
    sabyNameMatches(row["Организация"],r.identity.name);
  return {
    identity_verified:verified,
    ...facts(verified?{
      contacts:r.contacts,financials:r.financials,trucks:verifiedTrucks(r),
      whole:verifiedSabyVehicleFleet(r.vehicle_fleet),
      partial:verifiedSabyVehiclePartial(r.vehicle_fleet_partial)
    }:{}),
    errors:safeErrors(r),timing:Object.fromEntries(Object.entries(r?.timing||{})
      .filter(([k,v])=>/^[a-z0-9_]+$/.test(k)&&(typeof v==="boolean"||
        typeof v==="number"&&Number.isFinite(v)&&v>=0||
        k==="saved_card"&&["hit","miss"].includes(v))))
  };
}
function atomic(name,value){
  const file=path.join(dir,name),tmp=file+".partial";
  fs.writeFileSync(tmp,JSON.stringify(value,null,2)+"\n",{mode:0o600});
  fs.renameSync(tmp,file);
}
function policy(){
  const env=process.env,b=sabyBrowserSettings(env),s=sabyStage12Settings(env);
  const p={profile:fs.realpathSync(b.profileDir),headless:b.headless,enabled:s.enabled,
    strategy:sabyVisitStrategy(env,null),fleet_scope:sabyFleetScope(env,null),
    vehicle_scope:sabyVehicleCategoryScope(env,null),fleet_tree:shouldUseSabyFleetTree(b),
    catalog_history:b.reuseCatalogHistory,markup:b.markupFastPath,
    shared_card:b.sharedCardReadiness,shared_fleet:b.sharedFleetHydration,
    scoped_empty:b.scopedSearchEmpty,configured_max:s.maxCompanies,delay_ms:s.delayMs,
    company_timeout_ms:b.timeoutMs,recycle_every:Number(env.SABY_BROWSER_RECYCLE_EVERY||25),
    circuit_after:s.consecutiveErrors};
  need(p.enabled&&!p.headless&&p.strategy==="full_card_v3"&&
    p.fleet_scope==="all_commercial_v1"&&p.vehicle_scope==="all_vehicle_categories_v1"&&
    p.fleet_tree&&p.markup&&p.shared_card&&p.shared_fleet&&p.catalog_history,
    "UNEXPECTED_PRODUCTION_SABY_POLICY");
  return p;
}
async function liveCheck(){
  const h=await fetch("http://127.0.0.1:10000/health",{signal:AbortSignal.timeout(10000)});
  need(h.ok,"HEALTH_HTTP");
  const health=await h.json(),db=health.checkpoints;
  need(health.ok===true&&db?.backend==="sqlite"&&db.ready===true&&!db.ephemeral_storage&&
    fs.realpathSync(db.path)===ROOT+"/data/checkpoints.sqlite","UNEXPECTED_DATABASE");
  const token=process.env.API_ACCESS_TOKEN;
  need(typeof token==="string"&&token.length>0,"API_AUTH_UNAVAILABLE");
  const q=await fetch("http://127.0.0.1:10000/api/jobs",{
    headers:{Authorization:"Bearer "+token},signal:AbortSignal.timeout(10000)});
  need(q.ok,"QUEUE_HTTP");
  const data=await q.json();
  need(data.queue?.active===0&&data.queue?.pending===0&&Array.isArray(data.jobs)&&
    data.jobs.every(j=>["completed","failed","cancelled","interrupted"].includes(j.state)),
    "QUEUE_NOT_IDLE");
  return {database:fs.realpathSync(db.path),policy:policy()};
}
function newResult(selected){
  const result={direct_buyers:[],intermediaries:[],leasing:[],statistics:[]};
  for(const e of selected){
    need(sections.includes(e.sheet)&&sabyInn(e.inn),"BAD_SAMPLE_ROW");
    // All fresh fields are empty. No historical phone, finance, inventory,
    // route hint or completion evidence can mask a failed new observation.
    result[e.sheet].push({"ИНН":e.inn,"Организация":e.name,
      __final_grade:e.grade,"Основание":e.grade,"Телефон":"",
      "Электронная почта":"","Выручка последнего подтвержденного года":"",
      "Численность":"","Наличие транспорта":""});
  }
  return result;
}

function validatePlan(plan){
  const wanted=Object.keys(targets);
  need(plan.revision===PRODUCTION&&plan.candidate_revision===CANDIDATE&&
    plan.selected.length===wanted.length&&new Set(plan.selected.map(e=>e.inn)).size===wanted.length&&
    plan.selected.every(e=>Object.hasOwn(targets,e.inn)&&sabyInn(e.inn)===e.inn&&
      e.task===targets[e.inn]&&typeof e.name==="string"&&e.name.trim()&&sections.includes(e.sheet)),
    "BAD_EVIDENCE_PLAN");
  return plan;
}

// This function is serialized by Playwright. It reads only the known
// mounted fleet drawer or the single contractor root. No outerHTML,
// page scripts, hidden state, item IDs, VIN, registration or contact values.
function projectEvidence({kind,groupKey,category,expected,badIndex,inn}={}){
  const clean=s=>String(s||"").replace(/\s+/gu," ").trim();
  const safeToken=s=>typeof s==="string"&&/^[a-zA-Z0-9_:-]{1,100}$/.test(s)&&
    !/\d{7,}/.test(s)?s:null;
  const vis=e=>{
    if(!e?.isConnected||!e.getClientRects().length)return false;
    const r=e.getBoundingClientRect(),s=getComputedStyle(e);
    return r.width>0&&r.height>0&&s.display!=="none"&&
      !["hidden","collapse"].includes(s.visibility)&&s.opacity!=="0";
  };
  const labels=new Set(["Ещё","Еще","Свернуть","Показать ещё","Показать еще",
    "Развернуть","Загрузить ещё","Контакты и телефоны","Контакты",
    "Контакты связанных компаний","Телефоны","Электронная почта","Сайты",
    "Автопарк","Автопарк компании"]);
  const structure=e=>{
    if(!e)return null;
    const r=e.getBoundingClientRect(),title=clean(e.getAttribute("title"));
    return {tag:e.tagName?.toLowerCase(),qa:safeToken(e.getAttribute("data-qa")),
      role:safeToken(e.getAttribute("role")),
      classes:[...e.classList].map(safeToken).filter(Boolean).slice(0,16),
      visible:vis(e),box:[r.x,r.y,r.width,r.height].map(Math.round),
      title:labels.has(title)?title:null,
      text:labels.has(clean(e.textContent))?clean(e.textContent):null};
  };
  const ancestors=(e,stop,limit=7)=>{
    const a=[];
    for(let n=e;n&&a.length<limit;n=n.parentElement){
      a.push(structure(n));if(n===stop)break;
    }
    return a;
  };
  const scrolls=e=>{
    const a=[];
    for(let n=e;n&&a.length<6;n=n.parentElement){
      if(n.scrollHeight-n.clientHeight>2)a.push({node:structure(n),
        top:Math.round(n.scrollTop),height:n.clientHeight,max:n.scrollHeight-n.clientHeight});
    }
    return a;
  };
  const leafModels=s=>/^(?:[a-zа-яё]{1,2}|\d{1,6})$/iu.test(s)?s:null;
  if(kind==="fleet"){
    if(!/^-\d{1,9}$/.test(groupKey||"")||!Number.isSafeInteger(expected))return {status:"bad_group"};
    const panels=[...document.querySelectorAll(
      '[templateforlog="ContractorCard/Cards/transportCard:All"] .controls-StackTemplate-content'
    )].filter(e=>vis(e)&&[...e.querySelectorAll(".controls-StackTemplate__caption [title]")]
      .some(h=>h.getAttribute("title")==="Автопарк"));
    if(panels.length!==1)return {status:"panel_not_unique",panels:panels.length};
    const panel=panels[0],lists=panel.querySelectorAll(".controls-ListViewV");
    if(lists.length!==1)return {status:"list_not_unique",lists:lists.length};
    const list=lists[0],heads=[...list.querySelectorAll(
      '[data-qa="item"][item-key="'+groupKey+'"]:not([item-parent-key])'
    )].filter(e=>clean(e.querySelector(".controls-fontsize-2xl")?.textContent)===category&&
      clean(e.querySelector(".controls-DecoratorNumber")?.textContent).replace(/\s/g,"")===String(expected));
    if(heads.length!==1)return {status:"category_not_unique",headers:heads.length};
    const footerKey="node-footer-"+groupKey;
    const footers=[...list.querySelectorAll('[data-qa="item"][item-key="'+footerKey+'"]')];
    const rows=[...list.querySelectorAll('[data-qa="item"][item-parent-key="'+groupKey+'"][item-key]')];
    const footer=footers.length===1?footers[0]:null;
    const controls=[...heads[0].querySelectorAll('[data-qa="item-expander"]')].map(structure);
    const out={status:"observed",category,expected,rows:rows.length,header:structure(heads[0]),
      expanders:controls,footer_count:footers.length,footer:structure(footer),
      footer_children:footer?[...footer.querySelectorAll("*")].slice(0,28).map(structure):[],
      footer_parents:footer?ancestors(footer,list):[],
      scrolls:scrolls(footer||list)};
    if(Number.isSafeInteger(badIndex)&&badIndex>=0&&badIndex<rows.length){
      const row=rows[badIndex],content=row.querySelector(".controls-margin_left-2xs.controls-padding_left-3xl"),
        first=content?.querySelector(":scope > div:first-child"),value=clean(first?.textContent);
      out.rejected_row={index:badIndex,label:leafModels(value),label_length:value.length,
        node:structure(row),content:structure(content),model_node:structure(first),
        model_children:first?[...first.children].slice(0,8).map(structure):[],
        sibling_structure:content?[...content.children].slice(0,8).map(structure):[]};
    }
    return out;
  }
  const roots=[...document.querySelectorAll('[data-qa="contractorCard-dialog-Stack"]')];
  if(roots.length!==1||!roots[0].isConnected)return {status:"owner_root_not_unique",roots:roots.length};
  const root=roots[0];
  if(kind==="identity"){
    const rows=[...root.querySelectorAll('[data-qa="ContractorCard-About-ИНН"]')].filter(vis);
    if(rows.length!==1)return {status:"own_inn_not_unique",rows:rows.length};
    const row=rows[0],names=[...root.querySelectorAll('[data-qa="headersNew-Content"] h1')].filter(vis);
    const own=row.querySelectorAll(".contractor-Dialog_INNKPP-pointer"),
      labels=row.querySelectorAll(".contractor-Dialog_About-publicINN_label");
    const exact=own.length===1&&labels.length===1&&clean(labels[0].textContent)==="ИНН"&&
      clean(own[0].textContent)===inn;
    return {status:exact?"exact_own_inn":"own_inn_unverified",titles:exact?
      names.slice(0,4).map(n=>clean(n.innerText)).filter(s=>s.length>=3&&s.length<=180):[],
      title_count:names.length};
  }
  if(kind==="fleet_summary"){
    const heads=[...root.querySelectorAll('[data-qa="contractorCard-transport__header"]')];
    const widgets=[...root.querySelectorAll('[data-qa="contractorCard-transport"]')];
    return {status:"observed",headers:heads.slice(0,6).map(e=>({
      node:structure(e),parents:ancestors(e,root,5),
      children:[...e.querySelectorAll("*")].slice(0,12).map(structure)})),
      widget_count:widgets.length,visible_headers:heads.filter(vis).length};
  }
  if(kind!=="finance")return {status:"bad_kind"};
  const money=s=>/^(?:[+]?\d[\d ]*(?:[.,]\d+)?\s*(?:млрд|млн|тыс)?\s*(?:₽|руб(?:лей|ля|\.?)?)?|[-—–])$/iu.test(s)&&
    s.length<=60?s:null;
  const units=s=>s.length<=100&&/^(?:[\d\s.,₽()/-]|руб(?:лей|ля|\.?)?|млрд|млн|тыс|выручка|показатель|год|код|строка)*$/iu.test(s)?s:null;
  const finance=[...root.querySelectorAll('[data-qa="analytics-finanalysis"]')].filter(vis);
  const reports=[...new Set(finance.flatMap(n=>[
    n.closest(".analytics-FinAnalysis__margin"),n.querySelector(".analytics-FinAnalysis__margin"),
    n.parentElement?.querySelector(".analytics-FinAnalysis__margin"),
    n.querySelector('[data-qa="row"]')?n:null
  ].filter(Boolean)))].slice(0,4);
  const info=reports.map(report=>{
    const headers=[...report.querySelectorAll(".analytics-FinAnalysis__stickerHeader_right")].filter(vis);
    const leaves=headers.filter(e=>!headers.some(other=>other!==e&&e.contains(other)));
    const rows=[...report.querySelectorAll('[data-qa="row"]')].filter(e=>e.isConnected);
    const selected=[];
    for(const row of rows){
      const cells=[...row.querySelectorAll('[data-qa="cell"]')].filter(e=>vis(e)&&
        e.closest('[data-qa="row"]')===row);
      const descriptors=cells.slice(0,3).map(e=>clean(e.textContent)).join(" ");
      if(!/^(?:От\s+основной\s+деятельности|Выручка)(?:\s|$)/iu.test(descriptors)&&
         !/(?:^|\D)2110(?!\d)/u.test(descriptors))continue;
      if(selected.length>=6)break;
      selected.push({node:structure(row),ancestors:ancestors(row,report),
        cell_count:cells.length,cells:cells.slice(0,80).map((cell,i)=>{
          const value=clean(cell.textContent),title=clean(cell.getAttribute("title"));
          const label=/^(?:От\s+основной\s+деятельности|Выручка|2110)$/iu.test(value)?value:null;
          return {index:i,node:structure(cell),value:label||money(value),
            title_money:money(title)};
        })});
    }
    return {node:structure(report),header_count:headers.length,leaf_count:leaves.length,
      headers:leaves.slice(0,80).map(e=>({node:structure(e),
        years:[...clean(e.textContent).matchAll(/(?<!\d)(?:19|20)\d{2}(?!\d)/g)].map(m=>m[0]).slice(0,30),
        ancestors:ancestors(e,report,5)})),
      scales:[...report.querySelectorAll(".analytics-FinAnalysis__stickerHeader_left")]
        .filter(vis).slice(0,8).map(e=>({node:structure(e),text:units(clean(e.textContent))})),
      rows:rows.length,revenue_rows:selected};
  });
  return {status:"observed",finance_nodes:finance.length,reports:info,
    finance_items:root.querySelectorAll('[data-qa="item"][item-key="finance"]').length,
    scrollers:[...root.querySelectorAll('[data-qa="controls-Scroll__content"]')].slice(0,12)
      .map(e=>({node:structure(e),top:Math.round(e.scrollTop),max:Math.max(0,e.scrollHeight-e.clientHeight)}))};
}

function sameDetail(anchor,current){
  return Boolean(anchor)&&sabyCardRoute(anchor)==="detail"&&
    compareSabyVerifiedFleetDetail(anchor,current).ok;
}

// Observe the actual reads of the existing collector, returning the same
// result object unchanged. Keep the real Playwright Page (and WeakMap
// identity) intact. Never intercept response/network data or write CRM.
function instrument(page,entry,emit){
  const descriptor=Object.getOwnPropertyDescriptor(page,"evaluate");
  const original=page.evaluate.bind(page);
  let anchor=null,financeCount=0;
  const seen=new Set(),fleetCounts=new Map();
  const capture=async (event,params)=>{
    if(!sameDetail(anchor,page.url()))return;
    const before=page.url();
    let data;
    try{data=await original(projectEvidence,params);}
    catch{data={status:"projection_failed"};}
    if(before!==page.url()||!sameDetail(anchor,page.url()))return;
    emit(event,{inn:entry.inn,...data});
  };
  const observe=async(fn,arg,value,before)=>{
    const after=page.url();
    if(fn===scanSabyMarkupSnapshotDOM&&arg?.inn===entry.inn&&value?.status==="observed"&&
      before===after&&sabyCardRoute(after)==="detail"){
      anchor=after;
    }
    if(!sameDetail(anchor,after))return;
    if(entry.task==="finance"){
      const f=fn===scanSabyFinancialDOM?value:
        fn===scanSabyMarkupSnapshotDOM?value?.financial:null;
      if(f&&Array.isArray(f.years)&&Array.isArray(f.revenueRows)){
        const key=hash([f.years,f.revenueRows,f.reportScale,f.financeHeadings,f.employeeTexts]);
        if(!seen.has(key)&&financeCount<5){
          seen.add(key);financeCount++;
          const banner=String(f.banner||"").replace(/\s+/gu," ").trim();
          const safeBanner=banner.length<=60&&/^(?:Выручка\s*:\s*)?[+]?\d[\d ]*(?:[.,]\d+)?\s*(?:млрд|млн|тыс)?\s*(?:₽|руб(?:лей|ля|\.?)?)?$/iu.test(banner)?banner:null;
          emit("EVIDENCE_FINANCE_RESULT",{inn:entry.inn,years:f.years.length,
            year_values:f.years.slice(0,80).filter(y=>/^(?:19|20)\d{2}$/.test(String(y))),
            rows:f.revenueRows.length,value_counts:f.revenueRows.slice(0,8).map(x=>Array.isArray(x)?x.length:null),
            banner:safeBanner,heading:f.financeHeadings,
            report:!!f.reportFound,parsed:parseSabyFinancialSnapshot(f)});
          await capture("EVIDENCE_FINANCE_DOM",{kind:"finance"});
        }
      }
    }
    if(entry.task==="fleet"&&fn===scanSabyVehicleSummaryDOM&&
      value?.status==="observed"&&!seen.has("summary")){
      seen.add("summary");
      await capture("EVIDENCE_FLEET_SUMMARY_DOM",{kind:"fleet_summary"});
    }
    if(entry.task==="fleet"&&value?.status==="observed"&&
      /^-\d{1,9}$/.test(value.groupKey||"")&&isSabyVehicleCategory(value.category)&&
      Number.isSafeInteger(value.expected)&&Array.isArray(value.rows)&&
      arg?.category===value.category){
      const bad=value.rows.findIndex(row=>!parseSabyFleetTreeRow(row));
      const issue=bad>=0?"invalid_model":value.rows.length>0&&
        value.rows.length<value.expected&&!value.hasMore?"footer_missing":null;
      if(!issue)return;
      const key=value.category+":"+issue+":"+value.rows.length+":"+bad+":"+value.footerState;
      const n=fleetCounts.get(value.category)||0;
      if(seen.has(key)||n>=3)return;
      seen.add(key);fleetCounts.set(value.category,n+1);
      emit("EVIDENCE_FLEET_REASON",{inn:entry.inn,category:value.category,expected:value.expected,
        rows:value.rows.length,issue,footer_state:value.footerState??null,bad_index:bad>=0?bad:null});
      await capture("EVIDENCE_FLEET_DOM",{kind:"fleet",groupKey:value.groupKey,
        category:value.category,expected:value.expected,badIndex:bad});
    }
  };
  Object.defineProperty(page,"evaluate",{configurable:true,writable:true,value:async function(fn,...args){
    const before=page.url(),value=await original(fn,...args);
    try{await observe(fn,args[0],value,before);}catch{/* Diagnostics cannot change the collector's result. */}
    return value;
  }});
  return {anchor:()=>anchor,restore:()=>{
    if(descriptor)Object.defineProperty(page,"evaluate",descriptor);
    else delete page.evaluate;
  }};
}

async function probeMore(page,row,r,anchor,emit){
  const inn=sabyInn(row["ИНН"]),name=row["Организация"];
  const tell=(status,extra={})=>emit("EVIDENCE_CONTACTS_MORE",{inn,status,...extra});
  const same=()=>sameDetail(anchor,page.url());
  if(!same()||r.identity?.verified!==true||sabyInn(r.identity.inn)!==inn||
     !sabyNameMatches(name,r.identity.name))return tell("owner_unverified");
  const snapshot=await readSabyMarkupSnapshot(page,{row,identity:r.identity,originalUrl:anchor,
    sections:{contacts:true},allVehicles:false});
  if(!snapshot?.moreContacts||!same())return tell("own_more_unavailable");
  const target=page.locator('[data-qa="contractorCard-dialog-Stack"] .contractorDialog-Contacts__Block-mainContacts')
    .filter({visible:true,has:page.getByText("Контакты",{exact:true})})
    .locator('[data-qa="ContractorCard-Contacts__more"]').filter({visible:true});
  const title=page.getByText("Контакты и телефоны",{exact:true}).filter({visible:true});
  if(await target.count()!==1||await title.count()!==0||!same())return tell("target_or_overlay_not_unique");
  // Only one user-visible, source-proven contact disclosure. No links,
  // related-company clicks, CRM mutation or guessed owner associations.
  try{
    await target.click({timeout:3000});
    for(let i=0;i<8;i++){
      if(!same())throw Error("CONTACT_PROBE_ROUTE_CHANGED");
      const n=await title.count();
      if(n===1){
        const panel=await title.evaluate(el=>{
          const p=el.closest(".controls-StackTemplate-content")||el.closest('[role="dialog"]');
          if(!p)return {status:"overlay_scope_unrecognized"};
          const clean=s=>String(s||"").replace(/\s+/gu," ").trim();
          const t=String(p.innerText||"");
          if(t.length>20000)return {status:"overlay_too_large"};
          const headings=[...p.querySelectorAll('[title],[data-qa="ContractorCard_Person"],h1,h2,h3,h4')]
            .map(e=>clean(e.textContent)).filter(s=>["Контакты и телефоны","Контакты",
              "Контакты связанных компаний","Телефоны","Электронная почта","Сайты"].includes(s));
          return {status:"overlay_observed",text:t,headings:[...new Set(headings)],
            tel_links:p.querySelectorAll('a[href^="tel:"]').length,
            mail_links:p.querySelectorAll('a[href^="mailto:"]').length,
            related_heading:/Контакты связанных компаний/i.test(t),
            qa:p.getAttribute("data-qa")};
        },undefined,{timeout:2000});
        if(!same())throw Error("CONTACT_PROBE_ROUTE_CHANGED");
        const {text:t,...safe}=panel;
        if(typeof t==="string"){
          safe.total_phone_candidates=extractSabyPhoneDetails(t).length;
          safe.total_email_candidates=new Set((t.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)||[])
            .map(x=>x.toLowerCase())).size;
          safe.base_phone_count=phoneCount(r.contacts?.phones);
          safe.base_email_count=emailCount(r.contacts?.emails);
        }
        // Counts only, never raw numbers/emails or claim of ownership.
        delete safe.qa;
        tell(safe.status,safe);break;
      }
      if(n>1){tell("overlay_title_ambiguous",{count:n});break;}
      if(i===7)tell("overlay_title_missing");
      else await page.waitForTimeout(350);
    }
  }finally{
    // Do not recover with guessed coordinates. Abort the session if the
    // observed disclosure cannot be safely closed by Escape.
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    need(same()&&await title.count()===0,"CONTACT_PROBE_NOT_RESTORED");
  }
}

async function execute(){
  const plan=validatePlan(JSON.parse(fs.readFileSync(path.join(dir,"plan.json"),"utf8")));
  const p=policy();
  need(p.profile!==plan.policy.profile&&p.profile===fs.realpathSync(path.join(dir,"profile")),
    "PROFILE_NOT_ISOLATED");
  for(const key of Object.keys(plan.policy))if(key!=="profile")need(p[key]===plan.policy[key],"PRODUCTION_POLICY_CHANGED");
  const rows=newResult(plan.selected),events=[],visits=[];
  const emit=(event,data)=>{
    log(event,data);events.push({event,...data});
  };
  const persist=()=>atomic("checkpoint.json",{visits,events,candidate_revision:CANDIDATE});
  const byInn=new Map(sections.flatMap(s=>rows[s]).map(r=>[sabyInn(r["ИНН"]),r]));
  let aborted=false;
  await withSabyBrowser(async({page,settings})=>{
    for(const entry of plan.selected){
      const row=byInn.get(entry.inn),task=entry.task;
      const wanted={contacts:task==="contacts"||task==="identity",financials:task==="finance",
        trucks:task==="fleet",optimized:true,combinedDetails:true,fullCard:true,
        ...(task==="fleet"?{allVehicleCategories:true}:{})};
      const start=performance.now();
      emit("EVIDENCE_VISIT_BEGIN",{inn:entry.inn,task,sections:wanted});
      const observer=instrument(page,entry,emit);
      let result,error;
      try{result=await collectSabySections(page,row,settings,wanted);}
      catch(e){error=e;}
      finally{observer.restore();}
      if(error){
        const code=error instanceof SabyReview?error.code:"unexpected_error";
        const item={inn:entry.inn,task,elapsed_ms:Math.round(performance.now()-start),
          identity_verified:false,error_code:code,scope:error instanceof SabyReview?error.scope:"systemic"};
        visits.push(item);emit("EVIDENCE_VISIT",item);
        if(task==="identity"&&sabyCardRoute(page.url())==="detail"){
          const before=page.url();
          let proof;
          try{proof=await page.evaluate(projectEvidence,{kind:"identity",inn:entry.inn});}catch{}
          if(proof&&page.url()===before)emit("EVIDENCE_IDENTITY_DOM",{inn:entry.inn,...proof});
        }
        persist();
        if(item.scope==="systemic"){aborted=true;break;}
      }else{
        const item={inn:entry.inn,task,elapsed_ms:Math.round(performance.now()-start),
          ...freshRecord(result,row)};
        visits.push(item);emit("EVIDENCE_VISIT",item);
        if(task==="contacts"&&item.identity_verified){
          try{await probeMore(page,row,result,observer.anchor(),emit);}
          catch(e){
            const code=String(e?.message||"");
            emit("EVIDENCE_CONTACTS_PROBE_STOP",{inn:entry.inn,
              code:/^[A-Z_]{1,80}$/.test(code)?code:"PROBE_FAILED"});
            aborted=true;persist();break;
          }
        }
        persist();
      }
      if(typeof global.gc==="function")global.gc();
      await new Promise(resolve=>setTimeout(resolve,1500));
    }
  },{env:{...process.env,SABY_MAX_COMPANIES:String(plan.selected.length)}});
  const stats={companies:plan.selected.length,visited:visits.length,
    identities:visits.filter(v=>v.identity_verified).length,
    fleet_projections:events.filter(e=>e.event==="EVIDENCE_FLEET_DOM").length,
    finance_projections:events.filter(e=>e.event==="EVIDENCE_FINANCE_DOM").length,
    contact_probes:events.filter(e=>e.event==="EVIDENCE_CONTACTS_MORE").length,
    identity_projections:events.filter(e=>e.event==="EVIDENCE_IDENTITY_DOM").length,
    aborted,openai_requests:0};
  atomic("report.json",{stats,visits,events,candidate_revision:CANDIDATE});
  log("EVIDENCE_SUMMARY",stats);
  if(aborted||visits.length!==plan.selected.length)process.exitCode=2;
}

async function selftest(){
  const sample=[0,1].map(i=>({inn:String(7700000001+i),name:"Test Company "+i,grade:"A",
    sheet:"direct_buyers",region:"fixture",baseline:null,cohort:"fixture"}));
  const result=newResult(sample);
  const env={SABY_STAGE12_ENABLED:"true",SABY_MAX_COMPANIES:"2",
    SABY_ALL_COMPANY_FLEETS_ENABLED:"true",SABY_ALL_VEHICLE_CATEGORIES_ENABLED:"true",
    SABY_FULL_CARD_PASS_ENABLED:"true",SABY_DELAY_MS:"250",SABY_ADAPTIVE_DELAY_ENABLED:"false"};
  const masks=[];
  const out=await runSabyContactFirst({
    result,env,sessionRunner:async task=>task({page:{},settings:{}}),
    collectSections:async(_page,row,_settings,wanted)=>{
      masks.push(wanted);
      const vehicles=[{model:"КАМАЗ 5490",year:2020}];
      return {identity:{verified:true,inn:row["ИНН"],name:row["Организация"]},
        source_url:"https://profile.saby.ru/page/contractor-info?id=00000000-0000-0000-0000-000000000001",
        collected_at:new Date().toISOString(),errors:[],
        contacts:{status:"collected",phones:[row["ИНН"]===sample[0].inn?"79001234561":"79001234562"],
          emails:["fixture@example.org"]},
        financials:{status:"collected",revenue_rub:123000,revenue_year:2025,employees:5},
        trucks:{status:"verified",count:1,vehicles},
        vehicle_fleet:{status:"verified",count:1,groups:[{category:"Грузовые",count:1,vehicles}]},
        full_detail_attempts:{trucks:true,financials:true}};
    }
  });
  need(out.stats.fullSweepCompleted&&out.stats.totalAttempts===2&&masks.length===2&&
    masks.every(x=>x.contacts&&x.financials&&x.trucks&&x.fullCard&&x.allVehicleCategories),
    "OFFLINE_STAGE_CONTRACT_FAILED");
  for(const r of result.direct_buyers){
    const s=stored(r);
    need(s.trusted&&s.phones===1&&s.emails===1&&s.revenue_rub===123000&&s.employees===5&&
      s.trucks===1&&s.fleet===1,"OFFLINE_APPLY_CONTRACT_FAILED");
  }
  // Verify the exact instrumented method can be restored on a synthetic
  // page without calling an actual browser or changing return objects.
  const a="https://profile.saby.ru/page/contractor-info?id=00000000-0000-0000-0000-000000000001";
  const fake={url:()=>a,evaluate:async()=>({status:"observed",sentinel:true})};
  const old=fake.evaluate;
  const o=instrument(fake,{inn:"7700000001",task:"identity"},()=>{});
  const answer=await fake.evaluate(scanSabyMarkupSnapshotDOM,{inn:"7700000001"});
  need(answer.sentinel&&o.anchor()===a,"EVIDENCE_OBSERVER_CONTRACT_FAILED");
  o.restore();need(fake.evaluate===old,"EVIDENCE_OBSERVER_RESTORE_FAILED");
  log("ACCEPTANCE_SELFTEST_OK",{stage_attempts:2,observer_restored:true});
}
try{
  if(mode==="selftest")await selftest();
  else if(mode==="plan_check"){
    const plan=validatePlan(JSON.parse(fs.readFileSync(path.join(dir,"plan.json"),"utf8")));
    const p=policy();
    for(const key of Object.keys(plan.policy))need(p[key]===plan.policy[key],"PRODUCTION_POLICY_CHANGED");
    log("EVIDENCE_PLAN_OK",{companies:plan.selected.length,candidate:CANDIDATE,
      tasks:plan.selected.map(e=>({inn:e.inn,task:e.task}))});
  }
  else if(mode==="check")log("ACCEPTANCE_QUEUE_IDLE",await liveCheck());
  else if(mode==="run")await execute();
  else throw Error("BAD_ACCEPTANCE_MODE");
}catch(error){
  // Report only a fixed safe code; raw browser exceptions may contain private URLs.
  const message=String(error?.message||"");
  console.error("[ACCEPTANCE_ERROR] "+(/^[A-Z0-9_]+$/.test(message)?message:"UNEXPECTED_ERROR"));
  process.exitCode=1;
}
