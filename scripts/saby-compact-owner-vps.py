"""Package reviewed data and apply the scoped Saby About fix. No job or account actions."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess as sp
import tempfile
import time

APP = Path("/opt/regionalresearch")
SERVICE = "regionalresearch"
AS = ["sudo", "-u", SERVICE, "--"]
NODE = AS + ["node", "--env-file=.env"]
OLD = "2b911bc85f60f1636169f36d5ec83c0039463fff"
NEW = "a253de6b76e9ef6ce46d627c51e7cb9019250e8a"
FLAG = "SABY_STAGE12_GIRBO_NAMES_ENABLED"
PREVIOUS_DISABLED = (FLAG,"GIRBO_STAGE_ENABLED","SABY_INN_RECOVERY_ENABLED","STAGE13_AI_SABY_ONLY_ENABLED")
DISABLED = tuple(k for k in PREVIOUS_DISABLED if k!="GIRBO_STAGE_ENABLED")
PRIOR = "SABY_STAGE12_REPORT_NAME_CHECK_ENABLED"
NAV = "SABY_STAGE12_REVIEW_NAVIGATION_ENABLED"
DROP = Path("/etc/systemd/system/regionalresearch.service.d/66-saby-girbo-names.conf")
AFTER = "[Service]\n"+"".join("Environment="+key+"=false\n" for key in DISABLED)
PREVIOUS_AFTER = "[Service]\n"+"".join("Environment="+key+"=false\n" for key in PREVIOUS_DISABLED)
CHANGES = set(['src/sabyBrowser.js', 'src/sabyExportAtomicSnapshot.js', 'src/sabyExportOwnerRecovery.js', 'src/sabyIndividualLookup.js', 'src/sabyNativeRegisteredNames.js', 'src/sabyPublicIdentityFallback.js', 'src/sabyReportNameCheck.js', 'test/saby-report-name-check.test.js'])
TESTS = ["test/saby-"+name+".test.js" for name in
         "profile-audit,card-readiness,export-atomic-snapshot,export-dialog-browser,export-owner-recovery,export-pipeline,export-serial-adapter,export-workbook,public-identity-fallback,report-name-check,stage12-owner-window,company-registry,review-navigation,name-sources,public-registered-identity,only-continuation,contact-first,inn-recovery-stage,export-pilot,identity-audit".split(",")]
TESTS.append("tests/wip-saby-restored-notifications.test.mjs")

# Emit only aggregate counters and local digests. Never print environment contents.
PROBE = r"""
import {createHash} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
const job=process.argv[1],env=process.env,hash=v=>createHash("sha256").update(v).digest("hex");
async function get(s){
  const res=await fetch("http://127.0.0.1:10000/api/jobs"+s,{redirect:"error",signal:AbortSignal.timeout(25000),
    headers:{Connection:"close",Authorization:"Bearer "+env.API_ACCESS_TOKEN.trim()}});
  if(!res.ok)throw Error("HTTP_"+res.status);
  return res.json();
}
const {jobs,queue}=await get("");
const idle=queue.active===0&&queue.pending===0&&jobs.every(x=>["completed","failed","cancelled","canceled"].includes(x.state));
const j=jobs.find(x=>x.id===job);
if(!idle||!j||jobs[0]?.id!==job||jobs.some(x=>x.createdAt>j.createdAt)||j.mode!=="saby_only"||
   j.region!=="Рязанская область"||j.state!=="completed"){
  console.log(JSON.stringify({idle,latest:false}));
}else{
  const c=await get("/"+job+"/checkpoint"),s=c.saby_pass_state,root=c.saby_continuation_root_job_id;
  if(root!=="7f153671-0d9a-4ed0-acdf-30a79753d31c"||
     c.saby_continuation_source_job_id!=="4bbaf71d-e413-4a15-9512-2ca6cb68ded4"||
     s?.xlsx_pipeline_id!=="82bc3dce-5c89-4528-8a3a-afa2a7b00c01"||
     c.source_mode!=="saby"||c.phase!=="completed"||!root||!c.saby_continuation_source_job_id||
     root!==env.SABY_STAGE12_WHOLE_REGION_SOURCE_JOB_ID||root!==c.saby_whole_region_run?.root_source_id||
     !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s?.xlsx_pipeline_id)||
     !c.final_result||!c.saby_stats?.fullSweepCompleted||c.saby_stats.xlsxBlocked||c.saby_stats.circuitOpen||
     Object.keys(s.xlsx_owner_deferrals||{}).length||new Set(s.attempted).size!==s.attempted.length||
     new Set(s.planned_inns).size!==s.planned_inns.length)throw Error("SCOPE");
  const account=hash(env.SABY_LOGIN.trim().toLowerCase());
  const file=path.resolve(env.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports",account,"sweep-"+s.xlsx_pipeline_id,"ledger.json");
  if(!fs.lstatSync(file).isFile()||fs.statSync(file).size>64*1024*1024)throw Error("LEDGER");
  const metrics=s.xlsx_metrics;
  const rejections=[];
  const dir=path.dirname(file),artifacts=createHash("sha256");
  for(const name of fs.readdirSync(dir).filter(v=>/^(?:rejected|observation|name-review|supplement)-/.test(v)).sort()){
    const item=path.join(dir,name),stat=fs.lstatSync(item);
    if(!stat.isFile()||stat.size>64*1024*1024)throw Error("INVALID_ARTIFACT");
    if(name.startsWith("rejected-")){
      const a=JSON.parse(fs.readFileSync(item,"utf8"));
      if(a.reason!=="SABY_EXPORT_IDENTITY_MISMATCH_FULL_SHORT_NAME")throw Error("REJECTION");
      rejections.push([a.file_sha256,a.byte_count]);
    }
    artifacts.update(name).update(hash(fs.readFileSync(item)));
  }
  console.log(JSON.stringify({idle,latest:true,planned:s.planned_inns.length,attempts:s.attempted.length,
    full:s.attempted.filter(v=>v.startsWith("full:")).length,retry:s.attempted.filter(v=>v.startsWith("retry:")).length,
    ordered:metrics.acknowledged,parsed:metrics.parsed,rejected:metrics.rejected,
    source:hash(JSON.stringify(c.final_result)),account,exportRoot:path.dirname(dir),rejections,artifacts:artifacts.digest("hex"),ledger:hash(fs.readFileSync(file)),since:Math.floor(Date.parse(c.saby_whole_region_run.started_at)/1000)-600,
    digest:hash(JSON.stringify([root,c.saby_continuation_source_job_id,s,c.final_result]))}));
}
"""

def need(v, msg):
    if not v:
        raise RuntimeError(msg)

def run(*a, **kwargs):
    return sp.run(a,check=True,**kwargs)

def git(*a):
    return run(*AS,"git",*a,stdout=sp.PIPE,text=True).stdout.strip()

def probe(job):
    p=run(*NODE,"--input-type=module","-e",PROBE,job,stdout=sp.PIPE,stderr=sp.PIPE,text=True,timeout=60)
    return json.loads(p.stdout)

def verify_idle(state):
    need(state.get("idle") and state.get("latest"),"BUSY_OR_NEWER_JOB")
    expected=dict(planned=413,attempts=604,full=345,retry=259,ordered=135,parsed=117,rejected=18)
    need(all(state.get(k)==v for k,v in expected.items()),"UNEXPECTED_COMPLETED_SWEEP")
    need(isinstance(state["since"],int) and state["since"]>0,"START_TIME")
    return expected

def verify_files(rev):
    need(git("rev-parse","HEAD")==rev,"VERSION_CHANGED")
    need(not git("status","--porcelain","--untracked-files=no"),"WORKTREE_CHANGED")
    if rev==OLD:
        for name in git("diff","--diff-filter=A","--name-only",OLD,NEW).splitlines():
            need(name in CHANGES and not os.path.lexists(APP/name),"UNTRACKED_TARGET")

def verify_service():
    run("systemctl","is-active","--quiet",SERVICE)
    pid=int(run("systemctl","show",SERVICE,"-p","MainPID","--value",stdout=sp.PIPE,text=True).stdout)
    need(pid>1,"SERVICE_PID")
    env=Path("/proc",str(pid),"environ").read_bytes().split(b"\x00")
    need((PRIOR+"=true").encode() in env,"PRIOR_NAME_CHECK_DISABLED")
    need((NAV+"=true").encode() in env,"PRIOR_NAVIGATION_DISABLED")
    check_override(AFTER)
    for key in DISABLED:
        values=[v for v in env if v.startswith((key+"=").encode())]
        need(values==[(key+"=false").encode()],"UNEXPECTED_FLAG_"+key)

def check_override(expected):
    need(not DROP.is_symlink() and DROP.is_file() and DROP.read_bytes()==expected.encode(),"UNEXPECTED_OVERRIDE")

def test_tree(job,before):
    need((APP/"node_modules/xlsx").is_dir(),"MISSING_DEPENDENCIES")
    with tempfile.TemporaryDirectory(prefix="rr-saby-local-",dir="/tmp") as name:
        d=Path(name)
        with sp.Popen(AS+["git","archive",NEW],stdout=sp.PIPE) as arc:
            try:
                run("tar","-xf","-","-C",name,stdin=arc.stdout)
            finally:
                arc.stdout.close()
            need(arc.wait()==0,"ARCHIVE_FAILED")
        need(not (d/".env").exists(),"UNEXPECTED_ENV")
        (d/"node_modules").symlink_to(APP/"node_modules",target_is_directory=True)
        for p in d.rglob("*"):
            if not p.is_symlink():
                p.chmod(0o755 if p.is_dir() else 0o644)
        d.chmod(0o755)
        for file in sorted(CHANGES):
            run(*AS,"node","--check",file,cwd=name,timeout=30)
        p=sp.run(AS+["env","SABY_CATALOG_BROWSER_FIXTURES=1","node","--test",
            "--test-concurrency=1","--test-reporter=tap",*TESTS],cwd=name,stdout=sp.PIPE,
            stderr=sp.STDOUT,timeout=600,text=True)
        stats={k:int(v) for k,v in re.findall(r"^# (tests|pass|fail|skipped|cancelled|todo) (\d+)\s*$",p.stdout,re.M)}
        print("TESTS",stats,flush=True)
        if p.returncode or stats.get("tests",0)<287 or stats.get("tests")!=stats.get("pass"):
            print("\n".join(x for x in p.stdout.splitlines() if x.startswith("not ok"))[:3500])
            raise RuntimeError("CANDIDATE_TEST_FAILED")
        unchanged(job,before)
        return True

PACKAGE = r"""
# Runs only as the service user. The immutable copy and 18 card records
# come from the already completed run. No recalculation or web access.
from pathlib import Path
import os,json,sys,stat,hashlib,zipfile,tempfile,uuid
os.umask(0o077)
def need(v,reason):
    if not v: raise SystemExit("VPS_CHECK_STOP "+reason)
def sha(b):return hashlib.sha256(b).hexdigest()
def load(p):
    s=p.lstat()
    need(stat.S_ISREG(s.st_mode) and p.resolve()==p and 0<s.st_size<=67108864,"INPUT_PATH")
    return p.read_bytes()
job,sweep,source,ledger=sys.argv[1:]
base=Path.cwd()/"data/saby-reviewed"
need(base.is_dir() and base.resolve()==base and not base.stat().st_mode&0o077,"REVIEW_FOLDER")
folder=base/(job+"-b3c335396df7")
contents={"saby-review.json":load(folder/"saby-review.json")}
audit=json.loads(contents["saby-review.json"])
need(audit["job"]==job and audit["checkpointHash"].startswith("b3c335396df7") and
     audit["pipeline"]=="82bc3dce-5c89-4528-8a3a-afa2a7b00c01" and
     audit["root"]=="7f153671-0d9a-4ed0-acdf-30a79753d31c","REVIEW_JOB")
for ext in ("json","xlsx"):
    name="SAT_Рязанская_область_Saby."+ext
    content=load(folder/name)
    need(sha(content)==audit["files"][name],"REVIEW_HASH")
    contents[name]=content
    if ext=="json":result=json.loads(content)
summary=audit["summary"]
need(result["saby_review"]["original_result_sha256"]==source and
     result["saby_review"]["summary"]==summary and summary["new_orders"]==0 and
     summary["changed_rows"]==len(audit["changes"])==12 and
     summary["added"]==dict(phone=6,email=3,employees=10),"REVIEW_RESULT")
data=result["final_result"]
rows=[r for k in ("direct_buyers","intermediaries","leasing") for r in data[k]]
need(len(rows)==495,"ROW_COUNT")
sweep=Path(sweep)
snapshot=load(sweep/"ledger.json")
need(sha(snapshot)==ledger,"LEDGER_CHANGED")
tickets={v["id"]:v for v in json.loads(snapshot)["items"] if v["state"]=="fallback"}
need(len(tickets)==len(audit["rejected"])==18 and set(tickets)=={r["ticket"] for r in audit["rejected"]},"TICKETS")
cards=[]
for entry in audit["rejected"]:
    ticket=entry["ticket"]
    need(str(uuid.UUID(ticket))==ticket,"TICKET_ID")
    item=tickets[ticket]
    owner=item["owner"]
    receipt=json.loads(load(sweep/("rejected-"+ticket+".json")))
    matches=[r for r in rows if r.get("ИНН")==entry["inn"]]
    need(len(matches)==1 and item["reason"]=="parse_failed" and
         receipt["id"]==ticket and receipt["receipt_key"]==item["receipt_key"] and
         receipt["reason"]=="SABY_EXPORT_IDENTITY_MISMATCH_FULL_SHORT_NAME","RECEIPT")
    card=matches[0]["__evidence"]["saby"]
    need(card["inn"]==entry["inn"]==owner["inn"]==receipt["inn"] and card["kpp"]==owner["kpp"]
         and entry["xlsx_recovered"] is False,"CARD_OWNER")
    cards.append(dict(name=owner["name"],saby_card=card,receipt=receipt,xlsx_restored=False))
contents["Saby-cards-18.json"]=json.dumps(dict(job=job,source="saby_card",cards=cards,
    xlsx_restored=0,new_orders=0),ensure_ascii=False,indent=2).encode()
target=base/"Ryazan-Saby-b3c335396df7.zip"
def verify(file):
    s=file.lstat()
    need(stat.S_ISREG(s.st_mode) and not s.st_mode&0o077 and s.st_size<134217728,"ZIP_PATH")
    with zipfile.ZipFile(file) as z:
        need(sorted(z.namelist())==sorted(contents) and all(z.getinfo(n).file_size==len(b)
             and z.read(n)==b for n,b in contents.items()),"ZIP_CONTENTS")
if not os.path.lexists(target):
    fd,name=tempfile.mkstemp(dir=base,prefix=".pack-")
    try:
        with os.fdopen(fd,"wb") as stream:
            with zipfile.ZipFile(stream,"w",compression=zipfile.ZIP_DEFLATED) as z:
                for n,b in contents.items():z.writestr(n,b)
            stream.flush()
            os.fsync(stream.fileno())
        verify(Path(name))
        os.link(name,target)
    finally:
        os.unlink(name)
verify(target)
print("PACKAGE_OK",target,"REVIEW_CHANGES",summary["changed_rows"],"SABY_CARDS",len(cards),"XLSX_RESTORED 0 NEW_ORDERS 0",flush=True)
"""

def package_results(job,before):
    folder=Path(before["exportRoot"])/"sweep-82bc3dce-5c89-4528-8a3a-afa2a7b00c01"
    run(*AS,"python3","-I","-c",PACKAGE,job,str(folder),before["source"],before["ledger"],timeout=120)

def unchanged(job,before):
    verify_files(OLD)
    verify_service()
    need(probe(job)==before,"QUEUE_OR_RESULT_CHANGED")

def started(job):
    for _ in range(40):
        try:
            return probe(job)
        except (sp.CalledProcessError,sp.TimeoutExpired):
            time.sleep(1)
    raise RuntimeError("STARTUP_TIMEOUT")

def rollout(job,before):
    check_override(AFTER)
    unchanged(job,before)
    stopped=switched=launched=False
    try:
        run("systemctl","stop",SERVICE)
        stopped=True
        verify_files(OLD)
        run(*AS,"git","checkout","--detach",NEW)
        switched=True
        launched=True
        run("systemctl","start",SERVICE)
        current=started(job)
        verify_files(NEW)
        verify_service()
        need(current==before,"CURSOR_RESULT_OR_LEDGER_CHANGED")
    except BaseException:
        if stopped:
            if launched:
                # A job admitted during restart must never be interrupted.
                try:
                    safe=probe(job)
                    safe=safe["idle"] and safe["latest"]
                except Exception:
                    safe=sp.run(["systemctl","is-active","--quiet",SERVICE]).returncode!=0
                if not safe:
                    print("VPS_CHECK_STOP SERVICE_BUSY_OR_UNCONFIRMED",flush=True)
                    raise
                run("systemctl","stop",SERVICE)
            if switched:
                run(*AS,"git","checkout","--detach",OLD)
            run("systemctl","start",SERVICE)
            restored=started(job)
            verify_files(OLD)
            verify_service()
            need(restored==before,"RESTORED_CODE_CHECK_DATA")
            print("PREVIOUS_RELEASE_RESTORED",flush=True)
        raise
    print("UPDATE_OK",NEW,"SABY_ONLY CURSOR_RESULT_LEDGER_ARTIFACTS_PRESERVED NO_JOB_STARTED",flush=True)

def main():
    global AFTER
    parser=argparse.ArgumentParser()
    parser.add_argument("job")
    parser.add_argument("--install",action="store_true")
    args=parser.parse_args()
    need(os.geteuid()==0 and args.job=="02c6905f-33c9-4473-a68a-1d35ed426904","ROOT_AND_JOB_REQUIRED")
    os.umask(0o077)
    os.chdir(APP)
    with open("/run/lock/rr-saby-verified-names.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        current=git("rev-parse","HEAD")
        if current in (OLD,NEW) and DROP.is_file() and not DROP.is_symlink() and DROP.read_bytes()==PREVIOUS_AFTER.encode():
            AFTER=PREVIOUS_AFTER
        need(current in (OLD,NEW),"UNEXPECTED_LIVE_REVISION")
        verify_files(current)
        verify_service()
        before=probe(args.job)
        print("CHECKPOINT",verify_idle(before),flush=True)
        if current==NEW:
            if args.install:package_results(args.job,before)
            need(probe(args.job)==before,"QUEUE_OR_RESULT_CHANGED")
            print("ALREADY_UPDATED",NEW,"NO_JOB_STARTED",flush=True)
            return
        need(git("rev-parse",NEW+"^{commit}")==NEW,"MISSING_RELEASE")
        run(*AS,"git","merge-base","--is-ancestor",OLD,NEW)
        need(set(git("diff","--name-only",OLD,NEW).splitlines())==CHANGES,"UNEXPECTED_DIFF")
        if args.install:package_results(args.job,before)
        test_tree(args.job,before)
        unchanged(args.job,before)
        if args.install:
            rollout(args.job,before)
        else:
            unchanged(args.job,before)
            print("VERIFIED_NO_CHANGES NO_JOB_STARTED",flush=True)

if __name__=="__main__":
    try:
        main()
    except (sp.CalledProcessError,sp.TimeoutExpired) as e:
        raise SystemExit("VPS_CHECK_STOP command="+str(e.cmd[0])) from None
    except (RuntimeError,BlockingIOError) as e:
        raise SystemExit("VPS_CHECK_STOP "+str(e)) from None
