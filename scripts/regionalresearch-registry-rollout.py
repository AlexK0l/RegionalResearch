#!/usr/bin/env python3
"""Read-only real-data acceptance, then guarded code/config rollout.
No research is launched. The operator resumes the original Saby-only job.
"""
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import shutil
import sqlite3
import subprocess
import tempfile
import time
from datetime import datetime, timezone

APP=Path('/opt/regionalresearch')
ROOT=Path('/var/backups/regionalresearch')
DB=APP/'data/checkpoints.sqlite'
REGISTRY=APP/'data/saby_companies.sqlite'
LEDGER=APP/'data/saby-native-exports'
ENV=APP/'.env'
OLD='53745b427579bad3e84f926982dbc751909a5009'
NEW='1a69c3b3a1e4941f7e0ff32584475e1f408e4b6c'
SOURCE='1a561994-dcd0-40d8-b3fa-4e64f688b3ff'
SWEEP='d902599a-3838-4beb-bdf7-2dd77cbbba31'
HELPER=Path('/root/regionalresearch-compact-backups.py')
HELPER_BLOB='99fec341df409453b9e5957d190e96d838ffe778'
REGION='\u0420\u044f\u0437\u0430\u043d\u0441\u043a\u0430\u044f \u043e\u0431\u043b\u0430\u0441\u0442\u044c'
BULK={
 'ffb70c67a61466274ba86a9cb33e89a10d0d3c98e787572b77c17ba5312c6ec9':('all',3),
 '7dcb2ce603d62e526c18466910f3fd5456d604ca2b8992b8324b46669ca2743d':('fleet_any',4107)
}
CONFIG={
 'SABY_COMPANY_REGISTRY_ENABLED':'true',
 'SABY_COMPANY_REGISTRY_PATH':str(REGISTRY),
 'SABY_COMPANY_REGISTRY_BULK_ENABLED':'true',
 'SABY_COMPANY_REGISTRY_BULK_MAX_AGE_DAYS':'30',
 'SABY_COMPANY_REGISTRY_RECEIPT_MAX_AGE_DAYS':'30',
 'SABY_COMPANY_REGISTRY_UNDATED_BULK_SHA256':','.join(BULK),
 'SABY_COMPANY_REGISTRY_UNDATED_BULK_VALID_UNTIL':'2027-01-07T00:00:00Z',
 'SABY_STAGE12_OWNER_ACCEPTANCE_PHASE':'registry_retry'
}
USER=['sudo','-n','-u','regionalresearch']
MIB=1024*1024

def need(ok,message):
    if not ok: raise RuntimeError(message)

def log(*args):
    print(*args,flush=True)

def cmd(args,capture=False,timeout=300,cwd=APP):
    r=subprocess.run([str(x) for x in args],cwd=cwd,check=True,timeout=timeout,
        text=True,stdout=subprocess.PIPE if capture else None)
    return r.stdout.strip() if capture else None

def git(*args,capture=True):
    return cmd(USER+['git',*args],capture=capture)

def sha(file):
    h=hashlib.sha256()
    with file.open('rb') as f:
        for b in iter(lambda:f.read(MIB),b''): h.update(b)
    return h.hexdigest()

def ro(file):
    need(file.is_file() and file.resolve()==file,'DATABASE_PATH')
    c=sqlite3.connect(file.as_uri()+'?mode=ro',uri=True,timeout=30)
    c.execute('PRAGMA query_only=ON')
    c.execute('PRAGMA cache_size=-8192')
    return c

def source_digest(file=DB):
    with contextlib.closing(ro(file)) as c:
        for table in ('queued_research_jobs','memory_paused_jobs'):
            need(c.execute('SELECT count(*) FROM '+table).fetchone()[0]==0,'QUEUE_NOT_IDLE')
        r=c.execute("SELECT region,phase,status,length(CAST(payload AS BLOB)) FROM research_checkpoints WHERE id=?",(SOURCE,)).fetchone()
        need(r and r[:3]==(REGION,'saby','resumable') and r[3]<=64*MIB,'SOURCE_CHANGED')
        latest=c.execute("SELECT id FROM research_checkpoints WHERE region=? AND status IN ('resumable','completed') AND phase IN ('saby','priority','completed') ORDER BY updated_at DESC,id DESC LIMIT 1",(REGION,)).fetchone()
        need(latest==(SOURCE,),'NEWER_RESEARCH_EXISTS')
        raw=c.execute("SELECT payload FROM research_checkpoints WHERE id=?",(SOURCE,)).fetchone()[0]
        p=json.loads(raw);s=p.get('saby_pass_state') or {};stats=p.get('saby_stats') or {}
        ids=s.get('planned_inns') or [];attempted=s.get('attempted') or []
        need(s.get('version')==1 and s.get('strategy')=='full_card_v3' and s.get('phase_index')==1
             and s.get('xlsx_pipeline_id')==SWEEP and len(ids)==len(set(ids))==413
             and len(attempted)==413 and set(attempted)=={'full:'+i for i in ids}
             and stats.get('retryPending')==293 and stats.get('xlsxBlocked') is False,
             'SOURCE_CURSOR_CHANGED')
        return hashlib.sha256(raw.encode('utf-8')).hexdigest()

def registry_check(file=REGISTRY):
    with contextlib.closing(ro(file)) as c:
        need(c.execute('PRAGMA quick_check').fetchall()==[('ok',)],'REGISTRY_INTEGRITY')
        need(not c.execute('PRAGMA foreign_key_check').fetchmany(1),'REGISTRY_FOREIGN_KEYS')
        need(c.execute('PRAGMA application_id').fetchone()[0]==1381126983 and
             c.execute('PRAGMA user_version').fetchone()[0]==1,'REGISTRY_SCHEMA')
        accounts=None
        for digest,(scope,n) in BULK.items():
            found=c.execute("SELECT s.account FROM sources s WHERE s.kind='bulk' AND s.scope=? AND s.digest=? AND s.source_ref=? AND s.row_count=? AND (SELECT count(*) FROM observations o WHERE o.source_id=s.id)=?",(scope,digest,digest,n,n)).fetchall()
            keys={r[0] for r in found}
            accounts=keys if accounts is None else accounts&keys
        need(accounts and len(accounts)==1,'ORIGINAL_BULK_SOURCE_MISSING_OR_AMBIGUOUS')
    return file.stat().st_size

def ledger_hashes():
    need(LEDGER.is_dir() and LEDGER.resolve()==LEDGER,'LEDGER_PATH')
    found={}
    for p in LEDGER.rglob('*'):
        need(not p.is_symlink(),'LEDGER_SYMLINK')
        if p.is_file():
            need(p.name!='account.lock','ACCOUNT_BUSY')
            found[str(p.relative_to(LEDGER))]=sha(p)
        else: need(p.is_dir(),'LEDGER_SPECIAL_FILE')
    need(bool(found),'LEDGER_EMPTY')
    return found

def service_active():
    return subprocess.run(['systemctl','is-active','--quiet','regionalresearch']).returncode==0

def node_path():
    pid=int(cmd(['systemctl','show','regionalresearch','-p','MainPID','--value'],capture=True))
    need(pid>1,'SERVICE_PID')
    p=Path('/proc')/str(pid)/'exe'
    return p.resolve(strict=True)

IDLE_JS=r'''
import path from "node:path";
const response=await fetch("http://127.0.0.1:10000/api/jobs",{headers:{Authorization:"Bearer "+process.env.API_ACCESS_TOKEN},signal:AbortSignal.timeout(10000)});
if(!response.ok)throw Error("JOBS_API_"+response.status);
const j=await response.json();
if(!Array.isArray(j.jobs)||j.jobs.some(x=>["active","waiting","queued","memory_paused"].includes(x.state)||x.memoryPauseRequested))throw Error("RESEARCH_NOT_IDLE");
const v=process.env;
if(path.resolve(v.CHECKPOINT_DB_PATH||"data/checkpoints.sqlite")!=="/opt/regionalresearch/data/checkpoints.sqlite"||
path.resolve(v.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports")!=="/opt/regionalresearch/data/saby-native-exports"||
v.SABY_STAGE12_OWNER_ACCEPTANCE_SOURCE_JOB_ID!=="1a561994-dcd0-40d8-b3fa-4e64f688b3ff"||
v.SABY_STAGE12_OWNER_ACCEPTANCE_SWEEP_ID!=="d902599a-3838-4beb-bdf7-2dd77cbbba31"||
String(v.SABY_STAGE12_LOOKUP_OVERLAP||"poll").toLowerCase()!=="poll"||
String(v.SABY_STAGE12_XLSX_PIPELINE_ENABLED).toLowerCase()!=="true"||
String(v.SABY_STAGE12_OWNER_ACCEPTANCE_PHASE)!==process.argv[1])throw Error("LIVE_CONFIG_CHANGED");
console.log("LIVE_QUEUE_IDLE_CONFIG_VERIFIED");
'''

def idle(node,phase):
    cmd(USER+[node,'--env-file='+str(ENV),'--input-type=module','-e',IDLE_JS,phase],timeout=30)

def copy_sqlite(source,target,check_registry=False):
    with contextlib.closing(ro(source)) as src,contextlib.closing(sqlite3.connect(target)) as dst:
        src.backup(dst,pages=256)
        need(dst.execute('PRAGMA quick_check').fetchall()==[('ok',)],'BACKUP_INTEGRITY')
        if check_registry: need(not dst.execute('PRAGMA foreign_key_check').fetchmany(1),'BACKUP_FOREIGN_KEYS')
    os.chmod(target,0o600)
    with target.open('rb') as f: os.fsync(f.fileno())

def atomic_env(data,st):
    fd,name=tempfile.mkstemp(prefix='.registry-env.',dir=ENV.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            os.fchmod(f.fileno(),st.st_mode&0o777)
            os.fchown(f.fileno(),st.st_uid,st.st_gid)
            f.write(data);f.flush();os.fsync(f.fileno())
        os.replace(name,ENV)
        fd=os.open(ENV.parent,os.O_RDONLY|os.O_DIRECTORY)
        try: os.fsync(fd)
        finally: os.close(fd)
    finally:
        if os.path.exists(name): os.unlink(name)

def updated_env(original):
    text=original.decode('utf-8')
    for key,value in CONFIG.items():
        pattern=r'(?m)^[ \t]*(?:export[ \t]+)?'+re.escape(key)+r'[ \t]*=.*$'
        matches=list(re.finditer(pattern,text))
        need(len(matches)<=1,'DUPLICATE_ENV_KEY '+key)
        if matches: text=re.sub(pattern,lambda _:key+'='+value,text)
        else: text=text.rstrip('\r\n')+'\n'+key+'='+value+'\n'
    return text.encode('utf-8')

def main():
    need(os.geteuid()==0,'RUN_AS_ROOT')
    os.umask(0o077)
    need(APP.resolve()==APP and ROOT.resolve()==ROOT and ROOT.is_dir(),'APP_BACKUP_PATH')
    need(git('rev-parse','HEAD')==OLD,'LIVE_VERSION_CHANGED')
    need(git('remote','get-url','origin') in ('https://github.com/AlexK0l/RegionalResearch','https://github.com/AlexK0l/RegionalResearch.git'),'REMOTE_CHANGED')
    need(not git('status','--porcelain','--untracked-files=no'),'TRACKED_WORKTREE_CHANGED')
    need(service_active(),'SERVICE_NOT_ACTIVE')
    node=node_path();idle(node,'retry')
    initial=source_digest()
    registry_check();registry_sha=sha(REGISTRY)
    receipts=ledger_hashes()
    original=ENV.read_bytes();env_stat=ENV.stat()
    new_env=updated_env(original)
    log('=== VERIFY EXACT RELEASE AND REAL REGISTRY ===')
    git('fetch','--no-tags','origin','feat/saby-company-registry',capture=False)
    need(git('rev-parse','origin/feat/saby-company-registry')==NEW,'RELEASE_BRANCH_CHANGED')
    git('merge-base','--is-ancestor',OLD,NEW)
    changed=git('diff','--name-only',OLD,NEW).splitlines()
    need(changed and all(p.startswith(('src/','scripts/','test/','docs/')) for p in changed),'UNEXPECTED_RELEASE_FILES')
    need('src/checkpointStore.js' not in changed,'CHECKPOINT_SCHEMA_CHANGED')
    with tempfile.TemporaryDirectory(prefix='rr-registry-rollout.',dir='/opt') as raw:
        stage=Path(raw);stage.chmod(0o755)
        with subprocess.Popen(USER+['git','archive',NEW,'src','scripts','package.json'],cwd=APP,stdout=subprocess.PIPE) as archive:
            try: subprocess.run(['tar','-xf','-','-C',str(stage)],stdin=archive.stdout,check=True,timeout=120)
            finally: archive.stdout.close()
            need(archive.wait(timeout=120)==0,'ARCHIVE_FAILED')
        (stage/'node_modules').symlink_to(APP/'node_modules',target_is_directory=True)
        for p in changed:
            if p.startswith(('src/','scripts/')) and p.endswith(('.js','.mjs')) and (stage/p).is_file():
                cmd(USER+[node,'--check',stage/p],timeout=30)
        flags={**CONFIG,'SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE':'','SABY_INTERNAL_OWNER_ACCEPTANCE_FIRST_PASS':'false',
               'CHECKPOINT_DB_PATH':str(DB),'SABY_STAGE12_EXPORT_STATE_DIR':str(LEDGER)}
        cli=USER+['env',*[k+'='+v for k,v in flags.items()],node,'--max-old-space-size=384','--env-file='+str(ENV),stage/'scripts/saby-company-registry.mjs']
        status=json.loads(cmd(cli+['status'],capture=True))
        log('REGISTRY_STATUS',json.dumps(status))
        need(status['sources']>=52 and status['observations']>=5952 and status['companies']>=4545,'REGISTRY_INCOMPLETE')
        log('=== REAL OUTSTANDING RETRY AUDIT ===')
        audit=json.loads(cmd(cli+['audit-optimization','--id',SOURCE],capture=True,timeout=180))
        log('REGISTRY_OPTIMIZATION_AUDIT',json.dumps(audit,ensure_ascii=False))
        Path('/root/regionalresearch-registry-rollout.audit.json').write_text(json.dumps(audit,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
        need(audit.get('bulk_enabled') is True and audit.get('phase')=='retry' and audit.get('planned')==413 and
             audit.get('attempted')==413 and audit['before']['visits']==293 and
             audit['delta']['fleet_sections_avoided']==0 and audit['delta']['visits_avoided']>=0 and
             audit['delta']['searches_avoided']>=0 and audit.get('read_only') is True and
             all(audit.get(k)==0 for k in ('crm_writes','receipt_writes','new_saves','browser_visits')),
             'REAL_AUDIT_ACCEPTANCE_FAILED')
        need(source_digest()==initial and sha(REGISTRY)==registry_sha and ledger_hashes()==receipts and ENV.read_bytes()==original,
             'PREFLIGHT_SOURCE_CHANGED')
        log('REAL_DATA_AUDIT_OK')
    log('=== ENSURE VERIFIED BACKUP SPACE ===')
    need(HELPER.is_file() and HELPER.resolve()==HELPER and cmd(['git','hash-object','--no-filters',HELPER],capture=True)==HELPER_BLOB,'COMPACTION_HELPER_CHANGED')
    helper=runpy.run_path(str(HELPER),run_name='rr_registry_backup_helper')
    required=helper['requirement'](ROOT,DB,LEDGER)+REGISTRY.stat().st_size+32*MIB
    helper['prepare_space'](ROOT,DB,LEDGER,required=required)
    idle(node,'retry')
    need(source_digest()==initial and sha(REGISTRY)==registry_sha and ledger_hashes()==receipts and ENV.read_bytes()==original,
         'SOURCE_CHANGED_BEFORE_STOP')
    backup=ROOT/('registry-rollout-'+datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S-%f'))
    backup.mkdir(mode=0o700)
    changed_code=False;changed_env=False
    try:
        log('=== GRACEFUL STOP ===')
        cmd(['systemctl','stop','regionalresearch'],timeout=300)
        need(not service_active(),'SERVICE_STILL_ACTIVE')
        need(source_digest()==initial and sha(REGISTRY)==registry_sha and ledger_hashes()==receipts and ENV.read_bytes()==original,
             'SOURCE_CHANGED_AFTER_STOP')
        log('=== VERIFIED BACKUP ===')
        copy_sqlite(DB,backup/'checkpoints.sqlite')
        need(source_digest(backup/'checkpoints.sqlite')==initial,'CHECKPOINT_BACKUP_SOURCE')
        copy_sqlite(REGISTRY,backup/'saby_companies.sqlite',True)
        registry_check(backup/'saby_companies.sqlite')
        shutil.copytree(LEDGER,backup/'saby-native-exports')
        need(all(sha(backup/'saby-native-exports'/p)==h for p,h in receipts.items()),'LEDGER_BACKUP_HASH')
        shutil.copy2(ENV,backup/'env')
        os.chmod(backup/'env',0o600)
        need((backup/'env').read_bytes()==original,'ENV_BACKUP_HASH')
        (backup/'revision').write_text(OLD+'\n')
        log('BACKUP_VERIFIED',backup)
        need(git('rev-parse','HEAD')==OLD and not git('status','--porcelain','--untracked-files=no'),'LIVE_CODE_CHANGED')
        git('switch','--detach',NEW,capture=False);changed_code=True
        atomic_env(new_env,env_stat);changed_env=True
        stamp=cmd(['date','--iso-8601=seconds'],capture=True)
        Path('/root/regionalresearch-registry-rollout.since').write_text(stamp+'\n')
        log('=== START VERIFIED RELEASE ===')
        cmd(['systemctl','start','regionalresearch'],timeout=180)
        for _ in range(40):
            if service_active():
                try: idle(node_path(),'registry_retry');break
                except (subprocess.CalledProcessError,subprocess.TimeoutExpired,RuntimeError,FileNotFoundError): pass
            time.sleep(1)
        else: raise RuntimeError('SERVICE_START_VERIFICATION_FAILED')
        need(git('rev-parse','HEAD')==NEW and source_digest()==initial and sha(REGISTRY)==registry_sha and ledger_hashes()==receipts,
             'ROLLOUT_FINAL_VERIFICATION')
    except BaseException:
        log('ROLLOUT_FAILED; KEEP_VERIFIED_BACKUP',backup)
        # No job was launched by this installer. Roll back only our own
        # exact code/config changes; never restore or rewrite live data.
        if changed_code or changed_env:
            if service_active(): cmd(['systemctl','stop','regionalresearch'],timeout=300)
            need(not service_active(),'ROLLBACK_SERVICE_ACTIVE')
            if changed_code:
                need(git('rev-parse','HEAD')==NEW and not git('status','--porcelain','--untracked-files=no'),'ROLLBACK_CODE_CHANGED')
                git('switch','--detach',OLD,capture=False)
            if changed_env: atomic_env(original,env_stat)
        if not service_active(): cmd(['systemctl','start','regionalresearch'],timeout=180)
        log('OLD_RELEASE_RESTARTED',git('rev-parse','HEAD'))
        raise
    log('REGISTRY_ROLLOUT_COMPLETE',NEW)
    log('CONTINUE_SOURCE',SOURCE)
    log('BACKUP',backup)
    log('NO_RESEARCH_LAUNCHED; ORIGINAL_CURSOR_UNCHANGED')

if __name__=='__main__':
    os.umask(0o077)
    with open('/run/lock/regionalresearch-upgrade.lock','a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        main()
