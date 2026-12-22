import test from "node:test";
import assert from "node:assert/strict";
import {decodeSabyExportCheckbox,attestSabyExportDialog,nextSabyExportSelectionAction,
  summarizeSabyExportHistory,freshSabyExportReceiptCandidate,SABY_EXPORT_UI,openSabyExportDialog,
  summarizeSabyExportSelectionState,safeSabyExportError,resolveSabyExportToolbar,
  canonicalSabyExportDetailRoute} from "../src/sabyExportVisibleUi.js";

const evidence=(state,disabled=false)=>({visible:true,native_states:[],explicit_disabled:false,
  markers:[{visible:true,classes:["controls-CheckboxMarker","controls-CheckboxMarker__state-"+state],
    icon_qa:["controls-CheckboxMarker_state-"+state]}],
  wrappers:[{visible:true,classes:["controls-Checkbox__wrapper","controls-Checkbox__"+(disabled?"disabled":"enabled")]}]});
test("V3 custom checkbox marker decodes false/true/mixed and enabled/disabled, rejects unknown/conflicting evidence",()=>{
  assert.deepEqual(decodeSabyExportCheckbox(evidence("true")),{checked:true,disabled:false});
  assert.deepEqual(decodeSabyExportCheckbox(evidence("false",true)),{checked:false,disabled:true});
  assert.deepEqual(decodeSabyExportCheckbox(evidence("null")),{checked:"mixed",disabled:false});
  for(const mutate of [
    e=>e.markers[0].icon_qa=["controls-CheckboxMarker_state-false"],
    e=>e.markers[0].classes.push("controls-CheckboxMarker__state-null"),
    e=>e.native_states.push(false),
    e=>e.wrappers[0].classes.push("controls-Checkbox__disabled"),
    e=>e.markers.push(e.markers[0]),e=>e.markers[0].visible=false
  ]){const e=evidence("true");mutate(e);assert.equal(decodeSabyExportCheckbox(e).checked,null);}
});
const snapshot=(noFleet=false)=>({groups:2,group_counts:[16,19],all:"mixed",all_disabled:false,sections:[
  {name:"О компании",checked:true,disabled:false},
  {name:"Автопарк компании",checked:!noFleet,disabled:noFleet},
  {name:"Реквизиты",checked:false,disabled:false},
  {name:"Положение на рынке",checked:false,disabled:false},
  // V3 captured an unrelated repeated caption; it is harmless if neither is selected.
  ...Array.from({length:31},(_,i)=>({name:i<2?"Другое":"Раздел "+i,checked:false,disabled:i%2===0}))
],formats:[{name:"PDF",selected:false,disabled:false},{name:"XLS",selected:true,disabled:false}]});
test("V3 two enabled targets or About-only with positively disabled Fleet",()=>{
  assert.deepEqual(attestSabyExportDialog(snapshot()),{format:"xlsx",sections:["О компании","Автопарк компании"]});
  assert.deepEqual(attestSabyExportDialog(snapshot(true)),{format:"xlsx",sections:["О компании"],fleet_unavailable:true});
  for(const mutate of [
    s=>{s.all=null;},s=>{s.all=true;},s=>{s.groups=1;},s=>{s.group_counts[0]=15;},
    s=>{s.sections[2].checked=true;},s=>{s.sections[2].checked=null;},
    s=>{s.sections[1].checked=false;},s=>{s.sections[1].disabled=true;},
    s=>{s.formats[1].selected=null;},s=>{s.formats[0].selected=true;},
    s=>{s.sections[4].name="О компании";},s=>{s.sections.pop();}
  ]){const s=snapshot();mutate(s);assert.equal(attestSabyExportDialog(s),null);}
});
test("normal click plan selects only available targets, rejects ambiguous extra captions",()=>{
  const s=snapshot(true);s.sections[0].checked=false;s.all=false;
  assert.deepEqual(nextSabyExportSelectionAction(s),{type:"section",name:"О компании",checked:true});
  s.sections[0].checked=true;s.all="mixed";
  assert.deepEqual(nextSabyExportSelectionAction(s),{type:"done",request:{format:"xlsx",sections:["О компании"],fleet_unavailable:true}});
  const t=snapshot();t.sections[1].checked=false;
  assert.deepEqual(nextSabyExportSelectionAction(t),{type:"section",name:"Автопарк компании",checked:true});
  t.sections[2].checked=true;
  assert.deepEqual(nextSabyExportSelectionAction(t),{type:"section",name:"Реквизиты",checked:false});
  t.sections[2].checked=false;t.sections[5].checked=true;
  assert.equal(nextSabyExportSelectionAction(t),null);
});
test("stable row keys and fresh incomplete candidates are not owner proof",()=>{
  const title="Выгрузка: Экспорт сведений по контрагенту";
  const old={key:"fake-a",title,ready:true,download:true},pending={key:"fake-b",title,ready:false,download:false};
  const base=summarizeSabyExportHistory([old]);
  const r=summarizeSabyExportHistory([old,pending,{key:"other",title:"Другой отчёт",ready:true,download:true}]);
  assert.equal(r.length,2);assert.equal(r[0].ready,true);assert.equal(r[1].ready,false);
  assert.match(r[0].receipt_key,/^[a-f0-9]{64}$/);assert.notEqual(r[0].receipt_key,r[1].receipt_key);
  assert.deepEqual(freshSabyExportReceiptCandidate(base,r),{receipt_key:r[1].receipt_key,status:"candidate_only"});
  assert.equal(summarizeSabyExportHistory([{...pending,ready:true,download:true},old])[0].receipt_key,r[1].receipt_key);
  assert.equal(freshSabyExportReceiptCandidate(r,r),null);
  assert.equal(freshSabyExportReceiptCandidate([],r),null);
  assert.equal(freshSabyExportReceiptCandidate(base,[r[1]]),null);
  assert.equal(freshSabyExportReceiptCandidate(base,summarizeSabyExportHistory([old,pending,{...pending,key:"c"}])),null);
  assert.throws(()=>summarizeSabyExportHistory([old,old]),/HISTORY_DUPLICATE_KEY/);
  assert.throws(()=>summarizeSabyExportHistory([{...old,key:null}]),/HISTORY_KEY/);
  assert.ok(!JSON.stringify(r).includes("fake-"));
});
test("owner guard prevents any menu operation when identity changed",async()=>{
  let touched=0;
  const page={locator(){touched++;throw Error("unexpected");}};
  await assert.rejects(openSabyExportDialog({page,card:page,verifyOwner:async()=>false}),/OWNER_CHANGED/);
  assert.equal(touched,0);
  assert.equal(SABY_EXPORT_UI.save,'[data-qa="ContractorCard-SaveToFile__saveButton"]');
});

test("selection diagnostic exposes only bounded states, not unknown labels",()=>{
  const s=snapshot();
  s.sections[2].name="private-string";
  s.sections[2].checked=true;
  s.sections[3].disabled=null;
  const d=summarizeSabyExportSelectionState(s);
  assert.equal(d.extra_selected,1);
  assert.equal(d.unknown_disabled,1);
  assert.equal(d.layout_valid,false);
  assert.equal(d.selection_valid,false);
  assert.deepEqual(d.about,[{checked:true,disabled:false}]);
  assert.ok(!JSON.stringify(d).includes("private-string"));
  assert.equal(safeSabyExportError(Error("SABY_EXPORT_UI_MENU_WAIT_TIMEOUT")),"SABY_EXPORT_UI_MENU_WAIT_TIMEOUT");
  assert.equal(safeSabyExportError(Error("password=private-string")),"REDACTED_FAILURE");
  assert.equal(safeSabyExportError({name:"TimeoutError",message:"private-string"}),"PLAYWRIGHT_TIMEOUT");
});
// Reproduce the actual VPS topology: the unique toolbar is a sibling of
// the strictly verified card content. Exercise the real locator resolution
// and full open-dialog click sequence (no Save action).
const detailUrl="https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000001";
function toolbarFixture({scoped=false,wrappers=1,exact=1,buttons=1,cards=1,changeBeforeClick=false}={}){
  const clicks=[],events=[],waits=[];
  let menu=false,expanded=false,dialog=false,route=detailUrl,reads=0;
  const counts=()=>({
    page:1,card:cards,global:wrappers,exact,
    "exact-button":buttons,"scoped":scoped?1:0,"scoped-button":scoped?buttons:0,
    menu:menu?1:0,expander:menu&&!expanded?1:0,item:menu&&expanded?1:0,
    caption:menu&&expanded?1:0,dialog:dialog?1:0,missing:0
  });
  class Locator{
    constructor(key){this.key=key;}
    filter(){return this;}
    first(){return this;}
    async count(){
      if(this.key==="global"&&changeBeforeClick&&++reads>1)return 2;
      return counts()[this.key]||0;
    }
    locator(selector){
      const U=SABY_EXPORT_UI;
      const map={
        page:{[U.additional]:"global",[U.additionalToolbar]:"exact",[U.menu]:"menu",[U.dialog]:"dialog"},
        card:{[U.additional]:"scoped"},
        global:{[U.additionalButton]:"exact-button"},
        exact:{[U.additionalButton]:"exact-button"},
        scoped:{[U.additionalButton]:"scoped-button"},
        menu:{[U.menuItem]:"item",[U.expand]:"expander"},
        item:{[U.menuCaption]:"caption"}
      };
      return new Locator(map[this.key]?.[selector]||"missing");
    }
    async waitFor(){
      waits.push(this.key);
      if(!await this.count()){const e=Error("private-url");e.name="TimeoutError";throw e;}
    }
    async click(){
      clicks.push(this.key);
      if(this.key==="exact-button")menu=true;
      else if(this.key==="expander")expanded=true;
      else if(this.key==="caption"){dialog=true;menu=false;}
      else throw Error("unexpected click");
    }
  }
  const page=new Locator("page");
  page.url=()=>route;
  const card=new Locator("card");
  return {page,card,clicks,events,waits,onDiagnostic:e=>events.push(e),
    showItem:()=>{expanded=true;},setRoute:v=>{route=v;}};
}
test("canonical detail route must be first-party, exact and unversioned",()=>{
  assert.equal(canonicalSabyExportDetailRoute(detailUrl),detailUrl);
  for(const url of [
    detailUrl+"&v=1",detailUrl+"&id=second",detailUrl.replace("profile.saby.ru","other.example"),
    detailUrl.replace("contractor-info","company-list-prof"),"https://profile.saby.ru/page/contractor-info"
  ])assert.equal(canonicalSabyExportDetailRoute(url),null);
});
test("VPS sibling toolbar opens export dialog using exact observed ancestry and repeated owner guard",async()=>{
  for(const scoped of [false,true]){
    const f=toolbarFixture({scoped});
    let checks=0;
    const dialog=await openSabyExportDialog({...f,verifyOwner:async()=>{checks++;return true;},timeout:150});
    assert.equal(dialog.key,"dialog");
    assert.deepEqual(f.clicks,["exact-button","expander","caption"]);
    assert.equal(checks,5);
    assert.deepEqual(f.events.find(e=>e.stage==="ui_toolbar"),{
      stage:"ui_toolbar",page_wrappers:1,toolbar_wrappers:1,toolbar_buttons:1,
      scoped_wrappers:scoped?1:0,scoped_buttons:scoped?1:0,cards:1
    });
    assert.equal(f.events.find(e=>e.stage==="ui_click_additional").scope,scoped?"card":"verified_detail_toolbar");
  }
});
test("unknown toolbar, multiple page actions, multiple card roots or changed action never authorize clicks",async()=>{
  for(const config of [{wrappers:2},{exact:0},{buttons:2},{cards:2},{changeBeforeClick:true}]){
    const f=toolbarFixture(config);
    await assert.rejects(openSabyExportDialog({...f,verifyOwner:async()=>true,timeout:100}),
      /TOOLBAR_(?:CARD_AMBIGUOUS|SCOPE_UNVERIFIED|CHANGED)|ADDITIONAL_BUTTON_UNVERIFIED/);
    assert.deepEqual(f.clicks,[]);
    assert.ok(!JSON.stringify(f.events).includes("private-url"));
  }
});
test("changed verified card or canonical route blocks the sibling toolbar before click",async()=>{
  const f=toolbarFixture();
  let checks=0;
  await assert.rejects(openSabyExportDialog({...f,verifyOwner:async()=>++checks===1,timeout:100}),/OWNER_CHANGED/);
  assert.deepEqual(f.clicks,[]);
  const g=toolbarFixture();
  checks=0;
  await assert.rejects(openSabyExportDialog({...g,verifyOwner:async()=>{
    if(++checks===2)g.setRoute(detailUrl.replace(/000000000001$/,"000000000002"));
    return true;
  },timeout:100}),/TOOLBAR_ROUTE_CHANGED/);
  assert.deepEqual(g.clicks,[]);
});


test("observed 17+19 dialog uses a complete independently enumerated control inventory",()=>{
  const s=snapshot();
  s.group_counts=[17,19];s.sections.push({name:"Новый раздел",checked:false,disabled:false});
  s.coverage={complete:true,grouped_controls:36,master_controls:1,total_controls:37,
    uncovered_controls:0,unbound_state_controls:0};
  assert.deepEqual(attestSabyExportDialog(s),{format:"xlsx",sections:["О компании","Автопарк компании"]});
  s.sections[1].disabled=true;s.sections[1].checked=false;
  assert.deepEqual(attestSabyExportDialog(s),{format:"xlsx",sections:["О компании"],fleet_unavailable:true});
  for(const mutate of [
    x=>{x.coverage.complete=false;},x=>{x.coverage.uncovered_controls=1;},
    x=>{x.coverage.unbound_state_controls=1;},x=>{x.coverage.total_controls++;},
    x=>{x.sections.pop();},x=>{x.sections[35].checked=true;},
    x=>{x.sections[35].name="О компании";}
  ]){
    const t=structuredClone(s);mutate(t);assert.equal(attestSabyExportDialog(t),null);
  }
  const future=structuredClone(s);
  future.group_counts=[18,19];future.sections.push({name:"Ещё раздел",checked:false,disabled:false});
  future.coverage.grouped_controls++;future.coverage.total_controls++;
  assert.equal(attestSabyExportDialog(future).fleet_unavailable,true);
});

test("an export item that mounted during ownership recheck is never toggled away",async()=>{
  for(const valid of [true,false]){
    const f=toolbarFixture();
    let proofs=0;
    const run=openSabyExportDialog({...f,verifyOwner:async()=>{
      if(++proofs===3){f.showItem();return valid;}
      return true;
    },timeout:150});
    if(valid){
      assert.equal((await run).key,"dialog");
      assert.deepEqual(f.clicks,["exact-button","caption"]);
      assert.equal(proofs,5);
    }else{
      await assert.rejects(run,/OWNER_CHANGED/);
      assert.deepEqual(f.clicks,["exact-button"]);
    }
  }
});

test("mounted actions require no locator waits and expose separate click and render timings",async()=>{
  const f=toolbarFixture();
  await openSabyExportDialog({...f,verifyOwner:async()=>true});
  assert.deepEqual(f.waits,[]);
  for(const stage of ["ui_menu_open","ui_dialog_open"]){
    const e=f.events.find(e=>e.stage===stage);
    assert(e.click_ms>=0&&e.render_ms>=0);
  }
  assert.equal(f.events.filter(e=>e.stage==="ui_owner"&&e.check_ms>=0).length,5);
});
test("a late menu wakeup still checks uniqueness before expanding or clicking",async()=>{
  for(const late of [1,2]){
    const f=toolbarFixture(),locator=f.page.locator.bind(f.page);
    let awake=false,disposed=false;
    f.page.locator=selector=>{
      const l=locator(selector);
      if(selector===SABY_EXPORT_UI.menu)l.count=async()=>awake?late:0;
      return l;
    };
    f.page.waitForFunction=async(fn,selector,options)=>{
      assert.equal(selector,SABY_EXPORT_UI.menu);assert.equal(options.polling,70);awake=true;
      return {dispose:async()=>{disposed=true;}};
    };
    const open=openSabyExportDialog({...f,verifyOwner:async()=>true});
    if(late===2){
      await assert.rejects(open,/MENU_AMBIGUOUS/);assert.deepEqual(f.clicks,["exact-button"]);
    }else assert.equal((await open).key,"dialog");
    assert(disposed);
  }
});

test("late expanded item shares one paint wait and cannot bypass a fresh exact caption count",async()=>{
  for(const duplicate of [false,true]){
    const f=toolbarFixture(),locator=f.page.locator.bind(f.page);
    const waits=[];let ready=false;
    f.page.locator=selector=>{
      const result=locator(selector);
      if(selector!==SABY_EXPORT_UI.menu)return result;
      const next=result.locator.bind(result);
      result.locator=selector=>{
        const item=next(selector);
        if(selector!==SABY_EXPORT_UI.menuItem)return item;
        const caption=item.locator.bind(item);
        item.locator=s=>{
          const c=caption(s);
          if(s===SABY_EXPORT_UI.menuCaption)c.count=async()=>!ready?0:duplicate?2:1;
          return c;
        };
        return item;
      };
      return result;
    };
    f.page.waitForFunction=async(fn,settings,options)=>{
      assert.equal(settings.captionOnly,true);
      assert.equal(settings.menu,SABY_EXPORT_UI.menu);
      assert.equal(options.polling,50);waits.push("paint");ready=true;
      return {dispose:async()=>waits.push("disposed")};
    };
    const open=openSabyExportDialog({...f,verifyOwner:async()=>true});
    if(duplicate){
      await assert.rejects(open,/MENU_CHANGED/);
      assert.deepEqual(f.clicks,["exact-button","expander"]);
    }else{
      assert.equal((await open).key,"dialog");
      assert.deepEqual(f.clicks,["exact-button","expander","caption"]);
    }
    assert.deepEqual(waits,["paint","disposed"]);assert.deepEqual(f.waits,[]);
  }
});
