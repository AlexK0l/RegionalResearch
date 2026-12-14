// An official, independently accepted INN/KPP/OGRN head-office anchor
// is stronger than an abbreviated commercial caption. Keep the extra
// allowance limited to general fields from exact bulk records. Never
// use it to identify an unverified card, route, branch or fleet.
import {auditLegalForm} from "./sabyIdentityAudit.js";
import {sameRegisteredName} from "./sabyIndependentNameBridge.js";
import {sabyNameTokens} from "./sabyEnrichment.js";
import {numberedLegalNameConflict} from "./legalIdentity.js";
const branch=/(?:филиал|представительств|обособленн|подразделени)/iu;
const words=x=>sabyNameTokens(String(x||"").normalize("NFKC").replace(/([a-zа-яё])([A-ZА-ЯЁ])/gu,"$1 $2"));
const explicitForm=x=>{
  const s=String(x||"").trim();
  for(const [code,re] of [
    ["ФГУП",/^(?:ФГУП|ФЕДЕРАЛЬНОЕ ГОСУДАРСТВЕННОЕ УНИТАРНОЕ ПРЕДПРИЯТИЕ)(?=$|[\s«"])/iu],
    ["ГУП",/^(?:ГУП|ГОСУДАРСТВЕННОЕ УНИТАРНОЕ ПРЕДПРИЯТИЕ)(?=$|[\s«"])/iu],
    ["МУП",/^(?:МУП|МУНИЦИПАЛЬНОЕ УНИТАРНОЕ ПРЕДПРИЯТИЕ)(?=$|[\s«"])/iu]
  ])if(re.test(s))return code;
  return auditLegalForm(s);
};
export function sameSabyExplicitLegalForm(a,b){
  const form=explicitForm(a);
  return Boolean(form&&form!=="ИП"&&form===explicitForm(b));
}
// An exact sequence of initials or adjacent whole words is allowed ONLY
// as an additional name sanity check AFTER the independent triplet.
// No fuzzy distance, arbitrary syllable expansion, or renamed-company
// inference. Distinct numbered names and branch markers stay blocked.
export function sabyAnchoredHeadNames(a,b,registered=null){
  if(typeof a!=="string"||typeof b!=="string"||a.length>1000||b.length>1000||
    branch.test(a)||branch.test(b)||/[\/;]/u.test(a)||/[\/;]/u.test(b)||
    numberedLegalNameConflict(a,b)||!sameSabyExplicitLegalForm(a,b))return false;
  if(sameRegisteredName(a,b))return true;
  if(registered&&[registered.full_name,registered.short_name].some(x=>sameRegisteredName(a,x))&&
    [registered.full_name,registered.short_name].some(x=>sameRegisteredName(b,x)))return true;
  const match=(long,short)=>{
    if(!long.length||!short.length||long.length>25||short.length>25)return false;
    const reachable=new Set([0]);
    for(const token of short){
      const next=new Set();
      for(const i of reachable){
        let joined="",initials="";
        for(let j=i;j<long.length;j++){
          joined+=long[j];initials+=long[j][0];
          if(token===joined||j>i&&/^[a-zа-я]{2,}$/u.test(token)&&token===initials)next.add(j+1);
          if(joined.length>200)break;
        }
      }
      reachable.clear();for(const n of next)reachable.add(n);
      if(!reachable.size)return false;
    }
    return reachable.has(long.length);
  };
  const x=words(a),y=words(b);
  return match(x,y)||match(y,x);
}
