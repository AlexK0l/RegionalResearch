#!/usr/bin/env python3
"""Install exactly the live-tested Stage12 candidate, not origin/main.
The known contact-completeness exception is checked, not hidden.
Root-only; run through systemd with an independent ExecStopPost rollback.
No migration, dependency install, profile operation or live DB replacement.
"""
import contextlib
import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
from pathlib import Path

os.umask(0o077)
ROOT = Path("/opt/regionalresearch")
DB = ROOT / "data/checkpoints.sqlite"
BASE = Path(__file__).resolve().parent
STATE = BASE / "deploy-state.json"
OLD = "efc5b7c3c8ec4b429d3f014ebcbaac281d4d7ad9"
NEW = "fcc849f05bfc4089fcdd4775ff34dd72041269e0"
BRANCH = "release/saby-187"
REMOTE = "refs/remotes/origin/" + BRANCH
SERVICE = "regionalresearch.service"
PROMO = "promoeditor.service"
X11 = "regionalresearch-saby-xvfb.service"
MIB = 1024 * 1024
# This is the independently verified backup created by the previous
# rolled-back installation attempt. Reuse it only after matching the
# recorded SHA and the entire current logical checkpoint/queue state.
PRIOR_BACKUP = Path("/var/backups/regionalresearch/release-187-20261201-081421-199273")
PRIOR_SHA = "937a4c6c31fcb7a840aa88c84b616e8868028060bd6d95fd8a5b9929989c4936"
CHANGED = {
    "src/sabyBrowser.js", "src/sabyContactDisclosure.js",
    "src/sabyFinancials.js", "src/sabyFleetFooterRecovery.js",
    "src/sabyFleetTree.js", "src/sabyNameSearchRecovery.js",
    "src/sabyPublicIdentityFallback.js", "src/sabySearch.js",
    "src/sabyVehicleLabels.js", "src/sabyVehicleSummary.js",
    "test/saby-contact-disclosure.test.js", "test/saby-financials.test.js",
    "test/saby-fleet-tree.test.js", "test/saby-integrated-recovery.test.js",
    "test/saby-vehicle-summary.test.js"
}

def need(ok, code):
    if not ok:
        raise RuntimeError(code)

def log(*args):
    print(*args, flush=True)

def run(*args, **kwargs):
    return subprocess.run(args, check=True, timeout=kwargs.pop("timeout", 60), **kwargs)

def out(*args):
    return run(*args, stdout=subprocess.PIPE, text=True).stdout.strip()

def git(*args):
    return out("sudo", "-u", "regionalresearch", "git", "-C", str(ROOT), *args)

def prop(unit, key):
    return out("systemctl", "show", unit, "-p", key, "--value")

def active(unit):
    return prop(unit, "ActiveState") == "active"

def pid(unit):
    return int(prop(unit, "MainPID"))

def current_branch():
    p = subprocess.run(["sudo", "-u", "regionalresearch", "git", "-C", str(ROOT),
                        "symbolic-ref", "--quiet", "--short", "HEAD"],
                       capture_output=True, text=True, timeout=30)
    need(p.returncode in (0, 1), "BRANCH_READ_FAILED")
    return p.stdout.strip() if p.returncode == 0 else None

def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()

def config_fingerprint():
    return {
        "env_sha256": digest(ROOT / ".env"),
        "unit_sha256": hashlib.sha256(out("systemctl", "cat", SERVICE).encode()).hexdigest()
    }

def atomic(path, value):
    tmp = path.with_suffix(".partial")
    with tmp.open("w", encoding="utf-8") as f:
        json.dump(value, f, ensure_ascii=False, indent=2)
        f.write("\n")
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)
    fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)

def validate_report(r):
    s = r["stats"]
    need(r["candidate_revision"] == NEW and r["reference_revisions"] == ["180", "183", "185"],
         "WRONG_ACCEPTANCE_REVISION")
    expected = {
        "companies": 32, "visited": 32, "visits": 55, "identities": 31,
        "companies_with_any_saby_evidence": 31, "revenue": 30, "employees": 21,
        "whole_fleets": 20, "partial_fleets": 3, "historical_missing": 1,
        "historical_changed": 0, "manual_differences": 0, "card_changed_visits": 0,
        "systemic_errors": 0, "browser_restarts": 0, "prior_no_fleet_changed": 0,
        "baseline_verified_vehicles": 2854, "candidate_verified_vehicles": 2909,
        "baseline_verified_phones": 37, "candidate_verified_phones": 69,
        "baseline_verified_emails": 25, "candidate_verified_emails": 40,
        "unresolved_identity_inns": ["1660248360"], "full_sweep": True,
        "release_candidate_accepted": False, "circuit_open": False, "browser_error": None
    }
    need(all(s.get(k) == v for k, v in expected.items()), "UNREVIEWED_ACCEPTANCE_RESULT")
    rows = r["rows"]
    need(len(rows) == len({x["inn"] for x in rows}) == 32, "INVALID_ACCEPTANCE_ROWS")
    need(len(r["visits"]) == 55, "INVALID_ACCEPTANCE_VISITS")
    exceptions = [x for x in rows if x["comparison"]["historical_missing"]]
    need(len(exceptions) == 1 and exceptions[0]["inn"] == "0275009544",
         "UNREVIEWED_MISSING_DATA")
    x = exceptions[0]
    b, v = x["baseline"], x["observed"]
    need(set(x["comparison"]["historical_missing"]) == {
        "phones", "emails", "crm_phones", "crm_emails"
    } and (b["phones"], b["emails"], v["phones"], v["emails"]) == (12, 2, 1, 1)
        and b["trusted"] is True and v["trusted"] is True
        and b["revenue_rub"] == v["revenue_rub"] == 37275000000
        and b["employees"] == v["employees"] == 2922
        and b["truck_inventory_sha256"] == v["truck_inventory_sha256"]
        and not x["comparison"]["historical_changed"]
        and sum(g["count"] for g in v["partial_groups"]) == 481,
        "CONTACT_EXCEPTION_MISMATCH")
    need(all(not x["comparison"]["historical_changed"] and
             not x["comparison"]["manual_differences"] and
             not x["comparison"]["prior_no_fleet_now_observed"] for x in rows),
         "UNREVIEWED_ROW_REGRESSION")
    log("ACCEPTANCE_REVIEW_OK", "known_contact_exception=0275009544",
        "original_gate=false", "identity_exception=1660248360")

def snapshot():
    p = pid(SERVICE)
    need(p > 0 and active(SERVICE), "SERVICE_NOT_ACTIVE")
    proc = Path("/proc") / str(p)
    env = {}
    for item in (proc / "environ").read_bytes().split(bytes([0])):
        if b"=" in item:
            k, v = item.split(b"=", 1)
            env[os.fsdecode(k)] = os.fsdecode(v)
    # Node reads the same env-file as production. Never print token or raw
    # responses, including on HTTP/JSON failures.
    js = """
import fs from 'node:fs';
const need=(ok)=>{if(!ok)throw Error('QUEUE_OR_HEALTH_NOT_READY')};
const get=async(url,headers={})=>{
  const r=await fetch('http://127.0.0.1:10000'+url,{headers,signal:AbortSignal.timeout(7000)});
  need(r.ok);return r.json();
};
const h=await get('/health');
need(h.ok===true&&h.checkpoints?.backend==='sqlite'&&h.checkpoints.ready===true&&
  !h.checkpoints.ephemeral_storage&&
  fs.realpathSync(h.checkpoints.path)==='/opt/regionalresearch/data/checkpoints.sqlite');
need(!!process.env.API_ACCESS_TOKEN);
const q=await get('/api/jobs',{Authorization:'Bearer '+process.env.API_ACCESS_TOKEN});
need(q.queue?.active===0&&q.queue?.pending===0&&Array.isArray(q.jobs)&&
  q.jobs.every(j=>['completed','failed','cancelled','interrupted'].includes(j.state)));
const jobs=q.jobs.map(j=>[String(j.id??j.job_id??j.jobId??''),j.state]);
jobs.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
const pipeline_version=Math.max(1,Number(process.env.PIPELINE_VERSION||1));
need(Number.isSafeInteger(pipeline_version));
console.log(JSON.stringify({jobs,active:q.queue.active,pending:q.queue.pending,pipeline_version}));
"""
    r = subprocess.run([os.readlink(proc / "exe"), "--env-file=" + str(ROOT / ".env"),
                        "--max-old-space-size=128", "--input-type=module", "-e", js],
                       cwd=ROOT, env=env, capture_output=True, text=True, timeout=25)
    need(r.returncode == 0, "QUEUE_OR_HEALTH_NOT_READY")
    result = json.loads(r.stdout)
    need(pid(SERVICE) == p, "SERVICE_PID_CHANGED")
    return result

def wait_ready():
    end = time.monotonic() + 100
    while time.monotonic() < end:
        try:
            return snapshot()
        except Exception:
            time.sleep(2)
    raise RuntimeError("PRODUCTION_HEALTH_OR_IDLE_QUEUE_FAILED")

def assert_other_services(state):
    need(active(PROMO) and pid(PROMO) == state["promo_pid"] and
         active(X11) and pid(X11) == state["x11_pid"], "OTHER_SERVICE_CHANGED")

def assert_no_acceptance():
    for marker in Path("/root").glob("saby-*-unit"):
        unit = marker.read_text().strip()
        need(unit.startswith("regionalresearch-saby-") and all(
            c.isascii() and (c.isalnum() or c in ".-_") for c in unit
        ), "INVALID_ACCEPTANCE_MARKER")
        check = subprocess.run(["systemctl", "show", unit, "-p", "LoadState",
                                "-p", "ActiveState"], capture_output=True, text=True, timeout=30)
        props = dict(line.split("=", 1) for line in check.stdout.splitlines() if "=" in line)
        # Old transient units may already have been garbage-collected.
        if props.get("LoadState") == "not-found":
            continue
        need(check.returncode == 0 and props.get("ActiveState") in
             ("inactive", "failed"), "SABY_ACCEPTANCE_STILL_RUNNING_OR_UNKNOWN")

def metadata(db):
    return {
        "page_count": db.execute("PRAGMA page_count").fetchone()[0],
        "page_size": db.execute("PRAGMA page_size").fetchone()[0],
        "user_version": db.execute("PRAGMA user_version").fetchone()[0],
        "schema_sha256": hashlib.sha256(json.dumps(db.execute(
            "SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name"
        ).fetchall(), ensure_ascii=False).encode()).hexdigest(),
        "checkpoints": db.execute("SELECT COUNT(*) FROM research_checkpoints").fetchone()[0]
    }

def durable_state(path, pipeline_version):
    """Read-only consistent snapshot. Hash large TEXT payloads in 1 MiB
    chunks, not through a JSON or all-rows materialization. SQLite journal
    mode, free pages and WAL checkpointing are physical, not data changes.
    """
    h = hashlib.sha256()
    def add(value):
        data = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        h.update(len(data).to_bytes(8, "big"))
        h.update(data)
    with contextlib.closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=10)) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("PRAGMA cache_size=-32768")
        db.execute("BEGIN")
        meta = metadata(db)
        need(meta["checkpoints"] > 0, "EMPTY_CHECKPOINT_DATABASE")
        add({k: v for k, v in meta.items() if k != "page_count"})
        # The HTTP queue can be idle even if a durable marker was missed.
        # Neither an old-version marker nor a paused intent is safe to
        # replay during an installation. Fail before stopping.
        for table in ("queued_research_jobs", "memory_paused_jobs"):
            need(db.execute("SELECT COUNT(*) FROM " + table).fetchone()[0] == 0,
                 "DURABLE_QUEUE_NOT_EMPTY")
            add(table)
        add("research_checkpoints")
        for row in db.execute("""
            SELECT rowid,id,region,mode,pipeline_version,status,phase,
              completed_stage,completed_final_batches,created_at,updated_at
            FROM research_checkpoints ORDER BY id
        """):
            add(row[1:])
            with db.blobopen("research_checkpoints", "payload", row[0], readonly=True) as blob:
                h.update(len(blob).to_bytes(8, "big"))
                while chunk := blob.read(MIB):
                    h.update(chunk)
        for table, order in (("research_job_lifecycle", "id"), ("runtime_maintenance", "name")):
            add(table)
            for row in db.execute("SELECT * FROM " + table + " ORDER BY " + order):
                add(row)
        # Match the durable-history restore in checkpointStore.js. This
        # mapping is a whitelist for newly visible terminal history only;
        # it is NOT used to start or resume jobs.
        history = {}
        for ident, mode, state, summary, result, phase, status in db.execute("""
            SELECT j.id,j.mode,j.state,j.summary,j.result_summary,c.phase,c.status
            FROM research_job_lifecycle j
            LEFT JOIN research_checkpoints c ON c.id=j.id AND c.region=j.region
              AND c.pipeline_version=j.pipeline_version
            WHERE j.pipeline_version=?
        """, (pipeline_version,)):
            if (mode not in ("full", "resume", "saby_only") or
                    not re.fullmatch(r"[a-fA-F0-9-]{36}", ident) or
                    status == "superseded" or
                    state not in ("active", "waiting", "interrupted", "completed", "cancelled", "failed")):
                continue
            try:
                json.loads(summary)
                value = json.loads(result)
            except (TypeError, ValueError):
                continue
            if value is None:
                continue
            completed = (state == "completed" and bool(phase) and
                         isinstance(value, dict) and value.get("resultStored") is True and
                         (status == "completed" or mode == "saby_only" and phase == "saby"))
            history[ident] = ("completed" if completed else
                              state if state in ("cancelled", "failed") else "interrupted")
        db.rollback()
    return {"fingerprint": h.hexdigest(), "history": history, "checkpoints": meta["checkpoints"]}

def verify_idle_transition(before, after, durable):
    for snapshot_value in (before, after):
        need(snapshot_value["active"] == snapshot_value["pending"] == 0,
             "QUEUE_NOT_IDLE_AFTER_START")
        jobs = snapshot_value["jobs"]
        need(all(isinstance(ident, str) and ident and state in
                 ("completed", "failed", "cancelled", "interrupted") for ident, state in jobs)
             and len(dict(jobs)) == len(jobs), "INVALID_RUNTIME_JOB_HISTORY")
    need(before["pipeline_version"] == after["pipeline_version"], "PIPELINE_VERSION_CHANGED")
    old, new = dict(before["jobs"]), dict(after["jobs"])
    need(all(new.get(ident) == state for ident, state in old.items()),
         "RUNTIME_HISTORY_LOST_OR_CHANGED")
    restored = {ident: state for ident, state in new.items() if ident not in old}
    need(all(durable["history"].get(ident) == state for ident, state in restored.items()),
         "UNEXPLAINED_RUNTIME_HISTORY")
    return len(restored)

def selftest():
    # Entirely isolated synthetic WAL database, no live service, report,
    # credentials or production database accessed.
    completed = "a0000000-0000-0000-0000-000000000001"
    interrupted = "a0000000-0000-0000-0000-000000000002"
    with tempfile.TemporaryDirectory(prefix="rr-deploy187-selftest-") as tmp:
        live = Path(tmp) / "live.sqlite"
        backup = Path(tmp) / "backup.sqlite"
        with contextlib.closing(sqlite3.connect(live)) as db:
            db.executescript("""
                PRAGMA journal_mode=WAL;
                CREATE TABLE research_checkpoints(
                  id TEXT PRIMARY KEY, region TEXT, mode TEXT, pipeline_version INTEGER,
                  status TEXT, phase TEXT, completed_stage INTEGER,
                  completed_final_batches INTEGER, payload TEXT NOT NULL,
                  created_at TEXT, updated_at TEXT);
                CREATE TABLE research_job_lifecycle(
                  id TEXT PRIMARY KEY, region TEXT, mode TEXT, pipeline_version INTEGER,
                  created_at_ms INTEGER, updated_at_ms INTEGER, state TEXT,
                  source_checkpoint_id TEXT, percent REAL, summary TEXT, result_summary TEXT);
                CREATE TABLE queued_research_jobs(id TEXT PRIMARY KEY);
                CREATE TABLE memory_paused_jobs(id TEXT PRIMARY KEY);
                CREATE TABLE runtime_maintenance(name TEXT PRIMARY KEY,last_at_ms INTEGER);
            """)
            payload = '{"fixture":"' + "x" * (2 * MIB + 123) + '"}'
            db.execute("INSERT INTO research_checkpoints VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                       (completed, "fixture", "full", 1, "completed", "completed",
                        9, 2, payload, "a", "b"))
            for ident, state, result in ((completed, "completed", '{"resultStored":true}'),
                                         (interrupted, "active", '{}')):
                db.execute("INSERT INTO research_job_lifecycle VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                           (ident, "fixture", "full", 1, 1, 2, state, "", 100, "{}", result))
            db.commit()
            original = durable_state(live, 1)
            need(original["history"] == {completed: "completed", interrupted: "interrupted"},
                 "SELFTEST_HISTORY_CLASSIFICATION")
            with contextlib.closing(sqlite3.connect(backup)) as dest:
                db.backup(dest)
                dest.execute("PRAGMA journal_mode=DELETE").fetchone()
            need(durable_state(backup, 1) == original, "SELFTEST_WAL_BACKUP_COMPARISON")
            empty = {"active": 0, "pending": 0, "pipeline_version": 1, "jobs": []}
            restored = dict(empty, jobs=[[completed, "completed"], [interrupted, "interrupted"]])
            need(verify_idle_transition(empty, restored, original) == 2,
                 "SELFTEST_RESTORED_HISTORY")
            need(verify_idle_transition(restored, restored, original) == 0,
                 "SELFTEST_STABLE_HISTORY")
            def rejects(fn, expected):
                try:
                    fn()
                except RuntimeError as err:
                    need(str(err) == expected, "SELFTEST_WRONG_REJECTION")
                else:
                    raise RuntimeError("SELFTEST_UNSAFE_ACCEPTANCE")
            rejects(lambda: verify_idle_transition(empty, dict(empty, jobs=[["foreign", "completed"]]),
                                                   original), "UNEXPLAINED_RUNTIME_HISTORY")
            rejects(lambda: verify_idle_transition(empty, dict(empty, jobs=[[completed, "failed"]]),
                                                   original), "UNEXPLAINED_RUNTIME_HISTORY")
            rejects(lambda: verify_idle_transition(restored, empty, original), "RUNTIME_HISTORY_LOST_OR_CHANGED")
            rejects(lambda: verify_idle_transition(empty, dict(restored, active=1), original),
                    "QUEUE_NOT_IDLE_AFTER_START")
            rejects(lambda: verify_idle_transition(empty, dict(restored, pipeline_version=2), original),
                    "PIPELINE_VERSION_CHANGED")
            db.execute("UPDATE research_checkpoints SET payload=? WHERE id=?",
                       (payload.replace("x", "y", 1), completed))
            db.commit()
            need(durable_state(live, 1) != original, "SELFTEST_SAME_SIZE_PAYLOAD_CHANGE")
            need(durable_state(backup, 1) == original, "SELFTEST_BACKUP_CHANGED")
            for table in ("queued_research_jobs", "memory_paused_jobs"):
                db.execute("INSERT INTO " + table + " VALUES(?)", (interrupted,))
                db.commit()
                rejects(lambda: durable_state(live, 1), "DURABLE_QUEUE_NOT_EMPTY")
                db.execute("DELETE FROM " + table)
                db.commit()
    log("DEPLOY_SELFTEST_OK", "restored_history", "wal_backup", "payload_change", "durable_queue")

def reusable_backup(durable, pipeline_version):
    target = PRIOR_BACKUP / "after-stop.sqlite"
    manifest_file = PRIOR_BACKUP / "manifest.json"
    try:
        need(PRIOR_BACKUP.resolve() == PRIOR_BACKUP and
             target.is_file() and target.resolve() == target and
             manifest_file.is_file() and manifest_file.resolve() == manifest_file,
             "PRIOR_BACKUP_UNAVAILABLE")
        manifest = json.loads(manifest_file.read_text())
        need(manifest["old_revision"] == OLD and manifest["new_revision"] == NEW and
             manifest["database"] == str(DB) and manifest["backup"] == target.name and
             manifest["quick_check"] == "ok" and manifest["sha256"] == PRIOR_SHA and
             target.stat().st_size == manifest["metadata"]["page_count"] * manifest["metadata"]["page_size"] and
             not Path(str(target) + "-wal").exists() and
             not Path(str(target) + "-journal").exists(),
             "PRIOR_BACKUP_MANIFEST_MISMATCH")
        need(digest(target) == PRIOR_SHA, "PRIOR_BACKUP_DIGEST_MISMATCH")
        need(durable_state(target, pipeline_version) == durable, "PRIOR_BACKUP_STATE_CHANGED")
        log("BACKUP_REUSE_VERIFIED", target, "sha256=" + PRIOR_SHA)
        return manifest
    except (OSError, ValueError, KeyError, TypeError, RuntimeError, sqlite3.Error):
        # No deletion and no acceptance of a stale/invalid backup.
        log("BACKUP_REUSE_UNAVAILABLE", "new_backup_required")
        return None

def make_backup(folder):
    target = folder / "after-stop.sqlite"
    tmp = folder / "after-stop.sqlite.partial"
    need(not target.exists() and not tmp.exists(), "BACKUP_PATH_EXISTS")
    until = time.monotonic() + 600
    def bounded(status, remaining, total):
        need(time.monotonic() < until, "BACKUP_TIMEOUT")
    with contextlib.closing(sqlite3.connect(DB.as_uri() + "?mode=ro", uri=True, timeout=10)) as src:
        src.execute("PRAGMA query_only=ON")
        src.execute("PRAGMA cache_size=-32768")
        before = metadata(src)
        need(before["checkpoints"] > 0, "EMPTY_CHECKPOINT_DATABASE")
        need(shutil.disk_usage(folder).free >= before["page_count"] * before["page_size"] + 1536 * MIB,
             "DISK_RESERVE_TOO_LOW_AFTER_STOP")
        log("BACKUP_BEGIN", json.dumps(before))
        with contextlib.closing(sqlite3.connect(tmp, timeout=10)) as dest:
            dest.execute("PRAGMA cache_size=-32768")
            src.backup(dest, pages=2048, progress=bounded, sleep=0.1)
            need(dest.execute("PRAGMA journal_mode=DELETE").fetchone()[0].lower() == "delete",
                 "BACKUP_NOT_STANDALONE")
            dest.commit()
            need(metadata(dest) == before and metadata(src) == before, "BACKUP_METADATA_MISMATCH")
            log("BACKUP_QUICK_CHECK_BEGIN")
            end = time.monotonic() + 600
            dest.set_progress_handler(lambda: int(time.monotonic() >= end), 10000)
            need(dest.execute("PRAGMA quick_check(1)").fetchall() == [("ok",)], "BACKUP_INTEGRITY_FAILED")
            dest.set_progress_handler(None, 0)
    need(not Path(str(tmp) + "-wal").exists() and not Path(str(tmp) + "-journal").exists(),
         "BACKUP_SIDECAR_PRESENT")
    need(tmp.stat().st_size == before["page_count"] * before["page_size"], "BACKUP_SIZE_MISMATCH")
    with tmp.open("rb") as f:
        os.fsync(f.fileno())
    sha = digest(tmp)
    os.replace(tmp, target)
    manifest = {"old_revision": OLD, "new_revision": NEW, "database": str(DB),
                "backup": target.name, "metadata": before, "sha256": sha,
                "quick_check": "ok", "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    atomic(folder / "manifest.json", manifest)
    log("BACKUP_VERIFIED", target, "sha256=" + sha)
    return manifest

def switch_original(state):
    branch = state["original_branch"]
    if branch and git("rev-parse", "refs/heads/" + branch) == OLD:
        git("switch", branch)
    else:
        git("switch", "--detach", OLD)
    need(git("rev-parse", "HEAD") == OLD, "ROLLBACK_WRONG_REVISION")

def restore():
    if not STATE.exists():
        return
    state = json.loads(STATE.read_text())
    if state["phase"] in ("committed", "restored"):
        return
    need(state["phase"] == "armed", "INVALID_DEPLOY_STATE")
    head = git("rev-parse", "HEAD")
    need(head in (OLD, NEW), "UNEXPECTED_REVISION_MANUAL_RECOVERY_REQUIRED")
    if head == NEW:
        run("systemctl", "stop", SERVICE, timeout=180)
        need(prop(SERVICE, "ActiveState") == "inactive", "ROLLBACK_STOP_FAILED")
        switch_original(state)
    elif current_branch() != state["original_branch"]:
        switch_original(state)
    if not active(SERVICE):
        run("systemctl", "start", SERVICE, timeout=120)
    wait_ready()
    state["phase"] = "restored"
    atomic(STATE, state)
    log("ROLLBACK_RESTORED", OLD, "PID=" + str(pid(SERVICE)))
    assert_other_services(state)

def reviewed_report():
    folder = Path(Path("/root/saby-187-directory").read_text().strip())
    # The acceptance launch uses mktemp -d /root/saby-187-integrated.XXXXXX.
    # Preserve the root-directory and canonical-path guards. Validate the
    # actual six-character mktemp suffix instead of the wrong separator.
    prefix = "saby-187-integrated."
    suffix = folder.name.removeprefix(prefix)
    need(folder.parent == Path("/root") and folder.name.startswith(prefix) and
         len(suffix) == 6 and suffix.isascii() and suffix.isalnum() and
         folder.is_dir() and folder.resolve() == folder, "INVALID_REPORT_DIRECTORY")
    report_file = folder / "report.json"
    need(report_file.is_file() and not report_file.is_symlink(), "MISSING_ACCEPTANCE_REPORT")
    validate_report(json.loads(report_file.read_text()))
    launch = json.loads((folder / "launcher-state.json").read_text())
    need(launch.get("restored") is True, "ACCEPTANCE_NOT_RESTORED")
    return report_file

def main():
    need(os.geteuid() == 0 and not STATE.exists(), "ROOT_OR_NEW_RUN_REQUIRED")
    need(git("rev-parse", "HEAD") == OLD, "PRODUCTION_NOT_180")
    need(git("rev-parse", REMOTE) == NEW, "RELEASE_REF_MISMATCH")
    need(set(git("diff", "--name-only", OLD, NEW).splitlines()) == CHANGED,
         "UNEXPECTED_RELEASE_CHANGES")
    git("merge-base", "--is-ancestor", OLD, NEW)
    git("diff", "--quiet", "HEAD", "--")
    need(active(SERVICE) and active(PROMO) and active(X11), "REQUIRED_SERVICE_INACTIVE")
    assert_no_acceptance()
    report_file = reviewed_report()
    queue = snapshot()
    log("QUEUE_IDLE", "jobs=" + str(len(queue["jobs"])))
    pipeline_version = queue["pipeline_version"]
    need(DB.is_file() and DB.resolve() == DB and not DB.is_symlink(), "UNEXPECTED_DATABASE_PATH")
    backup_root = Path("/var/backups/regionalresearch")
    need(backup_root.is_dir() and backup_root.resolve() == backup_root, "UNEXPECTED_BACKUP_ROOT")
    with contextlib.closing(sqlite3.connect(DB.as_uri() + "?mode=ro", uri=True, timeout=5)) as db:
        pages = db.execute("PRAGMA page_count").fetchone()[0]
        size = db.execute("PRAGMA page_size").fetchone()[0]
    log("DURABLE_STATE_CHECK_BEGIN")
    durable = durable_state(DB, pipeline_version)
    log("DURABLE_STATE_CHECK_OK", "checkpoints=" + str(durable["checkpoints"]),
        "persisted_history=" + str(len(durable["history"])))
    retained = reusable_backup(durable, pipeline_version)
    required = 1536 * MIB + (0 if retained else pages * size)
    need(shutil.disk_usage(backup_root).free >= required, "DISK_RESERVE_TOO_LOW")
    if retained:
        backup = PRIOR_BACKUP
    else:
        backup = backup_root / ("release-187-" + time.strftime("%Y%m%d-%H%M%S") + "-" + str(os.getpid()))
        backup.mkdir(mode=0o700)
    original_branch = current_branch()
    existing = subprocess.run(["sudo", "-u", "regionalresearch", "git", "-C", str(ROOT),
                               "show-ref", "--verify", "--quiet", "refs/heads/" + BRANCH],
                              timeout=30).returncode
    need(existing in (0, 1), "LOCAL_RELEASE_REF_CHECK_FAILED")
    if existing == 0:
        need(git("rev-parse", "refs/heads/" + BRANCH) == NEW, "LOCAL_RELEASE_BRANCH_CONFLICT")
    state = {"phase": "armed", "original_branch": original_branch, "backup": str(backup),
             "promo_pid": pid(PROMO), "x11_pid": pid(X11), "config": config_fingerprint(),
             "acceptance_report_sha256": digest(report_file), "queue_before": queue}
    # Recheck queue and exclusive Saby use immediately before arming.
    need(snapshot() == queue, "QUEUE_CHANGED_BEFORE_STOP")
    assert_no_acceptance()
    assert_other_services(state)
    atomic(STATE, state)
    try:
        log("STOP_PRODUCTION_FOR_BACKUP")
        run("systemctl", "stop", SERVICE, timeout=180)
        need(prop(SERVICE, "ActiveState") == "inactive", "PRODUCTION_NOT_STOPPED")
        assert_other_services(state)
        need(durable_state(DB, pipeline_version) == durable, "DURABLE_STATE_CHANGED_BEFORE_SWITCH")
        if retained:
            need(digest(backup / "after-stop.sqlite") == retained["sha256"],
                 "RETAINED_BACKUP_CHANGED")
            manifest = retained
            log("BACKUP_VERIFIED", backup / "after-stop.sqlite", "sha256=" + manifest["sha256"])
        else:
            manifest = make_backup(backup)
            need(durable_state(backup / "after-stop.sqlite", pipeline_version) == durable,
                 "NEW_BACKUP_LOGICAL_STATE_MISMATCH")
        need(git("rev-parse", "HEAD") == OLD, "PRODUCTION_REVISION_CHANGED")
        git("diff", "--quiet", "HEAD", "--")
        if existing == 0:
            git("switch", BRANCH)
        else:
            git("switch", "-c", BRANCH, "--track", "origin/" + BRANCH)
        need(git("rev-parse", "HEAD") == NEW and current_branch() == BRANCH,
             "RELEASE_CHECKOUT_MISMATCH")
        git("diff", "--quiet", "HEAD", "--")
        need(config_fingerprint() == state["config"], "PRODUCTION_CONFIG_CHANGED")
        log("START_RELEASE", NEW)
        run("systemctl", "start", SERVICE, timeout=120)
        queue_after = wait_ready()
        log("QUEUE_AFTER_START", "jobs=" + str(len(queue_after["jobs"])), "active=0", "pending=0")
        restored_history = verify_idle_transition(queue, queue_after, durable)
        need(durable_state(DB, pipeline_version) == durable, "DURABLE_STATE_CHANGED_AFTER_START")
        log("DURABLE_STATE_UNCHANGED", "restored_history=" + str(restored_history),
            "checkpoints=" + str(durable["checkpoints"]))
        live_pid = pid(SERVICE)
        restarts = prop(SERVICE, "NRestarts")
        time.sleep(5)
        need(snapshot() == queue_after and pid(SERVICE) == live_pid and
             prop(SERVICE, "NRestarts") == restarts, "RELEASE_NOT_STABLE")
        assert_other_services(state)
        need(config_fingerprint() == state["config"] and git("rev-parse", "HEAD") == NEW,
             "POST_START_CONFIG_OR_REVISION_CHANGED")
        state["phase"] = "committed"
        state["backup_sha256"] = manifest["sha256"]
        state["new_pid"] = live_pid
        atomic(STATE, state)
        log("UPDATE_COMPLETE", NEW, "branch=" + BRANCH, "PID=" + str(live_pid), "backup=" + str(backup))
        log("PROMOEDITOR_UNCHANGED", "XVFB_UNCHANGED", "QUEUE_UNCHANGED")
    finally:
        restore()

if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["--restore"]:
            restore()
        elif sys.argv[1:] == ["--selftest"]:
            selftest()
        elif sys.argv[1:] == ["--check-report"]:
            need(os.geteuid() == 0, "ROOT_REQUIRED")
            reviewed_report()
        else:
            need(not sys.argv[1:], "BAD_ARGUMENTS")
            main()
    except Exception as error:
        code = str(error)
        log("UPDATE_ERROR", code if code.isascii() and code.replace("_", "").isalnum()
            and code.upper() == code else type(error).__name__)
        sys.exit(1)
