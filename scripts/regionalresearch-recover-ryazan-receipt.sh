bash <<'RR_LEGACY_RECEIPT'
#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
exec 9>/run/lock/regionalresearch-upgrade.lock
flock -n 9 || { echo UPDATE_ALREADY_RUNNING; exit 1; }
LOG=/root/regionalresearch-legacy-receipt-$(date -u +%Y%m%d-%H%M%S).log
python3 -u - <<'PY' 2>&1 | tee "$LOG"
import os, re, json, time, sqlite3, shutil, subprocess, pwd
from contextlib import closing
from pathlib import Path

APP=Path('/opt/regionalresearch')
S='regionalresearch'
OLD='9bedb9f24077fd915a10cf60023a860a929bb1d3'
NEW='bf527df5b34835e8bb9f6db12f11a4290a4892a9'
STAMP=time.strftime('%Y%m%d-%H%M%S',time.gmtime())
BACKUP=Path('/var/backups/regionalresearch/legacy-receipt-'+STAMP)
DROP=Path('/run/systemd/system/regionalresearch.service.d/zz-legacy-receipt-'+STAMP+'.conf')
os.chdir(APP)

def run(*args, capture=False, **kw):
    kw.setdefault('stdout',subprocess.PIPE if capture else None)
    p=subprocess.run(list(map(str,args)),check=True,text=True,**kw)
    return p.stdout.strip() if capture else None

def prop(k):
    return run('systemctl','show',S,'-p',k,'--value',capture=True)

def git(*args):
    return run('sudo','-n','-u','regionalresearch','env','GIT_TERMINAL_PROMPT=0','git',*args,capture=True)

def need(ok,msg):
    if not ok: raise RuntimeError(msg)

def process_env(pid):
    env={}
    for item in Path('/proc/'+str(pid)+'/environ').read_bytes().split(b'\0'):
        if b'=' in item:
            k,v=item.split(b'=',1);env[os.fsdecode(k)]=os.fsdecode(v)
    return env

def snapshot(ids=()):
    pid=int(prop('MainPID'))
    need(pid>1,'SERVICE_PID_UNAVAILABLE')
    node=os.readlink('/proc/'+str(pid)+'/exe')
    env=process_env(pid)
    js=r'''
import path from "node:path";
const headers={Authorization:"Bearer "+process.env.API_ACCESS_TOKEN};
async function get(p){const r=await fetch("http://127.0.0.1:10000"+p,{headers,signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error("HTTP_"+r.status);return r.json();}
const d=await get("/api/jobs");if(!Array.isArray(d.jobs))throw Error("QUEUE_FORMAT");
for(const id of process.argv.slice(2))if(!d.jobs.some(j=>j.id===id))d.jobs.push(await get("/api/jobs/"+id));
console.log(JSON.stringify({jobs:d.jobs.map(j=>({id:j.id,region:j.region,mode:j.mode,state:j.state,phase:j.phase??j.progress?.phase,percent:j.percent??j.progress?.percent})),db:path.resolve(process.env.CHECKPOINT_DB_PATH||(process.env.RENDER?"/tmp/regionalresearch/checkpoints.sqlite":"data/checkpoints.sqlite")),ledger:path.resolve(process.env.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports"),version:Number(process.env.PIPELINE_VERSION||1),config:{native:String(process.env.SABY_STAGE12_XLSX_PIPELINE_ENABLED||"false").toLowerCase(),slots:String(process.env.SABY_STAGE12_EXPORT_MAX_PENDING||"1"),overlap:String(process.env.SABY_STAGE12_LOOKUP_OVERLAP||"poll").toLowerCase(),priorityAI:String(process.env.STAGE13_AI_SABY_ONLY_ENABLED||"false").toLowerCase()}}));
'''
    return json.loads(run(node,'--env-file=.env','--input-type=module','-',*ids,capture=True,env=env,input=js,stderr=subprocess.PIPE))

def ro(db):
    c=sqlite3.connect(db.as_uri()+'?mode=ro',uri=True,timeout=30)
    c.row_factory=sqlite3.Row
    return c

def clean_dropin():
    if DROP.exists():
        DROP.unlink();run('systemctl','daemon-reload')

def save_env(content,meta):
    f=APP/('.env.legacy-'+STAMP)
    try:
        with f.open('xb') as out:
            out.write(content)
            os.fchown(out.fileno(),meta.st_uid,meta.st_gid)
            os.fchmod(out.fileno(),meta.st_mode&0o777)
            out.flush();os.fsync(out.fileno())
        os.replace(f,APP/'.env')
    finally:
        if f.exists():f.unlink()

def stage12_cursor(db,id):
    with closing(ro(db)) as c:
        r=c.execute('SELECT phase,status,payload FROM research_checkpoints WHERE id=?',(id,)).fetchone()
        if r is None:return None
        cp=json.loads(r['payload']);s=cp.get('saby_pass_state') or {}
        attempted=s.get('attempted') or []
        return {'phase':r['phase'],'status':r['status'],'sweep_id':s.get('xlsx_pipeline_id'),
          'planned':len(s.get('planned_inns') or []),'full_attempted':sum(k.startswith('full:') for k in attempted),
          'retry_attempted':sum(k.startswith('retry:') for k in attempted),'phase_index':s.get('phase_index')}

installed=False
drained=False
queue_verified=False
start_attempted=False
recovery_attempted=False
recovery_status=1
env_original=None
env_meta=None
try:
    print('=== VERIFY REVISION AND QUEUE ===')
    need(prop('ActiveState')=='active','SERVICE_NOT_ACTIVE')
    need(git('rev-parse','HEAD')==OLD,'UNEXPECTED_REVISION')
    git('diff','--quiet','HEAD','--','src','public','scripts','test','server.js','package.json','package-lock.json','docs','.env.example')
    git('fetch','origin','feat/saby-export-pipeline')
    need(git('rev-parse','FETCH_HEAD')==NEW,'REMOTE_REVISION_CHANGED')
    git('merge-base','--is-ancestor',OLD,NEW)
    git('diff','--quiet',OLD,NEW,'--','data','exports','package.json','package-lock.json')
    need(not prop('ExecStop'),'CUSTOM_EXECSTOP')
    pid=int(prop('MainPID'))
    node=os.readlink('/proc/'+str(pid)+'/exe')
    service_env=process_env(pid)
    user=pwd.getpwnam('regionalresearch')
    uidline=next(x for x in Path('/proc/'+str(pid)+'/status').read_text().splitlines() if x.startswith('Uid:'))
    need(int(uidline.split()[1])==user.pw_uid,'UNEXPECTED_SERVICE_USER')
    xvfb=shutil.which('xvfb-run',path=service_env.get('PATH'))
    need(xvfb and shutil.which('Xvfb',path=service_env.get('PATH')) and shutil.which('xauth',path=service_env.get('PATH')),'XVFB_UNAVAILABLE')
    incident_log=run('journalctl','-u',S,'--since','2026-12-04 10:43:55 UTC',
        '--until','2026-12-04 10:45:42 UTC','--no-pager','-o','short-iso',capture=True)
    need('new_notification_seen' in incident_log and '6221003459' in incident_log and
        'account_export_journal_not_ready' in incident_log,'ORIGINAL_JOURNAL_UNAVAILABLE')
    before=snapshot();db=Path(before['db']);ledger=Path(before['ledger'])
    need(db==APP/'data/checkpoints.sqlite' and db.is_file(),'UNEXPECTED_DATABASE_PATH')
    need(ledger.is_dir(),'EXPORT_LEDGER_UNAVAILABLE')
    need(before['config']=={'native':'true','slots':'1','overlap':'cycle','priorityAI':'false'},'UNEXPECTED_RUNTIME_CONFIG')
    source=stage12_cursor(db,'21a1b37d-71a1-4341-b556-82672f1a98ba')
    need(source and source['phase']=='saby' and source['sweep_id']=='d902599a-3838-4beb-bdf7-2dd77cbbba31'
         and source['planned']==413 and source['full_attempted']==364 and source['retry_attempted']==0,'INCIDENT_CHECKPOINT_CHANGED')
    print('INCIDENT_CURSOR',json.dumps(source,ensure_ascii=False))
    env_original=(APP/'.env').read_bytes()
    env_meta=(APP/'.env').stat()
    updated_env=env_original.decode('utf-8')
    pattern=re.compile(r'(?m)^[ \t]*(?:export[ \t]+)?SABY_STAGE12_LOOKUP_OVERLAP[ \t]*=.*$')
    matches=pattern.findall(updated_env)
    need(len(matches)<=1,'DUPLICATE_OVERLAP_SETTING')
    if matches:updated_env=pattern.sub('SABY_STAGE12_LOOKUP_OVERLAP=poll',updated_env,count=1)
    else:updated_env=updated_env.rstrip('\n')+'\nSABY_STAGE12_LOOKUP_OVERLAP=poll\n'
    version=before['version']
    current={j['id']:j for j in before['jobs'] if j['state'] in ('active','waiting','cancelling')}
    need(not current,'RESEARCH_QUEUE_NOT_IDLE')
    for j in current.values():
        need(j['mode'] in ('full','resume','saby_only') and j['state']!='cancelling','NONRESUMABLE_JOB_'+j['id'])
        print('RESEARCH_BEFORE',j['id'],j['region'],j['state'],j['percent'])
    BACKUP.mkdir(parents=True,mode=0o700)
    (BACKUP/'jobs-before.json').write_text(json.dumps(before,ensure_ascii=False,indent=2),encoding='utf-8')
    shutil.copy2('.env',BACKUP/'.env')
    os.chmod(BACKUP/'.env',0o600)
    def space():
        with closing(ro(db)) as c:
            size=c.execute('PRAGMA page_count').fetchone()[0]*c.execute('PRAGMA page_size').fetchone()[0]
        ledgersize=sum(f.stat().st_size for f in ledger.rglob('*') if f.is_file() and not f.is_symlink())
        required=size+ledgersize+1073741824
        need(shutil.disk_usage(BACKUP).free>required,'INSUFFICIENT_BACKUP_SPACE')
    space()
    DROP.parent.mkdir(parents=True,exist_ok=True)
    DROP.write_text('[Service]\nKillMode=mixed\nKillSignal=SIGTERM\nTimeoutStopSec=infinity\nSendSIGKILL=no\n')
    run('systemctl','daemon-reload')
    need(prop('KillMode')=='mixed' and prop('TimeoutStopUSec')=='infinity' and prop('SendSIGKILL')=='no','UNSAFE_STOP_CONFIG')
    since='@'+str(int(time.time())-1)
    print('=== GRACEFUL STOP ===')
    run('systemctl','stop',S)
    need(prop('ActiveState')=='inactive' and prop('MainPID')=='0','SERVICE_NOT_STOPPED')
    log=run('journalctl','-u',S,'--since',since,'--no-pager','-o','cat','--grep=SERVICE_SHUTDOWN_DRAINED',capture=True)
    need('[SERVICE_SHUTDOWN_DRAINED]' in log,'SHUTDOWN_NOT_CONFIRMED')
    clean_dropin()
    drained=True
    print('SERVICE_SHUTDOWN_DRAINED')
    print('=== VERIFY DURABLE JOBS ===')
    expected={}
    with closing(ro(db)) as c:
        for r in c.execute('SELECT id,region,mode FROM queued_research_jobs WHERE pipeline_version=?',(version,)):
            expected[r['id']]=dict(r)
        for r in c.execute("SELECT p.id,c.region,p.mode,p.summary,c.phase FROM memory_paused_jobs p JOIN research_checkpoints c ON c.id=p.id WHERE c.status='resumable' AND c.pipeline_version=?",(version,)):
            sm=json.loads(r['summary'])
            need(r['id'] not in expected and sm.get('region')==r['region'] and sm.get('phase')==r['phase'],'INVALID_PAUSE_'+r['id'])
            expected[r['id']]={k:r[k] for k in ('id','region','mode')}
        for id,j in current.items():
            if id in expected:
                need(all(expected[id][k]==j[k] for k in ('region','mode')),'JOB_IDENTITY_CHANGED_'+id)
                continue
            r=c.execute('SELECT j.state,j.result_summary,c.status,c.phase FROM research_job_lifecycle j LEFT JOIN research_checkpoints c ON c.id=j.id WHERE j.id=?',(id,)).fetchone()
            need(r is not None and r['state']=='completed' and json.loads(r['result_summary']).get('resultStored') is True and (r['status']=='completed' or (j['mode']=='saby_only' and r['phase']=='saby')),'NOT_SAFELY_PAUSED_'+id)
            print('FINISHED_DURING_STOP',id,r['phase'])
    (BACKUP/'jobs-to-restore.json').write_text(json.dumps(expected,ensure_ascii=False,indent=2),encoding='utf-8')
    cursors={id:stage12_cursor(db,id) for id in expected}
    (BACKUP/'stage12-cursors-before.json').write_text(json.dumps(cursors,ensure_ascii=False,indent=2),encoding='utf-8')
    for id,cursor in cursors.items():
        if cursor:print('DURABLE_CURSOR',id,json.dumps(cursor,ensure_ascii=False))
    queue_verified=True
    print('=== BACKUP SQLITE AND EXPORT JOURNAL ===')
    space()
    with closing(ro(db)) as src, closing(sqlite3.connect(BACKUP/'checkpoints.sqlite')) as dst:
        src.backup(dst,pages=512,sleep=0.1)
        need(dst.execute('PRAGMA quick_check').fetchall()==[('ok',)],'SQLITE_BACKUP_INVALID')
    os.chmod(BACKUP/'checkpoints.sqlite',0o600)
    shutil.copytree(ledger,BACKUP/'saby-native-exports',symlinks=True)
    (BACKUP/'legacy-original-journal.log').write_text(incident_log+'\n',encoding='utf-8')
    (BACKUP/'incident-cursor.json').write_text(json.dumps(source,ensure_ascii=False,indent=2),encoding='utf-8')
    incident=Path('/root/regionalresearch-excel-cycle.since')
    if incident.is_file():
        with (BACKUP/'incident-journal.log').open('w',encoding='utf-8') as out:
            run('journalctl','-u',S,'--since',incident.read_text().strip(),'--no-pager','-o','short-iso',stdout=out)
    print('BACKUP_VERIFIED',BACKUP)
    print('=== INSTALL STABLE POLL AND INCIDENT RECOVERY ===')
    git('checkout','--detach',NEW);installed=True
    need(git('rev-parse','HEAD')==NEW,'INSTALL_REVISION_MISMATCH')
    for f in git('diff','--name-only',OLD,NEW).splitlines():
        if f.endswith(('.js','.mjs')):run(node,'--check',f)
    # Change only the selected scheduler; preserve all other settings.
    save_env(updated_env.encode('utf-8'),env_meta)
    print('SABY_STAGE12_LOOKUP_OVERLAP=poll')
    # The service remains stopped. Reuse its exact account/runtime
    # environment, but create a new isolated display and browser profile.
    recovery_env={k:v for k,v in service_env.items() if k not in {
        'DISPLAY','XAUTHORITY','WAYLAND_DISPLAY','XDG_RUNTIME_DIR','NOTIFY_SOCKET',
        'INVOCATION_ID','JOURNAL_STREAM','SYSTEMD_EXEC_PID','LISTEN_PID','LISTEN_FDS',
        'REGIONALRESEARCH_SHUTDOWN_REQUESTED','REGIONALRESEARCH_MANAGED_SHUTDOWN'}}
    recovery_env['HOME']=user.pw_dir
    recovery_env['SABY_STAGE12_LOOKUP_OVERLAP']='poll'
    recovery_env['SABY_STAGE12_EXPORT_STATE_DIR']=str(ledger)
    print('=== RECOVER EXISTING REPORT ONLY ===')
    recovery_attempted=True
    try:
        proc=subprocess.run([xvfb,'-a','-s','-screen 0 1440x920x24',node,
            '--max-old-space-size=512','--env-file=.env','scripts/saby-recover-ryazan-legacy.mjs',
            '--recover-existing-only'],input=incident_log,text=True,env=recovery_env,
            user=user.pw_uid,group=user.pw_gid,extra_groups=os.getgrouplist(user.pw_name,user.pw_gid))
        recovery_status=proc.returncode
    except OSError as e:
        print('RECOVERY_LAUNCH_ERROR',type(e).__name__)
        recovery_status=1
    print('RECOVERY_EXIT_CODE',recovery_status)
    Path('/root/regionalresearch-legacy-receipt.since').write_text(time.strftime('%Y-%m-%d %H:%M:%S UTC',time.gmtime())+'\n')
    start_attempted=True
    run('systemctl','start',S)
    after=None
    for _ in range(60):
        try:after=snapshot(expected.keys());break
        except Exception:time.sleep(2)
    need(after is not None,'API_NOT_READY')
    need(after['db']==before['db'] and after['ledger']==before['ledger'] and after['version']==version,'RUNTIME_PATH_CHANGED')
    need(after['config']=={**before['config'],'overlap':'poll'},'EFFECTIVE_POLL_CONFIG_NOT_CONFIRMED')
    (BACKUP/'jobs-after.json').write_text(json.dumps(after,ensure_ascii=False,indent=2),encoding='utf-8')
    for id,j in expected.items():
        r=next((x for x in after['jobs'] if x['id']==id),None)
        need(r is not None and all(r[k]==j[k] for k in ('region','mode')) and r['state'] in ('waiting','active','completed'),'RESTORE_NOT_CONFIRMED_'+id)
        print('RESEARCH_RESTORED',id,r['region'],r['state'],r['phase'],r['percent'])
    print('UPDATE_COMPLETE',NEW,'RESTORED',len(expected))
    print('BACKUP='+str(BACKUP))
    print('POLL_RUNTIME_CONFIG_VERIFIED')
    if recovery_status==0:
        print('LEGACY_RECEIPT_RECOVERY_VERIFIED')
    else:
        print('LEGACY_RECEIPT_RECOVERY_NOT_CONFIRMED')
    print('REBUILD_NOT_DEPLOYED')
    print('RESEARCH_CHECKPOINT_UNCHANGED')
    if recovery_status!=0:raise SystemExit(2)
except BaseException as e:
    if isinstance(e,SystemExit) and e.code==2 and start_attempted:
        raise
    print('UPDATE_ERROR',type(e).__name__,str(e))
    state=prop('ActiveState')
    if state=='deactivating':print('GRACEFUL_STOP_IN_PROGRESS_NO_FORCE_KILL')
    else:
        clean_dropin()
        if drained and queue_verified and not start_attempted and prop('MainPID')=='0':
            if recovery_attempted and installed:
                run('systemctl','start',S)
                print('POLL_VERSION_RESTARTED_AFTER_RECOVERY_INTERRUPTION')
            else:
                if installed:git('checkout','--detach',OLD)
                if env_original is not None:save_env(env_original,env_meta)
                run('systemctl','start',S)
                print('PREVIOUS_VERSION_RESTARTED_WITH_DURABLE_QUEUE')
        elif start_attempted:print('DO_NOT_ROLL_BACK_DATABASE_AFTER_START')
        elif drained:print('DURABLE_QUEUE_NOT_VERIFIED_SERVICE_LEFT_STOPPED')
    print('BACKUP='+str(BACKUP))
    raise SystemExit(1)
PY
echo "LOG=$LOG"
RR_LEGACY_RECEIPT
