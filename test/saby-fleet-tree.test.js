import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  sabyFleetTreeFooterKey,parseSabyFleetTreeRow,
  validateSabyFleetTreeSnapshot,safeSabyFleetTreeReport,
  collectSabyFleetTree,readSabyFleetTree,setSabyFleetCategoryExpanded,sabyFleetExpansionBudget,revealSabyFleetFooter
} from "../src/sabyFleetTree.js";
import {safeSabyFleetFailure} from "../src/sabyFleetDiagnostic.js";

const firstParty="https://profile.saby.ru/page/contractor-info"+
  "?anchor=about&tab=all&page=public&local=false&"+
  "id=964bc800-1cfc-11e0-a3db-00732e102283";
const otherCompany=firstParty.replace("964bc800","264bc800");

// Derived from the USER-PROVIDED real Wasaby DOM, but anonymized:
//  [item-key=-3] = Грузовые 220
//  [item-parent-key=-3][item-key=22014723] = vehicle model
//  [item-key=node-footer--3] [data-qa=navigation-button]
//    > [title=Ещё] (the title is on the CHILD, not the button).
const labels=[
  "FAW CA3250, 2024","KAMAZ 43118, 2022",
  "KAMAZ 43118, 2022","КАМАЗ K3456",
  "MAZ 5340, 2013","SCANIA P, 2020"
];
const makeRows=n=>Array.from({length:n},(_,i)=>({
  key:String(22014723+i),
  label:labels[i%labels.length]
}));
const raw=(n,{category="-3",hasMore=true,expected=220}={})=>({
  status:"observed",expected,groupKey:category,
  footerKey:"node-footer-"+category,
  hasMore,rows:makeRows(n)
});
function fakeBrowser({counts=[24,40,102,164,220],
  expected=220,changeRouteAfter=-1,category="-3",
  footerMissing=false,wrongPrefix=false}={}){
  let clicks=0,reads=0,navs=0;
  let route=firstParty;
  const page={
    url:()=>route,
    locator:selector=>{
      assert.ok(selector.includes('[item-key="node-footer-'+category+'"]'),
        selector);
      assert.match(selector,/\[data-qa="navigation-button"\]/);
      assert.match(selector,/:has\(\[title="Ещё"\]\)/);
      navs++;
      return {
        count:async()=>1,
        click:async()=>{
          clicks++;
          if(clicks===changeRouteAfter)route=otherCompany;
        }
      };
    }
  };
  const read=async (_page,{expected:requested})=>{
    assert.equal(requested,expected);
    reads++;
    const size=counts[Math.min(clicks,counts.length-1)];
    const rows=makeRows(size);
    if(wrongPrefix&&clicks>=1)rows[0].key="different-first-id";
    return {status:"observed",expected,groupKey:category,
      footerKey:"node-footer-"+category,
      hasMore:!footerMissing,rows};
  };
  return {page,read,
    get clicks(){return clicks;},
    get reads(){return reads;},
    get navs(){return navs;}};
}

test("real Saby category footer keys are dynamic; title=Ещё is on a child",()=>{
  assert.equal(sabyFleetTreeFooterKey("-3"),"node-footer--3");
  assert.equal(sabyFleetTreeFooterKey("-1"),"node-footer--1");
  assert.equal(sabyFleetTreeFooterKey("-125"),"node-footer--125");
  for(const x of ["3","",null,"node-footer--3","-a"])
    assert.equal(sabyFleetTreeFooterKey(x),null);
  const src=fs.readFileSync(new URL("../src/sabyFleetTree.js",import.meta.url),"utf8");
  assert.ok(src.includes(`[data-qa="item"][item-parent-key="'+key+'"][item-key]`));
  assert.match(src,/\[data-qa="item"\]\[item-key\]/);
  assert.match(src,/\[data-qa="navigation-button"\]/);
  assert.match(src,/\[title="Ещё"\]/);
  assert.match(src, /controls-BigSeparator__collapsed/);
  assert.match(src,/:scope > div:first-child/);
  assert.doesNotMatch(src, /page\.mouse\.click\(/);
  assert.doesNotMatch(src, /scrollTop\s*=/);
});

test("every Saby item-key is a distinct truck even with identical model and year",()=>{
  const snapshot=raw(6);
  const out=validateSabyFleetTreeSnapshot(snapshot,{expected:220});
  assert.equal(out.status,"valid");
  assert.equal(out.rows.length,6);
  assert.deepEqual(out.rows[1],{
    key:"22014724",model:"KAMAZ 43118",year:2022
  });
  assert.deepEqual(out.rows[2],{
    key:"22014725",model:"KAMAZ 43118",year:2022
  });
  assert.deepEqual(out.rows[3],{
    key:"22014726",model:"КАМАЗ K3456",year:null
  });
  assert.notEqual(out.rows[1].key,out.rows[2].key);
});

test("VIN and GRZ metadata are NOT separate items; model without year stays valid",()=>{
  assert.deepEqual(parseSabyFleetTreeRow({
    key:"775557",label:"КАМАЗ K3456"
  }),{key:"775557",model:"КАМАЗ K3456",year:null});
  assert.equal(parseSabyFleetTreeRow({
    key:"775559",label:"VIN: MOCK_VIN"
  }),null);
  assert.equal(parseSabyFleetTreeRow({
    key:"775558",label:"ГРЗ ТС: MOCK_PLATE"
  }),null);
  assert.equal(parseSabyFleetTreeRow({
    key:"node-footer--3",label:"FAW CA3250, 2024"
  }),null);
  assert.equal(parseSabyFleetTreeRow({
    key:"something",label:"..."
  }),null);
  const withMetadata=raw(6);
  withMetadata.rows[3].label="VIN: MOCK_VIN";
  assert.equal(validateSabyFleetTreeSnapshot(
    withMetadata,{expected:220}).reason,"invalid_model");
});

test("reject duplicate IDs, replaced first-page records, wrong parent group and false 220th item",()=>{
  const x=raw(6);x.rows[1].key=x.rows[0].key;
  assert.equal(validateSabyFleetTreeSnapshot(x,{expected:220}).reason,
    "duplicate_item_key");
  const base=validateSabyFleetTreeSnapshot(raw(6),{expected:220});
  const newer=raw(7);newer.rows[0].key="12345";
  assert.equal(validateSabyFleetTreeSnapshot(newer,{
    expected:220,previousRows:base.rows,
    previousGroupKey:base.groupKey
  }).reason,"row_prefix_changed");
  assert.equal(validateSabyFleetTreeSnapshot(raw(7,{category:"-4"}),{
    expected:220,previousRows:base.rows,
    previousGroupKey:base.groupKey
  }).reason,"invalid_group_key");
  const bogus=raw(220);bogus.rows[219].label="VIN: FAKE_VEHICLE_220";
  assert.equal(validateSabyFleetTreeSnapshot(bogus,{expected:220}).reason,
    "invalid_model");
});

test("controlled semantic clicks expand exact 24->40->102->164->220 without geometric probes",async()=>{
  const m=fakeBrowser();
  const res=await collectSabyFleetTree(m.page,{
    expected:220,originalUrl:firstParty,read:m.read,
    wait:async()=>{},maxClicks:20,maxMs:80000
  });
  assert.equal(res.status,"complete");
  assert.equal(res.reason,"complete");
  assert.equal(res.rows,220);
  assert.equal(res.clicks,4);
  assert.equal(m.clicks,4);
  assert.equal(m.navs,4);
  assert.equal(res.same_company,true);
  assert.equal(res.vehicles.length,220);
  assert.equal(Object.keys(res.vehicles[0]).sort().join(","),"model,year");
  assert.deepEqual(res.vehicles[1],res.vehicles[2]);
  assert.equal(res.vehicles[3].year,null);
});

test("category key is read from current DOM, never hard-coded -3",async()=>{
  const m=fakeBrowser({counts:[219,220],category:"-6"});
  const res=await collectSabyFleetTree(m.page,{
    expected:220,originalUrl:firstParty,read:m.read,
    wait:async()=>{}
  });
  assert.equal(res.status,"complete");
  assert.equal(m.clicks,1);
});

test("no further click if footer missing or list stops changing",async()=>{
  const missing=fakeBrowser({counts:[24,40],footerMissing:true});
  const a=await collectSabyFleetTree(missing.page,{
    expected:220,originalUrl:firstParty,read:missing.read,
    wait:async()=>{}
  });
  assert.equal(a.reason,"footer_missing");
  assert.equal(missing.clicks,0);
  assert.equal(a.vehicles,null);
  const stale=fakeBrowser({counts:[40,40]});
  const b=await collectSabyFleetTree(stale.page,{
    expected:220,originalUrl:firstParty,read:stale.read,
    wait:async()=>{},maxPolls:3
  });
  assert.equal(b.reason,"no_growth");
  assert.equal(stale.clicks,1);
  assert.equal(b.vehicles,null);
});

test("strict prefix and same-company continuity abort on replacement or route change",async()=>{
  const swapped=fakeBrowser({counts:[40,102],wrongPrefix:true});
  const a=await collectSabyFleetTree(swapped.page,{
    expected:220,originalUrl:firstParty,read:swapped.read,
    wait:async()=>{}
  });
  assert.equal(a.reason,"row_prefix_changed");
  assert.equal(swapped.clicks,1);
  assert.equal(a.vehicles,null);
  const changed=fakeBrowser({counts:[40,102],
    changeRouteAfter:1});
  const b=await collectSabyFleetTree(changed.page,{
    expected:220,originalUrl:firstParty,read:changed.read,
    wait:async()=>{}
  });
  assert.equal(b.reason,"wrong_company");
  assert.equal(changed.clicks,1);
  assert.equal(b.same_company,false);
  assert.equal(b.vehicles,null);
});

test("hard click limit and bad category count never complete an unverified fleet",async()=>{
  const m=fakeBrowser({counts:[24,40,102,164,220]});
  const x=await collectSabyFleetTree(m.page,{
    expected:220,originalUrl:firstParty,read:m.read,
    maxClicks:2,wait:async()=>{}
  });
  assert.equal(x.reason,"click_limit");
  assert.equal(x.clicks,2);
  assert.equal(m.clicks,2);
  assert.equal(x.vehicles,null);
  assert.equal(validateSabyFleetTreeSnapshot(
    raw(220,{expected:221}),{expected:220}
  ).reason,"truck_count_mismatch");
});

test("strict first-party route required before any DOM read or control interaction",async()=>{
  let readCalls=0,clicks=0;
  const evil={url:()=>"https://evil.example/page/contractor-info",
    locator:()=>{clicks++;return {};}};
  const x=await collectSabyFleetTree(evil,{
    expected:220,originalUrl:firstParty,
    read:async()=>{readCalls++;return raw(220);}
  });
  assert.equal(x.status,"incomplete");
  assert.equal(x.vehicles,null);
  assert.equal(readCalls,0);
  assert.equal(clicks,0);
  let evaluated=0;
  const out=await readSabyFleetTree({
    url:()=>"https://evil.example/page/contractor-info",
    evaluate:async()=>{evaluated++;}
  },{expected:220});
  assert.equal(out.reason,"invalid_setup");
  assert.equal(evaluated,0);
});

test("all log/report fields are sanitized: no item IDs, models, VIN, phones or card URLs",()=>{
  const p=safeSabyFleetTreeReport({
    status:"incomplete",reason:"footer_missing",
    expected:220,rows:164,clicks:3,samples:7,
    same_company:true,
    vehicles:[{key:"PRIVATE",model:"KAMAZ 43118",year:2020}],
    vin:"SECRET_VIN",phone:"+79000000000",
    profile_url:"https://profile.saby.ru/SECRET"
  });
  assert.deepEqual(p,{
    status:"incomplete",reason:"footer_missing",expected:220,
    rows:164,clicks:3,samples:7,same_company:true
  });
  const x=safeSabyFleetFailure({
    phase:"vehicles",reason:"vehicle_rows_incomplete",
    fleet_tree:{...p,hiddenSecret:"SECRET"}
  });
  assert.deepEqual(x.fleet_tree,p);
  assert.doesNotMatch(JSON.stringify(x),
    /PRIVATE|KAMAZ|SECRET|79000000000|profile_url/);
});

test("semantic collector requires explicit smoke or gated production selection; legacy mode remains",()=>{
  const src=fs.readFileSync(
    new URL("../src/sabyBrowser.js",import.meta.url),"utf8");
  assert.match(src,/if\(shouldUseSabyFleetTree\(settings\)\) \{/);
  assert.match(src,/fleetTreeProductionOptIn:sabyFleetTreeProductionEnabled\(env\)/);
  assert.match(src,/collectSabyFleetTree\(page/);
  assert.match(src,/structured\.status==="complete"/);
  assert.match(src,/Unchanged Stage12 behavior for nonexperimental runs/);
  assert.match(src,/settings\.publicIdentityFallback===true/);
});


test("open drawer discovery must be explicit and still require same first-party verified route",async()=>{
  let evaluations=0;
  const page={url:()=>firstParty,evaluate:async(_fn,args)=>{
    evaluations++;assert.equal(args.discover,true);assert.equal(args.expected,undefined);
    return raw(2,{expected:2,hasMore:false});
  }};
  assert.equal((await readSabyFleetTree(page,{})).reason,"invalid_setup");
  assert.equal(evaluations,0);
  const observed=await readSabyFleetTree(page,{discoverCount:true});
  assert.equal(observed.expected,2);
  assert.equal(evaluations,1);
});

test("open drawer fallback discovers exact count, validates again and expands only that category",async()=>{
  const {recoverSabyFleetFromOpenDrawer}=await import("../src/sabyFleetTree.js");
  const m=fakeBrowser({counts:[2,4],expected:4});
  let discovered=0;
  const read=async(p,options)=>{
    if(options.discoverCount){discovered++;return raw(2,{expected:4});}
    return m.read(p,options);
  };
  const out=await recoverSabyFleetFromOpenDrawer(m.page,{originalUrl:firstParty,read,wait:async()=>{}});
  assert.equal(discovered,1);assert.equal(out.status,"complete");
  assert.equal(out.expected,4);assert.equal(out.vehicles.length,4);assert.equal(m.clicks,1);
});

test("open drawer fallback never treats absent or ambiguous trucks as confirmed zero",async()=>{
  const {recoverSabyFleetFromOpenDrawer}=await import("../src/sabyFleetTree.js");
  for(const snapshot of [{status:"invalid",reason:"truck_category_missing"},
    {status:"invalid",reason:"truck_category_ambiguous"},raw(0,{expected:0}),
    raw(1,{expected:6000})]){
    const result=await recoverSabyFleetFromOpenDrawer({url:()=>firstParty},{
      originalUrl:firstParty,read:async()=>snapshot,
      collect:async()=>assert.fail("invalid snapshot cannot collect")
    });
    assert.equal(result.status,"incomplete");assert.equal(result.vehicles,null);
  }
});

test("discovered complete drawer still requires fresh matching count and ordered rows",async()=>{
  const {recoverSabyFleetFromOpenDrawer}=await import("../src/sabyFleetTree.js");
  for(const changed of [raw(2,{expected:3}),raw(2,{expected:2,category:"-7"}),
    {...raw(2,{expected:2}),rows:[{key:"replacement",label:"КАМАЗ 5490"},raw(2).rows[1]]}]){
    let reads=0;
    const out=await recoverSabyFleetFromOpenDrawer({url:()=>firstParty,
      locator:()=>assert.fail("no click on changed tree")},{
      originalUrl:firstParty,read:async()=>++reads===1?raw(2,{expected:2}):changed
    });
    assert.equal(out.status,"incomplete");assert.equal(out.vehicles,null);assert.equal(reads,2);
  }
});
test("route changes during drawer discovery prohibit all further reads and clicks",async()=>{
  const {recoverSabyFleetFromOpenDrawer}=await import("../src/sabyFleetTree.js");
  let route=firstParty;
  const result=await recoverSabyFleetFromOpenDrawer({url:()=>route},{
    originalUrl:firstParty,read:async()=>{route=otherCompany;return raw(1,{expected:1});},
    collect:async()=>assert.fail("changed company")
  });
  assert.equal(result.reason,"wrong_company");assert.equal(result.vehicles,null);
});

test("temporary tree remount after one footer action keeps the exact old prefix and does not issue another click",async()=>{
  const m=fakeBrowser({counts:[24,220]});
  let remounts=0;
  const r=await collectSabyFleetTree(m.page,{expected:220,originalUrl:firstParty,
    read:async(...args)=>m.clicks===1&&remounts++<2?
      {status:"invalid",reason:"tree_missing"}:m.read(...args),
    wait:async()=>{},maxPolls:4});
  assert.equal(r.status,"complete");
  assert.equal(m.clicks,1);
  assert.equal(r.rows,220);
});
test("transient remount never authorizes a changed prefix or another company's rows",async()=>{
  const m=fakeBrowser({counts:[24,220],wrongPrefix:true});
  let remounts=0;
  const r=await collectSabyFleetTree(m.page,{expected:220,originalUrl:firstParty,
    read:async(...args)=>m.clicks===1&&remounts++===0?
      {status:"invalid",reason:"read_failed"}:m.read(...args),
    wait:async()=>{}});
  assert.equal(r.reason,"row_prefix_changed");
  assert.equal(r.vehicles,null);
  assert.equal(m.clicks,1);
});

test("real collapsed/expanded classes gate one fresh category-specific expander action",async()=>{
  let state="collapsed",clicks=0,route=firstParty,selectorLog=[];
  const loc={filter:()=>loc,locator:s=>{selectorLog.push(s);return loc;},
    count:async()=>1,isVisible:async()=>true,click:async()=>{clicks++;state="expanded";}};
  const page={url:()=>route,locator:s=>{selectorLog.push(s);return loc;}};
  const read=async()=>({...raw(0,{expected:76,hasMore:false,category:"-3"}),
    category:"Грузовые",expanderState:state});
  const args={originalUrl:firstParty,category:"Грузовые",expected:76,groupKey:"-3",expanded:true,read};
  assert.equal(await setSabyFleetCategoryExpanded(page,args),"clicked");
  assert.equal(clicks,1);
  assert.ok(selectorLog.some(s=>s.includes('templateforlog="ContractorCard/Cards/transportCard:All"')));
  assert.ok(selectorLog.some(s=>s.includes('item-key="-3"')));
  assert.ok(selectorLog.some(s=>s.includes('[data-qa="item-expander"].controls-TreeGrid__row-expander_collapsed')));
  assert.equal(await setSabyFleetCategoryExpanded(page,args),"already");
  assert.equal(clicks,1);
  state="unknown";assert.equal(await setSabyFleetCategoryExpanded(page,args),"unavailable");
  state="collapsed";
  assert.equal(await setSabyFleetCategoryExpanded(page,{...args,expected:75}),"unavailable");
  assert.equal(await setSabyFleetCategoryExpanded(page,{...args,groupKey:"-5"}),"unavailable");
  assert.equal(await setSabyFleetCategoryExpanded(page,{...args,category:"Легковые"}),"unavailable");
  assert.equal(await setSabyFleetCategoryExpanded(page,{...args,read:async()=>({...await read(),rows:makeRows(1)})}),"unavailable");
  assert.equal(await setSabyFleetCategoryExpanded(page,{...args,read:async()=>{route=otherCompany;return read();}}),"wrong_company");
  assert.equal(clicks,1);
});
test("collapsed header with contradictory loaded rows is not a valid data seed",()=>{
  assert.equal(validateSabyFleetTreeSnapshot({...raw(1),expanderState:"collapsed"},{expected:220}).reason,"category_state_conflict");
});

test("actual drawer DOM shape distinguishes exact collapsed, expanded and contradictory expander classes",async()=>{
  const make=(options={})=>{
    const nodes=options.nodes||{};
    return {textContent:options.text||"",getAttribute:k=>options.attrs?.[k]??null,
      querySelectorAll:s=>nodes[s]||[],querySelector:s=>(nodes[s]||[])[0]||null,
      classList:{contains:c=>(options.classes||[]).includes(c)},
      getBoundingClientRect:()=>options.rect||{width:24,height:24,right:950},
      closest:s=>options.template&&s==='[templateforlog="ContractorCard/Cards/transportCard:All"]'?{}:null};
  };
  const pageFor=(state,{duplicate=false,wrongDrawer=false,hidden=false,contradiction=false,partialClass=false,compact=false,offscreen=false,noList=false,extraList=false}={})=>{
    const head=make({text:"Грузовые"}),num=make({text:"76"});
    const classes=["controls-TreeGrid__row-expander_"+state];
    if(!partialClass)classes.push("controls-TreeGrid__row-expander_hiddenNode_default_"+state);
    if(contradiction)classes.push("controls-TreeGrid__row-expander_"+(state==="collapsed"?"expanded":"collapsed"));
    const expander=make({classes,rect:hidden?{width:0,height:0,right:950}:undefined});
    const group=make({attrs:{"item-key":"-3"},classes:["controls-Tree__item"],nodes:{
      ".controls-fontsize-2xl":[head],".controls-DecoratorNumber":[num],
      '[data-qa="item-expander"]':duplicate?[expander,expander]:[expander]}});
    const rows=state==="expanded"?[make({attrs:{"item-key":"123"},nodes:{
      ".controls-margin_left-2xs.controls-padding_left-3xl":[make({nodes:{
        ":scope > div:first-child":[make({text:"MODEL, 2023"})]}})]}})]:[];
    const list=make({nodes:{
      '[data-qa="item"][item-key]:not([item-parent-key])':[group],
      '[data-qa="item"][item-parent-key="-3"][item-key]':rows}});
    const panel=make({template:!wrongDrawer,rect:compact?
      {width:210,height:240,left:offscreen?-300:100,right:offscreen?-90:310,top:50,bottom:290}:
      {width:600,height:500,right:1000},
      nodes:{".controls-ListViewV":noList?[]:extraList?[list,list]:[list],
        ".controls-StackTemplate__caption [title]":[make({attrs:{title:"Автопарк"}})]}});
    const doc=make({nodes:{".controls-StackTemplate-content":[panel]}});
    return {url:()=>firstParty,evaluate:async(fn,args)=>{
      const vm=await import("node:vm");
      return vm.runInNewContext("("+fn.toString()+")(args)",{args,document:doc,innerWidth:1000,innerHeight:800,
        getComputedStyle:()=>({display:"block",visibility:"visible",opacity:"1"})});
    }};
  };
  const read=async(state,opts)=>await readSabyFleetTree(pageFor(state,opts),{expected:76,category:"Грузовые"});
  const collapsed=await read("collapsed");
  assert.equal(collapsed.expanderState,"collapsed");assert.equal(collapsed.rows.length,0);
  const expanded=await read("expanded");
  assert.equal(expanded.expanderState,"expanded");assert.equal(expanded.rows.length,1);
  for(const opts of [{duplicate:true},{wrongDrawer:true},{hidden:true},{contradiction:true},{partialClass:true}]){
    assert.equal((await read("collapsed",opts)).expanderState,"unknown");
  }
  assert.equal((await read("expanded",{compact:true})).status,"observed");
  assert.equal((await read("expanded",{compact:true,wrongDrawer:true})).reason,"tree_missing");
  assert.equal((await read("expanded",{compact:true,offscreen:true})).reason,"tree_missing");
  assert.equal((await read("expanded",{noList:true})).detail,"list_missing");
  assert.equal((await read("expanded",{extraList:true})).detail,"list_ambiguous");
});

// Anonymized rows derived from the two supplied exact source snapshots.
test("DS and unknown make retain four distinct source vehicles, including absent year",()=>{
  const models=["DS, 1967","DS","Марка неизвестна","Марка неизвестна"];
  const rows=models.map((label,i)=>({key:String(i+1),label}));
  const checked=validateSabyFleetTreeSnapshot({
    status:"observed",expected:4,category:"Легковые",groupKey:"-1",
    rows,hasMore:false,footerKey:"node-footer--1"
  },{expected:4,category:"Легковые"});
  assert.equal(checked.status,"valid");
  assert.deepEqual(checked.rows.map(({model,year})=>({model,year})),[
    {model:"DS",year:1967},{model:"DS",year:null},
    {model:"Марка неизвестна",year:null},{model:"Марка неизвестна",year:null}
  ]);
  for(const label of ["A","XX","VIN","ГРЗ","Ещё","DS…"])
    assert.equal(parseSabyFleetTreeRow({key:"1",label}),null);
});


test("observed eight-row batches can grow beyond 168 without changing small or explicit legacy budgets",async()=>{
  assert.deepEqual(sabyFleetExpansionBudget(168),{maxClicks:20,maxMs:175000});
  assert.deepEqual(sabyFleetExpansionBudget(498),{maxClicks:65,maxMs:235500});
  assert.deepEqual(sabyFleetExpansionBudget(706),{maxClicks:91,maxMs:326500});
  assert.deepEqual(sabyFleetExpansionBudget(35000),{maxClicks:160,maxMs:600000});
  for(const n of [undefined,0,-1,NaN,35001,"498"]){
    assert.deepEqual(sabyFleetExpansionBudget(n),{maxClicks:20,maxMs:175000});
  }
  for(const expected of [319,380,498,706]){
    const counts=Array.from({length:Math.ceil(expected/8)},(_,i)=>Math.min(expected,(i+1)*8));
    let time=0;
    const m=fakeBrowser({counts,expected});
    const result=await collectSabyFleetTree(m.page,{expected,originalUrl:firstParty,
      ...sabyFleetExpansionBudget(expected),read:m.read,now:()=>time,
      wait:async ms=>{time+=ms;}});
    assert.equal(result.status,"complete");
    assert.equal(result.rows,expected);
    assert.equal(result.vehicles.length,expected);
    assert.equal(result.clicks,counts.length-1);
    assert.equal(m.clicks,result.clicks);
    assert.ok(result.clicks>20);
    const legacy=fakeBrowser({counts,expected});
    const stopped=await collectSabyFleetTree(legacy.page,{expected,originalUrl:firstParty,
      read:legacy.read,wait:async()=>{}});
    assert.equal(stopped.reason,"click_limit");
    assert.equal(stopped.rows,168);
    assert.equal(stopped.vehicles,null);
  }
});

test("extended budget cannot override a changed route or ordered prefix after 20 pages",async()=>{
  const expected=498,counts=Array.from({length:63},(_,i)=>Math.min(expected,(i+1)*8));
  const route=fakeBrowser({counts,expected,changeRouteAfter:22});
  const opts={expected,originalUrl:firstParty,...sabyFleetExpansionBudget(expected),wait:async()=>{}};
  const lost=await collectSabyFleetTree(route.page,{...opts,read:route.read});
  assert.equal(lost.reason,"wrong_company");
  assert.equal(lost.clicks,22);
  assert.equal(lost.vehicles,null);
  const changed=fakeBrowser({counts,expected});
  const prefix=await collectSabyFleetTree(changed.page,{...opts,read:async(...args)=>{
    const x=await changed.read(...args);
    if(changed.clicks>=22)x.rows[0].key="unexpected-first";
    return x;
  }});
  assert.equal(prefix.reason,"row_prefix_changed");
  assert.equal(prefix.clicks,22);
  assert.equal(prefix.vehicles,null);
});

test("extended budget still stops at hard cap, no growth and real remaining time",async()=>{
  const expected=5000,counts=Array.from({length:700},(_,i)=>Math.min(expected,(i+1)*8));
  const cap=fakeBrowser({counts,expected});
  const result=await collectSabyFleetTree(cap.page,{expected,originalUrl:firstParty,
    maxClicks:9999,maxMs:9999999,read:cap.read,wait:async()=>{}});
  assert.equal(result.reason,"click_limit");
  assert.equal(result.clicks,160);
  assert.equal(result.rows,1288);
  assert.equal(result.vehicles,null);
  assert.ok(result.samples>300,"telemetry must not clip old limits");
  let time=0;
  const timeLimited=fakeBrowser({counts,expected});
  const stopped=await collectSabyFleetTree(timeLimited.page,{expected,originalUrl:firstParty,
    read:timeLimited.read,maxClicks:160,maxMs:300,now:()=>time,
    wait:async ms=>{time+=ms;}});
  assert.equal(stopped.reason,"time_limit");
  assert.equal(timeLimited.clicks,1);
  assert.equal(time,300);
  assert.equal(stopped.vehicles,null);
});

test("missing-footer and invalid-model diagnostics expose only structural reasons, not private labels",async()=>{
  const expected=498,m=fakeBrowser({counts:[16,24],expected});
  const common={expected,originalUrl:firstParty,wait:async()=>{}};
  const absent=await collectSabyFleetTree(m.page,{...common,read:async(...args)=>({
    ...await m.read(...args),hasMore:false,footerState:"absent"})});
  assert.equal(absent.reason,"footer_missing");
  assert.equal(absent.footer_state,"absent");
  assert.equal(m.clicks,0);
  for(const [label,issue] of [["","missing_label"],["X","short_label"],["VIN SECRET_123","non_model_label"],["MODEL…","truncated_label"],["1234567","no_letters"]]){
    const result=await collectSabyFleetTree(m.page,{...common,read:async(...args)=>{
      const x=await m.read(...args);x.rows[1].label=label;return x;
    }});
    assert.equal(result.reason,"invalid_model");
    assert.equal(result.row_issue,issue);
    assert.equal(result.row_index,1);
    assert.equal(result.vehicles,null);
    assert.doesNotMatch(JSON.stringify(result),/SECRET_123|1234567|MODEL…/);
  }
  const unsafe=safeSabyFleetTreeReport({footer_state:"SECRET",row_issue:"SECRET"});
  assert.equal(Object.hasOwn(unsafe,"footer_state"),false);
  assert.equal(Object.hasOwn(unsafe,"row_issue"),false);
});


test("observed MG make is valid; arbitrary short or numeric metadata still fails",()=>{
  assert.deepEqual(parseSabyFleetTreeRow({key:"987",label:"MG"}),{key:"987",model:"MG",year:null});
  assert.deepEqual(parseSabyFleetTreeRow({key:"987",label:"MG, 2025"}),{key:"987",model:"MG",year:2025});
  for(const label of ["X","AB","123456","123456, 2025","VIN 1234"]){
    assert.equal(parseSabyFleetTreeRow({key:"987",label}),null,label);
  }
});

test("empty footer recovery accepts only fresh prefix growth or a newly mounted semantic button",async()=>{
  for(const mode of ["growth","button","stale","prefix","route"]){
    let route=firstParty,scrolled=0,clicked=0,time=0;
    const expected=18;
    const page={url:()=>route,locator:selector=>{
      assert.match(selector,/node-footer--3/);
      assert.match(selector,/:has\(\[title="Ещё"\]\)/);
      return {count:async()=>1,click:async()=>{clicked++;}};
    }};
    const read=async()=>{
      const count=clicked||scrolled&&mode==="growth"?18:14;
      const snapshot=raw(count,{expected,hasMore:mode==="button"&&scrolled>0&&!clicked});
      snapshot.expanderState="expanded";
      snapshot.footerState=snapshot.hasMore?"ready":"button_missing";
      if(mode==="prefix"&&scrolled)snapshot.rows[0].key="wrong";
      return snapshot;
    };
    const result=await collectSabyFleetTree(page,{expected,originalUrl:firstParty,read,
      now:()=>time,wait:async ms=>{time+=ms;},maxPolls:3,
      revealFooter:async(_p,args)=>{
        assert.equal(args.groupKey,"-3");assert.equal(args.expected,18);
        scrolled++;
        if(mode==="route")route=otherCompany;
        return "scrolled";
      }});
    assert.equal(scrolled,1,mode);
    assert.equal(clicked,mode==="button"?1:0,mode);
    if(["growth","button"].includes(mode)){
      assert.equal(result.status,"complete");
      assert.equal(result.vehicles.length,18);
      assert.equal(result.scroll_moves,1);
    }else{
      assert.equal(result.vehicles,null);
      assert.equal(result.reason,{stale:"footer_missing",prefix:"row_prefix_changed",route:"wrong_company"}[mode]);
    }
  }
});

test("empty footer scroll targets only its typed drawer, exact group and observed vertical scroll",async()=>{
  const make=(opts={})=>({
    isConnected:true,textContent:opts.text||"",children:opts.children||[],
    classList:{contains:c=>(opts.classes||[]).includes(c)},
    getBoundingClientRect:()=>opts.rect||{width:600,height:874,top:51,bottom:925},
    getAttribute:k=>opts.attrs?.[k]??null,
    querySelectorAll:s=>opts.nodes?.[s]||[],
    contains:e=>opts.contains?.includes(e)??false
  });
  const create=(mode)=>{
    const footer=make({classes:["controls-Tree__nodeFooter"],
      children:mode==="nonempty"?[{}]:[],rect:{width:600,height:0,top:mode==="above"?-20:1020,bottom:mode==="above"?-20:1020}});
    const scroller=Object.assign(make({contains:[footer]}),{
      scrollTop:mode==="above"?95:0,scrollHeight:969,clientHeight:874
    });
    const group=make({nodes:{
      ".controls-fontsize-2xl":[make({text:"Грузовые"})],
      ".controls-DecoratorNumber":[make({text:mode==="wrong_count"?"17":"18"})],
      '[data-qa="item-expander"]':[make({classes:["controls-TreeGrid__row-expander_expanded",
        "controls-TreeGrid__row-expander_hiddenNode_default_expanded"]})]
    }});
    const list=make({nodes:{
      '[data-qa="item"][item-key="-3"].controls-Tree__item:not([item-parent-key])':[group],
      '[data-qa="item"][item-key="node-footer--3"]':mode==="duplicate"?[footer,footer]:[footer],
      '[data-qa="item"][item-parent-key="-3"][item-key]':Array.from({length:14},()=>({}))
    }});
    list.closest=s=>s.includes("scroll_vertical")?scroller:null;
    const panel=make({contains:mode==="foreign_scroller"?[]:[scroller],
      nodes:{".controls-ListViewV":[list],
      ".controls-StackTemplate__caption [title]":[make({attrs:{title:"Автопарк"}})]}});
    const document={querySelectorAll:s=>s.includes("transportCard:All")?[panel]:[]};
    const page={url:()=>firstParty,evaluate:async(fn,args)=>{
      const vm=await import("node:vm");
      return vm.runInNewContext("("+fn.toString()+")(args)",{args,document,
        getComputedStyle:()=>({display:"block",visibility:"visible",opacity:"1"})});
    }};
    return {page,scroller};
  };
  for(const mode of ["ok","above","wrong_count","duplicate","nonempty","foreign_scroller"]){
    const x=create(mode);
    const status=await revealSabyFleetFooter(x.page,{originalUrl:firstParty,category:"Грузовые",expected:18,groupKey:"-3"});
    assert.equal(status,["ok","above"].includes(mode)?"scrolled":"unavailable",mode);
    assert.equal(x.scroller.scrollTop,mode==="ok"?95:0,mode);
  }
});


test("append snapshot reuse avoids redundant full reads, retains final fresh proof and detects changed prefix",async()=>{
  const old=fakeBrowser({counts:[8,16,24,32,40],expected:40});
  const fresh=fakeBrowser({counts:[8,16,24,32,40],expected:40});
  const run=(x,reuse)=>collectSabyFleetTree(x.page,{expected:40,originalUrl:firstParty,
    read:x.read,wait:async()=>{},reuseGrowthSnapshot:reuse});
  const a=await run(old,false),b=await run(fresh,true);
  assert.equal(b.status,"complete");assert.deepEqual(a.vehicles,b.vehicles);
  assert.equal(fresh.clicks,4);assert.equal(old.reads-fresh.reads,3);
  assert.equal(fresh.reads,6); // initial + four growth reads + independent final read
  const changed=fakeBrowser({counts:[8,16,24,32,40],expected:40,changeRouteAfter:2});
  const fail=await run(changed,true);
  assert.equal(fail.reason,"wrong_company");assert.equal(fail.vehicles,null);
  const x=fakeBrowser({counts:[8,16,24,32,40],expected:40});
  let completeReads=0;
  const r=await collectSabyFleetTree(x.page,{expected:40,originalUrl:firstParty,
    wait:async()=>{},reuseGrowthSnapshot:true,read:async(...args)=>{
      const sample=await x.read(...args);
      if(sample.rows.length===40&&++completeReads===2)sample.rows[0].key="changed-final";
      return sample;
    }});
  assert.equal(completeReads,2);
  assert.equal(r.reason,"row_prefix_changed");assert.equal(r.vehicles,null);
});
