import test from "node:test";
import assert from "node:assert/strict";
import {readMarkHistory,evidence,collisionPlan,inspectCollisionRows} from "../src/sabyMarkCollisions.js";
import {inspectSkipped} from "../scripts/saby-mark-collisions.mjs";
import {CATALOG} from "../src/sabyBulkCatalogUi.js";
import {verifiedInnChecksum} from "../src/sabyMissingInnRecovery.js";

function fixture(){
  const lines=[];
  const log=(k,v)=>lines.push("MARK413_"+k+" "+JSON.stringify(v));
  lines.push("MARK413_TESTS_START e0f3054c8dc45ae39cb4b27139c5e1662ffec5ee");
  log("START",{planned:413,attempts:411,receipts:310,new_orders:0,pending:true,isolated:true});
  log("BASELINE",{marked:0,planned:413});
  log("PILOT_ROW",{position:1,status:"marked"});
  log("PILOT_OK",{cleanup:true});
  log("BASELINE",{marked:0,planned:413});
  let total=0;
  for(let i=1;i<=413;i++){
    const reason=i<=142?"multiple_exact_inn":i>410?"multiple_ip":undefined;
    if(!reason)total++;
    log("ROW",{position:i,status:reason?"review":"marked",reason,total,matches:reason?2:1,transport:i<=373?"http_complete":"http_in_flight"});
  }
  log("PEAK",{scanned:413,peak:268,skipped:{multiple_exact_inn:142,multiple_ip:3}});
  log("RETAINED",{after_clear:true,checked:268,total:268});
  log("CLEANUP",{verified:true,removed:268,unconfirmed:0,problems:0,query_and_panel_restored:true});
  const summary={planned:413,scanned:413,peak:268,verified:268,removed:268,after_clear:true,cleanup:true,all_retained:false};
  log("SUMMARY",summary);
  log("PRESERVED",{cursor:true,results:true,receipts:310,retained_files:14,pending_unchanged:true});
  log("PARTIAL",{...summary,new_orders:0,pass_started:false,favorites_changed:false});
  return lines;
}
test("pilot and progress cannot authorize browser access after a truncated log",()=>{
  const text=fixture().join("\n");
  assert.ok(readMarkHistory(text).ready);
  assert.equal(readMarkHistory(text.split("MARK413_RETAINED")[0]).ready,false);
  assert.equal(readMarkHistory(text+"\nMARK413_ISSUE {}").ready,false);
});
for(const k of ["RETAINED","CLEANUP","SUMMARY","PRESERVED","PARTIAL"]){
  test("missing "+k+" keeps the browser closed",()=>{
    assert.equal(readMarkHistory(fixture().filter(x=>!x.startsWith("MARK413_"+k+" ")).join("\n")).ready,false);
  });
}
test("missing or reordered row, duplicate evidence or counter drift fail closed",()=>{
  const orig=fixture().join("\n");
  for(const log of [orig.replace('"position":145','"position":144'),orig.replace('"total":3,','"total":5,'),
    orig.replace(/MARK413_ROW .*\n/u,""),orig+"\nMARK413_PEAK {}",orig.replace("e0f3054","0000000")]){
    assert.throws(()=>readMarkHistory(log),/MARK_AUDIT/);
  }
  assert.equal(readMarkHistory(orig.replace('"unconfirmed":0','"unconfirmed":1')).ready,false);
});
test("145 positions only, even when stored results have a different sort order",()=>{
  const plan=Array.from({length:413},(_,i)=>{
    for(let n=0;n<100;n++){
      const inn=String(1000+i*100+n).padStart(i<400?10:12,"0");
      if(verifiedInnChecksum(inn))return {position:i+1,inn,kpp:""};
    }
    throw Error("fixture");
  });
  const cp={final_result:{direct_buyers:plan.map(x=>({"ИНН":x.inn,"Организация":"ООО Образец"})).reverse()}};
  const items=plan.slice(0,310).map(({inn})=>({owner:{inn},state:"parsed"}));
  const history=readMarkHistory(fixture().join("\n"));
  const {work,stats}=collisionPlan(history,plan,cp,items);
  assert.deepEqual(work.map(x=>x.inn),plan.filter(x=>x.position<=142||x.position>410).map(x=>x.inn));
  assert.equal(stats.review.company,142);assert.equal(stats.review.ip,3);
  assert.equal(stats.marked.company,258);assert.equal(stats.marked.ip,10);
  assert.equal(stats.review.contact_or_staff_gap,145);
  assert.ok(!JSON.stringify(stats).includes("Образец"));
  assert.throws(()=>collisionPlan(history,plan.slice().reverse(),cp,items));
});

const id="00000000-0000-4000-8000-000000000001";
const target={name:"ООО Образец",inn:"0814131130",kpp:"620101001",route:id,priorMatches:2};
const a={caption:"Образец, ООО",names:["Образец, ООО"],kpps:[],links:[]},b={...a,caption:"Другая, ООО",names:["Другая, ООО"]};
const keyed={...a,kpps:[target.kpp]};
const linked={...a,links:["https://profile.saby.ru/page/contractor-info?id="+id]};
const inspect=(rows,found=rows.length,t=target)=>evidence(t,{rows,found,visible:rows.length});
test("visible names are descriptive signals, never primary-owner proof",()=>{
  assert.equal(inspect([a,b]).reason,"name_only");
  assert.equal(inspect([a,a]).reason,"repeated_name");
  assert.equal(inspect([b,b]).reason,"no_distinguishing_key");
  assert.equal(inspect([keyed,b]).reason,"one_labelled_kpp");
  assert.equal(inspect([linked,b]).reason,"one_card_link");
  assert.equal(inspect([{...linked,links:["https://outside.invalid/page/contractor-info?id="+id]},b]).links,0);
  assert.equal(inspect([b,a]).reason,inspect([a,b]).reason);
});
test("never call a visible window, conflicting branch or inactive entity a unique owner",()=>{
  assert.equal(inspect([keyed,b],40).coverage,"window");
  assert.equal(inspect([keyed,b],null).reason,"incomplete_result_scope");
  assert.equal(inspect([keyed,b],1).coverage,"inconsistent");
  assert.equal(inspect([keyed,keyed]).reason,"conflicting_or_repeated_key");
  assert.equal(inspect([keyed,linked]).reason,"conflicting_or_repeated_key");
  assert.equal(inspect([{...linked,kpps:["620199999"]},b]).reason,"owner_conflict");
  assert.equal(inspect([{...keyed,branch:true},b]).reason,"branch_or_inactive");
  assert.equal(inspect([{...keyed,inactive:true},b]).reason,"branch_or_inactive");
  assert.equal(inspect([a,{...b,kpps:[target.kpp]}]).reason,"owner_conflict");
});
test("IP needs a full name without a KPP; output contains neither names nor identifiers",()=>{
  const ip={inn:"000000000001",name:"ИП Петров Пётр Петрович"};
  const row={...a,names:[ip.name]};
  const r=inspect([row,b],2,ip);
  assert.equal(r.reason,"full_ip_name_only");
  assert.equal(inspect([row,b],2,{...ip,name:"Петров П. П."}).by_name,0);
  assert.equal(inspect([{...row,kpps:[target.kpp]},b],2,ip).reason,"owner_conflict");
  assert.doesNotMatch(JSON.stringify([r,inspect([linked,keyed])]),/Петров|Образец|https|\d{9}/u);
});
test("foreign route stops before any input action",async()=>{
  await assert.rejects(inspectSkipped({url:()=>CATALOG+"#else"},[],async()=>{}),/AUDIT_ROUTE/);
});

test("browser: rendered results only, no card, no selection and no external network",{
  skip:process.env.SABY_CATALOG_BROWSER_FIXTURES!=="1",timeout:60000
},async()=>{
  const {chromium}=await import("playwright");
  const browser=await chromium.launch();
  try{
    const context=await browser.newContext({acceptDownloads:false,serviceWorkers:"block"}),unexpected=[];
    await context.route("**/*",route=>{
      const r=route.request();
      if(r.url()===CATALOG&&r.isNavigationRequest())return route.fulfill({contentType:"text/html",body:html});
      if(r.url()===new URL("/fixture",CATALOG).href&&r.method()==="POST")return route.fulfill({body:"ok"});
      unexpected.push(r.resourceType());return route.abort();
    });
    const page=await context.newPage(),out=[];
    await page.goto(CATALOG);
    const stats=await inspectSkipped(page,[{...target,position:1},{...target,position:2,inn:"9705083130"}],
      async()=>{},(k,x)=>{if(k==="ROW")out.push(x);});
    assert.equal(stats.checked,2);assert.equal(out[0].reason,"one_labelled_kpp");
    assert.equal(out[1].reason,"incomplete_result_scope");
    assert.equal(out[0].branch_signs,1);assert.equal(out[0].by_name,1);
    assert.deepEqual(unexpected.filter(x=>x!=="other"),[]);
    assert.equal(await page.evaluate(()=>window.bad),0);
    await page.evaluate(()=>{document.querySelector("#ops").hidden=false;});
    const blocked=await page.evaluate(inspectCollisionRows,{field:"input",inn:"9705083130"});
    assert.equal(blocked.blocked,true);
  }finally{await browser.close();}
});
const html=`<!doctype html><meta charset="utf-8"><style>div,span{min-height:12px;min-width:12px}</style>
<div data-name="sabyPage-MainLayout__searchTemplate"><div class="contractor-Main-SearchString__Input"><input type="text"></div></div>
<div data-qa="ContractorCommon-filterCompany__view">Все</div>
<button data-qa="toggleOperationsPanel">Select</button>
<div data-qa="controls-operationsPanelV" id="ops" hidden>Actions</div>
<div id="count"></div><div data-qa="contractorMain-listBrowser__list" id="grid"></div>
<script>
const input=document.querySelector("input");
window.bad=0;
document.onclick=e=>{if(e.target!==input)window.bad++};
function render(id){
 document.querySelector("#count").textContent="Найдено "+(id==="9705083130"?40:2);
 document.querySelector("#grid").innerHTML=["Образец, ООО","Другая, ООО"].map((n,i)=>
   '<div data-qa="row"><button>Mark</button><div data-qa="contractorMain-listBrowser__cellMain"><div class="contractor-common-Templates__mainCell_line"><span>'+n+'</span> Город <span class="contractor-common-Templates__mainCell_Inn">'+id+'</span></div></div>'+
   (i===0?"КПП 620101001":"Филиал")+'</div>').join("");
}
render("4718000935");
input.onkeydown=async e=>{
 if(e.key!=="Enter")return;
 const query=input.value;
 await fetch("/fixture",{method:"POST",body:query});
 setTimeout(()=>render(query),100);
};
</script>`;
