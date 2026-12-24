// One first-party search per skipped position. The operations panel stays
// closed. No selection control, no export or continuation.
// --audit-rows checks a new, exact search before each cell visit.
// --inspect-heads additionally reads up to three linked pairs in fresh tabs.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {setTimeout as delay} from "node:timers/promises";
import {withSabyBrowser} from "../src/sabyBrowser.js";
import {CATALOG,openCatalogDocument,catalogErrorCode} from "../src/sabyBulkCatalogUi.js";
import {DIRECT_CATALOG_INPUT,readDirectSabyCatalog,returnedCatalogReady} from "../src/sabyDirectSearchCatalog.js";
import {observeSabySearchTransport} from "../src/sabySearchTransport.js";
import {scanSabyTitleLinks} from "../src/sabyHeadOffice.js";
import {scope,auditSearch,titleEvidence,namePattern} from "./saby-collision-search.mjs";
import {priorCandidates,rowAudit} from "./saby-row-owner.mjs";
import {headSampleAudit} from "./saby-collision-heads.mjs";
import {markScope} from "./saby-mark-413.mjs";
import {readMarkHistory,collisionPlan,evidence,inspectCollisionRows,requireAudit as need} from "../src/sabyMarkCollisions.js";

const send=(kind,data)=>fs.writeSync(1,"COLLISION_"+kind+" "+JSON.stringify(data)+"\n");
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const inc=(x,k)=>{x[k]=(x[k]||0)+1;};
const field=DIRECT_CATALOG_INPUT;

export async function inspectSkipped(page,work,check,report=send,{heads=false,cards=false}={}){
  const stats={checked:0,total:work.length,outcomes:{},scope:{},signals:{},transport:{},title_paths:{company:{},ip:{}},name_patterns:{},reacquired:0,late:0,unconfirmed:0,new_orders:0,mark_actions:0};
  const start=Date.now();
  need(!heads||!cards,"ONE_MODE");
  const audit=cards?rowAudit(page,check,report):null;
  if(audit)stats.cards=audit.stats;
  const sample=heads?headSampleAudit(page):null;
  if(sample)stats.head_checks=sample.stats;
  let stamp,previous="",misses=0;
  const guard=async()=>{
    await check();
    need(page.url()===CATALOG,"ROUTE");
    if(stamp)need(await page.evaluate(()=>performance.timeOrigin)===stamp[0],"DOCUMENT");
  };
  async function snapshot(inn,prior,tx,detail={}){
    const until=Date.now()+16000;
    let last;
    do{
      need(page.url()===CATALOG,"ROUTE");
      const v=await readDirectSabyCatalog(page,inn);
      if(tx){
        const net=tx.summary();
        Object.assign(detail,{readable:!!v,busy:v?.busy,exact:v?.inputExact,
          changed:!!v&&prior.gridStamp!==v.gridStamp,matches:v?.targetCells,empty:v?.explicitEmpty,
          settled:tx.hasSettledExactInnResponse()});
        need(!["http_failed","http_non_success"].includes(tx.dispatch().status),"HTTP_FAILED");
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
            const titles=inn?await page.evaluate(scanSabyTitleLinks,{inn,doc:observed.doc,field}):[];
            const sample={observed,titles,grid:v.gridStamp,stamp:scope(v)};
            if(same(last,sample)&&(!tx||tx.hasSettledExactInnResponse()))return {v,observed,titles};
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
      if(!stats.checked)report("FIRST",{position,stage:"input"});
      const sent=await auditSearch({page,target:t,previous,before,tx,guard,report});
      if(sent.retried)stats.reacquired++;
      if(sent.late)stats.late++;
      const detail={};
      let result;
      try{result=await snapshot(inn,before,tx,detail);}
      catch(error){
        report("RESULT_ERROR",{...sent.diagnostics(),...detail});
        throw error;
      }
      const wire=tx.dispatch();
      if(!result){
        stats.unconfirmed++;
        report("UNCONFIRMED",{...sent.diagnostics(),...detail});
      }
      inc(stats.transport,wire.status);
      const row=result?evidence(t,result.observed):{reason:"grid_or_response_unconfirmed",coverage:"unconfirmed"};
      const links=result?titleEvidence(t,result.observed,result.titles):{binding:"unconfirmed"};
      inc(stats.title_paths[inn.length===10?"company":"ip"],links.binding);
      const pattern=result?namePattern(t,result.observed):"unconfirmed";
      inc(stats.name_patterns,pattern);
      let head;
      if(sample){
        const before=sample.stats.opened;
        try{head=await sample.run(t,result,tx,guard);}
        catch(error){
          report("HEAD_STOP",{position,opened:sample.stats.opened-before,code:catalogErrorCode(error,"HEAD")});
          throw error;
        }
        if(sample.stats.opened>before)report("HEAD",{position,opened:sample.stats.opened-before,...head});
      }
      report("ROW",{position,transport:wire.status,...row,...links,pattern,head});
      inc(stats.outcomes,row.reason);inc(stats.scope,row.coverage);
      for(const field of ["same_caption","by_name","by_card","by_kpp","kpp_labels","links","branch_signs","head_signs","inactive_signs"])
        if(row[field])inc(stats.signals,field);
      if(result&&row.rows!==row.prior_matches)inc(stats.signals,"count_changed");
      if(result&&row.rows===1)inc(stats.signals,"now_single");
      if(audit){
        try{previous=await audit.run(t,result,tx,guard);}
        catch(error){
          report("CARD_STOP",{position,code:catalogErrorCode(error,"CARD"),counts:audit.stats});
          throw error;
        }
      }else previous=inn;
      misses=result?0:misses+1;
      stats.checked++;
      if(stats.checked===1||stats.checked%10===0||stats.checked===work.length)
        report("PROGRESS",{done:stats.checked,total:work.length,seconds:Math.round((Date.now()-start)/1000)});
      // An unrelated cancelled request can make an otherwise complete
      // search unprovable. Never use its rows. Only continue from the
      // exact, idle input after all HTTP work for this identifier ended.
      if(!result){
        const net=tx.summary();
        need(detail.exact===true&&!detail.busy&&wire.status!=="http_in_flight"&&
          net.exact_inn_async_requests>0&&net.exact_inn_async_requests===net.exact_inn_successful_responses,
          "UNCONFIRMED_QUERY");
      }
      need(misses<3,"REPEATED_UNCONFIRMED");
    }finally{tx.stop();}
  }
  await guard();
  return stats;
}
async function main(){
  process.umask(0o077);
  need(process.argv.length===4&&["--inspect-skips","--inspect-heads","--audit-rows"].includes(process.argv[3]),"MODE");
  const heads=process.argv[3]==="--inspect-heads";
  const cards=process.argv[3]==="--audit-rows",raw=fs.readFileSync(0,"utf8");
  const history=readMarkHistory(cards?raw.split(/\r?\n/u).filter(x=>x.startsWith("MARK413_")).join("\n"):raw);
  send("PREVIOUS",history.summary);
  if(!history.ready){
    send("OFFLINE_ONLY",{reason:"retention_cleanup_or_final_result_not_proven",new_orders:0,mark_actions:0});
    return;
  }
  const {plan,cp,items,env,check,verify}=await markScope(process.argv[2]);
  const {work:all,stats}=collisionPlan(history,plan,cp,items);
  const work=cards?priorCandidates(raw,all):all;
  if(cards)send("ROW_PLAN",{selected:work.length,branch_peers:78,mixed_peers:8,excluded:all.length-work.length,
    saved_route_and_kpp:work.filter(t=>t.route&&t.kpp).length,orders:0,marks:0});
  send("COVERAGE",stats);
  let result,unexpected=false;
  try{
    result=await withSabyBrowser(async({page})=>{
      page.on("popup",()=>{unexpected=true;});
      page.on("download",f=>{unexpected=true;void f.cancel().catch(()=>{});});
      const guard=async()=>{need(!unexpected,"BROWSER");await check();};
      await guard();
      await openCatalogDocument(page);
      send("CATALOG_READY",{targets:work.length,heads,cards});
      return inspectSkipped(page,work,guard,send,{heads,cards});
    },{env,acceptDownloads:false});
  }finally{
    verify();
    send("PRESERVED",{cursor:true,results:true,receipts:310,retained_files:14,pending_unchanged:true});
  }
  need(!unexpected,"BROWSER");
  send(result.unconfirmed?"PARTIAL":"DONE",result);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  main().catch(e=>{
    send("STOP",{code:catalogErrorCode(e,"COLLISIONS"),site:e.stack?.match(/saby[A-Za-z_-]+\.m?js:\d+:\d+/g)?.slice(0,3)});
    process.exitCode=1;
  });
}
