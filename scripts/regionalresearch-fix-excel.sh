bash <<'RR_EXCEL_FIX'
#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
exec 9>/run/lock/regionalresearch-upgrade.lock
flock -n 9 || { echo UPDATE_ALREADY_RUNNING; exit 1; }
LOG=/root/regionalresearch-excel-fix-$(date -u +%Y%m%d-%H%M%S).log
python3 -u - <<'PY' 2>&1 | tee "$LOG"
import os, json, time, sqlite3, shutil, subprocess
from contextlib import closing
from pathlib import Path

APP=Path('/opt/regionalresearch')
S='regionalresearch'
OLD='b8b4f1f0f8073b1f51e409771a257546ad8ae80b'
NEW='c29fcb678cfdeecd092edb2d81f03128a4c1958c'
STAMP=time.strftime('%Y%m%d-%H%M%S',time.gmtime())
BACKUP=Path('/var/backups/regionalresearch/excel-fix-'+STAMP)
DROP=Path('/run/systemd/system/regionalresearch.service.d/zz-excel-fix-'+STAMP+'.conf')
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

def snapshot(ids=()):
    pid=int(prop('MainPID'))
    need(pid>1,'SERVICE_PID_UNAVAILABLE')
    node=os.readlink('/proc/'+str(pid)+'/exe')
    env=dict(os.environ)
    for item in Path('/proc/'+str(pid)+'/environ').read_bytes().split(b'\0'):
        if b'=' in item:
            k,v=item.split(b'=',1);env[os.fsdecode(k)]=os.fsdecode(v)
    js=r'''
import path from "node:path";
const headers={Authorization:"Bearer "+process.env.API_ACCESS_TOKEN};
async function get(p){const r=await fetch("http://127.0.0.1:10000"+p,{headers,signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error("HTTP_"+r.status);return r.json();}
const d=await get("/api/jobs");if(!Array.isArray(d.jobs))throw Error("QUEUE_FORMAT");
for(const id of process.argv.slice(2))if(!d.jobs.some(j=>j.id===id))d.jobs.push(await get("/api/jobs/"+id));
console.log(JSON.stringify({jobs:d.jobs.map(j=>({id:j.id,region:j.region,mode:j.mode,state:j.state,phase:j.phase??j.progress?.phase,percent:j.percent??j.progress?.percent})),db:path.resolve(process.env.CHECKPOINT_DB_PATH||(process.env.RENDER?"/tmp/regionalresearch/checkpoints.sqlite":"data/checkpoints.sqlite")),ledger:path.resolve(process.env.SABY_STAGE12_EXPORT_STATE_DIR||"data/saby-native-exports"),version:Number(process.env.PIPELINE_VERSION||1)}));
'''
    return json.loads(run(node,'--env-file=.env','--input-type=module','-',*ids,capture=True,env=env,input=js))

def ro(db):
    c=sqlite3.connect(db.as_uri()+'?mode=ro',uri=True,timeout=30)
    c.row_factory=sqlite3.Row
    return c

def clean_dropin():
    if DROP.exists():
        DROP.unlink();run('systemctl','daemon-reload')

installed=False
start_attempted=False
try:
    print('=== VERIFY REVISION AND QUEUE ===')
    need(prop('ActiveState')=='active','SERVICE_NOT_ACTIVE')
    need(git('rev-parse','HEAD')==OLD,'UNEXPECTED_REVISION')
    git('diff','--quiet','HEAD','--','src','public','scripts','test','server.js','package.json','package-lock.json','docs','.env.example')
    git('fetch','origin','feat/saby-export-pipeline')
    need(git('rev-parse','FETCH_HEAD')==NEW,'REMOTE_REVISION_CHANGED')
    git('merge-base','--is-ancestor',OLD,NEW)
    git('diff','--quiet',OLD,NEW,'--','data','exports','package.json','package-lock.json','.env.example')
    need(not prop('ExecStop'),'CUSTOM_EXECSTOP')
    node=os.readlink('/proc/'+prop('MainPID')+'/exe')
    before=snapshot();db=Path(before['db']);ledger=Path(before['ledger'])
    need(db==APP/'data/checkpoints.sqlite' and db.is_file(),'UNEXPECTED_DATABASE_PATH')
    need(ledger.is_dir(),'EXPORT_LEDGER_UNAVAILABLE')
    version=before['version']
    current={j['id']:j for j in before['jobs'] if j['state'] in ('active','waiting','cancelling')}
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
    print('=== BACKUP SQLITE AND EXPORT JOURNAL ===')
    space()
    with closing(ro(db)) as src, closing(sqlite3.connect(BACKUP/'checkpoints.sqlite')) as dst:
        src.backup(dst,pages=512,sleep=0.1)
        need(dst.execute('PRAGMA quick_check').fetchall()==[('ok',)],'SQLITE_BACKUP_INVALID')
    os.chmod(BACKUP/'checkpoints.sqlite',0o600)
    shutil.copytree(ledger,BACKUP/'saby-native-exports',symlinks=True)
    incident=Path('/root/regionalresearch-stage12-new.since')
    if incident.is_file():
        with (BACKUP/'incident-journal.log').open('w',encoding='utf-8') as out:
            run('journalctl','-u',S,'--since',incident.read_text().strip(),'--no-pager','-o','short-iso',stdout=out)
    print('BACKUP_VERIFIED',BACKUP)
    print('=== INSTALL EXCEL RECOVERY FIX ===')
    git('checkout','--detach',NEW);installed=True
    need(git('rev-parse','HEAD')==NEW,'INSTALL_REVISION_MISMATCH')
    for f in git('diff','--name-only',OLD,NEW).splitlines():
        if f.endswith('.js'):run(node,'--check',f)
    # Keep the previous runtime settings. No new experimental options.
    Path('/root/regionalresearch-excel-fix.since').write_text(time.strftime('%Y-%m-%d %H:%M:%S UTC',time.gmtime())+'\n')
    start_attempted=True
    run('systemctl','start',S)
    after=None
    for _ in range(60):
        try:after=snapshot(expected.keys());break
        except Exception:time.sleep(2)
    need(after is not None,'API_NOT_READY')
    need(after['db']==before['db'] and after['ledger']==before['ledger'] and after['version']==version,'RUNTIME_PATH_CHANGED')
    (BACKUP/'jobs-after.json').write_text(json.dumps(after,ensure_ascii=False,indent=2),encoding='utf-8')
    for id,j in expected.items():
        r=next((x for x in after['jobs'] if x['id']==id),None)
        need(r is not None and all(r[k]==j[k] for k in ('region','mode')) and r['state'] in ('waiting','active','completed'),'RESTORE_NOT_CONFIRMED_'+id)
        print('RESEARCH_RESTORED',id,r['region'],r['state'],r['phase'],r['percent'])
    print('UPDATE_COMPLETE',NEW,'RESTORED',len(expected))
    print('BACKUP='+str(BACKUP))
    print('EXCEL_LIVE_RECOVERY_NOT_YET_VERIFIED')
except BaseException as e:
    print('UPDATE_ERROR',type(e).__name__,str(e))
    state=prop('ActiveState')
    if state=='deactivating':print('GRACEFUL_STOP_IN_PROGRESS_NO_FORCE_KILL')
    else:
        clean_dropin()
        if installed and not start_attempted and prop('MainPID')=='0':
            git('checkout','--detach',OLD)
            print('OLD_CODE_RESTORED_SERVICE_LEFT_STOPPED')
        elif start_attempted:print('DO_NOT_ROLL_BACK_DATABASE_AFTER_START')
    print('BACKUP='+str(BACKUP))
    raise SystemExit(1)
PY
echo "LOG=$LOG"
RR_EXCEL_FIX
