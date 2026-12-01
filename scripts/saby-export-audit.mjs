// Read-only local export validation. No Saby login, API, database or
// network access. The summary contains counts, not phone/email/VIN values.
import fs from "node:fs";
import {parseSabyExportXlsx} from "../src/sabyExportWorkbook.js";

try{
  const args=process.argv.slice(2);
  if(args.length%2)throw Error("BAD_ARGUMENTS");
  const opts={};
  for(let i=0;i<args.length;i+=2){
    if(!["--file","--inn","--name","--kpp","--ogrn"].includes(args[i])||
      Object.hasOwn(opts,args[i]))throw Error("BAD_ARGUMENTS");
    opts[args[i]]=args[i+1];
  }
  if(!opts["--file"]||!opts["--inn"]||!opts["--name"]||!opts["--kpp"])throw Error("FILE_INN_NAME_KPP_REQUIRED");
  const file=opts["--file"],stat=fs.statSync(file);
  if(!stat.isFile()||stat.size>32*1024*1024)throw Error("BAD_FILE");
  const start=performance.now();
  const r=parseSabyExportXlsx(fs.readFileSync(file),{inn:opts["--inn"],name:opts["--name"],
    kpp:opts["--kpp"],ogrn:opts["--ogrn"]});
  console.log(JSON.stringify({
    identity_status:r.identity.status,inn:r.identity.inn,kpp:r.identity.kpp,ogrn:r.identity.ogrn,
    contacts:{phone_rows:r.contacts.phone_rows,phones:r.contacts.phones.length,
      email_rows:r.contacts.email_rows,emails:r.contacts.emails.length},
    financials:r.financials,fleet:{status:r.fleet.status,sheet_status:r.fleet.sheet_status,exported_rows:r.fleet.exported_rows,
      model_rows:r.fleet.model_rows,year_rows:r.fleet.year_rows,publication_dates:r.fleet.publication_dates,
      invalid_dates:r.fleet.invalid_dates,duplicate_vin_rows:r.fleet.duplicate_vin_rows,
      groups:r.fleet.groups.map(({category,count,model_rows,year_rows})=>({category,count,model_rows,year_rows}))},
    file_sha256:r.file_sha256,parse_ms:Math.round(performance.now()-start)
  },null,2));
}catch(error){
  console.error("SABY_EXPORT_AUDIT_FAILED",/^(?:SABY_EXPORT_[A-Z_]+|BAD_ARGUMENTS|FILE_INN_NAME_KPP_REQUIRED|BAD_FILE)$/
    .test(error?.message||"")?error.message:"FILE_OR_PARSE_ERROR");
  process.exitCode=2;
}
