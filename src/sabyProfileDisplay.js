// A Saby display caption is not an alternate legal name. It is usable
// only after the registered name and both labelled identifiers have been
// confirmed by Saby and its public and authenticated headings agree.
import {sameRegisteredName} from "./sabyRegisteredName.js";
import {sabyExplicitLegalForm,sameSabyExplicitLegalForm} from "./sabyOfficialHeadMatch.js";
import {numberedLegalNameConflict} from "./legalIdentity.js";

const safe=s=>typeof s==="string"&&s.trim()===s&&s.length>=3&&s.length<=300&&
  !/[\u0000-\u001f\u007f/;\\]/u.test(s)&&!/(?:филиал|представительств|подразделени|обособленн)/iu.test(s);
const allowedPair=new Set(["strict_private_block","audited_private_label_block","scoped_about_siblings"]);
// Do not mistake a different explicit form before a qualifier or inside
// parentheses for a completely omitted form. Look for whole words only.
function compatible(s,form){
  if(!safe(s))return false;
  const found=sabyExplicitLegalForm(s);
  if(found&&found!==form)return false;
  const tokens=s.toUpperCase().match(/[А-ЯЁA-Z0-9]+/gu)||[];
  const codes=tokens.filter(t=>/^(?:ООО|ИП|АО|ОАО|ПАО|ЗАО|ЗАОР|НАО|ГУП|ФГУП|МУП|МКП|СПК|КФХ|АНО|НКО|ТСЖ|СНТ|ГБУ|МБУ|ФГБУ|ГКУ|МКУ|ФКУ|ТОО|ОДО)$/u.test(t));
  if(codes.some(x=>x!==form))return false;
  const embedded=s.match(/(?:^|[^\p{L}])((?:(?:публичное|непубличное|открытое|закрытое)\s+)?акционерное\s+общество(?:\s+работников)?|общество\s+с\s+ограниченной\s+ответственностью|индивидуальный\s+предприниматель)(?=$|[^\p{L}])/giu)||[];
  return embedded.every(x=>sabyExplicitLegalForm(x.replace(/^[^\p{L}]+/u,""))===form);
}

export function inspectSabyProfileDisplay(owner){
  const d=owner?.saby_display;
  const fail=reason=>({reason,display:null});
  if(d?.method!=="registered_public_requisites"||d.match!=="registered_full_name"||
    !allowedPair.has(d.private_pair_basis))return fail("display_provenance_missing");
  if(!/^\d{10}$/.test(owner.inn)||!/^\d{9}$/.test(owner.kpp)||d.inn!==owner.inn||d.kpp!==owner.kpp)
    return fail("display_identifier_conflict");
  if(d.ogrn!==undefined&&!/^\d{13}$/.test(d.ogrn))return fail("display_ogrn_invalid");
  if(![owner.name,d.full_name,d.public_title,d.card_title].every(safe))return fail("display_invalid_label");
  const form=sabyExplicitLegalForm(d.full_name);
  if(!form||form==="ИП")return fail("registered_form_missing");
  if(![owner.name,d.full_name,d.public_title,d.card_title].every(x=>compatible(x,form)))
    return fail("display_form_conflict");
  if(!sameRegisteredName(owner.name,d.full_name))return fail("display_registered_name_conflict");
  if(!sameRegisteredName(d.public_title,d.card_title))return fail("display_heading_conflict");
  if([d.public_title,d.card_title].some(x=>numberedLegalNameConflict(d.full_name,x)))
    return fail("display_number_conflict");
  return {reason:"saby_profile_display_verified",display:{method:d.method,match:d.match,
    private_pair_basis:d.private_pair_basis,inn:owner.inn,kpp:owner.kpp,
    full_name:d.full_name,public_title:d.public_title,card_title:d.card_title,...(d.ogrn?{ogrn:d.ogrn}:{})}};
}
export function readSabyProfileDisplay(identity,title){
  if(identity?.verified!==true)return {reason:"unverified_identity",display:null};
  return inspectSabyProfileDisplay({...identity,saby_display:{
    method:identity.verification,match:identity.public_match,private_pair_basis:identity.private_pair_basis,
    inn:identity.inn,kpp:identity.kpp,full_name:identity.registered_name,ogrn:identity.public_ogrn,
    public_title:identity.public_title,card_title:title}});
}
export function matchesSabyProfileCaption(owner,title){
  const {display:d}=inspectSabyProfileDisplay(owner);
  return !!d&&compatible(title,sabyExplicitLegalForm(d.full_name))&&
    sameRegisteredName(d.public_title,title)&&sameRegisteredName(d.card_title,title);
}
export function matchesSabyProfileLegalName(owner,title){
  const {display:d}=inspectSabyProfileDisplay(owner);
  return !!d&&compatible(title,sabyExplicitLegalForm(d.full_name))&&
    sameRegisteredName(d.full_name,title)&&sameRegisteredName(owner.name,title);
}
// In one Saby layout the office label follows the legal form, and the
// entire heading appears verbatim in the XLSX short-name cell. Verify all
// three captions INCLUDING the label. Never strip arbitrary parentheses
// from a company, turn a branch into its head or rewrite the stored names.
function exactAccountingHeading(d,full,short){
  const key=s=>s.normalize("NFKC").replace(/\s+/gu," ").toLowerCase();
  const m=/^(.+,\s*ООО)\s+\(Административное здание\s+[-–—]\s+бухгалтерия\)$/iu.exec(short);
  return !!m&&key(short)===key(d.card_title)&&key(short)===key(d.public_title)&&
    sameSabyExplicitLegalForm(m[1],full)&&sameRegisteredName(m[1],full);
}
// A report must itself supply both legal forms, full and short names in
// order, and pass the separate INN/KPP checks. No missing form is inferred.
export function matchesSabyProfileReport(owner,full,short){
  const {display:d}=inspectSabyProfileDisplay(owner);
  return !!d&&safe(full)&&safe(short)&&
    sameSabyExplicitLegalForm(full,d.full_name)&&compatible(full,sabyExplicitLegalForm(d.full_name))&&
    sameRegisteredName(d.full_name,full)&&matchesSabyProfileCaption(owner,short)&&
    (sameSabyExplicitLegalForm(full,short)||exactAccountingHeading(d,full,short));
}
