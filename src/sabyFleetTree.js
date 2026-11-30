// Saby contractor vehicle widget: REAL Wasaby tree identifiers.
// User provided a Chrome recording and a 2026-11-12 DOM snapshot:
//  item-key="-3"                      => category "Грузовые 220"
//  item-parent-key="-3"               => its independent vehicle records
//  item-key="node-footer--3"          => this category's footer
//  [data-qa="navigation-button"] with CHILD [title="Ещё"].
// Category IDs are dynamic. Never assume -3, click anonymous dots,
// count VIN text leaves as vehicles or deduplicate equal model/year labels.
//
// Used by the gated headed production collector and the isolated smoke.
import {sabyCardRoute} from "./sabyCard.js";
import {compareSabyVerifiedFleetDetail}
  from "./sabyFleetRouteContinuity.js";
import {isSabyTruckVehicleLabel,SABY_NON_VEHICLE_LABEL_PATTERN}
  from "./sabyVehicleLabels.js";
import {isSabyVehicleCategory} from "./sabyVehicleInventory.js";

const reasons=new Set([
  "complete","invalid_setup","wrong_company","tree_missing",
  "multiple_tree_panels","truck_category_missing",
  "truck_category_ambiguous","truck_count_mismatch",
  "invalid_group_key","invalid_item_key","duplicate_item_key",
  "invalid_model","invalid_row_count","row_prefix_changed",
  "footer_missing","footer_ambiguous","footer_not_collapsed",
  "button_missing","click_failed","no_growth","click_limit",
  "time_limit","read_failed","category_collapsed","category_state_conflict"
]);
// Actual Nov 30 acceptance: 8 initial rows and 8 added per click,
// 168 rows after 20 clicks. Use that observed batch size ONLY to plan
// capacity; actual count, IDs and ordered prefix still prove completion.
// Normal small fleets keep the existing ceiling and no-growth stop.
// Full-card callers opt in explicitly; other callers retain old defaults.
const MAX_FLEET_TREE_CLICKS=160;
const MAX_FLEET_TREE_MS=600000;
export function sabyFleetExpansionBudget(count){
  const n=Number.isSafeInteger(count)&&count>=1&&count<=35000?count:0;
  return {
    maxClicks:n<=168?20:Math.min(MAX_FLEET_TREE_CLICKS,Math.ceil(n/8)+2),
    maxMs:Math.min(MAX_FLEET_TREE_MS,Math.max(175000,15000+Math.ceil(n/8)*3500))
  };
}
const footerStates=new Set(["absent","button_missing","button_ambiguous",
  "more_label_missing","more_label_ambiguous","not_collapsed","ready"]);
const rowIssues=new Set(["invalid_item_key","missing_label","short_label","long_label",
  "non_model_label","truncated_label","no_letters","model_rejected"]);
const nonModelLabel=new RegExp(SABY_NON_VEHICLE_LABEL_PATTERN,"iu");
function invalidRowIssue(raw){
  const key=String(raw?.key||""),label=String(raw?.label||"").replace(/\s+/g," ").trim();
  if(!/^[a-zA-Z0-9_-]{1,100}$/.test(key)||key.startsWith("node-footer"))return "invalid_item_key";
  if(!label)return "missing_label";
  if(label.length<3&&!/^(?:DS|MG)$/iu.test(label))return "short_label";
  if(label.length>150)return "long_label";
  if(nonModelLabel.test(label))return "non_model_label";
  if(/(?:\.\.\.|…)\s*$/.test(label))return "truncated_label";
  if(!/[a-zа-яё]/iu.test(label))return "no_letters";
  return "model_rejected";
}
const limited=(n,max)=>Number.isSafeInteger(n)&&n>=0?
  Math.min(n,max):null;
export function safeSabyFleetTreeReport(raw={}){
  return {
    status:raw?.status==="complete"?"complete":"incomplete",
    reason:reasons.has(raw?.reason)?raw.reason:"invalid_setup",
    expected:limited(raw?.expected,5000),
    rows:limited(raw?.rows,5000),
    clicks:limited(raw?.clicks,MAX_FLEET_TREE_CLICKS),
    samples:limited(raw?.samples,MAX_FLEET_TREE_CLICKS*26+2),
    same_company:raw?.same_company===true,
    ...(footerStates.has(raw?.footer_state)?{footer_state:raw.footer_state}:{}),
    ...(Number.isSafeInteger(raw?.scroll_moves)&&raw.scroll_moves>0?{scroll_moves:limited(raw.scroll_moves,MAX_FLEET_TREE_CLICKS)}:{}),
    ...(rowIssues.has(raw?.row_issue)?{row_issue:raw.row_issue,
      row_index:limited(raw.row_index,5000)}:{})
  };
}
export function sabyFleetTreeFooterKey(groupKey){
  return /^-\d{1,9}$/.test(String(groupKey||""))?
    "node-footer-"+groupKey:null;
}

export function parseSabyFleetTreeRow(raw) {
  const key=String(raw?.key||"");
  const label=String(raw?.label||"").replace(/\s+/g," ").trim();
  if(!/^[a-zA-Z0-9_-]{1,100}$/.test(key)||
     key.startsWith("node-footer"))
    return null;
  if(!isSabyTruckVehicleLabel(label))return null;
  const match=label.match(/^(.+?)[,;]\s*((?:19|20)\d{2})(?:\s*г\.?)?$/u);
  const model=match?match[1].trim():label;
  if(!isSabyTruckVehicleLabel(model))return null;
  return {key,model,year:match?Number(match[2]):null};
}

// Strict ordered prefix by unique Saby item IDs. Repeated model-year
// strings are distinct vehicles when their keys differ.
export function validateSabyFleetTreeSnapshot(
  snapshot,{expected,previousRows=[],previousGroupKey=null,category="Грузовые"}={}
){
  if(snapshot?.status!=="observed")
    return {status:"invalid",reason:reasons.has(snapshot?.reason)?
      snapshot.reason:"tree_missing"};
  if(!Number.isSafeInteger(expected)||expected<1||expected>5000)
    return {status:"invalid",reason:"invalid_setup"};
  if(!isSabyVehicleCategory(category)||(snapshot.category??"Грузовые")!==category)
    return {status:"invalid",reason:"truck_category_ambiguous"};
  if(snapshot.expected!==expected)
    return {status:"invalid",reason:"truck_count_mismatch"};
  if(!sabyFleetTreeFooterKey(snapshot.groupKey))
    return {status:"invalid",reason:"invalid_group_key"};
  if(previousGroupKey!==null&&previousGroupKey!==snapshot.groupKey)
    return {status:"invalid",reason:"invalid_group_key"};
  if(!Array.isArray(snapshot.rows)||snapshot.rows.length>expected)
    return {status:"invalid",reason:"invalid_row_count"};
  if(snapshot.expanderState==="collapsed"&&(snapshot.rows.length||snapshot.hasMore===true))
    return {status:"invalid",reason:"category_state_conflict"};
  const ids=new Set(),rows=[];
  for(const raw of snapshot.rows){
    const row=parseSabyFleetTreeRow(raw);
    if(!row)return {status:"invalid",reason:"invalid_model",
      row_issue:invalidRowIssue(raw),row_index:rows.length};
    if(ids.has(row.key))
      return {status:"invalid",reason:"duplicate_item_key"};
    ids.add(row.key);
    rows.push(row);
  }
  if(rows.length<previousRows.length)
    return {status:"invalid",reason:"row_prefix_changed"};
  for(let i=0;i<previousRows.length;i++){
    const left=previousRows[i],right=rows[i];
    if(left?.key!==right.key||left?.model!==right.model||
       (left?.year??null)!==(right.year??null))
      return {status:"invalid",reason:"row_prefix_changed"};
  }
  return {status:"valid",rows,groupKey:snapshot.groupKey,
    hasMore:snapshot.hasMore===true,
    footerKey:snapshot.footerKey,footerState:snapshot.footerState};
}

export async function readSabyFleetTree(page,{expected,discoverCount=false,category="Грузовые"}={}){
  // Discovery is explicit and never supplies an inferred zero. The
  // exact same visible drawer/category/row checks still apply.
  const discover=discoverCount===true&&expected===undefined;
  if(!isSabyVehicleCategory(category)||(!discover&&(!Number.isSafeInteger(expected)||expected<1||expected>5000))||
     sabyCardRoute(page?.url?.())!=="detail")
    return {status:"invalid",reason:"invalid_setup"};
  try {
    return await page.evaluate(({expected,discover,category})=>{
      const norm=t=>String(t||"").replace(/\s+/g," ").trim();
      const visible=e=>{
        if(!e?.getBoundingClientRect)return false;
        const r=e.getBoundingClientRect(),st=getComputedStyle(e);
        if(st.display==="none"||st.visibility==="hidden"||st.visibility==="collapse"||
           st.opacity==="0"||r.width<=0||r.height<=0)return false;
        // Exact transport popup observed in both source snapshots:
        // the application may resize/reposition it on different screens.
        // Keep the historical geometry guard for untyped legacy panels.
        if(r.width>230&&r.height>260&&r.right>innerWidth*.6)return true;
        return Boolean(e.closest?.('[templateforlog="ContractorCard/Cards/transportCard:All"]'))&&
          r.right>0&&r.left<innerWidth&&r.bottom>0&&r.top<innerHeight;
      };
      // Summary tiles also say "Грузовые 220", but only this
      // right-hand template with caption "Автопарк" owns the tree.
      const panels=[...document.querySelectorAll(
        ".controls-StackTemplate-content"
      )].filter(e=>visible(e)&&[...e.querySelectorAll(
        ".controls-StackTemplate__caption [title]"
      )].some(h=>h.getAttribute("title")==="Автопарк"));
      if(!panels.length)
        return {status:"invalid",reason:"tree_missing",detail:"panel_not_visible_or_missing"};
      if(panels.length!==1)
        return {status:"invalid",reason:"multiple_tree_panels"};
      const panel=panels[0];
      const lists=[...panel.querySelectorAll(".controls-ListViewV")];
      if(lists.length!==1)
        return {status:"invalid",reason:"tree_missing",detail:lists.length?"list_ambiguous":"list_missing"};
      const list=lists[0];
      const categories=[...list.querySelectorAll(
        '[data-qa="item"][item-key]:not([item-parent-key])'
      )].filter(e=>{
        const title=e.querySelector(".controls-fontsize-2xl");
        return title&&norm(title.textContent)===category;
      });
      if(!categories.length)
        return {status:"invalid",reason:"truck_category_missing"};
      if(categories.length!==1)
        return {status:"invalid",reason:"truck_category_ambiguous"};
      const group=categories[0],key=group.getAttribute("item-key");
      if(!/^-\d{1,9}$/.test(key||""))
        return {status:"invalid",reason:"invalid_group_key"};
      const countNodes=[...group.querySelectorAll(".controls-DecoratorNumber")];
      const countText=norm(countNodes[0]?.textContent).replace(/\s+/g,"");
      const announced=Number(countText);
      if(countNodes.length!==1||!/^\d{1,5}$/.test(countText)||
         announced<1||announced>5000||(!discover&&announced!==expected))
        return {status:"invalid",reason:"truck_count_mismatch"};
      // The exact negative numeric group key was validated above.
      // Let the browser select only its children instead of repeatedly
      // materializing all categories' thousands of vehicle DOM handles.
      const vehicleEls=[...list.querySelectorAll(
        '[data-qa="item"][item-parent-key="'+key+'"][item-key]'
      )];
      const rows=[];
      for(const element of vehicleEls){
        // First direct model child only: gray VIN and GRZ metadata
        // are separate children inside the SAME vehicle row.
        const content=element.querySelector(
          ".controls-margin_left-2xs.controls-padding_left-3xl"
        );
        const first=content?.querySelector(":scope > div:first-child");
        rows.push({
          key:element.getAttribute("item-key"),
          label:norm(first?.textContent)
        });
      }
      const footerKey="node-footer-"+key;
      const footers=[...list.querySelectorAll(
        '[data-qa="item"][item-key="'+footerKey+'"]'
      )];
      if(footers.length>1)
        return {status:"invalid",reason:"footer_ambiguous"};
      const footer=footers[0]||null;
      const buttons=footer?[...footer.querySelectorAll('[data-qa="navigation-button"]')]:[];
      const button=buttons.length===1?buttons[0]:null;
      const moreLabels=button?[...button.querySelectorAll('[title="Ещё"]')]:[];
      const footerState=!footer?"absent":buttons.length===0?"button_missing":
        buttons.length!==1?"button_ambiguous":moreLabels.length===0?"more_label_missing":
        moreLabels.length!==1?"more_label_ambiguous":
        !button.classList.contains("controls-BigSeparator__collapsed")?"not_collapsed":"ready";
      const hasMore=footerState==="ready";
      // Both state classes were confirmed on the same live Saby
      // transportCard:All drawer, before and after a manual collapse.
      // Absence of rows alone is NOT evidence that a group is collapsed.
      let expanderState="unknown";
      if(panel.closest('[templateforlog="ContractorCard/Cards/transportCard:All"]')&&
         group.classList.contains("controls-Tree__item")&&
         group.querySelectorAll(".controls-fontsize-2xl").length===1){
        const expanders=[...group.querySelectorAll('[data-qa="item-expander"]')];
        if(expanders.length===1){
          const el=expanders[0],cls=el.classList,r=el.getBoundingClientRect(),css=getComputedStyle(el);
          const collapsed=cls.contains("controls-TreeGrid__row-expander_collapsed")&&
            cls.contains("controls-TreeGrid__row-expander_hiddenNode_default_collapsed");
          const expanded=cls.contains("controls-TreeGrid__row-expander_expanded")&&
            cls.contains("controls-TreeGrid__row-expander_hiddenNode_default_expanded");
          const contradictory=collapsed&&(
            cls.contains("controls-TreeGrid__row-expander_expanded")||
            cls.contains("controls-TreeGrid__row-expander_hiddenNode_default_expanded"))||
            expanded&&(cls.contains("controls-TreeGrid__row-expander_collapsed")||
            cls.contains("controls-TreeGrid__row-expander_hiddenNode_default_collapsed"));
          if(r.width>0&&r.height>0&&css.display!=="none"&&css.visibility==="visible"&&
             css.opacity!=="0"&&collapsed!==expanded&&!contradictory)
            expanderState=collapsed?"collapsed":"expanded";
        }
      }
      return {status:"observed",expected:announced,groupKey:key,
        category,footerKey,rows,hasMore,footerState,expanderState};
    },{expected,discover,category});
  }catch {
    return {status:"invalid",reason:"read_failed"};
  }
}

// Set a category state using ONLY the live observed expander selector.
// Navigation and count/category proof are independently rechecked before
// every action. Unknown/ambiguous layouts do not authorize any click.
// A caller must treat "clicked" as an action, never as proof of new rows.
export async function setSabyFleetCategoryExpanded(page,{
  originalUrl,category,expected,groupKey,expanded,read=readSabyFleetTree,
  timeoutMs=2500
}={}){
  const same=()=>compareSabyVerifiedFleetDetail(originalUrl,page?.url?.()).ok===true;
  if(!same())return "wrong_company";
  if(!isSabyVehicleCategory(category)||!Number.isSafeInteger(expected)||expected<1||expected>5000||
     !sabyFleetTreeFooterKey(groupKey)||typeof expanded!=="boolean"||
     typeof read!=="function"||typeof page?.locator!=="function")return "unavailable";
  const wanted=expanded?"expanded":"collapsed",from=expanded?"collapsed":"expanded";
  try{
    const snapshot=await read(page,{expected,category});
    if(!same())return "wrong_company";
    if(snapshot?.status!=="observed"||snapshot.category!==category||
       snapshot.expected!==expected||snapshot.groupKey!==groupKey||
       !Array.isArray(snapshot.rows)||snapshot.rows.length>expected||
       (snapshot.expanderState==="collapsed"&&(snapshot.rows.length||snapshot.hasMore===true)))
      return "unavailable";
    if(snapshot.expanderState===wanted)return "already";
    if(snapshot.expanderState!==from)return "unavailable";
    const panel=page.locator('[templateforlog="ContractorCard/Cards/transportCard:All"] '+
      '.controls-StackTemplate-content:has(.controls-StackTemplate__caption [title="Автопарк"])')
      .filter({visible:true});
    if(await panel.count()!==1)return "unavailable";
    const list=panel.locator(".controls-ListViewV");
    if(await list.count()!==1)return "unavailable";
    const categoryText=new RegExp("^\\s*"+category+"\\s*$","u");
    const countText=new RegExp("^\\s*"+String(expected).split("").join("\\s*")+"\\s*$","u");
    const group=list.locator('[data-qa="item"][item-key="'+groupKey+'"].controls-Tree__item:not([item-parent-key])')
      .filter({has:page.locator(".controls-fontsize-2xl").filter({hasText:categoryText})})
      .filter({has:page.locator(".controls-DecoratorNumber").filter({hasText:countText})});
    if(await group.count()!==1)return "unavailable";
    const target=group.locator('[data-qa="item-expander"].controls-TreeGrid__row-expander_'+from+
      '.controls-TreeGrid__row-expander_hiddenNode_default_'+from+
      ':not(.controls-TreeGrid__row-expander_'+wanted+')'+
      ':not(.controls-TreeGrid__row-expander_hiddenNode_default_'+wanted+')');
    if(await target.count()!==1||!await target.isVisible())return "unavailable";
    if(!same())return "wrong_company";
    // The state-specific locator cannot toggle a control that already
    // transitioned to the desired state. No force/coordinates/JS click.
    await target.click({timeout:Math.max(1,Math.min(2500,timeoutMs))});
    return same()?"clicked":"wrong_company";
  }catch{return same()?"click_failed":"wrong_company";}
}

// Nov 30 evidence: the exact group footer is a zero-height, empty
// controls-Tree__nodeFooter BELOW its own vertical viewport (not a missing
// selector). Wasaby may load more rows on scrolling or mount the normal
// "Ещё" button. Only move that observed drawer's vertical scroller.
// Every subsequent row still needs exact count, group key and prefix proof.
export async function revealSabyFleetFooter(page,{originalUrl,category,expected,groupKey}={}){
  const same=()=>compareSabyVerifiedFleetDetail(originalUrl,page?.url?.()).ok===true;
  if(!same())return "wrong_company";
  if(!isSabyVehicleCategory(category)||!Number.isSafeInteger(expected)||expected<1||
     expected>5000||!sabyFleetTreeFooterKey(groupKey)||typeof page?.evaluate!=="function")
    return "unavailable";
  try{
    const status=await page.evaluate(({category,expected,groupKey})=>{
      const norm=t=>String(t||"").replace(/\s+/g," ").trim();
      const visible=e=>{
        if(!e?.isConnected)return false;
        const r=e.getBoundingClientRect(),s=getComputedStyle(e);
        return r.width>0&&r.height>0&&s.display!=="none"&&
          !["hidden","collapse"].includes(s.visibility)&&s.opacity!=="0";
      };
      const panels=[...document.querySelectorAll(
        '[templateforlog="ContractorCard/Cards/transportCard:All"] .controls-StackTemplate-content'
      )].filter(e=>visible(e)&&[...e.querySelectorAll(".controls-StackTemplate__caption [title]")]
        .filter(h=>h.getAttribute("title")==="Автопарк").length===1);
      if(panels.length!==1)return "unavailable";
      const panel=panels[0],lists=panel.querySelectorAll(".controls-ListViewV");
      if(lists.length!==1)return "unavailable";
      const list=lists[0],groups=[...list.querySelectorAll(
        '[data-qa="item"][item-key="'+groupKey+'"].controls-Tree__item:not([item-parent-key])'
      )];
      if(groups.length!==1)return "unavailable";
      const group=groups[0],heads=group.querySelectorAll(".controls-fontsize-2xl"),
        counts=group.querySelectorAll(".controls-DecoratorNumber"),
        expanders=group.querySelectorAll('[data-qa="item-expander"]');
      if(heads.length!==1||norm(heads[0].textContent)!==category||counts.length!==1||
         norm(counts[0].textContent).replace(/\s+/g,"")!==String(expected)||
         expanders.length!==1)return "unavailable";
      const cls=expanders[0].classList;
      if(!cls.contains("controls-TreeGrid__row-expander_expanded")||
         !cls.contains("controls-TreeGrid__row-expander_hiddenNode_default_expanded")||
         cls.contains("controls-TreeGrid__row-expander_collapsed")||
         cls.contains("controls-TreeGrid__row-expander_hiddenNode_default_collapsed"))
        return "unavailable";
      const footers=list.querySelectorAll('[data-qa="item"][item-key="node-footer-'+groupKey+'"]');
      if(footers.length!==1)return "unavailable";
      const footer=footers[0],f=footer.getBoundingClientRect();
      if(!footer.classList.contains("controls-Tree__nodeFooter")||footer.children.length||
         f.height!==0||f.width<=0)return "unavailable";
      const rows=list.querySelectorAll('[data-qa="item"][item-parent-key="'+groupKey+'"][item-key]');
      if(rows.length<1||rows.length>=expected)return "unavailable";
      const scroller=list.closest('[data-qa="controls-Scroll__content"].controls-Scroll-ContainerBase__scroll_vertical');
      if(!scroller||!panel.contains(scroller)||!scroller.contains(footer)||!visible(scroller))
        return "unavailable";
      const r=scroller.getBoundingClientRect(),top=scroller.scrollTop,
        max=Math.max(0,scroller.scrollHeight-scroller.clientHeight);
      if(!Number.isFinite(top)||!Number.isFinite(max)||r.height<=0)return "unavailable";
      // A zero-height footer in view may just be awaiting its lazy render.
      // No speculative click; allow only one bounded wait in the collector.
      if(f.top>=r.top&&f.top<=r.bottom+1)return "visible_empty";
      if(f.top<r.top||top>=max-1)return "unavailable";
      const target=Math.min(max,Math.max(top,Math.ceil(top+f.top-r.bottom+Math.min(80,r.height/4))));
      if(target<=top+1)return "unavailable";
      scroller.scrollTop=target;
      return "scrolled";
    },{category,expected,groupKey});
    return same()&&["scrolled","visible_empty"].includes(status)?status:
      same()?"unavailable":"wrong_company";
  }catch{return same()?"unavailable":"wrong_company";}
}

/**
 * Bounded authorized expansion using exact Saby tree identifiers.
 * Vehicle keys stay internal; final XLSX receives model and year only.
 */
export async function collectSabyFleetTree(page,{
  expected,originalUrl,wait=ms=>new Promise(r=>setTimeout(r,ms)),
  now=()=>Date.now(),maxClicks=20,maxMs=175000,
  maxPolls=14,pollMs=300,read=readSabyFleetTree,initialSnapshot=null,category="Грузовые",
  revealFooter=revealSabyFleetFooter
}={}){
  let samples=0,clicks=0,scrollMoves=0,rows=[],groupKey=null,status="incomplete",
    reason="invalid_setup",footerState,rowIssue,rowIndex;
  const noteInvalid=checked=>{
    reason=checked.reason;
    rowIssue=checked.row_issue;
    rowIndex=checked.row_index;
  };
  const sameCompany=()=>sabyCardRoute(page?.url?.())==="detail"&&
    compareSabyVerifiedFleetDetail(originalUrl,page.url()).ok===true;
  const report=()=>({
    ...safeSabyFleetTreeReport({status,reason,expected,rows:rows.length,
      clicks,samples,scroll_moves:scrollMoves,same_company:sameCompany(),
      footer_state:footerState,row_issue:rowIssue,row_index:rowIndex}),
    // Private in-memory records only. Never place them in log progress.
    vehicles:status==="complete"?
      rows.map(({model,year})=>({model,year})):null
  });
  if(!isSabyVehicleCategory(category)||!Number.isSafeInteger(expected)||expected<1||expected>5000||
     typeof wait!=="function"||typeof now!=="function"||
     typeof read!=="function"||!page?.locator||!sameCompany()){
    reason="wrong_company";return report();
  }
  if(initialSnapshot!==null){
    const seed=validateSabyFleetTreeSnapshot(initialSnapshot,{expected,category});
    if(seed.status!=="valid"){noteInvalid(seed);return report();}
    rows=seed.rows;groupKey=seed.groupKey;
    // Do not accept even a complete seed without an independent fresh
    // read confirming its category, count and ordered prefix.
  }
  const deadline=now()+Math.min(MAX_FLEET_TREE_MS,Math.max(1,
    Number.isFinite(maxMs)?Math.floor(maxMs):175000));
  const limit=Math.min(MAX_FLEET_TREE_CLICKS,Math.max(1,
    Number.isFinite(maxClicks)?Math.floor(maxClicks):20));
  const polls=Math.min(25,Math.max(1,Math.floor(maxPolls)));
  for(let round=0;round<=limit;round++){
    if(!sameCompany()){reason="wrong_company";break;}
    if(now()>=deadline){reason="time_limit";break;}
    const raw=await read(page,{expected,category});samples++;
    const verified=validateSabyFleetTreeSnapshot(raw,{
      expected,previousRows:rows,previousGroupKey:groupKey,category
    });
    if(!sameCompany()){reason="wrong_company";break;}
    if(verified.status!=="valid"){noteInvalid(verified);break;}
    rows=verified.rows;groupKey=verified.groupKey;footerState=verified.footerState;
    if(rows.length===expected){
      if(sameCompany()){reason="complete";status="complete";}
      else reason="wrong_company";
      break;
    }
    if(round===limit){reason="click_limit";break;}
    const footerKey=sabyFleetTreeFooterKey(groupKey);
    let passiveFooter=false;
    if(!verified.hasMore){
      if(verified.footerState!=="button_missing"||raw.expanderState!=="expanded"||
         !rows.length||typeof revealFooter!=="function"){
        reason="footer_missing";break;
      }
      if(footerKey!==verified.footerKey){reason="invalid_group_key";break;}
      if(now()>=deadline){reason="time_limit";break;}
      const action=await revealFooter(page,{originalUrl,expected,category,groupKey});
      if(!sameCompany()||action==="wrong_company"){reason="wrong_company";break;}
      if(!["scrolled","visible_empty"].includes(action)){
        reason="footer_missing";break;
      }
      if(action==="scrolled")scrollMoves++;
      passiveFooter=true;
    }
    // In the REAL HTML, title="Ещё" belongs to the CHILD of
    // the navigation button, never to the button itself.
    if(!passiveFooter){
    if(footerKey!==verified.footerKey){reason="invalid_group_key";break;}
    const selector='[data-qa="item"][item-key="'+footerKey+'"] '+
      '[data-qa="navigation-button"].controls-BigSeparator__collapsed'+
      ':has([title="Ещё"])';
    const locator=page.locator(selector);
    const count=await locator.count().catch(()=>0);
    if(count!==1){reason="button_missing";break;}
    if(!sameCompany()){reason="wrong_company";break;}
    const remaining=deadline-now();
    if(remaining<=0){reason="time_limit";break;}
    try{
      await locator.click({timeout:Math.max(1,Math.min(6500,remaining))});clicks++;
    }catch{reason=now()>=deadline?"time_limit":"click_failed";break;}
    }
    if(!sameCompany()){reason="wrong_company";break;}
    let grown=false,invalid=null;
    for(let p=0;p<polls;p++){
      if(now()>=deadline){reason="time_limit";break;}
      await wait(Math.min(deadline-now(),Math.max(100,Math.min(900,pollMs))));
      if(!sameCompany()){reason="wrong_company";break;}
      const update=await read(page,{expected,category});samples++;
      if(!sameCompany()){reason="wrong_company";break;}
      const checked=validateSabyFleetTreeSnapshot(update,{
        expected,previousRows:rows,previousGroupKey:groupKey,category
      });
      if(checked.status!=="valid"){
        // Wasaby may temporarily unmount the list during an accepted
        // footer update. Keep the existing poll deadline, exact count,
        // group ID and ordered prefix; never click again during the
        // remount. A real contradiction is still immediately fatal.
        if(["tree_missing","read_failed"].includes(checked.reason))continue;
        invalid=checked;break;
      }
      footerState=checked.footerState;
      if(checked.rows.length>rows.length||(passiveFooter&&checked.hasMore)){
        rows=checked.rows;
        grown=true;break;
      }
    }
    if(invalid){noteInvalid(invalid);break;}
    if(!sameCompany()){reason="wrong_company";break;}
    if(!grown){if(reason==="time_limit")break;
      reason=passiveFooter?"footer_missing":"no_growth";break;}
  }
  return report();
}


/**
 * Read a genuinely open same-company drawer when the preview tile was
 * absent, not a speculative click target. Count comes ONLY from the
 * unique exact structural truck header. Missing category/count is
 * unknown, never zero. The normal collector re-reads and locks the
 * discovered count, group and ordered prefix before any footer click.
 */
export async function recoverSabyFleetFromOpenDrawer(page,{
  originalUrl,read=readSabyFleetTree,collect=collectSabyFleetTree,
  wait,maxClicks,maxMs
}={}){
  const same=()=>compareSabyVerifiedFleetDetail(originalUrl,page?.url?.()).ok===true;
  const incomplete=(reason,expected=null)=>({
    ...safeSabyFleetTreeReport({reason,expected,same_company:same()}),vehicles:null
  });
  if(!same())return incomplete("wrong_company");
  let snapshot;
  try{snapshot=await read(page,{discoverCount:true});}
  catch{return incomplete("read_failed");}
  if(!same())return incomplete("wrong_company");
  const expected=snapshot?.expected;
  const checked=validateSabyFleetTreeSnapshot(snapshot,{expected});
  if(checked.status!=="valid")return incomplete(checked.reason);
  // Use the existing semantic full collector: no new panel opener,
  // no arbitrary controls, no alternative route/identity acceptance.
  const result=await collect(page,{expected,originalUrl,read,wait,maxClicks,maxMs,
    initialSnapshot:snapshot});
  if(!same())return incomplete("wrong_company",expected);
  if(result?.status!=="complete"||result.expected!==expected||
     !Array.isArray(result.vehicles)||result.vehicles.length!==expected)
    return {...safeSabyFleetTreeReport(result),status:"incomplete",vehicles:null};
  return result;
}
