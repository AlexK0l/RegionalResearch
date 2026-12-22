// Two independent financial indicators from the SAME already-verified Saby
// company card. No additional searches, tabs, external APIs or OpenAI.
// The page DOM is inspected only after openCompany() verified legal identity.
// This intentionally ignores financial widgets of related legal entities.
import {channel} from "node:diagnostics_channel";
const trace=channel("regionalresearch.saby.test");
const YEAR_MIN=1995;
const MAX_REVENUE_RUB=1e15;
const EMPLOYEES_LIMIT=10000000;
const MONEY_PATTERN=/^([+]?\d[\d \u00a0\u202f]*(?:[.,]\d+)?)\s*(млрд|млн|тыс)?\s*(?:₽|руб(?:лей|ля|\.?)?)?$/iu;
const REVENUE_LABEL=/^Выручка\s*:\s*/iu;

const compact=value=>String(value??"").replace(/\s+/gu," ").trim();

export function parseSabyMoneyRub(value,defaultScale=""){
  const raw=compact(value).replace(REVENUE_LABEL,"");
  const match=MONEY_PATTERN.exec(raw);
  if(!match)return null;
  const local=match[1].replace(/[\s\u00a0\u202f]/gu,"").replace(",",".");
  if(!/^\d+(?:\.\d+)?$/.test(local))return null;
  const amount=Number(local);
  if(!Number.isFinite(amount)||amount<0)return null;
  const scale=(match[2]||compact(defaultScale).match(/(?:млрд|млн|тыс)(?=\s|₽|$)/iu)?.[0]||"").toLowerCase();
  const multiplier=scale==="млрд"?1e9:scale==="млн"?1e6:scale==="тыс"?1e3:1;
  const rub=Math.round(amount*multiplier);
  return Number.isSafeInteger(rub)&&rub>=0&&rub<=MAX_REVENUE_RUB?rub:null;
}

// Compare the displayed precision of the two independently labelled
// amounts. 1.1 млрд is a one-decimal billions display (quantum 100m),
// not an exact 1.1 billion observation. Keep the report's finer value.
function displayedMoneyQuantum(value,defaultScale=""){
  const raw=compact(value).replace(REVENUE_LABEL,""),m=MONEY_PATTERN.exec(raw);
  if(!m)return 0;
  const scale=(m[2]||compact(defaultScale).match(/(?:млрд|млн|тыс)(?=\s|₽|$)/iu)?.[0]||"").toLowerCase();
  const multiplier=scale==="млрд"?1e9:scale==="млн"?1e6:scale==="тыс"?1e3:1;
  const decimals=(m[1].split(/[.,]/)[1]||"").length;
  return Math.max(1,multiplier/10**decimals);
}
function validRevenue(value){
  return Number.isSafeInteger(value)&&value>0&&value<=MAX_REVENUE_RUB;
}
function validStaff(value){
  return Number.isSafeInteger(value)&&value>=0&&value<=EMPLOYEES_LIMIT;
}
function fiscalYear(value,nowYear=new Date().getUTCFullYear()){
  const year=Number(value);
  return Number.isInteger(year)&&year>=YEAR_MIN&&year<=nowYear?year:null;
}
function extractStaff(snapshot){
  if(!Array.isArray(snapshot?.employeeTexts))return null;
  const values=snapshot.employeeTexts.map(text=>compact(text))
    .filter(text=>/^\d[\d \u00a0\u202f]*$/.test(text))
    .map(text=>Number(text.replace(/[\s\u00a0\u202f]/gu,"")))
    .filter(validStaff);
  if(!values.length||new Set(values).size!==1)return null;
  return values[0];
}

/**
 * Only two explicitly labelled widgets:
 * - annual revenue: financial "От основной деятельности" (or "Выручка")
 *   row, aligned with year header; "Выручка" banner cross-checks value;
 * - employee count: ContractorCard_Employees element inside the section
 *   explicitly labelled "сотрудников", never the salary widget.
 */
export function parseSabyFinancialSnapshot(snapshot,{nowYear=new Date().getUTCFullYear()}={}){
  const employees=extractStaff(snapshot);
  const years=Array.isArray(snapshot?.years)?
    snapshot.years.map(y=>fiscalYear(y,nowYear)):[];
  const lines=Array.isArray(snapshot?.revenueRows)?snapshot.revenueRows:[];
  // Sticky and scrolled finance tables can render the same 2110 row twice.
  // Identical copies are one fact; conflicting amounts remain ambiguous.
  const uniqueRows=[...new Map(lines.filter(Array.isArray)
    .map(row=>[JSON.stringify(row),row])).values()];
  const yearSet=years.filter(Boolean);
  let revenueRub=null,revenueYear=null,revenueQuantum=0;
  // Year columns MUST align one-for-one with amounts. Do not infer years
  // from unrelated chart axis ticks or general "2016-2025" body text.
  if(years.length>0&&yearSet.length===years.length &&
     yearSet.length===new Set(yearSet).size && uniqueRows.length===1){
    const cells=uniqueRows[0];
    if(Array.isArray(cells)&&cells.length===years.length){
      const options=years.map((year,i)=>({
        year,value:parseSabyMoneyRub(cells[i],snapshot?.reportScale),
        quantum:displayedMoneyQuantum(cells[i],snapshot?.reportScale)
      })).filter(x=>validRevenue(x.value))
        .sort((a,b)=>b.year-a.year);
      if(options.length){
        revenueRub=options[0].value;
        revenueYear=options[0].year;
        revenueQuantum=options[0].quantum;
      }
    }
  }
  // Saby can render a stale or wrong-company banner during SPA transition:
  // if it conflicts materially with the year-table source, drop revenue.
  const banner=compact(snapshot?.banner);
  if(revenueRub!==null&&banner){
    const bannerRub=parseSabyMoneyRub(banner);
    // A banner may contain growth or other text; only a parsable,
    // unequivocal monetary banner is eligible to contradict the year row.
    if(validRevenue(bannerRub) &&
       Math.abs(bannerRub-revenueRub)>
         Math.max(100000,Math.round(revenueRub*0.01),
           (displayedMoneyQuantum(banner)+revenueQuantum)/2)){
      revenueRub=null;
      revenueYear=null;
    }
  }
  const hasRevenue=validRevenue(revenueRub)&&fiscalYear(revenueYear,nowYear)!==null;
  const hasEmployees=validStaff(employees);
  return {
    status:hasRevenue||hasEmployees?"collected":"missing",
    revenue_rub:hasRevenue?revenueRub:null,
    revenue_year:hasRevenue?revenueYear:null,
    employees:hasEmployees?employees:null
  };
}

export function validSabyFinancialEvidence(data){
  if(!data || typeof data!=="object" || data.status!=="collected")return null;
  const year=fiscalYear(data.revenue_year);
  const revenue=validRevenue(data.revenue_rub)&&year!==null?
    {revenue_rub:data.revenue_rub,revenue_year:year}:null;
  const staff=validStaff(data.employees)?{employees:data.employees}:null;
  if(!revenue&&!staff)return null;
  return {status:"collected",...revenue,...staff};
}

/**
 * Bounded read of current, visible first-party profile DOM. No interaction
 * with Saby, no browser state changes. All selectors come from the attached
 * 2026-11-19 HTML card; financial year is paired with the table revenue row.
 */
let financeMissingDiagnostics=0;

// Saby's contractor card uses an internal scroll viewer and may not mount
// its bottom "finance" item until the user scrolls the verified detail card.
// A normal DOM/polling read then reports no_heading despite an available
// annual table. Scroll ONLY the existing contractor viewer, never the list,
// a linked counterparty, or an external page, and restore its position.
//
// This is a bounded attempt, not a claim that every firm has revenue. We
// never use the banner alone to invent a fiscal year or amount.
// A wake-up signal only. Never copy a value out of the wait predicate.
// Limit this shortcut to a unique annual table on the reverified card.
function annualGridMounted(){
  const cards=document.querySelectorAll('[data-qa="contractorCard-dialog-Stack"]');
  if(cards.length!==1)return false;
  const widget=cards[0].querySelectorAll('[data-qa="analytics-finanalysis"]');
  if(widget.length!==1||!widget[0].getClientRects().length)return false;
  const section=".analytics-FinAnalysis__margin";
  const report=widget[0].closest(section)||widget[0].querySelector(section)||
    widget[0].parentElement?.querySelector(section)||widget[0];
  return !!report.querySelector(".analytics-FinAnalysis__stickerHeader_right")&&
    !!report.querySelector('[data-qa="row"]');
}
export async function awaitSabyAnnualGrid({page,ms,inspect,sameCard,wait,priorEmployees=null,now=()=>performance.now(),onStable}){
  const deadline=now()+ms;
  let handle;
  try{
    if(!sameCard())throw Error("SABY_FINANCE_CARD_CHANGED");
    handle=await page.waitForFunction(annualGridMounted,undefined,{polling:70,timeout:ms});
    if(now()+100<deadline&&sameCard()){
      const a=await inspect(),evidence=parseSabyFinancialSnapshot(a);
      // Reuse only the badge already read for this verified card when
      // scrolling unmounts it. Ambiguous/new badges keep the normal wait.
      const staffReady=evidence.employees!==null?
        (!validStaff(priorEmployees)||evidence.employees===priorEmployees):
        validStaff(priorEmployees)&&Array.isArray(a.employeeTexts)&&a.employeeTexts.length===0;
      if(a.dialogRoots===1&&a.financeHeadings===1&&a.reportFound&&
        staffReady&&evidence.revenue_rub!==null&&
        evidence.revenue_year===new Date().getUTCFullYear()-1){
        await wait(100);
        if(!sameCard())throw Error("SABY_FINANCE_CARD_CHANGED");
        const b=await inspect();
        if(sameCard()&&JSON.stringify(a)===JSON.stringify(b)){
          onStable?.(b);
          return b;
        }
      }
    }
  }catch(e){
    if(e?.message==="SABY_FINANCE_CARD_CHANGED")throw e;
    // A timeout or remount never authorizes a shorter negative result.
  }finally{if(handle)await handle.dispose().catch(()=>{});}
  const left=deadline-now();
  if(left>0)await wait(Math.ceil(left));
  if(!sameCard())throw Error("SABY_FINANCE_CARD_CHANGED");
  return inspect();
}

async function revealLazySabyFinance(page,inspect,sameCard,initial,afterWait){
  const started=performance.now();
  const diag={scroller:"unavailable",scroll_steps:0,finance_item:false,
    selection:"none",lookup_attempts:0,scroll_retries:0,
    scroll_reacquired:false,post_failure_reads:0};
  if(typeof page?.locator!=="function"||!sameCard())return {snapshot:null,diag};
  // The user's captured Saby detail HTML places its main scroll node at
  // [data-qa=contractorCard-dialog-Stack] >
  //   ... .controls-SlidingPanel__scrollWrapper >
  //   [data-qa=controls-Scroll__content].
  // Do not filter by .contractor-BaseInfoView: that nested widget may be
  // unmounted until this main scroll viewer is moved, which made the old
  // locator unavailable precisely when finance was lazy-loaded.
  const choices=[
    ['profile_scroll',
      '[data-qa="contractorCard-dialog-Stack"] '+
      '.controls-SlidingPanel__scrollWrapper > '+
      '[data-qa="controls-Scroll__content"]'],
    ['dialog_scroll',
      '[data-qa="contractorCard-dialog-Stack"] '+
      '[data-qa="controls-Scroll__content"]']
  ];
  const wait=ms=>typeof page.waitForTimeout==="function"?
    page.waitForTimeout(ms):new Promise(resolve=>setTimeout(resolve,ms));
  let scroller=null,original=null,item=null;
  // A mounted employee badge does not guarantee that the scroll wrapper has
  // hydrated yet. Two bounded attempts; never inspect the global body scroller.
  for(let attempt=0;attempt<2&&!scroller;attempt++){
    diag.lookup_attempts++;
    // When the current verified snapshot already proves exactly one
    // dialog scroller and no profile wrapper, avoid waiting 2200 ms for
    // the absent selector. Recheck live counts. A missing, ambiguous or
    // changed layout retains the full original selection order and retry.
    let order=choices;
    if(attempt===0&&initial?.dialogRoots===1&&initial.profileScrollNodes===0&&
       initial.dialogScrollNodes===1){
      try{
        const [profile,dialog]=await Promise.all(choices.map(([,selector])=>page.locator(selector).count()));
        if(profile===0&&dialog===1&&sameCard())order=[choices[1],choices[0]];
      }catch{}
    }
    for(const [selection,selector] of order){
      if(!sameCard())return {snapshot:null,diag};
      try{
        const early=order!==choices&&selection==="dialog_scroll";
        const matches=page.locator(selector);
        // Keep Playwright strict while using the alternate layout.
        const candidate=early?matches:matches.first();
        const position=await candidate.evaluate(el=>({
          top:el.scrollTop,
          max:Math.max(0,el.scrollHeight-el.clientHeight)
        }),undefined,{timeout:2200});
        if(!Number.isFinite(position?.top)||!Number.isFinite(position?.max))
          continue;
        if(early&&position.max<=20)continue;
        scroller=candidate;
        diag.early_dialog=early;
        original=position;
        diag.scroller=position.max>20?"scrollable":"static";
        diag.selection=selection;
        break;
      }catch{
        // A missing/virtualized wrapper is not a reason to scroll a
        // different company's page or an unscoped document element.
      }
    }
    if(!scroller&&attempt===0)await wait(450);
  }
  if(trace.hasSubscribers)trace.publish({event:"finance_scroller",method:diag.selection,
    early_dialog:!!diag.early_dialog,elapsed_ms:Math.round(performance.now()-started)});
  if(!scroller)return {snapshot:null,diag};
  try{
    item=page.locator('[data-qa="item"][item-key="finance"]').first();
  }catch{
    return {snapshot:null,diag};
  }
  let snapshot=null;
  // Scrolling Wasaby can temporarily detach its own scroll wrapper, even
  // while the company card and strict ID remain unchanged. Re-select ONLY
  // the same scoped wrapper once. Do not open any card or use body.scrollTop.
  const moveWithinCard=async fraction=>{
    if(!sameCard())return false;
    const targetSelector=choices.find(([name])=>name===diag.selection)?.[1];
    const move=locator=>locator.evaluate((el,part)=>{
      const max=Math.max(0,el.scrollHeight-el.clientHeight);
      el.scrollTop=Math.round(max*part);
    },fraction,{timeout:1800});
    try{
      await move(scroller);
      return true;
    }catch{
      if(!targetSelector)return false;
      diag.scroll_retries++;
      await wait(400);
      if(!sameCard())return false;
      try{
        const replacement=page.locator(targetSelector).first();
        const geometry=await replacement.evaluate(el=>({
          max:Math.max(0,el.scrollHeight-el.clientHeight),
          mounted:el.isConnected!==false
        }),undefined,{timeout:1800});
        if(!geometry?.mounted||!Number.isFinite(geometry.max)||
           geometry.max<=20||!sameCard())return false;
        await move(replacement);
        scroller=replacement;
        diag.scroll_reacquired=true;
        return true;
      }catch{return false;}
    }
  };
  try {
    // A mounted item can be brought into view directly. When virtualization
    // has not yet mounted it, sweep a few positions through the card scroller.
    // No arbitrary document.body scroll and no clicks on unrelated panels.
    for(const fraction of [0.5,1,0.75,0.25]){
      if(!sameCard())break;
      let moved=false;
      if(diag.scroll_steps===0 && await item.count().catch(()=>0)>0){
        diag.finance_item=true;
        if(!sameCard())break;
        try{
          await item.scrollIntoViewIfNeeded({timeout:1800});
          moved=true;
        }catch{
          // A detached/hidden virtual item may need a scroll sweep instead.
        }
      }
      if(!moved){
        if(original.max<=20)break;
        if(!await moveWithinCard(fraction)){
          diag.scroller="scroll_failed";
          // Baltic Leasing reported scroll_failed after two moves.
          // Its wrapper may have remounted. Scroll failure is NOT
          // evidence that the finance section is absent. Read the
          // same owned page twice more, without more scrolls or clicks.
          for(let retry=0;retry<2&&sameCard();retry++){
            await wait(350);
            if(!sameCard())break;
            try{
              const mounted=await inspect();
              diag.post_failure_reads++;
              if(mounted?.financeHeadings||!snapshot)snapshot=mounted;
              if(parseSabyFinancialSnapshot(mounted).revenue_rub!==null){
                snapshot=mounted;break;
              }
            }catch{break;}
          }
          break;
        }
      }
      diag.scroll_steps++;
      try{snapshot=await afterWait(550);}
      catch{break;}
      if(snapshot?.financeHeadings>0&&parseSabyFinancialSnapshot(snapshot).revenue_rub!==null)break;
    }
  }finally{
    // Wasaby may replace the scroll node while mounting the finance panel.
    // Restore on the original locator, then reacquire the SAME verified
    // dialog scroll node if it detached. Never touch document.body.
    try{
      if(!sameCard())throw Error("card_changed");
      await scroller.evaluate((el,top)=>{el.scrollTop=top;},original.top,
        {timeout:1500});
    }catch{
      try{
        const scoped=choices.find(([key])=>key===diag.selection)?.[1];
        if(!scoped||!sameCard())throw Error("scoped_scroller_missing");
        await page.locator(scoped).first().evaluate(
          (el,top)=>{el.scrollTop=top;},original.top,{timeout:1500});
        diag.scroll_restore="reacquired";
      }catch{
        diag.scroll_restore="not_restored";
      }
    }
  }
  return {snapshot,diag};
}

// Re-read only the already-verified card. A bounded in-card scroll is allowed
// when Saby has not yet mounted the bottom finance section; no new search.
// Standalone browser DOM parser, shared by the single-card projection and
// the original full recovery. Default document preserves existing reads.
export function scanSabyFinancialDOM(root=document){
  const text=el=>(el?.textContent||"").replace(/\s+/gu," ").trim();
  const visible=el=>Boolean(el&&el.isConnected&&el.getClientRects().length);
  const employees=[...root.querySelectorAll('[data-qa="ContractorCard_Employees"]')]
    .filter(el=>visible(el)&&/сотрудник/iu.test(
      text(el.closest?.(".contractor-Employees__hovered")||el.parentElement)))
    .map(text);
  const revenueWidgets=[...root.querySelectorAll(
    '[data-qa="contractorCard-CardRatingBanner__Revenue"]')]
    .filter(visible).map(text);
  const banner=revenueWidgets.length===1?revenueWidgets[0]:"";

  // "analytics-finanalysis" can wrap an entire widget; its textContent
  // then contains labels, years and figures, not only the heading.
  const financeNodes=[...root.querySelectorAll('[data-qa="analytics-finanalysis"]')];
  const headings=financeNodes
    .filter(el=>visible(el)&&/Выручк\p{L}*\s*\/\s*Финанс/iu.test(text(el)));
  const containers=headings.map(heading=>
    heading.closest?.(".analytics-FinAnalysis__margin") ||
    heading.querySelector?.(".analytics-FinAnalysis__margin") ||
    heading.parentElement?.querySelector?.(".analytics-FinAnalysis__margin") ||
    (heading.querySelectorAll?.('[data-qa="row"]').length?heading:null)
  ).filter(Boolean);
  // The visible heading already anchors this exact financial container;
  // a container may not itself expose a layout rectangle in Saby.
  const distinct=[...new Set(containers)];
  const report=distinct.length===1?distinct[0]:null;

  // The actual November 30 report uses data-qa=gridWrapper with a
  // separate header row and data rows. Multiple mounted grids during
  // hydration may repeat the complete year sequence. Read the years and
  // 2110-equivalent row INSIDE THE SAME grid, never globally deduplicate
  // years or pair a cell with a header from a different report.
  const gridSelector='[data-qa="gridWrapper"]';
  const allGrids=report?[...report.querySelectorAll(gridSelector)]:[];
  const grids=allGrids.filter(g=>!allGrids.some(other=>other!==g&&g.contains?.(other)));
  const readGrid=(scope,typed)=>{
    const within=e=>!typed||e.closest?.(gridSelector)===scope;
    const headers=[...scope.querySelectorAll(
      ".analytics-FinAnalysis__stickerHeader_right")].filter(e=>within(e)&&visible(e));
    const leaves=headers.filter(header=>!headers.some(other=>
      other!==header&&header.contains?.(other)));
    // Identical complete header copies are allowed only as separately
    // delimited header rows of this exact grid. Repeated years inside one
    // row, or different competing header sequences, remain ambiguous.
    const buckets=new Map();
    for(const el of leaves){
      const key=typed?el.closest?.('[data-qa="header"]'):scope;
      if(!key||!within(key))continue;
      if(!buckets.has(key))buckets.set(key,[]);
      const value=text(el);
      if(typed){
        if(/^(?:19|20)\d{2}$/.test(value))buckets.get(key).push({year:value,el});
        else if(/(?<!\d)(?:19|20)\d{2}(?!\d)/u.test(value))
          buckets.get(key).push({year:"ambiguous",el});
      }else buckets.get(key).push(...[...value.matchAll(/(?<!\d)(?:19|20)\d{2}(?!\d)/gu)]
        .map(m=>({year:m[0],el})));
    }
    const headerProofs=[];
    for(const [header,values] of buckets){
      if(!values.length)continue;
      const years=values.map(v=>v.year);
      let descriptorCount=null;
      if(typed){
        const headerCells=[...header.querySelectorAll('[data-qa="cell"]')].filter(e=>
          visible(e)&&within(e)&&e.closest?.('[data-qa="header"]')===header);
        descriptorCount=headerCells.length-years.length;
        const yearCells=values.map(v=>v.el.closest?.('[data-qa="cell"]'));
        // The observed scale and code columns precede the year cells.
        // Lock that offset independently of the revenue row's length,
        // preventing a lost year value from shifting into the code cell.
        if(descriptorCount<1||descriptorCount>3||
           yearCells.some((cell,i)=>!cell||cell!==headerCells[descriptorCount+i])){
          headerProofs.push({years:["ambiguous"],descriptorCount:null});
          continue;
        }
      }
      headerProofs.push({years,descriptorCount});
    }
    const sequences=[...new Map(headerProofs.map(a=>[JSON.stringify(a),a])).values()];
    const {years=[],descriptorCount=null}=sequences.length===1?sequences[0]:{};
    const scaleNodes=[...scope.querySelectorAll(".analytics-FinAnalysis__stickerHeader_left")]
      .filter(e=>within(e)&&visible(e));
    // Legacy fixture/layout has one label accessible via querySelector.
    const scales=[...new Set((scaleNodes.length?scaleNodes:
      !typed?[scope.querySelector?.(".analytics-FinAnalysis__stickerHeader_left")].filter(Boolean):[])
      .map(text).filter(Boolean))];
    const reportScale=scales.length===1?scales[0]:"";
    const revenueRows=[];
    const validYears=years.length>0&&new Set(years).size===years.length&&
      years.every(y=>/^(?:19|20)\d{2}$/.test(y));
    if(validYears&&(!typed||scales.length===1)){
      for(const row of scope.querySelectorAll('[data-qa="row"]')){
        // GridReact rows are display:contents; the row itself has no
        // client rects. Only require the actual cells to be visible.
        if(!row.isConnected||!within(row))continue;
        const cells=[...row.querySelectorAll('[data-qa="cell"]')]
          .filter(el=>visible(el)&&within(el)&&
            (!el.closest?.('[data-qa="row"]')||el.closest('[data-qa="row"]')===row))
          .map(text);
        const labelCount=cells.length-years.length;
        if(labelCount<1||labelCount>3||typed&&labelCount!==descriptorCount)continue;
        const label=cells.slice(0,labelCount).join(" ");
        const primary=/^От\s+основной\s+деятельности(?:\s|$)/iu.test(label);
        const line2110=/(?:^|\D)2110(?!\d)/u.test(label);
        const revenue=/^Выручка(?:\s|$)/iu.test(label)&&
          !/\/|рост|динамик|процент|изменени/iu.test(label)&&(line2110||labelCount===1);
        if(primary||revenue)revenueRows.push(cells.slice(labelCount));
      }
    }
    return {years,reportScale,revenueRows};
  };
  const observations=report?(grids.length?grids.map(g=>readGrid(g,true)):
    [readGrid(report,false)]):[];
  // A second unrelated grid with no revenue row cannot invalidate the
  // matching one. Multiple conflicting revenue tables are not resolved
  // by choosing the larger value, or the value closest to the banner.
  const candidates=[...new Map(observations.filter(g=>g.revenueRows.length)
    .map(g=>[JSON.stringify(g),g])).values()];
  const selected=candidates.length===1?candidates[0]:
    candidates.length===0&&observations.length===1?observations[0]:null;
  const {years=[],reportScale="",revenueRows=[]}=selected||{};
  return {employeeTexts:employees,banner,years,reportScale,revenueRows,
    financeHeadings:headings.length,financeNodes:financeNodes.length,
    financeItemMounted:root.querySelectorAll(
      '[data-qa="item"][item-key="finance"]').length>0,
    dialogRoots:root.querySelectorAll(
      '[data-qa="contractorCard-dialog-Stack"]').length,
    profileScrollNodes:root.querySelectorAll(
      '[data-qa="contractorCard-dialog-Stack"] '+
      '.controls-SlidingPanel__scrollWrapper > '+
      '[data-qa="controls-Scroll__content"]').length,
    dialogScrollNodes:root.querySelectorAll(
      '[data-qa="contractorCard-dialog-Stack"] '+
      '[data-qa="controls-Scroll__content"]').length,
    reportFound:Boolean(report)};
}

export async function readSabyFinancials(page,{visibleOnly=false,needsRevenue=true,sameCard=()=>true,afterWorkbook=false}={}){
  const inspect=async()=>{
    if(!sameCard())throw Error("SABY_FINANCE_CARD_CHANGED");
    const snapshot=await page.evaluate(scanSabyFinancialDOM);
    if(!sameCard())throw Error("SABY_FINANCE_CARD_CHANGED");
    return snapshot;
  };

  const wait=ms=>typeof page.waitForTimeout==="function"?page.waitForTimeout(ms):new Promise(resolve=>setTimeout(resolve,ms));
  let stableGrid=null;
  const afterWait=async ms=>{
    stableGrid=null;
    const start=performance.now();
    let snapshot;
    if(afterWorkbook&&typeof page.waitForFunction==="function"){
      snapshot=await awaitSabyAnnualGrid({page,ms,inspect,sameCard,wait,priorEmployees:initialEmployees,
        onStable:s=>{stableGrid=s;}});
    }else{
      await wait(ms);snapshot=await inspect();
    }
    if(trace.hasSubscribers)trace.publish({event:"finance_wait",budget_ms:ms,elapsed_ms:Math.round(performance.now()-start),
      heading_visible:snapshot.financeHeadings>0,report_found:!!snapshot.reportFound});
    return snapshot;
  };
  let snapshot=await inspect();
  let result=parseSabyFinancialSnapshot(snapshot);
  // The employee badge is often above the lazy finance section; preserve
  // this verified observation while Saby unmounts it during scroll.
  const initialEmployees=result.employees;
  // Opportunistic read on the contact card: one DOM snapshot, no passive
  // waits, clicks, lazy mounting or finance diagnostic. Any missing fact
  // remains a gap for the original full-details pass.
  if(visibleOnly||(!needsRevenue&&initialEmployees!==null))return result;
  // The card has already hydrated during a workbook order. If the
  // finance item is mounted below the fold but its grid is absent, give
  // the existing bounded in-card scroll first chance instead of waiting
  // twice for an offscreen widget. Keep the two passive reads and normal
  // recovery if the active read is incomplete.
  const dialogOnly=snapshot.profileScrollNodes===0&&snapshot.dialogScrollNodes===1;
  if(afterWorkbook&&needsRevenue&&initialEmployees!==null&&result.revenue_rub===null&&
    snapshot.dialogRoots===1&&snapshot.financeItemMounted===true&&snapshot.financeNodes===0&&
    !snapshot.reportFound&&!snapshot.banner&&(snapshot.profileScrollNodes===1||dialogOnly)&&
    typeof page.locator==="function"&&sameCard()){
    const item=page.locator('[data-qa="contractorCard-dialog-Stack"] [data-qa="item"][item-key="finance"]');
    const profile=page.locator('[data-qa="contractorCard-dialog-Stack"] .controls-SlidingPanel__scrollWrapper > [data-qa="controls-Scroll__content"]');
    const scroll=dialogOnly?page.locator('[data-qa="contractorCard-dialog-Stack"] [data-qa="controls-Scroll__content"]'):profile;
    let position,confirmed=null,restored=false;
    try{
      const [items,scrollers]=await Promise.all([item.count(),scroll.count()]);
      if(items===1&&scrollers===1&&(!dialogOnly||await profile.count()===0)&&sameCard()){
        position=await scroll.evaluate(el=>{
          const nodes=el.querySelectorAll('[data-qa="item"][item-key="finance"]');
          if(nodes.length!==1||!nodes[0].getClientRects().length)return null;
          const box=el.getBoundingClientRect(),to=nodes[0].getBoundingClientRect();
          if(box.height<=0||to.top<box.bottom||el.scrollHeight<=el.clientHeight)return null;
          const top=el.scrollTop;
          el.scrollTop=top+to.top-box.top;
          return top;
        },undefined,{timeout:800});
        if(Number.isFinite(position)&&sameCard()){
          const a=await afterWait(550),v=parseSabyFinancialSnapshot(a);
          if(a.dialogRoots===1&&a.financeHeadings===1&&a.reportFound&&v.revenue_rub!==null&&
            v.revenue_year===new Date().getUTCFullYear()-1&&
            (v.employees===initialEmployees||Array.isArray(a.employeeTexts)&&a.employeeTexts.length===0)){
            // The early annual-grid path already read two identical
            // full snapshots 100 ms apart. Only its exact return object
            // carries that proof. A timeout still needs another read.
            if(stableGrid!==a)await wait(100);
            if(sameCard()&&(stableGrid===a||JSON.stringify(a)===JSON.stringify(await inspect())))
              confirmed={...v,employees:initialEmployees};
          }
        }
      }
    }catch{/* A remount keeps the original full recovery. */}
    finally{
      if(Number.isFinite(position)&&sameCard()){
        try{restored=await scroll.evaluate((el,top)=>{el.scrollTop=top;return Math.abs(el.scrollTop-top)<1;},
          position,{timeout:1200});}catch{}
      }
    }
    if(!sameCard())throw Error("SABY_FINANCE_CARD_CHANGED");
    if(trace.hasSubscribers)trace.publish({event:"finance_target",moved:Number.isFinite(position),
      restored,confirmed:!!confirmed&&restored===true});
    if(confirmed&&restored===true)return confirmed;
  }
  // Saby is a SPA: the year grid can hydrate after the already visible
  // employees badge. Small bounded DOM retries do NOT revisit the company.
  for(let attempt=0;attempt<2&&!result.revenue_rub&&
      (snapshot.employeeTexts?.length>0||snapshot.financeHeadings>0||
       snapshot.reportFound||snapshot.banner);attempt++){
    snapshot=await afterWait(350);
    result=parseSabyFinancialSnapshot(snapshot);
  }
  // A visible employee badge does not mean the bottom finance card
  // is mounted. Try the verified company's own bounded scroll viewer.
  let lazyDiag={scroller:"not_needed",scroll_steps:0,finance_item:false};
  if(result.revenue_rub===null && !snapshot.financeHeadings){
    let attempted=await revealLazySabyFinance(page,inspect,sameCard,afterWorkbook?snapshot:null,afterWait);
    // A generic scroller can mount before the full Wasaby profile.
    // If early movement did not produce revenue, keep the original
    // profile lookup, waits and recovery with a fresh ownership check.
    if(attempted.diag.early_dialog&&sameCard()&&
      (!attempted.snapshot||parseSabyFinancialSnapshot(attempted.snapshot).revenue_rub===null)){
      const late=await revealLazySabyFinance(page,inspect,sameCard,null,afterWait);
      if(late.snapshot)attempted=late;
    }
    if(!sameCard())throw Error("SABY_FINANCE_CARD_CHANGED");
    lazyDiag=attempted.diag;
    if(attempted.snapshot){
      snapshot=attempted.snapshot;
      result=parseSabyFinancialSnapshot(snapshot);
    }
  }
  if(initialEmployees!==null&&result.employees===null){
    result={...result,status:"collected",employees:initialEmployees};
  }
  if(result.revenue_rub===null&&financeMissingDiagnostics<12){
    financeMissingDiagnostics++;
    const code=!snapshot.financeHeadings?
        (snapshot.financeNodes?"heading_hidden":"no_heading"):
      !snapshot.reportFound?"no_report":
      !snapshot.years.length?"no_years":
      !snapshot.revenueRows.length?"no_2110_row":"year_value_or_banner_mismatch";
    // Counts/flags only: no company name, INN, URL, DOM, session data.
    console.warn("[SABY_FINANCIAL_DIAG] "+JSON.stringify({
      code,years:snapshot.years.length,rows:snapshot.revenueRows.length,
      finance_nodes:snapshot.financeNodes||0,
      finance_item:!!snapshot.financeItemMounted,
      dialog_roots:snapshot.dialogRoots||0,
      profile_scroll_nodes:snapshot.profileScrollNodes||0,
      dialog_scroll_nodes:snapshot.dialogScrollNodes||0,
      scroll:lazyDiag.scroller,scroll_steps:lazyDiag.scroll_steps,
      scroll_selection:lazyDiag.selection||"none",
      scroll_lookup_attempts:lazyDiag.lookup_attempts||0,
      scroll_retries:lazyDiag.scroll_retries||0,
      scroll_reacquired:lazyDiag.scroll_reacquired===true,
      scroll_restore:lazyDiag.scroll_restore||"original",
      post_failure_reads:lazyDiag.post_failure_reads||0
    }));
  }
  return result;
}
