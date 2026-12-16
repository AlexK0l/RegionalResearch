"""Check the current Saby sweep and test an isolated Git tree on the VPS.
Only --install can switch an idle service. No job creation or resumption.
Run as root, passing the existing continuation job UUID as an argument.
"""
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
USER = SERVICE = "regionalresearch"
OLD = "71a02a67b04049cea9af35f1c7a8512f0b2af4f3"
NEW = "e966630e80aa9d827ef7775cb47f18459e8de75b"
BRANCH = "wip/saby-verified-names-20261216"
AUDIT = "05a9fee8c93a437b8760e858ebe31dfc09350a03"
AUDIT_PATH = "scripts/saby-continuation-audit.mjs"
DROP = Path("/etc/systemd/system/regionalresearch.service.d/64-saby-report-names.conf")
FLAG = "SABY_STAGE12_REPORT_NAME_CHECK_ENABLED"
CHANGES = {"src/saby"+x+".js" for x in ("Browser","CardReadiness","ExportSerialAdapter",
    "IndividualLookup","ReportNameCheck","Stage12ExcelPipeline")} | {"test/saby-report-name-check.test.js"}
TESTS = ["test/saby-"+x+".test.js" for x in ("card-readiness","export-atomic-snapshot",
    "export-dialog-browser","export-owner-recovery","export-pipeline","export-serial-adapter",
    "export-workbook","public-identity-fallback","report-name-check","stage12-owner-window")]
TESTS.append("tests/wip-saby-restored-notifications.test.mjs")
AS = ["sudo","-u",USER,"--"]
NODE = AS+["node","--env-file=.env","--input-type=module","-e"]
PROBE = r"""
import {createHash} from "node:crypto";
const job=process.argv[1],env=process.env;
async function get(path){
 const r=await fetch("http://127.0.0.1:10000/api/jobs"+path,{redirect:"error",signal:AbortSignal.timeout(20000),
  headers:{Authorization:"Bearer "+env.API_ACCESS_TOKEN.trim()}});
 if(!r.ok)throw Error("HTTP_"+r.status);
 return r.json();
}
const {jobs,queue}=await get(""),j=jobs.find(x=>x.id===job);
if(!j||j.mode!=="saby_only"||j.region!=="Рязанская область")throw Error("CHILD_NOT_FOUND");
const idle=queue.active===0&&queue.pending===0&&
 jobs.every(x=>["completed","failed","cancelled","canceled"].includes(x.state));
const cp=await get("/"+job+"/checkpoint"),s=cp.saby_pass_state;
if(cp.source_mode!=="saby"||!cp.saby_continuation_source_job_id||!cp.saby_continuation_root_job_id||
 cp.saby_continuation_root_job_id!==cp.saby_whole_region_run?.root_source_id||
 cp.saby_continuation_root_job_id!==env.SABY_STAGE12_WHOLE_REGION_SOURCE_JOB_ID||
 !s?.xlsx_pipeline_id||!Array.isArray(s.attempted)||!Array.isArray(s.planned_inns))throw Error("SCOPE");
console.log(JSON.stringify({parent:cp.saby_continuation_source_job_id,idle,latest:jobs[0]?.id===job,
 state:j.state,phase:cp.phase,attempts:s.attempted.length,planned:s.planned_inns.length,
 full:s.attempted.filter(v=>v.startsWith("full:")).length,blocked:cp.saby_stats?.xlsxBlocked===true,
 digest:createHash("sha256").update(JSON.stringify([cp.saby_continuation_root_job_id,
 s.xlsx_pipeline_id,s.attempted,s.planned_inns,cp.final_result])).digest("hex")}));
"""

def need(ok,reason):
    if not ok:
        raise RuntimeError(reason)

def run(*a, **kw):
    return sp.run(a,check=True,**kw)

def git(*a):
    return run(*AS,"git",*a,stdout=sp.PIPE,text=True).stdout.strip()

def probe(job, quiet=False):
    p=run(*NODE,PROBE,job,stdout=sp.PIPE,stderr=sp.PIPE if quiet else None,text=True,timeout=50)
    return json.loads(p.stdout)

def report(job,parent):
    code=git("show",AUDIT+":"+AUDIT_PATH)
    fd,name=tempfile.mkstemp(prefix="rr-saby-audit-",suffix=".json",dir="/root")
    try:
        with os.fdopen(fd,"wb") as out, sp.Popen(["journalctl","-u",SERVICE,"--since",
                "2026-12-15 13:13:40 UTC","--no-pager","-o","short-iso-precise"],stdout=sp.PIPE) as log:
            try:
                run(*NODE,code,"audit",job,parent,stdin=log.stdout,stdout=out,timeout=180)
            finally:
                log.stdout.close()
            need(log.wait()==0,"JOURNAL_FAILED")
        data=json.loads(Path(name).read_text())
    except BaseException:
        Path(name).unlink(missing_ok=True)
        raise
    print("REPORT="+name,flush=True)
    return data

def reconciled(d):
    s=d["sweep"]
    c=d["checkpoint"]
    states=s["states"]
    parsed=states.get("parsed",0)
    rejected=states.get("fallback",0)
    n=parsed+rejected
    runs=[d["parent"],d["child"]]
    return (all(r["finished"] and r.get("new_openai_requests") is False for r in runs)
        and not c["blocked"] and not c["circuit_open"] and c["logged_visits_absent"]==0
        and not any(s[k] for k in ("artifact_issues","repeat_inn_in_log","duplicate_inns",
            "duplicate_receipts","orders_missing_from_ledger"))
        and set(states)<={"parsed","fallback"} and sum(r["clicks"] for r in runs)==n
        and sum(r["order_count"] for r in runs)==n and sum(r["parsed"] for r in runs)==parsed
        and sum(r["rejected"] for r in runs)==rejected
        and c["workbook_counters"]==dict(ordered=n,parsed=parsed,rejected=rejected))

def test_tree():
    need((APP/"node_modules/xlsx").is_dir(),"MISSING_DEPENDENCIES")
    with tempfile.TemporaryDirectory(prefix="rr-saby-names-",dir="/tmp") as name:
        d=Path(name)
        with sp.Popen(AS+["git","archive",NEW],stdout=sp.PIPE) as arc:
            try:
                run("tar","-xf","-","-C",name,stdin=arc.stdout)
            finally:
                arc.stdout.close()
            need(arc.wait()==0,"ARCHIVE_FAILED")
        (d/"node_modules").symlink_to(APP/"node_modules",target_is_directory=True)
        # Git archive respects the root umask. Make only this clean test
        # tree readable. No .env, cookies or application data are copied.
        need(not (d/".env").exists(),"UNEXPECTED_ENV")
        for p in d.rglob("*"):
            if not p.is_symlink():
                p.chmod(0o755 if p.is_dir() else 0o644)
        d.chmod(0o755)
        p=sp.run(AS+["env","SABY_CATALOG_BROWSER_FIXTURES=1","node","--test",
            "--test-concurrency=1","--test-reporter=tap",*TESTS],cwd=name,stdout=sp.PIPE,stderr=sp.STDOUT,
            timeout=600,text=True)
        stats={k:int(v) for k,v in re.findall(r"^# (tests|pass|fail|skipped|cancelled|todo) (\d+)\s*$",p.stdout,re.M)}
        print("TESTS",stats,flush=True)
        if p.returncode or stats.get("tests",0)<137 or stats.get("tests")!=stats.get("pass"):
            print(p.stdout[-5000:])
            raise RuntimeError("CANDIDATE_TEST_FAILED")

def unchanged(job,before):
    current=probe(job)
    need(current==before and current["idle"] and current["latest"],"JOB_CHANGED")
    need(git("rev-parse","HEAD")==OLD and not git("status","--porcelain","--untracked-files=no"),"WORKTREE_CHANGED")
    run("systemctl","is-active","--quiet",SERVICE)

def rollout(job,before):
    need(not DROP.exists() and not DROP.is_symlink(),"EXISTING_OVERRIDE")
    # Avoid overriding an explicit operator setting.
    run(*NODE,'if(process.env.'+FLAG+'!==undefined)process.exit(2)')
    unchanged(job,before)
    switched=created=stopped=False
    try:
        run("systemctl","stop",SERVICE)
        stopped=True
        need(git("rev-parse","HEAD")==OLD and not git("status","--porcelain","--untracked-files=no"),"WORKTREE_CHANGED")
        run(*AS,"git","checkout","--detach",NEW)
        switched=True
        DROP.parent.mkdir(mode=0o755,exist_ok=True)
        with DROP.open("x") as f:
            created=True
            f.write("[Service]\nEnvironment="+FLAG+"=true\n")
        run("systemctl","daemon-reload")
        run("systemctl","start",SERVICE)
        for _ in range(35):
            try:
                current=probe(job,True)
                break
            except (sp.CalledProcessError,sp.TimeoutExpired):
                time.sleep(1)
        else:
            raise RuntimeError("STARTUP_TIMEOUT")
        run("systemctl","is-active","--quiet",SERVICE)
        need(git("rev-parse","HEAD")==NEW,"HEAD_AFTER_START")
        need(current["digest"]==before["digest"] and current["parent"]==before["parent"],"CURSOR_CHANGED")
        pid=int(run("systemctl","show",SERVICE,"-p","MainPID","--value",stdout=sp.PIPE).stdout)
        need(pid>1 and (FLAG+"=true").encode() in Path("/proc",str(pid),"environ").read_bytes().split(b"\0"),
            "FLAG_NOT_EFFECTIVE")
    except BaseException:
        if stopped:
            # Never stop a job admitted after startup to roll code back.
            try:
                busy=not probe(job,True)["idle"]
            except Exception:
                busy=sp.run(["systemctl","is-active","--quiet",SERVICE]).returncode==0
            if busy:
                print("SERVICE_BUSY_OR_UNCONFIRMED_CHECK_MANUALLY")
                raise
            run("systemctl","stop",SERVICE)
            if created:
                DROP.unlink()
            if switched:
                run(*AS,"git","checkout","--detach",OLD)
            run("systemctl","daemon-reload")
            run("systemctl","start",SERVICE)
            print("PREVIOUS_RELEASE_RESTARTED")
        raise
    print("UPDATE_OK",NEW,"CURSOR_AND_RESULT_PRESERVED","NO_JOB_STARTED")

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("job")
    parser.add_argument("--install",action="store_true")
    args=parser.parse_args()
    need(os.geteuid()==0 and re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}",args.job),"ROOT_AND_JOB_REQUIRED")
    os.umask(0o077)
    os.chdir(APP)
    with open("/run/lock/rr-saby-verified-names.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        run("systemctl","is-active","--quiet",SERVICE)
        before=probe(args.job)
        print("CHECKPOINT", {k:before[k] for k in ("state","phase","idle","attempts","full","planned","blocked")},flush=True)
        data=report(args.job,before["parent"])
        if not before["idle"] or before["state"]!="completed" or not before["latest"]:
            print("BUSY_OR_NEWER_JOB_NO_CHANGES")
            return
        need(before["phase"] in ("saby","completed") and not before["blocked"] and reconciled(data),"REVIEW_REPORT_BEFORE_UPDATE")
        need(before["attempts"]==data["checkpoint"]["attempts"] and before["full"]>=285,"CURSOR_MISMATCH")
        need(git("rev-parse","HEAD")==OLD,"UNEXPECTED_LIVE_REVISION")
        run(*AS,"git","fetch","--no-tags","origin",BRANCH)
        need(git("rev-parse","FETCH_HEAD")==NEW,"CANDIDATE_CHANGED")
        git("merge-base","--is-ancestor",OLD,NEW)
        need(set(git("diff","--name-only",OLD,NEW).splitlines())==CHANGES,"UNEXPECTED_DIFF")
        unchanged(args.job,before)
        test_tree()
        if args.install:
            rollout(args.job,before)
        else:
            print("VERIFIED_NO_CHANGES")

if __name__=="__main__":
    try:
        main()
    except sp.CalledProcessError as e:
        # Never echo the in-memory probe, credentials or application data.
        raise SystemExit("VPS_CHECK_STOP command="+str(e.cmd[0])+" exit="+str(e.returncode)) from None
