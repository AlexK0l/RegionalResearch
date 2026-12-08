#!/usr/bin/env node
// One bounded catalog observation using an isolated, ordinarily authorized
// browser. No export, company-card access, account settings, DB writes,
// favorites, raw HTML, screenshots, credentials or contact data in output.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {withSabyBrowser} from "../src/sabyBrowser.js";
import {sabyProfileSessionReady} from "../src/sabyAuth.js";
import {SABY_CATALOG_URL} from "../src/sabyCatalogNavigation.js";

const region=process.argv.find(x=>x.startsWith("--region="))?.slice(9)||"";
const need=(ok,c)=>{if(!ok)throw Error("SABY_CATALOG_PROBE_"+c);};
const regionLabel=process.argv.find(x=>x.startsWith("--region-label="))?.slice(15)||region;
// Exact visible labels recovered from the operator screenshots (archive 30,
// pages 152 and 155). This is NOT a DOM selector attestation.
const filterLabels=["Фильтр","ФИЛЬТР","Расширенный фильтр","Расширенный поиск"];
const selectLabels=["Отметить","Отметить записи","Выбрать","Массовые операции","Режим отметок"];
const labels=[...filterLabels,...selectLabels,region,regionLabel,"Все","Компании","Регион","Регионы",
  "Введите область или город","Введите наименование или ОКВЭД","Категория",
  "Легковые","Грузовые","Коммерческие","Автобусы","Спецтехника",
  "Все контрагенты","Статус компании","Дата регистрации","Телефон / E-mail / Сайт",
  "Отображение колонок","Закрыть","Отметить все записи","Выбрать все записи",
  "Местоположение","Субъект РФ","Адрес","Город","Район","Вид деятельности","ОКВЭД",
  "Категории","Автопарк","Автопарк компании","Транспорт","Выручка","Статус",
  "Найти","Сбросить","Применить","Только действующие","Отметить все","Выбрать все",
  "Выгрузить","Excel","PDF","+ Новый шаблон","Распечатать","Все поля","Поиск"];
const exactRoute=page=>{try{const u=new URL(page.url());return u.origin==="https://profile.saby.ru"&&u.pathname==="/page/company-list-prof"&&!u.username&&!u.password;}catch{return false;}};
async function snapshot(page,stage){
  need(exactRoute(page),"ROUTE");
  const data=await page.evaluate(({labels})=>{
    const allowed=new Set(labels),normalize=v=>String(v||"").replace(/\s+/gu," ").trim();
    const safe=v=>typeof v==="string"&&/^[A-Za-z][A-Za-z0-9_.:/-]{1,120}$/.test(v)&&
      !/[a-f0-9]{16,}|\d{6,}|token|password|cookie|secret|session/i.test(v);
    const label=v=>{const s=normalize(v);return allowed.has(s)?s:null;};
    const visible=el=>{
      const r=el.getBoundingClientRect(),s=getComputedStyle(el);
      return r.width>0&&r.height>0&&r.bottom>0&&r.right>0&&
        r.top<innerHeight&&r.left<innerWidth&&s.display!=="none"&&s.visibility!=="hidden";
    };
    const shape=el=>{
      const r=el.getBoundingClientRect(),o={tag:el.tagName.toLowerCase(),
        x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)};
      for(const k of ["data-qa","data-name","role","type","templateforlog"]){
        const v=el.getAttribute(k);if(safe(v))o[k]=v;
      }
      for(const k of ["aria-label","title","placeholder"]){
        const v=label(el.getAttribute(k));if(v)o[k]=v;
      }
      const text=el.childElementCount<=4?label(el.innerText):null;if(text)o.label=text;
      o.classes=[...el.classList].filter(x=>safe(x)&&/^(?:controls|icon|contractor|Contractor|ws|partner|Partner)-/i.test(x)).slice(0,12);
      if(el.hasAttribute("disabled")||el.getAttribute("aria-disabled")==="true")o.disabled=true;
      if(el instanceof HTMLInputElement){
        if(el.type==="checkbox")o.checked=el.checked;
        if(label(el.value))o.value=label(el.value);
      }
      for(const k of ["aria-checked","aria-selected","aria-pressed"]){
        const v=el.getAttribute(k);if(["true","false","mixed"].includes(v))o[k]=v;
      }
      return o;
    };
    const candidates=[...document.querySelectorAll("button,input,[role=button],[role=checkbox],[role=combobox],[title],[aria-label],[data-qa],[data-name],[templateforlog],[class*='icon-']")];
    const controls=[];
    for(const el of candidates.slice(0,18000)){
      if(!visible(el))continue;
      const s=shape(el),r=el.getBoundingClientRect();
      if(!(s.label||s.title||s["aria-label"]||s.placeholder||r.top<210||r.right>innerWidth-220||
        /filter|region|select|mark|check|export|unload|download|print|toolbar|popup/i.test([s["data-qa"],s["data-name"],s.templateforlog,...s.classes].join(" "))))continue;
      if(r.width>innerWidth*.98&&r.height>innerHeight*.9)continue;
      const parent=el.parentElement;
      const parentShape=parent&&visible(parent)?shape(parent):null;
      controls.push({...s,parent:parentShape});
      if(controls.length>=350)break;
    }
    const counts=[];
    for(const m of String(document.body?.innerText||"").slice(0,100000).matchAll(/(Найдено|Отмечено|Выбрано)\s*:?\s*([0-9]+(?:[ \u00a0\u202f][0-9]{3})*)/gu)){
      const n=Number(m[2].replace(/\s/gu,""));if(Number.isSafeInteger(n)&&n>=0)counts.push({label:m[1],count:n});
    }
    const numericLabels=[];
    for(const el of candidates.slice(0,18000)){
      if(!visible(el)||el.childElementCount>2)continue;
      const value=normalize(el.innerText);
      if(/^(?:[0-9]+(?: [0-9]{3})*)(?: (?:компани[яий]|организаци[яий]|запис[ьи]|из [0-9 ]+))?$/iu.test(value)&&
        el.getBoundingClientRect().top<240)numericLabels.push({value,...shape(el)});
      if(numericLabels.length>=25)break;
    }
    return {viewport:[innerWidth,innerHeight],counts:counts.slice(0,10),numericLabels,controls,
      truncated:candidates.length>18000||controls.length>=350};
  },{labels});
  console.log("CATALOG_UI "+JSON.stringify({stage,...data}));
}
// Wasaby toolbar controls can have no text until hovered. Discover only
// visible small controls in the catalog toolbar, not row links. A click
// requires a NEW exact allowed tooltip tied to the unchanged hit target.
async function toolbarTooltip(page,names){
  const candidates=await page.evaluate(()=>{
    const points=new Map();
    const nodes=[...document.querySelectorAll('button,[role="button"],[class*="icon-"],[data-qa],[data-name]')].slice(0,12000);
    for(const el of nodes){
      const r=el.getBoundingClientRect(),s=getComputedStyle(el);
      if(r.width<12||r.height<12||r.width>110||r.height>90||
        r.x<0||r.y<0||r.right>innerWidth||r.bottom>innerHeight||
        (r.top>220&&r.right<innerWidth-190)||s.display==="none"||s.visibility==="hidden")continue;
      if(!(el.matches('button,[role="button"],[class*="icon-"]')||s.cursor==="pointer"))continue;
      const x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2);
      const hit=document.elementFromPoint(x,y);
      if(!hit||!el.contains(hit))continue;
      // The fingerprint is local to the page and never logged.
      const stamp=[hit.tagName,hit.getAttribute("class"),hit.getAttribute("data-qa"),
        hit.getAttribute("data-name"),hit.parentElement?.getAttribute("class")].join("|");
      const marker=[el.getAttribute("class"),el.getAttribute("data-qa"),el.getAttribute("data-name")].join(" ");
      const priority=/filter|mark|select|toolbar/i.test(marker)?0:r.top<180?1:2;
      const key=Math.round(x/8)+":"+Math.round(y/8);
      const prior=points.get(key);
      if(!prior||prior.priority>priority)points.set(key,{x,y,stamp,priority});
    }
    return [...points.values()].sort((a,b)=>a.priority-b.priority||a.y-b.y||b.x-a.x).slice(0,18);
  });
  const tips=()=>page.evaluate(names=>{
    const allowed=new Set(names),out=new Set();
    for(const el of [...document.querySelectorAll('[role="tooltip"],[class*="Tooltip"],[class*="tooltip"],[data-qa*="tooltip"]')].slice(0,1500)){
      const rect=el.getBoundingClientRect(),s=getComputedStyle(el);
      if(rect.width<=0||rect.height<=0||s.visibility==="hidden"||s.display==="none")continue;
      const text=String(el.innerText||"").replace(/\s+/gu," ").trim();
      if(allowed.has(text))out.add(text);
    }
    return [...out];
  },names);
  for(const point of candidates){
    if(!exactRoute(page))return false;
    await page.mouse.move(2,2);
    await page.waitForTimeout(300);
    if((await tips()).length)continue;
    await page.mouse.move(point.x,point.y);
    await page.waitForTimeout(750);
    const found=await tips();
    if(found.length!==1)continue;
    const stable=await page.evaluate(({x,y,stamp})=>{
      const hit=document.elementFromPoint(x,y);
      return !!hit&&[hit.tagName,hit.getAttribute("class"),hit.getAttribute("data-qa"),
        hit.getAttribute("data-name"),hit.parentElement?.getAttribute("class")].join("|")===stamp;
    },point);
    console.log("CATALOG_TOOLTIP "+JSON.stringify({label:found[0],x:point.x,y:point.y,stable}));
    if(!stable||!exactRoute(page))continue;
    await page.mouse.click(point.x,point.y);
    await page.waitForTimeout(1000);
    return true;
  }
  console.log("CATALOG_TOOLTIP_UNRESOLVED "+JSON.stringify({names,examined:candidates.length}));
  return false;
}
async function clickUnique(page,names,{allowText=false,toolbar=false}={}){
  need(exactRoute(page),"ROUTE");
  let found=null;
  for(const name of names){
    let current=page.getByRole("button",{name,exact:true})
      .or(page.locator("[title="+JSON.stringify(name)+"],[aria-label="+JSON.stringify(name)+"]"));
    if(allowText)current=current.or(page.getByText(name,{exact:true}));
    current=current.filter({visible:true});
    found=found?found.or(current):current;
  }
  const count=found?await found.count():0;
  if(count!==1){console.log("CATALOG_CONTROL "+JSON.stringify({names,count,clicked:false}));return count===0&&toolbar?toolbarTooltip(page,names):false;}
  await found.click({timeout:4000});
  await page.waitForTimeout(1000);
  console.log("CATALOG_CONTROL "+JSON.stringify({names,count,clicked:true}));
  return true;
}
async function openFilter(page){
  const field=page.getByPlaceholder("Введите область или город",{exact:true}).filter({visible:true});
  if(await field.count()===1)return field;
  if(!await clickUnique(page,filterLabels,{toolbar:true}))return null;
  await snapshot(page,"filters_open");
  return await field.count()===1?field:null;
}
async function main(){
  need([region,regionLabel].every(x=>x.length>=2&&x.length<=100&&!/[\x00-\x1f]/.test(x)),"REGION");
  need(Boolean(process.env.SABY_LOGIN&&process.env.SABY_PASSWORD),"AUTH_CONFIG");
  // Existing service queue is checked by the operator launcher; this fresh
  // profile never opens or changes the live persistent browser profile.
  const profile=await fs.mkdtemp(path.join(os.tmpdir(),"rr-saby-bulk-probe-"));
  try{
    await withSabyBrowser(async({page})=>{
      await page.goto(SABY_CATALOG_URL,{waitUntil:"domcontentloaded",timeout:45000});
      for(let i=0;i<20;i++){
        if(exactRoute(page)&&await sabyProfileSessionReady(page))break;
        await page.waitForTimeout(500);
      }
      need(exactRoute(page)&&await sabyProfileSessionReady(page),"AUTH");
      await page.waitForTimeout(2000);
      await snapshot(page,"catalog");
      const field=await openFilter(page);
      if(field){
        // Use the actually observed placeholder, not a click on "Регион".
        await field.fill(region);
        await page.waitForTimeout(1800);
        await snapshot(page,"region_picker");
        const option=page.getByRole("option",{name:regionLabel,exact:true}).filter({visible:true});
        let selected=false;
        if(await option.count()===1){await option.click({timeout:4000});selected=true;}
        else selected=await clickUnique(page,[regionLabel],{allowText:true});
        if(selected){
          await page.waitForTimeout(1000);
          await snapshot(page,"region_selected");
          // This is a read-only search. No saving or pinning a filter.
          if(await clickUnique(page,["Найти"],{allowText:true})){
            await page.waitForTimeout(3500);
            await snapshot(page,"regional_results");
          }
          if(await openFilter(page)){
            await snapshot(page,"regional_filters");
            if(await clickUnique(page,["Автопарк компаний"],{allowText:true}))
              await snapshot(page,"fleet_filter");
          }
        }
      }
      // Return to the ordinary catalog, without saving any filter or
      // actually selecting all rows on a large result set.
      await page.goto(SABY_CATALOG_URL,{waitUntil:"domcontentloaded",timeout:45000});
      await page.waitForTimeout(2000);
      need(exactRoute(page)&&await sabyProfileSessionReady(page),"AUTH_AFTER_FILTER");
      if(await clickUnique(page,selectLabels,{toolbar:true}))await snapshot(page,"selection_mode");
      console.log("CATALOG_PROBE_COMPLETE "+JSON.stringify({exports:0,registryWrites:0,checkpointWrites:0,openaiRequests:0}));
    },{env:{...process.env,SABY_PROFILE_DIR:profile,SABY_REUSE_CATALOG_HISTORY_ENABLED:"false"},
      acceptDownloads:false});
  }finally{await fs.rm(profile,{recursive:true,force:true});}
}
main().catch(e=>{console.error(/^SABY_CATALOG_PROBE_[A-Z_]+$/.test(e?.message||"")?e.message:"SABY_CATALOG_PROBE_UNAVAILABLE");process.exitCode=2;});
