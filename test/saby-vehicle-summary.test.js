import test from "node:test";
import assert from "node:assert/strict";
import {scanSabyVehicleSummaryDOM,validateSabyVehicleSummary,collectSabyVehicleInventory,readSabyVehicleSummary,collectSabyPendingVehicleGroups,openSabyAllVehicleDrawer,scanSabyVehicleDrawerPresenceDOM} from "../src/sabyVehicleSummary.js";
import {validateSabyFleetTreeSnapshot} from "../src/sabyFleetTree.js";
const url="https://profile.saby.ru/page/contractor-info?id=12345678-1234-1234-1234-123456789abc";
const raw=()=>({status:"observed",total:2,groups:[{key:"1",category:"Легковые",count:1,labels:["PEUGEOT PARTNER VP, 2023"]},{key:"2",category:"Коммерческие",count:1,labels:["PEUGEOT BOXER, 2024"]}]});
test("real nontruck category summary confirms two vehicles without opening another panel",async()=>{
  const r=await collectSabyVehicleInventory({url:()=>url,locator:()=>assert.fail("no click")},{originalUrl:url,readSummary:async()=>validateSabyVehicleSummary(raw())});
  assert.equal(r.status,"verified");assert.equal(r.trucks,null);assert.equal(r.fleet.count,2);
  assert.deepEqual(r.fleet.groups,[{category:"Легковые",count:1,vehicles:[{model:"PEUGEOT PARTNER VP",year:2023}]},{category:"Коммерческие",count:1,vehicles:[{model:"PEUGEOT BOXER",year:2024}]}]);
});
test("absence, changed total, duplicate categories, unknown labels and keys never yield complete inventory",()=>{
  for(const mut of [a=>a.total=3,a=>a.groups[1].category=a.groups[0].category,a=>a.groups[1].key=a.groups[0].key,a=>a.groups[1].category="Неизвестно",a=>a.groups[1].key="invisible-tile-item-5"]){
    const a=raw();mut(a);assert.equal(validateSabyVehicleSummary(a),null);
  }
  const a=raw();a.groups[0].labels=["VIN: MOCK"];assert.equal(validateSabyVehicleSummary(a).groups[0].vehicles,null);
  assert.equal(validateSabyVehicleSummary({status:"observed",total:0,groups:[]}),null);
});
test("same source category retains duplicate models as separate records; different category cannot supply rows",()=>{
  const a={status:"observed",expected:2,category:"Коммерческие",groupKey:"-7",rows:[{key:"1",label:"PEUGEOT BOXER, 2024"},{key:"2",label:"PEUGEOT BOXER, 2024"}]};
  assert.equal(validateSabyFleetTreeSnapshot(a,{expected:2,category:"Коммерческие"}).rows.length,2);
  assert.equal(validateSabyFleetTreeSnapshot(a,{expected:2,category:"Грузовые"}).status,"invalid");
});
test("eleven hidden measurement clones cannot inflate the source count",()=>{
  const oldDoc=globalThis.document,oldStyle=globalThis.getComputedStyle;
  const node=(text="",attrs={},children={})=>({textContent:text,getAttribute:k=>attrs[k]??null,querySelectorAll:s=>children[s]||[],getBoundingClientRect:()=>({width:100,height:25})});
  const item=g=>node("",{"item-key":g.key},{".contractorCard-transport__tileContainer":[node("",{},{
    '[data-qa="contractorCard-transport_header"]':[node(g.category)],
    '[data-qa="contractorCard-transport_counter"]':[node(String(g.count))],
    '[data-qa="contractorCard-transport_title"]':g.labels.map(x=>node(x,{title:x}))
  })]});
  const [a,b]=raw().groups;
  const list=node("",{}, {':scope > [data-qa="item"][item-key]':[item(a),item(b),...Array.from({length:11},(_,i)=>item({...b,key:"invisible-tile-item-"+i}))]});
  const widget=node("",{}, {'[data-qa="contractorCard-transport__header"]':[node("Автопарк компании")],'[data-qa="items-container"].controls-TileView':[list]});
  const nav=node("",{}, {'.contractor-Dialog-Accordion__title':[node("Автопарк компании")],'.contractor-Dialog-Accordion__counter .controls-DecoratorNumber':[node("2",{title:"2 всего"})]});
  try{
    globalThis.document=node("",{}, {'[data-qa="contractorCard-transport"]':[widget],
      '[data-qa="row"][data-name="transport"][item-key="transport"] [data-qa="cell"] .contractor-Dialog-Accordion__item':[nav]});
    globalThis.getComputedStyle=()=>({display:"block",visibility:"visible",opacity:"1"});
    assert.deepEqual(scanSabyVehicleSummaryDOM(),raw());
  }finally{if(oldDoc===undefined)delete globalThis.document;else globalThis.document=oldDoc;if(oldStyle===undefined)delete globalThis.getComputedStyle;else globalThis.getComputedStyle=oldStyle;}
});
test("one drawer disclosure for incomplete category; changing company discards all new facts",async()=>{
  const a=raw();a.total=3;a.groups[1].count=2;
  const summary=validateSabyVehicleSummary(a);let clicks=0,route=url;
  const page={url:()=>route,locator:s=>({count:async()=>s.includes("caption")?0:1,isVisible:async()=>true,click:async()=>{assert.match(s,/item-key="2"/);clicks++;}})};
  const opts={originalUrl:url,readSummary:async()=>summary,readTree:async(_p,{category})=>({status:"observed",category,expected:2,groupKey:"-7",rows:[{key:"1",label:"PEUGEOT BOXER, 2024"}],hasMore:true}),
    collectTree:async(_p,{category})=>{assert.equal(category,"Коммерческие");return {status:"complete",expected:2,vehicles:[{model:"PEUGEOT BOXER",year:2024},{model:"ГАЗ 3302",year:2019}]};}};
  const r=await collectSabyVehicleInventory(page,opts);assert.equal(r.fleet.count,3);assert.equal(clicks,1);
  const fail=await collectSabyVehicleInventory(page,{...opts,collectTree:async()=>{route=url.replace("12345678-","22345678-");return {status:"complete",expected:2,vehicles:[]};}});
  assert.equal(fail.fleet,null);
});


test("incomplete category retains independently verified nontruck group and advertised total",async()=>{
  const a=raw();a.total=3;a.groups[1].count=2;
  const r=await collectSabyVehicleInventory({url:()=>url,locator:()=>assert.fail("quick must not open")},{
    originalUrl:url,quick:true,readSummary:async()=>validateSabyVehicleSummary(a)});
  assert.equal(r.fleet,null);
  assert.equal(r.partial.announced_count,3);
  assert.deepEqual(r.partial.groups,[{category:"Легковые",count:1,vehicles:[{model:"PEUGEOT PARTNER VP",year:2023}]}]);
});
test("full category read can recover a lazily mounted exact summary, quick read never scrolls",async()=>{
  let recover=0;
  const opts={originalUrl:url,readSummary:async()=>null,
    recoverSummary:async()=>{recover++;return {heading:validateSabyVehicleSummary(raw())};}};
  const p={url:()=>url};
  assert.equal((await collectSabyVehicleInventory(p,{...opts,quick:true})).fleet,null);
  assert.equal(recover,0);
  assert.equal((await collectSabyVehicleInventory(p,opts)).fleet.count,2);
  assert.equal(recover,1);
});

test("live summary diagnostics distinguish structure, reconciliation and route without private DOM data",async()=>{
  const diag=[];
  const opts={onDiagnostic:d=>diag.push(d)};
  const page={url:()=>url,evaluate:async()=>({status:"review",reason:"navigation_not_unique",node_count:2,visible_count:0,secret:"PRIVATE"})};
  assert.equal(await readSabyVehicleSummary(page,url,opts),null);
  assert.deepEqual(diag.pop(),{reason:"navigation_not_unique",node_count:2,visible_count:0});
  page.evaluate=async()=>({...raw(),total:3});
  assert.equal(await readSabyVehicleSummary(page,url,opts),null);
  assert.deepEqual(diag.pop(),{reason:"category_total_mismatch",announced_count:3,category_sum:2,groups:2});
  page.evaluate=async()=>{throw Error("PRIVATE");};
  assert.equal(await readSabyVehicleSummary(page,url,opts),null);
  assert.deepEqual(diag.pop(),{reason:"summary_evaluate_failed"});
  page.url=()=>url.replace("12345678-","22345678-");
  assert.equal(await readSabyVehicleSummary(page,url,opts),null);
  assert.deepEqual(diag.pop(),{reason:"route_guard_before",route_reason:"company_card_id_changed"});
});
test("a ready heading can precede summary hydration, bounded passive retry keeps all proof gates",async()=>{
  let reads=0,waits=0;
  const p={url:()=>url,locator:()=>assert.fail("no click or scroll")};
  const options={originalUrl:url,pollAfterHeading:true,wait:async ms=>{assert.equal(ms,350);waits++;},
    readSummary:async()=>++reads>=3?validateSabyVehicleSummary(raw()):null};
  assert.equal((await collectSabyVehicleInventory(p,options)).fleet.count,2);
  assert.equal(waits,2);assert.equal(reads,3);
  reads=waits=0;
  assert.equal((await collectSabyVehicleInventory(p,{...options,quick:true})).fleet,null);
  assert.equal(waits,0);assert.equal(reads,1);
  reads=waits=0;
  const missing=await collectSabyVehicleInventory(p,{...options,readSummary:async()=>{reads++;return null;}});
  assert.equal(missing.fleet,null);assert.equal(waits,3);assert.equal(reads,4);
  let current=url;reads=0;
  const changed=await collectSabyVehicleInventory({url:()=>current},{...options,
    readSummary:async()=>{reads++;return null;},wait:async()=>{current=url.replace("12345678-","22345678-");}});
  assert.equal(changed.fleet,null);assert.equal(reads,1);
});
test("scanner distinguishes a missing widget from an ambiguous hidden widget",()=>{
  const oldDoc=globalThis.document,oldStyle=globalThis.getComputedStyle;
  try{
    const invisible={getBoundingClientRect:()=>({width:0,height:0})};
    globalThis.document={querySelectorAll:()=>[invisible,invisible]};
    globalThis.getComputedStyle=()=>({display:"none",visibility:"hidden",opacity:"0"});
    assert.deepEqual(scanSabyVehicleSummaryDOM(),{status:"missing",reason:"widget_not_unique",node_count:2,visible_count:0});
  }finally{
    if(oldDoc===undefined)delete globalThis.document;else globalThis.document=oldDoc;
    if(oldStyle===undefined)delete globalThis.getComputedStyle;else globalThis.getComputedStyle=oldStyle;
  }
});

test("a mounted summary accepts the observed generic navigation row only with independent exact total",()=>{
  const oldDoc=globalThis.document,oldStyle=globalThis.getComputedStyle;
  const node=(text="",attrs={},children={})=>({textContent:text,getAttribute:k=>attrs[k]??null,
    querySelectorAll:s=>children[s]||[],getBoundingClientRect:()=>({width:100,height:25})});
  const a=raw();
  const list=node("",{}, {':scope > [data-qa="item"][item-key]':a.groups.map(g=>node("",{"item-key":g.key},{
    ".contractorCard-transport__tileContainer":[node("",{},{
      '[data-qa="contractorCard-transport_header"]':[node(g.category)],
      '[data-qa="contractorCard-transport_counter"]':[node(String(g.count))],
      '[data-qa="contractorCard-transport_title"]':g.labels.map(x=>node(x,{title:x}))
    })]
  }))});
  const widget=node("",{},{
    '[data-qa="contractorCard-transport__header"]':[node("Автопарк компании")],
    '[data-qa="items-container"].controls-TileView':[list]
  });
  const nav=title=>node("",{},{
    '.contractor-Dialog-Accordion__title':[node("Автопарк компании")],
    '.contractor-Dialog-Accordion__counter .controls-DecoratorNumber':[node("2",{title})]
  });
  const setDoc=items=>{globalThis.document=node("",{},{
    '[data-qa="contractorCard-transport"]':[widget],
    '[data-qa="row"] [data-qa="cell"] .contractor-Dialog-Accordion__item':items
  });};
  try{
    globalThis.getComputedStyle=()=>({display:"flex",visibility:"visible",opacity:"1"});
    setDoc([nav("2 всего")]);assert.deepEqual(scanSabyVehicleSummaryDOM(),a);
    setDoc([nav("2")]);assert.equal(scanSabyVehicleSummaryDOM().reason,"total_title_mismatch");
    setDoc([nav("2 всего"),nav("2 всего")]);assert.equal(scanSabyVehicleSummaryDOM().reason,"navigation_not_unique");
  }finally{
    if(oldDoc===undefined)delete globalThis.document;else globalThis.document=oldDoc;
    if(oldStyle===undefined)delete globalThis.getComputedStyle;else globalThis.getComputedStyle=oldStyle;
  }
});
test("full navigation recovery uses exact existing tree collector and never clicks a missing summary tile",async()=>{
  const p={url:()=>url,locator:s=>({count:async()=>{assert.match(s,/caption/);return 1;},isVisible:async()=>true})};
  let recoveries=0,trees=0;
  const options={originalUrl:url,openNavigation:true,readSummary:async()=>null,
    recoverNavigation:async()=>{recoveries++;return {navigationAttempted:true,drawerOpened:true,
      summary:{count:2,groups:raw().groups.map((g,i)=>({key:"-"+(i+1),category:g.category,count:1,vehicles:null}))}};},
    readTree:async(_p,{category,expected})=>({status:"observed",expected,category,
      groupKey:category==="Легковые"?"-1":"-2",rows:[{key:"1",label:"MODEL, 2023"}]}),
    collectTree:async(_p,{expected})=>{trees++;return {status:"complete",expected,vehicles:[{model:"MODEL",year:2023}]};}
  };
  const r=await collectSabyVehicleInventory(p,options);
  assert.equal(r.fleet.count,2);assert.equal(r.navigationAttempted,true);assert.equal(trees,2);
  const q=await collectSabyVehicleInventory(p,{...options,quick:true});
  assert.equal(q.fleet,null);assert.equal(recoveries,1);
  const wrong=await collectSabyVehicleInventory(p,{...options,readTree:async(_p,{category,expected})=>
    ({status:"observed",expected,category,groupKey:"-99",rows:[{key:"1",label:"MODEL"}]})});
  assert.equal(wrong.fleet,null);assert.equal(trees,2);
});

test("all missing categories share 19 passive waits instead of waiting separately",async()=>{
  const groups=["Легковые","Коммерческие","Грузовые","Автобусы"].map((category,i)=>({category,key:String(i+1),count:100,vehicles:null}));
  let waits=0,reads=0,time=0;
  const diag=[];
  const ok=await collectSabyPendingVehicleGroups({url:()=>url},groups,{
    originalUrl:url,now:()=>time,deadline:175000,
    wait:async ms=>{assert.equal(ms,400);waits++;time+=ms;},
    readTree:async()=>{reads++;return {status:"invalid",reason:"tree_missing"};},
    collectTree:async()=>assert.fail("unavailable group not collectable"),
    onDiagnostic:d=>diag.push(d)});
  assert.equal(ok,true);
  assert.equal(waits,19);
  assert.equal(reads,80);
  assert.equal(time,7600);
  assert.equal(diag.length,4);
  assert.ok(diag.every(d=>d.result==="incomplete"&&d.seed_polls===20));
  assert.ok(groups.every(g=>g.vehicles===null));
});
test("a missing first category cannot delay ready later categories or prevent a late mount",async()=>{
  const a={category:"Легковые",key:"1",count:2,vehicles:null},
    b={category:"Грузовые",key:"2",count:1,vehicles:null};
  const order=[];let waits=0;
  const ok=await collectSabyPendingVehicleGroups({url:()=>url},[a,b],{
    originalUrl:url,wait:async()=>{waits++;},
    readTree:async(_p,{category,expected})=>{
      if(category===a.category&&!order.length)return {status:"invalid",reason:"truck_category_missing"};
      return {status:"observed",category,expected,groupKey:"-1",rows:[{key:"1",label:"MODEL"}],hasMore:false};
    },
    collectTree:async(_p,{category,expected})=>{
      order.push(category);
      return {status:"complete",reason:"complete",expected,rows:expected,clicks:0,samples:1,
        same_company:true,vehicles:Array.from({length:expected},()=>({model:"MODEL",year:2024}))};
    }});
  assert.equal(ok,true);assert.equal(waits,0);
  assert.deepEqual(order,[b.category,a.category]);
  assert.equal(a.vehicles.length,2);assert.equal(b.vehicles.length,1);
});
test("shared category hydration refuses structural group mismatch and aborts on a different card",async()=>{
  let current=url;
  const a={category:"Грузовые",key:"-3",count:1,vehicles:null};
  const p={url:()=>current};
  const opts={originalUrl:url,collectTree:async()=>assert.fail("wrong group/card"),
    readTree:async()=>({status:"observed",expected:1,category:a.category,groupKey:"-4",rows:[{}]})};
  assert.equal(await collectSabyPendingVehicleGroups(p,[a],opts),true);
  assert.equal(a.vehicles,null);
  assert.equal(await collectSabyPendingVehicleGroups(p,[a],{...opts,
    readTree:async()=>{current=url.replace("12345678-","22345678-");return {status:"observed",rows:[{}]};}}),false);
  assert.equal(a.vehicles,null);
});
test("known menu recovery is preferred to repeated absent widget scans, but no second menu click follows an attempt",async()=>{
  let reads=0,waits=0,calls=0;
  const p={url:()=>url};
  const opts={originalUrl:url,preferNavigation:true,openNavigation:true,pollAfterHeading:true,
    readSummary:async()=>{reads++;return null;},wait:async()=>{waits++;},
    recoverNavigation:async()=>{calls++;return {summary:validateSabyVehicleSummary(raw()),navigationAttempted:true};}};
  const r=await collectSabyVehicleInventory(p,opts);
  assert.equal(r.fleet.count,2);assert.equal(reads,1);assert.equal(waits,0);assert.equal(calls,1);
  const x=await collectSabyVehicleInventory(p,{...opts,recoverNavigation:async()=>{calls++;return {summary:null,navigationAttempted:true};}});
  assert.equal(x.fleet,null);assert.equal(calls,2);assert.equal(x.navigationAttempted,true);
});

test("live 22/76/27 group structure: expand only collapsed target and release completed groups",async()=>{
  const groups=[{key:"-1",category:"Легковые",count:22,vehicles:null},
    {key:"-3",category:"Грузовые",count:76,vehicles:null},
    {key:"-5",category:"Спецтехника",count:27,vehicles:null}];
  const state=new Map([["-1","expanded"],["-3","collapsed"],["-5","expanded"]]),actions=[],diag=[];
  const p={url:()=>url};
  let waits=0;
  const ok=await collectSabyPendingVehicleGroups(p,groups,{
    originalUrl:url,wait:async()=>{waits++;},
    readTree:async(_p,{category,expected})=>{
      const g=groups.find(g=>g.category===category),expanded=state.get(g.key)==="expanded";
      const otherBlocks=g.key==="-5"&&state.get("-3")==="expanded";
      const n=expanded&&!otherBlocks?Math.min(expected,14):0;
      return {status:"observed",expected,category,groupKey:g.key,expanderState:state.get(g.key),
        rows:Array.from({length:n},(_,i)=>({key:String(i+1),label:"MODEL"})),hasMore:expanded&&!otherBlocks&&expected>n};
    },
    setExpanded:async(_p,{category,groupKey,expected,expanded})=>{
      const g=groups.find(g=>g.category===category);
      assert.equal(g.key,groupKey);assert.equal(g.count,expected);
      assert.notEqual(state.get(groupKey),expanded?"expanded":"collapsed");
      actions.push([groupKey,expanded]);state.set(groupKey,expanded?"expanded":"collapsed");
      return "clicked";
    },
    collectTree:async(_p,{expected,category,initialSnapshot})=>{
      assert.equal(initialSnapshot.expanderState,"expanded");
      assert.ok(initialSnapshot.rows.length>0);
      return {status:"complete",reason:"complete",expected,rows:expected,same_company:true,
        vehicles:Array.from({length:expected},()=>({model:"MODEL",year:null}))};
    },onDiagnostic:d=>diag.push(d)});
  assert.equal(ok,true);
  assert.deepEqual(groups.map(g=>g.vehicles?.length),[22,76,27]);
  assert.deepEqual(actions,[["-1",false],["-3",true],["-3",false]]);
  assert.equal(diag.length,3);assert.equal(diag[1].expansion,"clicked");
  assert.equal(waits,0);
});
test("one attempted expansion, no toggle of unknown or already expanded empty category",async()=>{
  for(const expanderState of ["collapsed","expanded","unknown"]){
    const g={key:"-3",category:"Грузовые",count:76,vehicles:null};
    let actions=0,waits=0;const diag=[];
    const ok=await collectSabyPendingVehicleGroups({url:()=>url},[g],{
      originalUrl:url,wait:async()=>{waits++;},
      readTree:async()=>({status:"observed",expected:76,category:g.category,
        groupKey:g.key,expanderState,rows:[],hasMore:false}),
      setExpanded:async()=>{actions++;return "clicked";},
      collectTree:async()=>assert.fail("no vehicle rows"),
      onDiagnostic:d=>diag.push(d)});
    assert.equal(ok,true);
    assert.equal(actions,expanderState==="collapsed"?1:0);
    assert.equal(waits,19);
    assert.equal(g.vehicles,null);
    assert.equal(diag[0].tree_reason,expanderState==="collapsed"?"category_collapsed":"footer_missing");
  }
});
test("completed tile group may release a blocked drawer window, but no unverified group can",async()=>{
  const g={key:"-3",category:"Грузовые",count:2,vehicles:null};
  const done={key:"1",category:"Легковые",count:1,vehicles:[{model:"MODEL",year:null}]};
  let freed=false,actions=0;
  const ok=await collectSabyPendingVehicleGroups({url:()=>url},[g],{
    originalUrl:url,completedGroups:[done,{key:"5",category:"Спецтехника",count:1,vehicles:null}],
    wait:async()=>{},
    readTree:async(_p,{category,expected})=>({status:"observed",category,expected,
      groupKey:category===done.category?"-1":"-3",expanderState:"expanded",
      rows:category===done.category||freed?[{key:"1",label:"MODEL"}]:[],hasMore:freed&&category===g.category}),
    setExpanded:async(_p,opts)=>{assert.equal(opts.category,done.category);assert.equal(opts.expanded,false);actions++;freed=true;return "clicked";},
    collectTree:async()=>({status:"complete",reason:"complete",expected:2,rows:2,
      vehicles:[{model:"MODEL",year:null},{model:"MODEL",year:null}]})});
  assert.equal(ok,true);assert.equal(actions,1);assert.equal(g.vehicles.length,2);
});
test("count, group-key and card guards hold during expansion",async()=>{
  const g={key:"-3",category:"Грузовые",count:76,vehicles:null};
  const p={url:()=>url};
  let actions=0;
  for(const mismatch of [{expected:75},{groupKey:"-5"},{category:"Легковые"}]){
    await collectSabyPendingVehicleGroups(p,[g],{originalUrl:url,wait:async()=>{},
      readTree:async()=>({status:"observed",category:g.category,expected:76,groupKey:"-3",expanderState:"collapsed",rows:[],hasMore:false,...mismatch}),
      setExpanded:async()=>{actions++;return "clicked";}});
  }
  assert.equal(actions,0);
  let current=url;
  assert.equal(await collectSabyPendingVehicleGroups({url:()=>current},[g],{
    originalUrl:url,readTree:async()=>({status:"observed",category:g.category,expected:76,groupKey:"-3",expanderState:"collapsed",rows:[],hasMore:false}),
    setExpanded:async()=>{current=url.replace("12345678-","22345678-");return "wrong_company";}
  }),false);
  assert.equal(g.vehicles,null);
});

test("short source make and unknown make survive summary and final verified fleet",async()=>{
  const summary=validateSabyVehicleSummary({status:"observed",total:4,groups:[
    {key:"1",category:"Легковые",count:4,labels:["DS, 1967","DS","Марка неизвестна","Марка неизвестна"]}
  ]});
  assert.equal(summary.groups[0].vehicles.length,4);
  const {verifiedSabyVehicleFleet}=await import("../src/sabyVehicleInventory.js");
  const result=verifiedSabyVehicleFleet({status:"verified",count:4,groups:summary.groups});
  assert.equal(result.count,4);
  assert.deepEqual(result.groups[0].vehicles.map(v=>v.year),[1967,null,null,null]);
});


// Real PR177 control: 1657064926, seven passenger cars and one truck.
// The user clicked the exact clickable widget header twice (closing
// the drawer in between). Each click opened the full eight-row fleet.
const partialSummary=()=>validateSabyVehicleSummary({
  status:"observed",total:8,groups:[
    {key:"1",category:"Легковые",count:7,labels:["CHERY TIGGO 8 PRO MAX, 2022","FORD KUGA, 2018","HYUNDAI PALISADE, 2021"]},
    {key:"2",category:"Грузовые",count:1,labels:["MAZ 5551, 2012"]}
  ]
});
const actualPassengerRows=["CHERY TIGGO 8 PRO MAX, 2022","FORD KUGA, 2018","HYUNDAI PALISADE, 2021",
  "LADA 2190 GRANTA 2 SEDAN, 2025","Марка неизвестна","Марка неизвестна","Марка неизвестна"];
function disclosureFixture({mode="first",knownOpen=false}={}){
  let current=url+"&anchor=about",clicks=0,reads=0,time=0;
  const original=current,summary=partialSummary();
  const locator={
    filter:opts=>{
      assert.equal(opts.visible,true);assert.ok(opts.hasText.test("Автопарк компании"));
      assert.ok(!opts.hasText.test("Другой автопарк компании"));
      return locator;
    },
    count:async()=>mode==="duplicate_header"?2:mode==="missing_header"?0:1,
    isVisible:async()=>mode!=="hidden_header",
    click:async()=>{
      clicks++;
      if(mode==="failed")throw Error("PRIVATE");
      if(mode==="wrong_card")current=current.replace("12345678-","22345678-");
      // The confirmed recording needs no SPA route change.
    }
  };
  const page={url:()=>current,locator:selector=>{
    assert.equal(selector,'[data-qa="contractorCard-transport"] span[data-qa="contractorCard-transport__header"].contractor-Dialog-customHeader__clickable');
    return locator;
  }};
  const options={originalUrl:original,summary,knownOpen,
    readSummary:async()=>{
      reads++;
      if(mode==="changed_summary"){
        const changed=partialSummary();changed.count++;return changed;
      }
      return partialSummary();
    },
    readPresence:async()=>mode==="ambiguous"?"ambiguous":
      mode==="already_visible"?"visible":
      mode==="mounted"&&clicks?"mounted":
      mode==="appeared_disappeared"&&clicks&&time===0?"mounted":
      (mode==="first"&&clicks>=1||mode==="delayed"&&clicks>=1&&time>=3200)?"visible":"absent",
    now:()=>time,deadline:175000,wait:async ms=>{time+=ms;}
  };
  return {page,options,get clicks(){return clicks;},get reads(){return reads;},get time(){return time;}};
}
test("exact clickable widget header opens the recorded fleet without an URL change",async()=>{
  for(const mode of ["first","delayed"]){
    const f=disclosureFixture({mode}),r=await openSabyAllVehicleDrawer(f.page,f.options);
    assert.equal(r.opened,true);
    assert.equal(r.attempts,1);assert.equal(f.clicks,1);assert.equal(f.reads,1);
    assert.equal(r.uiChanged,false);assert.equal(r.encountered,true);
    assert.ok(f.time<=7600);
  }
});
test("no speculative toggle on mounted, ambiguous, previously seen or drawer-derived state",async()=>{
  for(const [mode,knownOpen,clicks,opened] of [
    ["mounted",false,1,false],["appeared_disappeared",false,1,false],["ambiguous",false,0,false],
    ["never",true,0,false],["already_visible",false,0,true]
  ]){
    const f=disclosureFixture({mode,knownOpen}),r=await openSabyAllVehicleDrawer(f.page,f.options);
    assert.equal(r.opened,opened,mode);assert.equal(f.clicks,clicks,mode);
    assert.equal(r.encountered,true,mode);
  }
  const f=disclosureFixture();
  const negative={...f.options.summary.groups[0],key:"-1"};
  const r=await openSabyAllVehicleDrawer(f.page,{...f.options,
    summary:{...f.options.summary,groups:[negative]}});
  assert.equal(r.opened,false);assert.equal(f.clicks,0);
});
test("one header click only; changed summary, card, duplicate/absent/hidden header or uncertain click fails closed",async()=>{
  for(const [mode,status,clicks] of [
    ["never","absent_after_wait",1],["changed_summary","summary_changed",0],
    ["wrong_card","route_guard",1],["failed","click_failed",1],
    ["duplicate_header","header_unavailable",0],["missing_header","header_unavailable",0],
    ["hidden_header","header_unavailable",0]
  ]){
    const f=disclosureFixture({mode}),r=await openSabyAllVehicleDrawer(f.page,f.options);
    assert.equal(r.status,status,mode);assert.equal(f.clicks,clicks,mode);
    assert.ok(f.time<=7600);
    assert.doesNotMatch(JSON.stringify(r),/PRIVATE|profile\.saby\.ru/);
  }
});
test("shared inventory verifies all eight video-observed rows only after real opening and preserves partial otherwise",async()=>{
  for(const mode of ["first","never","mounted"]){
    const f=disclosureFixture({mode}),diag=[];let trees=0;
    const r=await collectSabyVehicleInventory(f.page,{
      originalUrl:f.options.originalUrl,readSummary:async()=>partialSummary(),
      sharedCategoryHydration:true,readDrawerPresence:f.options.readPresence,
      wait:f.options.wait,now:f.options.now,onDiagnostic:d=>diag.push(d),
      readTree:async(_p,{expected,category})=>{
        trees++;
        assert.equal(category,"Легковые");assert.equal(expected,7);
        return {status:"observed",expected,category,groupKey:"-1",
          rows:actualPassengerRows.map((label,i)=>({key:String(i+1),label})),hasMore:false};
      },
      collectTree:async(_p,{expected,category,initialSnapshot})=>{
        const verified=validateSabyFleetTreeSnapshot(initialSnapshot,{expected,category});
        assert.equal(verified.status,"valid");
        return {status:"complete",expected,rows:7,vehicles:verified.rows.map(({model,year})=>({model,year}))};
      }
    });
    assert.equal(r.drawerOpened,mode==="first",mode);
    assert.equal(r.drawerAttempted,true,mode);
    assert.equal(r.fleet?.count??null,mode==="first"?8:null,mode);
    assert.equal(trees,mode==="first"?1:0,mode);
    if(mode!=="first")assert.equal(r.partial.groups.length,1);
    else {
      assert.equal(r.fleet.groups[0].vehicles.length,7);
      assert.equal(r.fleet.groups[0].vehicles.filter(v=>v.model==="Марка неизвестна"&&v.year===null).length,3);
      assert.deepEqual(r.trucks.vehicles,[{model:"MAZ 5551",year:2012}]);
    }
    assert.equal(diag[0].reason,"drawer_opening");
    assert.equal(diag[0].opening_target,"widget_header");
    assert.equal(diag[0].drawer_seen,mode==="first",mode);
  }
});
test("presence scanner distinguishes exact wrapper, caption, hidden and ambiguous DOM without raw values",()=>{
  const oldDoc=globalThis.document,oldStyle=globalThis.getComputedStyle;
  let wrappers=[],captions=[],visible=true;
  const caption={getBoundingClientRect:()=>({width:visible?200:0,height:24})};
  const wrapper={contains:x=>x===caption};
  try{
    globalThis.document={querySelectorAll:s=>s.startsWith("[templateforlog")?wrappers:captions};
    globalThis.getComputedStyle=()=>({display:"block",visibility:"visible",opacity:"1"});
    assert.equal(scanSabyVehicleDrawerPresenceDOM(),"absent");
    wrappers=[wrapper];assert.equal(scanSabyVehicleDrawerPresenceDOM(),"mounted");
    captions=[caption];assert.equal(scanSabyVehicleDrawerPresenceDOM(),"visible");
    visible=false;assert.equal(scanSabyVehicleDrawerPresenceDOM(),"mounted");
    captions=[caption,caption];assert.equal(scanSabyVehicleDrawerPresenceDOM(),"ambiguous");
    captions=[caption];wrappers=[{contains:()=>false}];assert.equal(scanSabyVehicleDrawerPresenceDOM(),"ambiguous");
  }finally{
    if(oldDoc===undefined)delete globalThis.document;else globalThis.document=oldDoc;
    if(oldStyle===undefined)delete globalThis.getComputedStyle;else globalThis.getComputedStyle=oldStyle;
  }
});


test("observed missing footer can retry once after releasing a verified summary group",async()=>{
  const make=()=>({
    pending:{key:"-3",category:"Грузовые",count:498,vehicles:null},
    done:{key:"-1",category:"Легковые",count:1,vehicles:[{model:"MODEL",year:null}]},
    unknown:{key:"-5",category:"Спецтехника",count:1,vehicles:null}
  });
  for(const recover of [true,false]){
    const {pending,done,unknown}=make(),actions=[],diag=[];
    let released=false,time=0,attempts=0;
    const ok=await collectSabyPendingVehicleGroups({url:()=>url},[pending],{
      originalUrl:url,deadline:600000,now:()=>time,completedGroups:[done,unknown],
      wait:async ms=>{time+=ms;},
      readTree:async(_p,{category,expected})=>({
        status:"observed",category,expected,groupKey:category===done.category?done.key:pending.key,
        expanderState:category===done.category&&released?"collapsed":"expanded",
        rows:category===done.category&&released?[]:[{key:"1",label:"MODEL"}],
        hasMore:category===pending.category&&released&&recover
      }),
      setExpanded:async(_p,opts)=>{
        assert.equal(opts.category,done.category);assert.equal(opts.expanded,false);
        actions.push(opts.category);released=true;return "clicked";
      },
      collectTree:async(_p,opts)=>{
        attempts++;
        assert.equal(opts.maxClicks,65);
        assert.equal(opts.maxMs,235500);
        assert.equal(opts.initialSnapshot.hasMore,released&&recover);
        if(!released||!recover)return {status:"incomplete",reason:"footer_missing",
          footer_state:"absent",expected:498,rows:1,clicks:0,samples:1,same_company:true};
        return {status:"complete",reason:"complete",expected:498,rows:498,clicks:62,
          samples:125,same_company:true,vehicles:Array.from({length:498},()=>({model:"MODEL",year:null}))};
      },
      onDiagnostic:d=>diag.push(d)
    });
    assert.equal(ok,true);
    assert.deepEqual(actions,[done.category]);
    assert.equal(attempts,2);
    assert.equal(pending.vehicles?.length??null,recover?498:null);
    assert.equal(diag.filter(d=>d.reason==="category_footer_recovery").length,1);
    const final=diag.find(d=>d.reason==="category_collection");
    assert.equal(final.footer_recovery_attempted,true);
    assert.equal(final.click_budget,65);
    assert.equal(final.tree_reason,recover?"complete":"footer_missing");
  }
});

test("footer recovery cannot repeat pagination or collapse a group without verified vehicles",async()=>{
  for(const [clicks,footer_state,complete] of [[1,"absent",true],[0,"button_missing",true],[0,"absent",false]]){
    const g={key:"-3",category:"Грузовые",count:18,vehicles:null};
    const done={key:"-1",category:"Легковые",count:1,vehicles:complete?[{model:"MODEL",year:null}]:null};
    let actions=0,attempts=0;
    const ok=await collectSabyPendingVehicleGroups({url:()=>url},[g],{
      originalUrl:url,completedGroups:[done],wait:async()=>{},
      readTree:async(_p,{category,expected})=>({
        status:"observed",category,expected,groupKey:category===g.category?g.key:done.key,
        expanderState:"expanded",rows:[{key:"1",label:"MODEL"}],hasMore:false
      }),
      setExpanded:async()=>{actions++;return "clicked";},
      collectTree:async()=>{
        attempts++;
        return {status:"incomplete",reason:"footer_missing",footer_state,clicks,expected:g.count,rows:1};
      }
    });
    assert.equal(ok,true);assert.equal(actions,0);assert.equal(attempts,1);
    assert.equal(g.vehicles,null);
  }
});


test("noninteractive exact header can use one independently reconciled accordion index, not ambiguous controls",async()=>{
  for(const mode of ["ok","ambiguous","hidden","wrong_total","wrong_category","wrong_card"]){
    let route=url,recoveries=0,trees=0;
    const summary=partialSummary();
    const page={url:()=>route,locator:selector=>{
      const plain=selector.includes(":not(");
      const target={filter:()=>target,
        count:async()=>plain?1:mode==="ambiguous"?2:mode==="hidden"?1:0,
        isVisible:async()=>mode!=="hidden",
        click:async()=>assert.fail("no speculative header click")};
      return target;
    }};
    const r=await collectSabyVehicleInventory(page,{
      originalUrl:url,readSummary:async()=>partialSummary(),sharedCategoryHydration:true,
      headerNavigationRecovery:true,readDrawerPresence:async()=>"absent",
      recoverNavigation:async(_page,opts)=>{
        recoveries++;
        assert.equal(await opts.readSummary(),null);
        if(mode==="wrong_card")route=url.replace("12345678-","22345678-");
        const index={count:summary.count,groups:summary.groups.map((g,i)=>({...g,key:"-"+(i+1),vehicles:null}))};
        if(mode==="wrong_total")index.count++;
        if(mode==="wrong_category")index.groups[0].category="Спецтехника";
        return {summary:index,drawerOpened:true,navigationAttempted:true};
      },
      wait:async()=>{},readTree:async(_p,{expected,category})=>{
        trees++;
        assert.equal(category,"Легковые");
        return {status:"observed",category,expected,groupKey:"-1",rows:actualPassengerRows.map((label,i)=>({key:String(i+1),label}))};
      },
      collectTree:async(_p,{expected,category,initialSnapshot})=>{
        const checked=validateSabyFleetTreeSnapshot(initialSnapshot,{expected,category});
        assert.equal(checked.status,"valid");
        return {status:"complete",expected,vehicles:checked.rows.map(({model,year})=>({model,year}))};
      }
    });
    assert.equal(recoveries,["ambiguous","hidden"].includes(mode)?0:1,mode);
    assert.equal(trees,mode==="ok"?1:0,mode);
    assert.equal(r.fleet?.count??null,mode==="ok"?8:null,mode);
  }
});
test("partial-fleet retry prioritizes missing categories but requires all fresh rows for a complete fleet",async()=>{
  const summary={count:5,groups:[{key:"1",category:"Легковые",count:2,vehicles:null},
    {key:"2",category:"Грузовые",count:3,vehicles:null}]};
  const visited=[];
  const r=await collectSabyVehicleInventory({url:()=>url},{
    originalUrl:url,readSummary:async()=>summary,sharedCategoryHydration:true,
    retryPriorityCategories:["Грузовые"],readDrawerPresence:async()=>"visible",
    wait:async()=>{},readTree:async(_p,{category,expected})=>({
      status:"observed",category,expected,groupKey:category==="Грузовые"?"-2":"-1",
      rows:[{key:"1",label:"MODEL"}],hasMore:true
    }),
    collectTree:async(_p,{category,expected})=>{
      visited.push(category);
      return {status:"complete",expected,vehicles:Array.from({length:expected},()=>({model:"MODEL",year:null}))};
    }
  });
  assert.deepEqual(visited,["Грузовые","Легковые"]);
  assert.equal(r.fleet.count,5);
});


test("exact same-index retry never exports historical rows as fresh; recoverable failures retain full collection",async()=>{
  for(const mode of ["terminal","recovered","window","changed_index","wrong_company"]){
    let route=url;
    const count=mode==="changed_index"?4:3;
    const summary={count:count+2,groups:[{key:"1",category:"Грузовые",count,vehicles:null},
      {key:"2",category:"Автобусы",count:2,vehicles:null}]};
    const prior={status:"partial",announced_count:5,
      categories:[{category:"Грузовые",count:3},{category:"Автобусы",count:2}],
      groups:[{category:"Грузовые",count:3,vehicles:Array.from({length:3},()=>({model:"MODEL",year:null})),
        observed_at:"2026-11-30T12:00:00Z"}]};
    const visited=[],diag=[];
    let missingAttempts=0;
    const r=await collectSabyVehicleInventory({url:()=>route},{
      originalUrl:url,readSummary:async()=>structuredClone(summary),sharedCategoryHydration:true,
      retryPriorPartial:prior,retryPriorityCategories:["Автобусы"],readDrawerPresence:async()=>"visible",
      wait:async()=>{},onDiagnostic:d=>diag.push(d),
      readTree:async(_p,{category,expected})=>({status:"observed",category,expected,
        groupKey:category==="Грузовые"?"-1":"-2",rows:[{key:"1",label:"MODEL"}],hasMore:true}),
      collectTree:async(_p,{category,expected})=>{
        visited.push(category);
        if(mode==="wrong_company"){route=url.replace("12345678-","22345678-");}
        if(category==="Автобусы"){
          missingAttempts++;
          if(mode==="terminal"||mode==="changed_index")
            return {status:"incomplete",reason:"invalid_model",expected,rows:0,
              observed_rows:expected,row_issue:"no_letters",row_index:0,same_company:true};
          if(mode==="window"&&missingAttempts===1)
            return {status:"incomplete",reason:"footer_missing",expected,rows:1,
              footer_state:"button_missing",clicks:0,same_company:true};
        }
        return {status:"complete",expected,vehicles:Array.from({length:expected},()=>({model:"MODEL",year:null}))};
      }
    });
    if(mode==="terminal"){
      assert.deepEqual(visited,["Автобусы"]);
      assert.equal(r.fleet,null);assert.deepEqual(r.partial.groups,[]);
      assert.equal(diag.find(d=>d.reason==="retry_prior_groups_preserved").vehicles,3);
    }else if(mode==="wrong_company"){
      assert.equal(r.status,"missing");assert.equal(r.partial,null);assert.equal(r.fleet,null);
    }else if(mode==="changed_index"){
      assert.deepEqual(visited,["Автобусы","Грузовые"]);
      assert.equal(r.fleet,null);assert.equal(r.partial.groups[0].count,4);
    }else if(mode==="window"){
      assert.deepEqual(visited,["Автобусы","Грузовые"]);
      assert.equal(r.fleet,null);assert.equal(r.partial.groups[0].count,3);
      assert.equal(diag.some(d=>d.reason==="retry_prior_groups_preserved"),false);
    }else{
      assert.ok(visited.includes("Грузовые"));assert.equal(r.fleet.count,5);
    }
  }
});


test("current-sweep partial retry retains dates, resolves gaps before large historical groups, and never fabricates a fresh whole",async()=>{
  for(const mode of ["invalid_prefix","recovered","window","changed_index","wrong_company"]){
    let route=url;
    const count=mode==="changed_index"?4:3;
    const summary={count:count+2,groups:[{key:"1",category:"Грузовые",count,vehicles:null},
      {key:"2",category:"Автобусы",count:2,vehicles:null}]};
    const prior={status:"partial",announced_count:5,
      categories:[{category:"Грузовые",count:3},{category:"Автобусы",count:2}],
      groups:[{category:"Грузовые",count:3,vehicles:Array.from({length:3},()=>({model:"MODEL",year:null})),
        observed_at:"2026-11-30T12:00:00Z"}]};
    const visited=[],diag=[];
    const r=await collectSabyVehicleInventory({url:()=>route},{
      originalUrl:url,readSummary:async()=>structuredClone(summary),sharedCategoryHydration:true,
      retryPriorPartial:prior,retryCurrentPartial:true,reuseGrowthSnapshot:true,
      retryPriorityCategories:["Автобусы"],readDrawerPresence:async()=>"visible",
      wait:async()=>{},onDiagnostic:d=>diag.push(d),
      readTree:async(_p,{category,expected})=>({status:"observed",category,expected,
        groupKey:category==="Грузовые"?"-1":"-2",rows:[{key:"1",label:"MODEL"}],hasMore:true}),
      collectTree:async(_p,{category,expected,reuseGrowthSnapshot})=>{
        assert.equal(reuseGrowthSnapshot,true);
        visited.push(category);
        if(mode==="wrong_company")route=url.replace("12345678-","22345678-");
        if(category==="Автобусы"&&["invalid_prefix","changed_index","window"].includes(mode))
          return {status:"incomplete",reason:mode==="window"?"footer_missing":"invalid_model",expected,rows:1,
            observed_rows:1,same_company:true};
        return {status:"complete",expected,vehicles:Array.from({length:expected},()=>({model:"MODEL",year:null}))};
      }
    });
    if(["invalid_prefix","window"].includes(mode)){
      assert.deepEqual(visited,["Автобусы"]);
      assert.equal(r.fleet,null);assert.deepEqual(r.partial.groups,[]);
      assert.equal(diag.find(d=>d.policy==="current_sweep").vehicles,3);
    }else if(mode==="wrong_company"){
      assert.equal(r.status,"missing");assert.equal(r.partial,null);
    }else if(mode==="changed_index"){
      assert.deepEqual(visited,["Автобусы","Грузовые"]);
      assert.equal(r.fleet,null);assert.equal(r.partial.groups[0].count,4);
    }else{
      assert.deepEqual(visited,["Автобусы","Грузовые"]);
      assert.equal(r.fleet.count,5);
    }
  }
});
