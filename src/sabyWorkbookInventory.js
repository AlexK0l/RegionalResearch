// Saby XLSX is a positive, first-party reported row inventory, not
// a promise that every vehicle is registered today or every model is
// present. Keep the existing stricter verified-card schema unchanged.
import {isSabyVehicleCategory,SABY_VEHICLE_CATEGORIES} from "./sabyVehicleInventory.js";
import {isSabyTruckVehicleLabel} from "./sabyVehicleLabels.js";
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const date=x=>typeof x==="string"&&Number.isFinite(Date.parse(x));
const norm=x=>typeof x==="string"?x.replace(/\s+/gu," ").trim():"";
const unknown=/^(?:нет данных|не указан[оа]?|неизвестн[оа]?|н\/д|n\/a|unknown|[-—]+|модель\s+(?:неизвестна|не указана|не определена)|(?:unknown|unspecified)\s+model)$/iu;
const known=x=>!!norm(x)&&!unknown.test(norm(x));
const count=x=>Number.isSafeInteger(x)&&x>=1&&x<10000;
const sourceText=x=>x===null||typeof x==="string"&&x.length>0&&x.length<=32767&&norm(x)===x;
const publication=x=>x===null||typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&date(x)&&
  new Date(x+"T00:00:00Z").toISOString().slice(0,10)===x;
export const SABY_WORKBOOK_FLEET_VERSION=1;
export function sabyWorkbookVehicleLabel(brand,model){
  // A known make without a known model is a known MAKE, not a model.
  if(!known(model))return null;
  const a=known(brand)?norm(brand):"",b=norm(model);
  const label=a&&b.toLowerCase()!==a.toLowerCase()&&!b.toLowerCase().startsWith(a.toLowerCase()+" ")?a+" "+b:b;
  // A numeric model code in the actual Model column is data, even
  // if Make is empty. It is not a guessed full make/model label and
  // does not change the old verified-card model validator.
  return isSabyTruckVehicleLabel(label)||!a&&/^\d{1,15}$/.test(b)?label:null;
}
export function normalizeSabyWorkbookFleet(raw){
  if(raw?.version!==SABY_WORKBOOK_FLEET_VERSION||raw.status!=="reported"||raw.source!=="SABY_XLSX"||
    !hex(raw.file_sha256)||!["automated","operator_supplied"].includes(raw.file_source)||
    !date(raw.imported_at)||!date(raw.owner_verified_at)||!count(raw.count)||
    !["not_checked","live_total_matched","live_index_matched"].includes(raw.count_basis)||
    !Array.isArray(raw.groups)||raw.groups.length<1||raw.groups.length>7)return null;
  const groups=[],seen=new Set();let total=0,models=0,years=0;
  for(const g of raw.groups){
    if(!isSabyVehicleCategory(g?.category)||seen.has(g.category)||!count(g.count)||
      !Array.isArray(g.vehicles)||g.vehicles.length!==g.count)return null;
    seen.add(g.category);total+=g.count;
    let model_rows=0,year_rows=0;const vehicles=[];
    for(const v of g.vehicles){
      if(!sourceText(v?.brand)||!sourceText(v?.model)||!publication(v?.published)||
        !(v.year===null||Number.isInteger(v.year)&&v.year>=1900&&v.year<=new Date().getUTCFullYear()+1))return null;
      const label=sabyWorkbookVehicleLabel(v.brand,v.model);
      if(v.label!==label)return null;
      if(label)model_rows++;if(v.year!==null)year_rows++;
      vehicles.push({brand:v.brand,model:v.model,label,year:v.year,published:v.published});
    }
    if(g.model_rows!==model_rows||g.year_rows!==year_rows)return null;
    models+=model_rows;years+=year_rows;
    groups.push({category:g.category,count:g.count,model_rows,year_rows,vehicles});
  }
  if(total!==raw.count||raw.model_rows!==models||raw.year_rows!==years)return null;
  groups.sort((a,b)=>SABY_VEHICLE_CATEGORIES.indexOf(a.category)-SABY_VEHICLE_CATEGORIES.indexOf(b.category));
  return {version:1,status:"reported",source:"SABY_XLSX",file_sha256:raw.file_sha256,file_source:raw.file_source,
    imported_at:raw.imported_at,owner_verified_at:raw.owner_verified_at,count_basis:raw.count_basis,
    count:total,model_rows:models,year_rows:years,groups};
}
const categories=groups=>groups.map(g=>[g.category,g.count]).sort((a,b)=>a[0].localeCompare(b[0]));
export function sabyWorkbookCountsAgree(reported,other){
  if(!reported||!other)return false;
  const n=other.count??other.announced_count,groups=other.categories??other.groups;
  return n===reported.count&&Array.isArray(groups)&&
    JSON.stringify(categories(reported.groups))===JSON.stringify(categories(groups));
}
export function buildSabyWorkbookFleet({observation,fileSource,importedAt,ownerVerifiedAt}={}){
  const f=observation?.fleet;
  const unavailable=reason=>({fleet:null,reason});
  if(!f||f.sheet_status!=="visible"||f.status==="unknown"||!f.exported_rows)return unavailable("fleet_not_reported");
  if(f.duplicate_vin_rows!==0||f.status==="duplicate_vehicle_id")return unavailable("duplicate_vehicle_id");
  if(f.status==="possibly_truncated"||!count(f.exported_rows))return unavailable("fleet_row_limit");
  if(!["exported","index_reconciled","index_reconciled_partial"].includes(f.status)||
    !Array.isArray(f.groups)||!f.groups.every(g=>Array.isArray(g.vehicles)))return unavailable("fleet_unusable");
  // Only an actual contemporaneous pre-submission live observation
  // is a count cross-check. Do not equate workbook publication dates,
  // historical observations, or manual file import time with live proof.
  const live=fileSource==="automated"&&observation.live_evidence?.phase!=="after_original_submission"?
    observation.live_evidence:null;
  const provisional={count:f.exported_rows,groups:f.groups};
  let basis="not_checked";
  if(live?.navigation_total!==null&&live?.navigation_total!==undefined){
    if(!Number.isSafeInteger(live.navigation_total)||live.navigation_total!==f.exported_rows)
      return unavailable("live_total_conflict");
    basis="live_total_matched";
  }
  if(live?.index){
    if(!sabyWorkbookCountsAgree(provisional,{count:live.index.count,categories:live.index.categories}))
      return unavailable("live_index_conflict");
    basis="live_index_matched";
  }
  const groups=f.groups.map(g=>{
    const vehicles=g.vehicles.map(v=>({brand:v.brand??null,model:v.model??null,
      label:sabyWorkbookVehicleLabel(v.brand,v.model),year:v.year??null,published:v.published??null}));
    return {category:g.category,count:g.count,model_rows:vehicles.filter(v=>v.label!==null).length,
      year_rows:vehicles.filter(v=>v.year!==null).length,vehicles};
  });
  const fleet=normalizeSabyWorkbookFleet({version:1,status:"reported",source:"SABY_XLSX",
    file_sha256:observation.file_sha256,file_source:fileSource,imported_at:importedAt,
    owner_verified_at:ownerVerifiedAt,count_basis:basis,count:f.exported_rows,
    model_rows:groups.reduce((n,g)=>n+g.model_rows,0),year_rows:groups.reduce((n,g)=>n+g.year_rows,0),groups});
  return fleet?{fleet,reason:"reported_rows"}:unavailable("fleet_unusable");
}
// An exactly 2500-row category in an uncorroborated export is a
// diagnostic suspicion, not an asserted provider limit or proof of loss.
// Preserve the positive source rows and request independent count review.
export function suspectedSabyWorkbookCategoryCap(fleet){
  if(fleet?.status!=="reported"||fleet.count_basis==="live_index_matched"||!Array.isArray(fleet.groups))return [];
  return fleet.groups.filter(g=>g?.count===2500&&Array.isArray(g.vehicles)&&g.vehicles.length===g.count)
    .map(g=>g.category).filter(isSabyVehicleCategory);
}
// Explicit first-party source counts and only known model labels.
// Unknown models are retained as individual rows in JSON and aggregated
// in the visible workbook. No inferred zero truck or trailer count.
export function sabyWorkbookFleetSummary(raw,limit=16000){
  const f=normalizeSabyWorkbookFleet(raw);
  if(!f)return "";
  const heading="по данным Excel Saby: "+f.count+" записей ТС; моделей указано "+f.model_rows+
    "; без подтверждённой модели "+(f.count-f.model_rows)+". ";
  const totals=f.groups.map(g=>g.category+" — "+g.count+" шт. (модели: "+g.model_rows+
    ", не указаны: "+(g.count-g.model_rows)+")").join("; ");
  const details=[];
  for(const g of f.groups){
    const map=new Map();
    for(const v of g.vehicles){
      const label=v.label?( /^\d{1,15}$/.test(v.label)&&!known(v.brand)?"модель "+v.label+", марка не указана":v.label):
        (known(v.brand)?"марка "+v.brand+", модель не указана":"модель не указана");
      const key=JSON.stringify([label,v.year]);map.set(key,(map.get(key)||0)+1);
    }
    details.push(g.category+": "+[...map].sort((a,b)=>a[0].localeCompare(b[0],"ru")).map(([k,n])=>{
      const [m,y]=JSON.parse(k);return m+(y===null?"":" ("+y+" г.)")+" — "+n+" шт.";
    }).join("; "));
  }
  const full=heading+totals+". "+details.join("; ");
  if(full.length<=limit)return full;
  const suffix="; полный перечень в JSON исследования";
  const base=heading+totals;
  if(base.length+suffix.length>=limit)return (base+suffix).slice(0,Math.max(0,limit));
  const tail=details.join("; ").slice(0,limit-base.length-suffix.length-2).split("; ").slice(0,-1).join("; ");
  return base+(tail?". "+tail:"")+suffix;
}
