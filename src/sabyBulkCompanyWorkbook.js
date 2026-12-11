// Read the actual standard Saby company-list XLSX. This is a separate
// data source, not a contractor workbook or evidence of live ownership.
import XLSX from "xlsx";
import {createHash} from "node:crypto";
import {checkSabyExportZip} from "./sabyExportWorkbook.js";
import {verifiedInnChecksum} from "./sabyMissingInnRecovery.js";
import {parsePhoneEntries} from "./phoneExport.js";
import {normalizeEmail} from "./emailContact.js";

export const SABY_BULK_COLUMNS=Object.freeze([
  "Название","ИНН","КПП","Адрес","Фамилия руководителя","Имя руководителя",
  "Отчество руководителя","Вид деятельности","Количество сотрудников","Телефоны",
  "email","Выручка","Стоимость","Идентификатор ЭДО","ОКПО","Рег. номер ПФ",
  "Код филиала","Сайт","ЕГАИС","GLN","ОГРН"
]);
const need=(ok,c)=>{if(!ok)throw Error("SABY_BULK_"+c);};
const label=x=>String(x??"").trim();
const unique=x=>[...new Set(x)];
export function validSabyBulkOgrn(ogrn,inn){
  if(ogrn==="")return true;
  if(!(inn.length===10?/^\d{13}$/:/^\d{15}$/).test(ogrn)||/^0+$/.test(ogrn))return false;
  return Number(BigInt(ogrn.slice(0,-1))%(inn.length===10?11n:13n)%10n)===Number(ogrn.slice(-1));
}
const nonnegative=x=>/^\d+$/.test(label(x))&&Number.isSafeInteger(Number(x))?Number(x):null;
export function bulkContacts(raw){
  // The actual 4,107-row export uses commas, including a cell longer
  // than the CRM's presentation limit. Keep the whole raw cell as well
  // as every independently normalized candidate; don't truncate at 20.
  const phones=unique(label(raw["Телефоны"]).split(/[,;\r\n]+/).flatMap(x=>parsePhoneEntries(x).map(p=>p.phone)));
  const emails=unique(label(raw.email).split(/[,;\r\n]+/).map(normalizeEmail).filter(Boolean));
  return {phones,emails};
}
export function normalizeSabyBulkRow(raw,{fleetFiltered=false}={}){
  need(raw&&Object.keys(raw).length===SABY_BULK_COLUMNS.length&&
    SABY_BULK_COLUMNS.every(k=>Object.hasOwn(raw,k)),"COLUMNS");
  const inn=label(raw["ИНН"]),kpp=label(raw["КПП"]),name=label(raw["Название"]),ogrn=label(raw["ОГРН"]);
  need(verifiedInnChecksum(inn)&&name&&name.length<=1000&&
    (inn.length===10?/^\d{9}$/.test(kpp):kpp==="")&&
    validSabyBulkOgrn(ogrn,inn),"IDENTITY");
  return {inn,kpp,name,ogrn,raw,
    ...bulkContacts(raw),employees:nonnegative(raw["Количество сотрудников"]),
    revenue_rub:nonnegative(raw["Выручка"]),revenue_year:null,
    // A selected positive filter is an operator-attested list membership,
    // not proof of an individual inventory, zero, or a fresh card route.
    fleet_status:fleetFiltered?"filter_positive":"unknown",fleet_count:null,
    route:null,verified_at:null};
}
export function parseSabyBulkCompanyWorkbook(bytes,{fleetFiltered=false,rawRows=false}={}){
  need(typeof fleetFiltered==="boolean","FILTER");
  checkSabyExportZip(bytes);
  const book=XLSX.read(bytes,{type:"buffer",cellFormula:true,cellHTML:false,cellStyles:false,cellDates:false});
  need(book.SheetNames.length===1&&book.SheetNames[0]==="Таблица"&&
    !book.Workbook?.Sheets?.[0]?.Hidden,"SHEET");
  const sheet=book.Sheets["Таблица"],rows=new Map();
  // Never rely on declared !ref: Saby's individual templates have
  // historically understated their actual populated range.
  for(const [key,c] of Object.entries(sheet)){
    if(key.startsWith("!"))continue;
    need(/^[A-Z]{1,3}[1-9]\d{0,4}$/.test(key),"ADDRESS");
    const {r,col}=(()=>{const x=XLSX.utils.decode_cell(key);return {r:x.r,col:x.c};})();
    need(r<=10000&&col<SABY_BULK_COLUMNS.length,"BOUNDS");
    need(c.f===undefined&&c.F===undefined&&c.t!=="e"&&
      (c.v==null||typeof c.v==="string"&&c.v.length<=32767||
        typeof c.v==="number"&&Number.isSafeInteger(c.v)),"CELL");
    if(!rows.has(r))rows.set(r,Array(SABY_BULK_COLUMNS.length).fill(null));
    rows.get(r)[col]=c.v??null;
  }
  const header=rows.get(0)?.map(label);
  need(header&&header.length===SABY_BULK_COLUMNS.length&&
    new Set(header).size===header.length&&SABY_BULK_COLUMNS.every(k=>header.includes(k)),"HEADER");
  const result=[],seen=new Set();
  for(const [i,cells] of [...rows].sort((a,b)=>a[0]-b[0])){
    if(i===0||cells.every(c=>label(c)===""))continue;
    const raw=Object.fromEntries(header.map((k,j)=>[k,cells[j]]));
    if(rawRows){result.push(raw);continue;}
    const r=normalizeSabyBulkRow(raw,{fleetFiltered}),key=r.inn+":"+r.kpp;
    need(!seen.has(key),"DUPLICATE_IDENTITY");seen.add(key);result.push(r);
  }
  need(result.length>0&&result.length<=10000,"ROW_COUNT");
  return {digest:createHash("sha256").update(bytes).digest("hex"),rows:result};
}
