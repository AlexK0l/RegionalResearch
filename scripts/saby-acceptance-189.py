#!/usr/bin/env python3
"""Root-only launcher for a disposable Saby acceptance sweep.

The production service is stopped only after a read-only preflight and
offline contract test. ExecStopPost independently restores it if this
launcher is terminated. No project checkout, database or .env is replaced.
"""
import json
import os
import pwd
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

os.umask(0o077)
ROOT = Path("/opt/regionalresearch")
BASE = Path(__file__).resolve().parent
SCRIPT = BASE / "saby-acceptance-189.mjs"
STATE = BASE / "launcher-state.json"
REV = "efc5b7c3c8ec4b429d3f014ebcbaac281d4d7ad9"
BASELINE_183 = "c7c52d4cf99dba407af55c9fdf952af1d5d57cde"
BASELINE_185 = "c285756e58988ff52046ce7e0f95c24c79e80f96"
BASELINE_187 = "fcc849f05bfc4089fcdd4775ff34dd72041269e0"
BASELINE_188 = "d84e7b3ecba0d055c79ef6e1b57893533cec86d2"
CANDIDATE = "97d2e1a6a7b79b92250c6b684efcbb5305bad906"
SERVICE = "regionalresearch.service"
PROMO = "promoeditor.service"
X11 = "regionalresearch-saby-xvfb.service"
MIB = 1024 * 1024
USER = pwd.getpwnam("regionalresearch")

def need(ok, code):
    if not ok:
        raise RuntimeError(code)

def out(*args):
    return subprocess.check_output(args, text=True).strip()

def run(*args, **kwargs):
    return subprocess.run(args, check=True, **kwargs)

def prop(unit, key):
    return out("systemctl", "show", unit, "-p", key, "--value")

def active(unit):
    return prop(unit, "ActiveState") == "active"

def pid(unit):
    return int(prop(unit, "MainPID"))

def save_state(data):
    tmp = STATE.with_suffix(".partial")
    tmp.write_text(json.dumps(data), encoding="utf-8")
    os.replace(tmp, STATE)

def read_health():
    with urllib.request.urlopen("http://127.0.0.1:10000/health", timeout=5) as r:
        return json.load(r)

def restore():
    if not STATE.exists():
        return
    data = json.loads(STATE.read_text())
    if data.get("restored"):
        return
    if data.get("restart_required"):
        run("systemctl", "start", SERVICE, timeout=120)
        end = time.monotonic() + 90
        while time.monotonic() < end:
            try:
                h = read_health()
                if active(SERVICE) and h.get("ok") and h.get("checkpoints", {}).get("ready"):
                    break
            except Exception:
                pass
            time.sleep(2)
        else:
            raise RuntimeError("PRODUCTION_HEALTH_NOT_RESTORED")
        print("PRODUCTION_RESTORED", "PID=" + str(pid(SERVICE)), flush=True)
    else:
        print("PRODUCTION_NOT_STOPPED", flush=True)
    work = Path(data["work"])
    need(work.parent == Path("/var/tmp") and work.name.startswith("rr-saby-189-acceptance-") and
         work.resolve() == work, "UNEXPECTED_CLEANUP_PATH")
    if work.is_dir():
        # Save only the reports, never the temporary authorization material.
        for name in ("plan.json", "checkpoint.json", "report.json"):
            p = work / name
            if p.is_file() and not p.is_symlink() and p.resolve() == p:
                target = BASE / name
                shutil.copyfile(p, target)
                target.chmod(0o600)
        shutil.rmtree(work)
        print("DISPOSABLE_PROFILE_REMOVED", flush=True)
    data["restored"] = True
    save_state(data)
    if active(PROMO) and pid(PROMO) == data["promo_pid"]:
        print("PROMOEDITOR_UNCHANGED", flush=True)
    else:
        print("PROMOEDITOR_STATUS_CHANGED_CHECK_REQUIRED", flush=True)
    print("REPORT_DIRECTORY", BASE, flush=True)

def clean_env(service_pid):
    # Use bytes([0]), not nested escaping. systemd/Node can load additional
    # .env values internally, so the child also uses --env-file=.env.
    raw = Path("/proc") / str(service_pid) / "environ"
    env = {}
    for item in raw.read_bytes().split(bytes([0])):
        if b"=" in item:
            key, value = item.split(b"=", 1)
            env[os.fsdecode(key)] = os.fsdecode(value)
    for k in list(env):
        if k.startswith(("LISTEN_", "WATCHDOG_")) or k in (
            "NOTIFY_SOCKET", "INVOCATION_ID", "JOURNAL_STREAM",
            "REGIONALRESEARCH_MANAGED_SHUTDOWN",
            "REGIONALRESEARCH_SHUTDOWN_REQUESTED",
            "RR_ACCEPTANCE_MODE", "RR_ACCEPTANCE_DIR"
        ):
            env.pop(k)
    need(env.get("HOME") == USER.pw_dir and env.get("DISPLAY"), "UNEXPECTED_BROWSER_ENV")
    return env

def candidate_code():
    code = Path((BASE / "candidate-path").read_text().strip())
    need(code.parent == Path("/var/tmp") and
         code.name.startswith("rr-saby-189-code-") and
         code.resolve() == code and code.is_dir(),
         "INVALID_CANDIDATE_PATH")
    need(out("sudo", "-u", USER.pw_name, "git", "-C", str(code),
             "rev-parse", "HEAD") == CANDIDATE, "CANDIDATE_REVISION_CHANGED")
    run("sudo", "-u", USER.pw_name, "git", "-C", str(code), "diff",
        "--quiet", "HEAD", "--")
    need((code / "node_modules").is_symlink() and
         (code / "node_modules").resolve() == (ROOT / "node_modules").resolve(),
         "CANDIDATE_DEPENDENCIES_CHANGED")
    return code

def focused_plan(work):
    folder = BASE / "baseline-source"
    plan = json.loads((folder / "plan.json").read_text())
    reference = json.loads((folder / "report.json").read_text())
    stats = reference["stats"]
    need(plan["revision"] == REV and
         plan["candidate_revision"] == reference["candidate_revision"] == BASELINE_188 and
         plan["baseline_187_revision"] == reference["baseline_187_revision"] == BASELINE_187 and
         plan["reference_revisions"] == reference["reference_revisions"] == ["180", "183", "185"],
         "BASELINE_188_REVISION_MISMATCH")
    expected = {
        "companies":32, "visited":32, "visits":55, "identities":31,
        "full_sweep":True, "historical_missing":0, "historical_changed":0,
        "manual_differences":0, "card_changed_visits":0, "systemic_errors":0,
        "candidate_verified_vehicles":2909, "candidate_verified_phones":88,
        "candidate_verified_emails":46, "whole_fleets":20, "partial_fleets":3,
        "unresolved_identity_inns":["1660248360"], "visit_ms":2315758,
        "elapsed_ms":2426934, "baseline_187_visit_ms":2415144,
        "baseline_187_elapsed_ms":2517803, "missing_vs_187":2, "changed_vs_187":0,
        "historical_quality_passed":True, "quality_vs_187_passed":False,
        "performance_target_met":False, "release_candidate_accepted":False
    }
    need(all(stats.get(k)==v for k,v in expected.items()) and
         len(reference["visits"])==55, "BASELINE_188_RESULT_MISMATCH")
    planned = {r["inn"]: r for r in plan["selected"]}
    observed = {r["inn"]: r for r in reference["rows"]}
    need(len(plan["selected"]) == len(reference["rows"]) == len(planned) == len(observed) == 32 and
         set(planned) == set(observed), "REFERENCE_COMPANIES_MISMATCH")
    misses = [r for r in reference["rows"] if r["comparison_187"]["historical_missing"]]
    need(len(misses)==1 and misses[0]["inn"]=="1000001542" and
         set(misses[0]["comparison_187"]["historical_missing"])=={"emails","crm_emails"} and
         misses[0]["observed"]["emails"]==2 and misses[0]["baseline_187"]["emails"]==4,
         "BASELINE_188_EXCEPTION_MISMATCH")
    for inn, row in planned.items():
        prev = observed[inn]
        need(row["name"] == prev["name"] and row["baseline"] == prev["baseline"] and
             row["baseline_187"] == prev["baseline_187"],
             "REFERENCE_COMPANY_FACTS_MISMATCH")
        # Comparison only: the collector constructs fresh empty rows.
        row["baseline_188"] = prev["observed"]
    plan["candidate_revision"] = CANDIDATE
    plan["baseline_188_revision"] = BASELINE_188
    plan["baseline_188_visit_ms"] = stats["visit_ms"]
    plan["baseline_188_elapsed_ms"] = stats["elapsed_ms"]
    target = work / "plan.json"
    target.write_text(json.dumps(plan, ensure_ascii=False), encoding="utf-8")
    os.chown(target, USER.pw_uid, USER.pw_gid)
    target.chmod(0o600)


def as_user(node, env, mode, work):
    child = dict(env, RR_ACCEPTANCE_MODE=mode, RR_ACCEPTANCE_DIR=str(work))
    with SCRIPT.open("rb") as f:
        run(node, "--max-old-space-size=512", "--expose-gc",
            "--env-file=" + str(ROOT / ".env"),
            "--input-type=module", "-", stdin=f, cwd=candidate_code(), env=child,
            user=USER.pw_uid, group=USER.pw_gid,
            extra_groups=os.getgrouplist(USER.pw_name, USER.pw_gid))

def no_browser(profile):
    for proc in Path("/proc").iterdir():
        if not proc.name.isdecimal():
            continue
        try:
            status = (proc / "status").read_text()
            uid = next(int(s.split()[1]) for s in status.splitlines() if s.startswith("Uid:"))
            cmd = (proc / "cmdline").read_bytes()
            if uid == USER.pw_uid:
                exe = Path(os.readlink(proc / "exe")).name.lower()
                need(not any(x in exe for x in ("chrome", "chromium", "headless_shell")),
                     "REGIONALRESEARCH_BROWSER_ALREADY_RUNNING")
            need(os.fsencode(str(profile)) not in cmd, "PROFILE_IN_USE")
        except (FileNotFoundError, ProcessLookupError, StopIteration, PermissionError):
            continue

def available_mib():
    for line in Path("/proc/meminfo").read_text().splitlines():
        if line.startswith("MemAvailable:"):
            return int(line.split()[1]) // 1024
    raise RuntimeError("MEMAVAILABLE_UNREADABLE")

def clone_dir(source, destination, chrome=False):
    source = source.resolve(strict=True)
    need(source.is_dir() and source.is_relative_to(Path(USER.pw_dir)),
         "UNEXPECTED_PROFILE_SOURCE")
    def ignore(directory, names):
        if chrome and Path(directory) == source:
            return set(names).intersection({
                "SingletonCookie", "SingletonLock", "SingletonSocket",
                "DevToolsActivePort"
            })
        return set()
    shutil.copytree(source, destination, symlinks=True, ignore=ignore)
    # Copying a symlink into the isolated profile must not reintroduce a
    # path into the production profile or another part of the server.
    for folder, dirs, files in os.walk(destination, followlinks=False):
        for p in [Path(folder), *(Path(folder) / n for n in dirs + files)]:
            if p.is_symlink():
                need(p.resolve().is_relative_to(destination), "EXTERNAL_PROFILE_SYMLINK")
            else:
                mode = p.stat().st_mode
                need(stat.S_ISDIR(mode) or stat.S_ISREG(mode), "SPECIAL_PROFILE_FILE")
            os.chown(p, USER.pw_uid, USER.pw_gid, follow_symlinks=False)

def main():
    need(os.geteuid() == 0, "ROOT_REQUIRED")
    need(not STATE.exists(), "RUN_DIRECTORY_ALREADY_USED")
    need(SCRIPT.is_file() and not SCRIPT.is_symlink(), "MISSING_HARNESS")
    need(active(SERVICE) and active(PROMO) and active(X11), "REQUIRED_SERVICE_INACTIVE")
    need(out("sudo", "-u", USER.pw_name, "git", "-C", str(ROOT), "rev-parse", "HEAD") == BASELINE_187,
         "PRODUCTION_NOT_187")
    run("sudo", "-u", USER.pw_name, "git", "-C", str(ROOT), "diff", "--quiet",
        "HEAD", "--", "src", "server.js", "package.json", "package-lock.json")
    original_pid = pid(SERVICE)
    need(original_pid > 0, "NO_PRODUCTION_PID")
    env = clean_env(original_pid)
    node = os.readlink("/proc/" + str(original_pid) + "/exe")
    work = Path(tempfile.mkdtemp(prefix="rr-saby-189-acceptance-", dir="/var/tmp"))
    os.chown(work, USER.pw_uid, USER.pw_gid)
    data = {"work": str(work), "restart_required": False,
            "restored": False, "promo_pid": pid(PROMO)}
    save_state(data)
    try:
        # All compatibility and selection errors must occur while the service
        # is still available. The only database connection is readOnly.
        as_user(node, env, "selftest", work)
        focused_plan(work)
        as_user(node, env, "plan_check", work)
        plan = json.loads((work / "plan.json").read_text())
        profile = Path(plan["policy"]["profile"])
        need(profile.is_dir() and profile.resolve() == profile and
             profile.is_relative_to(Path(USER.pw_dir)), "UNEXPECTED_LIVE_PROFILE")
        need(len(plan["selected"]) == 32, "BAD_SAMPLE_SIZE")
        no_browser(profile)
        need(shutil.disk_usage("/").free >= 3 * 1024 * MIB, "DISK_RESERVE_TOO_LOW")
        need(available_mib() >= 900, "MEMORY_RESERVE_TOO_LOW")
        need(pid(SERVICE) == original_pid, "PRODUCTION_PID_CHANGED")
        as_user(node, env, "check", work)
        data["restart_required"] = True
        save_state(data)
        print("STOP_PRODUCTION_FOR_EXCLUSIVE_SABY", flush=True)
        run("systemctl", "stop", SERVICE, timeout=180)
        need(prop(SERVICE, "ActiveState") == "inactive", "PRODUCTION_NOT_STOPPED")
        need(active(X11), "XVFB_STOPPED_WITH_PRODUCTION")
        need(active(PROMO) and pid(PROMO) == data["promo_pid"], "PROMOEDITOR_CHANGED")
        no_browser(profile)
        need(available_mib() >= 1000, "MEMORY_RESERVE_TOO_LOW_AFTER_STOP")
        clone = work / "profile"
        clone_dir(profile, clone, chrome=True)
        env["SABY_PROFILE_DIR"] = str(clone)
        # Chromium may also write auxiliary caches/config. Use independent
        # copies, retaining HOME, DISPLAY and installed Playwright browsers.
        for key in ("XDG_CONFIG_HOME", "XDG_CACHE_HOME"):
            target = work / key.lower()
            source = env.get(key)
            if source and Path(source).is_dir():
                clone_dir(Path(source), target)
            else:
                target.mkdir(mode=0o700)
                os.chown(target, USER.pw_uid, USER.pw_gid)
            env[key] = str(target)
        print("PROFILE_CLONE_READY", flush=True)
        try:
            as_user(node, env, "run", work)
        except subprocess.CalledProcessError as error:
            report = work / "report.json"
            if error.returncode == 2 and report.is_file() and not report.is_symlink():
                result = json.loads(report.read_text())
                if (result.get("candidate_revision") == CANDIDATE and
                        result.get("stats", {}).get("release_candidate_accepted") is False):
                    print("SABY_189_QUALITY_GATE_REVIEW", flush=True)
                    raise SystemExit(2)
            raise
        print("SABY_189_INTEGRATED_EXECUTION_COMPLETE", flush=True)
    finally:
        restore()

if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["--restore"]:
            restore()
        else:
            need(not sys.argv[1:], "BAD_ARGUMENTS")
            main()
    except Exception as error:
        # Never echo environment values or raw exceptions from subprocesses.
        message = str(error)
        print("ACCEPTANCE_LAUNCHER_ERROR",
              message if message.isascii() and message.replace("_", "").isalnum()
              and message.upper() == message else type(error).__name__, flush=True)
        sys.exit(1)
