"""Check original files and isolated Saby profiles before deploying. Never enqueue work."""
import argparse
import tarfile
import hashlib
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
OLD = "c1a5e9c46147f469d1873b64a7eb0c30ffd5f1c5"
NEW = "2b911bc85f60f1636169f36d5ec83c0039463fff"
FLAG = "SABY_STAGE12_GIRBO_NAMES_ENABLED"
PREVIOUS_DISABLED = (FLAG,"GIRBO_STAGE_ENABLED","SABY_INN_RECOVERY_ENABLED","STAGE13_AI_SABY_ONLY_ENABLED")
DISABLED = tuple(k for k in PREVIOUS_DISABLED if k!="GIRBO_STAGE_ENABLED")
PRIOR = "SABY_STAGE12_REPORT_NAME_CHECK_ENABLED"
NAV = "SABY_STAGE12_REVIEW_NAVIGATION_ENABLED"
DROP = Path("/etc/systemd/system/regionalresearch.service.d/66-saby-girbo-names.conf")
AFTER = "[Service]\n"+"".join("Environment="+key+"=false\n" for key in DISABLED)
PREVIOUS_AFTER = "[Service]\n"+"".join("Environment="+key+"=false\n" for key in PREVIOUS_DISABLED)
CHECK = "scripts/saby-review-coverage.mjs"
CHANGES = set(["src/sabyPublicRegisteredIdentity.js","src/sabyReportNameCheck.js","test/saby-public-registered-identity.test.js","test/saby-report-name-check.test.js","test/saby-review-navigation.test.js","scripts/saby-profile-audit.mjs","test/saby-profile-audit.test.js"])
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
    headers:{Authorization:"Bearer "+env.API_ACCESS_TOKEN.trim()}});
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
    account,exportRoot:path.dirname(dir),rejections,artifacts:artifacts.digest("hex"),ledger:hash(fs.readFileSync(file)),since:Math.floor(Date.parse(c.saby_whole_region_run.started_at)/1000)-600,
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

# The only payload that may leave a backup is an exact byte-for-byte
# match for a previously rejected Saby workbook in the same account.
BACKUPS=Path("/var/backups/regionalresearch")
MAX_FILE=32*1024*1024
def backup_matches(folder,account,wanted):
    need(re.fullmatch("[a-f0-9]{64}",account),"ACCOUNT_SCOPE")
    found={}
    archives=sorted(folder.glob("regionalresearch-full-*.tar.gz"),reverse=True)
    total=0
    prefix="data/saby-native-exports/"+account+"/"
    for archive in archives[:3]:
        need(not archive.is_symlink() and archive.resolve()==archive and archive.is_file(),"BACKUP_PATH")
        if archive.stat().st_size>4*1024**3:
            print("ARCHIVE_LIMIT SKIPPED_LARGE_BACKUP",flush=True)
            continue
        with tarfile.open(archive,mode="r|gz") as stream:
            for n,item in enumerate(stream):
                total+=max(0,item.size)
                need(n<100000 and total<=12*1024**3,"ARCHIVE_LIMIT")
                if not item.isfile() or not item.name.startswith(prefix) or not item.name.lower().endswith(".xlsx"):
                    continue
                if any(x in (".","..","") for x in item.name.split("/")) or not 0<item.size<=MAX_FILE or item.size not in wanted.values():
                    continue
                with stream.extractfile(item) as f:
                    payload=f.read(MAX_FILE+1)
                digest=hashlib.sha256(payload).hexdigest()
                if len(payload)==item.size==wanted.get(digest):
                    found[digest]=payload
    return found

# Read application files and deliver matching originals ONLY as the service UID.
COPY_TOOL=r"""
import sys,os,stat,hashlib,json,tempfile
from pathlib import Path
os.umask(0o077)
data=json.loads(sys.stdin.buffer.readline())
root=Path(data['root'])
assert root.is_absolute() and root.resolve()==root and root.is_dir()
wanted=data['wanted']
inbox=root/("copies-"+data['pipeline'])
def add(blob):
    key=hashlib.sha256(blob).hexdigest()
    if wanted.get(key)!=len(blob):return
    inbox.mkdir(mode=0o700,exist_ok=True)
    if inbox.resolve()!=inbox or inbox.stat().st_mode&0o077:raise RuntimeError('COPY_DIR')
    dest=inbox/(key+".xlsx")
    with tempfile.NamedTemporaryFile(dir=inbox) as tmp:
        tmp.write(blob);tmp.flush();os.fsync(tmp.fileno())
        try:os.link(tmp.name,dest)
        except FileExistsError:
            if not stat.S_ISREG(dest.lstat().st_mode) or dest.stat().st_size!=len(blob) or dest.read_bytes()!=blob:
                raise RuntimeError("COPY_CONFLICT")
    h=os.open(inbox,os.O_RDONLY|os.O_DIRECTORY)
    try:os.fsync(h)
    finally:os.close(h)
    seen.add(key)
seen=set()
for size in data["sizes"]:
    blob=sys.stdin.buffer.read(size)
    if len(blob)!=size or wanted.get(hashlib.sha256(blob).hexdigest())!=size:raise RuntimeError("COPY_BYTES")
    add(blob)
candidates=0
for folder in [root]+[p for p in root.iterdir() if p.name.startswith(("sweep-","copies-")) and p.is_dir() and not p.is_symlink()]:
    if folder.resolve()!=folder:raise RuntimeError("COPY_PATH")
    for item in folder.iterdir():
        if item.suffix.lower()!=".xlsx":continue
        info=item.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_size not in wanted.values():continue
        candidates+=1
        if candidates>4096:raise RuntimeError("COPY_LIMIT")
        with os.fdopen(os.open(item,os.O_RDONLY|os.O_NOFOLLOW),"rb") as f:
            blob=f.read(info.st_size+1)
        if len(blob)==info.st_size:add(blob)
print(len(seen))
"""

def recover_archives(before):
    account=before["account"]
    root=Path(before["exportRoot"])
    need(root.name==account and root.is_absolute(),"ROOT_SCOPE")
    wanted=dict(before["rejections"])
    need(len(wanted)==18 and all(re.fullmatch("[a-f0-9]{64}",k) and 0<v<=MAX_FILE for k,v in wanted.items()),"FILE_KEYS")
    matches=backup_matches(BACKUPS,account,wanted)
    header=json.dumps(dict(root=str(root),pipeline="82bc3dce-5c89-4528-8a3a-afa2a7b00c01",wanted=wanted,
                           sizes=[len(v) for v in matches.values()])).encode()+b"\n"
    result=run(*AS,"python3","-I","-c",COPY_TOOL,input=header+b"".join(matches.values()),stdout=sp.PIPE,timeout=180)
    count=int(result.stdout)
    need(len(matches)<=count<=18,"COPY_COUNT")
    print("ARCHIVE_MATCHES",dict(backup=len(matches),unique=count,missing=18-count,new_orders=0),flush=True)

def profile_audit(job,before,d):
    with sp.Popen(["journalctl","-u",SERVICE,"--since","@"+str(before["since"]),
                   "--no-pager","-o","cat"],stdout=sp.PIPE) as log:
        try:
            result=sp.run(NODE+[str(d/"scripts/saby-profile-audit.mjs"),job,"--check-saby"],
                          stdin=log.stdout,cwd=APP,timeout=1350,stdout=sp.PIPE,stderr=sp.STDOUT,text=True)
        finally:
            log.stdout.close()
        lines=[l for l in result.stdout.splitlines() if l.startswith(("SABY_PROFILE_PLAN ","SABY_PROFILE_RESULT "))]
        for line in lines:print(line,flush=True)
        need(result.returncode==0 and log.wait()==0 and len(lines)==2,"PROFILE_AUDIT_FAILED")
        plan,verified=[json.loads(line.split(" ",1)[1]) for line in lines]
        need(verified["new_orders"]==0 and verified["checked"]+verified["remaining"]==plan["eligible"],"PROFILE_SCOPE")
        return verified["confirmed"]>0 and verified["stop"] is None

def validate_audit(lines):
    need(len(lines)==1 and lines[0].startswith("REVIEW_COVERAGE "),"EXPECTED_ONE_AUDIT")
    x=json.loads(lines[0].split(" ",1)[1])
    need(x.get("orders")==135 and x.get("parsed")==117 and x.get("rejected")==18 and
         x.get("xlsx_name_rejections",{}).get("total")==18 and x.get("new_saves")==0,
         "SABY_RECEIPT_AUDIT")
    need(x.get("registry_available") is True,"SABY_CATALOG_MISSING")
    need(x["missing_originals"]+x["matching_files"]==18 and
         0<=x["staged"]<=x["reconciled"]<=x["matching_files"]<=18,"ARCHIVE_COUNTS")
    if x.get("timing",{}).get("complete"):
        need(x["timing"].get("visits")==604 and x["name_reviews"]["total"]==88 and
             x["ip_reviews"]["unique"]==8,"SABY_REVIEW_COUNTS")
    else:
        print("JOURNAL_INCOMPLETE RECEIPTS_VERIFIED_SEPARATELY",flush=True)

def test_tree(job,before,stage=False):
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
        if p.returncode or stats.get("tests",0)<282 or stats.get("tests")!=stats.get("pass"):
            print("\n".join(x for x in p.stdout.splitlines() if x.startswith("not ok"))[:3500])
            raise RuntimeError("CANDIDATE_TEST_FAILED")
        # Run the new read-only auditor with live paths, under the app UID.
        unchanged(job,before)
        if stage:
            recover_archives(before)
            unchanged(job,before)
        archive_audit(job,before,d,stage)
        unchanged(job,before)
        return profile_audit(job,before,d) if stage else False

def archive_audit(job,before,d,stage):
    with sp.Popen(["journalctl","-u",SERVICE,"--since","@"+str(before["since"]),
                   "--no-pager","-o","cat"],stdout=sp.PIPE) as log:
        try:
            result=sp.run(NODE+[str(d/CHECK),job]+(["--stage-reviewed"] if stage else []),stdin=log.stdout,cwd=APP,timeout=900,
                          stdout=sp.PIPE,stderr=sp.STDOUT,text=True)
        finally:
            log.stdout.close()
        lines=[l for l in result.stdout.splitlines() if l.startswith("REVIEW_COVERAGE ")]
        for line in lines:
            print(line,flush=True)
        need(result.returncode==0,"DIAGNOSTIC_FAILED")
        need(log.wait()==0,"JOURNAL_FAILED")
        validate_audit(lines)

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
            if args.install:recover_archives(before)
            archive_audit(args.job,before,APP,args.install)
            need(probe(args.job)==before,"QUEUE_OR_RESULT_CHANGED")
            print("ALREADY_UPDATED",NEW,"NO_JOB_STARTED",flush=True)
            return
        need(git("rev-parse",NEW+"^{commit}")==NEW,"MISSING_RELEASE")
        run(*AS,"git","merge-base","--is-ancestor",OLD,NEW)
        need(set(git("diff","--name-only",OLD,NEW).splitlines())==CHANGES,"UNEXPECTED_DIFF")
        verified=test_tree(args.job,before,stage=args.install)
        unchanged(args.job,before)
        if args.install and not verified:
            print("PROFILE_NOT_CONFIRMED KEPT_CURRENT_RELEASE NO_JOB_STARTED",flush=True)
            return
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
    except tarfile.TarError:
        raise SystemExit("VPS_CHECK_STOP BACKUP_READ_ERROR") from None
    except (RuntimeError,BlockingIOError) as e:
        raise SystemExit("VPS_CHECK_STOP "+str(e)) from None
