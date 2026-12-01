// Read the operator's original exported workbook, not a reconstruction.
// The CLI requires explicit confirmation and an independently known
// SHA256. No hidden request, no receipt substitution, no raw file logging.
import fs from "node:fs/promises";
import path from "node:path";
import {constants} from "node:fs";
import {createHash} from "node:crypto";
import {parseSabyExportXlsx} from "./sabyExportWorkbook.js";
const need=(ok,c)=>{if(!ok)throw Error("SABY_EXPORT_OPERATOR_"+c);};
export async function readSabyOperatorFile({file,root,expectedSha256,ticket,confirmed=false}={}){
  need(confirmed===true&&ticket?.state==="uncertain"&&ticket.reason==="download_failed"&&
    /^[a-f0-9]{64}$/.test(ticket.receipt_key||"")&&/^[a-f0-9]{64}$/.test(expectedSha256||""),"PROOF");
  need(path.isAbsolute(file||"")&&path.isAbsolute(root||"")&&path.dirname(file)===root&&
    path.basename(file)==="operator-"+ticket.owner.inn+".xlsx"&&await fs.realpath(root)===root,"PATH");
  // No symlink, other company's filename, large file or different bytes.
  const before=await fs.lstat(file);
  need(before.isFile()&&before.size>0&&before.size<=32*1024*1024,"FILE");
  if(process.platform!=="win32")need((before.mode&0o077)===0&&before.uid===process.getuid(),"FILE_PERMISSIONS");
  const h=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW||0));
  let bytes;
  try{
    const st=await h.stat();
    need(st.isFile()&&st.size===before.size&&st.ino===before.ino&&st.dev===before.dev,"FILE_CHANGED");
    bytes=Buffer.alloc(st.size);
    let at=0;
    while(at<bytes.length){
      const x=await h.read(bytes,at,bytes.length-at,at);
      need(x.bytesRead>0,"FILE_SHORT");at+=x.bytesRead;
    }
    need((await h.read(Buffer.alloc(1),0,1,at)).bytesRead===0&&(await h.stat()).size===bytes.length,"FILE_CHANGED");
  }finally{await h.close();}
  need(createHash("sha256").update(bytes).digest("hex")===expectedSha256,"FILE_HASH");
  const observation=parseSabyExportXlsx(bytes,ticket.owner,{expectedSelection:ticket.selected_request});
  need(observation.file_sha256===expectedSha256,"FILE_HASH");
  return {bytes,expected_sha256:expectedSha256,receipt_key:ticket.receipt_key,confirmed:true,observation};
}
