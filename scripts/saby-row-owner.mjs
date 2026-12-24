// Isolated card inspection. An ordinal is valid only for this search, not
// a mark instruction. No guessed card URLs, saved browser state or export.
import {isDeepStrictEqual as same} from "node:util";
import {setTimeout as delay} from "node:timers/promises";
import {CATALOG} from "../src/sabyBulkCatalogUi.js";
import {DIRECT_CATALOG_INPUT as field,DIRECT_CATALOG_LIST,DIRECT_RESULT,DIRECT_RESULT_INN,
  directResultScope,readDirectSabyCatalog,returnedCatalogReady} from "../src/sabyDirectSearchCatalog.js";
import {dismissSuggestion} from "../src/sabyMarkControls.js";
import {inspectCollisionRows,requireAudit as need} from "../src/sabyMarkCollisions.js";
import {readSabyHeadOfficeCard} from "../src/sabyHeadOffice.js";
import {readSabyIndividualOwner,classifySabyIndividualOwner} from "../src/sabyIndividualLookup.js";
import {safeSabyObservedAnchorUrl} from "../src/sabyCatalogLinkResolver.js";
import {sameRegisteredName} from "../src/sabyRegisteredName.js";
import {auditLegalForm} from "../src/sabyIdentityAudit.js";
import {verifiedInnChecksum} from "../src/sabyMissingInnRecovery.js";
import {returnToSabyList,returnViaCompanies} from "../src/sabyCatalogReturn.js";
import {scope,namePattern} from "./saby-collision-search.mjs";

const clear="name_and_other_branches",mixed="name_and_unclassified_peers";
const count=(o,k)=>{o[k]=(o[k]||0)+1;};
const key=url=>{
  if(typeof url!=="string"||!safeSabyObservedAnchorUrl(url))return null;
  const id=new URL(url).searchParams.get("id").toLowerCase();
  return /^[-0]+$/.test(id)?null:id;
};
const validKpp=s=>typeof s==="string"&&/^(?!0{9})\d{9}$/.test(s);
const eqName=(a,b)=>!!auditLegalForm(a)&&auditLegalForm(a)===auditLegalForm(b)&&sameRegisteredName(a,b);
const norm=s=>String(s||"").replace(/\s+/gu," ").trim().toLowerCase();
const branchText=/(?:^|[^\p{L}])(?:филиал[а-я]*|подразделени[а-я]*|представительств[а-я]*|дополнительный офис)(?=$|[^\p{L}])/iu;

// The preceding journal narrows the work only. Never take a name, INN,
// row index, link or owner evidence from a journal.
export function priorCandidates(text,work){
  const read=k=>text.split(/\r?\n/u).filter(x=>x.startsWith("COLLISION_"+k+" ")).map(x=>x.slice(x.indexOf(" ")+1));
  const one=k=>{const a=read(k);need(a.length===1,"PRIOR_"+k);return a[0];};
  need(one("TESTS_START")==="098be32bbd70ca7ac2af5cc21a4c9c536f5f350e"&&one("TESTS_PASS")==="202"&&
    !read("STOP").length&&!read("PARTIAL").length,"PRIOR_REVISION");
  const done=JSON.parse(one("DONE")),p=JSON.parse(one("PRESERVED"));
  need(done.checked===145&&done.total===145&&done.unconfirmed===0&&done.transport?.http_complete===145&&
    done.new_orders===0&&done.mark_actions===0&&done.head_checks?.opened===0&&
    p.cursor===true&&p.results===true&&p.receipts===310&&p.pending_unchanged===true&&p.retained_files===14,"PRIOR_END");
  const rows=read("ROW").map(x=>JSON.parse(x));
  need(rows.length===145&&work.length===145&&new Set(work.map(t=>t.position)).size===145,"PRIOR_SIZE");
  const a=[],b=[];
  for(const [i,x] of rows.entries()){
    const t=work[i];
    need(x.position===t.position&&x.transport==="http_complete"&&x.prior_matches===t.priorMatches,"PRIOR_ORDER");
    if(![clear,mixed].includes(x.pattern))continue;
    need(t.inn.length===10&&x.coverage==="full"&&x.rows>=2&&x.rows<=200&&x.by_name>=1&&
      x.binding==="no_title_link","PRIOR_SCOPE");
    (x.pattern===clear?a:b).push({...t,priorPattern:x.pattern,priorRows:x.rows});
  }
  need(a.length===78&&b.length===8,"PRIOR_COUNTS");
  return [...a,...b];
}

export function planRow(t,result){
  if(!result)return {reason:"search_unconfirmed"};
  const {v,observed:g}=result;
  if(!/^\d{10}$/.test(t.inn)||!verifiedInnChecksum(t.inn)||!t.name||!auditLegalForm(t.name)||
     t.kpp&&!validKpp(t.kpp))return {reason:"target_unverified"};
  if(!directResultScope(v)||!v.filterVisible||v.restrictions?.length!==0||v.rawChips!==v.defaults||
    !Number.isFinite(v.documentStamp)||g.doc!==v.documentStamp||g.blocked||!Number.isInteger(g.found)||
    g.found!==g.visible||g.visible>200||v.visibleRows!==g.visible||v.innCells!==g.visible||
    g.rows.length<2||g.rows.length!==v.targetCells||v.rows.length!==g.rows.length||
    g.rows.some((r,i)=>!r.caption||r.caption!==v.rows[i].display||r.links.length))
    return {reason:"scope_changed"};
  const group=namePattern(t,g);
  if(![clear,mixed].includes(group)||group!==t.priorPattern||g.rows.length!==t.priorRows)
    return {reason:"pattern_changed"};
  const candidates=g.rows.flatMap((r,i)=>r.branch===false&&r.head===false&&r.inactive===false&&
    v.rows[i].branch===false&&r.names.some(n=>eqName(t.name,n))?[i]:[]);
  if(candidates.length!==1)return {reason:"ambiguous_candidate"};
  const index=candidates[0],r=g.rows[index];
  if(r.kpps.length>1||r.kpps.length&&t.kpp&&r.kpps[0]!==t.kpp||
    g.rows.filter(x=>x.caption===r.caption).length!==1)return {reason:"caption_or_kpp_conflict"};
  // Only an explicitly labelled, separately identifiable branch is a
  // candidate for cross-checking the parent. Never promote it to an owner.
  const child=g.rows.findIndex((x,i)=>i!==index&&x.branch&&!x.inactive&&x.kpps.length<=1&&
    branchText.test(x.caption)&&g.rows.filter(y=>y.caption===x.caption).length===1);
  return {reason:"inspect",index,child,group};
}

function genuine(c,inn){
  return !!c&&c.inn===inn&&key(c.route)&&Number.isFinite(c.documentStamp)&&validKpp(c.kpp)&&
    ["unique_about_pair","unique_requisite_pair"].includes(c.pairReason)&&
    ["branch","headTab","branchCode","parentLabel","ceased","closed"].every(k=>typeof c[k]==="boolean")&&
    !c.ceased&&!c.closed&&!!norm(c.title);
}
// Keep confirmed prior owner, explicit parent and unresolved observations
// separate. A missing branch label is never positive parent evidence.
export function compareRow(t,result,owner,branch=null){
  const plan=planRow(t,result);
  if(plan.reason!=="inspect")return plan.reason;
  const rows=result.observed.rows,r=rows[plan.index];
  if(!genuine(owner,t.inn))return "card_unverified";
  if(owner.parent!==null||owner.parentLabel||owner.branch||owner.headTab||owner.branchCode||
     branchText.test(owner.title))return "branch_warning";
  if(!eqName(t.name,owner.title)||!r.names.some(n=>eqName(n,owner.title)))return "name_conflict";
  if(t.route&&key(owner.route)!==t.route)return "route_conflict";
  if(t.kpp&&owner.kpp!==t.kpp||r.kpps.some(k=>k!==owner.kpp))return "kpp_conflict";
  if(classifySabyIndividualOwner({inn:t.inn,name:t.name,kpps:t.kpp?[t.kpp]:[],card:owner})!=="verified")
    return "owner_conflict";
  if(branch){
    const b=rows[plan.child];
    if(!b||!genuine(branch,t.inn)||branch.documentStamp!==owner.documentStamp||
       key(branch.route)===key(owner.route)||!(branch.branch||branch.branchCode)||
       !b.names.some(n=>norm(n)===norm(branch.title))||b.kpps.some(k=>k!==branch.kpp))
      return "branch_unverified";
    if(!branch.parentLabel||!key(branch.parent))return "no_parent_link";
    if(key(branch.parent)!==key(owner.route))return "parent_conflict";
    return "linked_head";
  }
  if(!t.kpp||!t.route)return "card_without_prior_pair";
  return plan.group===clear?"prior_owner_match":"prior_owner_mixed_peers";
}

// Same ordinary company cell as clickDirectResult. Pin the physical node
// across trial and click. Exclude the INN copy widget, controls and portals.
export function inspectPoint(cell,{inn,caption,doc}){
  if(location.href!=="https://profile.saby.ru/page/company-list-prof"||performance.timeOrigin!==doc||
     !cell.isConnected||!cell.matches('[data-qa="contractorMain-listBrowser__cellMain"]')||
     !cell.closest('[data-qa="contractorMain-listBrowser__list"]'))return {reason:"detached"};
  const num=cell.querySelectorAll(".contractor-common-Templates__mainCell_Inn");
  const line=cell.querySelector(".contractor-common-Templates__mainCell_line")||cell;
  const clean=x=>String(x||"").replace(/\s+/gu," ").trim();
  if(num.length!==1||clean(num[0].innerText)!==inn||clean(line.innerText.split(inn,1)[0])!==caption)
    return {reason:"cell_changed"};
  const r=cell.getBoundingClientRect(),l=line.getBoundingClientRect(),n=num[0].getBoundingClientRect();
  const unsafe='button,input,a,[role="button"],[role="menuitem"],[role="checkbox"],[aria-haspopup="menu"],[inert],[disabled],[aria-disabled="true"],[data-qa="controls-CheckboxMarker"],[data-qa="export"],[data-qa="controls-operationsPanelV"]';
  let reason="not_actionable";
  for(const dx of [24,42,12,65]){
    const x=Math.floor(l.left+dx),y=Math.floor(l.top+Math.min(10,l.height/2));
    if(x>=Math.min(n.left,l.right,r.right,innerWidth)||x<=Math.max(r.left,0)||
       y<=Math.max(r.top,0)||y>=Math.min(l.bottom,r.bottom,innerHeight))continue;
    const hit=document.elementFromPoint(x,y);
    if(!hit)continue;
    if(!cell.contains(hit)&&hit.closest('[data-qa="controls-suggestPopup"],[role="listbox"],[role="option"],[class*="uggest"]')){
      reason="suggestions";continue;
    }
    if(!cell.contains(hit)||!line.contains(hit)||hit.closest(unsafe)||num[0].contains(hit))continue;
    return {position:{x:x-r.left-cell.clientLeft,y:y-r.top-cell.clientTop}};
  }
  return {reason};
}

export async function visitCell(page,t,result,index,current,guard){
  const {inn}=t,doc=result.observed.doc,caption=result.observed.rows[index].caption;
  const rows=page.locator(DIRECT_CATALOG_LIST+" "+DIRECT_RESULT).filter({visible:true,has:
    page.locator(DIRECT_RESULT_INN).filter({hasText:new RegExp("^"+inn+"$")})});
  if(await rows.count()!==result.observed.rows.length)return "cells_changed";
  const cell=await rows.nth(index).elementHandle({timeout:3000});
  try{
    await cell.scrollIntoViewIfNeeded({timeout:3000});
    const probe=()=>cell.evaluate(inspectPoint,{inn,caption,doc});
    let point=await probe();
    for(const method of ["blur","escape"]){
      if(point.reason!=="suggestions")break;
      await guard();
      const input=page.locator(field).filter({visible:true});
      if(await input.count()!==1)return "input_changed";
      await dismissSuggestion({field:input,scope:{selector:field,stamp:doc,expected:inn},method,
        obstructed:async()=>(await probe()).reason==="suggestions"});
      await delay(350);
      point=await probe();
    }
    if(!point.position)return point.reason;
    try{await cell.click({trial:true,position:point.position,timeout:2400});}
    catch{return "trial_failed";}
    await guard();
    if(!await current()||!same(point,await probe()))return "result_changed";
    // Exactly one real click. A timeout after dispatch is not replayed.
    await cell.click({position:point.position,timeout:5500});
    return "clicked";
  }finally{await cell.dispose().catch(()=>{});}
}

// Identify why the existing strict reader was silent. Counts and flags
// are diagnostic only. This callback cannot produce a positive identity.
export function cardShape(){
  const visible=e=>e.isConnected&&e.getClientRects().length&&getComputedStyle(e).visibility==="visible"&&
    getComputedStyle(e).opacity!=="0";
  const all=(root,sel)=>[...root.querySelectorAll(sel)].filter(visible);
  const stack=all(document,'[data-qa="contractorCard-dialog-Stack"]');
  if(stack.length!==1)return {stacks:stack.length};
  const root=stack[0],n=sel=>all(root,sel).length;
  const title=all(root,'[data-qa="headersNew-Content"]'),about=all(root,'.contractor-Dialog_About');
  const top=title.concat(about);
  const parent=/головная (?:компания|организация)/iu;
  return {stacks:1,headers:title.length,titles:n('[data-qa="headersNew-Content"] h1'),about:about.length,
    inn_labels:n('[data-qa="ContractorCard-About-ИНН"]'),kpp_labels:n('[data-qa="ContractorCard-About-КПП"]'),
    busy:n('[aria-busy="true"],[role="progressbar"]'),
    parent_in_scope:top.some(e=>parent.test(e.innerText)),
    scoped_links:top.reduce((sum,e)=>sum+all(e,"a[href]").length,0),
    parent_controls:top.reduce((sum,e)=>sum+all(e,'button,[role="button"],[role="tab"]').filter(c=>parent.test(c.innerText)).length,0)};
}

async function readAndReturn(page,inn,original,check,report){
  const started=Date.now(),doc=original.v.documentStamp;
  let card,route,owner;
  const stamp=async()=>{
    await check();
    need(await page.evaluate(()=>performance.timeOrigin)===doc,"CARD_DOCUMENT");
  };
  // Only accept the card reached by this click, in the same document.
  do{
    const url=page.url();
    if(url===CATALOG){need(!route,"LOST_CARD");}
    else{
      need(key(url)&&(!route||key(route)===key(url)),"CARD_ROUTE");
      route=url;
      card=await readSabyHeadOfficeCard(page,inn);
      if(card)break;
    }
    await delay(350);
  }while(Date.now()-started<18000);
  if(!route&&page.url()===CATALOG)return {error:"no_transition"};
  await stamp();
  need(route&&key(page.url())===key(route),"CARD_CHANGED");
  if(!card)owner=await readSabyIndividualOwner(page,inn);
  if(!card||card.branch&&!card.parent)
    report("SHAPE",{...await page.evaluate(cardShape),owner_read:!!(owner||card),pair:(owner||card)?.pairReason});
  const detail=page.url();
  need(key(detail)===key(route)&&(!card||card.documentStamp===doc&&card.route===detail),"CARD_CHANGED");
  const error=card?undefined:!owner?"inn_or_title_unreadable":!owner.kpp?"unproven_kpp":"relation_scope_unreadable";
  const pin={detail,listing:CATALOG,stamp:doc};
  await stamp();
  const close=await returnToSabyList(page,pin,4500);
  let link;
  if(close==="unavailable"){
    await stamp();
    link=await returnViaCompanies(page,pin,4500);
  }
  // A click can commit just after its timeout. Observe only, never
  // repeat it or navigate through guessed history entries.
  const end=Date.now()+15000;
  let last;
  do{
    need([CATALOG,detail].includes(page.url()),"RETURN_ROUTE");
    if(page.url()===CATALOG){
      const v=await readDirectSabyCatalog(page,inn);
      if(returnedCatalogReady(v)&&v.filterVisible&&same(scope(v),scope(original.v))&&
         (v.inputExact||v.inputEmpty)){
        const observed=await page.evaluate(inspectCollisionRows,{field,inn:v.inputExact?inn:""});
        if(observed&&!observed.blocked&&observed.doc===doc&&v.visibleRows===observed.visible){
          const state=[v.inputExact,v.gridStamp,observed];
          if(same(last,state)){
            await stamp();
            return {card,error,restored:v.inputExact,identical:v.inputExact&&same(original.observed,observed),
              via:link?"companies":"close"};
          }
          last=state;
        }else last=undefined;
      }else last=undefined;
    }
    await delay(300);
  }while(Date.now()<end);
  report("RETURN_STOP",{close,link,catalog:page.url()===CATALOG,read:!!card,error});
  need(false,"RETURN_UNCONFIRMED");
}

export function rowAudit(page,check,report,{visit=visitCell,read=readAndReturn}={}){
  const stats={opened:0,owners:0,branches:0,linked:0,prior_matches:0,
    outcomes:{},cross_checks:{},returns:{},new_orders:0,mark_actions:0};
  let misses=0;
  async function run(t,result,tx,guard){
    const start=Date.now(),{position,inn}=t,plan=planRow(t,result);
    let restored=true,clicked=0,cross,via,owner;
    const finish=reason=>{
      count(stats.outcomes,reason);
      if(cross)count(stats.cross_checks,cross);
      if(reason==="linked_head")stats.linked++;
      if(["prior_owner_match","prior_owner_mixed_peers"].includes(reason))stats.prior_matches++;
      const detail={position,reason,pattern:t.priorPattern,ordinal:plan.index===undefined?undefined:plan.index+1,
        expected_route:!!t.route,expected_kpp:!!t.kpp,opened:clicked,via,cross,
        same_route:owner&&t.route?key(owner.route)===t.route:undefined,
        same_kpp:owner&&t.kpp?owner.kpp===t.kpp:undefined,
        same_name:owner?eqName(t.name,owner.title):undefined,
        ms:Date.now()-start};
      report("CARD",detail);
      if(["no_transition","not_actionable","suggestions","trial_failed","relation_scope_unreadable",
        "inn_or_title_unreadable","result_changed","cells_changed","detached","cell_changed"].includes(reason))misses++;
      else misses=0;
      need(misses<3,"REPEATED_CARD_UNAVAILABLE");
      return restored?inn:"";
    };
    if(plan.reason!=="inspect")return finish(plan.reason);
    const current=async()=>{
      await guard();
      const v=await readDirectSabyCatalog(page,inn);
      if(!directResultScope(v)||!same(scope(v),scope(result.v))||v.gridStamp!==result.v.gridStamp||
         !v.filterVisible||!same(result.v.rows,v.rows)||v.visibleRows!==v.innCells)return false;
      const fresh=await page.evaluate(inspectCollisionRows,{field,inn});
      return same(result.observed,fresh)&&tx.hasSettledExactInnResponse();
    };
    const open=async index=>{
      const status=await visit(page,t,result,index,current,guard);
      if(status!=="clicked")return {error:status};
      clicked++;stats.opened++;
      if(index===plan.index)stats.owners++;else stats.branches++;
      const observation=await read(page,inn,result,check,(k,x)=>report(k,{position,role:index===plan.index?"candidate":"branch",...x}));
      const net=tx.summary?.();
      if(net)need(!net.http_401&&!net.http_403&&!net.http_429&&!net.http_5xx,"CARD_HTTP_BLOCK");
      if(observation.via){
        via=observation.via;
        count(stats.returns,via);
        restored=observation.restored;
      }
      await guard();
      return observation;
    };
    if(!tx.hasSettledExactInnResponse())return finish("query_unsettled");
    const first=await open(plan.index);
    if(first.error)return finish(first.error);
    owner=first.card;
    const base=compareRow(t,result,owner);
    if(!["prior_owner_match","card_without_prior_pair"].includes(base))return finish(base);
    // Reuse only an identical mounted result set. Do not send another
    // search for a branch. If three branch reads give no labelled link,
    // finish the remaining owner checks without more branch visits.
    if(plan.child<0)cross="no_distinct_branch";
    else if(!first.identical)cross="grid_not_restored";
    else if(stats.branches>=3&&!stats.linked)cross="no_link_in_sample";
    else if(!await current())cross="returned_query_unconfirmed";
    else{
      const second=await open(plan.child);
      cross=second.error||compareRow(t,result,owner,second.card);
      if(second.card){
        report("RELATION",{position,reason:cross,branch:second.card.branch,branch_code:second.card.branchCode,
          parent_label:second.card.parentLabel,head_tab:second.card.headTab,parent_link:!!key(second.card.parent)});
      }
      if(["linked_head","parent_conflict","branch_unverified"].includes(cross))return finish(cross);
    }
    return finish(base);
  }
  return {stats,run};
}
