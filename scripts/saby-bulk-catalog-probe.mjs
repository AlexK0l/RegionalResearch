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
const filterLabels=["Фильтр","Расширенный фильтр","Расширенный поиск"];
const selectLabels=["Отметить","Выбрать","Массовые операции","Режим отметок"];
const labels=[...filterLabels,...selectLabels,region,"Все","Компании","Регион","Регионы",
  "Местоположение","Субъект РФ","Адрес","Город","Район","Вид деятельности","ОКВЭД",
  "Категории","Автопарк","Автопарк компании","Транспорт","Выручка","Статус",
  "Найти","Сбросить","Применить","Только действующие","Отметить все","Выбрать все",
  "Выгрузить","Excel","PDF","+ Новый шаблон","Распечатать","Все поля","Поиск"];
const exactRoute=page=>page.url()===SABY_CATALOG_URL;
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
    const counts=new Set();
    for(const m of String(document.body?.innerText||"").slice(0,100000).matchAll(/(?:Найдено|Отмечено)\s+([0-9\s\u00a0\u202f]+)(?=\s|$)/gu)){
      const n=Number(m[1].replace(/\s/gu,""));if(Number.isSafeInteger(n)&&n>=0)counts.add(n);
    }
    return {viewport:[innerWidth,innerHeight],counts:[...counts].slice(0,10),controls,
      truncated:candidates.length>18000||controls.length>=350};
  },{labels});
  console.log("CATALOG_UI "+JSON.stringify({stage,...data}));
}
async function clickUnique(page,names,{allowText=false}={}){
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
  if(count!==1){console.log("CATALOG_CONTROL "+JSON.stringify({names,count,clicked:false}));return false;}
  await found.click({timeout:4000});
  await page.waitForTimeout(1000);
  console.log("CATALOG_CONTROL "+JSON.stringify({names,count,clicked:true}));
  return true;
}
async function main(){
  need(region.length>=2&&region.length<=100&&!/[\x00-\x1f]/.test(region),"REGION");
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
      if(await clickUnique(page,filterLabels)){
        await snapshot(page,"filters_open");
        if(await clickUnique(page,["Регион","Регионы","Местоположение","Субъект РФ"],{allowText:true})){
          await snapshot(page,"region_picker");
          if(await clickUnique(page,[region],{allowText:true})){
            await snapshot(page,"region_selected");
          }
        }
      }
      await page.goto(SABY_CATALOG_URL,{waitUntil:"domcontentloaded",timeout:45000});
      await page.waitForTimeout(2000);
      need(exactRoute(page)&&await sabyProfileSessionReady(page),"AUTH_AFTER_FILTER");
      if(await clickUnique(page,selectLabels))await snapshot(page,"selection_mode");
      console.log("CATALOG_PROBE_COMPLETE "+JSON.stringify({exports:0,registryWrites:0,checkpointWrites:0,openaiRequests:0}));
    },{env:{...process.env,SABY_PROFILE_DIR:profile,SABY_REUSE_CATALOG_HISTORY_ENABLED:"false"},
      acceptDownloads:false});
  }finally{await fs.rm(profile,{recursive:true,force:true});}
}
main().catch(e=>{console.error(/^SABY_CATALOG_PROBE_[A-Z_]+$/.test(e?.message||"")?e.message:"SABY_CATALOG_PROBE_UNAVAILABLE");process.exitCode=2;});
