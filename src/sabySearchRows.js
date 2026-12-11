// Read-only Saby company-search DOM adapter. Stage12 must distinguish
// *visible company result cards* from nested highlighted INN fragments.
// Two separate cards are never merged merely because they have the same
// INN or title. This is candidate collection, NOT legal identity proof.

const SEARCH_TITLE_EXCLUSIONS=/^(?:инн|кпп|огрн|огрнип|окпо|ооо|оао|пао|ао|зао|ип|найдено|поиск|результаты поиска|список компаний|компании|карточка компании|реквизиты|контакты|сведения о компании|о компании|показать еще|загрузка|организации)\s*[:：.-]?\s*$/iu;

export function sabySearchDisplayName(text,inn) {
  const prefix=String(text||"").split(String(inn||""),1)[0];
  return prefix.split(/[\r\n|·]/,1)[0]
    .replace(/(?:^|\s)ИНН\s*[:：№#-]?\s*$/iu,"")
    .replace(/\s+/g," ").trim();
}
export function plausibleSabySearchName(text,inn) {
  const title=sabySearchDisplayName(text,inn);
  return title.length>=3&&title.length<=220 &&
    /[\p{L}]{3,}/u.test(title) &&
    !SEARCH_TITLE_EXCLUSIONS.test(title) &&
    !/^(?:найдено|загрузка|искать|поиск по|список|результаты|номер|показать)\b/iu.test(title);
}

/**
 * Preserve the existing strict production Stage12 search path exactly:
 * unlike the experimental fallback it keeps the original rectangle
 * collection and legacy 20-row bound. This is an intentional rollout
 * boundary until the improved browser scanner has live acceptance proof.
 */
export function scanSabyLegacyDOM({inn,branchSource}) {
  const norm=s=>String(s||"").replace(/\s+/g," ").trim();
  const exactInn=new RegExp("(^|\\D)"+inn+"(?!\\d)");
  const matchesInn=s=>exactInn.test(s);
  // During one synchronous DOM read only, reuse the exact-INN predicate.
  // For a validated digit token whitespace normalization cannot change
  // either its digits or the non-digit boundaries. Avoid normalizing
  // entire unrelated subtrees on every 450ms polling iteration.
  const digitToken=/^(?:\d{10}|\d{12})$/.test(inn);
  // Every descendant's textContent is a substring of the body's
  // textContent. No token substring means no matching descendant.
  // Never use an exact-boundary test here: adjacent text nodes could
  // alter boundaries. Keep the original scan whenever a token exists.
  const bodyText=digitToken?document.body?.textContent:null;
  if(typeof bodyText==="string"&&!bodyText.includes(inn))return [];
  const matched=new WeakMap();
  const hasInn=element=>{
    if(matched.has(element))return matched.get(element);
    const raw=String(element.textContent||"");
    const yes=digitToken?raw.includes(inn)&&matchesInn(raw):matchesInn(norm(raw));
    matched.set(element,yes);
    return yes;
  };
  const branchPattern=new RegExp(branchSource,"iu");
  // The entire scan is synchronous and read-only. Reuse layout and
  // rendered text observations ONLY inside this DOM snapshot.
  const layout=new WeakMap(),rendered=new WeakMap();
  const geometry=e=>{
    if(!layout.has(e)){
      const rect=e.getBoundingClientRect(),style=getComputedStyle(e);
      layout.set(e,{rect,visible:rect.width>0&&rect.height>0&&
        style.visibility!=="hidden"&&style.display!=="none"});
    }
    return layout.get(e);
  };
  const visible=e=>geometry(e).visible;
  const rawText=e=>{
    if(!rendered.has(e))rendered.set(e,String(e.innerText||e.textContent||""));
    return rendered.get(e);
  };
  const legal=/(?:^|\W)(?:ООО|ПАО|АО|ОАО|ЗАО|ИП)(?:\W|$)/i;
  const relevant=[];
  for(const element of document.querySelectorAll("body *")){
    // Reject nonmatching text and nested fragments before forcing layout.
    // Keep the identical name, geometry, branch and candidate rules.
    if(!hasInn(element))continue;
    if([...element.children].some(hasInn))
      continue;
    if(!visible(element))continue;
    let node=element;
    for(let depth=0;node&&depth<9;depth++,node=node.parentElement) {
      if(!visible(node))continue;
      const rect=geometry(node).rect;
      const raw=rawText(node);
      const text=norm(raw);
      if(rect.height>190||text.length>700)break;
      if(rect.width<190||rect.height<24||!matchesInn(text))continue;
      if(legal.test(text)&&text.replace(inn,"").trim().length>=5){
        if(branchPattern.test(text.split(inn,1)[0]))break;
        relevant.push({text:raw,rect:{x:rect.x,y:rect.y,
          w:rect.width,h:rect.height}});
        break;
      }
    }
  }
  return relevant.filter((x,i)=>!relevant.some((y,j)=>
    j<i&&Math.abs(x.rect.x-y.rect.x)<15&&
    Math.abs(x.rect.y-y.rect.y)<5)).slice(0,20);
}

/**
 * Standalone Playwright page.evaluate callback: references only browser
 * built-ins plus parameters, never module closures. Visible geometry is
 * evidence of which text fragments belong to the same card.
 */
export function scanSabyResultDOM({
  inn,includeInnOnly=false,includeBranches=false,branchSource,firstOnly=false
}) {
  const norm=s=>String(s||"").replace(/\s+/g," ").trim();
  const exactInn=new RegExp("(?:^|\\D)"+inn+"(?!\\d)");
  const matchesInn=s=>exactInn.test(s);
  // During one synchronous DOM read only, reuse the exact-INN predicate.
  // For a validated digit token whitespace normalization cannot change
  // either its digits or the non-digit boundaries. Avoid normalizing
  // entire unrelated subtrees on every 450ms polling iteration.
  const digitToken=/^(?:\d{10}|\d{12})$/.test(inn);
  const bodyText=digitToken?document.body?.textContent:null;
  if(typeof bodyText==="string"&&!bodyText.includes(inn))
    return {rows:[],leafHits:0,rawCapped:false};
  const matched=new WeakMap();
  const hasInn=element=>{
    if(matched.has(element))return matched.get(element);
    const raw=String(element.textContent||"");
    const yes=digitToken?raw.includes(inn)&&matchesInn(raw):matchesInn(norm(raw));
    matched.set(element,yes);
    return yes;
  };
  const branchPattern=new RegExp(branchSource,"iu");
  const eligibleFirstLine=raw=>{
    const prefix=String(raw||"").split(inn,1)[0];
    const title=prefix.split(/[\r\n|·]/,1)[0]
      .replace(/(?:^|\s)ИНН\s*[:：№#-]?\s*$/iu,"").trim();
    if(title.length<3||title.length>220||! /[\p{L}]{3,}/u.test(title))
      return false;
    if(/^(?:инн|кпп|огрн|огрнип|окпо|ооо|оао|пао|ао|зао|ип|найдено|поиск|результаты поиска|список компаний|компании|карточка компании|реквизиты|контакты|сведения о компании|о компании|показать еще|загрузка|организации)\s*[:：.-]?\s*$/iu.test(title))
      return false;
    return true;
  };
  const layout=new WeakMap(),rendered=new WeakMap();
  const geometry=el=>{
    if(!layout.has(el)){
      const rect=el.getBoundingClientRect(),style=getComputedStyle(el);
      layout.set(el,{rect,visible:rect.width>0&&rect.height>0&&
        style.visibility!=="hidden"&&style.display!=="none"});
    }
    return layout.get(el);
  };
  const visible=el=>geometry(el).visible;
  const rawText=el=>{
    if(!rendered.has(el))rendered.set(el,String(el.innerText||el.textContent||""));
    return rendered.get(el);
  };
  const legal=/(?:^|\W)(?:ООО|ПАО|АО|ОАО|ЗАО|ИП)(?:\W|$)/iu;
  const rows=[];
  let leafHits=0,rawCapped=false;
  const catalog=firstOnly?document.querySelectorAll('[data-qa="contractorMain-listBrowser__list"]'):null;
  if(firstOnly&&catalog.length!==1)return {rows:[],leafHits:0,rawCapped:false};
  const leaves=firstOnly?catalog[0].querySelectorAll("*"):document.querySelectorAll("body *");
  for(const leaf of leaves) {
    if(!hasInn(leaf))continue;
    if([...leaf.children].some(hasInn))continue;
    if(!visible(leaf))continue;
    leafHits++;
    let node=leaf;
    for(let depth=0;node&&depth<12;depth++,node=node.parentElement) {
      if(firstOnly&&(node===catalog[0]||!catalog[0].contains(node)))break;
      if(!visible(node))continue;
      const rect=geometry(node).rect;
      const raw=rawText(node);
      const text=norm(raw);
      if(rect.height>190||text.length>700)break;
      if(rect.width<190||rect.height<24||!matchesInn(text))continue;
      if(!includeInnOnly&&!legal.test(text))continue;
      // Previously "ИНН: 7725104641" could be treated as a company card
      // and stop the parent walk. Keep walking until a real name precedes
      // that INN in the SAME visible row.
      if(!eligibleFirstLine(raw))continue;
      if(!includeBranches&&branchPattern.test(raw.split(inn,1)[0]))break;
      rows.push({text:raw,rect:{x:rect.x,y:rect.y,
        w:rect.width,h:rect.height}});
      break;
    }
    if(firstOnly&&rows.length)break;
    if(rows.length>=320){rawCapped=true;break;}
  }
  return {rows,leafHits,rawCapped};
}
const normalized=s=>String(s||"").normalize("NFKC").toLocaleLowerCase("ru")
  .replace(/ё/g,"е").replace(/\s+/g," ").trim();
const intersection=(a,b,axis,dim)=>{
  const first=Number(a?.[axis]),second=Number(b?.[axis]);
  const sizeA=Number(a?.[dim]),sizeB=Number(b?.[dim]);
  if(!Number.isFinite(first)||!Number.isFinite(second)||
     !Number.isFinite(sizeA)||!Number.isFinite(sizeB)||
     sizeA<=0||sizeB<=0)return 0;
  const common=Math.max(0,
    Math.min(first+sizeA,second+sizeB)-Math.max(first,second));
  return common/Math.min(sizeA,sizeB);
};
export function overlappingSabyCard(a,b) {
  // Both rectangles must substantially overlap on BOTH axes. Two cards
  // in adjacent rows/columns must not be merged even if their names match.
  return intersection(a,b,"x","w")>=0.70 &&
    intersection(a,b,"y","h")>=0.70;
}
export function consolidateSabyResultRows(input,inn,{maxRows=120}={}) {
  const raw=Array.isArray(input)?input:
    Array.isArray(input?.rows)?input.rows:[];
  const merged=[];
  const exactInn=new RegExp("(?:^|\\D)"+String(inn||"")+"(?!\\d)");
  let rejectedFragments=0,geometryDuplicates=0;
  for(const item of raw) {
    if(!exactInn.test(String(item?.text||"")) ||
      !plausibleSabySearchName(item?.text,inn)) {
      rejectedFragments++;
      continue;
    }
    const title=normalized(sabySearchDisplayName(item.text,inn));
    const duplicate=merged.find(existing=>
      existing.canonicalTitle===title &&
      overlappingSabyCard(existing.item.rect,item.rect));
    if(duplicate) {
      geometryDuplicates++;
      // A larger fragment may contain the entire visible card. Preserve
      // clickable geometry of that same overlapping card and fuller text.
      if(String(item.text).length>String(duplicate.item.text).length)
        duplicate.item=item;
    } else {
      merged.push({item,canonicalTitle:title});
    }
  }
  const tooMany=merged.length>maxRows;
  const rows=merged.slice(0,maxRows).map(x=>x.item);
  const uniqueTitles=new Set(merged.map(x=>x.canonicalTitle)).size;
  Object.defineProperty(rows,"meta",{value:{
    rawCandidates:raw.length,
    rejectedFragments,geometryDuplicates,
    distinctCards:merged.length,uniqueTitles,
    rawCapped:input?.rawCapped===true,
    truncated:tooMany||input?.rawCapped===true
  },enumerable:false});
  return rows;
}
