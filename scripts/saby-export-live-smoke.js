#!/usr/bin/env node
// Explicit Linux/VPS live smoke, isolated from production jobs/SQLite.
// Run only from a separate clean checkout after the operator stops the
// service and confirms no other browser/export is using the account.
import fs from "node:fs/promises";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {withSabyBrowser,openSabyExportCard,readSabyExportCardEvidence} from "../src/sabyBrowser.js";
import {validateSabyExportPilot,parseSabyExportPilot,summarizeSabyExportPilot} from "../src/sabyExportPilot.js";
import {createHash} from "node:crypto";
import {sabyInn} from "../src/sabyEnrichment.js";
import {createSabySerialExportAdapter} from "../src/sabyExportSerialAdapter.js";
import {runSabyExportPipeline} from "../src/sabyExportPipeline.js";

const need=(ok,code)=>{if(!ok)throw Error("SABY_EXPORT_SMOKE_"+code);};
const argv=process.argv.slice(2),has=x=>argv.includes("--"+x);
const arg=x=>argv.find(a=>a.startsWith("--"+x+"="))?.slice(x.length+3);
const root=path.resolve(fileURLToPath(new URL("..",import.meta.url)));
const smokeSamples=[{inn:"0275009544",name:"Башнефтегеофизика, АО"},
  {inn:"1000002634",name:"Кемь-ЛЕС, ООО"}];
function command(program,args){
  const r=spawnSync(program,args,{encoding:"utf8",timeout:10000});
  need(r.status===0&&!r.error,"GUARD");return r.stdout.trim();
}
function guard(){
  need(process.platform==="linux"&&has("idle-confirmed")&&has("exclusive-session-confirmed")&&has("live-confirmed"),"OPT_IN");
  const state=command("systemctl",["show","regionalresearch","-p","LoadState","-p","ActiveState"]).split(/\r?\n/);
  need(state.includes("LoadState=loaded")&&state.includes("ActiveState=inactive"),"SERVICE_NOT_STOPPED");
  need(command("git",["-C",root,"status","--porcelain","--untracked-files=normal"])==="","CHECKOUT_NOT_CLEAN");
  need(command("git",["-C",root,"rev-parse","HEAD"])===arg("expected-sha"),"CODE_REVISION");
  need(path.isAbsolute(process.env.SABY_PROFILE_DIR||"")&&process.env.SABY_HEADLESS!=="true","PROFILE_OR_DISPLAY");
}
async function atomicJson(dir,name,value,{exclusive=false}={}){
  const dest=path.join(dir,name),temp=path.join(dir,name+".tmp");
  let h;
  try{
    h=await fs.open(temp,"wx",0o600);await h.writeFile(JSON.stringify(value,null,2)+"\n");await h.sync();await h.close();h=null;
    if(exclusive){await fs.link(temp,dest);await fs.unlink(temp);}
    else await fs.rename(temp,dest);
    const d=await fs.open(dir,"r");try{await d.sync();}finally{await d.close();}
  }finally{await h?.close().catch(()=>{});await fs.unlink(temp).catch(()=>{});}
}
async function main(){
  if(has("help")){console.log("Live isolated smoke only: --live-confirmed --idle-confirmed --exclusive-session-confirmed --expected-sha=<SHA> --out=/private/new-directory [--first-unbaselined-smoke]");return;}
  guard();
  const out=arg("out");
  need(path.isAbsolute(out||""),"OUTPUT");
  const dest=path.resolve(out);
  const profile=await fs.realpath(process.env.SABY_PROFILE_DIR);
  need((await fs.stat(profile)).isDirectory(),"PROFILE_MISSING");
  const parent=await fs.realpath(path.dirname(dest));
  const canonical=path.join(parent,path.basename(dest));
  const inside=(base,file)=>file===base||file.startsWith(base+path.sep);
  need(![root,profile,"/opt/regionalresearch"].some(base=>inside(base,canonical)),"OUTPUT_SCOPE");
  await fs.mkdir(dest,{mode:0o700}); // never overwrite or automatically resume a prior run
  const pilotPath=arg("pilot-file");
  let pilot=null,pilotSha=null;
  if(pilotPath){
    need(path.isAbsolute(pilotPath)&&path.dirname(await fs.realpath(pilotPath))===parent&&
      /^pilot-\d+\.json$/.test(path.basename(pilotPath)),"PILOT_PATH");
    const bytes=await fs.readFile(pilotPath);
    need(bytes.length<=32*1024*1024,"PILOT_SIZE");
    pilot=validateSabyExportPilot(JSON.parse(bytes.toString("utf8")));
    pilotSha=createHash("sha256").update(bytes).digest("hex");
  }
  const samples=pilot?pilot.cohort.selected.map(e=>({inn:sabyInn(e.row["ИНН"]),name:String(e.row["Организация"]).trim()})):smokeSamples;
  const sourceRows=new Map((pilot?.cohort.selected||[]).map(e=>[sabyInn(e.row["ИНН"]),e.row]));
  const references=new Map((pilot?.references||[]).map(e=>[e.inn,e]));
  const supplements=new Map();
  const started=performance.now(),events=[],observations=[];
  const log=e=>{events.push(e);console.log("[SABY_EXPORT_SMOKE_TIMING] "+JSON.stringify(e));};
  await atomicJson(dest,"run.json",{version:1,commit:arg("expected-sha"),max_pending:1,companies:samples.map(x=>x.inn),pilot_sha256:pilotSha},{exclusive:true});
  const result=await withSabyBrowser(async({page,settings})=>{
    const adapter=createSabySerialExportAdapter({page,exclusiveSession:true,
      allowFirstUnbaselinedSmoke:has("first-unbaselined-smoke"),
      openVerifiedCard:async r=>{
        const card=await openSabyExportCard(page,r,settings,pilot?{sourceRow:sourceRows.get(r.inn),onEvent:log}:{});
        if(pilot)supplements.set(r.inn,await readSabyExportCardEvidence(page,card,{onEvent:log}));
        return card;
      },onEvent:log});
    return runSabyExportPipeline({companies:samples,adapter,maxPending:1,onDiagnostic:log,
      ...(pilot?{parse:(bytes,owner,ticket)=>parseSabyExportPilot(bytes,owner,ticket,supplements.get(owner.inn))}:{}),
      persistLedger:async ledger=>atomicJson(dest,"ledger.json",ledger),
      persistObservation:async(ticket,o)=>{
        const summary={id:ticket.id,inn:ticket.owner.inn,file_sha256:o.file_sha256,
          selected_request:ticket.selected_request,identity:o.identity.status,
          phones:o.contacts.phones.length,emails:o.contacts.emails.length,
          employees:o.financials.employees,revenue_candidate:o.financials.revenue_candidate,
          fleet:{status:o.fleet.status,sheet_status:o.fleet.sheet_status,exported_rows:o.fleet.exported_rows,model_rows:o.fleet.model_rows}};
        // Counts and candidate evidence only. No raw contact values,
        // vehicle identifiers, workbook files or production CRM writes.
        if(pilot){
          summary.quality=summarizeSabyExportPilot(o,references.get(ticket.owner.inn));
          // Retain every original model/year row in a private file.
          // No VIN, GRZ, raw phone/email values or other workbook sheets.
          await atomicJson(dest,"vehicle-evidence-"+ticket.id+".json",{
            id:ticket.id,inn:ticket.owner.inn,file_sha256:o.file_sha256,
            live_evidence:o.live_evidence,fleet:o.fleet
          },{exclusive:true});
          supplements.delete(ticket.owner.inn);
        }
        await atomicJson(dest,"observation-"+ticket.id+".json",summary,{exclusive:true});
        observations.push(summary);
      }
    });
  },{env:{...process.env,SABY_SMOKE_ONLY:"true",SABY_HEADLESS:"false",SABY_STAGE12_ENABLED:"false",
    ...(pilot?{SABY_REUSE_CATALOG_HISTORY_ENABLED:"true"}:{})},acceptDownloads:true});
  const report={version:1,commit:arg("expected-sha"),wall_ms:Math.round(performance.now()-started),
    max_pending:1,pilot_sha256:pilotSha,stopped:result.stopped,states:result.ledger.items.map(t=>({inn:t.owner.inn,state:t.state,reason:t.reason})),
    review:result.review,unprocessed:result.unprocessed,observations,events,production_sqlite_writes:0,openai_requests:0};
  await atomicJson(dest,"report.json",report,{exclusive:true});
  console.log("[SABY_EXPORT_SMOKE_RESULT] "+JSON.stringify(report));
  if(result.stopped||observations.length!==samples.length||result.ledger.items.some(t=>t.state!=="parsed"))process.exitCode=2;
}
main().catch(e=>{console.error("[SABY_EXPORT_SMOKE_FAILED] "+
  (/^SABY_EXPORT_[A-Z_]+$/.test(e?.message||"")?e.message:"REDACTED_FAILURE"));process.exitCode=2;});
