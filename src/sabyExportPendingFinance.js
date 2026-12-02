// Optional, read-only finance observation WHILE the exact new receipt
// is pending in the normal history UI. Do not mount widgets, scroll,
// switch tabs, close history, change route or issue another export.
import {validSabyFinancialEvidence} from "./sabyFinancials.js";
import {safeSabyNavigationUrl} from "./sabyVisitPolicy.js";
import {sabyNameMatches} from "./sabyEnrichment.js";
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const sameOwner=(a,b)=>a&&b?.verified===true&&a.inn===b.inn&&a.kpp===b.kpp&&
  /^\d{9}$/.test(a.kpp||"")&&safeSabyNavigationUrl(a.source_url)===a.source_url&&
  b.source_url===a.source_url&&sabyNameMatches(a.name,b.name);
function validProof(ticket,p,key,latest){
  if(!ticket||![1,2].includes(p?.version)||p.ticket_id!==ticket.id||!hex(key)||p.receipt_key!==key||
    !sameOwner(ticket.owner,p.owner))return null;
  const times=[ticket.owner.verified_at,ticket.created_at,p.owner.verified_at,p.observed_at,latest].map(Date.parse);
  if(!times.every(Number.isFinite)||!times.every((n,i)=>i===0||n>=times[i-1])||
    times[3]-times[1]>90000||times[3]-times[0]>180000)return null;
  if(p.version===2){
    const recorded=Date.parse(p.receipt_durable_at);
    if(!Number.isFinite(recorded)||recorded<times[1]||recorded>times[2])return null;
  }
  const fin=validSabyFinancialEvidence(p.financials);
  return fin?.revenue_rub!=null?fin:null;
}
export async function observeSabyPendingFinance({ticket,receiptKey,readVisible,now=()=>new Date().toISOString()}={}){
  if(!["reserved","submitted"].includes(ticket?.state)||!hex(receiptKey)||typeof readVisible!=="function"||
    ticket.state==="submitted"&&(ticket.receipt_key!==receiptKey||!Number.isFinite(Date.parse(ticket.updated_at))))return null;
  const durable=ticket.state==="submitted";
  const result=await readVisible();
  const financials=validSabyFinancialEvidence(result?.financials);
  if(financials?.revenue_rub==null)return null;
  const proof={version:durable?2:1,ticket_id:ticket.id,receipt_key:receiptKey,
    ...(durable?{receipt_durable_at:ticket.updated_at}:{}),
    owner:structuredClone(result.owner),observed_at:now(),financials};
  return validProof(ticket,proof,receiptKey,proof.observed_at)?proof:null;
}
export function combineSabyPendingFinance(ticket,preFinancials,proof,exportStaff=null){
  if(!["ready","parsed"].includes(ticket?.state)||ticket.file_source==="operator_supplied")return null;
  const base=validSabyFinancialEvidence(preFinancials);
  if(base?.revenue_rub!=null)return null;
  const pending=validProof(ticket,proof,ticket.receipt_key,ticket.updated_at);
  if(!pending)return null;
  const staff=[base?.employees,pending.employees,exportStaff].filter(Number.isSafeInteger);
  if(new Set(staff).size>1)return null;
  return {status:"collected",revenue_rub:pending.revenue_rub,revenue_year:pending.revenue_year,
    ...(base?.employees!=null||pending.employees!=null?{employees:base?.employees??pending.employees}:{})};
}
// The original pre-Save proof remains immutable. This separate receipt-
// bound observation can only add the missing annual value, never change
// the pre-submission fleet index or reinterpret a historical receipt.
export function attachSabyPendingFinance(observation,ticket,proof){
  if(!observation||observation.identity?.status!=="matched_export"||
    observation.identity.inn!==ticket?.owner?.inn||observation.identity.kpp!==ticket.owner.kpp||
    !sabyNameMatches(ticket.owner.name,observation.identity.name))return observation;
  const financials=combineSabyPendingFinance(ticket,observation.live_evidence?.financials,proof,observation.financials?.employees??null);
  if(!financials)return observation;
  return {...observation,live_evidence:{...observation.live_evidence,financials,pending_finance_proof:structuredClone(proof)}};
}
