// The November 30 live probe opened this exact own-company "Еще" control.
// The expanded panel contained additional phone/e-mail candidates. Do not
// treat panel-wide candidates as owned until the scoped disclosure and
// continuity, base-contact overlap and absence of related entities hold.
import {readSabyMarkupSnapshot} from "./sabyMarkupSnapshot.js";
import {safeSabyNavigationUrl} from "./sabyVisitPolicy.js";
import {sabyInn,sabyNameMatches} from "./sabyEnrichment.js";
import {compareSabyVerifiedFleetDetail} from "./sabyFleetRouteContinuity.js";
import {extractSabyPhoneDetails,parsePhoneEntries,explicitPhoneDepartment} from "./phoneExport.js";

const related=/контакты\s+(?:связанных|других|аффилированных)\s+(?:компаний|организаций|лиц)|связанные\s+(?:компании|организации)|аффилированные\s+(?:компании|организации)|контакты\s+контрагентов|(?:^|[\s:])(?:ИНН|ОГРН|КПП)\s*[:№]?\s*\d/iu;
const emailList=value=>[...new Set((Array.isArray(value)?value:[])
  .map(x=>String(x||"").trim().toLowerCase()).filter(x=>/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(x)))];

export function mergeSabyDisclosedContacts(base,text){
  if(typeof text!=="string"||!text.trim()||text.length>20000||related.test(text))return null;
  const before=base?.status==="collected"?parsePhoneEntries(base.phones):[];
  const beforeEmails=base?.status==="collected"?emailList(base.emails):[];
  // A fresh own visible phone or e-mail is an independent continuity
  // check against a stale/foreign overlay. No CRM or historical overlap.
  if(!before.length&&!beforeEmails.length)return null;
  const details=extractSabyPhoneDetails(text),phones=details.map(x=>x.phone);
  const emails=emailList(text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)||[]);
  if(phones.length>200||emails.length>200||
     before.some(x=>!phones.includes(x.phone))||
     beforeEmails.some(x=>!emails.includes(x)))return null;
  const labels=new Map(),conflicts=new Set();
  for(const entry of [...before,...(Array.isArray(base?.phone_details)?base.phone_details:[]),...details]){
    if(!phones.includes(entry?.phone))continue;
    const label=explicitPhoneDepartment(entry?.department);
    if(!label||conflicts.has(entry.phone))continue;
    if(labels.has(entry.phone)&&labels.get(entry.phone)!==label){
      labels.delete(entry.phone);conflicts.add(entry.phone);
    }else labels.set(entry.phone,label);
  }
  return {status:"collected",phones,phone_details:phones.map(phone=>({
    phone,department:labels.get(phone)||""
  })),emails};
}

// Standalone browser projection. A title in the page body or a second
// contractor card is not the scope of an own-contact disclosure.
export function scanSabyDisclosedContactPanel(heading){
  const clean=s=>String(s||"").replace(/\s+/gu," ").trim();
  if(!heading?.isConnected||clean(heading.innerText||heading.textContent)!=="Контакты и телефоны")
    return null;
  const p=heading.closest(".controls-StackTemplate-content")||heading.closest('[role="dialog"]');
  if(!p||p.matches('[data-qa="contractorCard-dialog-Stack"]')||
     p.querySelectorAll('[data-qa="contractorCard-dialog-Stack"]').length)return null;
  const r=p.getBoundingClientRect(),css=getComputedStyle(p);
  if(r.width<=0||r.height<=0||css.display==="none"||
     ["hidden","collapse"].includes(css.visibility)||css.opacity==="0")return null;
  const text=String(p.innerText||"");
  if(!text.trim()||text.length>20000)return null;
  return text;
}

export async function expandSabyOwnContacts(page,{row,identity,originalUrl,base,
  verifyMarkup=readSabyMarkupSnapshot,wait=ms=>page.waitForTimeout(ms)}={}){
  const same=()=>compareSabyVerifiedFleetDetail(originalUrl,page?.url?.()).ok===true;
  const outcome=(status,contacts=base,restored=true,closure="not_attempted")=>({status,contacts,restored,closure});
  const verify=()=>verifyMarkup(page,{row,identity,originalUrl,
    sections:{contacts:true},allVehicles:false});
  if(!same()||identity?.verified!==true||base?.status!=="collected"||
     (!parsePhoneEntries(base.phones).length&&!emailList(base.emails).length))
    return outcome("base_unverified");
  let initial;
  try{initial=await verify();}catch{return outcome("owner_unavailable");}
  if(!same())return outcome("card_changed",base,false);
  if(!initial?.moreContacts)return outcome("own_more_unavailable");
  const target=page.locator('[data-qa="contractorCard-dialog-Stack"] .contractorDialog-Contacts__Block-mainContacts')
    .filter({visible:true,has:page.getByText("Контакты",{exact:true})})
    .locator('[data-qa="ContractorCard-Contacts__more"]').filter({visible:true});
  const title=page.getByText("Контакты и телефоны",{exact:true}).filter({visible:true});
  try{
    if(await title.count()!==0)return outcome("overlay_already_open",base,false,"preexisting_overlay");
    if(await target.count()!==1)return outcome("target_not_unique");
    if(!same())return outcome("card_changed",base,false);
  }catch{return outcome("target_unavailable",base,false,"target_check_failed");}
  let status="overlay_missing",candidate=null,last=null,restored=false,closure="not_attempted";
  try{
    await target.click({timeout:3000});
    for(let i=0;i<8;i++){
      if(!same()){status="card_changed";break;}
      const n=await title.count();
      if(n>1){status="overlay_ambiguous";break;}
      if(n===1){
        const text=await title.evaluate(scanSabyDisclosedContactPanel,undefined,{timeout:2000});
        if(!same()){status="card_changed";break;}
        const next=mergeSabyDisclosedContacts(base,text);
        if(next&&last===text){
          candidate=next;status="expanded";break;
        }
        // Two stable panel reads, not a single still-hydrating list.
        last=next?text:null;
        status=next?"overlay_unstable":"overlay_unverified";
      }
      if(i<7)await wait(350);
    }
  }catch{status="overlay_failed";}
  finally{
    try{
      // Do not click coordinates or close a different company's card.
      if(same()){
        await page.keyboard.press("Escape");
        // The title or own-card DOM may settle later than the initial
        // animation. Wait at most three times; do not send another key
        // or click at an estimated coordinate.
        for(let i=0;i<3;i++){
          await wait(i===0?300:350);
          if(!same()){closure="route_changed";break;}
          if(await title.count()!==0){closure="overlay_visible";continue;}
          const proof=await verify();
          if(!same()){closure="route_changed";break;}
          if(proof&&await title.count()===0&&same()){
            restored=true;closure="verified";break;
          }
          closure="owner_not_restored";
        }
      }else closure="route_changed";
    }catch{closure="closure_failed";}
  }
  if(!restored)return outcome("overlay_not_restored",base,false,closure);
  return candidate?outcome(status,candidate,true,closure):outcome(status,base,true,closure);
}


// A failed disclosure must never consume the remaining finance/fleet work
// on an otherwise valid card. The caller supplies its existing exact saved-
// card opener, with the freshly verified original URL, not a row's old hint.
// Only ONE navigation. A fresh scoped name/INN read and absence of the
// overlay are both required; a URL alone or a new opaque card ID is no proof.
export async function recoverSabyDisclosureCard(page,{row,identity,originalUrl,
  reopen,verifyMarkup=readSabyMarkupSnapshot}={}){
  const failed=status=>({status,restored:false});
  const safe=safeSabyNavigationUrl(originalUrl),inn=sabyInn(row?.["ИНН"]),
    name=String(row?.["Организация"]||"").trim();
  const same=()=>compareSabyVerifiedFleetDetail(originalUrl,page?.url?.()).ok===true;
  const owner=proof=>proof?.verified===true&&sabyInn(proof.inn)===inn&&
    sabyNameMatches(name,proof.name);
  if(!safe||!inn||!name||!owner(identity)||!same()||typeof reopen!=="function")
    return failed("reopen_not_authorized");
  try{
    const opened=await reopen(safe);
    if(!opened||!owner(opened.identity)||!same()||
       page.url()!==opened.verifiedRoute||
       !compareSabyVerifiedFleetDetail(originalUrl,opened.verifiedRoute).ok||
       (identity.kpp&&opened.identity.kpp&&identity.kpp!==opened.identity.kpp))
      return failed("reopen_unverified");
    const title=page.getByText("Контакты и телефоны",{exact:true}).filter({visible:true});
    if(await title.count()!==0||!same())return failed("reopen_overlay_present");
    const proof=await verifyMarkup(page,{row,identity:opened.identity,originalUrl:opened.verifiedRoute,
      sections:{},allVehicles:false});
    if(!proof||!same()||await title.count()!==0||!same())
      return failed("reopen_owner_unverified");
    return {status:"reopened_verified",restored:true};
  }catch{return failed("reopen_failed");}
}
