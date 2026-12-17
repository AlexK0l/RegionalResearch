import test from "node:test";
import assert from "node:assert/strict";
import {CATALOG,captureCatalogBaseline,readCatalogState,catalogFilterProof} from "../src/sabyBulkCatalogUi.js";

// Execute the production page.evaluate reader on a small in-memory filter bar.
function fixture(blocks,{region="",category=""}={}){
  const element=props=>({getBoundingClientRect:()=>({width:100,height:20}),
    getAttribute:()=>null,closest:()=>null,querySelector:()=>null,querySelectorAll:()=>[],...props});
  const list=element({parentElement:element()});
  const bar=blocks.map(({text="Все",name,title,cloud,remove=false,wrappers=1,enabled=true})=>{
    const w=element({getAttribute:key=>({name,title})[key],classList:{contains:c=>
      c==="controls-FilterView__text_state_enabled"?enabled:!!cloud}});
    return element({innerText:text,querySelector:()=>remove?{}:null,
      querySelectorAll:()=>Array(wrappers).fill(w),closest:()=>cloud?{}:null});
  });
  const doc={body:{innerText:"Найдено 77 212"},querySelectorAll:s=>
    s.includes("FilterView__block")?bar:s.includes("listBrowser__list")?[list]:
    s.includes("filterCompany__view")?[element()]:[]};
  const calls=[];
  let closed=false;
  const locator=key=>({
    filter(){return this;},
    count:async()=>key==="popup"?Number(!closed):key==="selectedRegion"?Number(!!region):
      key==="selectedCategory"?Number(!!category):1,
    locator:s=>locator(s.includes("SelectedCollection__item")?(key==="region"?"selectedRegion":"selectedCategory"):
      s.includes("Region-margin")?"region":s.includes("Button__close")?"close":
      s.includes("filterButton")?"find":"other"),
    innerText:async()=>key==="find"?"Найти":key==="selectedRegion"?region:category,
    click:async()=>{calls.push(key);assert.equal(key,"close");closed=true;}
  });
  const p={url:()=>CATALOG,frames:()=>[p],locator:()=>locator("popup"),
    evaluate:async(fn,args)=>{
      const original=globalThis.document,style=globalThis.getComputedStyle;
      try{
        globalThis.document=doc;globalThis.getComputedStyle=()=>({display:"block",visibility:"visible"});
        return fn(args);
      }finally{
        if(original===undefined)delete globalThis.document;else globalThis.document=original;
        if(style===undefined)delete globalThis.getComputedStyle;else globalThis.getComputedStyle=style;
      }
    }};
  return {p,calls};
}
test("a neutral Все presentation does not look like a selected region",async()=>{
  const {p,calls}=fixture([{}]);
  const s=await readCatalogState(p);
  assert.deepEqual(s.chips,[]);assert.equal(s.neutral,1);assert.equal(s.matchedCount,77212);
  assert.deepEqual(await captureCatalogBaseline(p),{region:"",chips:[]});
  assert.deepEqual(calls,["close"]);
});
test("an applied region remains bound during the snapshot, including a neutral block",async()=>{
  const region="Рязанская обл";
  const {p,calls}=fixture([{}, {text:region,name:"region",cloud:true}],{region});
  const s=await captureCatalogBaseline(p);
  assert.deepEqual(s,{region,chips:[region]});assert(catalogFilterProof(s.chips,region));
  assert.deepEqual(calls,["close"]);
});
test("unknown, titled, named, removable and cloud filters cannot vanish",async()=>{
  for(const x of [{text:"Действующие"},{text:""},{name:"companyType"},{name:"status"},
    {title:"Все"},{cloud:true},{remove:true},{wrappers:0},{wrappers:2},{enabled:false}]){
    const {p}=fixture([x]);
    assert.deepEqual((await readCatalogState(p)).chips,[x.text??"Все"]);
  }
  assert.equal(await readCatalogState(fixture([{},{}]).p),null);
});
test("ambiguous baseline remains blocked without clearing, selecting or ordering",async()=>{
  const {p,calls}=fixture([{text:"Все",cloud:true}]);
  await assert.rejects(captureCatalogBaseline(p),/BASELINE_FILTER_MISMATCH/);
  assert.deepEqual(calls,["close"]);
  const a=fixture([{}],{category:"49.41"});
  await assert.rejects(captureCatalogBaseline(a.p),/BASELINE_CATEGORY_ACTIVE/);
  assert.deepEqual(a.calls,["close"]);
});
test("panel verdict distinguishes an extra chip from a different selected region without printing either",async()=>{
  for(const region of ["","private region"]){
    const {p,calls}=fixture([{name:"unknown",text:"saved value"}],{region});
    p.mainFrame=()=>p;
    const events=[];
    await assert.rejects(captureCatalogBaseline(p,{emit:e=>events.push(e)}),/BASELINE_FILTER_MISMATCH/);
    const proof=events.find(e=>e.stage==="baseline_panel_proof");
    assert.equal(proof.region_present,!!region);
    assert.equal(proof.region_matches_chip,false);
    assert.equal(proof.filter_count,1);
    assert.doesNotMatch(JSON.stringify(proof),/saved value|private region/);
    assert.deepEqual(calls,["close"]);
  }
});
