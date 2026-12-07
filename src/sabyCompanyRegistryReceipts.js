// Bootstrap the already existing native receipt store without opening
// an authenticated browser or mutating account locks, tickets or files.
import fs from "node:fs/promises";
import path from "node:path";
import {readSabyStage12LocalReceipts} from "./sabyStage12ExportStore.js";
import {freshSabyExportSourceRow,sameSabyExportVerifiedOwner} from "./sabyExportOwnerRecovery.js";
import {buildSabyWorkbookFirstRecord} from "./sabyWorkbookFirstRecord.js";
import {applySabyEnrichment} from "./sabyEnrichment.js";
import {verifiedInnChecksum} from "./sabyMissingInnRecovery.js";
import {sabyRegistryAccount,sabyRegistryDigest,projectSabyRegistryCheckpointRow} from "./sabyCompanyRegistry.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_REGISTRY_RECEIPTS_"+c);};
const uuid=x=>/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x||"");
export async function bootstrapSabyRegistryReceipts({registry,directory,login}={}){
  need(registry&&path.isAbsolute(directory||""),"CONFIG");
  const account=path.join(directory,sabyRegistryAccount(login));
  const stats={sweeps:0,tickets:0,parsed:0,navigation_only:0,invalid_owners:0,imported:0,duplicate_sources:0};
  for(const d of [directory,account]){
    let s;try{s=await fs.lstat(d);}catch(e){if(e.code==="ENOENT")return stats;throw e;}
    need(s.isDirectory()&&await fs.realpath(d)===d,"PATH");
  }
  // Existing lock means the account might be changing. This is a
  // maintenance bootstrap, not permission to inspect partial orders.
  try{await fs.lstat(path.join(account,"account.lock"));throw Error("SABY_REGISTRY_RECEIPTS_ACCOUNT_BUSY");}
  catch(e){if(e.code!=="ENOENT")throw e;}
  const dirs=(await fs.readdir(account,{withFileTypes:true})).filter(x=>x.name.startsWith("sweep-"));
  need(dirs.length<=1024&&dirs.every(x=>x.isDirectory()&&uuid(x.name.slice(6))),"SWEEP_LIMIT");
  for(const d of dirs.sort((a,b)=>a.name.localeCompare(b.name))){
    const sweepId=d.name.slice(6),local=await readSabyStage12LocalReceipts({directory,account:login,sweepId});
    need(local,"LEDGER");
    const tickets=local.items(),rows=[];
    stats.sweeps++;stats.tickets+=tickets.length;need(stats.tickets<=100000,"TICKET_LIMIT");
    for(const t of tickets){
      const o={...t.owner,verified:true};
      if(!verifiedInnChecksum(o.inn)||!sameSabyExportVerifiedOwner(o,o)){stats.invalid_owners++;continue;}
      const row=freshSabyExportSourceRow({inn:o.inn,name:o.name},o);
      row["КПП"]=o.kpp;
      if(t.state==="parsed"&&!t.file_source){
        const cached=await local.cached(o.inn);
        need(cached?.ticket.id===t.id&&cached.ticket.file_sha256===t.file_sha256,"PARSED_OBSERVATION");
        const plan=buildSabyWorkbookFirstRecord({row,owner:o,ticket:cached.ticket,observation:cached.observation,
          // Retain original observation time, not the bootstrap time.
          importedAt:cached.ticket.updated_at,sections:{contacts:true,financials:true,trucks:true}});
        const applied=applySabyEnrichment(row,plan.record,{transport:true});
        need(applied.status==="ok","APPLY_PROJECTION");
        stats.parsed++;
      }else stats.navigation_only++;
      const projected=projectSabyRegistryCheckpointRow(row);
      need(projected,"OWNER_PROJECTION");
      projected.raw.receipt={sweep_id:sweepId,ticket_id:t.id,state:t.state,
        file_sha256:t.state==="parsed"?t.file_sha256:null};
      rows.push(projected);
    }
    if(!rows.length)continue;
    const r=registry.importSource({kind:"receipt",scope:"verified_saby",sourceRef:sweepId,
      digest:sabyRegistryDigest(JSON.stringify(rows)),rows});
    stats.imported+=r.inserted;stats.duplicate_sources+=Number(r.already_imported);
  }
  return stats;
}
