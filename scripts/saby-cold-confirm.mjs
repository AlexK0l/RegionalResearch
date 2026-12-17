// Sidecar for the pinned cold run. No continuation, export session or store writer.
// The launcher exposes private readers only in a disposable git archive.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {channel} from "node:diagnostics_channel";
import {fileURLToPath} from "node:url";
import {setTimeout as sleep} from "node:timers/promises";
import {fault,summarize} from "./saby-cold-diagnostics.mjs";
import * as cold from "./saby-ryazan-cold.mjs";
import {sabyRegistryAccount} from "../src/sabyCompanyRegistry.js";
import {catalogAccountPending} from "../src/sabyBulkCatalogAcquisition.js";
import {catalogRestorePending} from "../src/sabyBulkCatalogRuntime.js";
import {readSabyStage12LocalReceipts} from "../src/sabyStage12ExportStore.js";
import {projectSabyAtomicOwner} from "../src/sabyExportAtomicSnapshot.js";
import {parseSabyExportPilot} from "../src/sabyExportPilot.js";
import {takeSabyRejectedLabels} from "../src/sabyExportWorkbook.js";
import {withSabyBrowser} from "../src/sabyBrowser.js";
import {openCatalogDocument,captureCatalogBaseline,readCatalogState,isCatalogRoute} from "../src/sabyBulkCatalogUi.js";
import {waitDirectCatalog,readDirectSabyCatalog,directResultScope,clickDirectResult,DIRECT_CATALOG_INPUT} from "../src/sabyDirectSearchCatalog.js";
import {readSabyIndividualOwner,classifySabyIndividualOwner} from "../src/sabyIndividualLookup.js";
import {scanSabyPrivateRegistryOwner,privateSabyOwnerPair} from "../src/sabyPublicIdentityFallback.js";
import {sameRegisteredName} from "../src/sabyRegisteredName.js";

const app="/opt/regionalresearch",dir=app+"/data/saby-cold/ryazan-20261217";
const root="9ea795f4-a439-466a-8358-a17dc1616502",rev="b9be031f89d467006cf441e98d1f67f04a864ea2";
const mismatch="SABY_EXPORT_IDENTITY_MISMATCH_FULL_SHORT_NAME";
const digest=b=>createHash("sha256").update(b).digest("hex");
const check=(ok,code)=>{if(!ok)throw Error("COLD_"+code);};
const emit=(event,values)=>fs.writeSync(1,"DIAG_"+event+" "+JSON.stringify(values)+"\n");
const code=x=>typeof x==="string"&&/^[a-zA-Z][a-zA-Z_0-9]{0,90}$/.test(x)&&!/\d{6}/.test(x)?x:"unknown";
const get=file=>JSON.parse(fs.readFileSync(file));
const uniq=a=>[...new Set(a)];
function counts(arr){
  const out=Object.create(null);
  for(const x of arr)out[x]=(out[x]||0)+1;
  return out;
}

// Count one final review per ordinal/pass, not every trace of its exception.
export function classify(trace){
  const unique=kind=>[...new Map(trace.cases.filter(c=>c.kind===kind&&Number.isInteger(c.row)&&
    c.row>0&&c.row<=413&&["full","retry"].includes(c.pass)).map(c=>[c.row+"/"+c.pass,c])).values()];
  const reviews=unique("review"),names=reviews.filter(c=>c.reason==="card_legal_name_unverified");
  const xlsx=unique("xlsx");
  const target=names.filter(c=>c.pass==="full"&&c.owner?.pair==="unique_requisite_pair"&&
    c.owner.name_match===false&&c.owner.kpp_present===true&&!c.owner.ip&&!c.owner.branch&&!c.owner.ceased&&
    !c.owner.head_tab&&c.card==="no_requisite_block"&&c.card_check==="saby_private_conflict");
  const breakdown=items=>({visits:items.length,companies:uniq(items.map(x=>x.row)).length,
    full:items.filter(x=>x.pass==="full").length,retry:items.filter(x=>x.pass==="retry").length,
    reasons:counts(items.map(x=>code(x.detail||x.reason)))});
  return {reviews:counts(reviews.map(c=>code(c.reason))),names:breakdown(names),xlsx:breakdown(xlsx),
    cohort:target.map(x=>x.row),catalog:trace.cases.filter(c=>c.kind==="catalog").map(x=>code(x.detail||x.reason))};
}
export function readRun(folder=dir){
  check(fs.realpathSync(folder)===folder,"TEST_PATH");
  const meta=get(folder+".json"),raw=fs.readFileSync(folder+"/input.json");
  check(meta.root===root&&meta.revision===rev&&digest(raw)===meta.input_hash,"DIAG_RUN_ID");
  const input=JSON.parse(raw),plan=input.saby_deferred_inns;
  check(plan.length===413&&uniq(plan).length===413&&input.region==="Рязанская область","DIAG_PLAN");
  const rows=["direct_buyers","intermediaries","leasing"].flatMap(k=>input.final_result[k]);
  const byInn=new Map(rows.map(x=>[x["ИНН"],x]));
  check(plan.every(x=>/^\d{10}(?:\d{2})?$/.test(x)&&byInn.has(x)),"DIAG_ROSTER");
  const cp=cold.readProgress(folder+"/progress.json");
  cold.assertCursor(cp,root,plan);
  const trace=summarize(folder+"/events.jsonl"),groups=classify(trace);
  return {meta,plan,cp,trace,groups,rowFor:n=>byInn.get(plan[n-1])};
}

export function inspectFile(t,r,bytes,evidence){
  check(t.state==="fallback"&&t.reason==="parse_failed"&&r.version===1&&r.reason===mismatch&&
    /^[a-f0-9]{64}$/.test(t.receipt_key)&&r.receipt_key===t.receipt_key&&t.id===r.id&&
    t.owner.inn===r.inn&&bytes.length===r.byte_count&&digest(bytes)===r.file_sha256,"DIAG_FILE_BINDING");
  const parse=owner=>parseSabyExportPilot(bytes,owner,t,evidence);
  try{parse(t.owner);}
  catch(e){
    check(e.message===mismatch&&e.nameReview,"DIAG_REJECTION_CHANGED");
    const sheet=takeSabyRejectedLabels(e);
    check(sheet&&sheet.inn===t.owner.inn&&sheet.kpp===t.owner.kpp,"DIAG_SHEET_OWNER");
    return {sheet,flags:e.nameReview,owner:t.owner,verify(proof){
      check(proof.ok&&proof.ogrn&&proof.alias&&digest(bytes)===r.file_sha256,"DIAG_PROOF");
      const parsed=parse({...t.owner,ogrn:proof.ogrn,registered_alias:proof.alias});
      const a=parsed.identity;
      return parsed.file_sha256===r.file_sha256&&a?.basis==="about_inn_kpp_independent_registered_names"&&
        a.inn===sheet.inn&&a.kpp===sheet.kpp&&a.ogrn===sheet.ogrn&&digest(bytes)===r.file_sha256;
    }};
  }
  throw Error("COLD_DIAG_REJECTION_CHANGED");
}

async function auditFiles(env,state,plan,orders){
  const directory=env.SABY_STAGE12_EXPORT_STATE_DIR,account=env.SABY_LOGIN,sweepId=state.xlsx_pipeline_id;
  const store=await readSabyStage12LocalReceipts({directory,account,sweepId});
  check(store,"DIAG_NO_LOCAL_LEDGER");
  const base=path.join(directory,sabyRegistryAccount(account),"sweep-"+sweepId);
  const groups=[],sample=[];let reproduced=0;
  for(const t of store.items()){
    if(t.state!=="fallback")continue;
    const n=plan.indexOf(t.owner.inn)+1,receipt=orders.rows.find(x=>x.row===n);
    check(receipt,"DIAG_RECEIPT");
    if(receipt.reason!==mismatch||!receipt.retained){
      groups.push(receipt.reason===mismatch?"original_missing":code(receipt.reason));continue;
    }
    const r=get(base+"/rejected-"+t.id+".json"),file=base+"/name-review-"+t.id+".xlsx";
    const read=()=>{check(fs.lstatSync(file).isFile(),"DIAG_FILE_PATH");return inspectFile(t,r,fs.readFileSync(file),get(base+"/supplement-"+t.id+".json"));};
    let flags;
    try{flags=read().flags;}
    catch(e){emit("FILE_ERROR",{row:n,...fault(e)});groups.push("cannot_reproduce");continue;}
    reproduced++;
    groups.push([code(flags.owner_match),flags.explicit_form_match?"same_form":"different_form",
      flags.abbreviation_pattern?"abbreviation":"other",flags.ogrn_present?"ogrn":"no_ogrn"].join("/"));
    if(sample.length<3&&!t.owner.registered_alias)sample.push({n,read});
  }
  emit("WORKBOOKS",{checked:orders.summary.retained_name_files,reproduced,groups:counts(groups)});
  return sample;
}

export function filterShape(s){
  if(!s)return null;
  const field=x=>!x?"unnamed":/^(?:region|status|category|activity|activities|state|okved)$/i.test(x)?x.toLowerCase():"other";
  const label=x=>!x?"empty":/^(все|всё|любой|в любом статусе|любой статус)$/iu.test(x)?"all":
    /^(действующие|только действующие|действующие компании)$/iu.test(x)?"active":
    /^Рязанская (обл\.?|область)$/iu.test(x)?"ryazan":"other";
  return {raw:s.rawChips,neutral:s.defaults,restrictions:s.restrictions.slice(0,5).map(x=>[field(x.field),label(x.label)])};
}
async function catalog(page){
  const opened=await openCatalogDocument(page),before=await readCatalogState(page);
  const direct=await readDirectSabyCatalog(page);
  check(before?.searchEmpty&&direct&&!direct.panelOpen&&!direct.busy,"DIAG_CATALOG_NOT_READY");
  let verdict="supported",proof;
  try{await captureCatalogBaseline(page,{emit:e=>{
    if(e.stage==="baseline_panel_proof")proof=e;
  }});}
  catch(e){
    if(!/^SABY_CATALOG_UI_BASELINE_(CATEGORY_ACTIVE|REGION_AMBIGUOUS|FILTER_MISMATCH|MULTIPLE_FILTERS|MARKED)$/.test(e.message))throw e;
    verdict=e.message;
  }
  const after=await readDirectSabyCatalog(page);
  check(after&&!after.panelOpen&&JSON.stringify(direct.restrictions)===JSON.stringify(after.restrictions),
    "DIAG_CATALOG_CHANGED");
  emit("PANEL",{matched:opened.matched,bulk_filters:before.chips.length,bulk_neutral:before.neutral,
    direct:filterShape(direct),proof,candidate:verdict});
}

// Only structural features leave the private page. In particular do not log
// the label following an unknown field, a title or a registration number.
export function compareBlocks(snapshot,inn,kpp,old,current){
  const lines=snapshot.text.split(/[\r\n]+/u).map(x=>x.trim()).filter(Boolean);
  const stops=[[/^История/iu,"history"],[/^Прежние/iu,"former"],[/^Контакты/iu,"contacts"],
    [/^О компании/iu,"about"],[/^Связанные/iu,"related"],[/^Участие в торгах/iu,"tenders"],
    [/^Владельцы/iu,"owners"],[/^Филиалы|^Подразделения/iu,"branches"],[/^Учредители|^Руководители/iu,"management"]];
  const headings=[];
  for(let i=0;i<lines.length;i++){
    if(!old.header.test(lines[i]))continue;
    const a=lines.slice(i+1,i+46);
    const stop=a.findIndex((v,j)=>old.header.test(v)||(old.boundary.test(v)&&!(j===0&&/^О компании\s*:?$/iu.test(v))));
    const idx=re=>a.findIndex(v=>re.test(v));
    headings.push({end:stop<0?"window":old.header.test(a[stop])?"next_header":
      stops.find(([re])=>re.test(a[stop]))?.[1]||"other_boundary",stop,
      inn_index:idx(/^ИНН(?![А-ЯЁа-яё])/iu),kpp_index:idx(/^КПП(?![А-ЯЁа-яё])/iu)});
  }
  const probe=reader=>{
    let why;
    const block=reader.readBlock(snapshot,inn,kpp,x=>{why=x;});
    return block?(block.compact?"dom_pair":"requisite_block"):code(why);
  };
  return {pair:code(privateSabyOwnerPair(snapshot,inn).reason),about:!!snapshot.about,
    same_pair:snapshot.about?.inn===inn&&snapshot.about.kpp===kpp,
    heading_count:headings.length,headings:headings.slice(0,3),
    inn_labels:lines.filter(x=>/^ИНН(?![А-ЯЁа-яё])/iu.test(x)).length,
    kpp_labels:lines.filter(x=>/^КПП(?![А-ЯЁа-яё])/iu.test(x)).length,
    has_ogrn:/ОГРН/iu.test(snapshot.text),has_name_label:/(?:полное|краткое|сокращ[её]нное|юридическое) (?:название|наименование)/iu.test(snapshot.text),
    original:probe(old),candidate:probe(current)};
}

async function openExact(p,inn){
  await openCatalogDocument(p);
  const el=p.locator(DIRECT_CATALOG_INPUT).filter({visible:true});
  check(isCatalogRoute(p)&&await el.count()===1&&await el.isEditable(),"DIAG_SEARCH_FIELD");
  await el.fill(inn,{timeout:5000});
  check(isCatalogRoute(p)&&await el.inputValue()===inn,"DIAG_SEARCH_CHANGED");
  await el.press("Enter",{timeout:5000});
  const s=await waitDirectCatalog(p,inn,x=>directResultScope(x)&&x.rows.length>0,15000);
  if(!s)return {skip:"no_stable_exact_result"};
  if(s.rows.length!==1||s.rows[0].branch)return {skip:"branch_or_ambiguous"};
  await clickDirectResult(p,inn,s,0);
  const until=Date.now()+18000;
  do{
    const a=await readSabyIndividualOwner(p,inn);
    await sleep(350);
    if(!a?.kpp)continue;
    const b=await readSabyIndividualOwner(p,inn);
    if(JSON.stringify(a)===JSON.stringify(b))return {card:b};
  }while(Date.now()<until);
  return {skip:"no_stable_owner"};
}

export async function inspectCard({p,card,row,workbook,old,current}){
  const inn=row["ИНН"],name=row["Организация"],{route,kpp,title}=card;
  const status=classifySabyIndividualOwner({inn,name,card,kpps:row["КПП"]?[row["КПП"]]:[]});
  if(card.headTab||card.ceased||card.branch||p.url()!==route||inn.length!==10||
    !["verified","card_legal_name_unverified"].includes(status))return {status,skip:"owner_not_eligible"};
  if(workbook&&(workbook.owner.inn!==inn||workbook.owner.kpp!==kpp||
    !sameRegisteredName(workbook.owner.name,title)||workbook.owner.source_url!==route))
    return {status,skip:"receipt_owner_changed"};
  const snapshot=await p.evaluate(scanSabyPrivateRegistryOwner,{inn});
  if(!snapshot||snapshot.title!==title||p.url()!==route||privateSabyOwnerPair(snapshot,inn).kpp!==kpp)
    return {status,skip:"snapshot_owner_changed"};
  const result={status,...compareBlocks(snapshot,inn,kpp,old,current)};
  // Exactly one initial DOM snapshot for both parsers. The live verifier
  // must still do its own fresh rechecks on the page before success.
  let initial=true;
  const page={url:()=>p.url(),context:()=>p.context(),waitForTimeout:ms=>p.waitForTimeout(ms),
    evaluate:(fn,arg)=>{
      check(fn===scanSabyPrivateRegistryOwner&&arg.inn===inn,"DIAG_READER_CHANGED");
      if(!initial)return p.evaluate(fn,arg);
      initial=false;return snapshot;
    }};
  const tag=channel("regionalresearch.saby.test");
  const observe=e=>{if(e.event==="name_evidence"&&e.inn===inn)result.detail=code(e.reason);};
  tag.subscribe(observe);
  try{
    const proof=await current.scopedCheck({page,row,inn,kpp,title,route},workbook?.sheet||null);
    result.check=code(proof.reason);
    result.confirmed=false;
    if(proof.ok&&p.url()===route){
      const after=await readSabyIndividualOwner(p,inn);
      if(!after||JSON.stringify(after)!==JSON.stringify(card))result.detail="final_owner_changed";
      else if(workbook){
        try{result.confirmed=workbook.verify(proof);if(!result.confirmed)result.detail="file_proof_mismatch";}
        catch(e){result.detail=fault(e).code;}
      }else{
        const owner=projectSabyAtomicOwner({...snapshot,kind:"registered_alias"},
          {inn,name,route,identity:proof.identity});
        result.confirmed=owner?.inn===inn&&owner.kpp===kpp&&!!owner.registered_alias;
        if(!result.confirmed)result.detail="atomic_owner_not_proved";
      }
    }
  }finally{tag.unsubscribe(observe);}
  return result;
}

export function canInspect({cp,trace,report,orders,catalog}){
  return cp.phase==="completed"&&cp.saby_stats?.fullSweepCompleted===true&&!cp.saby_stats.xlsxBlocked&&
    report?.finished===true&&report.revision===rev&&report.prior_unchanged===true&&
    trace.unreadable===0&&!trace.ui.repeated&&!trace.ui.unattributed&&trace.ui.started===trace.ui.returned&&
    !catalog.pending&&!catalog.restore_pending&&orders.pending===0&&orders.duplicate_inns===0&&
    orders.missing_name_files===0&&orders.tickets===orders.acknowledged&&
    orders.tickets===orders.parsed+orders.rejected&&trace.ui.started===orders.tickets;
}
function fingerprint(env){
  return digest(JSON.stringify([cold.checkAccount(env),...[".json","/progress.json","/input.json","/events.jsonl",
    "/result.json","/result.xlsx","/diagnostics.json"].map(s=>digest(fs.readFileSync(dir+s)))]));
}
async function main(){
  const [mode,pid]=process.argv.slice(2);
  check(process.cwd()===app&&process.getuid()!==0&&["--status","--probe"].includes(mode),"DIAG_INVOCATION");
  const run=readRun(),{meta,plan,cp,trace,groups}=run;
  const {cohort,...totals}=groups;
  const {browser:browserError,...stats}=cold.stats(cp);
  emit("STATUS",{...stats,browser_error:!!browserError,saves:trace.ui,unreadable:trace.unreadable});
  emit("EVENTS",{...totals,exact_pattern:cohort.length,first:cohort.slice(0,3)});
  if(mode==="--status")return;
  const cfg=cold.readConfig(pid),env=cold.settings(cfg,dir,root);
  check(meta.account===sabyRegistryAccount(cfg.SABY_LOGIN)&&
    env.SABY_STAGE12_EXPORT_STATE_DIR===app+"/data/saby-native-exports","DIAG_ACCOUNT");
  const state=cp.saby_pass_state;
  check(state?.xlsx_pipeline_id,"DIAG_NO_PIPELINE");
  const orders=cold.inspectOrders(env,state,plan),summary=orders.summary;
  emit("LEDGER",summary);
  const sample=await auditFiles(env,state,plan,orders);
  const catalogInfo=cold.catalogInfo(env,state);
  const report=fs.existsSync(dir+"/diagnostics.json")?get(dir+"/diagnostics.json"):null;
  if(!canInspect({cp,trace,orders:summary,report,catalog:catalogInfo})){
    emit("OFFLINE_ONLY",{reason:"run_incomplete_or_inconsistent",new_orders:0});return;
  }
  const checkIdle=async()=>{
    await cold.idle(cfg.API_ACCESS_TOKEN);
    check(!catalogRestorePending(cfg)&&!catalogAccountPending(path.resolve(cfg.SABY_CATALOG_AUTO_STATE_DIR||
      "data/saby-catalog-acquisition"),meta.account),"DIAG_OTHER_CATALOG_PENDING");
    check(!fs.existsSync(path.join(env.SABY_STAGE12_EXPORT_STATE_DIR,meta.account,"account.lock")),"ACCOUNT_LOCKED");
  };
  await checkIdle();
  const baseline=fingerprint(env);
  const old=await import("../src/sabyColdBaseReader.js"),current=await import("../src/sabyColdCandidateReader.js");
  const selected=[2,3,6].filter(n=>cohort.includes(n)).map(n=>({n}));
  const tasks=[...selected,...sample.filter(x=>!selected.some(t=>t.n===x.n))];
  const browser={SABY_LOGIN:env.SABY_LOGIN,SABY_PASSWORD:env.SABY_PASSWORD,SABY_HEADLESS:"false",
    SABY_BROWSER_CHANNEL:env.SABY_BROWSER_CHANNEL,SABY_PROFILE_DIR:fileURLToPath(new URL("../probe-profile",import.meta.url))};
  check(!fs.existsSync(browser.SABY_PROFILE_DIR),"DIAG_FRESH_PROFILE");
  emit("PLAN",{name_rows:selected.map(x=>x.n),file_rows:tasks.filter(x=>x.read).map(x=>x.n)});
  let confirmed=0,checked=0;
  try{
    await withSabyBrowser(async({page,context})=>{
      await checkIdle();
      await catalog(page);
      for(const {n,read} of tasks){
        await checkIdle();
        const p=await context.newPage();
        p.setDefaultTimeout(6000);
        let result;
        try{
          const {card,skip}=await openExact(p,plan[n-1]);
          result=skip?{skip}:await inspectCard({p,card,row:run.rowFor(n),workbook:read?.(),old,current});
        }catch(e){emit("CASE_ERROR",{row:n,...fault(e)});throw e;}
        finally{await p.close().catch(()=>{});}
        emit("CASE",{row:n,part:read?"xlsx":"card",...result});
        if(result.confirmed)confirmed++;
        checked++;
      }
    },{env:browser,acceptDownloads:false});
  }finally{
    check(baseline===fingerprint(env),"DIAG_STATE_CHANGED");
    emit("PRESERVED",{cursor:true,result:true,ledgers:true,new_orders:0});
  }
  emit("DONE",{checked,confirmed,new_orders:0});
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))
  main().catch(e=>{emit("STOP",fault(e));process.exitCode=1;});
