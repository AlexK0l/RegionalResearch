"""Check the pinned FNS name verifier. Install on explicit request after live source and idle checks."""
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
OLD = "ae4e0d9a2988c100679b619276d82bcc336d58f2"
NEW = "b3a0f54d55f9f472c4080e028603b2e90da76461"
FLAG = "SABY_STAGE12_GIRBO_NAMES_ENABLED"
PRIOR = "SABY_STAGE12_REPORT_NAME_CHECK_ENABLED"
NAV = "SABY_STAGE12_REVIEW_NAVIGATION_ENABLED"
DROP = Path("/etc/systemd/system/regionalresearch.service.d/66-saby-girbo-names.conf")
CHECK = "scripts/saby-name-sources.mjs"
CHANGES = {"src/saby"+x+".js" for x in ("IndividualLookup","ReportNameCheck","Stage12ExcelPipeline",
           "IndependentNameBridge","GirBoNames")}
CHANGES.update({CHECK,"test/saby-report-name-check.test.js","test/saby-name-sources.test.js"})
TESTS = ["test/saby-"+x+".test.js" for x in ("card-readiness","export-atomic-snapshot",
    "export-dialog-browser","export-owner-recovery","export-pipeline","export-serial-adapter",
    "export-workbook","public-identity-fallback","report-name-check","stage12-owner-window","company-registry","review-navigation")]
TESTS.extend(["test/girbo-backfill.test.js","test/saby-name-sources.test.js","tests/wip-saby-restored-notifications.test.mjs"])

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
  if(c.source_mode!=="saby"||c.phase!=="completed"||!root||!c.saby_continuation_source_job_id||
     root!==env.SABY_STAGE12_WHOLE_REGION_SOURCE_JOB_ID||root!==c.saby_whole_region_run?.root_source_id||
     !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s?.xlsx_pipeline_id)||
     !c.final_result||!c.saby_stats?.fullSweepCompleted||c.saby_stats.xlsxBlocked||c.saby_stats.circuitOpen||
     Object.keys(s.xlsx_owner_deferrals||{}).length||new Set(s.attempted).size!==s.attempted.length||
     new Set(s.planned_inns).size!==s.planned_inns.length)throw Error("SCOPE");
  const account=hash(env.SABY_LOGIN.trim().toLowerCase());
  const file=path.resolve(env.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports",account,"sweep-"+s.xlsx_pipeline_id,"ledger.json");
  if(!fs.lstatSync(file).isFile()||fs.statSync(file).size>64*1024*1024)throw Error("LEDGER");
  const metrics=s.xlsx_metrics;
  console.log(JSON.stringify({idle,latest:true,planned:s.planned_inns.length,attempts:s.attempted.length,
    full:s.attempted.filter(v=>v.startsWith("full:")).length,retry:s.attempted.filter(v=>v.startsWith("retry:")).length,
    ordered:metrics.acknowledged,parsed:metrics.parsed,rejected:metrics.rejected,
    ledger:hash(fs.readFileSync(file)),since:Math.floor(Date.parse(c.saby_whole_region_run.started_at)/1000)-600,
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

def verify_service(updated):
    run("systemctl","is-active","--quiet",SERVICE)
    pid=int(run("systemctl","show",SERVICE,"-p","MainPID","--value",stdout=sp.PIPE,text=True).stdout)
    need(pid>1,"SERVICE_PID")
    env=Path("/proc",str(pid),"environ").read_bytes().split(b"\x00")
    need((PRIOR+"=true").encode() in env,"PRIOR_NAME_CHECK_DISABLED")
    need((NAV+"=true").encode() in env,"PRIOR_NAVIGATION_DISABLED")
    values=[v for v in env if v.startswith((FLAG+"=").encode())]
    need(values==([(FLAG+"=true").encode()] if updated else []),"UNEXPECTED_FLAG")

def verified_sample(lines):
    def one(name):
        matches=[l.split(" ",1)[1] for l in lines if l.startswith("EVIDENCE_"+name+" ")]
        need(len(matches)==1,"MISSING_OR_DUPLICATED_"+name)
        try:
            obj=json.loads(matches[0])
        except ValueError:
            raise RuntimeError("INVALID_"+name) from None
        need(type(obj) is dict,"INVALID_"+name)
        return obj
    need(one("PRESERVED")==dict(cursor=True,result=True,ledger=True),"PRESERVATION_UNCONFIRMED")
    totals=one("RESULT")
    need(totals.get("source")=="gir_bo" and totals.get("new_orders")==0,"UNEXPECTED_SOURCE")
    if totals.get("stop") is not None or totals.get("checked")!=57 or totals.get("remaining")!=0:
        return False
    excel,names=one("EXCEL"),one("NAMES")
    for group,expected in [(excel,range(1,14)),(names,range(14,58))]:
        need(all(isinstance(v,list) and all(type(i) is int for i in v) for v in group.values()),"INVALID_SLOTS")
        need(sorted(i for v in group.values() for i in v)==list(expected),"CHANGED_SLOTS")
    owners=len(excel.get("owner_distinct_pair",[]))
    captions=len(names.get("catalog_consistent",[]))
    need(owners==totals.get("owner_pairs") and captions==totals.get("catalog_pairs"),"INCONSISTENT_COUNTS")
    return owners>0 and captions>0

def test_tree(job,before):
    need((APP/"node_modules/xlsx").is_dir(),"MISSING_DEPENDENCIES")
    with tempfile.TemporaryDirectory(prefix="rr-saby-girbo-",dir="/tmp") as name:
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
        if p.returncode or stats.get("tests",0)<187 or stats.get("tests")!=stats.get("pass"):
            print(p.stdout[-3500:])
            raise RuntimeError("CANDIDATE_TEST_FAILED")
        # Run the new read-only auditor with live paths, under the app UID.
        unchanged(job,before)
        with sp.Popen(["journalctl","-u",SERVICE,"--since","@"+str(before["since"]),
                       "--no-pager","-o","cat"],stdout=sp.PIPE) as log:
            try:
                result=sp.run(NODE+[str(d/CHECK),job],stdin=log.stdout,cwd=APP,timeout=900,
                              stdout=sp.PIPE,stderr=sp.STDOUT,text=True)
            finally:
                log.stdout.close()
            lines=[l for l in result.stdout.splitlines() if l.startswith("EVIDENCE_")]
            for line in lines:
                print(line,flush=True)
            need(result.returncode==0,"DIAGNOSTIC_FAILED")
            need(log.wait()==0,"JOURNAL_FAILED")
            return verified_sample(lines)

def unchanged(job,before):
    verify_files(OLD)
    verify_service(False)
    need(probe(job)==before,"QUEUE_OR_RESULT_CHANGED")

def started(job):
    for _ in range(40):
        try:
            return probe(job)
        except (sp.CalledProcessError,sp.TimeoutExpired):
            time.sleep(1)
    raise RuntimeError("STARTUP_TIMEOUT")

def rollout(job,before):
    need(not os.path.lexists(DROP),"EXISTING_OVERRIDE")
    run(*NODE,"-e","if(process.env."+FLAG+"!==undefined)process.exit(2)")
    unchanged(job,before)
    stopped=switched=created=launched=False
    try:
        run("systemctl","stop",SERVICE)
        stopped=True
        verify_files(OLD)
        run(*AS,"git","checkout","--detach",NEW)
        switched=True
        DROP.parent.mkdir(mode=0o755,exist_ok=True)
        with DROP.open("x") as f:
            created=True
            f.write("[Service]\nEnvironment="+FLAG+"=true\n")
        run("systemctl","daemon-reload")
        launched=True
        run("systemctl","start",SERVICE)
        current=started(job)
        verify_files(NEW)
        verify_service(True)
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
            if created:
                DROP.unlink()
            if switched:
                run(*AS,"git","checkout","--detach",OLD)
            run("systemctl","daemon-reload")
            run("systemctl","start",SERVICE)
            restored=started(job)
            verify_files(OLD)
            verify_service(False)
            need(restored==before,"RESTORED_CODE_CHECK_DATA")
            print("PREVIOUS_RELEASE_RESTORED",flush=True)
        raise
    print("UPDATE_OK",NEW,"CURSOR_RESULT_LEDGER_PRESERVED NO_JOB_STARTED",flush=True)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("job")
    parser.add_argument("--install-if-verified",action="store_true")
    args=parser.parse_args()
    need(os.geteuid()==0 and re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}",args.job),"ROOT_AND_JOB_REQUIRED")
    os.umask(0o077)
    os.chdir(APP)
    with open("/run/lock/rr-saby-verified-names.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        current=git("rev-parse","HEAD")
        need(current in (OLD,NEW),"UNEXPECTED_LIVE_REVISION")
        verify_files(current)
        verify_service(current==NEW)
        before=probe(args.job)
        print("CHECKPOINT",verify_idle(before),flush=True)
        if current==NEW:
            print("ALREADY_UPDATED",NEW,"NO_JOB_STARTED",flush=True)
            return
        need(git("rev-parse",NEW+"^{commit}")==NEW,"MISSING_RELEASE")
        run(*AS,"git","merge-base","--is-ancestor",OLD,NEW)
        need(set(git("diff","--name-only",OLD,NEW).splitlines())==CHANGES,"UNEXPECTED_DIFF")
        verified=test_tree(args.job,before)
        if args.install_if_verified and verified:
            rollout(args.job,before)
        else:
            unchanged(args.job,before)
            print("VERIFIED_NO_CHANGES" if verified else "SOURCE_CHECK_INCOMPLETE NO_CHANGES NO_JOB_STARTED",flush=True)

if __name__=="__main__":
    try:
        main()
    except (sp.CalledProcessError,sp.TimeoutExpired) as e:
        raise SystemExit("VPS_CHECK_STOP command="+str(e.cmd[0])) from None
    except (RuntimeError,BlockingIOError) as e:
        raise SystemExit("VPS_CHECK_STOP "+str(e)) from None
