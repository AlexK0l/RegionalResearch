import {regionChips} from "./sabyCatalogScope.js";
// Durable acquisition boundary for the ordinary, licensed company-list UI.
// The browser adapter must attest the ACTUAL current filters and selection;
// planned filters, visible row counts and a click alone are not proof.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {parseSabyBulkCompanyWorkbook} from "./sabyBulkCompanyWorkbook.js";
import {streamSabyBulkWorkbook,requireSabyBulkPython} from "./sabyBulkWorkbookStream.js";
import {SABY_REGION_DEFAULT_ROWS,SABY_REGION_LOCAL_MAX_ROWS,regionalBytes,checkSabyListExportSize} from "./sabyRegionalLimits.js";

const MIB=1024*1024, MAX_BYTES=64*MIB;
export {SABY_REGION_LOCAL_MAX_ROWS};
const sha=x=>createHash("sha256").update(x).digest("hex");
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const need=(ok,code)=>{if(!ok)throw Error("SABY_BULK_ACQUISITION_"+code);};
const label=x=>typeof x==="string"&&x.length>0&&x.length<=200&&x.trim()===x&&!/[\x00-\x1f]/.test(x);

export function catalogBatchKey(batch,{maxRows=10000}={}){
  need(Number.isSafeInteger(maxRows)&&maxRows>=1&&maxRows<=SABY_REGION_LOCAL_MAX_ROWS,"ROW_LIMIT");
  need(batch&&label(batch.region)&&["all","fleet_any"].includes(batch.scope)&&
    hex(batch.filterDigest)&&Number.isSafeInteger(batch.count)&&batch.count>0&&
    batch.count<=maxRows,"UNVERIFIED_BATCH");
  const regional=batch.regional===true;
  need(!regional||(batch.scope==="all"&&Number.isSafeInteger(batch.matchedCount)&&batch.matchedCount>=batch.count),"REGIONAL_COUNT");
  need(regional||batch.count<=10000,"LEGACY_ROW_LIMIT");
  return sha(JSON.stringify([batch.region,batch.scope,batch.filterDigest,batch.count,
    ...(regional?["regional",batch.matchedCount]:[])]));
}
function selectionProof(batch,p){
  return p?.settled===true&&p?.exactFilters===true&&p?.allSelected===true&&
    p.region===batch.region&&p.scope===batch.scope&&p.filterDigest===batch.filterDigest&&
    p.matchedCount===(batch.regional?batch.matchedCount:batch.count)&&p.selectedCount===batch.count;
}

// Candidate target membership is a planning hint, never a proof of absence.
// The provider adapter must first observe the actual count of each filter.
// Select high-yield partitions, without blindly exporting an entire region.
export function planCatalogBatches({pendingInns,candidates,maxRows=10000,rowBudget=10000,maxBatches=4}={}){
  need(Array.isArray(pendingInns)&&Array.isArray(candidates)&&candidates.length<=2000&&
    pendingInns.length<=20000&&Number.isSafeInteger(rowBudget)&&rowBudget>=0&&rowBudget<=100000&&
    Number.isSafeInteger(maxBatches)&&maxBatches>=0&&maxBatches<=20,"PLAN_LIMIT");
  const pending=new Set(pendingInns.filter(x=>typeof x==="string"&&/^(?:\d{10}|\d{12})$/.test(x)));
  const items=[],seen=new Set();
  for(const c of candidates){
    if(c?.observed!==true||c?.freshCoverage===true||!Array.isArray(c.targetInns)||
      c.targetInns.length>20000)continue;
    let key;try{key=catalogBatchKey(c,{maxRows});}catch{continue;}
    if(seen.has(key))continue;seen.add(key);
    items.push({key,batch:{region:c.region,scope:c.scope,filterDigest:c.filterDigest,count:c.count},
      targets:new Set(c.targetInns.filter(x=>pending.has(x)))});
  }
  let remaining=rowBudget;
  const batches=[];
  while(batches.length<maxBatches){
    const ranked=items.filter(x=>x.batch.count<=remaining).map(x=>{
      const covered=[...x.targets].filter(i=>pending.has(i));
      return {...x,covered,ratio:covered.length/x.batch.count};
    }).filter(x=>x.covered.length>0).sort((a,b)=>b.ratio-a.ratio||
      b.covered.length-a.covered.length||a.key.localeCompare(b.key));
    if(!ranked.length)break;
    const best=ranked[0];
    batches.push({...best.batch,estimatedTargets:best.covered.length});
    remaining-=best.batch.count;for(const inn of best.covered)pending.delete(inn);
  }
  return {batches,plannedRows:rowBudget-remaining,uncoveredEstimate:pending.size,
    // These are estimates only; no fleet or other gap is closed.
    coverageVerified:false};
}

function syncDirectory(dir){
  if(process.platform==="win32")return;
  const fd=fs.openSync(dir,"r");try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
}
function exclusiveFile(file,bytes){
  const fd=fs.openSync(file,"wx",0o600);
  try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  syncDirectory(path.dirname(file));
}
function updateState(file,state){
  const tmp=file+".next";
  // A stale temporary file after an interruption is deliberately not
  // overwritten: operator recovery is safer than a second export.
  exclusiveFile(tmp,JSON.stringify(state)+"\n");
  fs.renameSync(tmp,file);syncDirectory(path.dirname(file));
}
function localSize(file,max){
  const stat=fs.lstatSync(file);
  need(stat.isFile()&&stat.nlink===1&&stat.size>0&&stat.size<=max&&
    fs.realpathSync(file)===file,"LOCAL_FILE");
  return stat.size;
}
function readLocal(file,max){
  localSize(file,max);
  return fs.readFileSync(file);
}
// Keep the Playwright download alive only until we have our own durable
// copy. A failed transfer leaves the reservation in place, never a retry.
async function saveOriginal(file,downloaded,count){
  const max=regionalBytes(count);
  if(Buffer.isBuffer(downloaded)){
    need(downloaded.length>0&&downloaded.length<=max,"DOWNLOAD");
    exclusiveFile(file,downloaded);
    return sha(downloaded);
  }
  need(count>10000&&downloaded instanceof fs.ReadStream,"DOWNLOAD");
  const hash=createHash("sha256");
  let size=0,fd;
  try{
    fd=fs.openSync(file,"wx",0o600);
    for await(const chunk of downloaded){
      size+=chunk.length;
      need(Buffer.isBuffer(chunk)&&size<=max,"DOWNLOAD");
      fs.writeFileSync(fd,chunk);
      hash.update(chunk);
    }
    need(size>0,"DOWNLOAD");
    fs.fsyncSync(fd);
  }finally{
    downloaded.destroy();
    if(fd!==undefined)fs.closeSync(fd);
  }
  syncDirectory(path.dirname(file));
  return hash.digest("hex");
}
async function fileDigest(file,max){
  const size=localSize(file,max),hash=createHash("sha256");
  let read=0;
  for await(const chunk of fs.createReadStream(file)){
    read+=chunk.length;
    need(read<=size,"LOCAL_FILE");
    hash.update(chunk);
  }
  need(read===size,"LOCAL_FILE");
  return hash.digest("hex");
}
function ledgerDir(root,key){
  need(path.isAbsolute(root||"")&&fs.existsSync(root)&&fs.lstatSync(root).isDirectory()&&
    fs.realpathSync(root)===root,"LEDGER_ROOT");
  const dir=path.join(root,key);
  try{fs.mkdirSync(dir,{mode:0o700});}catch(e){if(e.code!=="EEXIST")throw e;}
  need(fs.lstatSync(dir).isDirectory()&&fs.realpathSync(dir)===dir,"LEDGER_DIRECTORY");
  return dir;
}

// One account-exclusive browser lease is required around this function.
// An unknown result after Save is PENDING, not permission to send Save again.
// A verified local workbook can be imported without any browser interaction.
export async function acquireCatalogBatch({batch,cycleId,account,ledgerRoot,registry,adapter,
  maxRows=10000,allowNewExport=false,now=()=>new Date(),python=null,beforeReserve=null,emit=()=>{}}={}){
  const key=catalogBatchKey(batch,{maxRows});
  need(hex(account)&&typeof cycleId==="string"&&/^[a-f0-9-]{36,64}$/.test(cycleId)&&
    registry&&typeof registry.importSource==="function","CONFIG");
  const ledgerKey=sha(JSON.stringify([account,cycleId,key]));
  const dir=ledgerDir(ledgerRoot,ledgerKey);
  const pendingFile=path.join(ledgerRoot,"pending-"+account+".json");
  const reservation={version:1,account,ledgerKey};
  function pendingOwner(){
    if(!fs.existsSync(pendingFile))return null;
    const p=JSON.parse(readLocal(pendingFile,4096).toString("utf8"));
    need(p?.version===1&&p.account===account&&hex(p.ledgerKey),"PENDING_RECORD");
    return p.ledgerKey;
  }
  function releaseReservation(){
    if(pendingOwner()===ledgerKey){fs.unlinkSync(pendingFile);syncDirectory(ledgerRoot);}
  }
  const file=path.join(dir,"state.json"),workbook=path.join(dir,"original.xlsx");
  const base={version:1,account,cycleId,key,region:batch.region,scope:batch.scope,
    filterDigest:batch.filterDigest,count:batch.count,...(batch.regional?{regional:true,matchedCount:batch.matchedCount}:{})};
  let state;
  if(fs.existsSync(file)){
    state=JSON.parse(readLocal(file,16384).toString("utf8"));
    need(Object.entries(base).every(([k,v])=>state[k]===v),"LEDGER_MISMATCH");
    if(state.phase==="pending")return {status:"pending_reconciliation",newExports:0};
    need(["downloaded","imported"].includes(state.phase),"LEDGER_STATE");
  }else{
    if(!allowNewExport)return {status:"not_requested",newExports:0};
    // Account-wide guard: a changed batch count, filter, job or cycle ID
    // must not circumvent an earlier unresolved request.
    if(pendingOwner()!==null)return {status:"pending_reconciliation",newExports:0};
    // Apply the provider ceiling only to new orders. An existing pending
    // or downloaded ledger above this size still owns its reservation.
    if(batch.count>SABY_REGION_DEFAULT_ROWS)need(batch.count===batch.matchedCount,"PARTIAL_LARGE_REGION");
    checkSabyListExportSize(batch.count,emit);
    need(adapter&&typeof adapter.select==="function"&&typeof adapter.attest==="function"&&
      typeof adapter.exportSelected==="function","ADAPTER");
    need(!fs.existsSync(workbook)&&!fs.existsSync(file+".next"),"UNOWNED_ARTIFACT");
    const stat=fs.statfsSync(dir);
    // Include the temporary string table and SQLite transaction space.
    need(stat.bavail*stat.bsize>768*MIB+regionalBytes(batch.count),"DISK_RESERVE");
    if(batch.regional)need(typeof registry.importRegionalBulkRows==="function","REGIONAL_WORKBOOK_RUNTIME");
    if(batch.count>10000){
      need(batch.regional===true&&python,"LARGE_WORKBOOK_RUNTIME");
      requireSabyBulkPython(python);
    }
    await adapter.select(batch);
    const first=await adapter.attest(batch),second=await adapter.attest(batch);
    need(selectionProof(batch,first)&&selectionProof(batch,second),"SELECTION_UNVERIFIED");
    // The result count or filter spelling can change after a restart.
    // The budget belongs to the whole regional cycle, not its batch hash.
    if(batch.regional){
      const recorded=listCatalogAcquisitions(ledgerRoot,account);
      need(!recorded.some(x=>x.phase!=="imported"||x.regional&&x.cycleId===cycleId),"REGIONAL_ALREADY_RESERVED");
    }
    if(beforeReserve)await beforeReserve({...batch});
    // Reserve BEFORE the one potentially irreversible export action.
    state={...base,phase:"pending"};
    // Acquire the global reservation before the local pending state.
    // An interruption between the two files blocks new orders safely.
    exclusiveFile(pendingFile,JSON.stringify(reservation)+"\n");
    exclusiveFile(file,JSON.stringify(state)+"\n");
    const downloaded=await adapter.exportSelected(batch);
    const digest=await saveOriginal(workbook,downloaded,batch.count);
    const observed=now();
    need(observed instanceof Date&&Number.isFinite(observed.getTime()),"TIME");
    state={...base,phase:"downloaded",digest,observedAt:observed.toISOString()};
    updateState(file,state);
  }
  const bytes=batch.count>10000?null:readLocal(workbook,MAX_BYTES);
  const digest=bytes?sha(bytes):await fileDigest(workbook,regionalBytes(batch.count));
  need(hex(state.digest)&&digest===state.digest&&
    typeof state.observedAt==="string"&&Number.isFinite(Date.parse(state.observedAt)),"WORKBOOK_PROOF");
  // Regional row counts describe the actual downloaded file, not the
  // count of admissible identities. Retain all original bytes and
  // exact row count; index valid distinct observations atomically.
  if(batch.regional){
    need(typeof registry.importRegionalBulkRows==="function","REGIONAL_WORKBOOK_RUNTIME");
    const source=state.phase==="imported"?registry.sourceInfo?.(state.sourceId):null;
    if(source){
      need(source.kind==="bulk"&&source.scope===batch.scope&&source.region===batch.region&&source.digest===state.digest&&
        source.observed_at===state.observedAt&&source.row_count===batch.count,"SOURCE_RESTORE_MISMATCH");
      const stats=registry.regionalImportInfo?.(state.sourceId)||null;
      releaseReservation();
      return {status:"already_imported",rows:batch.count,sourceId:state.sourceId,newExports:0,importStats:stats};
    }
    let rawRows;
    if(batch.count>10000){
      need(python,"LARGE_WORKBOOK_RUNTIME");
      emit({stage:"regional_file_verified",expected:batch.count});
      rawRows=streamSabyBulkWorkbook(workbook,{python,expectedRows:batch.count,rawRows:true,
        onProgress:rows=>emit({stage:"regional_import_progress",rows,expected:batch.count})});
    }else{
      const parsed=parseSabyBulkCompanyWorkbook(bytes,{rawRows:true});
      need(parsed.digest===state.digest&&parsed.rows.length===batch.count,"ROW_COUNT_MISMATCH");
      rawRows=parsed.rows;
    }
    const result=await registry.importRegionalBulkRows({scope:batch.scope,region:batch.region,digest:state.digest,
      observedAt:state.observedAt,rowCount:batch.count,rows:rawRows});
    if(state.phase==="imported")need(result.id===state.sourceId,"SOURCE_RESTORE_MISMATCH");
    else updateState(file,{...state,phase:"imported",sourceId:result.id});
    releaseReservation();
    return {status:state.phase==="imported"?"restored_import":"imported",rows:batch.count,
      sourceId:result.id,inserted:result.inserted,importStats:result.stats};
  }
  const parsed=parseSabyBulkCompanyWorkbook(bytes,{fleetFiltered:batch.scope==="fleet_any"});
  need(parsed.digest===state.digest&&parsed.rows.length===batch.count,"ROW_COUNT_MISMATCH");
  // Only a validated workbook bound to the exact reserved selection can
  // clear the account-wide guard. A corrupt or partial file cannot.
  releaseReservation();
  if(state.phase==="imported"){
    // The durable file is still authoritative if a separate registry
    // restore predates this import. Re-import the original provenance
    // only when the exact source is absent, never re-order the export.
    const source=typeof registry.sourceInfo==="function"?registry.sourceInfo(state.sourceId):undefined;
    if(source)need(source.kind==="bulk"&&source.scope===batch.scope&&source.region===batch.region&&
      source.digest===state.digest&&source.observed_at===state.observedAt&&source.row_count===batch.count,"SOURCE_RESTORE_MISMATCH");
    if(typeof registry.sourceInfo==="function"&&!source){
      const repaired=registry.importSource({kind:"bulk",scope:batch.scope,region:batch.region,
        sourceRef:state.digest,digest:state.digest,observedAt:state.observedAt,rows:parsed.rows});
      need(repaired.id===state.sourceId,"SOURCE_RESTORE_MISMATCH");
      return {status:"restored_import",newExports:0,rows:parsed.rows.length,sourceId:repaired.id,inserted:repaired.inserted};
    }
    return {status:"already_imported",newExports:0,rows:parsed.rows.length,sourceId:state.sourceId};
  }
  const result=registry.importSource({kind:"bulk",scope:batch.scope,region:batch.region,
    sourceRef:state.digest,digest:state.digest,observedAt:state.observedAt,rows:parsed.rows});
  updateState(file,{...state,phase:"imported",sourceId:result.id});
  return {status:"imported",rows:parsed.rows.length,sourceId:result.id,
    inserted:result.inserted};
}

// Actual Excel menu action from the documented company-list UI. Invoke
// only after the account-exclusive adapter proves filters + all selection.
// This does NOT use private RPC, manufacture a URL or retry an uncertain Save.
export async function downloadCatalogExcel(page,{timeoutMs=120000}={}){
  need(Number.isSafeInteger(timeoutMs)&&timeoutMs>=1000&&timeoutMs<=180000,"TIMEOUT");
  const u=new URL(page.url());
  need(u.origin==="https://profile.saby.ru"&&u.pathname==="/page/company-list-prof","CATALOG_ROUTE");
  const heading=page.getByText(/^Выгрузить$/iu).filter({visible:true});
  const excel=page.getByText("Excel",{exact:true}).filter({visible:true});
  need(await heading.count()===1&&await excel.count()===1,"EXCEL_MENU_UNVERIFIED");
  const event=page.waitForEvent("download",{timeout:timeoutMs});
  // Attach rejection handler immediately even if the click fails first.
  event.catch(()=>{});
  await excel.click({timeout:5000});
  const download=await event;
  need(await download.failure()===null,"DOWNLOAD_FAILED");
  const file=await download.path();
  need(typeof file==="string"&&/\.xlsx?$/i.test(download.suggestedFilename()),"DOWNLOAD_FORMAT");
  const stat=fs.statSync(file);
  need(stat.isFile()&&stat.size>0&&stat.size<=MAX_BYTES,"DOWNLOAD_SIZE");
  return fs.readFileSync(file);
}

// Read bounded, exact acquisition records, including records from other
// regional sweeps. Never guess a completed source from an empty directory.
export function listCatalogAcquisitions(root,account){
  need(hex(account)&&path.isAbsolute(root)&&fs.lstatSync(root).isDirectory()&&fs.realpathSync(root)===root,"LEDGER_ROOT");
  const names=fs.readdirSync(root);
  need(names.length<=20000,"LEDGER_LIMIT");
  const records=[];
  const file=path.join(root,"pending-"+account+".json");
  let reservation=null;
  if(fs.existsSync(file)){
    const p=JSON.parse(readLocal(file,4096).toString("utf8"));
    need(p?.version===1&&p.account===account&&hex(p.ledgerKey),"PENDING_RECORD");
    reservation=p.ledgerKey;
  }
  for(const name of names){
    if(!hex(name))continue;
    const dir=path.join(root,name),file=path.join(dir,"state.json");
    need(fs.lstatSync(dir).isDirectory()&&fs.realpathSync(dir)===dir,"LEDGER_DIRECTORY");
    if(!fs.existsSync(file)){
      // An empty directory can be left by a failed UI attestation. Once
      // bytes or a transaction exist we cannot infer an unused budget.
      need(!fs.readdirSync(dir).length,"UNOWNED_ARTIFACT");
      continue;
    }
    const s=JSON.parse(readLocal(file,16384).toString("utf8"));
    if(s.account!==account)continue;
    const batch={region:s.region,scope:s.scope,filterDigest:s.filterDigest,count:s.count,
      ...(s.regional?{regional:true,matchedCount:s.matchedCount}:{})};
    const key=catalogBatchKey(batch,{maxRows:SABY_REGION_LOCAL_MAX_ROWS});
    need(s.version===1&&s.key===key&&typeof s.cycleId==="string"&&/^[a-f0-9-]{36,64}$/.test(s.cycleId)&&
      name===sha(JSON.stringify([account,s.cycleId,key]))&&["pending","downloaded","imported"].includes(s.phase),"LEDGER_MISMATCH");
    records.push({...s,batch,...(name===reservation?{reserved:true}:{})});
  }
  return records;
}
export function catalogAccountPending(root,account){
  need(hex(account),"ACCOUNT");
  return fs.existsSync(path.join(root,"pending-"+account+".json"));
}

// The catalog remembers ordinary search filters at account level. This
// write-ahead restore guard is independent of the export reservation:
// a killed process may have changed filters even before ordering a file.
function restoreFile(root,account){
  need(hex(account)&&path.isAbsolute(root)&&fs.lstatSync(root).isDirectory()&&fs.realpathSync(root)===root,"RESTORE_ROOT");
  return path.join(root,"restore-"+account+".json");
}
function validBaseline(b){
  const chips=regionChips(b,b?.statusChip??"");
  return !!chips&&(b.statusChip===undefined||!!b.statusChip)&&typeof b.region==="string"&&
    (b.region?label(b.region)&&chips.length===1&&chips[0]===b.region:chips.length===0);
}
export function readCatalogRestore(root,account){
  const file=restoreFile(root,account);
  if(!fs.existsSync(file))return null;
  const r=JSON.parse(readLocal(file,4096).toString("utf8"));
  need(r.version===(r.baseline?.statusChip?2:1)&&r.account===account&&validBaseline(r.baseline),"RESTORE_RECORD");
  return r.baseline;
}
export function reserveCatalogRestore(root,account,baseline){
  need(validBaseline(baseline),"RESTORE_BASELINE");
  const file=restoreFile(root,account);
  exclusiveFile(file,JSON.stringify({version:baseline.statusChip?2:1,account,baseline})+"\n");
}
export function clearCatalogRestore(root,account,baseline){
  const saved=readCatalogRestore(root,account);
  need(saved&&saved.region===baseline.region&&saved.statusChip===baseline.statusChip&&JSON.stringify(saved.chips)===JSON.stringify(baseline.chips),"RESTORE_CHANGED");
  fs.unlinkSync(restoreFile(root,account));
  syncDirectory(root);
}
