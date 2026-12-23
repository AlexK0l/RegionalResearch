// Standalone probe only. No job creation, filter/receipt recovery, or export.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {withSabyBrowser} from "../src/sabyBrowser.js";
import {sabyRegistryAccount} from "../src/sabyCompanyRegistry.js";
import {catalogRestorePending} from "../src/sabyBulkCatalogRuntime.js";
import {catalogAccountPending,listCatalogAcquisitions} from "../src/sabyBulkCatalogAcquisition.js";
import {openCatalogDocument,catalogErrorCode} from "../src/sabyBulkCatalogUi.js";
import {gatedAudit,roster} from "../src/sabyMarkRoster.js";
import {createRosterUI} from "../src/sabyMarkRosterUI.js";
import {coldRuntime,readProgress,assertCursor,inspectOrders} from "./saby-ryazan-cold.mjs";

const send=(kind,data)=>fs.writeSync(1,"MARK413_"+kind+" "+JSON.stringify(data)+"\n");
const need=(ok,c)=>{if(!ok)throw Error("SABY_MARK_"+c);};
const root="9ea795f4-a439-466a-8358-a17dc1616502";
const original="/opt/regionalresearch/data/saby-cold/ryazan-20261217";
const run=original+"-continued",batch=original+"-catalog";
const digest=b=>createHash("sha256").update(b).digest("hex");
function bytes(file){
  const s=fs.lstatSync(file);
  need(s.isFile()&&s.size>0&&s.size<=128*1024*1024&&fs.realpathSync(file)===file,"PIN_FILE");
  return fs.readFileSync(file);
}
const json=f=>JSON.parse(bytes(f));

// Shared pins for isolated experiments. The only paths returned to the
// browser are fresh temporary profile settings.
export async function markScope(pid){
  need(process.getuid()!==0&&process.cwd()==="/opt/regionalresearch","INVOCATION");
  const cfg=coldRuntime.readConfig(pid);
  const account=sabyRegistryAccount(cfg.SABY_LOGIN);
  const meta=json(run+".json"),cp=readProgress(run+"/progress.json");
  const input=json(run+"/input.json"),resume=json(run+"/resume-started.json");
  need(digest(bytes(run+"/input.json"))===meta.input_hash&&resume.revision===meta.revision&&
    resume.handoff===meta.handoff&&resume.id===cp.saby_pass_state?.xlsx_pipeline_id,"INPUT_PIN");
  assertCursor(cp,root,input.saby_deferred_inns);
  const plan=roster(input,cp);
  const state=cp.saby_pass_state,cycle=state?.xlsx_pipeline_id;
  need(meta.account===account&&meta.root===root&&state?.planned_inns.length===413&&
    state.attempted.length===411&&cycle===json(run+"/pipeline.json").id,"RUN_SCOPE");
  const dir=path.resolve(cfg.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports");
  need(dir==="/opt/regionalresearch/data/saby-native-exports","STATE_ROOT");
  const ownerDir=dir+"/"+account,ledger=ownerDir+"/sweep-"+cycle+"/ledger.json";
  const items=json(ledger).items;
  need(items.length===310&&items.every(x=>x.receipt_key&&["parsed","fallback"].includes(x.state)),"RECEIPTS");
  const verifyReceipts=()=>{
    const {summary:x}=inspectOrders({...cfg,SABY_STAGE12_EXPORT_STATE_DIR:dir},state,state.planned_inns);
    need(x.tickets===310&&x.acknowledged===310&&x.parsed===296&&x.rejected===14&&!x.duplicate_inns&&
      x.retained_name_files===14&&!x.missing_name_files&&!x.pending,"RECEIPT_FILES");
  };
  verifyReceipts();
  const catalog=batch+"/catalog",marker=batch+".intent.json",pending=catalog+"/pending-"+account+".json";
  const key=json(pending).ledgerKey;
  need(/^[0-9a-f]{64}$/.test(key),"CATALOG_KEY");
  const files=[".json","/resume-started.json","/progress.json","/input.json","/result.json","/result.xlsx","/diagnostics.json",
    "/events.jsonl","/pipeline.json"].map(s=>run+s).concat([ledger,marker,pending,catalog+"/"+key+"/state.json"]);
  const pin=()=>files.map(f=>digest(bytes(f))).join(",");
  const before=pin();
  const unchanged=()=>files.map(f=>{const s=fs.statSync(f);return [s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs].join("-");}).join("|");
  const originalStats=unchanged();
  async function check(){
    need(unchanged()===originalStats,"SOURCE_CHANGED");
    await coldRuntime.idle(cfg.API_ACCESS_TOKEN);
    need(!fs.existsSync(ownerDir+"/account.lock")&&!catalogRestorePending(cfg)&&
      !catalogRestorePending({...cfg,SABY_CATALOG_AUTO_STATE_DIR:catalog})&&
      !catalogAccountPending(path.resolve(cfg.SABY_CATALOG_AUTO_STATE_DIR||"data/saby-catalog-acquisition"),account),
      "ACCOUNT_BUSY");
    const records=listCatalogAcquisitions(catalog,account),order=records[0];
    need(records.length===1&&order.cycleId===cycle&&order.phase==="pending"&&order.reserved===true&&
      order.count===231992&&order.scope==="all"&&order.region==="Рязанская область"&&
      order.filterDigest===json(marker).filterDigest,"CATALOG_STATE");
  }
  await check();
  const profile=fileURLToPath(new URL("../probe-profile",import.meta.url));
  need(!fs.existsSync(profile)&&profile.startsWith("/tmp/rr-saby-marks."),"FRESH_PROFILE");
  const env={SABY_PROFILE_DIR:profile,SABY_HEADLESS:"false",SABY_BROWSER_CHANNEL:cfg.SABY_BROWSER_CHANNEL,
    SABY_LOGIN:cfg.SABY_LOGIN,SABY_PASSWORD:cfg.SABY_PASSWORD,SABY_REUSE_CATALOG_HISTORY_ENABLED:"true"};
  const verify=()=>{
    need(before===pin()&&unchanged()===originalStats,"SOURCE_CHANGED");
    verifyReceipts();
  };
  return {plan,cp,items,check,env,verify};
}

async function main(){
  process.umask(0o077);
  need(process.argv.length===4&&process.argv[3]==="--marks-only"&&process.getuid()!==0&&
    process.cwd()==="/opt/regionalresearch","INVOCATION");
  const {plan,check,env,verify}=await markScope(process.argv[2]);
  send("START",{mode:"marks_only",planned:plan.length,companies:400,ip:13,known_kpp:plan.filter(t=>t.kpp).length,
    isolated:true,attempts:411,receipts:310,pending:true,new_orders:0});
  let stop=false,alert=false,last=Date.now(),current={phase:"login"};
  const note=(k,v)=>{
    if(k.startsWith("PILOT_"))current={phase:"pilot",position:v.position};
    else if(k==="PROGRESS"||k==="ROW"||k==="INTENT"||k==="PEAK"||k==="RETAINED")
      current={phase:k==="PEAK"?"verify":k==="RETAINED"?"cleanup":v.phase||"collect",position:v.position,done:v.done};
    last=Date.now();send(k,v);
  };
  const timer=setInterval(()=>send("HEARTBEAT",{...current,silent_sec:Math.round((Date.now()-last)/1000)}),60000);
  timer.unref();
  process.on("SIGUSR2",()=>{stop=true;send("STOP_REQUESTED",{});});
  let result;
  try{
    result=await withSabyBrowser(async({page})=>{
      await check();
      page.on("download",file=>{alert=true;void file.cancel().catch(()=>{});});
      page.on("popup",()=>{alert=true;});
      await openCatalogDocument(page);
      const ui=createRosterUI(page,plan,{check:async()=>{
        need(!alert,"UNEXPECTED_BROWSER_ACTION");await check();
      },emit:note});
      return gatedAudit(plan,ui,{emit:note,stop:()=>stop});
    },{env,acceptDownloads:false});
  }finally{
    clearInterval(timer);
    verify();
    send("PRESERVED",{cursor:true,results:true,receipts:310,retained_files:14,pending_unchanged:true});
  }
  need(!alert,"UNEXPECTED_BROWSER_ACTION");
  send(result.all_retained?"OK":"PARTIAL",
    {...result,new_orders:0,favorites_changed:false,pass_started:false});
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  main().catch(e=>{
    const code=e.name==="SabyAuthError"?"SABY_LOGIN_REQUIRED":
      /^COLD_[A-Z0-9_]+$/.test(e.message)?e.message:catalogErrorCode(e,"MARK_ROSTER");
    send("STOP",{code,site:e.stack?.match(/saby[A-Za-z_-]+\.m?js:\d+:\d+/g)?.slice(0,3)});
    process.exitCode=1;
  });
}
