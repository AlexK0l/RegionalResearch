import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {createHash} from "node:crypto";
import XLSX from "xlsx";
import {readSabyOperatorFile} from "../src/sabyExportOperatorFile.js";
import {parseSabyExportXlsx} from "../src/sabyExportWorkbook.js";
const hash=b=>createHash("sha256").update(b).digest("hex");
test("operator file uses original bounded exact bytes, strict workbook and persisted owner",async()=>{
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),"rr-operator-file-")));
  try{
    const owner={inn:"1000001084",name:"ООО Альфа",kpp:"100001001",
      source_url:"https://profile.saby.ru/page/contractor-info?id=00000000-0000-4000-8000-000000000001",
      verified_at:"2026-12-01T10:00:00Z"};
    const t={owner,state:"uncertain",reason:"download_failed",receipt_key:hash("receipt"),
      selected_request:{format:"xlsx",sections:["О компании"],fleet_unavailable:true}};
    const b=XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(b,XLSX.utils.aoa_to_sheet([
      ["Наименование поля","Значение"],["Полное название","ООО Альфа"],["Краткое название","Альфа, ООО"],
      ["ИНН",owner.inn],["КПП",owner.kpp],["Численность сотрудников","4 чел."]]),"О компании");
    const bytes=Buffer.from(XLSX.write(b,{type:"buffer",bookType:"xlsx"}));
    const file=path.join(root,"operator-"+owner.inn+".xlsx");await fs.writeFile(file,bytes,{mode:0o600});
    const opts={root,file,expectedSha256:hash(bytes),ticket:t,confirmed:true};
    const out=await readSabyOperatorFile(opts);assert.deepEqual(out.bytes,bytes);
    assert.equal(out.receipt_key,t.receipt_key);assert.equal(out.observation.financials.employees,4);
    // Keep the original deep equality assertion, not just a byte/hash
    // comparison: no parser cursor properties may escape into the handoff.
    const pristine=Buffer.from(bytes);
    for(let i=0;i<2;i++){
      const parsed=parseSabyExportXlsx(out.bytes,t.owner,{expectedSelection:t.selected_request});
      assert.equal(parsed.file_sha256,opts.expectedSha256);
      assert.deepEqual(out.bytes,pristine);
      assert.deepEqual(Object.keys(out.bytes),Object.keys(pristine));
    }
    assert.throws(()=>parseSabyExportXlsx(out.bytes,{...t.owner,inn:"7702070139"},{expectedSelection:t.selected_request}),/SABY_EXPORT_/);
    assert.deepEqual(out.bytes,pristine);
    assert.equal(hash(out.bytes),opts.expectedSha256);
    assert.deepEqual(await fs.readFile(file),pristine);
    await assert.rejects(readSabyOperatorFile({...opts,expectedSha256:hash("different")}),/FILE_HASH/);
    await assert.rejects(readSabyOperatorFile({...opts,confirmed:false}),/PROOF/);
    await assert.rejects(readSabyOperatorFile({...opts,ticket:{...t,reason:"submission_uncertain"}}),/PROOF/);
    if(process.platform!=="win32"){
      await fs.chmod(file,0o644);
      await assert.rejects(readSabyOperatorFile(opts),/FILE_PERMISSIONS/);
      await fs.chmod(file,0o600);
      const real=path.join(root,"actual.xlsx");await fs.rename(file,real);await fs.symlink(real,file);
      await assert.rejects(readSabyOperatorFile(opts),/FILE/);
    }
  }finally{await fs.rm(root,{recursive:true,force:true});}
});
