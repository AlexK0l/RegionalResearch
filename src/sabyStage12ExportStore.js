// Production-native export journal, separate from experimental pilots.
// One account lock across all sweeps. A crash/unknown intent disables new
// Saves, not ordinary card reads. No stale lock is silently removed.
import fs from "node:fs/promises";
import path from "node:path";
import {createHash,randomUUID} from "node:crypto";
import {createSabyExportQueue} from "./sabyExportQueue.js";
const uuid=x=>typeof x==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const hash=x=>createHash("sha256").update(x).digest("hex");
const need=(ok,c)=>{if(!ok)throw Error("SABY_STAGE12_EXPORT_STORE_"+c);};
const terminal=t=>["parsed","fallback"].includes(t.state);
async function read(file){
  const s=await fs.lstat(file);
  need(s.isFile()&&s.size>0&&s.size<=64*1024*1024,"FILE");
  return JSON.parse(await fs.readFile(file,"utf8"));
}
async function syncDir(dir){
  if(process.platform==="win32")return;
  const h=await fs.open(dir,"r");try{await h.sync();}finally{await h.close();}
}
async function atomic(dir,name,value,{replace=false}={}){
  const file=path.join(dir,name),tmp=path.join(dir,"."+name+"."+randomUUID()+".tmp");
  const h=await fs.open(tmp,"wx",0o600);
  try{
    await h.writeFile(JSON.stringify(value)+"\n");await h.sync();
  }finally{await h.close();}
  if(replace)await fs.rename(tmp,file);
  else {await fs.link(tmp,file);await fs.unlink(tmp);}
  await syncDir(dir);
}
export async function openSabyStage12ExportStore({directory,account,sweepId}={}){
  need(path.isAbsolute(directory||"")&&typeof account==="string"&&account.trim()&&uuid(sweepId),"CONFIG");
  await fs.mkdir(directory,{recursive:true,mode:0o700});
  const root=path.join(directory,hash(account.trim().toLowerCase()));
  await fs.mkdir(root,{recursive:true,mode:0o700});
  need((await fs.lstat(root)).isDirectory()&&await fs.realpath(root)===root,"ROOT");
  const lock=path.join(root,"account.lock");
  let handle;
  try{handle=await fs.open(lock,"wx",0o600);}
  catch(e){if(e?.code==="EEXIST")return null;throw e;}
  let closed=false;
  async function close(){
    if(closed)return;closed=true;
    await handle.close();
    await fs.unlink(lock);await syncDir(root);
  }
  try{
    await handle.writeFile(JSON.stringify({version:1,pid:process.pid,sweepId}));await handle.sync();await syncDir(root);
    const dirs=(await fs.readdir(root,{withFileTypes:true})).filter(x=>x.name.startsWith("sweep-"));
    need(dirs.length<=1024&&dirs.every(x=>x.isDirectory()&&uuid(x.name.slice(6))),"SWEEP_LIMIT");
    let prior=null,blocked=false;
    const excluded=new Set();
    for(const entry of dirs){
      const d=path.join(root,entry.name),saved=await read(path.join(d,"ledger.json"));
      const priorQueue=createSabyExportQueue({snapshot:saved,maxPending:2,
        persist:ledger=>atomic(d,"ledger.json",ledger,{replace:true})});
      // If the process died between the fsynced exact-receipt observation
      // and the parsed ledger transition, finish that LOCAL transaction.
      // No new browser action or replay is authorized.
      for(const t of priorQueue.snapshot().items.filter(t=>t.state==="ready")){
        let x;
        try{x=await read(path.join(d,"observation-"+t.id+".json"));}
        catch(e){if(e?.code==="ENOENT")continue;throw e;}
        const o=x.observation;
        need(x.version===1&&x.id===t.id&&x.receipt_key===t.receipt_key&&
          x.sha===hash(JSON.stringify(o))&&o.identity?.status==="matched_export"&&
          o.identity.inn===t.owner.inn&&o.identity.kpp===t.owner.kpp,"RECOVERY_OBSERVATION");
        await priorQueue.parsed(t.id,t.receipt_key,o);
      }
      const checked=priorQueue.snapshot();
      for(const t of checked.items){
        if(!terminal(t))blocked=true;
        if(t.receipt_key){need(!excluded.has(t.receipt_key),"DUPLICATE_RECEIPT");excluded.add(t.receipt_key);}
      }
      if(entry.name==="sweep-"+sweepId)prior=checked;
    }
    if(excluded.size>9000)blocked=true;
    const dir=path.join(root,"sweep-"+sweepId);
    if(!prior){
      await fs.mkdir(dir,{mode:0o700});
      prior=createSabyExportQueue({maxPending:2,persist:async()=>{}}).snapshot();
      await atomic(dir,"ledger.json",prior);await syncDir(root);
    }
    const queue=createSabyExportQueue({snapshot:prior,maxPending:2,
      persist:ledger=>atomic(dir,"ledger.json",ledger,{replace:true})});
    return {
      queue,close,canSave:()=>!closed&&!blocked&&!queue.recoveryRequired(),
      block:()=>{blocked=true;},excludedKeys:()=>[...excluded],
      rememberKey:key=>{need(!excluded.has(key),"DUPLICATE_RECEIPT");excluded.add(key);},
      ticketFor:inn=>queue.snapshot().items.find(t=>t.owner.inn===inn)??null,
      persistSupplement:(t,evidence)=>atomic(dir,"supplement-"+t.id+".json",evidence),
      persistIntent:(t,proof)=>atomic(dir,"receipt-intent-"+t.id+".json",proof),
      persistProof:(t,proof)=>atomic(dir,"receipt-fast-ready-"+t.id+".json",proof),
      persistRejected:(t,diagnostic)=>atomic(dir,"rejected-"+t.id+".json",{id:t.id,inn:t.owner.inn,...diagnostic}),
      async persistObservation(t,o){
        need(t.state==="ready"&&o.identity?.inn===t.owner.inn&&o.identity.kpp===t.owner.kpp,"OBSERVATION_OWNER");
        await atomic(dir,"observation-"+t.id+".json",{version:1,id:t.id,receipt_key:t.receipt_key,sha:hash(JSON.stringify(o)),observation:o});
      },
      async cached(inn){
        const t=queue.snapshot().items.find(x=>x.owner.inn===inn);
        if(t?.state!=="parsed")return null;
        const x=await read(path.join(dir,"observation-"+t.id+".json")),o=x.observation;
        need(x.version===1&&x.id===t.id&&x.receipt_key===t.receipt_key&&x.sha===hash(JSON.stringify(o))&&o.file_sha256===t.file_sha256&&
          o.identity?.status==="matched_export"&&o.identity.inn===inn&&o.identity.kpp===t.owner.kpp,"OBSERVATION_HASH");
        return {ticket:t,observation:o};
      }
    };
  }catch(error){await close();throw error;}
}
