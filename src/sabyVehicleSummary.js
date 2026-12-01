// Exact real 2026-11-26 summary tile DOM; separate navigation total.
// Wasaby renders invisible-tile-item-* measurement clones. Never count them.
import {compareSabyVerifiedFleetDetail} from "./sabyFleetRouteContinuity.js";
import {isSabyVehicleCategory,parseSabyVehicleModel,verifiedSabyVehicleFleet,verifiedSabyVehiclePartial} from "./sabyVehicleInventory.js";
import {readSabyFleetTree,collectSabyFleetTree,safeSabyFleetTreeReport,
  setSabyFleetCategoryExpanded,sabyFleetExpansionBudget} from "./sabyFleetTree.js";
import {recoverSabyVehicleNavigation} from "./sabyVehicleNavigation.js";
export function scanSabyVehicleSummaryDOM(root=document){
  const clean=t=>String(t||"").replace(/\s+/g," ").trim();
  const visible=e=>{
    if(!e?.getBoundingClientRect)return false;
    const r=e.getBoundingClientRect(),s=getComputedStyle(e);
    return r.width>0&&r.height>0&&s.display!=="none"&&s.visibility!=="hidden"&&s.opacity!=="0";
  };
  const one=(e,selector)=>{
    const items=[...e.querySelectorAll(selector)].filter(visible);
    return items.length===1?items[0]:null;
  };
  // Failure details are structural counts only. Do not export raw text,
  // HTML, titles, identifiers or URLs from an authenticated card.
  const failure=(status,reason,root,selector)=>{
    const nodes=root&&selector?[...root.querySelectorAll(selector)]:[];
    return {status,reason,node_count:nodes.length,visible_count:nodes.filter(visible).length};
  };
  const widgetSelector='[data-qa="contractorCard-transport"]';
  const headerSelector='[data-qa="contractorCard-transport__header"]';
  const navSelector='[data-qa="row"][data-name="transport"][item-key="transport"] [data-qa="cell"] .contractor-Dialog-Accordion__item';
  const navTitleSelector='.contractor-Dialog-Accordion__title';
  const totalSelector='.contractor-Dialog-Accordion__counter .controls-DecoratorNumber';
  const listSelector='[data-qa="items-container"].controls-TileView';
  const widget=one(root,widgetSelector);
  if(!widget)return failure("missing","widget_not_unique",root,widgetSelector);
  const header=one(widget,headerSelector);
  if(!header)return failure("missing","widget_header_not_unique",widget,headerSelector);
  if(clean(header.textContent)!=="Автопарк компании")return failure("missing","widget_heading_mismatch");
  // VPS has the same exact visible accordion title in a generic row,
  // without the transport-specific row markers. Keep the unique title
  // and independent total proof; do not rely on the virtual row geometry.
  const precise=[...root.querySelectorAll(navSelector)].filter(visible);
  const generic='[data-qa="row"] [data-qa="cell"] .contractor-Dialog-Accordion__item';
  const matches=[...root.querySelectorAll(generic)].filter(e=>visible(e)&&
    [...e.querySelectorAll(navTitleSelector)].some(h=>visible(h)&&clean(h.textContent)==="Автопарк компании"));
  if(precise.length>1||matches.length>1||(precise.length===1&&matches.length===1&&precise[0]!==matches[0]))
    return failure("review","navigation_not_unique",root,generic);
  const nav=precise[0]||matches[0];
  if(!nav)return failure("review","navigation_not_unique",root,generic);
  const navTitle=one(nav,navTitleSelector);
  if(!navTitle)return failure("review","navigation_title_not_unique",nav,navTitleSelector);
  if(clean(navTitle.textContent)!=="Автопарк компании")return failure("review","navigation_heading_mismatch");
  const totalNode=one(nav,totalSelector);
  if(!totalNode)return failure("review","total_not_unique",nav,totalSelector);
  const total=clean(totalNode.textContent).replace(/\s/g,"");
  if(!/^\d{1,5}$/.test(total))return failure("review","total_text_invalid");
  if(clean(totalNode.getAttribute("title")).replace(/\s+/g,"")!==total+"всего")return failure("review","total_title_mismatch");
  const items=one(widget,listSelector);
  if(!items)return failure("review","list_not_unique",widget,listSelector);
  const tiles=[...items.querySelectorAll(':scope > [data-qa="item"][item-key]')]
    .filter(e=>!String(e.getAttribute("item-key")||"").startsWith("invisible-tile-item-")&&visible(e));
  if(!tiles.length)return failure("review","real_tiles_missing",items,':scope > [data-qa="item"][item-key]');
  const groups=[];
  for(const tile of tiles){
    const key=tile.getAttribute("item-key");
    if(!/^\d{1,9}$/.test(key||""))return failure("review","tile_key_invalid");
    const innerSelector='.contractorCard-transport__tileContainer';
    const categorySelector='[data-qa="contractorCard-transport_header"]';
    const countSelector='[data-qa="contractorCard-transport_counter"]';
    const inner=one(tile,innerSelector);
    if(!inner)return failure("review","tile_container_not_unique",tile,innerSelector);
    const categoryNode=one(inner,categorySelector),countNode=one(inner,countSelector);
    if(!categoryNode)return failure("review","category_not_unique",inner,categorySelector);
    if(!countNode)return failure("review","category_count_not_unique",inner,countSelector);
    const category=clean(categoryNode.textContent);
    const count=clean(countNode.textContent).replace(/\s/g,"");
    if(!/^\d{1,5}$/.test(count))return failure("review","category_count_invalid");
    const labels=[...inner.querySelectorAll('[data-qa="contractorCard-transport_title"]')].filter(visible).map(el=>{
      const title=clean(el.getAttribute("title")),text=clean(el.textContent);
      return title&&title===text?title:"";
    });
    groups.push({key,category,count:Number(count),labels});
  }
  return {status:"observed",total:Number(total),groups};
}
const DOM_REASONS=new Set([
  "widget_not_unique","widget_header_not_unique","widget_heading_mismatch",
  "navigation_not_unique","navigation_title_not_unique","navigation_heading_mismatch",
  "total_not_unique","total_text_invalid","total_title_mismatch","list_not_unique",
  "real_tiles_missing","tile_key_invalid","tile_container_not_unique","category_not_unique",
  "category_count_not_unique","category_count_invalid"
]);
const ROUTE_REASONS=new Set(["stable_card_id_missing","company_card_id_changed",
  "not_same_first_party_detail","detail_path_changed","unknown_query_changed",
  "unsafe_query_change","unsafe_fragment_change","non_ui_query_changed"]);
const capped=n=>Number.isSafeInteger(n)&&n>=0&&n<=35000?n:null;
function inspectSabyVehicleSummary(raw){
  const fail=(reason,extra={})=>({value:null,diagnostic:{reason,...extra}});
  if(raw?.status!=="observed")return fail(DOM_REASONS.has(raw?.reason)?raw.reason:"summary_not_observed",{
    node_count:capped(raw?.node_count),visible_count:capped(raw?.visible_count)
  });
  if(!Number.isSafeInteger(raw.total)||raw.total<1||raw.total>35000)return fail("invalid_total");
  if(!Array.isArray(raw.groups)||!raw.groups.length||raw.groups.length>7)return fail("invalid_group_count");
  const used=new Set(),keys=new Set(),groups=[];let sum=0;
  for(const g of raw.groups){
    if(!isSabyVehicleCategory(g?.category))return fail("unsupported_category");
    if(used.has(g.category)||keys.has(g.key))return fail("duplicate_category_or_key");
    if(!/^\d{1,9}$/.test(g.key||""))return fail("tile_key_invalid");
    if(!Number.isSafeInteger(g.count)||g.count<1||g.count>5000)return fail("category_count_invalid");
    if(!Array.isArray(g.labels)||g.labels.length>g.count)return fail("excess_or_invalid_model_labels");
    used.add(g.category);keys.add(g.key);sum+=g.count;
    const rows=g.labels.map(parseSabyVehicleModel);
    groups.push({key:g.key,category:g.category,count:g.count,vehicles:rows.length===g.count&&rows.every(Boolean)?rows:null});
  }
  if(sum!==raw.total)return fail("category_total_mismatch",{announced_count:raw.total,category_sum:sum,groups:groups.length});
  const incomplete=groups.filter(g=>!g.vehicles).length;
  return {value:{count:sum,groups},diagnostic:{reason:incomplete?"summary_partial":"summary_complete",
    announced_count:sum,groups:groups.length,incomplete_groups:incomplete}};
}
export function validateSabyVehicleSummary(raw){return inspectSabyVehicleSummary(raw).value;}
const signature=s=>JSON.stringify(s.groups.map(g=>[g.key,g.category,g.count]).sort((a,b)=>a[0].localeCompare(b[0])));
const categorySignature=s=>JSON.stringify(s.groups.map(g=>[g.category,g.count]).sort((a,b)=>a[0].localeCompare(b[0])));
const notify=(onDiagnostic,diagnostic)=>{try{onDiagnostic?.(diagnostic);}catch{/* Diagnostics cannot affect collection. */}};
function routeDiagnostic(report,reason){
  return {reason,route_reason:ROUTE_REASONS.has(report?.reason)?report.reason:"other_route_guard"};
}
export async function readSabyVehicleSummary(page,originalUrl,{onDiagnostic}={}){
  const guard=()=>compareSabyVerifiedFleetDetail(originalUrl,page?.url?.());
  const before=guard();
  if(!before.ok){notify(onDiagnostic,routeDiagnostic(before,"route_guard_before"));return null;}
  try{
    const raw=await page.evaluate(scanSabyVehicleSummaryDOM);
    const after=guard();
    if(!after.ok){notify(onDiagnostic,routeDiagnostic(after,"route_guard_after"));return null;}
    const {value,diagnostic}=inspectSabyVehicleSummary(raw);
    notify(onDiagnostic,diagnostic);
    return value;
  }catch{notify(onDiagnostic,{reason:"summary_evaluate_failed"});return null;}
}
// Categories in the SAME open drawer share a hydration window. Probe
// all remaining groups once per round instead of serially waiting 7.6s
// for EACH unavailable group. Ready groups are collected immediately;
// remaining groups get a new read after successful active collection.
// No group is inferred absent, and exact count/row/route gates remain.
export async function collectSabyPendingVehicleGroups(page,pending,{
  originalUrl,readTree=readSabyFleetTree,collectTree=collectSabyFleetTree,
  wait=ms=>new Promise(r=>setTimeout(r,ms)),now=()=>Date.now(),
  deadline=now()+175000,onDiagnostic,
  setExpanded=setSabyFleetCategoryExpanded,completedGroups=[],deferPriorGroup=null,
  navigationGroups=[],reuseGrowthSnapshot=false
}={}){
  const same=()=>compareSabyVerifiedFleetDetail(originalUrl,page?.url?.()).ok===true;
  const todo=new Set(pending),polls=new Map(pending.map(g=>[g,0]));
  const spent=new Map(pending.map(g=>[g,0])),lastSeed=new Map(),lastTreeDetail=new Map();
  const expandedAttempts=new Map(),released=new Map(),groupKeys=new Map();
  const footerRecovery=new Set(),finalReports=new Map();
  // navigationGroups are known categories from the same committed
  // sweep, used ONLY as fresh exact-header collapse candidates. They
  // never populate this observation's vehicles or completed groups.
  const releasable=new Set([...completedGroups.filter(g=>Array.isArray(g.vehicles)&&g.vehicles.length===g.count),
    ...navigationGroups]);
  const actions=new Set(["clicked","already","unavailable","wrong_company","click_failed"]);
  const toggle=async(g,key,expanded)=>{
    if(!same()||now()>=deadline)return "unavailable";
    let action;
    const start=now();
    try{action=await setExpanded(page,{originalUrl,category:g.category,expected:g.count,
      groupKey:key,expanded,read:readTree,timeoutMs:Math.min(2500,deadline-now())});}
    catch{action="click_failed";}
    if(spent.has(g))spent.set(g,spent.get(g)+Math.max(0,now()-start));
    return actions.has(action)?action:"unavailable";
  };
  const transient=new Set(["tree_missing","truck_category_missing","read_failed"]);
  const seedReasons=new Set([...transient,"multiple_tree_panels","truck_category_ambiguous",
    "truck_count_mismatch","invalid_group_key","footer_ambiguous","invalid_setup"]);
  const report=(g,reason,tree=null)=>{
    const safe=safeSabyFleetTreeReport(tree||{reason,expected:g.count,same_company:same()});
    finalReports.set(g,safe);
    notify(onDiagnostic,{reason:"category_collection",category:g.category,
      expected:g.count,seed_polls:polls.get(g),
      work_ms:Math.max(0,Math.round(spent.get(g))),
      seed_state:lastSeed.get(g)||"not_observed",
      ...(lastTreeDetail.has(g)?{seed_detail:lastTreeDetail.get(g)}:{}),
      expansion:expandedAttempts.get(g)||"not_attempted",
      release:released.get(g)||"not_attempted",
      result:safe.status,tree_reason:safe.reason,rows:safe.rows,
      clicks:safe.clicks,samples:safe.samples,same_company:safe.same_company,
      ...(safe.footer_state?{footer_state:safe.footer_state}:{}),
      ...(safe.scroll_moves?{scroll_moves:safe.scroll_moves}:{}),
      ...(safe.row_issue?{row_issue:safe.row_issue,row_index:safe.row_index}:{}),
      ...(Number.isSafeInteger(safe.observed_rows)?{observed_rows:safe.observed_rows}:{}),
      click_budget:sabyFleetExpansionBudget(g.count).maxClicks,
      footer_recovery_attempted:footerRecovery.has(g)});
  };
  // A mounted summary-complete group can conceal another group's footer.
  // Never toggle an incomplete group, and never retry an uncertain click.
  const releaseCompletedWindow=async()=>{
    for(const g of [...releasable]){
      releasable.delete(g);
      if(!same())return "wrong_company";
      if(now()>=deadline)break;
      let seed;
      try{seed=await readTree(page,{expected:g.count,category:g.category});}catch{}
      if(!same())return "wrong_company";
      if(seed?.status!=="observed"||seed.category!==g.category||seed.expected!==g.count||
         !/^-\d{1,9}$/.test(seed.groupKey||"")||
         (/^-/u.test(g.key)&&g.key!==seed.groupKey)||seed.expanderState!=="expanded")continue;
      const action=await toggle(g,seed.groupKey,false);
      if(!same()||action==="wrong_company")return "wrong_company";
      notify(onDiagnostic,{reason:"category_release",category:g.category,expected:g.count,release:action});
      if(action==="clicked")return "clicked";
    }
    return "unavailable";
  };
  let idle=0;
  while(todo.size&&same()&&now()<deadline){
    let active=false;
    for(const g of [...todo]){
      if(!same()||now()>=deadline)break;
      if(deferPriorGroup?.(g,todo,finalReports)===true){
        todo.delete(g);active=true;
        notify(onDiagnostic,{reason:"retry_prior_groups_preserved",categories:1,vehicles:g.count});
        continue;
      }
      polls.set(g,polls.get(g)+1);
      let x;
      const readStarted=now();
      try{x=await readTree(page,{expected:g.count,category:g.category});}
      catch{x={status:"invalid",reason:"read_failed"};}
      spent.set(g,spent.get(g)+Math.max(0,now()-readStarted));
      lastTreeDetail.delete(g);
      if(x?.reason==="tree_missing"&&["panel_not_visible_or_missing","list_missing","list_ambiguous"].includes(x.detail))
        lastTreeDetail.set(g,x.detail);
      lastSeed.set(g,x?.status==="observed"?
        (x.expanderState==="collapsed"?"category_collapsed":
          x.rows?.length>0||x.hasMore===true?"ready":
          x.expanderState==="expanded"?"expanded_no_rows":"observed_no_rows"):
        seedReasons.has(x?.reason)?x.reason:"unknown");
      if(!same())return false;
      if(x?.status==="observed"){
        if((/^-/u.test(g.key)&&x.groupKey!==g.key)||
           (groupKeys.has(g)&&groupKeys.get(g)!==x.groupKey)){
          report(g,"invalid_group_key");todo.delete(g);continue;
        }
        if(x.category===g.category&&x.expected===g.count&&/^-\d{1,9}$/.test(x.groupKey||""))
          groupKeys.set(g,x.groupKey);
        if(x.expanderState==="collapsed"){
          if(!Array.isArray(x.rows)||x.rows.length||x.hasMore===true){
            report(g,"category_state_conflict");todo.delete(g);continue;
          }
          if(groupKeys.has(g)&&!expandedAttempts.has(g)){
            // One state-specific open attempt per category. Never close
            // an already-open group just because it has no rows.
            const action=await toggle(g,groupKeys.get(g),true);
            expandedAttempts.set(g,action);
            if(!same()||action==="wrong_company")return false;
            if(action==="clicked"){active=true;break;}
          }
          continue;
        }
      }
      if(x?.status==="observed"&&(x.rows?.length>0||x.hasMore===true)){
        let r;
        const collectStarted=now(),budget=sabyFleetExpansionBudget(g.count);
        try{
          r=await collectTree(page,{expected:g.count,category:g.category,
            originalUrl,initialSnapshot:x,read:readTree,wait,now,
            maxClicks:budget.maxClicks,maxMs:Math.max(1,Math.min(budget.maxMs,deadline-now())),
            reuseGrowthSnapshot});
        }catch{r={status:"incomplete",reason:"read_failed",expected:g.count,same_company:same()};}
        spent.set(g,spent.get(g)+Math.max(0,now()-collectStarted));
        if(!same())return false;
        if(r?.status==="complete"&&r.expected===g.count&&r.vehicles?.length===g.count)
          g.vehicles=r.vehicles;
        // A genuine absent footer before ANY expansion is a bounded
        // recovery opportunity only if a fully verified summary category
        // can actually be released. Re-read from scratch, never combine
        // unverified rows or repeat a pagination click.
        if(r?.reason==="footer_missing"&&r.clicks===0&&(r.footer_state==="absent"||r.footer_state==="button_missing"&&r.scroll_moves>0)&&
          !footerRecovery.has(g)){
          const freed=await releaseCompletedWindow();
          if(freed==="wrong_company")return false;
          if(freed==="clicked"){
            footerRecovery.add(g);active=true;
            notify(onDiagnostic,{reason:"category_footer_recovery",category:g.category,
              expected:g.count,release:freed});
            break;
          }
        }
        todo.delete(g);active=true;
        // The live HTML demonstrates a shared rendered-row window:
        // collapsing one group can expose rows in a different group.
        // Release only fully collected groups; their rows are retained
        // in memory, and a fresh exact expander state gates the action.
        if(g.vehicles&&todo.size&&groupKeys.has(g)&&x.expanderState==="expanded"){
          const action=await toggle(g,groupKeys.get(g),false);
          released.set(g,action);
          if(!same()||action==="wrong_company")return false;
          report(g,"read_failed",r);
          if(action==="clicked")break;
        }else report(g,"read_failed",r);
        continue;
      }
      if(x?.status!=="observed"&&!transient.has(x?.reason)){
        report(g,x?.reason);todo.delete(g);
      }
    }
    if(!same())return false;
    if(!todo.size||now()>=deadline)break;
    // At most the same 20 no-progress rounds as the old per-group
    // loop. An active collection may have allowed other groups to
    // mount, so re-check them before spending another passive wait.
    if(active){idle=0;continue;}
    // A group completed directly from summary tiles can also occupy
    // the drawer's rendered row window. Only on a stalled round, try
    // releasing those independently complete groups once, and only
    // from a freshly observed matching expanded header.
    const freed=await releaseCompletedWindow();
    if(freed==="wrong_company")return false;
    if(freed==="clicked"){idle=0;continue;}
    if(++idle>=20)break;
    await wait(400);
  }
  if(!same())return false;
  for(const g of todo)report(g,now()>=deadline?"time_limit":
    transient.has(lastSeed.get(g))?lastSeed.get(g):
    lastSeed.get(g)==="category_collapsed"?"category_collapsed":
    ["observed_no_rows","expanded_no_rows"].includes(lastSeed.get(g))?"footer_missing":"read_failed");
  return true;
}
// PR177 live log: tile clicks did not mount the drawer. The user's
// 27 November screen recording confirms that the exact interactive
// widget HEADER opens the whole fleet. Detect real drawer presence;
// never re-toggle a mounted, hidden, ambiguous or previously seen drawer.
export function scanSabyVehicleDrawerPresenceDOM(){
  const wrappers=[...document.querySelectorAll(
    '[templateforlog="ContractorCard/Cards/transportCard:All"]'
  )];
  const captions=[...document.querySelectorAll(
    '.controls-StackTemplate-content .controls-StackTemplate__caption [title="Автопарк"]'
  )];
  if(wrappers.length>1||captions.length>1)return "ambiguous";
  if(!captions.length)return wrappers.length?"mounted":"absent";
  const caption=captions[0];
  if(wrappers.length===1&&!wrappers[0].contains(caption))return "ambiguous";
  const r=caption.getBoundingClientRect(),s=getComputedStyle(caption);
  return r.width>0&&r.height>0&&s.display!=="none"&&
    s.visibility!=="hidden"&&s.visibility!=="collapse"&&s.opacity!=="0"?
      "visible":"mounted";
}
const readDrawerPresenceDefault=page=>page.evaluate(scanSabyVehicleDrawerPresenceDOM);

export async function openSabyAllVehicleDrawer(page,{
  originalUrl,summary,readSummary,knownOpen=false,
  readPresence=readDrawerPresenceDefault,
  wait=ms=>new Promise(r=>setTimeout(r,ms)),now=()=>Date.now(),
  deadline=now()+175000
}={}){
  const same=()=>compareSabyVerifiedFleetDetail(originalUrl,page?.url?.()).ok===true;
  const startingUrl=page?.url?.();
  let attempts=0,polls=0,encountered=knownOpen===true,lastPresence="unknown",alternateAllowed=false;
  const finish=status=>({status,opened:status==="visible",attempts,polls,
    encountered,lastPresence,uiChanged:same()&&page.url()!==startingUrl,alternateAllowed});
  const inspect=async()=>{
    if(!same())return "route_guard";
    if(now()>=deadline)return "time_limit";
    let x;
    try{x=await readPresence(page);}catch{return "presence_failed";}
    polls++;
    if(!same())return "route_guard";
    if(!["visible","mounted","absent","ambiguous"].includes(x))return "presence_failed";
    lastPresence=x;
    if(x!=="absent")encountered=true;
    return x;
  };
  if(!same())return finish("route_guard");
  // Only a reconciled summary with real positive tile keys can
  // authorize disclosure. A drawer-derived index is read-only.
  const canOpen=!knownOpen&&Array.isArray(summary?.groups)&&
    summary.groups.length>0&&summary.groups.every(g=>/^\d{1,9}$/.test(g?.key||""))&&
    typeof readSummary==="function";
  let state=await inspect();
  if(!["mounted","absent"].includes(state))return finish(state);
  if(!encountered&&canOpen){
    let live;
    try{live=await readSummary();}catch{return finish("summary_changed");}
    if(!same())return finish("route_guard");
    if(!live||live.count!==summary.count||signature(live)!==signature(summary))
      return finish("summary_changed");
    // Exact supplied outerHTML, not the side navigation title, a
    // category tile, vehicle row, broad text locator or old coordinates.
    const target=page.locator('[data-qa="contractorCard-transport"] span[data-qa="contractorCard-transport__header"].contractor-Dialog-customHeader__clickable')
      .filter({hasText:/^\s*Автопарк компании\s*$/u,visible:true});
    try{
      const count=await target.count();
      if(count!==1||!await target.isVisible()){
        // An absent clickable class is distinct from an ambiguous
        // interactive header. Only the exact visible non-clickable
        // widget header can authorize an alternative accordion action.
        if(count===0&&same()){
          const plain=page.locator('[data-qa="contractorCard-transport"] [data-qa="contractorCard-transport__header"]:not(.contractor-Dialog-customHeader__clickable)')
            .filter({hasText:/^\s*Автопарк компании\s*$/u,visible:true});
          alternateAllowed=await plain.count()===1&&await plain.isVisible()&&same();
        }
        return finish("header_unavailable");
      }
    }catch{return finish("header_unavailable");}
    if(!same())return finish("route_guard");
    state=await inspect();
    if(!["mounted","absent"].includes(state))return finish(state);
    if(state==="absent"&&!encountered){
      if(now()>=deadline)return finish("time_limit");
      attempts++;
      try{await target.click({timeout:Math.max(1,Math.min(4000,deadline-now()))});}
      catch{return finish(same()?"click_failed":"route_guard");}
      if(!same())return finish("route_guard");
    }
  }
  // The recording shows that this header toggles the popup. One
  // click only; never retry the same toggle during this visit.
  for(let i=0;i<20;i++){
    if(i>0){
      if(now()>=deadline)return finish("time_limit");
      await wait(Math.min(400,deadline-now()));
    }
    state=await inspect();
    if(!["mounted","absent"].includes(state))return finish(state);
  }
  return finish(encountered?"mounted_unready":"absent_after_wait");
}

// Complete small fleets need one DOM read. For longer lists, use
// existing scoped tree/footer protocol and one exact tile disclosure.
export async function collectSabyVehicleInventory(page,{
  originalUrl,quick=false,wait=ms=>new Promise(r=>setTimeout(r,ms)),
  readSummary=readSabyVehicleSummary,readTree=readSabyFleetTree,collectTree=collectSabyFleetTree,now=()=>Date.now(),
  recoverSummary=null,pollAfterHeading=false,openNavigation=false,
  recoverNavigation=recoverSabyVehicleNavigation,onDiagnostic,
  sharedCategoryHydration=false,preferNavigation=false,
  readDrawerPresence=readDrawerPresenceDefault,retryPriorityCategories=[],headerNavigationRecovery=false,
  retryPriorPartial=null,retryCurrentPartial=false,reuseGrowthSnapshot=false
}={}){
  const guard=()=>compareSabyVerifiedFleetDetail(originalUrl,page?.url?.());
  const same=()=>guard().ok===true;
  const missing={status:"missing",fleet:null,partial:null,trucks:null,drawerOpened:false,navigationAttempted:false};
  const initial=guard();
  if(!initial.ok){notify(onDiagnostic,routeDiagnostic(initial,"route_guard_before"));return missing;}
  const read=()=>readSummary(page,originalUrl,{onDiagnostic});
  let raw=await read();
  // Only after the existing full path found its exact heading: the title
  // may precede asynchronously mounted category tiles and counters.
  // No extra visit, scroll or click; quick contact-first reads never wait.
  // A known visible accordion can directly reveal the summary or
  // drawer. Use the already established one-click recovery before
  // repeating the same missing-summary scan in full production.
  let opened=false,navigationTried=false,drawerAttempted=false,drawerEncountered=false;
  if(!raw&&!quick&&openNavigation&&preferNavigation&&same()){
    const recovery=await recoverNavigation(page,{
      originalUrl,wait,onDiagnostic,readSummary:()=>readSummary(page,originalUrl)
    });
    missing.navigationAttempted=recovery?.navigationAttempted===true;
    navigationTried=missing.navigationAttempted||Boolean(recovery?.summary);
    raw=recovery?.summary||null;opened=recovery?.drawerOpened===true;
  }
  if(!raw&&!quick&&pollAfterHeading&&!navigationTried){
    for(let i=0;i<3&&!raw&&same();i++){
      await wait(350);
      if(!same())return missing;
      raw=await read();
    }
  }
  if(!raw&&!quick&&recoverSummary&&same()){
    // Reuse the bounded, exact scoped profile scroller. Search for the
    // reconciled summary itself, not just a possibly early heading.
    const recovery=await recoverSummary(page,{readHeading:read,sameCompany:same,wait});
    raw=recovery?.heading||null;
  }
  if(!raw&&!quick&&openNavigation&&!navigationTried&&same()){
    const recovery=await recoverNavigation(page,{
      originalUrl,wait,onDiagnostic,readSummary:()=>readSummary(page,originalUrl)
    });
    missing.navigationAttempted=recovery?.navigationAttempted===true;
    raw=recovery?.summary||null;
    opened=recovery?.drawerOpened===true;
  }
  if(!same()||!raw)return missing;
  const s=structuredClone(raw);
  const outcome=()=>{
    if(!same())return missing;
    const fleet=verifiedSabyVehicleFleet({status:"verified",count:s.count,groups:s.groups});
    const group=s.groups.find(g=>g.category==="Грузовые");
    const trucks=group?.vehicles?{status:"verified",count:group.count,vehicles:group.vehicles}:null;
    const partial=fleet?null:verifiedSabyVehiclePartial({
      status:"partial",announced_count:s.count,
      categories:s.groups.map(({category,count})=>({category,count})),
      groups:s.groups.filter(g=>g.vehicles)
    });
    return {status:fleet?"verified":"partial",fleet,partial,trucks,drawerOpened:opened,
      drawerAttempted,drawerEncountered,navigationAttempted:missing.navigationAttempted};
  };
  if(s.groups.every(g=>g.vehicles)||quick)return outcome();
  const pending=s.groups.filter(g=>!g.vehicles);
  // History is a scheduling hint, not fresh inventory. Only a strictly
  // validated prior partial with an EXACT reconciled category index
  // may postpone known groups. A changed index disables the shortcut.
  const prior=sharedCategoryHydration?verifiedSabyVehiclePartial(retryPriorPartial):null;
  const sameIndex=prior&&prior.announced_count===s.count&&
    categorySignature({groups:prior.categories})===categorySignature(s);
  const oldGroups=sameIndex?prior.groups:[];
  const delayed=pending.filter(g=>oldGroups.some(old=>old.category===g.category&&old.count===g.count));
  const unknown=pending.filter(g=>!delayed.includes(g));
  const selectiveRetry=delayed.length>0&&unknown.length>0;
  // Only for the already-owned, exact-index retry. Never inject old
  // vehicles into s.groups, even if the historical count agrees.

  // A retry can have several large independently verified categories
  // already persisted. Re-read all categories for any fresh complete
  // fleet, but spend the bounded window on the unresolved ones FIRST.
  // Priority is scheduling only: no prior rows are promoted to fresh.
  if(sharedCategoryHydration&&Array.isArray(retryPriorityCategories)){
    const priority=new Set(retryPriorityCategories.filter(isSabyVehicleCategory));
    if(priority.size)pending.sort((a,b)=>Number(priority.has(b.category))-Number(priority.has(a.category)));
  }
  // Only the full shared production path uses adaptive budget. Sum
  // pending counts, not already complete tile groups. The one-card
  // deadline and per-category caps remain hard limits.
  const budgetMs=sharedCategoryHydration?
    sabyFleetExpansionBudget(pending.reduce((n,g)=>n+g.count,0)).maxMs:175000;
  const deadline=now()+budgetMs;
  try{
    if(sharedCategoryHydration){
      const opening=await openSabyAllVehicleDrawer(page,{
        originalUrl,summary:s,readSummary:read,
        knownOpen:opened,readPresence:readDrawerPresence,wait,now,deadline
      });
      if(!same())return missing;
      opened=opening.opened;
      drawerAttempted=opening.attempts>0;
      drawerEncountered=opening.encountered;
      notify(onDiagnostic,{reason:"drawer_opening",opening_target:"widget_header",opening_status:opening.status,
        drawer_clicks:opening.attempts,drawer_polls:opening.polls,
        drawer_seen:opened,drawer_mounted_seen:opening.encountered,
        last_presence:opening.lastPresence,ui_changed:opening.uiChanged});
      // A small fleet may have a non-clickable header. The already
      // established exact accordion control is an alternate route ONLY
      // if no drawer/control was clicked or seen, and only if its
      // independently reconciled index matches the original summary.
      if(!opened&&opening.status==="header_unavailable"&&
         opening.alternateAllowed&&!opening.encountered&&!opening.attempts&&headerNavigationRecovery&&!navigationTried&&
         !missing.navigationAttempted&&same()&&now()<deadline){
        const recovered=await recoverNavigation(page,{
          originalUrl,wait,onDiagnostic,readSummary:async()=>null
        });
        missing.navigationAttempted=recovered?.navigationAttempted===true;
        if(!same())return missing;
        if(recovered?.drawerOpened===true&&recovered.summary?.count===s.count&&
           Array.isArray(recovered.summary.groups)&&recovered.summary.groups.every(g=>/^-\d{1,9}$/.test(g.key||""))&&
           new Set(recovered.summary.groups.map(g=>g.key)).size===s.groups.length&&
           categorySignature(recovered.summary)===categorySignature(s)&&now()<deadline){
          opened=true;drawerEncountered=true;
          // Reconciled drawer index uses negative actual tree keys.
          for(const g of pending){
            const match=recovered.summary.groups.find(x=>x.category===g.category&&x.count===g.count);
            if(match&&/^-\d{1,9}$/.test(match.key||""))g.key=match.key;
          }
        }
      }
      // No category polls against a drawer that never appeared. Keep
      // the summary/complete groups, not a fictional open panel.
      if(!opened)return outcome();
      const multiset=g=>JSON.stringify(g.vehicles.map(v=>JSON.stringify([v.model,v.year])).sort());
      const contradiction=()=>s.groups.some(x=>Array.isArray(x.vehicles)&&oldGroups.some(old=>
        old.category===x.category&&multiset(old)!==multiset(x)));
      if(retryCurrentPartial&&selectiveRetry&&!contradiction()){
        // Finish the unresolved groups first, with the original total
        // deadline and existing shared-window recovery. On a stalled
        // drawer, verified-in-this-sweep historical categories may be
        // collapsed using their freshly observed exact header. This
        // frees the shared window without fetching hundreds of rows.
        const first=await collectSabyPendingVehicleGroups(page,unknown,{
          originalUrl,readTree,collectTree,wait,now,deadline,onDiagnostic,
          completedGroups:s.groups.filter(g=>Array.isArray(g.vehicles)),
          navigationGroups:delayed,reuseGrowthSnapshot
        });
        if(!first||!same())return missing;
        if(unknown.some(g=>!g.vehicles)&&!contradiction()){
          notify(onDiagnostic,{reason:"retry_prior_groups_preserved",categories:delayed.length,
            vehicles:delayed.reduce((n,g)=>n+g.count,0),policy:"current_sweep"});
          // Existing dated partial merge retains previously verified
          // groups. Never promote them to a freshly complete inventory.
          return outcome();
        }
        // All missing groups recovered: re-read the remaining categories
        // for independent full verification. If a contradiction appeared,
        // refresh them even though a full result may remain impossible.
        const second=await collectSabyPendingVehicleGroups(page,delayed,{
          originalUrl,readTree,collectTree,wait,now,deadline,onDiagnostic,
          completedGroups:s.groups.filter(g=>Array.isArray(g.vehicles)),
          reuseGrowthSnapshot
        });
        return second?outcome():missing;
      }
      const deferPriorGroup=selectiveRetry?(g,todo,reports)=>{
        if(!delayed.includes(g)||unknown.some(x=>todo.has(x)))return false;
        const unresolved=unknown.filter(x=>!x.vehicles);
        // The original shared-window order/recovery remains unchanged.
        // Never skip when an unresolved category may still mount or
        // gain rows after another group is released.
        if(!unresolved.length||!unresolved.every(x=>{
          const f=reports.get(x);
          return f?.reason==="invalid_model"&&f.observed_rows===x.count&&f.same_company===true;
        }))return false;
        return !s.groups.some(x=>Array.isArray(x.vehicles)&&oldGroups.some(old=>
          old.category===x.category&&multiset(old)!==multiset(x)));
      }:null;
      const safe=await collectSabyPendingVehicleGroups(page,pending,{
        originalUrl,readTree,collectTree,wait,now,deadline,onDiagnostic,deferPriorGroup,reuseGrowthSnapshot,
        completedGroups:s.groups.filter(g=>Array.isArray(g.vehicles))
      });
      return safe?outcome():missing;
    }
    const caption=page.locator('.controls-StackTemplate-content .controls-StackTemplate__caption [title="Автопарк"]');
    const n=await caption.count();
    if(n>1||!same())return outcome();
    const visibleDrawer=n===1&&await caption.isVisible();
    // For an index acquired from the open drawer, losing the caption
    // is a failed read, not permission to click a stale summary tile.
    if(opened&&!visibleDrawer)return outcome();
    opened=visibleDrawer;
    if(!opened){
      const live=await read();
      if(!live||signature(live)!==signature(s)||live.count!==s.count||!same())return outcome();
      const target=page.locator('[data-qa="contractorCard-transport"] [data-qa="item"][item-key="'+pending[0].key+'"] .contractorCard-transport__tileContainer');
      if(await target.count()!==1||!await target.isVisible()||!same())return outcome();
      await target.click({timeout:4000});opened=true;
    }
    for(const g of pending){
      if(!same()||now()>=deadline)return outcome();
      let seed=null;
      for(let i=0;i<20&&now()<deadline;i++){
        if(!same())return missing;
        const x=await readTree(page,{expected:g.count,category:g.category});
        if(!same())return missing;
        if(x?.status==="observed"&&(x.rows?.length>0||x.hasMore===true)){
          // For navigation-discovered categories, the actual tree group
          // must remain the same structural group from the index.
          if(/^-/u.test(g.key)&&x.groupKey!==g.key)break;
          seed=x;break;
        }
        if(!["tree_missing","truck_category_missing","read_failed"].includes(x?.reason)&&x?.status!=="observed")break;
        if(i<19)await wait(400);
      }
      if(!seed)continue;
      const r=await collectTree(page,{expected:g.count,category:g.category,originalUrl,initialSnapshot:seed,read:readTree,wait,maxMs:Math.max(1000,deadline-now())});
      if(!same())return missing;
      if(r?.status==="complete"&&r.expected===g.count&&r.vehicles?.length===g.count)g.vehicles=r.vehicles;
    }
  }catch{/* No speculative second click. */}
  return outcome();
}
