import {channel} from "node:diagnostics_channel";
const trace=channel("regionalresearch.saby.test");
// No external registries. A card, catalog record and report must belong
// to the same Saby legal entity. Never infer a pair from the filename.
import {createHash} from "node:crypto";
import {normalizedOgrn,mergedNumberedLegalNameConflict,numberedLegalNameConflict} from "./legalIdentity.js";
import {verifiedInnChecksum} from "./sabyMissingInnRecovery.js";
import {sameSabyExplicitLegalForm,sabyAnchoredHeadNames} from "./sabyOfficialHeadMatch.js";
import {sabyNameTokens} from "./sabyEnrichment.js";
import {sameRegisteredName} from "./sabyRegisteredName.js";
import {normalizedSabyNativeNames} from "./sabyNativeRegisteredNames.js";
import {scanSabyPrivateRegistryOwner,privateSabyOwnerPair,
  extractSabyPrivateRegistryTriplet} from "./sabyPublicIdentityFallback.js";
import {verifyPublicSabyIdentity} from "./sabyPublicRegisteredIdentity.js";
import {eligibleRegistrationHint} from "./sabyRegistrationHint.js";
import {takeSabyRejectedLabels} from "./sabyExportWorkbook.js";
import {safeSabyNavigationUrl} from "./sabyVisitPolicy.js";

const invalid=s=>typeof s!=="string"||!s.trim()||s.length>300||
  /[\/;\r\n]|филиал|представительств|подразделени|обособленн/iu.test(s);
const reject=reason=>({ok:false,reason});
const mismatch="SABY_EXPORT_IDENTITY_MISMATCH_FULL_SHORT_NAME";
const digest=b=>createHash("sha256").update(b).digest("hex");
const header=/^(?:Реквизиты|Регистрационные данные)\s*:?$/iu;
const boundary=/^(?:О компании|Контакты.*|Владельцы.*|Связанные .*|Подразделения|Филиалы.*|Автопарк компании|Лицензии|Суды|Участие в торгах|Регистрация компании|Учредители|Руководители|История.*|Прежние.*)\s*:?$/iu;

// All fields come from ONE bounded labelled block in the visible own
// contractor root. Never zip headings from adjacent panels together.
function readBlock(snapshot,inn,kpp,observe,submittedPair=false){
  const miss=(reason,pair)=>{observe(reason,pair);return null;};
  const {text,relatedOnly}=snapshot;
  if(!text||text.length>150000||/Головная компания/iu.test(text)||
     !relatedOnly&&/Деятельность\s+прекращена/iu.test(text))return miss(!text?"empty_card":text.length>150000?"oversize_card":
       /Головная компания/iu.test(text)?"head_company_tab":"inactive_card");
  const pair=privateSabyOwnerPair(snapshot,inn);
  if(pair.kpp===kpp&&pair.basis==="scoped_about_siblings")
    return {ogrn:null,full:null,short:null,compact:true};
  if(pair.kpp!==kpp||!["strict_private_block","audited_private_label_block"].includes(pair.basis))
    return miss(!pair.kpp?"missing_scoped_pair":pair.kpp!==kpp?"private_kpp_mismatch":"unsupported_private_pair",pair.reason);
  const lines=text.split(/[\r\n]+/u).map(x=>x.trim()).filter(Boolean);
  const starts=lines.flatMap((x,i)=>header.test(x)?[i]:[]);
  // The navigation rail may repeat the section title. Only entirely
  // empty menu headings may be skipped. A partial competing block is
  // still a veto, even if a later record appears to be complete.
  let fields=null;
  for(const start of starts){
    const block={};
    for(let i=start+1;i<Math.min(lines.length,start+46);i++){
      if(header.test(lines[i]))break;
      if(/^О компании\s*:?$/iu.test(lines[i])&&i===start+1)continue;
      if(boundary.test(lines[i]))break;
      const m=/^(ИНН|КПП|ОГРН|Полное (?:название|наименование)|(?:Краткое|Сокращенное|Сокращённое) (?:название|наименование))(?=$|[\s:：])[\s:：]*(.*)$/iu.exec(lines[i]);
      if(!m)continue;
      const key=/^полное/iu.test(m[1])?"full":m[1].includes(" ")?"short":m[1].toUpperCase();
      if(Object.hasOwn(block,key))return miss("duplicate_label");
      const value=m[2]||lines[i+1];
      if(!value||boundary.test(value)||header.test(value)||!m[2]&&i===start+45)return miss("missing_label_value");
      block[key]=value;
    }
    if(!Object.keys(block).length)continue;
    if(fields)return miss("multiple_requisite_blocks");
    fields=block;
  }
  if(!fields){
    // A navigation item called "Реквизиты" can precede the About widget.
    // The pair reader can then report a textual pair even though there
    // is no labelled registration block. Never read names across that
    // boundary. Use only a DOM-bound pair from the same owner widget,
    // the same public Saby verification and two fresh private rechecks.
    // After submission a verified, time-bound card supplement and a
    // validated XLSX provide two additional observations of this exact
    // owner. With a missing widget, require ONE unambiguous text pair,
    // a stable card, and BOTH independent public Saby labels plus OGRN.
    // No such path is available when deciding whether to order a file.
    if(!snapshot.about&&!submittedPair)return miss("no_requisite_block",pair.reason);
    if(snapshot.about&&(snapshot.about.inn!==inn||snapshot.about.kpp!==kpp))return miss("about_pair_mismatch");
    if(starts.length!==1)return miss("ambiguous_requisite_headings");
    if(/ОГРН|(?:полное|краткое|сокращ[её]нное|юридическое)\s+(?:название|наименование)|наименование\s+организации/iu.test(text)||
       lines.some(x=>/^(?:Название|Наименование)(?=$|[\s:：])/iu.test(x)))
      return miss("unbound_registration_fields");
    // The Persons grid on the same card has its own "ИНН" column.
    // Disregard a single non-value heading only when both the scoped
    // DOM and this text snapshot place it between the two known titles.
    let ownersColumn=false;
    const single=(key,expected)=>{
      const labels=lines.flatMap((line,i)=>new RegExp("^"+key+"(?![А-ЯЁа-яё])","iu").test(line)?[i]:[]);
      if(key==="ИНН"&&snapshot.ownersInnColumn===true&&labels.length===2){
        const index=labels.findIndex(i=>lines[i]==="ИНН"&&
          (lines[i-1]==="Владельцы История изменений"||
           lines[i-2]==="Владельцы"&&lines[i-1]==="История изменений")&&
          /^Сумма(?:\s*,\s*₽)?$/u.test(lines[i+1]));
        if(index!==-1){labels.splice(index,1);ownersColumn=true;}
      }
      if(labels.length!==1)return false;
      const i=labels[0],value=lines[i].slice(key.length).replace(/^\s*[:：]?\s*/u,"");
      return (value||lines[i+1])===expected;
    };
    const innMatches=single("ИНН",inn),kppMatches=single("КПП",kpp);
    if(!innMatches||!kppMatches){
      if(trace.hasSubscribers)trace.publish({event:"about_label_check",inn,inn_matches:innMatches,
        kpp_matches:kppMatches,owners_column:ownersColumn,about_present:!!snapshot.about,
        inn_label_count:lines.filter(x=>/^ИНН(?![А-ЯЁа-яё])/iu.test(x)).length,
        kpp_label_count:lines.filter(x=>/^КПП(?![А-ЯЁа-яё])/iu.test(x)).length});
      return miss("ambiguous_about_labels");
    }
    return {ogrn:null,full:null,short:null,compact:true,menu_pair:pair.basis,
      ...(ownersColumn?{ownersColumn}:{}),
      ...(!snapshot.about?{receipt_text_pair:true}:{})};
  }
  if(fields.ИНН!==inn||fields.КПП!==kpp)return miss("private_pair_mismatch");
  if(/ОГРН/iu.test(text)&&((text.match(/ОГРН/giu)||[]).length!==1||
    !/^[1-5]\d{12}$/.test(fields.ОГРН)||normalizedOgrn(fields.ОГРН)!==fields.ОГРН||
    extractSabyPrivateRegistryTriplet(text,inn,kpp)?.ogrn!==fields.ОГРН))return miss("ogrn_ambiguous_or_invalid");
  return {ogrn:fields.ОГРН||null,full:fields.full||null,short:fields.short||null};
}

// Isolate the header predicate on ONE captured card. This is diagnostic
// only: return no identifiers, title, alias, or proof usable for a Save.
export function compareSabyOwnerColumn(snapshot,inn,kpp){
  const reason=x=>{
    let failure="unknown";
    return readBlock(x,inn,kpp,r=>{failure=r;})?"scoped_block":failure;
  };
  const before=reason({...snapshot,ownersInnColumn:false});
  const after=snapshot.ownersInnColumn===true?reason(snapshot):before;
  return {before,after,header_explains_ambiguity:before==="ambiguous_about_labels"&&after==="scoped_block"};
}

function conflict(row,inn,kpp,ogrn){
  const e=row.__evidence||{};
  return e.legal_identity_conflicts?.length||mergedNumberedLegalNameConflict(row)||
    [e.saby,e.saby_navigation_hint,e.saby_registry_bulk,e.identity_verification,
      {inn:row["ИНН"],kpp:row["КПП"],ogrn:row["ОГРН"]}].some(x=>
      x?.inn&&x.inn!==inn||x?.kpp&&x.kpp!==kpp||x?.ogrn&&ogrn&&x.ogrn!==ogrn);
}

// Shared by the live reader and the offline review of hash-bound
// originals. A title alone never establishes an expansion of an acronym.
export function checkSabyProfilePair({record,full,short,inn,kpp,ogrn,row,sheet}){
  if(record?.status!=="verified")return reject("public_not_verified");
  if([full,short].some(invalid)||!sameSabyExplicitLegalForm(full,short)||
    numberedLegalNameConflict(full,short))return reject("label_conflict");
  const reg=record.official_ogrn;
  if(record.official_inn!==inn)return reject("public_inn_mismatch");
  if(record.official_kpp!==kpp)return reject("public_kpp_mismatch");
  if(!/^[1-5]\d{12}$/.test(reg)||normalizedOgrn(reg)!==reg)return reject("public_ogrn_invalid");
  if(ogrn&&reg!==ogrn)return reject("public_ogrn_mismatch");
  if(sheet?.ogrn&&reg!==sheet.ogrn)return reject("public_report_ogrn_mismatch");
  if(conflict(row,inn,kpp,reg))return reject("public_input_conflict");
  if([record.official_name,record.public_short_name].some(invalid))return reject("public_invalid_label");
  if(!sameRegisteredName(record.official_name,full))return reject("public_full_differs");
  if(!sameRegisteredName(record.public_short_name,short))return reject("public_short_differs");
  if(!sameSabyExplicitLegalForm(record.official_name,full)||
    !sameSabyExplicitLegalForm(record.public_short_name,short))return reject("public_form_differs");
  return {ok:true,reason:"saby_public_pair",ogrn:reg};
}

async function scopedCheck({page,row,inn,kpp,title,route,lookupRegistration},sheet,submittedPair=false){
  // Observations carry the failing predicate only, never provider labels.
  const part=sheet?"xlsx":"card";
  const observe=(reason,pair)=>{if(trace.hasSubscribers)trace.publish({event:"name_evidence",inn,part,reason,pair});};
  const veto=(code,reason)=>{observe(reason);return reject(code);};
  try{
    const name=String(row?.["Организация"]??"").trim();
    if(!route||safeSabyNavigationUrl(route)!==route)return veto("saby_scope_conflict","unsafe_route");
    if(route!==page.url())return veto("saby_scope_conflict","route_changed");
    if(row?.["ИНН"]!==inn)return veto("saby_scope_conflict","input_inn_mismatch");
    if(!/^\d{10}$/.test(inn)||!verifiedInnChecksum(inn))return veto("saby_scope_conflict","inn_invalid");
    if(!/^\d{4}01\d{3}$/.test(kpp))return veto("saby_scope_conflict","not_head_kpp");
    if(conflict(row,inn,kpp,null))return veto("saby_scope_conflict","input_identity_conflict");
    // A report may come from an exact, previously verified short caption
    // whose input omitted the form. Require the explicit form on both
    // Saby labels, and never replace a different stated legal form.
    const shortInput=sheet&&sameRegisteredName(name,title)&&sameSabyExplicitLegalForm(title,title);
    if(invalid(name)||invalid(title)||!shortInput&&!sameSabyExplicitLegalForm(name,title))
      return veto("saby_scope_unsupported",invalid(name)?"source_name_invalid":invalid(title)?"title_invalid":"legal_form_not_proven");
    if(numberedLegalNameConflict(name,title))return reject("saby_number_conflict");
    const read=async(first=false)=>{
      if(page.url()!==route){observe("route_changed");return null;}
      const x=await page.evaluate(scanSabyPrivateRegistryOwner,{inn});
      if(!x){observe("no_owner_root");return null;}
      if(page.url()!==route){observe("route_changed");return null;}
      if(x.title!==title){observe("title_changed");return null;}
      let failure;
      const block=readBlock(x,inn,kpp,(reason,pair)=>{failure={reason,pair};},!first&&submittedPair);
      if(block)return block;
      if(first&&failure?.reason==="no_requisite_block"&&!x.about){
        // A text pair can render one frame before the About widget. Keep
        // the SAME page, private title and text. Never wait out a conflict,
        // authorize by text alone or reuse the first snapshot as a recheck.
        const original=x.text;
        await page.waitForTimeout(350);
        if(page.url()!==route){observe("route_changed");return null;}
        const y=await page.evaluate(scanSabyPrivateRegistryOwner,{inn});
        if(page.url()!==route||!y||y.title!==title||y.text!==original){
          observe("private_snapshot_changed");return null;
        }
        if(y.about||submittedPair){
          const fresh=readBlock(y,inn,kpp,observe,submittedPair);
          if(fresh&&trace.hasSubscribers)trace.publish({event:y.about?"late_about":"submitted_text_pair",inn,part});
          return fresh;
        }
      }
      observe(failure?.reason||"private_block_unavailable",failure?.pair);
      return null;
    };
    const block=await read(true);
    if(!block)return reject("saby_private_conflict");
    const candidate=typeof lookupRegistration==="function"?await lookupRegistration({inn}):null;
    const catalog=eligibleRegistrationHint({row:shortInput?{...row,"Организация":title}:row,
      inn,kpp,title,candidate});
    if(trace.hasSubscribers)trace.publish({event:"name_sources",part,inn,compact:!!block.compact,menu_pair:!!block.menu_pair,owners_column:!!block.ownersColumn,
      full_label:!!block.full,short_label:!!block.short,private_ogrn:!!block.ogrn,
      catalog_found:!!candidate,catalog_eligible:!!catalog});
    if(candidate&&!catalog)return reject("saby_catalog_conflict");
    const ogrn=block.ogrn||catalog?.ogrn||null;
    if(catalog&&catalog.ogrn!==ogrn)return veto("saby_identifier_conflict","catalog_ogrn_mismatch");
    if(conflict(row,inn,kpp,ogrn))return veto("saby_identifier_conflict","source_identifiers_conflict");
    if(sheet){
      if(sheet.inn!==inn)return veto("saby_identifier_conflict","report_inn_mismatch");
      if(sheet.kpp!==kpp)return veto("saby_identifier_conflict","report_kpp_mismatch");
      if(sheet.ogrn&&normalizedOgrn(sheet.ogrn)!==sheet.ogrn)return veto("saby_identifier_conflict","report_ogrn_invalid");
      if(sheet.ogrn&&ogrn&&sheet.ogrn!==ogrn)return veto("saby_identifier_conflict","report_ogrn_mismatch");
    }
    const headingIsFull=block.short&&!block.full&&!sameRegisteredName(block.short,title);
    let full=block.full||sheet?.full||(headingIsFull?title:name);
    let short=block.short||sheet?.short||title;
    const labelConflict=detail=>veto("saby_label_conflict",detail);
    if([full,short].some(invalid))return labelConflict("invalid_label");
    if(!sameSabyExplicitLegalForm(full,short)||!sameSabyExplicitLegalForm(title,full))return labelConflict("label_form_conflict");
    if(numberedLegalNameConflict(full,short))return labelConflict("label_number_conflict");
    if(![full,short].some(s=>sameRegisteredName(title,s)))return labelConflict("title_matches_neither");
    if(![full,short].some(s=>sameRegisteredName(name,s)))return labelConflict("input_matches_neither");
    if(sheet&&!sameRegisteredName(sheet.full,full))return labelConflict("report_full_differs");
    if(sheet&&!sameRegisteredName(sheet.short,short))return labelConflict("report_short_differs");
    // The H1 can be the second Saby caption only when it is different
    // from the single labelled name. Do not invent a missing counterpart.
    const labelled=Boolean(block.full&&block.short||
      block.full&&sameRegisteredName(title,short)&&!sameRegisteredName(title,full)||
      block.short&&sameRegisteredName(title,full)&&!sameRegisteredName(title,short));
    const anchored=!block.compact&&catalog&&sameRegisteredName(candidate.name,title)&&sabyAnchoredHeadNames(full,short)&&
      (sheet||block.full||sameRegisteredName(full,short)||sufficientCaption(full,short));
    let proof=ogrn;
    if(!labelled&&!anchored){
      // Compact About contains identifiers, not a registered alias.
      // Verify BOTH captions and OGRN independently on Saby. Ordinary
      // text-only cards keep their existing separate fallback path.
      if(!sheet&&!block.compact)return reject(catalog?"saby_pair_unproven":"saby_pair_missing");
      if(![full,short].some(v=>sameRegisteredName(title,v)))return reject("saby_label_conflict");
      const record=await verifyPublicSabyIdentity(page,inn,kpp,title,{timeoutMs:8000});
      if(record.status!=="verified")return veto("saby_public_pair_unavailable",record.reason||"public_not_verified");
      // In the compact layout the H1 may be the full name and the input
      // the short one. Only the two actual public labels can establish
      // their order. Never swap the labelled fields of an XLSX.
      if(block.compact&&!sheet&&sameRegisteredName(record.official_name,title)&&
         sameRegisteredName(record.public_short_name,name))[full,short]=[title,name];
      const verified=checkSabyProfilePair({record,full,short,inn,kpp,ogrn,row,sheet});
      if(!verified.ok)return veto("saby_public_pair_conflict",verified.reason);
      proof=verified.ogrn;
      if(block.compact&&!sheet){
        full=record.official_name;
        short=record.public_short_name;
      }
    }
    const method=labelled?"registered_saby_private_requisites":anchored?"registered_saby_catalog_pair":"registered_public_requisites";
    const alias=normalizedSabyNativeNames({name:sheet?title:name,registered_alias:{method,full_name:full,visible_name:short}});
    if(!alias)return reject("saby_label_conflict");
    const stable=async()=>JSON.stringify(await read())===JSON.stringify(block);
    await page.waitForTimeout(350);
    if(!await stable()||!await stable())return reject("saby_private_unstable");
    return {ok:true,reason:labelled?"saby_labelled_pair":anchored?"saby_catalog_pair":"saby_public_pair",alias,ogrn:proof,
      ...(catalog?{catalog_payload_sha256:catalog.catalog_payload_sha256}:{}),
      identity:{inn,kpp,name,verified:true,registered_name:full,public_title:short,
        verification:method,private_pair_basis:labelled?"saby_scoped_labels":anchored?"saby_scoped_catalog":"saby_scoped_public"}};
  }catch(error){
    if(trace.hasSubscribers)trace.publish({event:"failed",operation:part+"_name_check",error,inn});
    return reject("saby_verification_unavailable");
  }
}
function sufficientCaption(full,short){
  const words=sabyNameTokens(full);
  return sabyNameTokens(short).some(t=>t.length>=4&&(words.includes(t)||words.join("")===t));
}

export function checkSabyReportNames(options={}){
  return scopedCheck(options,null);
}

// A submitted receipt only. The strict parser must have reached this
// exact name error after validating the selection, card, INN and KPP.
// No Save, download, navigation, ticket edits or retries of old orders.
export async function parseSabyReportOnce({bytes,ticket,evidence,row,page,parse,enabled=false,
  lookupRegistration,onCheck=()=>{}}){
  const owner=ticket.owner;
  try{return parse(bytes,owner,ticket,evidence);}
  catch(original){
    if(!enabled||original?.message!==mismatch||owner.registered_alias||
      ticket.state!=="submitted"||!/^[a-f0-9]{64}$/.test(ticket.receipt_key||"")||
      !Buffer.isBuffer(bytes))throw original;
    const sheet=takeSabyRejectedLabels(original);
    if(!sheet)throw original;
    const hash=digest(bytes),binding=JSON.stringify(ticket),supplement=JSON.stringify(evidence);
    const card=evidence?.owner;
    const submittedPair=card?.verified===true&&card.source_url===owner.source_url&&
      card.inn===owner.inn&&card.kpp===owner.kpp&&card.verified_at===owner.verified_at&&
      sameRegisteredName(card.name,owner.name)&&sameRegisteredName(sheet.short,owner.name)&&
      sameSabyExplicitLegalForm(sheet.short,owner.name)&&!owner.saby_display;
    const check=await scopedCheck({page,row,inn:owner.inn,kpp:owner.kpp,
      route:owner.source_url,title:owner.name,lookupRegistration},sheet,submittedPair);
    onCheck(check.reason,original.nameReview);
    if(!check.ok||digest(bytes)!==hash||JSON.stringify(ticket)!==binding||
      JSON.stringify(evidence)!==supplement||page.url()!==owner.source_url)throw original;
    const expected={...owner,ogrn:check.ogrn,registered_alias:check.alias};
    const result=parse(bytes,expected,ticket,evidence);
    if(result?.file_sha256!==hash||result.identity?.basis!=="about_inn_kpp_independent_registered_names"||
      result.identity.inn!==owner.inn||result.identity.kpp!==owner.kpp||
      result.identity.ogrn!==sheet.ogrn||digest(bytes)!==hash)throw original;
    return {...result,registered_name_check:{provider:"saby",basis:check.reason,ogrn:check.ogrn,
      ...(check.catalog_payload_sha256?{catalog_payload_sha256:check.catalog_payload_sha256}:{})}};
  }
}
