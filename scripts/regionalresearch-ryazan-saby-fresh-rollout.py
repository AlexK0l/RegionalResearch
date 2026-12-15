#!/usr/bin/env python3
"""Prepare a separate clean Stage12-only Ryazan input.
Keep the completed study and the account registry/receipts unchanged.
Install the CI-verified whole-region owner mode only for the new source.
Then start exactly the saby_only job through the existing authenticated API.
No full research or OpenAI calls are requested.
"""
import contextlib
import fcntl
import hashlib
import json
import os
import pwd
from pathlib import Path
import re
import shutil
import signal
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
BASE='9949382b5feecd358f4c2e73fe8c8ad77c24b8ff'
OLD=None
NEW='0aab6f0c0e308e3e0017dddcd01b61b62cd47fb6'
SOURCE='66246f15-f3d1-4cb7-8200-540619b30e99'
SELECTED=None
REGISTERED=None
SWEEP='d902599a-3838-4beb-bdf7-2dd77cbbba31'
AUTO_ROOT=Path('/var/lib/regionalresearch/backups')
REGION='\u0420\u044f\u0437\u0430\u043d\u0441\u043a\u0430\u044f \u043e\u0431\u043b\u0430\u0441\u0442\u044c'
BULK={
 'ffb70c67a61466274ba86a9cb33e89a10d0d3c98e787572b77c17ba5312c6ec9':('all',3),
 '7dcb2ce603d62e526c18466910f3fd5456d604ca2b8992b8324b46669ca2743d':('fleet_any',4107)
}
# A previous full-research installer may already have activated the
# exact NEW revision and the global owner mode. Retire that global
# experiment and the completed historical acceptance pins. The new
# owner mode must be confined to the newly prepared Saby-only source.
CONFIG={
 'SABY_STAGE12_LOOKUP_OVERLAP':'poll',
 'SABY_STAGE12_OWNER_ACCEPTANCE_SOURCE_JOB_ID':'',
 'SABY_STAGE12_OWNER_ACCEPTANCE_SWEEP_ID':'',
 'SABY_INTERNAL_OWNER_ACCEPTANCE_FIRST_PASS':'false',
 'SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE':'',
 'SABY_ALL_COMPANY_FLEETS_ENABLED':'true',
 'SABY_ALL_VEHICLE_CATEGORIES_ENABLED':'true'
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
        need(r and r[:3]==(REGION,'completed','completed') and r[3]<=64*MIB,'SOURCE_CHANGED')
        latest=c.execute("SELECT id FROM research_checkpoints WHERE region=? AND status IN ('resumable','completed') AND phase IN ('saby','priority','completed') ORDER BY updated_at DESC,id DESC LIMIT 1",(REGION,)).fetchone()
        need(latest==(REGISTERED or SOURCE,),'NEWER_RESEARCH_EXISTS')
        raw=c.execute("SELECT payload FROM research_checkpoints WHERE id=?",(SOURCE,)).fetchone()[0]
        p=json.loads(raw);s=p.get('saby_pass_state') or {}
        ids=s.get('planned_inns') or [];attempted=s.get('attempted') or []
        full={'full:'+i for i in ids}
        retry={x for x in attempted if isinstance(x,str) and x.startswith('retry:')}
        need(s.get('version')==1 and s.get('strategy')=='full_card_v3' and s.get('phase_index')==2
             and s.get('xlsx_pipeline_id')==SWEEP and len(ids)==len(set(ids))==413
             and len(attempted)==len(set(attempted))==703 and len(retry)==290
             and set(attempted)==full|retry and all(x[6:] in ids for x in retry),
             'SOURCE_CURSOR_CHANGED')
        stats=p.get('saby_stats') or {}
        need(stats.get('fullSweepCompleted') is True and stats.get('totalAttempts')==703 and
             stats.get('retryPending')==0 and stats.get('circuitOpen') is False and
             stats.get('regionalTiming',{}).get('sweep_complete') is True,'RYAZAN_NOT_FINALIZED')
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
        account=next(iter(accounts))
        totals=c.execute("""SELECT count(*) FROM sources WHERE account=?""",(account,)).fetchone()[0]
        observations,companies=c.execute("""SELECT count(*),count(DISTINCT o.inn)
            FROM observations o JOIN sources s ON s.id=o.source_id WHERE s.account=?""",(account,)).fetchone()
        need(totals>=217 and observations>=70253 and companies>=54751,'ACCEPTED_REGISTRY_LOST')
        log('REGISTRY_CURRENT_COUNTS',totals,observations,companies)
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
String(v.SABY_STAGE12_XLSX_PIPELINE_ENABLED).toLowerCase()!=="true"||
String(v.SABY_COMPANY_REGISTRY_ENABLED).toLowerCase()!=="true"||
String(v.SABY_COMPANY_REGISTRY_BULK_ENABLED).toLowerCase()!=="true")throw Error("LIVE_CONFIG_CHANGED");
const phase=process.argv[1],head=process.argv[3],base=process.argv[4],target=process.argv[5];
const overlap=String(v.SABY_STAGE12_LOOKUP_OVERLAP||"poll").toLowerCase();
const oldSource=String(v.SABY_STAGE12_OWNER_ACCEPTANCE_SOURCE_JOB_ID||"").trim();
const oldSweep=String(v.SABY_STAGE12_OWNER_ACCEPTANCE_SWEEP_ID||"").trim();
const legacy=overlap==="poll"&&oldSource==="9daa5c7b-36f6-47a6-b23c-b3cf22266638"&&
 oldSweep==="d902599a-3838-4beb-bdf7-2dd77cbbba31"&&v.SABY_STAGE12_OWNER_ACCEPTANCE_PHASE==="registry_retry";
const retired=overlap==="poll"&&!oldSource&&!oldSweep&&!String(v.SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE||"").trim();
const previousFullInstaller=head===target&&overlap==="owner"&&!oldSource&&!oldSweep&&
 v.SABY_INTERNAL_OWNER_ACCEPTANCE_FIRST_PASS==="false"&&
 !String(v.SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE||"").trim()&&v.SABY_STAGE12_EXPORT_MAX_PENDING==="1"&&
 v.SABY_STAGE12_XLSX_PROFILE_MODE==="isolated";
if(phase==="existing"){
 if(!(legacy||retired||previousFullInstaller))throw Error("UNRECOGNIZED_SABY_CONFIG");
 if(head!==base&&head!==target)throw Error("UNRECOGNIZED_RELEASE");
 console.log("LIVE_SABY_PROFILE",legacy?"historical_pilot":retired?"poll_without_old_pins":"previous_full_installer");
}else if(phase==="enabled"){
 if(overlap!=="poll"||oldSource||oldSweep||v.SABY_INTERNAL_OWNER_ACCEPTANCE_FIRST_PASS!=="false"||
 String(v.SABY_INTERNAL_OWNER_ACCEPTANCE_PHASE||"").trim()||v.SABY_ALL_COMPANY_FLEETS_ENABLED!=="true"||
 v.SABY_ALL_VEHICLE_CATEGORIES_ENABLED!=="true")throw Error("FRESH_SCOPED_CONFIG_NOT_APPLIED");
}else throw Error("UNKNOWN_PHASE");
if(process.argv[1]==="enabled"&&(v.SABY_CATALOG_AUTO_ENABLED!=="true"||
v.SABY_CATALOG_AUTO_STATE_DIR!=="/opt/regionalresearch/data/saby-catalog-acquisition"||
v.SABY_STAGE12_FIRST_RESULT_ENABLED!=="true"||
v.SABY_STAGE12_FLEET_AVAILABILITY_RETRY_ENABLED!=="true"||
(v.SABY_STAGE12_WHOLE_REGION_SOURCE_JOB_ID||"")!==process.argv[2]))throw Error("NEW_CONFIG_CHANGED");
if(process.argv[1]==="existing"&&String(v.SABY_STAGE12_WHOLE_REGION_SOURCE_JOB_ID||"").trim())throw Error("EXISTING_WHOLE_REGION_PIN");
if(Number(v.SABY_MAX_COMPANIES||0)!==0)throw Error("REGIONAL_COMPANY_LIMIT");
if(process.argv[1]==="enabled"){
 const {DatabaseSync}=await import("node:sqlite");
 const {validateSabyOnlySource,sabyOwnerAcceptanceEnv}=await import("./src/sabyOnlyContinuation.js");
 const {sabyWholeRegionOwnerScope}=await import("./src/sabyWholeRegionOwner.js");
 const db=new DatabaseSync(path.resolve(v.CHECKPOINT_DB_PATH||"data/checkpoints.sqlite"),{readOnly:true});
 let p;
 try{db.exec("PRAGMA query_only=ON");p=JSON.parse(db.prepare("SELECT payload FROM research_checkpoints WHERE id=?").get(process.argv[2]).payload);}
 finally{db.close();}
 const checked=validateSabyOnlySource(p,{contactFirst:true,env:v});
 if(!checked.ok)throw Error("WHOLE_REGION_SOURCE_"+checked.code);
 const selected=sabyWholeRegionOwnerScope(sabyOwnerAcceptanceEnv(v,checked.checkpoint,process.argv[2]),checked.checkpoint,process.argv[2]);
 const e=selected?.env;
 if(e?.SABY_STAGE12_LOOKUP_OVERLAP!=="owner"||e.SABY_STAGE12_EXPORT_MAX_PENDING!=="1"||e.GIRBO_STAGE_ENABLED!=="false"||e.STAGE13_AI_SABY_ONLY_ENABLED!=="false"||e.SABY_INTERNAL_OWNER_ACCEPTANCE_FIRST_PASS!=="false")throw Error("WHOLE_REGION_SCOPE_CONFIG");
 console.log("WHOLE_REGION_PIN_VERIFIED",process.argv[2]);
}
console.log("LIVE_QUEUE_IDLE_CONFIG_VERIFIED");
'''

def idle(node,phase):
    cmd(USER+[node,'--env-file='+str(ENV),'--input-type=module','-e',IDLE_JS,phase,
        SELECTED['prepared_source_id'] if phase=='enabled' else '',OLD,BASE,NEW],timeout=30)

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

def prepared_verify():
    need(SELECTED is not None,'FRESH_INPUT_NOT_PREPARED')
    ident=SELECTED['prepared_source_id']
    with contextlib.closing(ro(DB)) as c:
        r=c.execute("SELECT payload,phase,status,mode FROM research_checkpoints WHERE id=?",(ident,)).fetchone()
        need(r and r[1:]==('saby','resumable','full'),'PREPARED_CHECKPOINT_MISSING')
        p=json.loads(r[0]);marker=p.get('saby_restart_input') or {}
        need(marker.get('prepared_source_id')==ident and marker.get('previous_checkpoint_id')==SOURCE and
             marker.get('previous_checkpoint_sha256')==SELECTED['previous_checkpoint_sha256'] and
             not p.get('saby_pass_state') and p.get('saby_attempted_inns')==[] and
             marker.get('roster_sha256')==SELECTED['roster_sha256'],'PREPARED_CHECKPOINT_CHANGED')
        return hashlib.sha256(r[0].encode('utf-8')).hexdigest()

def run_input(node,stage,user,mode,*extra):
    args=[str(node),'--expose-gc','--max-old-space-size=384','--env-file='+str(ENV),
          str(stage/'scripts/saby-ryazan-fresh-input.mjs'),mode,SOURCE,str(stage/'input.json'),*extra]
    child_env={'PATH':'/usr/bin:/bin','HOME':user.pw_dir,'USER':user.pw_name,
               'LOGNAME':user.pw_name,'LANG':'C.UTF-8'}
    with subprocess.Popen(args,cwd=APP,stdout=subprocess.PIPE,text=True,
        user=user.pw_uid,group=user.pw_gid,extra_groups=os.getgrouplist(user.pw_name,user.pw_gid),
        env=child_env,start_new_session=True) as child:
        try: out,_=child.communicate(timeout=180)
        except BaseException:
            try: os.killpg(child.pid,signal.SIGKILL)
            except ProcessLookupError: pass
            child.communicate()
            raise
        need(child.returncode==0,'FRESH_INPUT_PROCESS_'+str(child.returncode))
    return json.loads(out)

def setup_stage(stage,user):
    os.chown(stage,user.pw_uid,user.pw_gid)
    with subprocess.Popen(USER+['git','archive',NEW,'src','package.json'],
         cwd=APP,stdout=subprocess.PIPE) as archive:
        try:
            subprocess.run(USER+['tar','-xf','-','-C',str(stage)],stdin=archive.stdout,check=True,timeout=60)
        finally: archive.stdout.close()
        need(archive.wait(timeout=60)==0,'CANDIDATE_ARCHIVE')
    cmd(USER+['ln','-s',APP/'node_modules',stage/'node_modules'])
    cmd(USER+['mkdir','-p',stage/'scripts'])
    script=stage/'scripts/saby-ryazan-fresh-input.mjs'
    shutil.copyfile(Path(__file__).with_name(script.name),script)
    os.chown(script,user.pw_uid,user.pw_gid);os.chmod(script,0o400)

START_JS=r'''
const id=process.argv[1],v=process.env;
if(v.SABY_STAGE12_WHOLE_REGION_SOURCE_JOB_ID!==id)throw Error("PIN_CHANGED");
const headers={Authorization:"Bearer "+v.API_ACCESS_TOKEN,"Content-Type":"application/json"};
const r=await fetch("http://127.0.0.1:10000/api/jobs",{method:"POST",headers,
 body:JSON.stringify({mode:"saby_only",checkpointId:id}),signal:AbortSignal.timeout(20000)});
const j=await r.json();
if(r.status!==202||j.mode!=="saby_only"||j.resumedFrom!==id||!j.id){
 console.error("SABY_FRESH_START_REJECTED",r.status,String(j.code||""));
 process.exitCode=2;
}else console.log("SABY_FRESH_JOB_STARTED",JSON.stringify({id:j.id,region:j.region,mode:j.mode,source_id:id}));
'''

def main(stage):
    global SELECTED,REGISTERED,OLD
    need(os.geteuid()==0,'RUN_AS_ROOT')
    os.umask(0o077)
    need(APP.resolve()==APP and ROOT.resolve()==ROOT and ROOT.is_dir(),'APP_BACKUP_PATH')
    OLD=git('rev-parse','HEAD')
    log('LIVE_REVISION',OLD,'EXPECTED_BASE',BASE,'EXPECTED_TARGET',NEW)
    need(OLD in (BASE,NEW),'LIVE_VERSION_UNSUPPORTED')
    need(git('remote','get-url','origin') in ('https://github.com/AlexK0l/RegionalResearch','https://github.com/AlexK0l/RegionalResearch.git'),'REMOTE_CHANGED')
    need(not git('status','--porcelain','--untracked-files=no'),'TRACKED_WORKTREE_CHANGED')
    need(service_active(),'SERVICE_NOT_ACTIVE')
    node=node_path();idle(node,'existing')
    initial=source_digest()
    source=registry_check();registry_sha=sha(REGISTRY)
    receipts=ledger_hashes()
    catalog_files=catalog_check(source)
    log('RYAZAN_FINALIZED_PRESERVED','attempts=703','full=413','retry=290')
    log('NATIVE_REGIONAL_SOURCE_VERIFIED','rows=77212','accepted=64137')
    original=ENV.read_bytes();env_stat=ENV.stat()
    log('=== VERIFY EXACT RELEASE AND REAL REGISTRY ===')
    git('fetch','--no-tags','origin','feat/saby-whole-region-owner',capture=False)
    need(git('rev-parse','FETCH_HEAD')==NEW,'RELEASE_BRANCH_CHANGED')
    git('merge-base','--is-ancestor',OLD,NEW)
    changed=git('diff','--name-only',OLD,NEW).splitlines()
    need((OLD==NEW and not changed) or (OLD==BASE and changed and
         all(p.startswith(('src/','scripts/','test/','docs/')) for p in changed)),'UNEXPECTED_RELEASE_FILES')
    need('src/checkpointStore.js' not in changed,'CHECKPOINT_SCHEMA_CHANGED')
    # The pinned candidate is verified offline; its live speed is unmeasured.
    # Do not reopen exhausted company attempts or repeat the regional export.
    cmd(USER+[APP/'.venv/bin/python','-c','import openpyxl; print("OPENPYXL",openpyxl.__version__)'],timeout=30)
    log('EXACT_CANDIDATE_REVISION_OK',NEW)
    log('=== PREPARE FRESH SABY INPUT (READ ONLY) ===')
    user=pwd.getpwnam('regionalresearch')
    setup_stage(stage,user)
    cmd([node,'--check',stage/'scripts/saby-ryazan-fresh-input.mjs'],timeout=15)
    SELECTED=run_input(node,stage,user,'prepare')
    need(SELECTED.get('previous_checkpoint_id')==SOURCE and
         SELECTED.get('previous_checkpoint_sha256')==initial and
         SELECTED.get('new_saby_attempts')==0 and SELECTED.get('new_openai_requests')==0 and
         SELECTED.get('planned',0)>0,'FRESH_INPUT_PROOF')
    need(SELECTED.get('baseline',{}).get('eligible')==413 and SELECTED.get('baseline',{}).get('commercial')==495,
         'FRESH_ROSTER_CHANGED')
    need(sha(stage/'input.json')==SELECTED['prepared_sha256'],'FRESH_INPUT_DIGEST')
    log('SABY_FRESH_INPUT_PREPARED',json.dumps(SELECTED,ensure_ascii=False))
    CONFIG['SABY_STAGE12_WHOLE_REGION_SOURCE_JOB_ID']=SELECTED['prepared_source_id']
    new_env=updated_env(original)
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
        if OLD!=NEW:
            git('switch','--detach',NEW,capture=False);changed_code=True
        else: log('TARGET_ALREADY_INSTALLED; NO_CODE_SWITCH')
        atomic_env(new_env,env_stat);changed_env=True
        log('=== REGISTER ONLY NEW STAGE12 SOURCE ===')
        registered=run_input(node,stage,user,'register',SELECTED['prepared_source_id'],SELECTED['prepared_sha256'])
        need(registered.get('prepared_source_id')==SELECTED['prepared_source_id'] and
             registered.get('previous_checkpoint_unchanged') is True,'FRESH_REGISTER_RESULT')
        REGISTERED=SELECTED['prepared_source_id']
        prepared_hash=prepared_verify()
        need(prepared_hash==registered.get('payload_sha256'),'FRESH_REGISTER_DIGEST')
        stamp=cmd(['date','--iso-8601=seconds'],capture=True)
        Path('/root/regionalresearch-ryazan-saby-fresh.since').write_text(stamp+'\n')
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
        need(git('rev-parse','HEAD')==NEW and source_digest()==initial and prepared_verify()==prepared_hash and sha(REGISTRY)==registry_sha and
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
            if changed_env and SELECTED is not None:
                cleanup=run_input(node,stage,user,'rollback',SELECTED['prepared_source_id'],SELECTED['prepared_sha256'])
                need(cleanup.get('previous_checkpoint_unchanged') is True,'FRESH_ROLLBACK_PROOF')
                log('PREPARED_SOURCE_ROLLBACK',json.dumps(cleanup,ensure_ascii=False))
            if changed_env: atomic_env(original,env_stat)
        if not service_active(): cmd(['systemctl','start','regionalresearch'],timeout=180)
        log('OLD_RELEASE_RESTARTED',git('rev-parse','HEAD'))
        raise
    log('RYAZAN_SABY_FRESH_READY',NEW)
    log('DISK_FREE_MIB',shutil.disk_usage(ROOT).free//MIB)
    log('NATIVE_CATALOG_RETAINED_NO_NEW_EXPORT')
    log('PREVIOUS_COMPLETED_SOURCE_PRESERVED',SOURCE)
    log('FRESH_SOURCE',REGISTERED)
    log('PLANNED_ELIGIBLE',SELECTED['planned'])
    log('BACKUP',backup)
    log('ORIGINAL_CURSOR_UNCHANGED; NEW_SOURCE_ZERO_ATTEMPTS')
    log('LIVE_SPEED_NOT_CERTIFIED; REGISTRY_REUSE_PRESERVED; OWNER_SCOPE_ONLY_NEW_SOURCE')
    # Deliberately outside rollback block: if admission is ambiguous, do
    # not retry the POST, restart the service, or remove the new source.
    log('=== START ONLY SABY (NO OPENAI) ===')
    cmd(USER+[node,'--env-file='+str(ENV),'--input-type=module','-e',START_JS,REGISTERED],timeout=30)

if __name__=='__main__':
    os.umask(0o077)
    with open('/run/lock/regionalresearch-upgrade.lock','a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        with paused_backup_timers():
            with tempfile.TemporaryDirectory(prefix='rr-ryazan-saby-fresh-',dir='/var/tmp') as tmp:
                main(Path(tmp))
