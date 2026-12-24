// Optional, read-only extension of the isolated collisions probe. The list
// alone is never head-office evidence. No new searches or synthetic URLs.
import {isDeepStrictEqual as same} from "node:util";
import {setTimeout as delay} from "node:timers/promises";
import {safeSabyObservedAnchorUrl} from "../src/sabyCatalogLinkResolver.js";
import {readSabyHeadOfficeCard,readSabyHeadOfficeList,resolveSabyHeadOffice} from "../src/sabyHeadOffice.js";
import {requireAudit as need} from "../src/sabyMarkCollisions.js";
import {verifiedInnChecksum} from "../src/sabyMissingInnRecovery.js";
import {sameRegisteredName,unitaryName} from "../src/sabyRegisteredName.js";
import {auditLegalForm} from "../src/sabyIdentityAudit.js";

const key=href=>{
  if(!safeSabyObservedAnchorUrl(href))return null;
  const id=new URL(href).searchParams.get("id").toLowerCase();
  return /^[-0]+$/.test(id)?null:id;
};
const form=s=>unitaryName(s).form||auditLegalForm(s);
const review=reason=>({reason});
const collapse=s=>String(s||"").replace(/\s+/gu," ").trim().toLowerCase();

// Return two *observation* positions only. Require a fully enumerated,
// unfiltered list and a real unique caption anchor for each exact match.
export function planHeadSample(target,list){
  const {inn,kpp,name,route}=target;
  if(/^\d{12}$/.test(inn))return review("ip_separate");
  if(!/^\d{10}$/.test(inn)||!verifiedInnChecksum(inn)||!name||!form(name)||form(name)==="ИП"||
     kpp&&!/^(?!0{9})\d{9}$/.test(kpp))return review("target_unverified");
  const {grid:g,titles,scope}=list||{};
  if(list?.inn!==inn||!g||g.blocked||!Number.isFinite(g.doc)||!Number.isInteger(g.visible)||
     g.found!==g.visible||!Array.isArray(g.rows)||g.rows.length>g.visible||g.visible>200)
    return review("incomplete_list");
  if(!scope||!Array.isArray(scope[1])||scope[1].length||!Number.isInteger(scope[2])||scope[2]<0||scope[2]!==scope[3])
    return review("filter_scope");
  if(g.rows.length<2)return review("no_longer_multiple");
  if(!Array.isArray(titles)||titles.length!==g.rows.length)return review("no_bound_links");
  const ids=new Set(),branches=[],possible=[];
  for(const [i,row] of g.rows.entries()){
    const t=titles[i],id=key(t?.href);
    if(!id||!t.title||row.caption!==t.caption||!row.names.includes(t.title)||
       row.links.length!==1||row.links[0]!==t.href)return review("no_bound_links");
    if(ids.has(id))return review("repeated_id");
    ids.add(id);
    if(row.inactive!==false||row.kpps.length>1)continue;
    if(row.branch===true){branches.push(i);continue;}
    if(row.branch!==false||row.head!==false||form(t.title)!==form(name)||!sameRegisteredName(name,t.title))continue;
    if(kpp&&row.kpps.length&&row.kpps[0]!==kpp)continue;
    possible.push(i);
  }
  if(possible.length!==1)return review(possible.length?"multiple_candidates":"no_candidate");
  if(!branches.length)return review("no_explicit_branch");
  const candidate=possible[0];
  if(route&&route!==key(titles[candidate].href))return review("prior_route_conflict");
  // An arbitrary matching result may never become the parent. Visit only
  // a labelled branch, then require its positive link to the unique target.
  return {reason:"pair_available",child:branches[0],candidate};
}

async function observeCard(page,href,inn,guard){
  need(key(href),"CARD_LINK");
  await guard();
  const tab=await page.context().newPage();
  let unexpected=false,requests=0,blocked=false;
  try{
    tab.on("popup",()=>{unexpected=true;});
    tab.on("download",d=>{unexpected=true;void d.cancel().catch(()=>{});});
    tab.on("response",r=>{
      if([401,403,429].includes(r.status())||r.status()>=500)blocked=true;
    });
    tab.on("request",r=>{
      try{
        if(r.isNavigationRequest()&&r.frame()===tab.mainFrame()){
          requests++;
          if(requests!==1||r.method()!=="GET"||r.url()!==href||r.redirectedFrom())unexpected=true;
        }
      }catch{unexpected=true;}
    });
    await guard();
    need(tab.url()==="about:blank"&&!unexpected&&!requests,"CARD_START");
    const response=await tab.goto(href,{waitUntil:"domcontentloaded",timeout:25000});
    const check=()=>{
      need(!blocked,"CARD_HTTP_BLOCK");
      need(!unexpected&&requests===1&&tab.url()===href,"CARD_ROUTE");
    };
    check();
    need(response?.status()===200&&response.url()===href,"CARD_HTTP");
    for(let i=0;i<16;i++){
      check();
      const card=await readSabyHeadOfficeCard(tab,inn);
      check();
      if(card)return card;
      if(i<15)await delay(400);
    }
    return null;
  }finally{
    await tab.close();
    need(!blocked&&!unexpected,"CARD_SESSION");
  }
}

export function headSampleAudit(page,{readList=readSabyHeadOfficeList,readCard=observeCard}={}){
  const stats={limit:3,pairs:0,opened:0,verified:0,outcomes:{}};
  const inspect=async(target,result,tx,guard)=>{
    if(!result)return review("unconfirmed_search");
    const {v,observed,titles}=result;
    const list={inn:target.inn,grid:observed,titles,scope:[v.gridStamp,v.restrictions,v.defaults,v.rawChips]};
    const plan=planHeadSample(target,list);
    if(plan.reason!=="pair_available")return plan;
    if(stats.pairs>=stats.limit)return review("sample_limit");
    const current=async()=>{
      await guard();
      return tx.hasSettledExactInnResponse()&&same(list,await readList(page,target.inn,tx))&&tx.hasSettledExactInnResponse();
    };
    if(!await current())return review("list_changed");
    const {child,candidate}=plan;
    const read=async i=>{
      stats.opened++;
      return readCard(page,titles[i].href,target.inn,guard);
    };
    stats.pairs++;
    const branch=await read(child);
    if(!branch||branch.route!==titles[child].href||collapse(branch.title)!==collapse(titles[child].title)||
       observed.rows[child].kpps.some(k=>k!==branch.kpp))return review("branch_binding_unproven");
    const check=resolveSabyHeadOffice(target,list,[branch]);
    if(check.reason!=="parent_card_required")return review(check.reason||"branch_unconfirmed");
    if(key(branch.parent)!==key(titles[candidate].href))return review("different_parent");
    if(!await current())return review("list_changed");
    const parent=await read(candidate);
    if(!parent||parent.route!==titles[candidate].href)return review("parent_binding_unproven");
    if(!await current())return review("list_changed");
    const verdict=resolveSabyHeadOffice(target,list,[branch,parent]);
    if(verdict.status!=="head_verified"||verdict.index!==candidate)return review(verdict.reason||"unverified");
    stats.verified++;
    return {reason:"head_verified",ordinal:candidate+1};
  };
  return {stats,async run(...args){
    const outcome=await inspect(...args);
    stats.outcomes[outcome.reason]=(stats.outcomes[outcome.reason]||0)+1;
    return outcome;
  }};
}
