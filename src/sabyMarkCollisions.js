// Read-only follow-up for the isolated 413-INN experiment. An observation
// here is never an instruction to select a row, accept data or order a file.
import {sabyEligibleRows,sabyInn,sabyWorkGaps,sabyFinancialGaps,sabyStoredSectionCoverage} from "./sabyEnrichment.js";
import {storedSabyNavigationHint,safeSabyNavigationUrl} from "./sabyVisitPolicy.js";
import {sameSabyIpFullName} from "./sabyIpOwner.js";
import {sameRegisteredName} from "./sabyRegisteredName.js";
import {auditLegalForm} from "./sabyIdentityAudit.js";
import {safeSabyObservedAnchorUrl} from "./sabyCatalogLinkResolver.js";

export function requireAudit(ok,code){if(!ok)throw Error("SABY_MARK_AUDIT_"+code);}
const need=requireAudit;
const revision="e0f3054c8dc45ae39cb4b27139c5e1662ffec5ee";
const increment=(x,k)=>{x[k]=(x[k]||0)+1;};

// Only use the main attempt, never the successful pilot or progress
// checkpoints. Check the counter after every single search.
export function readMarkHistory(text){
  const events=new Map(),rows=[];
  let total=0,corp=0,ip=0,complete=0,issue=false,firstIssue;
  for(const line of text.split(/\r?\n/u)){
    if(!line)continue;
    if(line==="MARK413_RUN_STOPPED"){issue=true;continue;}
    const m=/^MARK413_([A-Z_]+) (.*)$/u.exec(line);
    need(m,"LINE");
    let [,key,raw]=m;
    // createRosterUI emits directly, outside gatedAudit's pilot prefix.
    // The pilot and the main pass therefore each emit a plain BASELINE.
    if(key==="BASELINE"&&!events.has("PILOT_OK"))key="PILOT_BASELINE";
    if(["STOP","ISSUE","STOP_REQUESTED"].includes(key)){
      const event=JSON.parse(raw);
      const reason=event.reason||event.code;
      firstIssue??={phase:["start","collect","verify","cleanup"].includes(event.phase)?event.phase:undefined,
        position:Number.isInteger(event.position)&&event.position>=1&&event.position<=413?event.position:undefined,
        reason:/^(SABY_|COLD_)[A-Z_]{1,80}$/.test(reason)?reason:"unconfirmed"};
      issue=true;continue;
    }
    if(key==="ROW"){
      need(events.has("BASELINE")&&!events.has("PEAK"),"ORDER");
      const x=JSON.parse(raw);
      need(x.position===rows.length+1&&Number.isInteger(x.matches)&&x.matches>0&&x.matches<=200,"POSITION");
      if(x.status==="marked"){
        need(!x.reason,"ROW_REASON");total++;
      }else{
        need(x.status==="review"&&x.matches>1,"REVIEW");
        if(x.reason==="multiple_exact_inn")corp++;
        else if(x.reason==="multiple_ip")ip++;
        else need(false,"REASON");
      }
      need(x.total===total&&["http_complete","http_in_flight"].includes(x.transport),"COUNTER");
      if(x.transport==="http_complete")complete++;
      rows.push(x);
    }else if(["TESTS_START","START","PILOT_BASELINE","PILOT_OK","BASELINE","PEAK","RETAINED","CLEANUP","SUMMARY","PRESERVED","PARTIAL"].includes(key)){
      need(!events.has(key),"DUPLICATE");
      events.set(key,key==="TESTS_START"?raw:JSON.parse(raw));
    }
  }
  const get=k=>events.get(k)||{},start=get("START"),peak=get("PEAK"),proof=get("RETAINED"),
    c=get("CLEANUP"),s=get("SUMMARY"),p=get("PRESERVED"),end=get("PARTIAL");
  need(get("TESTS_START")===revision&&start.planned===413&&start.attempts===411&&start.receipts===310&&
    start.new_orders===0&&start.isolated===true&&start.pending===true&&get("PILOT_OK").cleanup===true&&
    get("PILOT_BASELINE").marked===0&&get("BASELINE").marked===0,"RUN");
  need(rows.length===413&&total===268&&corp===142&&ip===3&&complete===373&&peak.scanned===413&&
    peak.peak===total&&peak.skipped?.multiple_exact_inn===corp&&peak.skipped?.multiple_ip===ip,"PEAK");
  const clean=c.verified===true&&c.removed===total&&c.unconfirmed===0&&c.problems===0&&c.query_and_panel_restored===true;
  const preserved=p.cursor===true&&p.results===true&&p.receipts===310&&p.pending_unchanged===true&&p.retained_files===14;
  const retained=proof.after_clear===true&&proof.checked===total&&proof.total===total;
  const ready=!issue&&clean&&preserved&&retained&&[s,end].every(x=>x.planned===413&&x.scanned===413&&
    x.peak===total&&x.verified===total&&x.removed===total&&x.cleanup===true&&x.after_clear===true&&x.all_retained===false)&&
    end.new_orders===0&&end.pass_started===false&&end.favorites_changed===false;
  const count=n=>Number.isInteger(n)&&n>=0&&n<=413?n:null;
  return {rows,ready,summary:{scanned:rows.length,marked:total,corp,ip,retained,
    checked:count(s.verified),removed:count(c.removed),unconfirmed:count(c.unconfirmed),clean,preserved,
    terminal:!!events.get("PARTIAL"),issue,first_issue:firstIssue}};
}

function routeId(url){
  const safe=safeSabyNavigationUrl(url);
  return safe?new URL(safe).searchParams.get("id").toLowerCase():null;
}
export function collisionPlan(history,plan,cp,items){
  const rows=sabyEligibleRows(cp.final_result,{includeAll:true,allCompanyFleets:true}).eligible;
  const current=new Map(rows.map(e=>[sabyInn(e.row["ИНН"]),e]));
  const ticket=new Map(items.map(t=>[t.owner.inn,t]));
  need(current.size===413&&ticket.size===310&&plan.length===413&&history.rows.length===413,"SCOPE");
  const work=[],stats={marked:{},review:{}};
  for(const r of history.rows){
    const t=plan[r.position-1];
    need(t?.position===r.position&&current.has(t.inn),"BINDING");
    const entry=current.get(t.inn),{row}=entry,ip=t.inn.length===12;
    const s=stats[r.status];
    need(s&&(r.status==="marked"||r.reason===(ip?"multiple_ip":"multiple_exact_inn")),"TYPE");
    const file=ticket.get(t.inn),name=String(row["Организация"]||"").trim();
    const url=storedSabyNavigationHint(row);
    const prior=sabyStoredSectionCoverage(row).trusted?row.__evidence.saby.source_url:null;
    const routes=new Set([routeId(url),routeId(prior)].filter(Boolean));
    const route=routes.size===1?[...routes][0]:null;
    const gap=sabyWorkGaps(entry).contacts||sabyFinancialGaps(row).employees;
    increment(s,ip?"ip":"company");
    increment(s,file?.state==="parsed"?"parsed":file?.state==="fallback"?"rejected":"no_receipt");
    if(t.kpp)increment(s,"known_kpp");
    if(ip&&sameSabyIpFullName(name,name))increment(s,"full_ip_name");
    if(route)increment(s,"known_card");
    if(gap)increment(s,"contact_or_staff_gap");
    if(r.matches>=40)increment(s,"at_least_40");
    if(r.status==="review")work.push({...t,name,route,gap,priorMatches:r.matches});
  }
  need(work.length===145,"TARGETS");
  return {work,stats};
}

// Use only visible item text, explicit KPP labels and ordinary company
// anchors. Signs of a branch or inactive owner anywhere on a row are
// diagnostic warnings. They never turn another row into the head office.
export function inspectCollisionRows({field,inn}){
  const show=e=>e.isConnected&&e.getClientRects().length&&e.getBoundingClientRect().width>0&&
    e.getBoundingClientRect().height>0&&getComputedStyle(e).visibility==="visible"&&getComputedStyle(e).opacity!=="0";
  const all=(root,sel)=>[...root.querySelectorAll(sel)].filter(show);
  const one=(root,sel)=>{const a=all(root,sel);return a.length===1?a[0]:null;};
  const clean=v=>String(v||"").replace(/\s+/gu," ").trim();
  if(location.href!=="https://profile.saby.ru/page/company-list-prof"||one(document,field)?.value!==inn)return null;
  if(all(document,'[data-qa="controls-operationsPanelV"],[data-qa="controls-operations__simpleMultiSelector"],[data-qa="contractorCard-dialog-Stack"],[data-name="controls-FilterPanelPopup"],[data-qa="longOperations_history__popup"],[templateforlog="ContractorCard/Cards/ToolBar/SaveToFile"],input[type="password"]').length)return {blocked:true};
  const list=one(document,'[data-qa="contractorMain-listBrowser__list"]');
  if(!list||list.closest('[aria-busy="true"]'))return null;
  const sel='[data-qa="contractorMain-listBrowser__cellMain"]',cells=all(list,sel);
  if(!cells.length||cells.length>200)return null;
  const rows=[],seen=new Set(),counts=new Set();
  for(const m of String(document.body.innerText||"").slice(0,100000).matchAll(/Найдено\s*:?\s*([0-9]+(?:[ \u00a0\u202f][0-9]{3})*)/gu))
    counts.add(Number(m[1].replace(/\s/gu,"")));
  for(const cell of cells){
    const id=one(cell,".contractor-common-Templates__mainCell_Inn");
    if(!id||!inn||clean(id.innerText)!==inn)continue;
    const row=cell.closest('[data-qa="row"]');
    if(!row||!list.contains(row)||one(row,sel)!==cell||seen.has(row))return null;
    seen.add(row);
    const line=one(cell,".contractor-common-Templates__mainCell_line")||cell;
    const caption=clean(String(line.innerText||"").split(inn,1)[0]).slice(0,300);
    // Keep complete visible title fragments separate from the city, never
    // treat a matching substring in an address or manager column as a name.
    const fragments=all(line,"span,a,div").filter(n=>!n.contains(id)&&
      !!(n.compareDocumentPosition(id)&Node.DOCUMENT_POSITION_FOLLOWING))
      .map(e=>clean(e.innerText)).filter(v=>v.length>=3&&v.length<=250&&caption.startsWith(v));
    const names=[...new Set([caption,...fragments])].slice(0,12);
    const label=clean(row.innerText).slice(0,1600);
    const kpps=[...new Set([...label.matchAll(/(?:^|[^\p{L}])КПП\s*[:№]?\s*(\d{9})(?!\d)/giu)].map(m=>m[1]))].sort();
    const links=all(line,"a[href]").filter(a=>!a.hasAttribute("download")&&clean(a.innerText).length>=3&&
      a.href.startsWith("https://profile.saby.ru/page/contractor-info?")&&a.href.length<=800).map(a=>a.href);
    const warnings=[label,...all(cell,'[title],[aria-label]').slice(0,60).flatMap(e=>[e.title,e.getAttribute("aria-label")])].join(" ");
    const branch=/(?:^|[^\p{L}])(?:филиал[а-я]*|подразделени[а-я]*|представительств[а-я]*|дополнительный офис|обособленное подразделение)(?=$|[^\p{L}])/iu.test(warnings);
    const head=/головн(?:ая компания|ая организация|ой офис)/iu.test(warnings);
    const inactive=/ликвидирован|деятельность прекращена|прекратил[аи]? деятельность|недействующ/iu.test(warnings);
    rows.push({caption,names,kpps,links,branch,head,inactive});
  }
  return {doc:performance.timeOrigin,visible:cells.length,found:counts.size===1?[...counts][0]:null,rows};
}

export function evidence(target,{rows,found,visible}){
  const ip=target.inn.length===12;
  const nameMatch=label=>ip?sameSabyIpFullName(target.name,label):
    !!auditLegalForm(target.name)&&auditLegalForm(target.name)===auditLegalForm(label)&&sameRegisteredName(target.name,label);
  const flags=rows.map(r=>{
    const ids=[...new Set(r.links.map(safeSabyObservedAnchorUrl).map(routeId).filter(Boolean))];
    const k=!!target.kpp&&r.kpps.length===1&&r.kpps[0]===target.kpp;
    const url=!!target.route&&ids.length===1&&ids[0]===target.route;
    const conflict=r.kpps.length>1||r.kpps.length>0&&(ip||target.kpp&&!k)||
      ids.length>1||ids.length>0&&target.route&&!url;
    return {k,url,link:ids.length>0,name:r.names.some(nameMatch),conflict:!!conflict};
  });
  const n=fn=>flags.filter(fn).length;
  const byName=n(x=>x.name),byKpp=n(x=>x.k),byCard=n(x=>x.url);
  const strong=flags.flatMap((x,i)=>x.k||x.url?[i]:[]);
  const namesOnly=flags.flatMap((x,i)=>x.name?[i]:[]);
  const index=strong.length===1?strong[0]:byName===1?namesOnly[0]:-1;
  const coverage=found===null?"unknown":found>visible?"window":found===visible?"full":"inconsistent";
  const current=rows[index],key=flags[index];
  let reason;
  if(!rows.length)reason="no_exact_row";
  else if(strong.length>1)reason="conflicting_or_repeated_key";
  else if(index<0)reason=byName>1?"repeated_name":"no_distinguishing_key";
  else if(current.branch||current.inactive)reason="branch_or_inactive";
  else if(key.conflict||strong.length&&byName&&!key.name)reason="owner_conflict";
  else if(coverage!=="full")reason="incomplete_result_scope";
  else if(key.url)reason="one_card_link";
  else if(key.k)reason="one_labelled_kpp";
  else reason=ip?"full_ip_name_only":"name_only";
  return {reason,coverage,rows:rows.length,prior_matches:target.priorMatches,
    same_caption:rows.length>1&&!!rows[0].caption&&new Set(rows.map(r=>r.caption)).size===1,
    by_name:byName,by_kpp:byKpp,by_card:byCard,links:n(x=>x.link),
    kpp_labels:rows.filter(r=>r.kpps.length).length,branch_signs:rows.filter(r=>r.branch).length,
    head_signs:rows.filter(r=>r.head).length,inactive_signs:rows.filter(r=>r.inactive).length};
}
