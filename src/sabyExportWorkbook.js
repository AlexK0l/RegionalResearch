// Read-only projection of ONLY the two requested Saby contractor export sheets.
// File name is never identity proof. This module returns candidate evidence,
// not a CRM write, a live-card attestation or an inferred zero fleet.
import XLSX from "xlsx";
import {createHash} from "node:crypto";
import {inflateRawSync} from "node:zlib";
import {sabyInn} from "./sabyEnrichment.js";
import {parsePhoneEntries} from "./phoneExport.js";
import {sameSabyExplicitLegalForm,sabyAnchoredHeadNames} from "./sabyOfficialHeadMatch.js";
import {sameRegisteredName} from "./sabyRegisteredName.js";
import {matchedSabyNativeReportNames} from "./sabyNativeRegisteredNames.js";
import {parseSabyMoneyRub} from "./sabyFinancials.js";
import {isSabyTruckVehicleLabel} from "./sabyVehicleLabels.js";
import {isSabyVehicleCategory,verifiedSabyVehicleFleet,verifiedSabyVehiclePartial}
  from "./sabyVehicleInventory.js";

import {SABY_EXPORT_SHEETS,normalizeSabyExportSelection} from "./sabyExportPolicy.js";
export {SABY_EXPORT_SHEETS} from "./sabyExportPolicy.js";
const [ABOUT,FLEET]=SABY_EXPORT_SHEETS;
const MAX_ROWS=10000,MAX_COLS=64,MAX_FILE=32*1024*1024,MAX_EXPANDED=128*1024*1024;
// Do not attach raw labels to a thrown error, log, diagnostic or ticket.
// Only the live parser can consume this exact error's labelled pair once.
const rejectedLabels=new WeakMap();
export function takeSabyRejectedLabels(error){
  const pair=rejectedLabels.get(error);
  rejectedLabels.delete(error);
  return pair;
}
const fail=code=>{throw Error("SABY_EXPORT_"+code);};
const need=(ok,code)=>{if(!ok)fail(code);};
const norm=v=>typeof v==="string"?v.replace(/\s+/gu," ").trim():
  typeof v==="number"&&Number.isFinite(v)?String(v):"";
const blank=v=>v==null||v==="";
const int=(v,limit)=>/^\d+$/.test(norm(v))&&Number.isSafeInteger(Number(norm(v)))&&
  Number(norm(v))<=limit?Number(norm(v)):null;
const unique=a=>[...new Set(a)];
const digest=b=>createHash("sha256").update(b).digest("hex");

// Constrain the ZIP central directory before invoking the existing
// workbook dependency. Real exports are ordinary non-ZIP64 XLSX files.
// Reject encrypted, oversized, duplicate, traversal and embedded-code
// entries rather than attempting to repair arbitrary archives.
export function checkSabyExportZip(input){
  need(Buffer.isBuffer(input)&&input.length>=22&&input.length<=MAX_FILE,"FILE_SIZE");
  let end=-1;
  for(let i=input.length-22;i>=Math.max(0,input.length-65557);i--){
    if(input.readUInt32LE(i)===0x06054b50&&i+22+input.readUInt16LE(i+20)===input.length){end=i;break;}
  }
  need(end>=0,"ZIP_END");
  const count=input.readUInt16LE(end+10),size=input.readUInt32LE(end+12);
  let p=input.readUInt32LE(end+16),total=0;
  need(!input.readUInt16LE(end+4)&&!input.readUInt16LE(end+6)&&
    count===input.readUInt16LE(end+8)&&count>=1&&count<=1000&&p+size===end,"ZIP_DIRECTORY");
  const names=new Set();
  for(let i=0;i<count;i++){
    need(p+46<=end&&input.readUInt32LE(p)===0x02014b50,"ZIP_ENTRY");
    const flags=input.readUInt16LE(p+8),method=input.readUInt16LE(p+10);
    const packed=input.readUInt32LE(p+20),unpacked=input.readUInt32LE(p+24);
    const n=input.readUInt16LE(p+28),extra=input.readUInt16LE(p+30),comment=input.readUInt16LE(p+32);
    const offset=input.readUInt32LE(p+42);
    need(!(flags&1)&&[0,8].includes(method)&&
      input.readUInt16LE(p+34)===0&&p+46+n+extra+comment<=end&&
      offset+30<=end&&input.readUInt32LE(offset)===0x04034b50,"ZIP_ENTRY");
    const name=input.toString("utf8",p+46,p+46+n);
    need(name.length>0&&name.length<=512&&!names.has(name)&&
      !/[\\\u0000-\u001f]/u.test(name)&&!name.startsWith("/")&&!name.includes(":")&&
      !name.split("/").includes("..")&&
      !/(?:vbaProject|activeX|embeddings|externalLinks)/i.test(name),"ZIP_MEMBER");
    names.add(name);
    total+=unpacked;
    const localName=input.readUInt16LE(offset+26),localExtra=input.readUInt16LE(offset+28);
    need(unpacked<=MAX_EXPANDED&&total<=MAX_EXPANDED&&packed<=MAX_FILE&&
      offset+30+localName+localExtra+packed<=end&&
      input.toString("utf8",offset+30,offset+30+localName)===name,"ZIP_BOUNDS");
    // The central directory can lie about inflated size. Verify each
    // entry under its declared hard output bound before XLSX decodes it.
    const dataStart=offset+30+localName+localExtra;
    need(input.readUInt16LE(offset+8)===method&&
      input.readUInt16LE(offset+6)===flags,"ZIP_LOCAL_HEADER");
    if(method===0)need(packed===unpacked,"ZIP_LENGTH");
    else {
      let inflated;
      try{inflated=inflateRawSync(input.subarray(dataStart,dataStart+packed),
        {maxOutputLength:Math.max(1,unpacked)});}
      catch{fail("ZIP_INFLATE");}
      need(inflated.length===unpacked,"ZIP_LENGTH");
    }
    p+=46+n+extra+comment;
  }
  need(p===end&&names.has("[Content_Types].xml")&&names.has("xl/workbook.xml"),"ZIP_WORKBOOK");
}

function readSheet(book,name,{required=false}={}){
  const sheet=book.Sheets?.[name];
  const meta=book.Workbook?.Sheets?.find(x=>x.name===name);
  if(!sheet){need(!required,"SHEET_REQUIRED");return {status:"missing",rows:[]};}
  need(meta&&[undefined,0,1,2].includes(meta.Hidden),"SHEET_METADATA");
  // Actual Saby files preserve the original *template* dimension:
  // e.g. A1:K2 even when the XML contains hundreds of fleet rows.
  // Never use !ref as a read cap or discard real cells outside it.
  // Derive the sparse projection from the actual bounded cell addresses.
  const rows=[];
  for(const [key,cell] of Object.entries(sheet)){
    if(key.startsWith("!"))continue;
    need(/^[A-Z]{1,3}[1-9]\d*$/.test(key)&&!cell.f&&!cell.F&&
      cell.t!=="e"&&cell.t!=="b","SHEET_CELL");
    const pos=XLSX.utils.decode_cell(key);
    need(pos.r<=MAX_ROWS&&pos.c<MAX_COLS,"SHEET_RANGE");
    if(blank(cell.v))continue;
    need(["string","number"].includes(typeof cell.v)&&
      (typeof cell.v==="string"?cell.v.length<=32767:Number.isFinite(cell.v)),"CELL_VALUE");
    if(!rows[pos.r])rows[pos.r]=[];
    rows[pos.r][pos.c]=cell.v;
  }
  for(let i=0;i<rows.length;i++)if(!rows[i])rows[i]=[];
  if(!rows.length){need(!required,"SHEET_REQUIRED");return {status:"empty",rows:[]};}
  if(meta.Hidden){need(!required,"HIDDEN_IDENTITY");return {status:"hidden",rows};}
  return {status:"visible",rows};
}
function fields(rows){
  need(norm(rows[0]?.[0])==="Наименование поля"&&norm(rows[0]?.[1])==="Значение","FIELD_HEADER");
  const map=new Map();
  let active=null;
  for(const r of rows.slice(1)){
    if(!r.some(v=>!blank(v))){active=null;continue;}
    const name=norm(r[0]),value=norm(r[1]);
    if(name){
      if(!map.has(name))map.set(name,[]);
      const entry={values:[],extra:false};
      map.get(name).push(entry);active=entry;
    }
    if(!active)continue;
    if(value)active.values.push(value);
    if(r.slice(2).some(v=>!blank(v)))active.extra=true;
  }
  return map;
}
function one(map,name,required=false){
  const entries=map.get(name);
  if(!entries){need(!required,"FIELD_REQUIRED");return null;}
  need(entries.length===1&&entries[0].values.length===1&&!entries[0].extra,"FIELD_AMBIGUOUS");
  return entries[0].values[0];
}
function block(map,name){
  const entries=map.get(name);
  if(!entries)return [];
  need(entries.length===1&&!entries[0].extra&&entries[0].values.length<=200,"CONTACT_BLOCK");
  return entries[0].values;
}
function columns(rows,labels){
  const header=(rows[0]||[]).map(norm);
  need(header.length<=MAX_COLS,"TABLE_HEADER");
  return Object.fromEntries(labels.map(k=>{
    const idx=header.map((v,i)=>v===k?i:-1).filter(i=>i>=0);
    need(idx.length===1,"TABLE_HEADER");
    return [k,idx[0]];
  }));
}
function staff(v){
  const value=norm(v).replace(/\s+чел\.?$/u,"").replace(/\s+/gu,"");
  return int(value,10000000);
}
function publicationDate(v){
  const m=/^(\d{2})\.(\d{2})\.(\d{4})$/.exec(norm(v));
  if(!m)return null;
  const iso=m[3]+"-"+m[2]+"-"+m[1],d=new Date(iso+"T00:00:00Z");
  return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===iso?iso:null;
}
function modelLabel(brand,model){
  const unknown=/^(?:нет данных|не указан[оа]?|неизвестн[оа]?|н\/д|n\/a|unknown|[-—]+)$/iu;
  const missingModel=/^(?:модель\s+(?:неизвестна|не указана|не определена)|(?:unknown|unspecified)\s+model)$/iu;
  // Actual manually retrieved export (2026-12-01) contains an explicitly
  // unknown model alongside a genuine make. Preserve both source values
  // and its year/vehicle count, but never claim a complete model row.
  if(unknown.test(norm(model))||missingModel.test(norm(model)))return null;
  const a=unknown.test(norm(brand))?"":norm(brand),b=norm(model);
  const label=a&&b&&b.toLowerCase()!==a.toLowerCase()&&
    !b.toLowerCase().startsWith(a.toLowerCase()+" ")?a+" "+b:b||a;
  // Preserve the actual separate source values even when neither is a
  // usable model. Never replace a numeric code with a guessed make.
  return isSabyTruckVehicleLabel(label)?label:null;
}
function readFleet(sheet,expectedIndex,nowYear){
  // Saby's reduced export keeps all template sheets in the XLSX package.
  // Distinguish a hidden header-only template from an absent/empty sheet
  // for diagnostics, without treating any of them as verified zero.
  const out={status:"unknown",sheet_status:sheet.status,exported_rows:0,model_rows:0,year_rows:0,groups:[],
    publication_dates:{},invalid_dates:0,duplicate_vin_rows:0,inventory:null,partial:null};
  if(sheet.status!=="visible"){
    // Hidden templates may contain headers, not a proof of absence.
    need(!sheet.rows.slice(1).some(r=>r.some(v=>!blank(v))),"HIDDEN_FLEET_DATA");
    return out;
  }
  const c=columns(sheet.rows,["Категория","Марка","Модель","Год выпуска","VIN номер","Данные опубликованы"]);
  const groups=new Map(),vins=new Set();
  for(const row of sheet.rows.slice(1)){
    if(!row.some(v=>!blank(v)))continue;
    const category=norm(row[c["Категория"]]);
    need(isSabyVehicleCategory(category),"FLEET_CATEGORY");
    const vin=norm(row[c["VIN номер"]]).toUpperCase();
    if(vin&&vins.has(vin))out.duplicate_vin_rows++;
    if(vin)vins.add(vin);
    const brand=norm(row[c["Марка"]]),model=norm(row[c["Модель"]]);
    const label=modelLabel(brand,model),yearValue=int(row[c["Год выпуска"]],nowYear+1);
    const year=yearValue!==null&&yearValue>=1900?yearValue:null;
    const published=publicationDate(row[c["Данные опубликованы"]]);
    if(published)out.publication_dates[published]=(out.publication_dates[published]||0)+1;
    else out.invalid_dates++;
    if(!groups.has(category))groups.set(category,{category,count:0,model_rows:0,year_rows:0,vehicles:[]});
    const group=groups.get(category);
    group.count++;out.exported_rows++;
    if(label){group.model_rows++;out.model_rows++;}
    if(year!==null){group.year_rows++;out.year_rows++;}
    // Do not persist VIN, GRZ, pledge numbers or other unrelated details.
    group.vehicles.push({brand:brand||null,model:model||null,label,year,published});
  }
  out.groups=[...groups.values()];
  if(!out.exported_rows)return out;
  out.status=out.exported_rows>=MAX_ROWS?"possibly_truncated":"exported";
  if(out.duplicate_vin_rows)out.status="duplicate_vehicle_id";
  // A separately verified live index can authorize reconciled groups,
  // but a spreadsheet row count by itself cannot. Production integration
  // must additionally bind that live index to the same submission ticket.
  if(expectedIndex&&out.status==="exported"){
    const categories=out.groups.map(({category,count})=>({category,count}));
    const index=verifiedSabyVehiclePartial({status:"partial",announced_count:expectedIndex.count,
      categories:expectedIndex.categories,groups:[]});
    if(index&&index.categories.length===categories.length&&index.categories.every(g=>
      categories.some(x=>x.category===g.category&&x.count===g.count))){
      const complete=out.groups.filter(g=>g.model_rows===g.count&&g.count<=5000)
        .map(g=>({category:g.category,count:g.count,vehicles:g.vehicles.map(v=>({model:v.label,year:v.year}))}));
      out.inventory=verifiedSabyVehicleFleet({status:"verified",count:out.exported_rows,groups:complete});
      out.partial=out.inventory?null:verifiedSabyVehiclePartial({status:"partial",
        announced_count:out.exported_rows,categories,groups:complete});
      out.status=out.inventory?"index_reconciled":"index_reconciled_partial";
    }
  }
  return out;
}

// Expects the legal identity from the caller's verified card/submission.
// Offline CLI callers provide a reference identity, not live proof.
export function parseSabyExportWorkbook(book,expected,{nowYear=new Date().getUTCFullYear(),expectedFleetIndex=null,expectedSelection=null}={}){
  const inn=sabyInn(expected?.inn),name=norm(expected?.name);
  // With no requisites sheet, an independently verified card INN/KPP/name
  // is mandatory. A filename or INN alone is not sufficient owner proof.
  need(inn&&inn.length===10&&name&&/^\d{9}$/.test(expected?.kpp||""),"EXPECTED_LEGAL_ENTITY");
  need(Array.isArray(book.SheetNames)&&book.SheetNames.length<=100&&
    new Set(book.SheetNames).size===book.SheetNames.length,"SHEET_NAMES");
  if(expectedSelection!==null){
    const selection=normalizeSabyExportSelection(expectedSelection);
    need(selection&&Array.isArray(book.Workbook?.Sheets),"FILE_SELECTION");
    const metas=book.Workbook.Sheets;
    need(metas.length===book.SheetNames.length&&new Set(metas.map(s=>s.name)).size===metas.length&&
      metas.every(s=>book.SheetNames.includes(s.name)&&[undefined,0,1,2].includes(s.Hidden)),"FILE_SELECTION");
    const visible=metas.filter(s=>!s.Hidden).map(s=>s.name);
    need(visible.length===selection.sections.length&&selection.sections.every(s=>visible.includes(s)),"FILE_SELECTION");
    // A positive independent index contradicts an About-only unavailable
    // selection. Never reinterpret that as a confirmed zero inventory.
    need(!(selection.fleet_unavailable&&expectedFleetIndex?.count>0),"FLEET_SELECTION_CONFLICT");
  }
  const about=fields(readSheet(book,ABOUT,{required:true}).rows);
  const aInn=one(about,"ИНН",true),kpp=one(about,"КПП",true);
  // OGRN may be absent from the selected sheet. Never copy the caller's
  // OGRN into an export observation or consult an unrequested sheet.
  const ogrn=one(about,"ОГРН");
  const fullName=one(about,"Полное название",true),shortName=one(about,"Краткое название",true);
  // Distinguish invalid or contradictory fields without logging the
  // actual name or registration numbers. No weakening of owner proof.
  need(aInn===inn,"IDENTITY_MISMATCH_INN");
  need(kpp===expected.kpp,"IDENTITY_MISMATCH_KPP");
  need(ogrn===null||(/^\d{13}$/.test(ogrn)&&(!expected.ogrn||expected.ogrn===ogrn)&&
    (!expected.saby_display?.ogrn||expected.saby_display.ogrn===ogrn)),"IDENTITY_MISMATCH_OGRN");
  const independentlyRegistered=matchedSabyNativeReportNames(expected,fullName,shortName);
  if(!sameRegisteredName(fullName,shortName)&&!independentlyRegistered){
    // Diagnostic only. No raw captions or identifiers in the exception.
    // These flags never relax the rejection or authorize an alias.
    const error=Error("SABY_EXPORT_IDENTITY_MISMATCH_FULL_SHORT_NAME");
    try{
      error.nameReview=Object.freeze({
        owner_match:sameRegisteredName(name,shortName)?"short":sameRegisteredName(name,fullName)?"full":"neither",
        explicit_form_match:sameSabyExplicitLegalForm(fullName,shortName),
        abbreviation_pattern:sabyAnchoredHeadNames(fullName,shortName),
        ogrn_present:ogrn!==null
      });
    }catch{/* Preserve the original rejection even for unusual text. */}
    rejectedLabels.set(error,Object.freeze({inn,kpp,ogrn,full:fullName,short:shortName}));
    throw error;
  }
  need(sameRegisteredName(name,shortName)&&sameRegisteredName(name,fullName)||independentlyRegistered,"IDENTITY_MISMATCH_EXPECTED_NAME");
  const rawPhones=block(about,"Телефоны"),rawEmails=block(about,"Электронная почта");
  const phones=unique(rawPhones.flatMap(v=>
    /^[+78][\d ().-]{10,30}$/.test(v)&&v.replace(/\D/g,"").length===11?
      parsePhoneEntries(v).map(x=>x.phone):[]));
  const emails=unique(rawEmails.map(v=>v.toLowerCase()).filter(v=>/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(v)));
  const contacts={status:phones.length||emails.length?"candidates":"missing",phones,emails,
    phone_rows:rawPhones.length,email_rows:rawEmails.length};
  const employeeText=one(about,"Численность сотрудников"),employees=staff(employeeText);
  let employeeRange=null;
  if(employees===null&&employeeText){
    const m=/^([\d ]+)\s*[-–—]\s*([\d ]+)\s*чел\.?$/u.exec(norm(employeeText));
    const min=m?int(m[1].replace(/\s/gu,""),10000000):null,max=m?int(m[2].replace(/\s/gu,""),10000000):null;
    if(min!==null&&max!==null&&min<=max)employeeRange={min,max,display:norm(employeeText),status:"range_only"};
  }
  // The About banner is rounded and has no independently aligned fiscal
  // year. Retain the displayed value and precision ONLY as a candidate.
  // Never synthesize a more precise amount or a year, even when a legacy
  // full-card workbook happens to contain other sheets.
  let revenueCandidate=null;
  const banners=[...about.keys()].filter(k=>/^Выручка\s*:/iu.test(k));
  if(banners.length===1&&about.get(banners[0]).length===1&&!about.get(banners[0])[0].extra){
    const banner=banners[0];
    const m=/^Выручка\s*:\s*[\d ]+(?:[.,](\d+))?\s*(млрд|млн|тыс)?\s*₽$/iu.exec(banner);
    const rub=parseSabyMoneyRub(banner);
    if(m&&rub!==null&&rub>0){
      const scale=m[2]?.toLowerCase();
      const multiplier=scale==="млрд"?1e9:scale==="млн"?1e6:scale==="тыс"?1e3:1;
      revenueCandidate={display_rub:rub,precision_rub:Math.max(1,multiplier/10**(m[1]?.length||0)),
        year:null,status:"year_unconfirmed",source:"about_banner"};
    }
  }
  return {version:2,identity:{status:"matched_export",inn,kpp,ogrn,
    name:independentlyRegistered?name:shortName,
    basis:independentlyRegistered?"about_inn_kpp_independent_registered_names":"about_inn_kpp_name",
    ...(independentlyRegistered?{reported_full_name:fullName,reported_short_name:shortName}:{})},
    contacts,financials:{employees,revenue:null,revenue_candidate:revenueCandidate,
      ...(employeeRange?{employee_range:employeeRange}:{})},
    fleet:readFleet(readSheet(book,FLEET),expectedFleetIndex,nowYear)};
}

export function parseSabyExportXlsx(buffer,expected,options={}){
  checkSabyExportZip(buffer);
  // SheetJS 0.18.5 attaches mutable ZIP cursor fields (l, chk,
  // read_shift, write_shift) to its input Buffer. Preserve the original
  // bytes AND object for repeated receipt validation and operator handoff.
  const file_sha256=digest(buffer);
  let book;
  try{
    book=XLSX.read(Buffer.from(buffer),{type:"buffer",sheets:SABY_EXPORT_SHEETS,cellFormula:true,
      cellHTML:false,cellStyles:false,cellNF:false,cellDates:false,bookVBA:false});
  }catch{fail("WORKBOOK_READ");}
  return {...parseSabyExportWorkbook(book,expected,options),file_sha256};
}
