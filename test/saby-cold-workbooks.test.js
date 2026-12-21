import test from "node:test";
import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import {mkdtempSync,writeFileSync,mkdirSync,readFileSync,rmSync,existsSync} from "node:fs";
import os from "node:os";
import {join} from "node:path";
import XLSX from "xlsx";
import {createSabyExportQueue} from "../src/sabyExportQueue.js";
import {verifiedInnChecksum} from "../src/sabyMissingInnRecovery.js";
import {readSabyPublicProfile} from "../src/sabyPublicRegisteredIdentity.js";
import {parseSabyExportPilot} from "../src/sabyExportPilot.js";
import {continueCold} from "../scripts/saby-cold-continue.mjs";
import {openSabyStage12ExportStore} from "../src/sabyStage12ExportStore.js";
import {openSabyCompanyRegistry} from "../src/sabyCompanyRegistry.js";
import {planSabyLocalReceiptImport} from "../src/sabyStage12LocalReplay.js";
import {applySabyEnrichment} from "../src/sabyEnrichment.js";
import {reviewBatch} from "../scripts/saby-cold-workbooks.mjs";

const hash=x=>createHash("sha256").update(x).digest("hex"),digest=x=>hash(JSON.stringify(x));
const labels={
  13:["Восток, АО",'ПРОИЗВОДСТВЕННО-КОММЕРЧЕСКОЕ НЕПУБЛИЧНОЕ АКЦИОНЕРНОЕ ОБЩЕСТВО "ВОСТОК"'],
  26:["СДК, ООО","ООО Сибирская дорожная компания"],
  29:["ТНЗ, ЗАО","ЗАО Транспортный научный завод"],
  34:["Севмет, ЗАО","ЗАО Северный завод металлов"],
  96:["РТ, ООО","ООО Региональный транспорт"],
  108:["Спецмаш, ООО","ООО Специальные машины"],
  110:["ООО Альфа",'ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ "АЛЬФА"',"Альфа, ООО (Административное здание - бухгалтерия)"]
};
const ogrn="1027700132195";
const encode=(p,v)=>writeFileSync(p,Buffer.isBuffer(v)?v:typeof v==="string"?v:JSON.stringify(v));
const read=p=>JSON.parse(readFileSync(p));
function book(o,full,short){
  const b=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([["Наименование поля","Значение"],[],
    ["Полное название",full],["Краткое название",short],["ИНН",o.inn],["КПП",o.kpp],
    ["Численность сотрудников","12 чел."]]),"О компании");
  return XLSX.write(b,{type:"buffer",bookType:"xlsx",compression:true});
}
async function fixture(t,withFiles=false,{names=labels,ordered}={}){
  const dataRoot=mkdtempSync(join(os.tmpdir(),"rr-batch-"));
  t.after(()=>rmSync(dataRoot,{recursive:true,force:true}));
  const run=dataRoot+"/saby-cold/ryazan-20261217",stage=dataRoot+"/saby-staged-ryazan-20261217-row110";
  const reviews=dataRoot+"/saby-verified-ryazan-20261217";
  const id=randomUUID(),account=hash("fixture"),sweep=dataRoot+"/saby-native-exports/"+account+"/sweep-"+id;
  for(const d of [run,stage,sweep])mkdirSync(d,{recursive:true,mode:0o700});
  const root="9ea795f4-a439-466a-8358-a17dc1616502",revision="b9be031f89d467006cf441e98d1f67f04a864ea2";
  const plan=Array.from({length:413},(_,i)=>Array.from({length:10},(_,k)=>String(770000000+i)+k).find(verifiedInnChecksum));
  const input={region:"Рязанская область",final_result:{direct_buyers:plan.map((inn,i)=>
    ({"ИНН":inn,"Организация":names[i+1]?.[0]??"ООО Пример"})),intermediaries:[],leasing:[]},saby_deferred_inns:plan};
  const cp={...input,phase:"saby",source_mode:"saby",saby_whole_region_run:{root_source_id:root},
    saby_continuation_source_job_id:root,saby_continuation_root_job_id:root,saby_stats:{xlsxBlocked:true},
    saby_pass_state:{version:1,strategy:"full_card_v3",attempted:plan.slice(0,109).map(x=>"full:"+x),
      planned_inns:plan,xlsx_pipeline_id:id,phase_index:0}};
  encode(run+".json",{root,revision,account,input_hash:digest(input)});encode(run+"/input.json",input);
  encode(run+"/progress.json",{hash:digest(cp),cp});
  for(const f of ["result.json","result.xlsx","diagnostics.json"])encode(run+"/"+f,{ok:true});
  const q=createSabyExportQueue({persist:async()=>{}}),events=[];
  const selected=ordered??Array.from({length:109},(_,i)=>i+1).filter(n=>!names[n]).slice(0,61)
    .concat(Object.keys(names).map(Number)).sort((a,b)=>a-b);
  const files={};
  for(const row of selected){
    const inn=plan[row-1],kpp="770101001";
    const [name,full,short=name]=names[row]||["ООО Пример"];
    const owner={verified:true,name,inn,kpp,verified_at:new Date().toISOString(),
      source_url:"https://profile.saby.ru/page/contractor-info?id="+randomUUID()};
    const t=await q.reserve(owner,{format:"xlsx",sections:["О компании"],fleet_unavailable:true});
    const key=hash("receipt"+row);
    await q.submitted(t.id,key);
    for(const stage of ["save_click_start","save_click_returned"])
      events.push(JSON.stringify({event:"SABY_STAGE12_XLSX",at:Date.now(),stage,row,pass:"full"}));
    if(row!==110||!full)await q.ready(t.id,key);
    if(!full){
      const observation=withFiles?parseSabyExportPilot(book(owner,name,name),owner,t,{
        owner,observed_at:owner.verified_at,index:null,navigation_total:null,mode:"export_first_passive"
      }):{file_sha256:hash("data"+row),identity:{...owner,status:"matched_export"}};
      await q.parsed(t.id,key,observation);
      if(withFiles)encode(sweep+"/observation-"+t.id+".json",{version:1,id:t.id,receipt_key:key,
        sha:digest(observation),observation});
      continue;
    }
    const evidence={owner,observed_at:owner.verified_at,index:null,navigation_total:null,mode:"export_first_passive"};
    const prefix=kind=>sweep+"/"+kind+"-"+t.id+".json";
    const data=book(owner,full,short),sha256=hash(data);
    encode(prefix("supplement"),evidence);
    if(row!==110){
      await q.fallback(t.id,"parse_failed",{confirmedTerminal:true});
      const p=prefix("rejected");files[row]=p;
      encode(sweep+"/name-review-"+t.id+".xlsx",data);
      encode(p,{version:1,id:t.id,receipt_key:key,inn,reason:"SABY_EXPORT_IDENTITY_MISMATCH_FULL_SHORT_NAME",
        byte_count:data.length,file_sha256:sha256});
      continue;
    }
    const x={version:1,ticket_id:t.id,inn},r={receipt_key:hash("receipt108"),pending:false,ready:true,owner_matched:false};
    const ticket=await q.uncertain(t.id,"manual_review");
    encode(prefix("receipt-intent"),{...x,created_at:t.created_at,before:null,known:[r],excluded_receipt_keys:[r.receipt_key]});
    encode(prefix("receipt-pending"),{...x,mode:"pending_window_v1",after:[
      {receipt_key:key,ready:false,pending:true,owner_matched:false},r],receipt_key:key,notice:{state:"pending",owner_matched:false}});
    const hashes=["supplement","receipt-intent","receipt-pending"].map(k=>hash(readFileSync(prefix(k))));
    const binding=digest([root,digest(input),id,ticket,evidence,hashes]);
    const recoveryNames={id:t.id,receipt_key:key,saby_display:{inn,kpp,ogrn,method:"registered_public_requisites",
      match:"registered_full_name",private_pair_basis:"strict_private_block",full_name:full,public_title:short,card_title:short}};
    encode(stage+"/original.xlsx",data);
    encode(stage+"/receipt.json",{version:2,binding,sha256,recovery_names:recoveryNames,proof_hash:digest([binding,sha256,recoveryNames])});
  }
  encode(run+"/events.jsonl",events.join("\n"));encode(sweep+"/ledger.json",q.snapshot());
  const calls=[],reports=[];
  const readProfile=async(inn,kpp,source)=>{
    const row=plan.indexOf(inn)+1;
    calls.push(row);
    const [title,full]=names[row];
    const tab={url:()=>"https://saby.ru/profile/"+inn+"-"+kpp,goto:async url=>{
      assert.equal(url,tab.url());return {status:()=>200};
    },waitForTimeout:async()=>{},evaluate:async()=>({title,body:["Реквизиты","Название",full,"ИНН",inn,"КПП",kpp,"ОГРН",ogrn].join("\n")})};
    const browser={newContext:async opts=>{
      assert.equal(opts.acceptDownloads,false);assert.equal(opts.storageState.cookies.length,0);
      return {newPage:async()=>tab,on(){},route(){},routeWebSocket(){},close:async()=>{}};
    }};
    return readSabyPublicProfile(browser,inn,kpp,source);
  };
  return {options:{dataRoot,report:(event,x)=>reports.push([event,x]),readProfile},sweep,stage,reviews,calls,reports,files};
}
test("a saved receipt parses offline, six originals require exact Saby profile pairs, a rerun is entirely local",async t=>{
  const {options,sweep,calls,reports}=await fixture(t);
  const ledger=readFileSync(sweep+"/ledger.json");
  const offline=await reviewBatch({...options,readProfile:null});
  assert.deepEqual(offline.verified,[110]);assert.equal(offline.unresolved.length,6);
  assert.deepEqual(reports[0][1].queue_copy,{parsed:62,fallback:6,pending:0,other_unchanged:67});
  const real=await reviewBatch(options);
  assert.deepEqual(real.unresolved,[],JSON.stringify(reports));
  assert.deepEqual(calls,[13,26,29,34,96,108]);assert.equal(real.verified.length,7);
  const once=await reviewBatch({...options,readProfile:()=>assert.fail("no second request")});
  assert.equal(once.cached,6);assert.deepEqual(once.verified,real.verified);
  assert.deepEqual(readFileSync(sweep+"/ledger.json"),ledger);
  assert(!JSON.stringify(reports).includes(ogrn));
});
test("tampering with staged bytes, proof or the exact receipt never opens a profile",async t=>{
  for(const item of ["file","proof","receipt"]){
    const {options,stage,reviews,calls}=await fixture(t);
    const p=stage+"/receipt.json",m=read(p);
    if(item==="file")encode(stage+"/original.xlsx","foreign");
    if(item==="proof")m.recovery_names.saby_display.card_title="Другая, ООО";
    if(item==="receipt")m.binding=hash("other");
    encode(p,m);
    await assert.rejects(reviewBatch(options),/EXISTING/);assert.equal(calls.length,0);
    assert(!existsSync(reviews));
  }
});
test("profile disagreement, wrong OGRN checksum, unavailable page or other KPP never promotes a workbook",async t=>{
  const {options,reports}=await fixture(t);
  const mutations=[{official_name:"ООО Другое"},{public_short_name:"Другая, ООО"},
    {official_ogrn:"1027700132196"},{status:"review"},{official_kpp:"770201001"},{official_ogrn:""}];
  const r=await reviewBatch({...options,readProfile:async(...a)=>({...await options.readProfile(...a),...mutations.shift()})});
  assert.deepEqual(r.verified,[110]);assert.equal(r.unresolved.length,6);
  assert.equal(reports[1][1].reason,"public_full_differs");
});
test("a challenge stops requests without losing the verified offline file",async t=>{
  const {options}=await fixture(t);
  const r=await reviewBatch({...options,readProfile:async()=>({status:"review",reason:"public_page_challenge"})});
  assert.equal(r.profiles,1);assert.deepEqual(r.verified,[110]);assert.equal(r.unresolved.length,6);
});
test("a different archived receipt cannot authorize a Saby lookup",async t=>{
  const {options,files,calls}=await fixture(t);
  const file=files[13],r=read(file);r.receipt_key=hash("other");encode(file,r);
  await assert.rejects(reviewBatch(options),/DIAG_FILE_BINDING/);assert.deepEqual(calls,[]);
});

async function handoff(t){
  const fix=await fixture(t,true),{options,sweep}=fix,{dataRoot}=options;
  const folder=dataRoot+"/saby-cold/ryazan-20261217",dir=folder+"-continued";
  const {cp}=read(folder+"/progress.json"),s=cp.saby_pass_state;
  Object.assign(cp,{version:1,pipeline_version:1,stage11_completed:true,completed_stage:9,contact_stats:{},
    saby_completed_inns:[],saby_attempted_inns:s.planned_inns.slice(0,109)});
  cp.final_result.statistics=[];
  Object.assign(cp.saby_whole_region_run,{version:"owner_full_region_v1",region:cp.region,
    started_at:new Date().toISOString(),baseline:{eligible:413}});
  const marker={version:1,finished:true,status:"unavailable",code:"SABY_CATALOG_UI_BASELINE_UNSUPPORTED",operation:"BASELINE"};
  Object.assign(s,{xlsx_catalog_acquisition:marker,fleet_scope:"all_commercial_v1",fleet_categories:"all_vehicle_categories_v1",
    full_card_attempts:Object.fromEntries(s.attempted.map(k=>[k,{contacts:true,financials:true,trucks:true}])),
    xlsx_metrics:{acknowledged:68,parsed:61,rejected:6}});
  s.xlsx_owner_deferrals={["full:"+s.planned_inns[109]]:{count:1,operation:"finish"}};
  for(const ticket of read(sweep+"/ledger.json").items.filter(t=>t.state==="parsed")){
    const row=cp.final_result.direct_buyers.find(r=>r["ИНН"]===ticket.owner.inn);
    const {observation}=read(sweep+"/observation-"+ticket.id+".json");
    const {record}=planSabyLocalReceiptImport({row,transport:true,phoneOwners:new Map(),ticket,observation});
    assert.equal(applySabyEnrichment(row,record,{transport:true}).status,"ok");
  }
  encode(folder+"/progress.json",{hash:digest(cp),cp});
  encode(folder+"/pipeline.json",{id:s.xlsx_pipeline_id});
  const events=[{event:"SABY_CATALOG_AUTO_BATCH",stage:"catalog_cycle_not_admitted"},
    {event:"SABY_CATALOG_AUTO_COMPLETE",...marker}];
  encode(folder+"/events.jsonl",events.map(x=>JSON.stringify({at:Date.now(),...x})).join("\n")+"\n"+readFileSync(folder+"/events.jsonl"));
  openSabyCompanyRegistry({filename:folder+"/companies.sqlite",account:hash("fixture")}).close();
  await reviewBatch(options);
  const notices=[],calls=[];
  const opts={dataRoot,cfg:{SABY_LOGIN:"fixture",SABY_PASSWORD:"fixture",SABY_STAGE12_EXPORT_STATE_DIR:dataRoot+"/saby-native-exports"},
    revision:hash("new").slice(0,40),checkIdle:async()=>{},announce:(event,x)=>notices.push({event,x}),
    sessionRunner:async()=>{calls.push(true);throw Error("JOB_CANCELLED");}};
  return {...fix,opts,notices,folder,dir,calls,cp,ledger:sweep+"/ledger.json",s};
}

test("actual 109/413 continuation imports seven validated originals before any browser, preserves 61 and prohibits replay",async t=>{
  const {opts,folder,dir,calls,s,ledger,notices}=await handoff(t);
  const original=readFileSync(ledger),old=readFileSync(folder+"/progress.json");
  await assert.rejects(continueCold(opts),/JOB_CANCELLED|COLD_INCOMPLETE/);
  assert(calls.length>0);
  assert.deepEqual(readFileSync(folder+"/progress.json"),old);
  assert.deepEqual(readFileSync(dir+"/ledger.before.json"),original);
  const now=read(ledger),prior=JSON.parse(original),copy=read(dir+"/progress.json").cp;
  assert.equal(now.items.length,68);
  assert.equal(now.items.filter(t=>t.state==="parsed").length,68);
  assert.deepEqual(copy.saby_pass_state.attempted,s.attempted);
  assert.deepEqual(copy.saby_pass_state.planned_inns,s.planned_inns);
  assert.equal(copy.saby_pass_state.xlsx_pipeline_id,s.xlsx_pipeline_id);
  assert.equal(copy.saby_pass_state.xlsx_catalog_acquisition,undefined);
  assert.equal(copy.saby_pass_state.xlsx_local_imports,7);
  assert.deepEqual(copy.saby_pass_state.xlsx_owner_deferrals,s.xlsx_owner_deferrals);
  assert.equal(read(dir+"/intent.json").original_catalog.code,"SABY_CATALOG_UI_BASELINE_UNSUPPORTED");
  assert(notices.some(x=>x.event==="RESUME"&&x.x.attempts===109));
  const store=await openSabyStage12ExportStore({directory:opts.cfg.SABY_STAGE12_EXPORT_STATE_DIR,
    account:"fixture",sweepId:s.xlsx_pipeline_id});
  try{
    assert(store.canSave());
    for(const [i,ticket] of now.items.entries()){
      const before=prior.items[i];
      if(before.state==="parsed")assert.deepEqual(ticket,before);
      assert.equal(ticket.receipt_key,before.receipt_key);
      assert.deepEqual(store.ticketFor(ticket.owner.inn),ticket);
      assert.equal((await store.cached(ticket.owner.inn)).observation.file_sha256,ticket.file_sha256);
      const row=copy.final_result.direct_buyers.find(r=>r["ИНН"]===ticket.owner.inn);
      assert.equal(row.__evidence.saby.workbook_import.file_sha256,ticket.file_sha256);
      await assert.rejects(store.queue.reserve({...ticket.owner,verified:true},ticket.selected_request));
    }
  }finally{await store.close();}
  const n=calls.length;
  await assert.rejects(continueCold(opts),/ALREADY_LAUNCHED/);
  assert.equal(calls.length,n);
});

test("no profile or browser fallback when one of the offline proofs is missing or altered",async t=>{
  const {opts,ledger,reviews,calls,dir}=await handoff(t),before=readFileSync(ledger);
  const items=read(ledger).items;
  const file=reviews+"/"+items.find(x=>x.state==="fallback").id+".json";
  const record=read(file);
  rmSync(file);
  await assert.rejects(continueCold(opts),/REVIEW_SET/);
  assert(!existsSync(file));
  encode(file,{...record,observation:{}});
  await assert.rejects(continueCold(opts),/VERIFY_COPY/);
  assert(!calls.length&&!existsSync(dir));
  assert.deepEqual(readFileSync(ledger),before);
});

test("a busy account, nonempty catalog, corrupt previous observation or changed receipt cannot start a session",async t=>{
  const {opts,ledger,sweep,folder,calls,dir}=await handoff(t),before=readFileSync(ledger);
  const lock=sweep+"/../account.lock";
  encode(lock,"existing");
  await assert.rejects(continueCold(opts),/ACCOUNT_LOCKED/);
  assert.equal(readFileSync(lock,"utf8"),"existing");rmSync(lock);
  const log=folder+"/events.jsonl",events=readFileSync(log);
  encode(log,events+"\n"+JSON.stringify({event:"SABY_CATALOG_AUTO_BATCH",stage:"catalog_operation",operation:"SAVE"}));
  await assert.rejects(continueCold(opts),/CATALOG_NOT_EMPTY/);encode(log,events);
  const item=read(ledger).items.find(t=>t.state==="parsed"),file=sweep+"/observation-"+item.id+".json";
  const good=readFileSync(file);
  encode(file,{...read(file),sha:hash("wrong")});
  await assert.rejects(continueCold(opts),/OBSERVATION_HASH/);encode(file,good);
  const altered=read(ledger);
  altered.items.find(t=>t.state==="uncertain").receipt_key=hash("another");
  encode(ledger,altered);
  await assert.rejects(continueCold(opts));
  assert.deepEqual(read(ledger),altered);
  assert(!calls.length&&!existsSync(dir));encode(ledger,before);
});

test("a partial copy before commit is idempotent and a post-commit interruption never rewinds the account",async t=>{
  const {opts,dir,ledger,sweep,calls,stage}=await handoff(t),before=readFileSync(ledger);
  let checks=0;
  const stop=async()=>{if(++checks===2)throw Error("SERVICE_BUSY");};
  await assert.rejects(continueCold({...opts,checkIdle:stop}),/SERVICE_BUSY/);
  assert.deepEqual(readFileSync(ledger),before);
  const intent=read(dir+"/intent.json"),file="/observation-"+intent.changed[0]+".json";
  const staged=dir+"/local/"+hash("fixture")+"/sweep-"+intent.id;
  const candidate=readFileSync(staged+file);
  const archived=readFileSync(stage+"/original.xlsx");
  encode(stage+"/original.xlsx","foreign");
  await assert.rejects(continueCold(opts),/SOURCE_CHANGED/);
  assert.deepEqual(readFileSync(ledger),before);
  encode(stage+"/original.xlsx",archived);
  encode(sweep+file,"foreign");
  await assert.rejects(continueCold(opts),/FILE_CONFLICT/);
  assert.deepEqual(readFileSync(ledger),before);
  assert.equal(readFileSync(sweep+file,"utf8"),"foreign");
  encode(sweep+file,candidate);
  checks=-1;
  await assert.rejects(continueCold({...opts,checkIdle:stop}),/SERVICE_BUSY/);
  assert(!calls.length&&!existsSync(dir+"/resume-started.json"));
  const promoted=readFileSync(ledger);
  assert.equal(hash(promoted),intent.after);
  assert.deepEqual(readFileSync(sweep+file),candidate);
  const advanced=read(ledger);advanced.items[0].updated_at="2026-12-19T13:00:00.000Z";
  encode(ledger,advanced);
  await assert.rejects(continueCold(opts),/JOURNAL_ADVANCED/);
  assert.deepEqual(read(ledger),advanced);
  assert(!calls.length);
  encode(ledger,promoted);
  await assert.rejects(continueCold(opts),/JOB_CANCELLED|COLD_INCOMPLETE/);
  assert(calls.length>0);
  assert.deepEqual(readFileSync(ledger),promoted);
});

test("contradictory checkpoint owner refuses the entire transaction, including receipt 110",async t=>{
  const {opts,folder,cp,dir,calls,ledger}=await handoff(t),before=readFileSync(ledger);
  cp.final_result.direct_buyers[109]["КПП"]="770201001";
  encode(folder+"/progress.json",{hash:digest(cp),cp});
  await assert.rejects(continueCold(opts),/IMPORT_COUNT_6/);
  assert.deepEqual(readFileSync(ledger),before);
  assert(!calls.length&&!existsSync(dir));
});

test("live probe limits timings to appended rows, checks original bytes and never rewrites an active ledger",async t=>{
  const {runAudit}=await import("../scripts/saby-cold-live-audit.mjs");
  const {options:{dataRoot},sweep,calls}=await fixture(t);
  const old=dataRoot+"/saby-cold/ryazan-20261217",dir=old+"-continued";
  const revision="c704c1c01a23f52fd7e87a4fc3fe56a6a1d404f1",handoff=hash("bound");
  const id=read(old+"/progress.json").cp.saby_pass_state.xlsx_pipeline_id;
  mkdirSync(dir);encode(dir+".json",{...read(old+".json"),revision,handoff});
  encode(dir+"/resume-started.json",{revision,handoff,id});
  encode(dir+"/input.json",readFileSync(old+"/input.json"));
  const prefix=readFileSync(old+"/events.jsonl","utf8")+"\n";encode(old+"/events.jsonl",prefix);
  const suffix=[{event:"SABY_CATALOG_AUTO_BATCH",stage:"baseline_panel_proof",filter_count:1,region_present:false},
    {stage:"catalog_ready",history_attempted:true,history_hit:false},
    {stage:"own_card",history_enabled:true,history_origin_remembered:true},
    {stage:"query_proof",basis:"dispatched_and_changed"},{event:"name_evidence",part:"xlsx",reason:"ambiguous_about_labels"},
    {stage:"save_click_start"}].map((e,i)=>JSON.stringify({event:"SABY_STAGE12_XLSX",pass:"full",row:13,at:1e13+i,secret:"PRIVATE",...e})).join("\n");
  const content=prefix+suffix+'\n{"unfinished":';
  encode(dir+"/events.jsonl",content);
  const original=readFileSync(sweep+"/ledger.json");
  const x=runAudit(dataRoot);
  assert.equal(x.books.length,6);
  assert(x.books.every(v=>v.hash_and_owner_checked&&v.owner_match==="short"));
  assert.equal(x.snapshot.partial_tail,true);assert.equal(x.snapshot.repeated_rows_all,1);
  assert.equal(x.names.xlsx.ambiguous_about_labels,1);assert.equal(x.list.remembered,1);
  assert.equal(x.list.back_missed,1);assert.equal(x.requests.dispatched_and_changed,1);
  assert.equal(x.base.region_present,false);assert.equal(x.ledger.changed_during_read,false);
  assert.deepEqual(calls,[]);assert.doesNotMatch(JSON.stringify(x),/PRIVATE|Восток|[0-9]{9}/);
  assert.equal(readFileSync(dir+"/events.jsonl","utf8"),content);
  assert.deepEqual(readFileSync(sweep+"/ledger.json"),original);
  encode(dir+"/events.jsonl","X"+content);
  assert.throws(()=>runAudit(dataRoot),/PROBE_PREFIX/);
});

async function postflightFixture(t){
  const fix=await fixture(t);
  const {sweep,options:{dataRoot,readProfile}}=fix;
  const {inspectOrders}=await import("../scripts/saby-ryazan-cold.mjs");
  const {cp}=read(dataRoot+"/saby-cold/ryazan-20261217/progress.json");
  const s=cp.saby_pass_state,plan=s.planned_inns;
  const l=read(sweep+"/ledger.json");
  l.items=l.items.filter(t=>t.state!=="uncertain");
  encode(sweep+"/ledger.json",l);
  const orders=inspectOrders({SABY_STAGE12_EXPORT_STATE_DIR:dataRoot+"/saby-native-exports",SABY_LOGIN:"fixture"},s,plan);
  return {...fix,input:{dataRoot,sweep,cp,plan,trace:{cases:[]},orders,readProfile,guard:async()=>{}}};
}
test("a finished sweep can recover only corroborated originals into a separate idempotent result",async t=>{
  const {reviewedResult}=await import("../scripts/saby-cold-reviewed-result.mjs");
  const {input,sweep}=await postflightFixture(t);
  const original=digest(input.cp),before=readFileSync(sweep+"/ledger.json");
  const out=await reviewedResult(input);
  assert.equal(out.imported.length,6,JSON.stringify(out));
  assert.equal(out.delta.employees,6);
  assert.equal(out.new_orders,0);
  assert.equal(out.new_downloads,0);
  assert.equal(read(out.folder+"/result.json").final_result.direct_buyers[12]["Численность"],12);
  assert.deepEqual(readFileSync(sweep+"/ledger.json"),before);
  assert.equal(digest(input.cp),original);
  const second=await reviewedResult({...input,readProfile:()=>assert.fail("no second lookup")});
  assert.equal(second.folder,out.folder);assert.equal(second.profiles,0);
});
test("conflicting profile, changed receipt and busy guards cannot create a reviewed result",async t=>{
  const {reviewedResult}=await import("../scripts/saby-cold-reviewed-result.mjs");
  const {input,files}=await postflightFixture(t);
  await assert.rejects(reviewedResult({...input,guard:async()=>{throw Error("busy");}}),/busy/);
  const no=await reviewedResult({...input,readProfile:async(...a)=>({...await input.readProfile(...a),official_kpp:"777701002"})});
  assert.deepEqual(no.verified,[]);assert.equal(no.folder,undefined);
  encode(files[13],{...read(files[13]),file_sha256:hash("another file")});
  await assert.rejects(reviewedResult(input),/FILE_BINDING/);
});

import {postflightSafe,sampleNames} from "../scripts/saby-cold-postflight.mjs";
test("postflight refuses an active pass, an interrupted pass or a receipt whose state is not final",()=>{
  const ready={cp:{phase:"completed",saby_stats:{fullSweepCompleted:true}},
    report:{finished:true,revision:"c704c1c01a23f52fd7e87a4fc3fe56a6a1d404f1",prior_unchanged:true},
    trace:{unreadable:0,ui:{started:132,returned:132,repeated:0,unattributed:0}},
    orders:{tickets:132,acknowledged:132,parsed:129,rejected:3,pending:0,duplicate_inns:0,missing_name_files:0},
    catalog:{pending:false,restore_pending:false},ledger:{tickets:132,acknowledged:132,duplicate_owners:0,duplicate_receipts:0,changed_during_read:false}};
  assert.equal(postflightSafe(ready),true);
  for(const [section,changes] of [["cp",{phase:"saby"}],["cp",{saby_stats:{fullSweepCompleted:true,xlsxBlocked:true}}],
    ["report",{finished:false}],["report",{revision:"new"}],["report",{prior_unchanged:false}],
    ["trace",{unreadable:1}],["trace",{ui:{...ready.trace.ui,returned:131}}],["trace",{ui:{...ready.trace.ui,repeated:1}}],
    ["catalog",{restore_pending:true}],["catalog",{pending:true}],["orders",{pending:1}],["orders",{acknowledged:131}],
    ["orders",{rejected:2}],["orders",{missing_name_files:1}],["ledger",{changed_during_read:true}],
    ["ledger",{tickets:133}],["ledger",{duplicate_owners:1}],["ledger",{duplicate_receipts:1}],["ledger",{acknowledged:131}]])
    assert.equal(postflightSafe({...ready,[section]:{...ready[section],...changes}}),false,section+JSON.stringify(changes));
});
test("postflight only revisits distinct eligible name failures within the current plan; never probes an Excel rejection",()=>{
  const r={kind:"review",pass:"full",reason:"card_legal_name_unverified",detail:"ambiguous_about_labels",
    row:114,owner:{kpp_present:true,ip:false,ceased:false,head_tab:false,branch:false}};
  const cases=[r,r,{...r,row:132,kind:"xlsx"},{...r,row:118,detail:"other",card:r.detail},
    ...["ip","branch","ceased","head_tab"].map((k,i)=>({...r,row:10+i,owner:{...r.owner,[k]:true}})),
    {...r,row:0},{...r,row:414},{...r,row:1,pass:"retry"},{...r,row:12,owner:{}},{...r,row:13,detail:"other"},
    {...r,row:125},{...r,row:321},{...r,row:400}];
  assert.deepEqual(sampleNames(cases),[114,118,125,321]);
  assert.deepEqual(sampleNames(cases,[{row:114},{row:118}]),[125,321,400]);
});

import {describeStopped,stoppedReviewIssues,readEvents} from "../scripts/saby-cold-stopped.mjs";
import {inspectStoppedRun} from "../scripts/saby-cold-postflight.mjs";
import {summarize} from "../scripts/saby-cold-diagnostics.mjs";
import {inspectOrders,readProgress,assertCursor} from "../scripts/saby-ryazan-cold.mjs";
import {runAudit as liveAudit} from "../scripts/saby-cold-live-audit.mjs";
import {reviewedResult as makeReviewCopy} from "../scripts/saby-cold-reviewed-result.mjs";

test("stopped 411/413: 310 receipts, 296 parsed, 14 retained, corroborate only matching Saby originals in a partial copy", {timeout:120000},async t=>{
  const selected=Array.from({length:311},(_,i)=>i+1).filter(n=>n!==231);
  const review=[132,136,172,174,175,180,185,197,225,230,250,283,300,311];
  const fix=await fixture(t,true,{ordered:selected,names:Object.fromEntries(review.map(n=>[n,labels[26]]))});
  const {sweep,options:{dataRoot,readProfile}}=fix;
  const old=dataRoot+"/saby-cold/ryazan-20261217",dir=old+"-continued";
  const revision="c704c1c01a23f52fd7e87a4fc3fe56a6a1d404f1",handoff=hash("bound");
  const env={SABY_STAGE12_EXPORT_STATE_DIR:dataRoot+"/saby-native-exports",SABY_LOGIN:"fixture"};
  const cp=readProgress(old+"/progress.json"),s=cp.saby_pass_state,id=s.xlsx_pipeline_id,plan=s.planned_inns;
  s.attempted=plan.flatMap((x,i)=>[231,385].includes(i+1)?[]:["full:"+x]);
  s.xlsx_owner_deferrals={["full:"+plan[230]]:{count:2,operation:"prepare"},["full:"+plan[384]]:{count:2,operation:"prepare"}};
  cp.saby_stats={fullSweepCompleted:false,circuitOpen:true,xlsxBlocked:false,xlsxOwnerDeferred:true,
    phase:"full",passTotal:413,passProcessed:411};
  assertCursor(cp,cp.saby_continuation_root_job_id,plan);
  mkdirSync(dir);
  encode(dir+".json",{...read(old+".json"),revision,handoff});
  encode(dir+"/resume-started.json",{revision,handoff,id});
  encode(dir+"/input.json",readFileSync(old+"/input.json"));
  encode(dir+"/pipeline.json",{id});encode(dir+"/progress.json",{hash:digest(cp),cp});
  const result={region:cp.region,final_result:cp.final_result,saby_stats:cp.saby_stats};
  encode(dir+"/result.json",result);
  const log=readFileSync(old+"/events.jsonl","utf8")+"\n";
  encode(old+"/events.jsonl",log.split("\n").slice(0,136).join("\n")+"\n");
  const tail=[{event:"SABY_SECTION_PLAN",phase:"full",scheduled:413,visited:411},
    {event:"failed",row:231,operation:"prepare",failure:{code:"timeout"}},
    {event:"SABY_STAGE12_OWNER_QUEUE_DEFERRED",row:231,operation:"prepare"},
    {event:"SABY_STAGE12_XLSX",stage:"export_owner_proof_missing",row:385,reason:"scoped_identity_missing"},
    {event:"failed",row:385,operation:"prepare",failure:{code:"SABY_EXPORT_KPP_OR_SCOPED_OWNER_UNVERIFIED"}},
    {event:"SABY_STAGE12_OWNER_QUEUE_DEFERRED",row:385,operation:"prepare"},
    {event:"SABY_STAGE12_OWNER_QUEUE_HELD",phase:"full"}];
  encode(dir+"/events.jsonl",log+tail.map(e=>JSON.stringify({at:Date.now(),...e})).join("\n")+"\n");
  const orders=inspectOrders(env,s,plan),trace=summarize(dir+"/events.jsonl");
  const catalog={pending:false,restore_pending:false},snapshot=liveAudit(dataRoot);
  const report={finished:false,revision,prior_unchanged:true,unreadable_events:0,...trace,orders:orders.summary,
    receipts:orders.rows,individual_save_clicks:trace.ui,catalog,progress:{phase:"saby",full:411,retry:0,attempts:411}};
  encode(dir+"/diagnostics.json",report);
  const messages=[];
  const opts={dir,env,cp,plan,orders,catalog,report,trace,snapshot,announce:(k,v)=>messages.push([k,v])};
  assert.equal(postflightSafe({...opts,orders:orders.summary,ledger:snapshot.ledger}),false);
  const partial=await inspectStoppedRun(opts);
  assert.deepEqual(partial.unvisited,[231,385]);assert.equal(partial.pause,"owner_retry_budget");
  assert.equal(partial.full,411);assert.equal(partial.unique,411);assert.equal(partial.retry,0);
  assert.equal(messages.find(x=>x[0]==="IMPORTS")[1].checked,296);
  assert.doesNotMatch(JSON.stringify(messages),/\d{9}|@|https?:|Сибирская/);
  const before=readFileSync(sweep+"/ledger.json");
  const input={cp,dataRoot,sweep,plan,partial,orders,trace,guard:async()=>{},readProfile:async(...a)=>{
    const data=await readProfile(...a);
    return plan.indexOf(a[0])===131?{...data,official_kpp:"777701002"}:data;
  }};
  const out=await makeReviewCopy(input);
  assert.equal(out.imported.length,13,JSON.stringify(out));
  assert.equal(out.unresolved.length,1);assert.equal(out.unresolved[0].row,132);
  assert.equal(out.profiles,14);assert.equal(out.new_orders,0);assert.equal(out.new_downloads,0);
  assert.equal(read(out.folder+"/result.json").review.pass_finished,false);
  const book=XLSX.readFile(out.folder+"/result.xlsx");
  assert.equal(XLSX.utils.sheet_to_json(book.Sheets["Проверка выгрузок"]).length,14);
  assert.match(book.Sheets["Статус прохода"].B2.v,/не завершён/);
  const again=await makeReviewCopy(input);
  assert.equal(again.folder,out.folder);assert.equal(again.profiles,1);
  assert.deepEqual(readFileSync(sweep+"/ledger.json"),before);
  assert.deepEqual(readProgress(dir+"/progress.json"),cp);
  assert.deepEqual(read(dir+"/result.json"),result);
  const params={...opts,events:readEvents(dir+"/events.jsonl"),input:read(dir+"/input.json"),result,revision,
    snapshot:snapshot.snapshot,ledger:snapshot.ledger};
  assert.deepEqual(stoppedReviewIssues(params),[]);
  for(const [target,changes,reason] of [
    ["result",{final_result:{}},"result"],["ledger",{duplicate_receipts:1},"ledger"],
    ["catalog",{restore_pending:true},"catalog_pending"],["snapshot",{partial_tail:true},"journal"],
    ["report",{prior_unchanged:false},"exit_report"],["report",{revision:"old"},"exit_report"],
    ["report",{receipts:[]},"report_receipts"],["orders",{summary:{...orders.summary,pending:1}},"nonterminal_or_missing"],
    ["cp",{saby_stats:{xlsxBlocked:true}},"receipt_guard"]]){
    assert(stoppedReviewIssues({...params,[target]:{...params[target],...changes}}).includes(reason),reason);
  }
  const bad=structuredClone(params.events);bad[1].row=2;
  assert(stoppedReviewIssues({...params,events:bad}).includes("save_rows"));
  const stopped=await inspectStoppedRun({...opts,snapshot:{...snapshot,ledger:{...snapshot.ledger,changed_during_read:true}}});
  assert.equal(stopped,null);assert.deepEqual(messages.at(-1),["OFFLINE_ONLY",{issues:["ledger"],new_orders:0}]);
});
test("attempts need not equal unique companies and a late error is not itself a stop reason",()=>{
  const plan=["a","b","c","d"],orders={rows:[{row:3,state:"parsed"}]},events=[{event:"failed",row:4,failure:{code:"timeout"}}];
  const cp={phase:"saby",saby_stats:{browserError:"SABY_BROWSER_UNAVAILABLE"},
    saby_pass_state:{attempted:["full:a","full:c","retry:c"],phase_index:1}};
  const {progress}=describeStopped({cp,plan,orders,events});
  assert.equal(progress.pause,"browser");assert.deepEqual(progress.unvisited,[2,4]);
  assert.equal(progress.full,2);assert.equal(progress.retry,1);assert.equal(progress.unique,2);
});
