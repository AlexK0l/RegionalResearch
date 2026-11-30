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
SCRIPT = BASE / "saby-acceptance-187.mjs"
STATE = BASE / "launcher-state.json"
REV = "efc5b7c3c8ec4b429d3f014ebcbaac281d4d7ad9"
BASELINE_183 = "c7c52d4cf99dba407af55c9fdf952af1d5d57cde"
BASELINE_185 = "c285756e58988ff52046ce7e0f95c24c79e80f96"
CANDIDATE = "fcc849f05bfc4089fcdd4775ff34dd72041269e0"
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
    need(work.parent == Path("/var/tmp") and work.name.startswith("rr-saby-187-acceptance-") and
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
         code.name.startswith("rr-saby-187-code-") and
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

def reference_facts(observations):
    # This is a comparison-only reference. It is NEVER passed to the
    # collector as stored CRM data. Only fresh empty rows are collected.
    base = dict(observations[0][1])
    trusted = [(tag, v) for tag, v in observations if v.get("trusted") is True]
    origins = {}
    base["trusted"] = bool(trusted)
    if not trusted:
        return base, origins
    for key in ("phones", "emails", "crm_phones", "crm_emails"):
        tag, value = max(trusted, key=lambda x: (x[1][key], x[0]))
        base[key] = value[key]
        origins[key] = tag
    revenues = [(tag, v) for tag, v in trusted if v["revenue_rub"] is not None
                and v["revenue_year"] is not None]
    if revenues:
        tag, v = max(revenues, key=lambda x: (x[1]["revenue_year"], x[0]))
        for key in ("revenue_rub", "revenue_year"):
            base[key] = v[key]
        origins["revenue"] = tag
    employees = [(tag, v) for tag, v in trusted if v["employees"] is not None]
    if employees:
        tag, v = employees[-1]
        base["employees"] = v["employees"]
        origins["employees"] = tag
    trucks = [(tag, v) for tag, v in trusted if v["trucks"] is not None]
    if trucks:
        tag, v = trucks[-1]
        for key in ("trucks", "truck_years_known", "truck_inventory_sha256"):
            base[key] = v[key]
        origins["trucks"] = tag
    def announced(v):
        return v["fleet"] if v["fleet"] is not None else v["partial_announced"]
    def groups(v):
        return v["fleet_groups"] if v["fleet"] is not None else v["partial_groups"]
    fleet = [(tag, v) for tag, v in trusted if announced(v) is not None]
    if fleet:
        # The strongest complete observation with the latest known total
        # dominates any later failed/partial read. Historical differences
        # remain visible in each original retained report.
        total = announced(fleet[-1][1])
        comparable = [(tag, v) for tag, v in fleet if announced(v) == total]
        whole = [(tag, v) for tag, v in comparable if v["fleet"] is not None]
        if whole:
            tag, v = whole[-1]
            for key in ("fleet", "fleet_groups", "partial_announced",
                        "partial_categories", "partial_groups"):
                base[key] = v[key]
            origins["fleet"] = tag
        else:
            tag, v = comparable[-1]
            category_index = {g["category"]: g["count"] for g in v["partial_categories"]}
            # Merge only independently complete category references with
            # the exact latest advertised category/count. Never promote
            # a union of observations to a fresh whole fleet.
            accepted = {}
            group_origins = {}
            for source, value in comparable:
                for g in groups(value):
                    if category_index.get(g["category"]) == g["count"]:
                        accepted[g["category"]] = g
                        group_origins[g["category"]] = source
            base.update(fleet=None, fleet_groups=[], partial_announced=total,
                        partial_categories=v["partial_categories"],
                        partial_groups=list(accepted.values()))
            origins["fleet"] = group_origins
    return base, origins

def focused_plan(work):
    folder = BASE / "baseline-source"
    plan = json.loads((folder / "plan.json").read_text())
    first = json.loads((folder / "report.json").read_text())
    second = json.loads((folder / "candidate-report.json").read_text())
    third = json.loads((folder / "candidate-185-report.json").read_text())
    old = first["stats"]
    need(plan["revision"] == REV and len(plan["selected"]) == 32 and
         old["companies"] == old["visited"] == 32 and old["visits"] == 59 and
         old["full_sweep"] is True and old["identities"] == 30 and
         old["partial_fleets"] == 8 and old["whole_fleets"] == 15 and
         old["card_changed_visits"] == 0, "BASELINE_180_MISMATCH")
    comparison = second["comparison"]
    need(comparison["baseline_revision"] == REV and
         comparison["candidate_revision"] == BASELINE_183 and
         comparison["stable_announced"] == 2787 and
         comparison["stable_baseline_verified"] == 628 and
         comparison["stable_candidate_verified"] == 1825 and
         comparison["lost_categories"] == comparison["changed_categories"] == 0 and
         second["stats"]["full_sweep"] is True and
         second["stats"]["companies"] == second["stats"]["identities"] == 14,
         "BASELINE_183_MISMATCH")
    latest = third["stats"]
    need(third["candidate_revision"] == BASELINE_185 and
         third["baseline_revision"] == BASELINE_183 and
         latest["companies"] == latest["visited"] == 14 and
         latest["identities"] == latest["stored_verified"] == 12 and
         latest["stable_candidate_verified"] == 955 and
         latest["stable_baseline_verified"] == 151 and
         latest["lost_categories"] == 5 and latest["changed_categories"] == 0 and
         latest["card_changed_visits"] == 0 and latest["aborted"] is False,
         "BASELINE_185_MISMATCH")
    planned = {r["inn"]: r for r in plan["selected"]}
    initial = {r["inn"]: r for r in first["rows"]}
    focused = {r["inn"]: r for r in second["rows"]}
    recovery = {r["inn"]: r for r in third["visits"]}
    need(len(planned) == len(initial) == 32 and set(planned) == set(initial) and
         len(focused) == len(recovery) == 14 and
         set(focused).issubset(planned) and set(recovery).issubset(planned) and
         len(first["visits"]) == 59, "REFERENCE_COMPANIES_MISMATCH")
    selected = []
    for inn, original in planned.items():
        row = dict(original)
        need(row["name"] == initial[inn]["name"], "BASELINE_NAME_MISMATCH")
        observations = [("180", initial[inn]["observed"])]
        if inn in focused:
            need(row["name"] == focused[inn]["name"], "BASELINE_NAME_MISMATCH")
            observations.append(("183", focused[inn]["observed"]))
        if inn in recovery and recovery[inn].get("stored"):
            observations.append(("185", recovery[inn]["stored"]))
        reference, origins = reference_facts(observations)
        row["historical_baseline"] = row.get("baseline")
        row["baseline"] = reference
        row["reference_sources"] = origins
        selected.append(row)
    plan["selected"] = selected
    plan["candidate_revision"] = CANDIDATE
    plan["reference_revisions"] = ["180", "183", "185"]
    plan["baseline_180_visit_ms"] = sum(v["elapsed_ms"] for v in first["visits"])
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
    need(out("sudo", "-u", USER.pw_name, "git", "-C", str(ROOT), "rev-parse", "HEAD") == REV,
         "PRODUCTION_NOT_180")
    run("sudo", "-u", USER.pw_name, "git", "-C", str(ROOT), "diff", "--quiet",
        "HEAD", "--", "src", "server.js", "package.json", "package-lock.json")
    original_pid = pid(SERVICE)
    need(original_pid > 0, "NO_PRODUCTION_PID")
    env = clean_env(original_pid)
    node = os.readlink("/proc/" + str(original_pid) + "/exe")
    work = Path(tempfile.mkdtemp(prefix="rr-saby-187-acceptance-", dir="/var/tmp"))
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
                    print("SABY_187_QUALITY_GATE_REVIEW", flush=True)
                    raise SystemExit(2)
            raise
        print("SABY_187_INTEGRATED_EXECUTION_COMPLETE", flush=True)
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
