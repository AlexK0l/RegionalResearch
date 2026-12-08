// Regional claims are accumulated across the complete production sweep,
// not only across the two-lane batch. A later competing claim retracts
// only numbers provisionally appended by this sweep. Original visible
// phones and every source claim remain untouched in the evidence.
import {parsePhoneEntries,formatPhoneCell} from "./phoneExport.js";
import {sabyInn,sabyNameMatches,isSabyProfileUrl,sabyStoredSectionCoverage} from "./sabyEnrichment.js";
import {storedSabyBulkEvidence,noteSabyBulkPhoneConflict} from "./sabyCompanyRegistryBulkEvidence.js";
const sheets=["direct_buyers","intermediaries","leasing"];
const phones=v=>parsePhoneEntries(v).map(x=>x.phone);
const render=e=>e.phone+(e.department?" ("+e.department+")":"");
export function createSabyStage12PhoneClaims({result,tracked={},owners=new Map(),restoredFrom=null}={}){
  const rows=sheets.flatMap(s=>result[s]||[]),byInn=new Map(rows.map(r=>[sabyInn(r["ИНН"]),r]));
  const add=(p,r)=>{if(!owners.has(p))owners.set(p,new Set());owners.get(p).add(r);};
  for(const r of rows){
    for(const p of phones(r["Телефон"]))add(p,r);
    if(sabyStoredSectionCoverage(r).contacts)for(const p of r.__evidence.saby.phones||[])for(const n of phones(p))add(n,r);
    for(const p of storedSabyBulkEvidence(r)?.phone_claims||[])add(p,r);
  }
  // Accept only tracked numbers with matching stored source evidence.
  // Never delete arbitrary cells even if a cursor is damaged.
  const appended={};
  if(tracked&&typeof tracked==="object"&&!Array.isArray(tracked))for(const [inn,list] of Object.entries(tracked)){
    const row=byInn.get(inn),stored=row?.__evidence?.saby;
    if(!row||!Array.isArray(list))continue;
    const bulk=storedSabyBulkEvidence(row);
    const valid=new Set([...(sabyStoredSectionCoverage(row).contacts?(stored.phones||[]).flatMap(phones):[]),
      ...(bulk?.added_phones||[])]),visible=new Set(phones(row["Телефон"]));
    const keep=[...new Set(list.filter(p=>valid.has(p)&&visible.has(p)))];
    if(keep.length)appended[inn]=keep;
  }
  if(restoredFrom)for(const row of rows){
    const inn=sabyInn(row["ИНН"]),before=restoredFrom.get(row);
    if(!before||!sabyStoredSectionCoverage(row).contacts)continue;
    const valid=new Set((row.__evidence.saby.phones||[]).flatMap(phones));
    const added=phones(row["Телефон"]).filter(p=>!before.has(p)&&valid.has(p));
    if(added.length)appended[inn]=[...new Set([...(appended[inn]||[]),...added])];
  }
  // A new sweep can be constructed from a previous durable result.
  // Bulk provenance attests exactly which numbers were appended.
  for(const row of rows){
    const bulk=storedSabyBulkEvidence(row),visible=new Set(phones(row["Телефон"]));
    if(!bulk)continue;
    const keep=bulk.added_phones.filter(p=>visible.has(p));
    if(keep.length)appended[bulk.inn]=[...new Set([...(appended[bulk.inn]||[]),...keep])];
  }
  const touched=new Set(),external=Object.freeze({});
  function observeBulk(row){
    const v=storedSabyBulkEvidence(row);
    for(const p of v?.phone_claims||[]){add(p,row);touched.add(p);}
  }
  function blockBulkPhone(row,phone){
    const v=storedSabyBulkEvidence(row);
    if(!v?.added_phones.includes(phone))return;
    add(phone,row);add(phone,external);touched.add(phone);
  }
  function observe(row,record){
    const inn=sabyInn(row["ИНН"]);
    if(record?.identity?.verified!==true||record.identity.inn!==inn||
      !sabyNameMatches(row["Организация"],record.identity.name)||!isSabyProfileUrl(record.source_url)||
      record.contacts?.status!=="collected")return;
    for(const raw of record.contacts.phones||[])for(const p of phones(raw)){add(p,row);touched.add(p);}
  }
  function reconcile(row,before){
    if(row){
      const inn=sabyInn(row["ИНН"]),old=new Set(before||[]);
      const additions=phones(row["Телефон"]).filter(p=>!old.has(p));
      if(additions.length){
        appended[inn]=[...new Set([...(appended[inn]||[]),...additions])];
        for(const p of additions){add(p,row);touched.add(p);}
      }
    }
    const changed=new Set();let retracted=0;
    for(const p of touched){
      const claims=owners.get(p);
      if(!claims||claims.size<2)continue;
      for(const r of claims){
        const inn=sabyInn(r["ИНН"]),list=appended[inn]||[];
        if(!list.includes(p))continue;
        const old=parsePhoneEntries(r["Телефон"]),next=old.filter(e=>e.phone!==p);
        if(next.length!==old.length){
          r["Телефон"]=formatPhoneCell(next.map(render));changed.add(r);retracted++;
          noteSabyBulkPhoneConflict(r,p,claims.has(external)?"competing_registry_company_claim":"competing_regional_company_claim");
          const stored=r.__evidence?.saby;
          if(stored){
            const conflicts=Array.isArray(stored.phone_conflicts)?stored.phone_conflicts:[];
            if(!conflicts.some(x=>x.phone===p))stored.phone_conflicts=[...conflicts,{phone:p,
              reason:"competing_verified_or_existing_company_claim",source_url:stored.source_url}];
          }
        }
        const rest=list.filter(x=>x!==p);
        if(rest.length)appended[inn]=rest;else delete appended[inn];
      }
    }
    touched.clear();return {changed:[...changed],retracted};
  }
  for(const list of Object.values(appended))for(const p of list)touched.add(p);
  return {owners,observe,observeBulk,blockBulkPhone,reconcile,appended,initialReconciliation:()=>reconcile(null,[])};
}
