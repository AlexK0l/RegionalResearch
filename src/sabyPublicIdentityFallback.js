// Optional, fail-closed Saby Stage12 identity recovery for abbreviated
// company names. Search by INN is a CANDIDATE only, never identity proof.
// No source JSON changes here; Stage12 contacts may be written only AFTER
// three concordant identities: source INN, authenticated detail INN/KPP,
// and registered name+INN/KPP on canonical first-party public profile.
import {sameRegisteredName} from "./sabyRegisteredName.js";
import {sabyCardRoute} from "./sabyCard.js";
import {compareSabyPrivateDetailUrl,summarizeSabyPrivateRouteDelta} from "./sabyPrivateDetailUrl.js";
import {sabyInn,sabyNameTokens} from "./sabyEnrichment.js";
import {auditSelectSearchResult,auditExtractRequisites,auditLegalForm} from "./sabyIdentityAudit.js";
import {verifyPublicSabyIdentity} from "./sabyPublicRegisteredIdentity.js";

const label=(line,key)=>{
  const s=String(line||"").trim();
  const re=new RegExp("^"+key+"(?:\\s*[:：№#—-]\\s*|\\s+)(\\d+)\\s*[.,;]?\\s*$","iu");
  const m=re.exec(s);
  return m?.[1]||"";
};
const boundedLines=text=>String(text||"").slice(0,150000)
  .split(/[\r\n]+/).map(s=>String(s||"").trim()).filter(Boolean);
const STOP=/^(?:О компании|Контакты|Контакты и телефоны|Владельцы|Связанные компании|Подразделения|Филиалы|Автопарк компании|Лицензии|Регистрация компании|Реквизиты)\s*$/iu;
const KPP=/^\d{9}$/;
function field(lines,start,stop,key) {
  const out=new Set();
  for(let i=start;i<stop;i++) {
    const val=label(lines[i],key);
    if(val)out.add(val);
    else if(new RegExp("^"+key+"\\s*[:：]?\\s*$","iu").test(lines[i])) {
      const next=String(lines[i+1]||"").trim().replace(/[.;,]$/u,"");
      if(/^\d+$/.test(next))out.add(next);
    }
  }
  return [...out];
}
/** INN + KPP must be explicit labels in ONE authenticated, bounded detail
 * "Реквизиты" section. A number seen in a header, news, URL or associated
 * companies is not safe. Reject multiple KPP/INNs, even if one is correct.
 */
export function extractSabyDetailRequisitePair(text,expectedInn) {
  const inn=sabyInn(expectedInn);
  if(!inn)return {reason:"invalid_inn",kpp:""};
  const lines=boundedLines(text),found=[],ambiguous=[];
  for(let i=0;i<lines.length;i++) {
    if(!/^Реквизиты\s*:?\s*$/iu.test(lines[i]))continue;
    const start=i+1;
    let stop=Math.min(lines.length,start+45);
    for(let j=start;j<stop;j++)if(STOP.test(lines[j])){stop=j;break;}
    const inns=field(lines,start,stop,"ИНН")
      .filter(x=>sabyInn(x));
    const kpps=field(lines,start,stop,"КПП")
      .filter(x=>KPP.test(x));
    if(inns.length>1||kpps.length>1){
      ambiguous.push(true);
      continue;
    }
    if(inns.length===1&&kpps.length===1)
      found.push({inn:inns[0],kpp:kpps[0]});
  }
  if(ambiguous.length)return {reason:"multiple_requisites",kpp:""};
  if(!found.length)return {reason:"no_scoped_inn_kpp",kpp:""};
  if(found.some(x=>x.inn!==inn))return {reason:"inn_conflict",kpp:""};
  const distinct=new Set(found.map(x=>x.kpp));
  if(distinct.size!==1)return {reason:"kpp_ambiguous",kpp:""};
  return {reason:"unique_requisite_pair",kpp:[...distinct][0]};
}
// Secondary private-detail evidence path based on the EXISTING audit
// requisites extractor, which captured 8 exact INN/KPP pairs in Smolensk.
// Stage12's initial parser is more conservative than that proven audit:
// it stops at "О компании" and scans only 45 lines. On responsive Saby
// pages "Реквизиты" can precede "О компании" before INN/KPP labels.
// Never use the audit alone to accept a company: corroborate it with
// independently scanned explicit labels in ONE bounded first-party block,
// then require public registered full name + exact INN/KPP + private title.
const AUDIT_SCOPE_BOUNDARY=/^(?:Реквизиты|Регистрационные данные|Контакты|Контакты и телефоны|Владельцы|Связанные компании|Связанные лица|Подразделения|Филиалы|Автопарк компании|Лицензии|Суды|Участие в торгах|Регистрация компании)\s*:?\s*$/iu;
export function recoverSabyDetailRequisitePair(text,expectedInn) {
  const strict=extractSabyDetailRequisitePair(text,expectedInn);
  if(["invalid_inn","inn_conflict","kpp_ambiguous","multiple_requisites"]
     .includes(strict.reason))return strict;
  const inn=sabyInn(expectedInn);
  const audit=auditExtractRequisites(text)
    .filter(record=>sabyInn(record?.inn)&&KPP.test(record?.kpp));
  // Even a strictly extracted pair must be rejected if the broader
  // audited detail shows another company INN/KPP. Otherwise a later
  // "Реквизиты" block could conceal a competing branch KPP.
  if(audit.some(record=>record.inn!==inn))
    return {reason:"audit_inn_conflict",kpp:""};
  const auditedKpps=[...new Set(audit.map(record=>record.kpp))];
  if(auditedKpps.length>1)
    return {reason:"audit_kpp_ambiguous",kpp:""};
  if(strict.kpp){
    if(auditedKpps.length && auditedKpps[0]!==strict.kpp)
      return {reason:"audit_kpp_ambiguous",kpp:""};
    return {...strict,basis:"strict_private_block"};
  }
  if(!audit.length)return strict;
  const lines=boundedLines(text),scoped=[];
  for(let i=0;i<lines.length;i++){
    if(!/^(?:Реквизиты|Регистрационные данные)\s*:?\s*$/iu.test(lines[i]))
      continue;
    const from=i+1,limit=Math.min(lines.length,from+55);
    let to=limit;
    // "О компании" is sometimes a subsection heading beneath the
    // requisites navigation label. It is not, by itself, an owner change.
    // Contact/related-entity headings DO end the current block.
    for(let j=from;j<limit;j++){
      if(AUDIT_SCOPE_BOUNDARY.test(lines[j])){to=j;break;}
    }
    const inns=field(lines,from,to,"ИНН").filter(x=>sabyInn(x));
    const kpps=field(lines,from,to,"КПП").filter(x=>KPP.test(x));
    if(inns.length>1||kpps.length>1)
      return {reason:"audit_section_ambiguous",kpp:""};
    if(inns.length===1&&kpps.length===1)
      scoped.push({inn:inns[0],kpp:kpps[0]});
  }
  if(!scoped.length)return strict;
  if(scoped.some(pair=>pair.inn!==inn))
    return {reason:"audit_inn_conflict",kpp:""};
  if(scoped.some(pair=>pair.kpp!==auditedKpps[0]))
    return {reason:"audit_kpp_ambiguous",kpp:""};
  return {reason:"audit_correlated_labeled_pair",
    kpp:auditedKpps[0],basis:"audited_private_label_block"};
}

/** Only allowlisted counts. It is safe to log this even on a failed
 * private tab expansion: no raw company text, legal numbers or contacts. */
export function diagnoseSabyPrivateRequisiteFields(text,expectedInn) {
  const lines=boundedLines(text);
  const observed=auditExtractRequisites(text);
  const expected=sabyInn(expectedInn);
  const isLabel=key=>new RegExp("^"+key+"(?=$|[\\s:：№#—-])","iu");
  return {
    requisites_headings:Math.min(100,lines.filter(x=>
      /^(?:Реквизиты|Регистрационные данные)\s*:?\s*$/iu.test(x)).length),
    labelled_inn_lines:Math.min(100,lines.filter(x=>isLabel("ИНН").test(x)).length),
    labelled_kpp_lines:Math.min(100,lines.filter(x=>isLabel("КПП").test(x)).length),
    audited_pairs:Math.min(100,observed.filter(r=>r.inn&&r.kpp).length),
    audited_exact_pairs:Math.min(100,observed.filter(r=>
      r.inn===expected&&r.kpp).length)
  };
}

// JS \b recognises ASCII word characters, NOT Cyrillic letters. A former
// \bфилиал\b search silently failed to identify real Russian branch rows.
// Use Unicode-letter boundaries on first-party display text instead. Neither
// branch filtering nor row count is legal-company proof by itself.
export const SABY_BRANCH_MARKER_SOURCE=String.raw`(?:^|[^\p{L}])(?:филиал(?:а|ы|ов|е|у)?|подразделени(?:е|я|й|и|ю|ем)|представительств(?:о|а)|обособленн(?:ое|ого|ые)\s+подразделени(?:е|я|й|я))(?=$|[^\p{L}])`;
const branchMarker=new RegExp(SABY_BRANCH_MARKER_SOURCE,"iu");
export function isSabyBranchResult(text,inn) {
  const actualInn=sabyInn(inn);
  const display=String(text||"");
  if(!actualInn || !new RegExp("(?:^|\\D)"+actualInn+"(?!\\d)").test(display))
    return false;
  const before=display.split(actualInn,1)[0].slice(0,400);
  return branchMarker.test(before);
}
/**
 * A Saby search for one INN can show the whole company group: the parent
 * firm, branches with the parent's INN, and RELATED firms with their own
 * distinct 10/12-digit INNs. The source INN may occur in the latter as
 * a link to the parent and MUST NOT be treated as the row's legal INN.
 * This extracts only whole-number registry-like identifiers. It is a
 * conservative search-row exclusion, never registration proof.
 */
export function sabySearchRowInnEvidence(text,expectedInn) {
  const expected=sabyInn(expectedInn);
  const all=[...new Set(String(text||"")
    .match(/(?<!\d)(?:\d{12}|\d{10})(?!\d)/gu)||[])];
  const hasExpected=Boolean(expected)&&all.includes(expected);
  const foreign=all.filter(value=>value!==expected);
  return {
    hasExpected,
    foreignInnCount:foreign.length,
    // A candidate carrying even ONE other INN needs independent review.
    // An OGRN has 13 or 15 digits and is not mistaken for an INN.
    exclusiveExpected:hasExpected&&foreign.length===0
  };
}
export function selectSabyInnCandidate(rows,inn,expectedName) {
  const all=Array.isArray(rows)?rows:[];
  const meta=all.meta||{};
  const actualInn=sabyInn(inn);
  const candidates=all.map(row=>({
    row,
    evidence:sabySearchRowInnEvidence(row?.text,actualInn)
  }));
  const notExact=candidates.filter(x=>!x.evidence.hasExpected).length;
  const foreignInnRows=candidates.filter(x=>
    x.evidence.hasExpected && x.evidence.foreignInnCount>0).length;
  const strictlyOneInn=candidates.filter(x=>x.evidence.exclusiveExpected);
  const branchRows=strictlyOneInn.filter(x=>
    isSabyBranchResult(x.row?.text,actualInn));
  const main=strictlyOneInn.filter(x=>
    !isSabyBranchResult(x.row?.text,actualInn)).map(x=>x.row);
  const summary={
    rawCandidates:meta.rawCandidates??all.length,
    geometryDuplicates:meta.geometryDuplicates??0,
    rejectedFragments:meta.rejectedFragments??0,
    uniqueTitles:meta.uniqueTitles??new Set(all.map(row=>
      String(row?.text||"").split(String(inn),1)[0].trim())).size,
    rawCapped:meta.rawCapped===true,
    observed:all.length,
    branches:branchRows.length,
    foreignInnRows,
    notExact,
    primaryCandidates:main.length
  };
  // Fail closed on genuinely truncated evidence even if a plausible main
  // candidate was seen: unseen later cards could be competing entities.
  if(meta.truncated===true || meta.rawCapped===true ||
     (!all.meta && all.length>=20))
    return {row:null,reason:"result_window_full",count:main.length,...summary};
  // Apply the existing 20-row ambiguity cap to candidate HEAD OFFICES,
  // not to all related-company and branch rows returned by Saby.
  if(main.length>=20)
    return {row:null,reason:"primary_window_full",count:main.length,...summary};
  const result=auditSelectSearchResult(main,actualInn,expectedName);
  return {
    row:result.row||null,
    reason:!main.length&&all.length?(
      branchRows.length>0 && foreignInnRows===0 && notExact===0?
        "branch_only":"no_unambiguous_head"
    ):
      result.row&&(branchRows.length>0||foreignInnRows>0)?
        (foreignInnRows>0?"unique_primary_after_exclusions":
          "unique_primary_excluding_branches"):
        result.kind,
    count:result.count,
    ...summary
  };
}
// If the public Saby profile redirects away from its exact canonical
// URL, never trust the redirected page. A different, independent proof
// can instead bind the private card's own complete requisites to one
// registered full/short-name record. No abbreviation heuristic, no
// source-INN-only identity, and no inferred OGRN from an external search.
export function extractSabyPrivateRegistryTriplet(text,expectedInn,expectedKpp){
  const inn=sabyInn(expectedInn),kpp=String(expectedKpp||"");
  if(inn.length!==10||!KPP.test(kpp))return null;
  const lines=boundedLines(text),found=[];
  for(let i=0;i<lines.length;i++){
    if(!/^(?:Реквизиты|Регистрационные данные)\s*:?\s*$/iu.test(lines[i]))continue;
    let end=Math.min(lines.length,i+56);
    for(let j=i+1;j<end;j++){
      if(AUDIT_SCOPE_BOUNDARY.test(lines[j])){end=j;break;}
    }
    const a=field(lines,i+1,end,"ИНН"),b=field(lines,i+1,end,"КПП"),
      o=field(lines,i+1,end,"ОГРН");
    // All labelled identifiers, including malformed ones, count toward
    // ambiguity. A competing partial requisites panel cannot be ignored.
    if(a.length>1||b.length>1||o.length>1||
       a.length&&a[0]!==inn||b.length&&b[0]!==kpp)return null;
    if(a.length===1&&b.length===1&&o.length===1){
      if(!/^[1-5]\d{12}$/.test(o[0]))return null;
      found.push({inn,kpp,ogrn:o[0]});
    }
  }
  const unique=[...new Map(found.map(x=>[JSON.stringify(x),x])).values()];
  return unique.length===1?unique[0]:null;
}
export function scanSabyPrivateRegistryOwner({inn,includeDocument=false}={}){
  const roots=[...document.querySelectorAll('[data-qa="contractorCard-dialog-Stack"]')];
  if(roots.length!==1||!roots[0].isConnected)return null;
  const root=roots[0],clean=x=>String(x||"").replace(/\s+/gu," ").trim();
  const visible=e=>{
    if(!e?.isConnected)return false;
    const r=e.getBoundingClientRect(),s=getComputedStyle(e);
    return r.width>0&&r.height>0&&s.display!=="none"&&
      !["hidden","collapse"].includes(s.visibility)&&s.opacity!=="0";
  };
  const one=(scope,selector)=>{
    const a=[...scope.querySelectorAll(selector)].filter(visible);
    return a.length===1?a[0]:null;
  };
  const row=one(root,'[data-qa="ContractorCard-About-ИНН"]');
  if(!row)return null;
  const label=one(row,'.contractor-Dialog_About-publicINN_label'),
    value=one(row,'.contractor-Dialog_INNKPP-pointer');
  if(!label||!value||clean(label.textContent)!=="ИНН"||clean(value.textContent)!==inn)return null;
  const names=[...root.querySelectorAll('[data-qa="headersNew-Content"] h1')].filter(visible);
  if(names.length<1||names.length>4)return null;
  const title=clean(names[0].innerText);
  if(title.length<3||title.length>180||names.some(n=>
    clean(n.innerText)!==title||clean(n.getAttribute("title"))&&clean(n.getAttribute("title"))!==title))return null;
  const text=String(root.innerText||"");
  if(!text||text.length>150000)return null;
  // The compact About widget has no "Реквизиты" heading. Capture the
  // two labelled siblings and the title in this SAME synchronous read.
  // Never search shareholders, affiliates, a modal or another widget.
  let about=null;
  if(/^\d{10}$/.test(inn)){
    const kpps=[...root.querySelectorAll('[data-qa="ContractorCard-About-КПП"]')].filter(visible);
    if(kpps.length){
      const k=kpps[0],widget=row.closest(".contractor-Dialog_About");
      if(kpps.length!==1||!widget||!root.contains(widget)||row.parentElement!==k.parentElement||
         k.closest(".contractor-Dialog_About")!==widget||
         !visible(widget)||row.closest(".contractor-Persons"))return null;
      const kl=one(k,'.contractor-Dialog_About-publicINN_label'),
        kv=one(k,'.contractor-Dialog_INNKPP-pointer');
      if(!kl||!kv||clean(kl.textContent)!=="КПП"||!/^\d{9}$/.test(clean(kv.textContent)))return null;
      about={inn,kpp:clean(kv.textContent)};
    }
  }
  // Saby embeds other companies' closed statuses in the Persons widget.
  // Discount them ONLY when every visible occurrence is accounted for
  // by a different, explicitly scoped Persons state node.
  let relatedOnly=false;
  if(about&&/Деятельность\s+прекращена/iu.test(text)){
    const count=x=>(String(x||"").match(/Деятельность\s+прекращена/giu)||[]).length;
    const related=[...root.querySelectorAll(".contractor-Persons .contractor-Persons__State")]
      .filter(el=>visible(el)&&!el.closest(".contractor-Dialog_About")&&!el.children.length&&
        /^Деятельность прекращена(?: с \d{2}\.\d{2}\.\d{2,4})?$/iu.test(clean(el.innerText)));
    relatedOnly=related.length>0&&related.length===count(text)&&related.length===count(root.textContent);
  }
  // The Owners grid repeats "ИНН" as a column heading. Prove its
  // location on this very card. No person, row or cell value is read.
  let ownersInnColumn=false;
  if((text.match(/(?:^|[\r\n])\s*ИНН(?=$|[\s:：])/giu)||[]).length>1){
    const widget=one(root,'[data-qa="ContractorCard_Persons-OwnersBlock"]');
    const head=widget&&widget.closest(".contractor-Persons")&&
      !widget.closest(".contractor-Dialog_About")&&one(widget,'[data-qa="header"]');
    const caption=head&&one(head,'[data-qa="ContractorCard_Persons-View"]');
    const line=caption&&caption.closest(".contractor-Persons__line");
    if(line&&head.contains(line)&&visible(line)&&clean(caption.innerText)==="Владельцы"&&
       clean(line.innerText)==="Владельцы История изменений ИНН"){
      const label=[...line.children].filter(x=>visible(x)&&!x.children.length&&clean(x.innerText)==="ИНН");
      ownersInnColumn=label.length===1&&clean(label[0].textContent)==="ИНН"&&
        /^Владельцы История изменений ИНН Сумма(?:,|\s|$)/u.test(clean(head.innerText));
    }
  }
  return {title,text,...(about?{about,relatedOnly}:{}),...(ownersInnColumn?{ownersInnColumn}:{}),
    ...(includeDocument?{documentStamp:performance.timeOrigin}:{})};
}

// Never override conflicting requisite sections with the compact widget.
// Text-only callers cannot manufacture the new DOM evidence.
export function privateSabyOwnerPair(snapshot,inn){
  const pair=recoverSabyDetailRequisitePair(snapshot?.text,inn),a=snapshot?.about;
  if(!a)return pair;
  if(!/^\d{10}$/.test(inn)||a.inn!==inn||!/^\d{9}$/.test(a.kpp)||
     pair.kpp&&pair.kpp!==a.kpp)return {reason:"about_scope_conflict",kpp:""};
  if(pair.kpp||pair.reason!=="no_scoped_inn_kpp")return pair;
  const lines=boundedLines(snapshot.text);
  // A partial, invalid or competing registration section stays a veto.
  if(!lines.length||lines.some(s=>/^(?:Реквизиты|Регистрационные данные|ОГРН|Полное (?:название|наименование)|(?:Краткое|Сокращ[её]нное) (?:название|наименование))(?=$|[\s:：])/iu.test(s)))
    return {reason:"about_scope_conflict",kpp:""};
  const labels=lines.filter(x=>/^КПП(?=$|[\s:：])/iu.test(x));
  const values=field(lines,0,lines.length,"КПП");
  if(labels.length!==1||values.length!==1||values[0]!==a.kpp||
      !field(lines,0,lines.length,"ИНН").includes(inn))return {reason:"about_scope_conflict",kpp:""};
  return {reason:"unique_about_pair",basis:"scoped_about_siblings",kpp:a.kpp};
}
// Compatibility only. The first-party scoped verifier is in sabyReportNameCheck.
export async function verifySabyPrivateRegistryAlias(){
  return {ok:false,reason:"private_registry_disabled",attempted:false};
}

export function acceptSabyPublicIdentityFallback({
  expectedInn,expectedName,privateRoute,cardAssessment,
  privateText,privateHeadings,publicResult,selectedSearchTitle=""
}) {
  const reject=(reason)=>({ok:false,reason,
    identity:null});
  const inn=sabyInn(expectedInn);
  if(!inn||!sabyNameTokens(expectedName).length)return reject("invalid_identity");
  if(sabyCardRoute(privateRoute)!=="detail")return reject("not_detail_page");
  if(cardAssessment?.reason!=="legal_name_not_verified" ||
     cardAssessment?.detail?.hasScopedInn!==true)
    return reject("private_inn_not_scoped");
  const pair=recoverSabyDetailRequisitePair(privateText,inn);
  if(!pair.kpp)return reject(pair.reason);
  if(!publicResult)return reject("public_verification_not_available");
  if(publicResult.status!=="verified" ||
     publicResult.official_inn!==inn ||
     publicResult.official_kpp!==pair.kpp ||
     !publicResult.official_name)
    return reject("public_identity_unverified");
  // A public registered name can prove the source company, while public
  // short title identifies how Saby displays the same registered entity.
  // The private detail heading MUST be independently tied to one of them.
  const titles=(Array.isArray(privateHeadings)?privateHeadings:[])
    .map(x=>String(x||"").trim()).filter(Boolean).slice(0,18);
  // The current authenticated heading must still identify the clicked
  // search company; a related-company page is not sufficient.
  if(selectedSearchTitle && !titles.some(x=>
      sameRegisteredName(x,selectedSearchTitle)))
    return reject("selected_private_heading_disconnected");
  const publicName=String(publicResult.public_short_name||"");
  const registered=String(publicResult.official_name||"");
  if(publicResult.match_type==="independent_registry_full_short_bridge")
    return reject("public_identity_unverified");
  if(new Set([expectedName,registered,publicName,selectedSearchTitle].map(auditLegalForm).filter(Boolean)).size>1)
    return reject("public_identity_unverified");
  const privateName=titles.find(x=>(publicName&&sameRegisteredName(x,publicName))||
    sameRegisteredName(x,registered));
  if(!privateName)return reject("private_public_name_disconnected");
  return {
    ok:true,reason:"registered_alias_verified",
    identity:{
      inn,name:expectedName,verified:true,
      registered_name:registered,
      public_title:publicName,
      kpp:pair.kpp,
      verification:"registered_public_requisites",
      ...(publicResult.reason==="exact_registered_name_and_inn_kpp"&&publicResult.match_type==="registered_full_name"?
        {public_match:"registered_full_name",...(publicResult.official_ogrn?{public_ogrn:publicResult.official_ogrn}:{})}:{}),
      private_pair_basis:pair.basis||""
    }
  };
}
// Keep only enum-like verifier outcomes. Never copy a public response,
// title, URL, INN/KPP, or unrestricted diagnostic object into the log.
const safePublicReason=v=>typeof v==="string"&&/^[a-z_]{1,64}$/.test(v)?v:"unknown";
export function safeSabyAliasDiagnostic(outcome) {
  return {
    reason:String(outcome?.reason||"unknown").slice(0,64),
    accepted:outcome?.ok===true,
    ...(outcome?.private_registry?{private_registry:{reason:safePublicReason(outcome.private_registry.reason),
      attempted:outcome.private_registry.attempted===true,verified:outcome.private_registry.ok===true}}:{}),
    ...(outcome?.public_verification?{public_verification:{
      reason:safePublicReason(outcome.public_verification.reason),
      independent_attempted:outcome.public_verification.independent_attempted===true,
      independent_verified:outcome.public_verification.independent_verified===true,
      independent_reason:safePublicReason(outcome.public_verification.independent_reason)
    }}:{}),
    private_pair_basis:outcome?.ok===true?
      String(outcome?.identity?.private_pair_basis||""): "",
    ...(outcome?.private_diagnostic?{
      private_diagnostic:outcome.private_diagnostic,
      requisites_tab_opened:outcome.requisites_tab_opened===true,
      hydration_polls:Number(outcome.hydration_polls||0),
      pair_stability_confirmed:outcome.pair_stability_confirmed===true,
      ui_route_updated:outcome.ui_route_updated===true,
      ...(outcome.reason==="private_route_changed"?
        {route_change_reason:String(outcome.route_change_reason||"unknown")
          .slice(0,52),
         route_delta:outcome.route_delta&&
           outcome.route_delta.status==="observed"?{
           status:"observed",
           non_ui_added:Number(outcome.route_delta.non_ui_added||0),
           non_ui_removed:Number(outcome.route_delta.non_ui_removed||0),
           non_ui_values_changed:Number(outcome.route_delta.non_ui_values_changed||0),
           ui_values_changed:Number(outcome.route_delta.ui_values_changed||0)
         }:{status:"not_comparable"}}:{})
    }:{})
  };
}
/**
 * Private Saby SPA may show the company summary before mounting requisites.
 * One bounded click on a VISIBLE exact-tab/button/link is allowed only
 * when exact labelled private INN/KPP are not yet available. The click
 * stays within the same Saby detail route. No company navigation/search
 * retry and no contact data/credentials are persisted.
 */
async function openSabyDetailRequisitesTab(page) {
  if(typeof page?.getByRole!=="function")return false;
  if(sabyCardRoute(page.url?.())!=="detail")return false;
  for(const role of ["tab","button","link"]) {
    let locator;
    try { locator=page.getByRole(role,{name:"Реквизиты",exact:true}); }
    catch {continue;}
    const n=Math.min(4,await locator.count().catch(()=>0));
    for(let i=0;i<n;i++){
      const tab=locator.nth(i);
      if(!await tab.isVisible().catch(()=>false))continue;
      try {
        await tab.click({timeout:2500});
        if(sabyCardRoute(page.url())!=="detail")return false;
        await page.waitForTimeout?.(750);
        return true;
      } catch { /* The first-party tab may be mounted but unclickable. */ }
    }
  }
  return false;
}
async function captureSabyPrivateIdentitySnapshot(page) {
  return page.evaluate(()=>{
    const visible=e=>{
      const r=e.getBoundingClientRect(),s=getComputedStyle(e);
      return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none";
    };
    const headings=[...document.querySelectorAll(
      'h1,h2,[role="heading"],[class*="companyName" i],' +
      '[class*="company-name" i]'
    )].filter(visible).slice(0,70).map(x=>
      String(x.innerText||"").replace(/\s+/g," ").trim())
      .filter(x=>x.length>=3&&x.length<=200).slice(0,18);
    return {text:String(document.body?.innerText||"").slice(0,150000),
      headings};
  });
}
export async function verifySabyPublicNameFallback(page,inn,name,
  cardAssessment,{
    verifyPublic=verifyPublicSabyIdentity,
    selectedSearchTitle="",
    maxHydrationPolls=17,
    hydrationIntervalMs=950
  }={}) {
  const route=typeof page?.url==="function"?page.url():"";
  if(sabyCardRoute(route)!=="detail" ||
     cardAssessment?.reason!=="legal_name_not_verified" ||
     cardAssessment?.detail?.hasScopedInn!==true)
    return {ok:false,reason:"private_inn_not_scoped"};
  let snapshot,pair,requisitesTabOpened=false,hydrationPolls=0;
  let pairStabilityConfirmed=false;
  let uiRouteUpdated=false,routeChangeReason="";
  let routeDelta={status:"not_comparable"};
  const stillSameDetail=()=>{
    const continuity=compareSabyPrivateDetailUrl(route,page.url?.());
    if(continuity.ok){
      if(continuity.reason==="ui_navigation_only")uiRouteUpdated=true;
      return true;
    }
    routeChangeReason=continuity.reason;
    routeDelta=summarizeSabyPrivateRouteDelta(route,page.url?.());
    return false;
  };
  const record=(reason)=>({
    ok:false,reason,
    private_diagnostic:diagnoseSabyPrivateRequisiteFields(
      snapshot?.text||"",inn),
    requisites_tab_opened:requisitesTabOpened,
    hydration_polls:hydrationPolls,
    pair_stability_confirmed:pairStabilityConfirmed,
    ui_route_updated:uiRouteUpdated,
    route_change_reason:reason==="private_route_changed"?
      routeChangeReason:"",
    ...(reason==="private_route_changed"?{route_delta:routeDelta}:{})
  });
  try {
    snapshot=await captureSabyPrivateIdentitySnapshot(page);
    pair=recoverSabyDetailRequisitePair(snapshot?.text,inn);
    if(!pair.kpp && pair.reason==="no_scoped_inn_kpp" &&
       await openSabyDetailRequisitesTab(page)){
      requisitesTabOpened=true;
      const expanded=await captureSabyPrivateIdentitySnapshot(page);
      const expandedPair=recoverSabyDetailRequisitePair(expanded?.text,inn);
      if(expandedPair.kpp || expandedPair.reason!=="no_scoped_inn_kpp"){
        // Only the currently visible private company headings are valid.
        // Never combine stale names from a previous SPA render with
        // another company's newly visible INN/KPP values.
        snapshot=expanded;
        pair=expandedPair;
      }
    }
    // Saby's SPA can mount the selected company's true requisites much
    // later than its heading and linked-group INN list. The old one-shot
    // read occurred at ~3 s; in the live v6 trace the KPP and requisites
    // appeared only in a later observation. Poll ONLY the same detail.
    if(!pair.kpp && pair.reason==="no_scoped_inn_kpp" &&
       typeof page.waitForTimeout==="function"){
      const polls=Math.min(18,Math.max(0,Number(maxHydrationPolls)||0));
      const interval=Math.min(1800,Math.max(100,
        Number(hydrationIntervalMs)||950));
      for(let i=0;i<polls && !pair.kpp;i++){
        await page.waitForTimeout(interval);
        hydrationPolls++;
        if(!stillSameDetail())return record("private_route_changed");
        const updated=await captureSabyPrivateIdentitySnapshot(page);
        if(!stillSameDetail())return record("private_route_changed");
        snapshot=updated;
        pair=recoverSabyDetailRequisitePair(snapshot?.text,inn);
        if(pair.kpp){
          // Validate stability of the SAME scoped INN/KPP pair in a
          // second snapshot, not a transient related-company rendering.
          await page.waitForTimeout(550);
          if(!stillSameDetail())return record("private_route_changed");
          const confirmed=await captureSabyPrivateIdentitySnapshot(page);
          const second=recoverSabyDetailRequisitePair(confirmed?.text,inn);
          snapshot=confirmed;
          if(!second.kpp || second.kpp!==pair.kpp)
            return record("private_kpp_not_stable");
          pair=second;
          pairStabilityConfirmed=true;
          break;
        }
        if(pair.reason!=="no_scoped_inn_kpp")break;
        // A real requisites tab may appear after the first few render
        // passes. Never click more than ONE such first-party control.
        if(i===7 && !requisitesTabOpened &&
           await openSabyDetailRequisitesTab(page)){
          requisitesTabOpened=true;
          if(!stillSameDetail())return record("private_route_changed");
          snapshot=await captureSabyPrivateIdentitySnapshot(page);
          pair=recoverSabyDetailRequisitePair(snapshot?.text,inn);
          if(pair.kpp)break;
          if(pair.reason!=="no_scoped_inn_kpp")break;
        }
      }
    }
  } catch {
    return record("private_dom_unavailable");
  }
  if(!stillSameDetail())
    return record("private_route_changed");
  // If a requisites tab appeared DURING polling, its first value must
  // also survive an independent fresh snapshot before verification.
  if(hydrationPolls>0 && pair.kpp && !pairStabilityConfirmed){
    try{
      await page.waitForTimeout(550);
      if(!stillSameDetail())return record("private_route_changed");
      const stable=await captureSabyPrivateIdentitySnapshot(page);
      const second=recoverSabyDetailRequisitePair(stable?.text,inn);
      snapshot=stable;
      if(!second.kpp || second.kpp!==pair.kpp)
        return record("private_kpp_not_stable");
      pair=second;
      pairStabilityConfirmed=true;
    }catch{return record("private_dom_unavailable");}
  }
  const privateDiagnostic=diagnoseSabyPrivateRequisiteFields(
    snapshot?.text,inn);
  if(!pair.kpp)return record(pair.reason);
  // Do not associate a registered public company with a stale or
  // unrelated private title simply because both show the searched INN.
  if(selectedSearchTitle &&
     !(snapshot.headings||[]).some(title=>
       sameRegisteredName(title,selectedSearchTitle)))
    return record("selected_private_heading_disconnected");
  const publicResult=await verifyPublic(page,inn,pair.kpp,name);
  if(!stillSameDetail())return record("private_route_changed");
  const result=acceptSabyPublicIdentityFallback({
    expectedInn:inn,expectedName:name,privateRoute:route,
    cardAssessment,privateText:snapshot.text,
    privateHeadings:snapshot.headings,publicResult,
    selectedSearchTitle
  });
  return {...result,private_diagnostic:privateDiagnostic,
    public_verification:{
      reason:safePublicReason(publicResult?.reason),
      independent_attempted:publicResult?.diagnostic?.independent_bridge_attempted===true,
      independent_verified:publicResult?.diagnostic?.independent_bridge_verified===true,
      independent_reason:safePublicReason(publicResult?.diagnostic?.independent_bridge_reason)
    },
    requisites_tab_opened:requisitesTabOpened,
    hydration_polls:hydrationPolls,
    pair_stability_confirmed:pairStabilityConfirmed,
    ui_route_updated:uiRouteUpdated};
}
