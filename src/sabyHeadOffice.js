// Passive head-office check for ambiguous Saby Companies results. Reads
// already open pages only. No search, navigation, mutation or persisted IDs.
import {setTimeout as delay} from "node:timers/promises";
import {isDeepStrictEqual as same} from "node:util";
import {verifiedInnChecksum} from "./sabyMissingInnRecovery.js";
import {safeSabyObservedAnchorUrl} from "./sabyCatalogLinkResolver.js";
import {auditLegalForm} from "./sabyIdentityAudit.js";
import {sameRegisteredName,unitaryName} from "./sabyRegisteredName.js";
import {readSabyIndividualOwner,classifySabyIndividualOwner} from "./sabyIndividualLookup.js";
import {directResultScope,DIRECT_CATALOG_INPUT,readDirectSabyCatalog} from "./sabyDirectSearchCatalog.js";
import {inspectCollisionRows} from "./sabyMarkCollisions.js";

const review=reason=>({status:"review",reason});
const id=url=>{
  if(typeof url!=="string"||!safeSabyObservedAnchorUrl(url))return null;
  const key=new URL(url).searchParams.get("id").toLowerCase();
  return /^[-0]+$/.test(key)?null:key;
};
const kpp=x=>typeof x==="string"&&/^(?!0{9})\d{9}$/.test(x);
const company=inn=>typeof inn==="string"&&/^\d{10}$/.test(inn)&&verifiedInnChecksum(inn);
const legalForm=x=>unitaryName(x).form||auditLegalForm(x);
const matchName=(a,b)=>typeof a==="string"&&typeof b==="string"&&
  !!legalForm(a)&&legalForm(a)!=="ИП"&&legalForm(a)===legalForm(b)&&sameRegisteredName(a,b);

// A heading, a substring of the company name, or a link in shareholders
// is never evidence. Only a visibly labelled outbound parent link in the
// current card's own header/About may supply a *different* contractor ID.
// An unrecognised layout must stay unknown. No synthetic URLs.
export function scanSabyHeadRelation({route,documentStamp,inn,kpp}){
  if(location.href!==route||performance.timeOrigin!==documentStamp)return null;
  const clean=x=>String(x??"").replace(/\s+/gu," ").trim();
  const shown=e=>e?.isConnected&&e.getClientRects().length&&e.getBoundingClientRect().width>0&&
    e.getBoundingClientRect().height>0&&getComputedStyle(e).visibility==="visible"&&
    getComputedStyle(e).opacity!=="0"&&!e.closest('[inert],[hidden],[aria-hidden="true"]');
  const all=(scope,q)=>[...scope.querySelectorAll(q)].filter(shown);
  const one=(scope,q)=>{const a=all(scope,q);return a.length===1?a[0]:null;};
  const root=one(document,'[data-qa="contractorCard-dialog-Stack"]');
  if(!root||root.closest('[aria-busy="true"]')||all(root,'[aria-busy="true"],[role="progressbar"]').length)return null;
  const a=one(root,'[data-qa="ContractorCard-About-ИНН"]'),b=one(root,'[data-qa="ContractorCard-About-КПП"]');
  const about=a?.closest(".contractor-Dialog_About");
  if(!about||!b||b.closest(".contractor-Dialog_About")!==about||!root.contains(about)||
    a.parentElement!==b.parentElement||about.closest(".contractor-Persons"))return null;
  for(const [row,key,value] of [[a,"ИНН",inn],[b,"КПП",kpp]]){
    if(clean(one(row,".contractor-Dialog_About-publicINN_label")?.innerText)!==key||
       clean(one(row,".contractor-Dialog_INNKPP-pointer")?.innerText)!==value)return null;
  }
  const header=one(root,'[data-qa="headersNew-Content"]');
  if(!header||!one(header,"h1")||header.closest(".contractor-Persons"))return null;
  const scopes=[header,about],own=scopes.map(e=>e.innerText).join("\n");
  const caption=/^Головная (?:компания|организация)[:：]?$/iu;
  const labelled=el=>{
    if(caption.test(clean(el.innerText)))return true;
    // Also recognise a two-cell key/value field in the very same About
    // widget. Never pair a free-standing heading with a following section.
    const row=el.parentElement;
    if(!row||row===about||!about.contains(row)||row.parentElement!==a.parentElement||
       !clean(el.innerText)||row.children.length!==2||row.lastElementChild!==el)return false;
    const key=row.firstElementChild;
    return shown(key)&&!key.children.length&&caption.test(clean(key.innerText))&&
      clean(row.innerText)===clean(key.innerText+" "+el.innerText);
  };
  const links=all(root,"a[href]").filter(el=>scopes.some(s=>s.contains(el))&&
    !el.closest("h1,.contractor-Persons,[aria-disabled=true]")&&!el.hasAttribute("download")&&labelled(el));
  if(links.length>1)return null;
  const parent=links.length?links[0].href:null;
  if(links.length&&(!parent||parent.length>800||
     (own.match(/головная (?:компания|организация)/giu)||[]).length!==1))return null;
  // An empty label is not a branch code. If a field appears but we
  // cannot bind the value, exclude the card from both roles.
  const labels=own.match(/(?:^|\n)[ \t]*Код филиала(?=[:：№\s]|$)/giu)||[];
  const branchCode=/(?:^|\n)[ \t]*Код филиала[ \t]*[:：№]?[ \t]*(?:\r?\n[ \t]*)?[0-9]{1,30}[ \t]*(?=\r?\n|$)/iu.test(own);
  if(labels.length!==(branchCode?1:0))return null;
  // Even an unlinked parent caption is a warning, never positive proof.
  return {parent,parentLabel:/головная (?:компания|организация)/iu.test(own),
    branchCode,
    closed:/ликвидирован|деятельность прекращена|недействующ/iu.test(own)};
}

async function stable(read){
  const first=await read();
  if(!first)return null;
  await delay(300);
  const second=await read();
  return same(first,second)?second:null;
}

// One observation per already open card. No raw detail text leaves the
// owner check. Require an unchanged route, document and scoped INN/KPP.
export async function readSabyHeadOfficeCard(page,inn){
  if(!company(inn))return null;
  return stable(async()=>{
    const card=await readSabyIndividualOwner(page,inn);
    if(!card||!id(card.route)||!Number.isFinite(card.documentStamp)||!kpp(card.kpp))return null;
    const {route,documentStamp,kpp:value}=card;
    const edge=await page.evaluate(scanSabyHeadRelation,{route,documentStamp,inn,kpp:value});
    return edge&&page.url()===route?{...card,...edge}:null;
  });
}

// Bind the ID to the actual company caption, not an arbitrary link on
// that line (e.g. to a parent, related company or executive).
export function scanSabyTitleLinks({inn,doc,field}){
  if(location.href!=="https://profile.saby.ru/page/company-list-prof"||performance.timeOrigin!==doc)return null;
  const shown=e=>e.isConnected&&e.getClientRects().length&&e.getBoundingClientRect().width>0&&
    e.getBoundingClientRect().height>0&&getComputedStyle(e).visibility==="visible"&&getComputedStyle(e).opacity!=="0";
  const all=(s,q)=>[...s.querySelectorAll(q)].filter(shown);
  const one=(s,q)=>{const a=all(s,q);return a.length===1?a[0]:null;};
  const clean=x=>String(x||"").replace(/\s+/gu," ").trim();
  const list=one(document,'[data-qa="contractorMain-listBrowser__list"]');
  if(!list||one(document,field)?.value!==inn)return null;
  const out=[];
  for(const cell of all(list,'[data-qa="contractorMain-listBrowser__cellMain"]')){
    const num=one(cell,".contractor-common-Templates__mainCell_Inn");
    if(clean(num?.innerText)!==inn)continue;
    const line=one(cell,".contractor-common-Templates__mainCell_line")||cell;
    const caption=clean(String(line.innerText||"").split(inn,1)[0]);
    const link=one(line,"a[href]");
    const title=clean(link?.innerText);
    const ok=link&&!link.contains(num)&&!link.hasAttribute("download")&&!link.closest("[inert],[aria-disabled=true]")&&
      (link.compareDocumentPosition(num)&Node.DOCUMENT_POSITION_FOLLOWING)&&
      title.length>=3&&caption.startsWith(title)&&link.href.length<=800;
    out.push(ok?{title,href:link.href,caption}:null);
  }
  return out;
}

// Pass the still armed exact-INN observer for this query. An HTTP send,
// a partial viewport and the totals in COLLISION_ROW cannot bind a row.
export async function readSabyHeadOfficeList(page,inn,observer){
  if(!company(inn))return null;
  const field=DIRECT_CATALOG_INPUT;
  return stable(async()=>{
    if(!observer.hasSettledExactInnResponse())return null;
    const v=await readDirectSabyCatalog(page,inn);
    if(!directResultScope(v)||!v.filterVisible||v.innCells!==v.visibleRows||!v.rows.length)return null;
    const grid=await page.evaluate(inspectCollisionRows,{field,inn});
    if(!grid||grid.blocked||grid.doc!==v.documentStamp||grid.visible!==v.visibleRows||
      grid.rows.length!==v.targetCells||v.rows.length!==grid.rows.length)return null;
    const titles=await page.evaluate(scanSabyTitleLinks,{inn,doc:grid.doc,field});
    if(titles?.length!==grid.rows.length||!observer.hasSettledExactInnResponse())return null;
    return {inn,grid,titles,scope:[v.gridStamp,v.restrictions,v.defaults,v.rawChips]};
  });
}

// Input is ephemeral observations from the readers above, within one
// isolated session. Return only an exact-INN ordinal for analysis. This
// is deliberately separate from marking, navigation and export approval.
export function resolveSabyHeadOffice(target,list,cards=[]){
  const {inn,name,kpp:expected,route}=target||{};
  if(typeof inn==="string"&&/^\d{12}$/.test(inn))return review("ip_separate_review");
  if(!company(inn)||!matchName(name,name)||expected!==undefined&&expected!==""&&!kpp(expected))
    return review("invalid_target");
  const {grid,titles}=list||{};
  if(list?.inn!==inn||!grid||grid.blocked||!Number.isFinite(grid.doc)||!Array.isArray(grid.rows)||
     !Array.isArray(titles)||titles.length!==grid.rows.length||!grid.rows.length||
     !Number.isInteger(grid.visible)||grid.visible<grid.rows.length||grid.visible>200||
     grid.found!==grid.visible)return review("incomplete_or_wrong_list");
  const parents=new Set(),byId=new Map();
  if(!Array.isArray(cards))return review("card_unverified");
  for(const c of cards){
    const key=id(c?.route);
    if(!key||c.inn!==inn||!Number.isFinite(c.documentStamp)||!kpp(c.kpp)||
       !["unique_about_pair","unique_requisite_pair"].includes(c.pairReason)||
       !["branch","headTab","ceased","closed","branchCode","parentLabel"].every(k=>typeof c[k]==="boolean")||
       typeof c.title!=="string"||!c.title.trim()||c.ceased||c.closed)return review("card_unverified");
    if(byId.has(key)&&!same(byId.get(key),c))return review("card_changed");
    byId.set(key,c);
    if(c.parent!==null){
      const parent=id(c.parent);
      if(!parent||parent===key||!c.parentLabel||!(c.branch||c.branchCode))return review("invalid_parent_link");
      parents.add(parent);
    }
  }
  if(!parents.size)return review("no_verified_parent_link");
  if(parents.size!==1)return review("conflicting_parents");
  const [parent]=parents,head=byId.get(parent);
  if(!head)return review("parent_card_required");
  if(head.parent!==null||head.parentLabel||head.headTab||head.branchCode||head.branch)
    return review("parent_is_branch_or_ambiguous");
  if(!matchName(name,head.title)||classifySabyIndividualOwner({inn,name,card:head,kpps:expected?[expected]:[]})!=="verified")
    return review("parent_identity_conflict");
  // A prior navigation hint cannot decide identity or override a conflict.
  if(route&&route!==parent)return review("prior_route_conflict");
  const hits=titles.flatMap((t,i)=>id(t?.href)===parent?[i]:[]);
  if(hits.length!==1)return review(hits.length?"duplicate_head_row":"no_bound_head_row");
  const [index]=hits,r=grid.rows[index],t=titles[index];
  if(grid.rows.some((other,i)=>i!==index&&(!Array.isArray(other?.links)||
     other.links.some(link=>id(link)===parent))))return review("duplicate_or_unreadable_link");
  if(!r||r.branch!==false||r.inactive!==false||r.head!==false||
     !Array.isArray(r.links)||r.links.length!==1||r.links[0]!==t.href||r.caption!==t.caption||
     !Array.isArray(r.names)||!r.names.includes(t.title)||!matchName(head.title,t.title)||
     !Array.isArray(r.kpps)||r.kpps.length>1||r.kpps.length===1&&r.kpps[0]!==head.kpp)
    return review("row_conflict");
  return {status:"head_verified",index};
}
