// Recover useful source values from the operator-approved stopped
// experiment. Eight automated artifacts contain raw model/year rows
// and finance but only contact digests; never reconstruct contacts
// from hashes. Two independent original workbooks contain raw values.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {readSabySingleVisitTicket} from "./sabyExportSingleVisit.js";
import {SABY_RETIRED_ARSLAN,loadRetiredArslanPilot} from "./sabyRetiredArslanPilot.js";
import {SABY_EXPORT_REQUEST} from "./sabyExportPolicy.js";
import {buildSabyWorkbookFirstRecord,importSabyWorkbookBytes} from "./sabyWorkbookFirstRecord.js";
import {operatorFleetOwner} from "./sabyOperatorFleetAudit.js";
import {sabyEligibleRows,sabyInn,sabyNameMatches} from "./sabyEnrichment.js";
import {acceptedLegalStatusProof} from "./qualificationSafety.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_RETIRED_SEED_"+c);};
const sha=b=>createHash("sha256").update(b).digest("hex");
export function buildArchivedSabySeed({row,ticket,evidence,importedAt}={}){
  const t=ticket,e=evidence,o=e?.observation,v=e?.vehicle,c=e?.candidate;
  need(t?.state==="parsed"&&!t.file_source&&o?.id===t.id&&v?.id===t.id&&c?.id===t.id&&
    o.identity==="matched_export"&&o.file_sha256===t.file_sha256&&v.file_sha256===t.file_sha256&&
    c.file_sha256===t.file_sha256&&c.owner?.inn===t.owner.inn&&c.owner.kpp===t.owner.kpp&&
    c.owner.source_url===t.owner.source_url&&sabyNameMatches(c.owner.name,t.owner.name)&&
    /^[a-f0-9]{64}$/.test(e.vehicle_sha256||"")&&/^[a-f0-9]{64}$/.test(e.comparison_sha256||""),
    "ARCHIVED_OWNER");
  // The earlier journal already verified the raw XLSX. Construct a
  // source record from that exact retained projection, not a new
  // parsed receipt or a fresh owner observation.
  const owner={...t.owner,verified:true};
  const observation={identity:{status:"matched_export",inn:owner.inn,kpp:owner.kpp,name:owner.name},
    file_sha256:t.file_sha256,contacts:{phones:[],emails:[]},
    financials:{employees:o.employees??null,revenue_candidate:o.revenue_candidate??null},
    live_evidence:v.live_evidence,fleet:v.fleet};
  const plan=buildSabyWorkbookFirstRecord({row,owner,observation,ticket:t,importedAt,
    sections:{contacts:false,financials:true,trucks:true}});
  return {version:1,inn:owner.inn,route:"archived_export",reason:plan.reason,record:plan.record,
    provenance:{kind:"original_parsed_vehicle_evidence",ticket_id:t.id,file_sha256:t.file_sha256,
      vehicle_sha256:e.vehicle_sha256,comparison_sha256:e.comparison_sha256,
      raw_contact_values_retained:false,receipt_replay_authorized:false}};
}
function originalFile(root,inn,expected){
  const f=path.join(root,"operator-"+inn+".xlsx");
  need(fs.existsSync(f),"OPERATOR_FILE_REQUIRED_"+inn);
  const h=fs.openSync(f,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try{
    const stat=fs.fstatSync(h);
    need(stat.isFile()&&stat.size>0&&stat.size<=32*1024*1024,"FILE_SIZE");
    const b=fs.readFileSync(h);
    need(b.length===stat.size&&sha(b)===expected,"OPERATOR_FILE_HASH_"+inn);
    return b;
  }finally{fs.closeSync(h);}
}
export function loadRetiredWorkbookSeeds(root,result,{importedAt=new Date().toISOString()}={}){
  const x=loadRetiredArslanPilot(root),d=SABY_RETIRED_ARSLAN;
  const eligible=sabyEligibleRows(result,{includeAll:true,includeFinanceGaps:true,allCompanyFleets:true}).eligible;
  const rows=new Map(eligible.filter(e=>!acceptedLegalStatusProof(e.row)).map(e=>[sabyInn(e.row["ИНН"]),e.row]));
  const seeds=[],skipped=[];
  const attempt=(inn,build)=>{
    const row=rows.get(inn);
    if(!row)return;
    try{seeds.push(build(row));}
    catch(error){
      // Missing/changed original bytes are explicit preflight failures.
      // An actual changed legal identity is a company review, not
      // permission to transfer data or submit another Save.
      if(/^SABY_EXPORT_WORKBOOK_FIRST_(?:OWNER|ROW_KPP|STORED_OWNER)$/.test(error?.message||"")){
        skipped.push({inn,reason:"historical_owner_changed"});return;
      }
      throw error;
    }
  };
  for(const t of x.plan.settled)attempt(t.owner.inn,row=>
    buildArchivedSabySeed({row,ticket:t,evidence:readSabySingleVisitTicket(x.dir,t),importedAt}));
  for(const [inn,expected] of [[d.inn,d.operator_workbook_sha256],[d.large_fleet_inn,d.large_fleet_workbook_sha256]]){
    attempt(inn,row=>{
      const i=x.plan.ids.indexOf(inn);
      const owner=inn===d.inn?{...x.journal.ticket.owner,verified:true}:
        operatorFleetOwner({row:x.journal.pilot.cohort.selected[i].row,reference:x.journal.pilot.references[i],
          baseline:x.rows.baseline.get(inn),continuation:x.rows.continuation.get(inn)});
      const plan=importSabyWorkbookBytes({bytes:originalFile(root,inn,expected),row,owner,
        selection:SABY_EXPORT_REQUEST,importedAt,sections:{contacts:true,financials:true,trucks:true}});
      return {version:1,inn,route:"operator_supplied",reason:plan.reason,record:plan.record,
        provenance:{kind:"independent_operator_workbook",file_sha256:expected,
          historical_receipt_correlated:false,receipt_replay_authorized:false}};
    });
  }
  return {seeds,skipped,decision:x.decision};
}
