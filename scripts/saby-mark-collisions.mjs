// One first-party search per skipped position. The operations panel stays
// closed. No result clicks, no selection control, no export or continuation.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {withSabyBrowser} from "../src/sabyBrowser.js";
import {CATALOG,openCatalogDocument,catalogErrorCode} from "../src/sabyBulkCatalogUi.js";
import {DIRECT_CATALOG_INPUT,activateDirectInput,pinDirectInput,readDirectSabyCatalog,returnedCatalogReady} from "../src/sabyDirectSearchCatalog.js";
import {observeSabySearchTransport} from "../src/sabySearchTransport.js";
import {submitSabyCompanySearch} from "../src/sabySearch.js";
import {markScope} from "./saby-mark-413.mjs";
import {readMarkHistory,collisionPlan,evidence,inspectCollisionRows,requireAudit as need} from "../src/sabyMarkCollisions.js";

const send=(kind,data)=>fs.writeSync(1,"COLLISION_"+kind+" "+JSON.stringify(data)+"\n");
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const scope=v=>[v.documentStamp,v.rawChips,v.defaults,v.restrictions];
const inc=(x,k)=>{x[k]=(x[k]||0)+1;};
const field=DIRECT_CATALOG_INPUT;

export async function inspectSkipped(page,work,check,report=send){
  const stats={checked:0,total:work.length,outcomes:{},scope:{},signals:{},transport:{},new_orders:0,mark_actions:0};
  const start=Date.now();
  let stamp,previous="",misses=0;
  const guard=async()=>{
    await check();
    need(page.url()===CATALOG,"ROUTE");
    if(stamp)need(await page.evaluate(()=>performance.timeOrigin)===stamp[0],"DOCUMENT");
  };
  async function snapshot(inn,prior,tx){
    const until=Date.now()+16000;
    let last;
    do{
      need(page.url()===CATALOG,"ROUTE");
      const v=await readDirectSabyCatalog(page,inn);
      if(tx){
        const net=tx.summary();
        need(!net.http_401&&!net.http_403&&!net.http_429&&!net.http_5xx,"HTTP_BLOCK");
      }
      if(v&&returnedCatalogReady(v)&&v.filterVisible){
        if(stamp)need(same(stamp,scope(v)),"SCOPE");
        const matching=inn?v.inputExact:v.inputEmpty;
        if(matching){
          const observed=await page.evaluate(inspectCollisionRows,{field,inn});
          need(!observed?.blocked,"PANEL");
          if(observed&&observed.doc===v.documentStamp&&v.visibleRows===observed.visible&&
            v.targetCells===observed.rows.length&&(!tx||tx.hasSettledExactInnResponse())&&
            (!prior||v.gridStamp!==prior.gridStamp)&&(!inn||observed.rows.length)){
            const sample={observed,grid:v.gridStamp,stamp:scope(v)};
            if(same(last,sample))return {v,observed};
            last=sample;
          }else last=undefined;
        }else last=undefined;
      }else last=undefined;
      await delay(350);
    }while(Date.now()<until);
    return null;
  }
  await guard();
  const base=await snapshot("");
  need(base,"BASELINE");
  stamp=scope(base.v);
  for(const t of work){
    await guard();
    const before=await readDirectSabyCatalog(page,previous);
    need(returnedCatalogReady(before)&&same(stamp,scope(before))&&
      (previous?before.inputExact:before.inputEmpty),"PREVIOUS_QUERY");
    const state=await page.evaluate(inspectCollisionRows,{field,inn:previous});
    need(state&&!state.blocked&&state.doc===stamp[0],"PANEL");
    const {inn,position}=t;
    const tx=observeSabySearchTransport(page,inn,{armed:false});
    try{
      const input=()=>page.locator(field).filter({visible:true});
      const focus=(handle,afterFill)=>activateDirectInput(handle,{stamp:stamp[0],expected:inn,
        previousInn:previous,afterFill,dispatchSeen:tx.hasExactInnEvidence});
      const sent=await submitSabyCompanySearch(page,inn,{
        isListRoute:()=>page.url()===CATALOG,findSearch:async()=>({field:await input().count()===1?input():null}),
        maxAttempts:1,pinInput:f=>pinDirectInput(f,stamp[0]),prepareInput:f=>focus(f,false),
        checkInput:async f=>(await focus(f,true))==="exact",beforeFirstFill:()=>tx.arm(),dispatchSeen:tx.hasExactInnEvidence});
      need(sent.ok,"SEARCH");
      const result=await snapshot(inn,before,tx);
      const wire=tx.dispatch();
      inc(stats.transport,wire.status);
      const row=result?evidence(t,result.observed):{reason:"grid_or_response_unconfirmed",coverage:"unconfirmed"};
      report("ROW",{position,transport:wire.status,...row});
      inc(stats.outcomes,row.reason);inc(stats.scope,row.coverage);
      for(const field of ["same_caption","by_name","by_card","by_kpp","kpp_labels","links","branch_signs","head_signs","inactive_signs"])
        if(row[field])inc(stats.signals,field);
      if(result&&row.rows!==row.prior_matches)inc(stats.signals,"count_changed");
      if(result&&row.rows===1)inc(stats.signals,"now_single");
      previous=inn;
      misses=result?0:misses+1;
      stats.checked++;
      if(stats.checked===1||stats.checked%10===0||stats.checked===work.length)
        report("PROGRESS",{done:stats.checked,total:work.length,seconds:Math.round((Date.now()-start)/1000)});
      need(misses<3,"REPEATED_UNCONFIRMED");
    }finally{tx.stop();}
  }
  await guard();
  return stats;
}
async function main(){
  process.umask(0o077);
  need(process.argv.length===4&&process.argv[3]==="--inspect-skips","MODE");
  const history=readMarkHistory(fs.readFileSync(0,"utf8"));
  send("PREVIOUS",history.summary);
  if(!history.ready){
    send("OFFLINE_ONLY",{reason:"retention_cleanup_or_final_result_not_proven",new_orders:0,mark_actions:0});
    return;
  }
  const {plan,cp,items,env,check,verify}=await markScope(process.argv[2]);
  const {work,stats}=collisionPlan(history,plan,cp,items);
  send("COVERAGE",stats);
  let result,unexpected=false;
  try{
    result=await withSabyBrowser(async({page})=>{
      page.on("popup",()=>{unexpected=true;});
      page.on("download",f=>{unexpected=true;void f.cancel().catch(()=>{});});
      await check();
      await openCatalogDocument(page);
      return inspectSkipped(page,work,async()=>{need(!unexpected,"BROWSER");await check();});
    },{env,acceptDownloads:false});
  }finally{
    verify();
    send("PRESERVED",{cursor:true,results:true,receipts:310,retained_files:14,pending_unchanged:true});
  }
  need(!unexpected,"BROWSER");
  send("DONE",result);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  main().catch(e=>{
    send("STOP",{code:catalogErrorCode(e,"COLLISIONS"),site:e.stack?.match(/saby[A-Za-z_-]+\.m?js:\d+:\d+/g)?.slice(0,3)});
    process.exitCode=1;
  });
}
