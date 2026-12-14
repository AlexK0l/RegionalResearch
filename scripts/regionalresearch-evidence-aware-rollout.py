#!/usr/bin/env python3
"""Deploy the evidence-aware candidate for the exact audited Ryazan continuation.
The original sweep is preserved; live regional speed is not certified.
Explicit operator request: replace previous local backup history with
one complete current snapshot. Never prune live application files.
No browser run, export or research is launched.
"""
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import tempfile
import time
from regionalresearch_single_backup import snapshot

APP=Path('/opt/regionalresearch')
ROOT=Path('/var/backups/regionalresearch')
DB=APP/'data/checkpoints.sqlite'
REGISTRY=APP/'data/saby_companies.sqlite'
LEDGER=APP/'data/saby-native-exports'
CATALOG=APP/'data/saby-catalog-acquisition'
ENV=APP/'.env'
OLD='b917f37d972ff55a8f26e702e27e60f02148da25'
NEW='9949382b5feecd358f4c2e73fe8c8ad77c24b8ff'
SOURCE='9daa5c7b-36f6-47a6-b23c-b3cf22266638'
SOURCE_SHA='9a188aa13cce7496ef45fa049a98136244ea8986efa8d3aa2446e82e243b2664'
SWEEP='d902599a-3838-4beb-bdf7-2dd77cbbba31'
AUTO_ROOT=Path('/var/lib/regionalresearch/backups')
REGION='\u0420\u044f\u0437\u0430\u043d\u0441\u043a\u0430\u044f \u043e\u0431\u043b\u0430\u0441\u0442\u044c'
BULK={
 'ffb70c67a61466274ba86a9cb33e89a10d0d3c98e787572b77c17ba5312c6ec9':('all',3),
 '7dcb2ce603d62e526c18466910f3fd5456d604ca2b8992b8324b46669ca2743d':('fleet_any',4107)
}
# Only repin the latest audited child and opt into evidence-aware fleet scheduling.
# Retain the existing general poll configuration, receipt policy and catalog.
CONFIG={
 'SABY_STAGE12_OWNER_ACCEPTANCE_SOURCE_JOB_ID':SOURCE,
 'SABY_STAGE12_FLEET_AVAILABILITY_RETRY_ENABLED':'true'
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
        p=json.loads(raw);s=p.get('saby_pass_state') or {}
        ids=s.get('planned_inns') or [];attempted=s.get('attempted') or []
        full={'full:'+i for i in ids}
        retry={x for x in attempted if isinstance(x,str) and x.startswith('retry:')}
        need(s.get('version')==1 and s.get('strategy')=='full_card_v3' and s.get('phase_index')==1
             and s.get('xlsx_pipeline_id')==SWEEP and len(ids)==len(set(ids))==413
             and len(attempted)==len(set(attempted))==702 and len(retry)==289
             and set(attempted)==full|retry and all(x[6:] in ids for x in retry),
             'SOURCE_CURSOR_CHANGED')
        digest=hashlib.sha256(raw.encode('utf-8')).hexdigest()
        need(digest==SOURCE_SHA,'AUDITED_SOURCE_DIGEST_CHANGED')
        return digest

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
        account=next(iter(accounts))
        totals=c.execute("""SELECT count(*) FROM sources WHERE account=?""",(account,)).fetchone()[0]
        observations,companies=c.execute("""SELECT count(*),count(DISTINCT o.inn)
            FROM observations o JOIN sources s ON s.id=o.source_id WHERE s.account=?""",(account,)).fetchone()
        need((totals,observations,companies)==(217,70253,54751),'ACCEPTED_REGISTRY_CHANGED')
        found=c.execute("""SELECT s.id,s.digest,s.observed_at,t.stats FROM sources s
            JOIN regional_import_stats t ON t.source_id=s.id
            WHERE s.account=? AND s.kind='bulk' AND s.scope='all' AND s.region=? AND s.row_count=77212""",
            (account,REGION)).fetchall()
        need(len(found)==1,'NATIVE_REGIONAL_SOURCE')
        ident,digest,observed,raw=found[0];stats=json.loads(raw)
        need(stats=={'raw_rows':77212,'accepted_rows':64137,'excluded_identity_rows':13075,
            'missing_inn_rows':97,'missing_or_invalid_kpp_rows':12978,'other_identity_rows':0,
            'duplicate_owner_rows':6124,'exact_duplicate_rows':0},'REGIONAL_IMPORT_COUNTS')
        need(c.execute('SELECT count(*) FROM observations WHERE source_id=?',(ident,)).fetchone()[0]==64137,
            'REGIONAL_OBSERVATION_COUNT')
        return (account,ident,digest,observed)

def tree_hashes(root):
    need(root.is_dir() and root.resolve()==root,'LEDGER_PATH')
    found={}
    for p in root.rglob('*'):
        need(not p.is_symlink(),'LEDGER_SYMLINK')
        if p.is_file():
            need(p.name!='account.lock','ACCOUNT_BUSY')
            found[str(p.relative_to(root))]=sha(p)
        else: need(p.is_dir(),'LEDGER_SPECIAL_FILE')
    need(bool(found),'LEDGER_EMPTY')
    return found

def catalog_check(source,root=CATALOG):
    account,ident,digest,observed=source
    need(root.is_dir() and root.resolve()==root,'CATALOG_PATH')
    for prefix in ('restore-','pending-'):
        need(not (root/(prefix+account+'.json')).exists(),'CATALOG_RECONCILIATION_REQUIRED')
    matches=[]
    for p in root.glob('*/state.json'):
        need(p.is_file() and p.resolve()==p and p.stat().st_size<=16384,'CATALOG_STATE')
        x=json.loads(p.read_bytes())
        if x.get('sourceId')==ident:
            need(x.get('account')==account and x.get('phase')=='imported' and x.get('digest')==digest and
                 x.get('observedAt')==observed and x.get('cycleId')==SWEEP and x.get('region')==REGION and
                 x.get('regional') is True and x.get('count')==x.get('matchedCount')==77212,'CATALOG_PROOF')
            original=p.parent/'original.xlsx'
            need(original.is_file() and original.resolve()==original and original.stat().st_size==10747184 and
                 sha(original)==digest,'ORIGINAL_WORKBOOK_MISSING_OR_CHANGED')
            matches.append(p)
    need(len(matches)==1,'CATALOG_LEDGER_SOURCE')
    return tree_hashes(root)

def ledger_hashes():
    return tree_hashes(LEDGER)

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
if(!Array.isArray(j.jobs)||j.queue?.active!==0||j.queue?.pending!==0||
j.jobs.some(x=>!["completed","failed","cancelled","interrupted"].includes(x.state)||x.memoryPauseRequested))throw Error("RESEARCH_NOT_IDLE");
const v=process.env;
if(path.resolve(v.CHECKPOINT_DB_PATH||"data/checkpoints.sqlite")!=="/opt/regionalresearch/data/checkpoints.sqlite"||
path.resolve(v.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports")!=="/opt/regionalresearch/data/saby-native-exports"||
v.SABY_STAGE12_OWNER_ACCEPTANCE_SOURCE_JOB_ID!==(process.argv[1]==="enabled"?"9daa5c7b-36f6-47a6-b23c-b3cf22266638":"1d936cd6-ea2f-4990-b26b-a53bf4341f39")||
v.SABY_STAGE12_OWNER_ACCEPTANCE_SWEEP_ID!=="d902599a-3838-4beb-bdf7-2dd77cbbba31"||
String(v.SABY_STAGE12_LOOKUP_OVERLAP||"poll").toLowerCase()!=="poll"||
String(v.SABY_STAGE12_XLSX_PIPELINE_ENABLED).toLowerCase()!=="true"||
String(v.SABY_STAGE12_OWNER_ACCEPTANCE_PHASE)!=="registry_retry"||
String(v.SABY_COMPANY_REGISTRY_ENABLED).toLowerCase()!=="true"||
String(v.SABY_COMPANY_REGISTRY_BULK_ENABLED).toLowerCase()!=="true")throw Error("LIVE_CONFIG_CHANGED");
if(process.argv[1]==="enabled"&&(v.SABY_CATALOG_AUTO_ENABLED!=="true"||
v.SABY_CATALOG_AUTO_STATE_DIR!=="/opt/regionalresearch/data/saby-catalog-acquisition"||
v.SABY_STAGE12_FIRST_RESULT_ENABLED!=="true"||
v.SABY_STAGE12_FLEET_AVAILABILITY_RETRY_ENABLED!=="true"))throw Error("NEW_CONFIG_CHANGED");
if(process.argv[1]==="enabled"){
 const {sabyOwnerAcceptanceEnv}=await import("./src/sabyOnlyContinuation.js");
 const e=sabyOwnerAcceptanceEnv(v,{saby_pass_state:{xlsx_pipeline_id:v.SABY_STAGE12_OWNER_ACCEPTANCE_SWEEP_ID,strategy:"full_card_v3",phase_index:1}},v.SABY_STAGE12_OWNER_ACCEPTANCE_SOURCE_JOB_ID);
 if(e.SABY_STAGE12_LOOKUP_OVERLAP!=="owner"||e.SABY_STAGE12_EXPORT_MAX_PENDING!=="1"||e.GIRBO_STAGE_ENABLED!=="false"||e.STAGE13_AI_SABY_ONLY_ENABLED!=="false"||e.SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE!=="registry_retry")throw Error("SCOPED_CONTINUATION_CONFIG");
}
console.log("LIVE_QUEUE_IDLE_CONFIG_VERIFIED");
'''

def idle(node,phase):
    cmd(USER+[node,'--env-file='+str(ENV),'--input-type=module','-e',IDLE_JS,phase],timeout=30)

@contextlib.contextmanager
def paused_backup_timers():
    # Keep the existing daily backup schedule. Suspend it only while
    # creating the consistent snapshot and pruning old local archives.
    active=[]
    units=('regionalresearch-backup','regionalresearch-artifacts-backup')
    try:
        for unit in units:
            timer=unit+'.timer'
            state=cmd(['systemctl','show',timer,'-p','ActiveState','--value'],capture=True,timeout=30)
            need(state in ('active','inactive','failed'),'BACKUP_TIMER_STATE '+timer)
            if state=='active':
                cmd(['systemctl','stop',timer],timeout=60)
                active.append(timer)
        for unit in units:
            state=cmd(['systemctl','show',unit+'.service','-p','ActiveState','--value'],capture=True,timeout=30)
            need(state in ('inactive','failed'),'BACKUP_WRITER_BUSY '+unit)
        yield
    finally:
        for timer in active:
            cmd(['systemctl','start',timer],timeout=60)
        log('ORIGINAL_BACKUP_TIMER_SCHEDULE_RETAINED')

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
    node=node_path();idle(node,'existing')
    initial=source_digest()
    source=registry_check();registry_sha=sha(REGISTRY)
    receipts=ledger_hashes()
    catalog_files=catalog_check(source)
    log('NATIVE_REGIONAL_SOURCE_VERIFIED','rows=77212','accepted=64137','registry_companies=54751')
    original=ENV.read_bytes();env_stat=ENV.stat()
    new_env=updated_env(original)
    log('=== VERIFY EXACT RELEASE AND REAL REGISTRY ===')
    git('fetch','--no-tags','origin','feat/saby-evidence-aware-retry',capture=False)
    need(git('rev-parse','FETCH_HEAD')==NEW,'RELEASE_BRANCH_CHANGED')
    git('merge-base','--is-ancestor',OLD,NEW)
    changed=git('diff','--name-only',OLD,NEW).splitlines()
    need(changed and all(p.startswith(('src/','scripts/','test/','docs/')) or p=='.github/workflows/preidentity-regression.yml' for p in changed),'UNEXPECTED_RELEASE_FILES')
    need('src/checkpointStore.js' not in changed,'CHECKPOINT_SCHEMA_CHANGED')
    # The pinned candidate is verified offline; its live speed is unmeasured.
    # Do not reopen exhausted company attempts or repeat the regional export.
    cmd(USER+[APP/'.venv/bin/python','-c','import openpyxl; print("OPENPYXL",openpyxl.__version__)'],timeout=30)
    log('EXACT_CANDIDATE_REVISION_OK',NEW)
    log('=== ONE COMPRESSED SNAPSHOT PREFLIGHT ===')
    # Compression streams directly into a private archive; no 1 GiB
    # uncompressed intermediate copy is created. If space is still
    # insufficient, all previous backups survive and no deploy occurs.
    need(shutil.disk_usage(ROOT).free>512*MIB,'INSUFFICIENT_SPACE_TO_COMPRESS')
    idle(node,'existing')
    need(source_digest()==initial and sha(REGISTRY)==registry_sha and ledger_hashes()==receipts and
         catalog_check(source)==catalog_files and ENV.read_bytes()==original,'SOURCE_CHANGED_BEFORE_STOP')
    backup=None
    changed_code=False;changed_env=False
    try:
        log('=== GRACEFUL STOP ===')
        cmd(['systemctl','stop','regionalresearch'],timeout=300)
        need(not service_active(),'SERVICE_STILL_ACTIVE')
        need(source_digest()==initial and sha(REGISTRY)==registry_sha and ledger_hashes()==receipts and
             catalog_check(source)==catalog_files and ENV.read_bytes()==original,'SOURCE_CHANGED_AFTER_STOP')
        log('=== CREATE AND VERIFY ONE COMPRESSED BACKUP ===')
        backup=snapshot(APP,ROOT,[AUTO_ROOT],OLD)
        need(shutil.disk_usage(ROOT).free>1024*MIB,'INSUFFICIENT_OPERATIONAL_SPACE_AFTER_PRUNE')
        need(source_digest()==initial and sha(REGISTRY)==registry_sha and ledger_hashes()==receipts and
             catalog_check(source)==catalog_files and ENV.read_bytes()==original,'SOURCE_CHANGED_AFTER_BACKUP')
        log('BACKUP_VERIFIED',backup)
        need(git('rev-parse','HEAD')==OLD and not git('status','--porcelain','--untracked-files=no'),'LIVE_CODE_CHANGED')
        git('switch','--detach',NEW,capture=False);changed_code=True
        atomic_env(new_env,env_stat);changed_env=True
        stamp=cmd(['date','--iso-8601=seconds'],capture=True)
        Path('/root/regionalresearch-evidence-rollout.since').write_text(stamp+'\n')
        log('=== START VERIFIED RELEASE ===')
        cmd(['systemctl','start','regionalresearch'],timeout=180)
        for _ in range(40):
            if service_active():
                try:
                    idle(node,'enabled')
                    need(node_path()==node,'NODE_RUNTIME_CHANGED')
                    break
                except (subprocess.CalledProcessError,subprocess.TimeoutExpired,RuntimeError,FileNotFoundError): pass
            time.sleep(1)
        else: raise RuntimeError('SERVICE_START_VERIFICATION_FAILED')
        need(git('rev-parse','HEAD')==NEW and source_digest()==initial and sha(REGISTRY)==registry_sha and
             ledger_hashes()==receipts and catalog_check(source)==catalog_files and ENV.read_bytes()==new_env,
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
    log('EVIDENCE_AWARE_ROLLOUT_COMPLETE',NEW)
    log('DISK_FREE_MIB',shutil.disk_usage(ROOT).free//MIB)
    log('NATIVE_CATALOG_RETAINED_NO_NEW_EXPORT')
    log('CONTINUE_SOURCE',SOURCE)
    log('BACKUP',backup)
    log('NO_RESEARCH_LAUNCHED; ORIGINAL_CURSOR_UNCHANGED')
    log('LIVE_SPEED_NOT_CERTIFIED; CONTINUE_ONLY_EXISTING_SWEEP')

if __name__=='__main__':
    os.umask(0o077)
    with open('/run/lock/regionalresearch-upgrade.lock','a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        with paused_backup_timers():
            main()
