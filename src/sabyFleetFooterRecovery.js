import {compareSabyVerifiedFleetDetail} from "./sabyFleetRouteContinuity.js";
import {isSabyVehicleCategory} from "./sabyVehicleInventory.js";

// Nov 30 evidence: the exact group footer is a zero-height, empty
// controls-Tree__nodeFooter BELOW its own vertical viewport (not a missing
// selector). Wasaby may load more rows on scrolling or mount the normal
// "Ещё" button. Only move that observed drawer's vertical scroller.
// Every subsequent row still needs exact count, group key and prefix proof.
export async function revealSabyFleetFooter(page,{originalUrl,category,expected,groupKey}={}){
  const same=()=>compareSabyVerifiedFleetDetail(originalUrl,page?.url?.()).ok===true;
  if(!same())return "wrong_company";
  if(!isSabyVehicleCategory(category)||!Number.isSafeInteger(expected)||expected<1||
     expected>5000||!/^-\d{1,9}$/.test(groupKey||"")||typeof page?.evaluate!=="function")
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
      // Category collapse/expansion can leave the next exact footer
      // ABOVE the current viewport. Reposition in either direction;
      // require a meaningful move in this same typed vertical scroller.
      const pad=Math.min(80,r.height/4);
      const target=f.top<r.top?
        Math.max(0,Math.floor(top+f.top-r.top-pad)):
        Math.min(max,Math.ceil(top+f.top-r.bottom+pad));
      if(Math.abs(target-top)<=1)return "unavailable";
      scroller.scrollTop=target;
      return "scrolled";
    },{category,expected,groupKey});
    return same()&&["scrolled","visible_empty"].includes(status)?status:
      same()?"unavailable":"wrong_company";
  }catch{return same()?"unavailable":"wrong_company";}
}

