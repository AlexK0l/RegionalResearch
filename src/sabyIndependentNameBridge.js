// Read-only independent bridge for full/short REGISTERED legal names.
// Activated only when canonical Saby has independently confirmed one exact
// INN/KPP/OGRN, but its displayed short name does not equal source full name.
// Do not infer identity from shared tokens. Do not log page content or names.
import {sabyInn,sabyNameMatches,sabyNameTokens} from "./sabyEnrichment.js";
import {auditLegalForm} from "./sabyIdentityAudit.js";

const compact=value=>String(value||"").normalize("NFKC")
  .replace(/\s+/gu," ").trim();
const numbered=value=>compact(value).replace(/\s/gu,"");
const legalTypes=[
  // The registered form "ЗАО работников" is not ordinary ЗАО.
  // Keep the entire registered name, except its explicit legal form.
  ["ЗАОР",/^(?:ЗАОР|ЗАКРЫТОЕ\s+АКЦИОНЕРНОЕ\s+ОБЩЕСТВО\s+РАБОТНИКОВ)(?=$|[\s"«„(])/iu],
  ["ФГУП",/^(?:ФГУП|ФЕДЕРАЛЬНОЕ\s+ГОСУДАРСТВЕННОЕ\s+УНИТАРНОЕ\s+ПРЕДПРИЯТИЕ)(?=$|[\s"«„(])/iu],
  ["ГУП",/^(?:ГУП|ГОСУДАРСТВЕННОЕ\s+УНИТАРНОЕ\s+ПРЕДПРИЯТИЕ)(?=$|[\s"«„(])/iu],
  ["МУП",/^(?:МУП|МУНИЦИПАЛЬНОЕ\s+УНИТАРНОЕ\s+ПРЕДПРИЯТИЕ)(?=$|[\s"«„(])/iu]
];
function unitaryName(value){
  let name=compact(value),form="";
  for(const [code,pattern] of legalTypes){
    const found=pattern.exec(name);
    if(found){
      form=code;name=name.slice(found[0].length).trim();
      break;
    }
  }
  if(!form){
    const end=/,\s*(ФГУП|ГУП|МУП|ЗАОР)\s*$/iu.exec(name);
    if(end){
      form=end[1].toUpperCase();
      name=name.slice(0,end.index).trim();
    }
  }
  const tokens=sabyNameTokens(name);
  return {form,tokens};
}
// Explicit unitary company type is part of identity even when name tokens
// match. Other legal forms continue using the existing strict name policy.
export function sameRegisteredName(a,b){
  const left=unitaryName(a),right=unitaryName(b);
  if(left.form||right.form){
    return !!left.form&&left.form===right.form&&
      left.tokens.length>0&&left.tokens.length===right.tokens.length&&
      left.tokens.every((token,index)=>token===right.tokens[index]);
  }
  const formA=auditLegalForm(a),formB=auditLegalForm(b);
  if(formA&&formB&&formA!==formB)return false;
  return sabyNameMatches(a,b);
}

// One observed Saby DISPLAY decoration, not a general parenthesis
// stripper or an identity rule. Only call this after obtaining the exact
// registered INN/KPP/OGRN record. Never use it to normalize research
// names, registered requisite fields, branch selection or search rows.
export function sameRegisteredSabyDisplayName(display,registered){
  if(sameRegisteredName(display,registered))return true;
  if(auditLegalForm(registered)!=="ЗАОР")return false;
  const title=compact(display);
  const marker=/^(.+,\s*ЗАОР)\s*\(Бухгалтерия\s+Управления\)$/iu.exec(title);
  return Boolean(marker&&sameRegisteredName(marker[1],registered));
}

export function independentRegistryRoute(ogrn){
  const value=numbered(ogrn);
  return /^\d{13}$/.test(value)?
    "https://www.tbank.ru/business/contractor/legal/"+value+"/":"";
}
export function canonicalIndependentRegistryRoute(url,ogrn){
  const expected=independentRegistryRoute(ogrn);
  if(!expected)return false;
  try {
    const u=new URL(String(url||""));
    return u.protocol==="https:"&&u.hostname==="www.tbank.ru"&&
      u.port===""&&!u.username&&!u.password&&
      u.pathname===new URL(expected).pathname&&u.search==="";
  } catch{return false;}
}

const labels=[
  ["full_name","Полное название"],["short_name","Краткое название"],
  ["inn","ИНН"],["kpp","КПП"],["ogrn","ОГРН"]
];
const boundaries=/^(?:Регистрация ФНС|Бухгалтерская отчетность|Виды деятельности|Госконтракты|Лицензии|Отзывы|Контакты|Факты о компании)$/iu;
const labelValue=(line,label)=>{
  const value=compact(line);
  if(value.toLowerCase()===label.toLowerCase())return {inline:false,value:""};
  const prefix=label+":";
  if(value.toLowerCase().startsWith(prefix.toLowerCase()))
    return {inline:true,value:compact(value.slice(prefix.length))};
  return null;
};
// Read strictly within ONE bounded "Реквизиты" panel, never stitch data
// from the header, related companies or other parts of the page.
export function extractIndependentRegistryIdentity(raw,{includeAddress=false}={}){
  const fieldLabels=includeAddress?[...labels,["address","Юридический адрес"]]:labels;
  const lines=String(raw||"").slice(0,120000)
    .split(/[\r\n]+/u).map(compact).filter(Boolean);
  const result=[];
  for(let i=0;i<lines.length;i++){
    if(lines[i]!=="Реквизиты")continue;
    let end=Math.min(lines.length,i+100);
    for(let j=i+1;j<end;j++){
      if(boundaries.test(lines[j])){end=j;break;}
    }
    const seen={};
    for(let j=i+1;j<end;j++){
      for(const [key,label] of fieldLabels){
        const matched=labelValue(lines[j],label);
        if(!matched)continue;
        const value=matched.inline?matched.value:lines[j+1]||"";
        if(j+1>=end&&!matched.inline)continue;
        if(!matched.inline&&(boundaries.test(value)||
          fieldLabels.some(([,other])=>labelValue(value,other))))continue;
        if(!seen[key])seen[key]=new Set();
        if(value)seen[key].add(value);
      }
    }
    if(!labels.every(([key])=>seen[key]?.size===1))continue;
    const record=Object.fromEntries(labels.map(([key])=>
      [key,[...seen[key]][0]]));
    record.inn=numbered(record.inn);
    record.kpp=numbered(record.kpp);
    record.ogrn=numbered(record.ogrn);
    if(!/^\d{10}$/.test(record.inn)||!/^\d{9}$/.test(record.kpp)||
      !/^\d{13}$/.test(record.ogrn)||
      !record.full_name||!record.short_name)continue;
    // Optional legal address must be found in the SAME requisites panel.
    // Different addresses, historical changes and detached address-only
    // blocks cannot be used to link a candidate to the research row.
    if(includeAddress&&seen.address?.size===1){
      const address=[...seen.address][0];
      if(address.length>=12&&address.length<=700&&/\d/.test(address)&&
        /[а-яё]/iu.test(address)&&!/[<>]/u.test(address)&&
        !/^(?:адрес не|не указан|не подтвержд|сведения отсутствуют|недостовер)/iu.test(address))
        record.address=address;
    }
    result.push(record);
  }
  // Even two different complete blocks are ambiguous. Do not guess.
  return result.length===1?result[0]:null;
}
export function compareIndependentRegistryAlias({
  expectedInn,expectedKpp,expectedOgrn,sourceName,sabyShortName,
  sabyPublicTitle,record
}={}){
  const reject=reason=>({status:"review",reason});
  const inn=sabyInn(expectedInn),kpp=numbered(expectedKpp),
    ogrn=numbered(expectedOgrn);
  if(!inn||inn.length!==10||!/^\d{9}$/.test(kpp)||
    !/^\d{13}$/.test(ogrn))
    return reject("invalid_registry_request");
  if(!record)return reject("independent_requisites_unavailable");
  if(record.inn!==inn||record.kpp!==kpp||record.ogrn!==ogrn)
    return reject("independent_registry_identifier_mismatch");
  // A corrupted third-party record must not bind LLC and JSC, or GUP and
  // MUP, as aliases of one legal person even when its numbers coincide.
  const legalForm=value=>unitaryName(value).form||auditLegalForm(value);
  const registeredFullForm=legalForm(record.full_name);
  const registeredShortForm=legalForm(record.short_name);
  if(registeredFullForm&&registeredShortForm&&
     registeredFullForm!==registeredShortForm)
    return reject("independent_registry_legal_form_conflict");
  // Each text on the research side and both Saby panels must match an
  // EXACT registered alias (full or short) from the SAME third-party record.
  // The source is often the actual abbreviated company name, not the legal
  // full name. Accepting the registered short form is not token inference:
  // INN, KPP and OGRN already matched exactly above.
  const registryRole=value=>{
    const full=sameRegisteredName(value,record.full_name);
    const short=sameRegisteredName(value,record.short_name);
    return full&&short?"both":full?"full":short?"short":"none";
  };
  const sourceRole=registryRole(sourceName);
  if(sourceRole==="none")
    return {status:"review",reason:"independent_registered_name_mismatch",
      source_role:"none"};
  // Saby "Название" in requisites may be registered full OR short. Its
  // independently observed H1 must also equal one of those aliases.
  const requisitesRole=registryRole(sabyShortName);
  const displayFull=sameRegisteredSabyDisplayName(sabyPublicTitle,record.full_name);
  const displayShort=sameRegisteredSabyDisplayName(sabyPublicTitle,record.short_name);
  const titleRole=displayFull&&displayShort?"both":displayFull?"full":displayShort?"short":"none";
  const roles={source_role:sourceRole,
    requisites_role:requisitesRole,title_role:titleRole};
  if(requisitesRole==="none"||titleRole==="none")
    return {status:"review",reason:"independent_short_name_mismatch",...roles};
  return {status:"verified",reason:"independent_registry_alias_verified",
    official_full_name:record.full_name,official_short_name:record.short_name,inn,kpp,ogrn,...roles};
}
const transient=new Set(["ERR_CONNECTION_RESET","ERR_CONNECTION_CLOSED","ERR_CONNECTION_TIMED_OUT",
  "ERR_CONNECTION_REFUSED","ERR_NAME_NOT_RESOLVED","ERR_TIMED_OUT","ERR_ADDRESS_UNREACHABLE",
  "ERR_EMPTY_RESPONSE","ERR_HTTP2_PROTOCOL_ERROR","ERR_SSL_PROTOCOL_ERROR","ERR_NETWORK_CHANGED",
  "ERR_INTERNET_DISCONNECTED","ERR_DNS_TIMED_OUT","ERR_NAME_RESOLUTION_FAILED","timeout"]);
const other=new Set(["ERR_ABORTED","ERR_FAILED","ERR_BLOCKED_BY_CLIENT","ERR_BLOCKED_BY_RESPONSE",
  "ERR_CERT_AUTHORITY_INVALID","ERR_CERT_DATE_INVALID","ERR_CERT_COMMON_NAME_INVALID",
  "ERR_SSL_VERSION_OR_CIPHER_MISMATCH","ERR_TOO_MANY_REDIRECTS","ERR_PROXY_CONNECTION_FAILED"]);
export function registryTransportCode(error){
  if(error?.name==="TimeoutError")return "timeout";
  const code=/net::(ERR_[A-Z0-9_]{1,60})\b/.exec(String(error?.message||"").split("\n",1)[0])?.[1];
  return transient.has(code)||other.has(code)?code:"unknown";
}
export function registryTransportUnavailable(value){
  return value?.status==="review"&&value.reason==="independent_registry_navigation_failed"&&
    value.no_response===true&&transient.has(value.transport);
}
export async function verifyIndependentRegistryAlias(page,options,{
  timeoutMs=12000,transportDiagnostics=false
}={}){
  const url=independentRegistryRoute(options?.expectedOgrn);
  if(!url||typeof page?.context!=="function")
    return {status:"review",reason:"invalid_registry_request"};
  let tab;
  let phase="open_tab",responded=false,tracking=false;
  try {
    tab=await page.context().newPage();
    if(transportDiagnostics&&typeof tab.on==="function"){
      tab.on("response",()=>{responded=true;});
      tab.on("request",r=>{if(r.isNavigationRequest()&&(r.redirectedFrom()||r.url()!==url))responded=true;});
      tracking=true;
    }
    phase="navigate";
    // A third-party SPA may commit an HTTP response long before firing
    // DOMContentLoaded. Await only a committed document; the bounded,
    // company-scoped requisites poll below verifies actual content.
    const response=await tab.goto(url,{
      waitUntil:"commit",timeout:Math.min(20000,timeoutMs)
    });
    phase="read_document";
    if(!canonicalIndependentRegistryRoute(tab.url(),options.expectedOgrn))
      return {status:"review",reason:"independent_registry_route_untrusted"};
    if(Number(response?.status?.()||0)!==200)
      return {status:"review",reason:"independent_registry_http_error"};
    const checks=Math.min(5,Math.max(1,Math.ceil(timeoutMs/2500)));
    for(let attempt=0;attempt<checks;attempt++){
      if(!canonicalIndependentRegistryRoute(tab.url(),options.expectedOgrn))
        return {status:"review",reason:"independent_registry_route_untrusted"};
      const text=await tab.evaluate(()=>
        String(document.body?.innerText||"").slice(0,120000));
      const record=extractIndependentRegistryIdentity(text);
      if(record)return compareIndependentRegistryAlias({...options,record});
      if(attempt+1<checks)await tab.waitForTimeout(650);
    }
    return {status:"review",reason:"independent_requisites_unavailable"};
  } catch(error){
    if(phase==="navigate"&&transportDiagnostics)
      return {status:"review",reason:"independent_registry_navigation_failed",
        no_response:tracking&&!responded,transport:registryTransportCode(error)};
    // Do not disclose the browser exception, target URL, page HTML or
    // identifiers. Distinguish an unreachable site from a broken page
    // reader so the operator can test network access without running Saby.
    return {status:"review",reason:phase==="navigate"?
      "independent_registry_navigation_failed":
      phase==="open_tab"?"independent_registry_browser_unavailable":
      "independent_registry_snapshot_unavailable"};
  } finally {
    if(tab)await tab.close().catch(()=>{});
  }
}
