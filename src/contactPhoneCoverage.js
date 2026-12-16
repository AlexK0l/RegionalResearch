import {parsePhoneEntries} from "./phoneExport.js";
const SECTIONS=["direct_buyers","intermediaries","leasing"];
const txt=x=>String(x??"").trim();
function rowsOf(result){
  return SECTIONS.flatMap(sheet=>(Array.isArray(result?.[sheet])?result[sheet]:[]).map(row=>({sheet,row})));
}
function grade(row){
  return txt(row?.__final_grade||row?.["Основание"]).toUpperCase().slice(0,1);
}
// Actual phone coverage, never substitute "contact ok" (which may be
// email-only). No source lookup and no mutation.
export function contactPhoneCoverage(result){
  const overall={rows:0,with_phone:0,without_phone:0,without_phone_with_inn:0,
    without_phone_without_inn:0},by_grade={},by_sheet={};
  const count=(target,row,has)=>{
    target.rows=(target.rows||0)+1;
    target.with_phone=(target.with_phone||0)+Number(has);
    target.without_phone=(target.without_phone||0)+Number(!has);
    target.without_phone_with_inn=(target.without_phone_with_inn||0)+
      Number(!has&&/^\d{10}(?:\d{2})?$/.test(txt(row["ИНН"])));
    target.without_phone_without_inn=(target.without_phone_without_inn||0)+
      Number(!has&&!/^\d{10}(?:\d{2})?$/.test(txt(row["ИНН"])));
  };
  for(const {row,sheet} of rowsOf(result)){
    const has=parsePhoneEntries(row["Телефон"]).length>0;
    const g=["A","B","C"].includes(grade(row))?grade(row):"other";
    if(!by_grade[g])by_grade[g]={};
    if(!by_sheet[sheet])by_sheet[sheet]={};
    count(overall,row,has);count(by_grade[g],row,has);count(by_sheet[sheet],row,has);
  }
  return {...overall,by_grade,by_sheet};
}
