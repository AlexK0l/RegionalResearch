// Compose the actual existing verified same-card collector with the
// optional serial scheduler. This is intentionally not wired into
// production Stage12 until the large-fleet Excel path is validated.
import {collectSabySectionsOnExportCard,SabyReview} from "./sabyBrowser.js";
import {projectSaby187Acceptance} from "./sabyExportAcceptance.js";
import {sameSabyExportVerifiedOwner} from "./sabyExportOwnerRecovery.js";
import {sabyInn,sabyNameMatches} from "./sabyEnrichment.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_SELECTIVE_ROUTING_"+c);};
export function createSabySelectiveCardRouting({sourceRows,readEvidence,sectionsFor,persistRoute,persistCard,settings,
  collect=collectSabySectionsOnExportCard}={}){
  need(sourceRows instanceof Map&&settings&&[readEvidence,sectionsFor,persistRoute,persistCard,collect]
    .every(x=>typeof x==="function"),"CONFIG");
  const source=row=>{
    const r=sourceRows.get(row.inn);
    need(r&&sabyInn(r["ИНН"])===row.inn&&sabyNameMatches(r["Организация"],row.name),"ROW");
    return r;
  };
  const mask=row=>{
    const s=sectionsFor(source(row));
    need(s&&["contacts","financials","trucks"].every(k=>typeof s[k]==="boolean")&&
      [s.contacts,s.financials,s.trucks].some(Boolean),"SECTION_MASK");
    return {contacts:s.contacts,financials:s.financials,trucks:s.trucks,
      optimized:true,combinedDetails:true,fullCard:true,allVehicleCategories:true};
  };
  return {
    readEvidence,
    needsFleet:row=>mask(row).trucks,
    persistRoute,
    persistCard,
    async collectCard({owner,row,decision,card,page}){
      need(decision?.route==="card"&&sameSabyExportVerifiedOwner(owner,card?.owner)&&
        page?.url()===owner.source_url&&typeof card.verifyOwner==="function","OWNER");
      const original=source(row),sections=mask(row);
      // A caller cannot silently remove a required fleet section after
      // the route decision. Clone so no frozen input/checkpoint mutates.
      need(decision.needs_fleet===sections.trucks,"SECTION_CHANGED");
      const input=structuredClone(original),started=performance.now();
      if(sections.financials){
        input["Выручка последнего подтвержденного года"]="";
        input["Численность"]="";
      }
      try{
        const r=await collect(page,input,settings,sections,card);
        return projectSaby187Acceptance(r,input,Math.max(1,Math.round(performance.now()-started)),{requireRepairOwner:true});
      }catch(error){
        if(error instanceof SabyReview&&error.scope==="company")
          return {inn:row.inn,status:"review",reason:/^[a-z_]{1,70}$/.test(error.code||"")?error.code:"card_review",
            elapsed_ms:Math.max(1,Math.round(performance.now()-started))};
        throw error;
      }
    }
  };
}
